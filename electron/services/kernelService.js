import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import {
    assertOfficialGitHubUrl,
    openOfficialGitHubStream,
} from '../drivers/githubProxyTransport.js';
import {
    assertAllowedFingerprintRelease,
    assertAllowedSingboxRelease,
    getAllowedFingerprintReleases,
    getAllowedSingboxReleases,
    getKernelUpdateSummary,
    matchInstalledRelease,
    getKernelCatalog,
} from '../domain/kernelPolicy.js';
import {
    isPathInsideOrSame,
    resolveKernelEntryPaths,
    toRelativeKernelSubpath,
} from '../domain/storagePathPolicy.js';

import { computeFileSha256, getKernelRoot, inspectKernelTree, verifyKernelTree } from '../drivers/kernelIntegrity.js';
import { BrowserCatalogStore } from '../drivers/browserCatalogStore.js';
import { isKernelId } from '../domain/browserControl.js';
import { recommendedUpgrade } from '../domain/kernelUpdates.js';

export { assertOfficialGitHubUrl, computeFileSha256 };

export function getCuratedFingerprintReleases(platform = process.platform, arch = process.arch) {
    return getAllowedFingerprintReleases(platform, undefined, 'zh-CN', arch);
}

export const CURATED_FINGERPRINT_RELEASES = getCuratedFingerprintReleases();

export function getCuratedSingboxReleases(
    platform = process.platform,
    arch = process.arch,
) {
    return getAllowedSingboxReleases(platform, arch);
}

export function parseGitHubSha256Digest(digest) {
    if (typeof digest !== 'string') return '';
    const match = digest.trim().match(/^sha256:([a-f0-9]{64})$/i);
    return match ? match[1].toLowerCase() : '';
}

function parseMajorVersion(versionStr) {
    const match = String(versionStr || '').match(/^(\d+)/);
    return match ? Number(match[1]) : 0;
}

function findExecutableInDir(rootDir, targetNames, maxDepth = 3) {
    function search(currentDir, depth) {
        if (depth > maxDepth || !fs.existsSync(currentDir)) return null;
        let entries;
        try {
            entries = fs.readdirSync(currentDir, { withFileTypes: true });
        } catch {
            return null;
        }
        for (const entry of entries) {
            if (entry.isFile() && targetNames.includes(entry.name)) {
                return path.join(currentDir, entry.name);
            }
        }
        for (const entry of entries) {
            if (entry.isDirectory()) {
                const found = search(path.join(currentDir, entry.name), depth + 1);
                if (found) return found;
            }
        }
        return null;
    }

    return search(rootDir, 0);
}

export function findChromeExecutableInDir(rootDir, maxDepth = 5) {
    const targetNames =
        process.platform === 'win32'
            ? ['chrome.exe']
            : process.platform === 'darwin'
              ? ['Chromium', 'Google Chrome']
              : ['chrome', 'chromium'];
    return findExecutableInDir(rootDir, targetNames, maxDepth);
}

function browserEntryNames(releases) {
    const historical = process.platform === 'win32' ? ['chrome.exe']
        : process.platform === 'darwin' ? ['Chromium', 'Google Chrome'] : ['chrome', 'chromium'];
    return [...new Set([...historical, ...releases.map(item => path.basename(item.entry))])];
}

export function findSingboxExecutableInDir(rootDir, maxDepth = 3) {
    const targetNames =
        process.platform === 'win32' ? ['sing-box.exe'] : ['sing-box'];
    return findExecutableInDir(rootDir, targetNames, maxDepth);
}

function execFileAsync(command, args, options = {}) {
    return new Promise((resolve, reject) => {
        execFile(command, args, options, (err, stdout, stderr) => {
            if (err) {
                reject(err);
                return;
            }
            resolve({ stdout, stderr });
        });
    });
}

async function extractMacDmg(dmgPath, targetDir) {
    const mountDir = path.join(
        path.dirname(targetDir),
        `.dmg-mount-${Date.now()}`,
    );
    fs.mkdirSync(mountDir, { recursive: true });
    fs.mkdirSync(targetDir, { recursive: true });
    try {
        await execFileAsync(
            'hdiutil',
            ['attach', dmgPath, '-nobrowse', '-readonly', '-mountpoint', mountDir],
            { timeout: 120000 },
        );
        const entries = fs.readdirSync(mountDir, { withFileTypes: true });
        const appBundle = entries.find(
            (entry) => entry.isDirectory() && /\.app$/i.test(entry.name),
        );
        if (!appBundle) {
            throw new Error('DMG 镜像中未找到 .app 应用包');
        }
        const sourceApp = path.join(mountDir, appBundle.name);
        const destApp = path.join(targetDir, appBundle.name);
        await execFileAsync('ditto', [sourceApp, destApp], { timeout: 180000 });

    } finally {
        try {
            await execFileAsync('hdiutil', ['detach', mountDir, '-force'], {
                timeout: 30000,
            });
        } catch {
            // ignore detach failure
        }
        try {
            fs.rmSync(mountDir, { recursive: true, force: true });
        } catch {
            // ignore cleanup failure
        }
    }
}

export function extractArchive(archivePath, targetDir) {
    fs.mkdirSync(targetDir, { recursive: true });
    const isTarGz = /\.tar\.gz$/i.test(archivePath);
    const isTarXz = /\.tar\.xz$/i.test(archivePath);
    const isDmg = /\.dmg$/i.test(archivePath);

    if (isDmg) {
        if (process.platform !== 'darwin') {
            return Promise.reject(new Error('仅 macOS 支持挂载安装 .dmg 镜像'));
        }
        return extractMacDmg(archivePath, targetDir);
    }

    return new Promise((resolve, reject) => {
        if (process.platform === 'win32') {
            execFile(
                'tar.exe',
                ['-xf', archivePath, '-C', targetDir],
                { windowsHide: true, timeout: 180000 },
                (tarErr) => {
                    if (!tarErr) {
                        resolve();
                        return;
                    }
                    if (isTarGz || isTarXz) {
                        reject(
                            new Error(
                                `解压 tar 压缩包失败: ${tarErr.message}`,
                            ),
                        );
                        return;
                    }
                    const escapedZip = archivePath.replace(/'/g, "''");
                    const escapedTarget = targetDir.replace(/'/g, "''");
                    execFile(
                        'powershell.exe',
                        [
                            '-NoProfile',
                            '-NonInteractive',
                            '-Command',
                            `Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedTarget}' -Force`,
                        ],
                        { windowsHide: true, timeout: 300000 },
                        (psErr) => {
                            if (psErr) {
                                reject(
                                    new Error(
                                        `解压内核压缩包失败: ${psErr.message || tarErr.message}`,
                                    ),
                                );
                                return;
                            }
                            resolve();
                        },
                    );
                },
            );
            return;
        }

        const cmd = isTarGz || isTarXz ? 'tar' : 'unzip';
        const args = isTarXz
            ? ['-xJf', archivePath, '-C', targetDir]
            : isTarGz
              ? ['-xzf', archivePath, '-C', targetDir]
              : ['-o', archivePath, '-d', targetDir];
        execFile(cmd, args, { timeout: 180000 }, (err) => {
            if (err) {
                reject(new Error(`解压内核压缩包失败: ${err.message}`));
                return;
            }
            resolve();
        });
    });
}

// An API response may confirm a pinned asset. Its order, digest and description
// can never grant trust, overwrite a download URL or promote a recommendation.
export function normalizeGitHubReleases(rawReleases, platform = process.platform, arch = process.arch) {
    const known = getAllowedFingerprintReleases(platform, undefined, 'zh-CN', arch);
    if (!Array.isArray(rawReleases) || !rawReleases.length) return known;
    return known.filter(release => rawReleases.some(remote =>
        remote?.tag_name === release.tag && !remote.draft && Array.isArray(remote.assets) &&
        remote.assets.some(asset => asset?.name === release.assetName &&
            asset.browser_download_url === release.downloadUrl &&
            parseGitHubSha256Digest(asset.digest) === release.sha256 &&
            asset.size === release.sizeBytes)));
}

function getSingboxAssetPattern(platform = process.platform, arch = process.arch) {
    const osPart =
        platform === 'win32'
            ? 'windows'
            : platform === 'darwin'
              ? 'darwin'
              : 'linux';
    const archPart = arch === 'arm64' ? 'arm64' : 'amd64';
    const ext = platform === 'win32' ? '\\.zip' : '\\.tar\\.gz';
    return new RegExp(`^sing-box-[^-]+-${osPart}-${archPart}${ext}$`, 'i');
}

export function normalizeSingboxReleases(
    rawReleases,
    platform = process.platform,
    arch = process.arch,
) {
    const fallback = getCuratedSingboxReleases(platform, arch);
    if (!Array.isArray(rawReleases) || rawReleases.length === 0) {
        return fallback;
    }

    const pattern = getSingboxAssetPattern(platform, arch);
    const parsed = [];
    for (const rel of rawReleases) {
        if (
            !rel ||
            rel.draft ||
            rel.prerelease ||
            !rel.tag_name ||
            !Array.isArray(rel.assets)
        ) {
            continue;
        }
        const asset = rel.assets.find(
            (item) =>
                typeof item?.name === 'string' &&
                pattern.test(item.name) &&
                typeof item?.browser_download_url === 'string',
        );
        if (!asset) continue;

        const version = String(rel.tag_name).replace(/^v/i, '').trim();
        const apiSha256 = parseGitHubSha256Digest(asset.digest);
        const curated = fallback.find((item) => item.version === version);
        const sha256 = apiSha256 || curated?.sha256 || '';
        if (!sha256) continue; // 安全策略：必须具备 GitHub 官方 SHA-256 指纹

        parsed.push({
            version,
            publishedAt: rel.published_at || '',
            assetName: asset.name,
            downloadUrl: asset.browser_download_url,
            releaseUrl: `https://github.com/SagerNet/sing-box/releases/tag/v${encodeURIComponent(version)}`,
            sha256,
            sizeBytes: Number(asset.size) || undefined,
        });
    }

    if (parsed.length === 0) {
        return fallback;
    }

    return parsed.slice(0, 6).map((item, index) => ({
        ...item,
        recommended: index === 0,
        name:
            index === 0
                ? `sing-box v${item.version} (最新稳定版 · 推荐)`
                : `sing-box v${item.version} (官方稳定版)`,
    }));
}

// Only Cabin-owned installations are candidates for reclaiming disk space.
// Local folders are registrations. Their contents always belong to the user.
function ownedInstallation(root, target, release, manifest) {
    if (!release || target.id !== release.id || !target.installDir || !target.executablePath) return false;
    const dir = path.resolve(target.installDir);
    const folder = path.basename(dir);
    if (!(folder === release.id || (folder.startsWith(release.id + '-') &&
        /^[0-9a-f-]{36}$/.test(folder.slice(release.id.length + 1)))) ||
        path.dirname(dir) !== path.resolve(root) || !isPathInsideOrSame(dir, target.executablePath) ||
        [...manifest.kernels, ...(manifest.singboxKernels || [])].some(other =>
            other !== target && isPathInsideOrSame(dir, other.executablePath))) return false;
    try {
        return fs.lstatSync(root).isDirectory() && fs.lstatSync(dir).isDirectory();
    } catch {
        return false;
    }
}

export class KernelManager {
    /**
     * @param {{ getDataPath: () => string, catalogDirectory?: string, logger?: { info?: (...args: unknown[]) => void, warn?: (...args: unknown[]) => void, error?: (...args: unknown[]) => void } }} options
     */
    constructor({ getDataPath, catalogDirectory, logger = console }) {
        this.getDataPath = getDataPath;
        this.logger = logger;
        this.activeDownloads = new Map();
        this.integrityChecks = new Map();
        this.upgradeDownloads = new Map();
        // A failure makes repair available. Success is never cached for launch.
        this.integrityFailures = new Set();
        /** @type {(kernelId: string) => number} */
        this.kernelReferences = () => 0;
        /** @type {(kernelId: string) => boolean} */
        this.kernelInUse = () => false;
        this.catalogDirectory = catalogDirectory;
        this.catalogCheckFailed = false;
        this.cachedSingboxReleases = null;
    }

    get browserCatalog() {
        const dir = this.catalogDirectory || path.join(this.getDataPath(), 'browser-catalog');
        if (this.catalogStore?.directory !== dir) this.catalogStore = new BrowserCatalogStore(dir);
        return this.catalogStore;
    }

    getKernelsDir() {
        const dataPath = this.getDataPath();
        return path.join(dataPath, 'kernels');
    }

    getSingboxDir() {
        return path.join(this.getKernelsDir(), 'sing-box');
    }

    getManifestPath() {
        return path.join(this.getKernelsDir(), 'manifest.json');
    }

    readManifest() {
        const manifestPath = this.getManifestPath();
        if (!fs.existsSync(manifestPath)) {
            return {
                activeKernelId: null,
                kernels: [],
                activeSingboxId: null,
                singboxKernels: [],
            };
        }
        try {
            const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
            const kernelsDir = this.getKernelsDir();
            if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
                (raw.kernels !== undefined && !Array.isArray(raw.kernels)) ||
                (raw.singboxKernels !== undefined && !Array.isArray(raw.singboxKernels))) {
                throw new Error('Invalid installation manifest');
            }
            const kernels = raw.kernels || [];
            // Resolve managed paths relative to this copy even if a file is
            // missing. Do not silently reuse an older copy on a different disk.
            const validKernels = kernels
                .map(item => resolveKernelEntryPaths(item, kernelsDir, target =>
                    item?.source !== 'local-import' || item.relativeExecutablePath ||
                    target === item.executablePath || fs.existsSync(target),
                ))
                .filter(Boolean);
            if (validKernels.length !== kernels.length ||
                new Set(validKernels.map(item => item.id)).size !== kernels.length) {
                throw new Error('Invalid or ambiguous kernel records');
            }
            // Keep a missing default recoverable. Never pick a different binary.
            const activeKernelId = typeof raw.activeKernelId === 'string'
                ? raw.activeKernelId : null;

            const singboxKernels = Array.isArray(raw.singboxKernels)
                ? raw.singboxKernels
                : [];
            const validSingbox = singboxKernels
                .map((item) =>
                    resolveKernelEntryPaths(item, kernelsDir, (target) =>
                        fs.existsSync(target),
                    ),
                )
                .filter(Boolean);
            const activeSingboxId = validSingbox.some(
                (k) => k.id === raw.activeSingboxId,
            )
                ? raw.activeSingboxId
                : validSingbox[0]?.id || null;

            return {
                activeKernelId,
                kernels: validKernels,
                activeSingboxId,
                singboxKernels: validSingbox,
            };
        } catch {
            return {
                unreadable: true,
                activeKernelId: null,
                kernels: [],
                activeSingboxId: null,
                singboxKernels: [],
            };
        }
    }

    writeManifest(manifest) {
        if (manifest?.unreadable) throw new Error('本地内核清单损坏，已停止写入，请先恢复清单');
        const dir = this.getKernelsDir();
        fs.mkdirSync(dir, { recursive: true });
        const annotate = (items) =>
            (Array.isArray(items) ? items : []).map((item) => {
                if (!item || typeof item !== 'object') return item;
                const relativeInstallDir = toRelativeKernelSubpath(
                    item.installDir,
                    dir,
                );
                const relativeExecutablePath = toRelativeKernelSubpath(
                    item.executablePath,
                    dir,
                );
                const copy = { ...item };
                if (relativeInstallDir) {
                    copy.relativeInstallDir = relativeInstallDir;
                } else {
                    delete copy.relativeInstallDir;
                }
                if (relativeExecutablePath) {
                    copy.relativeExecutablePath = relativeExecutablePath;
                } else {
                    delete copy.relativeExecutablePath;
                }
                return copy;
            });
        const payload = {
            ...manifest,
            kernels: annotate(manifest?.kernels),
            singboxKernels: annotate(manifest?.singboxKernels),
        };
        const target = this.getManifestPath();
        const temp = target + '.' + crypto.randomUUID() + '.tmp';
        try {
            fs.writeFileSync(temp, JSON.stringify(payload, null, 2), { flag: 'wx', mode: 0o600 });
            fs.renameSync(temp, target);
        } finally {
            fs.rmSync(temp, { force: true });
        }
    }

    getStatus(systemChromePath = '', locale = 'zh-CN') {
        const manifest = this.readManifest();
        const fpDl = this.activeDownloads.get('fingerprint-chromium');
        const sbDl = this.activeDownloads.get('sing-box');
        const catalog = this.browserCatalog.snapshot();
        const releases = getKernelCatalog(process.platform, process.arch, catalog.manifest, locale);
        const launchable = releases.filter(release => release.installable);
        const availableReleases = catalog.canInstall ? launchable : [];
        const installed = manifest.kernels.map(item => this.getReleaseForKernel(item, launchable));
        const replacements = installed.filter((release, index) => {
            const item = manifest.kernels[index];
            return release?.recommended && release.id === item.id && !this.integrityFailures.has(item.executablePath) &&
                fs.existsSync(item.executablePath) && ownedInstallation(this.getKernelsDir(), item, release, manifest);
        });
        const availableSingboxReleases = getAllowedSingboxReleases(
            process.platform,
            process.arch,
            undefined,
            locale,
        );
        const updateSummary = getKernelUpdateSummary({
            installedKernels: manifest.kernels,
            activeKernelId: manifest.activeKernelId,
            manifest: catalog.manifest,
            installedSingbox: manifest.singboxKernels,
            activeSingboxId: manifest.activeSingboxId,
            locale,
        });
        return {
            kernelsDir: this.getKernelsDir(),
            manifestUnreadable: Boolean(manifest.unreadable),
            catalog: { ...catalog.status, checkFailed: this.catalogCheckFailed },
            activeKernelId: manifest.activeKernelId,
            installedKernels: manifest.kernels.map((record, index) => {
                const present = fs.existsSync(record.executablePath);
                const integrityFailed = this.integrityFailures.has(record.executablePath);
                const release = installed[index];
                const references = this.kernelReferences(record.id);
                const replacementId = present && !integrityFailed && !references &&
                    record.source === 'github-release' && record.id !== manifest.activeKernelId &&
                    ownedInstallation(this.getKernelsDir(), record, release, manifest) &&
                    !this.kernelInUse(record.id) && !this.upgradeDownloads.has(record.id)
                    ? recommendedUpgrade(release, replacements)?.id : undefined;
                return {
                    ...record,
                    version: release?.version || record.version,
                    revision: release?.revision,
                    repository: release?.repository,
                    tag: release?.tag,
                    family: release?.family,
                    supportsCores: release?.supportsCores === true,
                    supportsProxy: release?.supportsProxy === true,
                    supportsCdp: release?.supportsCdp === true,
                    separateProfile: release?.separateProfile === true,
                    protocol: release?.protocol,
                    chromeMajor: release?.chromeMajor,
                    provider: release?.provider, name: release?.name || record.name,
                    sourceAuditable: Boolean(release),
                    checksumVerified: Boolean(release && record.archiveSha256 === release.sha256),
                    provenanceVerified: Boolean(release?.provenanceVerified),
                    revoked: !release && Boolean(matchInstalledRelease(record, releases)?.revoked),
                    review: release?.review || 'unverified',
                    selectable: Boolean(release && present && !integrityFailed),
                    integrityFailed,
                    missing: !present,
                    references,
                    replacementId,
                    upgradeId: recommendedUpgrade(release, availableReleases)?.id,
                };
            }),
            availableReleases,
            candidates: releases.filter(release => !release.installable),
            systemChromePath: systemChromePath || '',
            systemChromeAvailable: Boolean(
                systemChromePath && fs.existsSync(systemChromePath),
            ),
            downloading: fpDl
                ? {
                      version: fpDl.version,
                      stage: fpDl.stage,
                      percent: fpDl.percent,
                  }
                : null,
            singboxDir: this.getSingboxDir(),
            activeSingboxId: manifest.activeSingboxId,
            installedSingbox: manifest.singboxKernels,
            availableSingboxReleases,
            downloadingSingbox: sbDl
                ? {
                      version: sbDl.version,
                      stage: sbDl.stage,
                      percent: sbDl.percent,
                  }
                : null,
            updateSummary,
        };
    }

    listKernelOptions() {
        const { kernels, activeKernelId } = this.readManifest();
        const releases = this.getLaunchableReleases();
        return kernels.flatMap(record => {
            const release = this.getReleaseForKernel(record, releases);
            if (!release || !fs.existsSync(record.executablePath) ||
                this.integrityFailures.has(record.executablePath)) return [];
            return [{
                id: record.id, provider: release.provider, version: release.version,
                revision: release.revision, family: release.family, protocol: release.protocol,
                supportsCdp: release.supportsCdp, supportsProxy: release.supportsProxy,
                supportsCores: release.supportsCores,
                review: release.review, isDefault: activeKernelId === record.id,
            }];
        });
    }

    getKernel(kernelId) {
        if (!isKernelId(kernelId)) return null;
        const matches = this.readManifest().kernels.filter(item => item.id === kernelId);
        return matches.length === 1 && fs.existsSync(matches[0].executablePath) ? matches[0] : null;
    }

    getActiveKernel() {
        return this.getKernel(this.readManifest().activeKernelId);
    }

    getLaunchableReleases() {
        return getAllowedFingerprintReleases(process.platform, this.browserCatalog.snapshot().manifest);
    }

    getReleaseForKernel(record, releases = this.getLaunchableReleases()) {
        return matchInstalledRelease(record, releases);
    }

    // Version history is needed to protect profile data even when the old
    // executable is missing or revoked. This grants no permission to run it.
    describeBinding(id) {
        if (!isKernelId(id)) return null;
        const { manifest } = this.browserCatalog.snapshot();
        const releases = getKernelCatalog(process.platform, process.arch, manifest);
        const record = this.readManifest().kernels.find(item => item.id === id);
        return matchInstalledRelease(record, releases) ||
            releases.find(item => item.id === id || 'local-' + item.id === id) || null;
    }

    // A verified local folder may already contain the exact catalog payload.
    // Prefer a managed record if present. Never hide a damaged registration
    // by silently substituting a different installation.
    preferredInstallation(release, records = this.readManifest().kernels) {
        if (records.some(item => item.id === release.id)) return release.id;
        const local = records.find(item => item.source === 'local-import' &&
            this.getReleaseForKernel(item, [release]) && fs.existsSync(item.executablePath) &&
            !this.integrityFailures.has(item.executablePath));
        return local?.id || release.id;
    }

    getBoundKernel(kernelId) {
        const record = this.getKernel(kernelId);
        if (this.integrityFailures.has(record?.executablePath)) return null;
        const release = this.getReleaseForKernel(record);
        return release ? { ...record, provider: release.provider, version: release.version,
            revision: release.revision, supportsProxy: release.supportsProxy, supportsCdp: release.supportsCdp } : null;
    }

    async verifyForLaunch(kernelId) {
        const record = this.getKernel(kernelId);
        const release = this.getReleaseForKernel(record);
        if (!release && this.describeBinding(kernelId)?.revoked) {
            throw new Error('此内核已撤销，请手动选择同品牌的新版或其他内核');
        }
        if (!release) throw new Error(record
            ? '此内核来源未核验或尚未获准启动，请选择已核验版本'
            : '当前环境绑定的内核不存在，请恢复原版本或明确选择其他内核');
        const directory = this.getKernelsDir();
        const key = JSON.stringify([record.executablePath, release.treeSha256]);
        let check = this.integrityChecks.get(key);
        if (!check) {
            check = verifyKernelTree(record.executablePath, release)
                .finally(() => this.integrityChecks.delete(key));
            this.integrityChecks.set(key, check);
        }
        let evidence;
        try {
            evidence = await check;
        } catch (error) {
            this.integrityFailures.add(record.executablePath);
            if (error?.code) throw new Error('无法读取内核文件，请检查权限或恢复原版本');
            throw error;
        }
        const live = this.getKernel(kernelId);
        if (directory !== this.getKernelsDir() ||
            live?.executablePath !== record.executablePath ||
            this.getReleaseForKernel(live)?.id !== release.id) {
            throw new Error('校验期间内核发生变化，请重试');
        }
        this.integrityFailures.delete(record.executablePath);
        return { ...record, ...evidence, provider: release.provider, version: release.version,
            supportsProxy: release.supportsProxy, supportsCdp: release.supportsCdp };
    }

    getManagedReleases() {
        const { manifest, canInstall } = this.browserCatalog.snapshot();
        return canInstall ? getAllowedFingerprintReleases(process.platform, manifest) : [];
    }

    requireInstallable(id) {
        const { manifest, canInstall } = this.browserCatalog.snapshot();
        if (!canInstall) throw new Error('请先更新有效的浏览器版本清单');
        return assertAllowedFingerprintRelease(id, process.platform, manifest);
    }

    // Share a single verified installation across profiles. Each caller must
    // still verify it before launch. An existing broken copy requires repair.
    async ensureUpgradeInstalled(target, resolveProxy) {
        const release = this.requireInstallable(target.id);
        const existing = this.readManifest().kernels.find(item => item.id === release.id);
        if (existing) {
            if (!this.getBoundKernel(release.id)) throw new Error('升级包需要修复，请先在组件设置中重新安装');
            return;
        }
        let task = this.upgradeDownloads.get(release.id);
        if (!task) {
            task = (async () => {
                const dir = this.getKernelsDir();
                await fs.promises.mkdir(dir, { recursive: true });
                const stats = await fs.promises.statfs(dir);
                if (stats.bavail * stats.bsize < release.sizeBytes * 4 + 256 * 1024 ** 2)
                    throw new Error('内核安装磁盘可用空间不足，已暂停升级');
                const proxyAddress = await resolveProxy();
                if (dir !== this.getKernelsDir()) throw new Error('升级期间数据目录发生变化');
                await this.downloadAndInstall(release.id, { proxyAddress });
            })().finally(() => this.upgradeDownloads.delete(release.id));
            this.upgradeDownloads.set(release.id, task);
        }
        await task;
    }

    getActiveSingbox() {
        const manifest = this.readManifest();
        if (!manifest.activeSingboxId) return null;
        const found = manifest.singboxKernels.find(
            (item) => item.id === manifest.activeSingboxId,
        );
        if (!found || !fs.existsSync(found.executablePath)) return null;
        return found;
    }

    async fetchAvailableReleases(proxyAddress) {
        try {
            await this.browserCatalog.refresh(proxyAddress);
            this.catalogCheckFailed = false;
            return this.getManagedReleases();
        } catch (error) {
            this.catalogCheckFailed = true;
            throw error;
        }
    }

    async fetchAvailableSingboxReleases(_proxyAddress) {
        void _proxyAddress;
        // 严格只返回受控白名单清单中已验证兼容的版本，避免 sing-box 配置 schema 不兼容
        this.cachedSingboxReleases = getAllowedSingboxReleases();
        return this.cachedSingboxReleases;
    }

    async _downloadVerifiedArchive({
        targetKey,
        version,
        assetName,
        downloadUrl,
        expectedSha256,
        expectedSizeBytes,
        downloadsDir,
        proxyAddress,
        onProgress,
    }) {
        if (this.activeDownloads.has(targetKey)) {
            throw new Error(`正在下载 ${targetKey}，请稍候完成`);
        }
        if (!expectedSha256 || !/^[a-f0-9]{64}$/i.test(expectedSha256)) {
            throw new Error(
                '缺少 GitHub 官方 SHA-256 指纹，为保障安全已拒绝下载',
            );
        }
        assertOfficialGitHubUrl(downloadUrl);

        fs.mkdirSync(downloadsDir, { recursive: true });
        const archivePath = path.join(downloadsDir, crypto.randomUUID() + '-' + assetName);
        const partPath = `${archivePath}.part`;

        const controller = new AbortController();
        const state = {
            version,
            stage: 'downloading',
            percent: 0,
            controller,
        };
        this.activeDownloads.set(targetKey, state);

        const emit = (payload) => {
            state.stage = payload.stage;
            state.percent = payload.percent;
            if (typeof onProgress === 'function') {
                onProgress({ target: targetKey, version, ...payload });
            }
        };

        try {
            emit({
                stage: 'downloading',
                percent: 0,
                receivedBytes: 0,
                totalBytes: expectedSizeBytes || 0,
                message: `正在从 GitHub 官方下载 ${assetName}…`,
            });

            const res = await openOfficialGitHubStream(downloadUrl, {
                proxyAddress,
                signal: controller.signal,
                // Multi-GB release assets can stall while GitHub prepares the stream.
                timeoutMs: expectedSizeBytes >= 1024 ** 3 ? 300000 : 60000,
            });

            const totalBytes =
                Number(res.headers['content-length']) || expectedSizeBytes || 0;
            let receivedBytes = 0;
            let lastEmitAt = 0;
            const hash = crypto.createHash('sha256');
            const out = fs.createWriteStream(partPath, { flags: 'wx', mode: 0o600 });

            await new Promise((resolve, reject) => {
                const cleanupError = (err) => {
                    out.destroy();
                    reject(err);
                };
                res.on('data', (chunk) => {
                    receivedBytes += chunk.length;
                    if (expectedSizeBytes && receivedBytes > expectedSizeBytes) {
                        res.destroy(new Error('下载大小超过受控清单记录'));
                        return;
                    }
                    hash.update(chunk);
                    const now = Date.now();
                    if (now - lastEmitAt >= 200) {
                        lastEmitAt = now;
                        const percent =
                            totalBytes > 0
                                ? Math.min(
                                      99,
                                      Math.floor(
                                          (receivedBytes / totalBytes) * 100,
                                      ),
                                  )
                                : 0;
                        emit({
                            stage: 'downloading',
                            percent,
                            receivedBytes,
                            totalBytes,
                            message: `下载中 ${percent}%`,
                        });
                    }
                });
                res.on('error', cleanupError);
                out.on('error', cleanupError);
                out.on('finish', resolve);
                res.pipe(out);
            });

            emit({
                stage: 'verifying',
                percent: 100,
                receivedBytes,
                totalBytes,
                message: '正在校验 GitHub 官方 SHA-256 指纹…',
            });

            const actualSha256 = hash.digest('hex').toLowerCase();
            if (actualSha256 !== expectedSha256.toLowerCase() ||
                (expectedSizeBytes && expectedSizeBytes !== receivedBytes)) {
                try {
                    fs.unlinkSync(partPath);
                } catch {
                    // ignore
                }
                throw new Error(
                    `官方 SHA-256 指纹校验失败（预期 ${expectedSha256.slice(0, 12)}…，实际 ${actualSha256.slice(0, 12)}…），已删除异常文件`,
                );
            }

            fs.renameSync(partPath, archivePath);
            return { archivePath, archiveSha256: actualSha256, receivedBytes, totalBytes, emit };
        } catch (error) {
            try {
                if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
            } catch {
                // ignore
            }
            emit({
                stage: 'error',
                percent: 0,
                message: error?.message || '下载校验失败',
            });
            this.activeDownloads.delete(targetKey);
            throw error;
        }
    }

    #registerKernel(record, kernelsDir) {
        if (kernelsDir !== this.getKernelsDir()) throw new Error('安装期间数据目录发生变化');
        if (record.sourceAuditable && !this.getReleaseForKernel(record, this.getManagedReleases())) {
            throw new Error('安装期间内核准入状态已变更，请重新检查版本');
        }
        const manifest = this.readManifest();
        const previous = manifest.kernels.find(item => item.id === record.id);
        if (previous && previous.executablePath !== record.executablePath) {
            const release = this.getReleaseForKernel(record);
            const repair = release && this.getReleaseForKernel(previous)?.id === release.id &&
                (!fs.existsSync(previous.executablePath) || this.integrityFailures.has(previous.executablePath));
            if (!repair) throw new Error('此内核已经登记，原安装和绑定保持不变');
            if (this.kernelInUse(record.id)) throw new Error('请先关闭使用该内核的环境，再修复此版本');
        }
        manifest.kernels = [record, ...manifest.kernels.filter(item => item.id !== record.id)];
        this.writeManifest(manifest);
        this.integrityFailures.delete(record.executablePath);
        if (previous && !manifest.kernels.some(item => item.executablePath === previous.executablePath)) {
            this.integrityFailures.delete(previous.executablePath);
        }
        return record;
    }

    async #installArchive(archivePath, release, source, kernelsDir) {
        // A unique staging directory becomes visible only after the full
        // payload is checked and the manifest is atomically replaced.
        const installDir = path.join(kernelsDir, release.id + '-' + crypto.randomUUID());
        await fs.promises.mkdir(installDir);
        try {
            if ((await fs.promises.stat(archivePath)).size !== release.sizeBytes ||
                await computeFileSha256(archivePath) !== release.sha256) {
                throw new Error('内核压缩包与受控清单不符');
            }
            this.requireInstallable(release.id);
            await extractArchive(archivePath, installDir);
            const executablePath = findExecutableInDir(installDir, [path.basename(release.entry)], 5);
            if (!executablePath) throw new Error('安装包中未找到预期的可执行文件');
            const evidence = await verifyKernelTree(executablePath, release);
            if (process.platform !== 'win32') await fs.promises.chmod(executablePath, 0o755);
            return this.#registerKernel({
                id: release.id, kind: 'fingerprint-chromium',
                provider: release.provider, name: release.name,
                version: release.version, revision: release.revision, chromeMajor: release.chromeMajor,
                installDir, executablePath, source,
                sourceUrl: release.downloadUrl, sourceTagUrl: release.sourceTagUrl,
                sourceAuditable: true, checksumVerified: true, archiveSha256: release.sha256,
                ...evidence, installedAt: new Date().toISOString(),
            }, kernelsDir);
        } catch (error) {
            await fs.promises.rm(installDir, { recursive: true, force: true });
            throw error;
        }
    }

    async downloadAndInstall(version, { proxyAddress, onProgress } = {}) {
        const release = this.requireInstallable(version);
        const kernelsDir = this.getKernelsDir();
        const existing = this.getKernel(release.id);
        if (existing && !this.integrityFailures.has(existing.executablePath)) {
            throw new Error('此版本已安装，请直接选择');
        }
        const downloadsDir = path.join(kernelsDir, '.downloads');
        const { archivePath, receivedBytes, totalBytes, emit } =
            await this._downloadVerifiedArchive({
                targetKey: 'fingerprint-chromium',
                version: release.version,
                assetName: release.assetName,
                downloadUrl: release.downloadUrl,
                expectedSha256: release.sha256,
                expectedSizeBytes: release.sizeBytes,
                downloadsDir, proxyAddress, onProgress,
            });
        try {
            emit({ stage: 'extracting', percent: 100, receivedBytes, totalBytes,
                message: '正在解压并校验内核文件…' });
            const record = await this.#installArchive(archivePath, release, 'github-release', kernelsDir);
            emit({ stage: 'done', percent: 100, receivedBytes, totalBytes,
                message: '内核安装完成，未更改环境或默认内核' });
            return record;
        } catch (error) {
            emit({ stage: 'error', percent: 0, message: error?.message || '内核安装失败' });
            throw error;
        } finally {
            this.activeDownloads.delete('fingerprint-chromium');
            await fs.promises.rm(archivePath, { force: true }).catch(() => {});
        }
    }

    async downloadAndInstallSingbox(version, { proxyAddress, onProgress } = {}) {
        const release = assertAllowedSingboxRelease(version);

        const singboxRoot = this.getSingboxDir();
        const downloadsDir = path.join(this.getKernelsDir(), '.downloads');
        const installDir = path.join(singboxRoot, `sing-box-${release.version}`);

        const { archivePath, archiveSha256, receivedBytes, totalBytes, emit } =
            await this._downloadVerifiedArchive({
                targetKey: 'sing-box',
                version: release.version,
                assetName: release.assetName,
                downloadUrl: release.downloadUrl,
                expectedSha256: release.sha256,
                expectedSizeBytes: release.sizeBytes,
                downloadsDir,
                proxyAddress,
                onProgress,
            });

        try {
            emit({
                stage: 'extracting',
                percent: 100,
                receivedBytes,
                totalBytes,
                message: 'SHA-256 校验通过，正在解压 sing-box…',
            });

            if (fs.existsSync(installDir)) {
                fs.rmSync(installDir, { recursive: true, force: true });
            }
            await extractArchive(archivePath, installDir);

            const executablePath = findSingboxExecutableInDir(installDir, 3);
            if (!executablePath) {
                throw new Error('解压后未找到 sing-box 可执行文件');
            }
            if (process.platform !== 'win32') {
                fs.chmodSync(executablePath, 0o755);
            }

            const executableSha256 = await computeFileSha256(executablePath);
            const sizeBytes = fs.statSync(executablePath).size;

            // 写入 core.json 方便兼容元数据读取
            try {
                fs.writeFileSync(
                    path.join(path.dirname(executablePath), 'core.json'),
                    JSON.stringify(
                        {
                            version: release.version,
                            executable: path.basename(executablePath),
                            archive: release.assetName,
                            archiveSha256,
                            binarySha256: executableSha256,
                            release: release.releaseUrl,
                        },
                        null,
                        2,
                    ),
                    'utf8',
                );
            } catch {
                // ignore
            }

            try {
                fs.unlinkSync(archivePath);
            } catch {
                // ignore
            }

            const kernelId = `sing-box-${release.version}`;
            const record = {
                id: kernelId,
                kind: 'sing-box',
                name: `sing-box v${release.version}`,
                version: release.version,
                installDir,
                executablePath,
                source: 'github-release',
                sourceUrl: release.downloadUrl,
                releaseUrl: release.releaseUrl,
                checksumVerified: true,
                archiveSha256,
                executableSha256,
                sizeBytes,
                installedAt: new Date().toISOString(),
            };

            const manifest = this.readManifest();
            manifest.singboxKernels = manifest.singboxKernels.filter(
                (item) => item.id !== kernelId,
            );
            manifest.singboxKernels.unshift(record);
            manifest.activeSingboxId = kernelId;
            this.writeManifest(manifest);

            emit({
                stage: 'done',
                percent: 100,
                receivedBytes,
                totalBytes,
                message: `sing-box v${release.version} 校验并安装完成`,
            });

            return record;
        } catch (error) {
            emit({
                stage: 'error',
                percent: 0,
                message: error?.message || 'sing-box 安装失败',
            });
            throw error;
        } finally {
            this.activeDownloads.delete('sing-box');
        }
    }

    cancelDownload(targetKey = 'fingerprint-chromium') {
        const dl = this.activeDownloads.get(targetKey);
        if (dl?.controller) {
            dl.controller.abort();
            return true;
        }
        return false;
    }

    async importLocalKernel(selectedPath) {
        if (!this.browserCatalog.snapshot().canInstall) throw new Error('请先更新有效的浏览器版本清单');
        const kernelsDir = this.getKernelsDir();
        if (!selectedPath || !path.isAbsolute(selectedPath)) throw new Error('内核路径无效');
        const stat = await fs.promises.lstat(selectedPath);
        const releases = this.getManagedReleases();
        if (stat.isFile() && /\.(?:zip|tar\.xz|tar\.gz|dmg)$/i.test(selectedPath)) {
            const archiveSha256 = await computeFileSha256(selectedPath);
            const release = releases.find(item => item.sha256 === archiveSha256);
            if (!release) throw new Error('压缩包未匹配受控清单，已拒绝解压');
            await fs.promises.mkdir(kernelsDir, { recursive: true });
            // Do not extract a mutable external file after checking a different read.
            const copy = path.join(kernelsDir, crypto.randomUUID() + '-' + release.assetName);
            await fs.promises.copyFile(selectedPath, copy, fs.constants.COPYFILE_EXCL);
            try {
                return await this.#installArchive(copy, release, 'local-import', kernelsDir);
            } finally {
                await fs.promises.rm(copy, { force: true });
            }
        }
        const entryNames = browserEntryNames(releases);
        const executablePath = stat.isDirectory()
            ? findExecutableInDir(selectedPath, entryNames, 5)
            : stat.isFile() ? selectedPath : undefined;
        if (!executablePath || !entryNames.some(name => name.toLowerCase() === path.basename(executablePath).toLowerCase())) {
            throw new Error('请选择浏览器程序、内核目录或已核验的压缩包');
        }
        const executableSha256 = await computeFileSha256(executablePath);
        const matches = releases.filter(item => item.executableSha256 === executableSha256);
        let [release] = matches;
        let evidence;
        if (matches.length > 1) {
            // A package revision can change only libraries or resources.
            // Never infer the revision from the first matching executable.
            const ambiguous = '本地目录无法唯一匹配内核版本，请导入对应的受控归档';
            if (new Set(matches.map(item => item.entry)).size !== 1) throw new Error(ambiguous);
            evidence = await inspectKernelTree(getKernelRoot(executablePath, release.entry), release.entry);
            const exact = matches.filter(item => item.treeSha256 === evidence.treeSha256 &&
                item.executableSha256 === evidence.executableSha256);
            if (exact.length !== 1) throw new Error(ambiguous);
            [release] = exact;
        } else if (release) {
            evidence = await verifyKernelTree(executablePath, release);
        }
        const installDir = path.dirname(executablePath);
        const version = release?.version || installDir.match(/\d+\.\d+\.\d+\.\d+/)?.[0] || 'custom';
        return this.#registerKernel({
            id: 'local-' + (release?.id || executableSha256),
            kind: 'fingerprint-chromium', provider: release?.provider,
            name: release?.name || 'Local browser', version, revision: release?.revision,
            chromeMajor: release ? release.chromeMajor : parseMajorVersion(version), installDir, executablePath,
            source: 'local-import', sourceAuditable: Boolean(release),
            checksumVerified: false, executableSha256,
            ...evidence, installedAt: new Date().toISOString(),
        }, kernelsDir);
    }

    async importLocalSingbox(selectedPath) {
        if (!selectedPath || !fs.existsSync(selectedPath)) {
            throw new Error('所选路径不存在');
        }
        const stat = fs.statSync(selectedPath);
        let installDir;
        let executablePath;
        let version = 'custom';
        let archiveSha256;

        if (stat.isFile() && /\.(?:zip|tar\.gz)$/i.test(selectedPath)) {
            const versionMatch = path
                .basename(selectedPath)
                .match(/(\d+\.\d+\.\d+(?:-[0-9a-z.]+)?)/i);
            version = versionMatch ? versionMatch[1] : `local-${Date.now()}`;
            installDir = path.join(this.getSingboxDir(), `sing-box-${version}`);
            archiveSha256 = await computeFileSha256(selectedPath);
            if (fs.existsSync(installDir)) {
                fs.rmSync(installDir, { recursive: true, force: true });
            }
            await extractArchive(selectedPath, installDir);
            executablePath = findSingboxExecutableInDir(installDir, 3);
            if (!executablePath) {
                throw new Error('压缩包中未找到 sing-box 可执行文件');
            }
        } else if (stat.isFile()) {
            const base = path.basename(selectedPath).toLowerCase();
            if (process.platform === 'win32' && base !== 'sing-box.exe') {
                throw new Error('请选择 sing-box.exe 或官方压缩包');
            }
            executablePath = selectedPath;
            installDir = path.dirname(selectedPath);
            const versionMatch = installDir.match(/(\d+\.\d+\.\d+)/);
            if (versionMatch) version = versionMatch[1];
        } else if (stat.isDirectory()) {
            executablePath = findSingboxExecutableInDir(selectedPath, 3);
            if (!executablePath) {
                throw new Error('所选目录中未找到 sing-box 可执行文件');
            }
            installDir = selectedPath;
            const versionMatch = selectedPath.match(/(\d+\.\d+\.\d+)/);
            if (versionMatch) version = versionMatch[1];
        } else {
            throw new Error('不支持的文件类型');
        }

        if (process.platform !== 'win32') {
            fs.chmodSync(executablePath, 0o755);
        }

        const executableSha256 = await computeFileSha256(executablePath);
        const sizeBytes = fs.statSync(executablePath).size;
        const kernelId = `local-singbox-${version}-${executableSha256.slice(0, 8)}`;

        const record = {
            id: kernelId,
            kind: 'sing-box',
            name:
                version === 'custom'
                    ? `本地 sing-box (${path.basename(installDir)})`
                    : `sing-box v${version} (本地导入)`,
            version,
            installDir,
            executablePath,
            source: 'local-import',
            checksumVerified: false,
            archiveSha256,
            executableSha256,
            sizeBytes,
            installedAt: new Date().toISOString(),
        };

        const manifest = this.readManifest();
        manifest.singboxKernels = manifest.singboxKernels.filter(
            (item) => item.id !== kernelId,
        );
        manifest.singboxKernels.unshift(record);
        manifest.activeSingboxId = kernelId;
        this.writeManifest(manifest);
        return record;
    }

    async setActiveKernel(kernelId) {
        await this.verifyForLaunch(kernelId);
        const manifest = this.readManifest();
        manifest.activeKernelId = kernelId;
        this.writeManifest(manifest);
        return manifest;
    }

    setActiveSingbox(kernelId) {
        const manifest = this.readManifest();
        const exists = manifest.singboxKernels.some(
            (item) => item.id === kernelId,
        );
        if (!exists) {
            throw new Error('指定的 sing-box 核心不存在或文件已丢失');
        }
        manifest.activeSingboxId = kernelId;
        this.writeManifest(manifest);
        return manifest;
    }

    async removeSuperseded(ids) {
        if (!Array.isArray(ids) || !ids.length || ids.some(id => !isKernelId(id))) throw new Error('内核 ID 无效');
        const selected = new Set(ids);
        const candidates = this.getStatus().installedKernels.filter(item => selected.has(item.id) && item.replacementId);
        if (candidates.length !== selected.size) throw new Error('待清理版本已变更，请刷新后重试');
        const verified = new Map();
        for (const item of candidates) {
            for (const id of [item.id, item.replacementId]) {
                if (!verified.has(id)) verified.set(id, (await this.verifyForLaunch(id)).executablePath);
            }
        }
        // Re-check after asynchronous verification. Do not delete the only
        // remaining copy, a newly pinned version or an installation in use.
        for (const item of candidates) {
            const fresh = this.getStatus().installedKernels;
            const current = fresh.find(entry => entry.id === item.id);
            const replacement = fresh.find(entry => entry.id === item.replacementId);
            if (current?.replacementId !== item.replacementId || current.executablePath !== verified.get(item.id) ||
                replacement?.executablePath !== verified.get(item.replacementId)) {
                throw new Error('待清理版本已变更，请刷新后重试');
            }
            this.removeKernel(item.id);
        }
    }

    removeKernel(kernelId) {
        const manifest = this.readManifest();
        const target = manifest.kernels.find(item => item.id === kernelId);
        if (!target) return false;
        if (this.kernelReferences(kernelId) || this.kernelInUse(kernelId)) {
            throw new Error('此内核仍有环境引用，请先切换相关环境（含回收站）');
        }
        const release = this.getReleaseForKernel(target);
        if (ownedInstallation(this.getKernelsDir(), target, release, manifest)) {
            // Keep a recoverable manifest record if the OS refuses deletion.
            fs.rmSync(path.resolve(target.installDir), { recursive: true, force: true });
        }
        manifest.kernels = manifest.kernels.filter(item => item.id !== kernelId);
        if (manifest.activeKernelId === kernelId) manifest.activeKernelId = null;
        this.writeManifest(manifest);
        return true;
    }

    removeSingbox(kernelId) {
        const manifest = this.readManifest();
        const target = manifest.singboxKernels.find(
            (item) => item.id === kernelId,
        );
        if (!target) {
            return false;
        }

        manifest.singboxKernels = manifest.singboxKernels.filter(
            (item) => item.id !== kernelId,
        );
        if (manifest.activeSingboxId === kernelId) {
            manifest.activeSingboxId = manifest.singboxKernels[0]?.id || null;
        }
        this.writeManifest(manifest);

        const singboxDir = path.resolve(this.getSingboxDir());
        const targetDir = path.resolve(target.installDir || '');
        if (
            targetDir &&
            targetDir.startsWith(`${singboxDir}${path.sep}`) &&
            fs.existsSync(targetDir)
        ) {
            fs.rmSync(targetDir, { recursive: true, force: true });
        }
        return true;
    }
}

export { KernelManager as KernelService };
