import { countSharedProfileDirectories } from '../drivers/profileDirectory.js';
import { validateOfficialProjectUrl } from '../domain/officialProjectUrl.js';
import { registerComponentSettingsIpc } from './componentSettingsIpc.js';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
    app,
    dialog,
    nativeTheme,
    shell,
    type BrowserWindow,
    type IpcMain,
} from 'electron';
import log from 'electron-log';
import type { EnvironmentService } from '../services/environmentService.js';
import type { SettingsManager } from '../repositories/settingsRepository.js';
import type { KernelService } from '../services/kernelService.js';
import type { ProxyService } from '../services/proxyService.js';
import type { BackupService } from '../services/backupService.js';
import { validateBackupPassword } from '../domain/encryptedBackup.js';
import { buildSanitizedSupportBundle } from '../domain/supportBundle.js';
import {
    buildReleasePayloadFromTagAndSums,
    isNewerCabinRelease,
    parseLatestReleaseTagFromLocation,
    parseSha256Sums,
    selectPlatformReleaseAsset,
} from '../domain/updateAssetPolicy.js';
import {
    fetchOfficialGitHubJson,
    fetchOfficialGitHubText,
    openOfficialGitHubStream,
    resolveOfficialGitHubRedirect,
} from '../drivers/githubProxyTransport.js';
import {
    sanitizeAppSettingsPayload,
    validateId,
    validateString,
} from './validators.js';

const APP_REPO = 'OliverWalker1122/Cabin';
const APP_REPO_URL = 'https://github.com/' + APP_REPO;
const APP_RELEASES_API_URL = 'https://api.github.com/repos/' + APP_REPO + '/releases/latest';

export interface SystemIpcDeps {
    ipcMain: IpcMain;
    getMainWindow: () => BrowserWindow | null;
    settingsManager: SettingsManager;
    kernelManager: KernelService;
    proxyManager: ProxyService;
    chromeManager: EnvironmentService;
    backupService: BackupService;
    getAutomationStatus: () => {
        enabled?: boolean;
        port?: number;
        running?: boolean;
    };
    applicationLogs: {
        getLogs: () => unknown[];
        clearLogs: () => void;
    };
    auditLogs?: {
        listDates: () => Promise<unknown[]>;
        queryLogs: (query?: Record<string, unknown>) => Promise<unknown>;
        getSessionEntries: (filters?: Record<string, unknown>) => unknown[];
        clearSessionEntries: () => void;
        getStreamsDir: () => string;
        getRetentionDays: () => number;
    };
    isEnglishLocale: () => boolean;
    onSettingsSaved: () => void;
    updateWindowAppearance: (isDark: boolean) => void;
}

export function registerSystemIpc({
    ipcMain,
    getMainWindow,
    settingsManager,
    kernelManager,
    proxyManager,
    chromeManager,
    backupService,
    getAutomationStatus,
    applicationLogs,
    auditLogs,
    isEnglishLocale,
    onSettingsSaved,
    updateWindowAppearance,
}: SystemIpcDeps): void {
    const getKernelStatusPayload = () =>
        kernelManager.getStatus(
            chromeManager.getSystemChromePath(),
            settingsManager.getSettings().locale || 'en-US',
        );

    registerComponentSettingsIpc({
        ipcMain, dialog, getMainWindow, chromeManager, getKernelStatusPayload, isEnglishLocale,
    });

    const resolveDownloadProxy = async (
        options: unknown,
        allowManagedProxyId: boolean,
    ): Promise<string | undefined> => {
        if (options && typeof options === 'object') {
            const raw = options as Record<string, unknown>;
            if ('proxyId' in raw) {
                if (!allowManagedProxyId || typeof raw.proxyId !== 'string' || !raw.proxyId.trim()) {
                    throw new Error('下载代理无效，已阻止直连');
                }
                const address = await proxyManager.ensureStarted(validateId(raw.proxyId));
                if (!address?.trim()) throw new Error('下载代理无效，已阻止直连');
                return address;
            }
            if (raw.useGlobalProxy) {
                const gp = settingsManager.getSettings().globalProxy;
                if (gp?.enabled && gp.address?.trim()) return gp.address;
                throw new Error('下载代理无效，已阻止直连');
            }
            return undefined;
        }
        return undefined;
    };

    const sendDownloadProgress = (progress: unknown) => {
        const win = getMainWindow();
        if (win && !win.isDestroyed()) {
            win.webContents.send('kernel-download-progress', progress);
        }
    };

    const sanitizeAuditQuery = (raw: unknown): Record<string, unknown> => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
        const obj = raw as Record<string, unknown>;
        const safe: Record<string, unknown> = {};
        if (typeof obj.date === 'string' && obj.date.trim()) {
            safe.date = obj.date.trim().slice(0, 24);
        }
        if (typeof obj.category === 'string' && obj.category.trim()) {
            safe.category = obj.category.trim().slice(0, 32);
        }
        if (typeof obj.profileId === 'string' && obj.profileId.trim()) {
            safe.profileId = obj.profileId.trim().slice(0, 80);
        }
        if (
            typeof obj.relatedProxyId === 'string' &&
            obj.relatedProxyId.trim()
        ) {
            safe.relatedProxyId = obj.relatedProxyId.trim().slice(0, 80);
        }
        if (typeof obj.includeBoundProxy === 'boolean') {
            safe.includeBoundProxy = obj.includeBoundProxy;
        }
        if (typeof obj.proxyId === 'string' && obj.proxyId.trim()) {
            safe.proxyId = obj.proxyId.trim().slice(0, 80);
        }
        if (typeof obj.actor === 'string' && obj.actor.trim()) {
            safe.actor = obj.actor.trim().slice(0, 32);
        }
        if (typeof obj.level === 'string' && obj.level.trim()) {
            safe.level = obj.level.trim().slice(0, 16);
        }
        if (typeof obj.search === 'string') {
            safe.search = obj.search.slice(0, 200);
        }
        if (typeof obj.limit === 'number' && Number.isFinite(obj.limit)) {
            safe.limit = Math.max(1, Math.min(5000, Math.floor(obj.limit)));
        }
        return safe;
    };

    ipcMain.handle('app:logs', () => applicationLogs.getLogs());
    ipcMain.handle('app:clear-logs', () => {
        applicationLogs.clearLogs();
        auditLogs?.clearSessionEntries();
    });

    ipcMain.handle('audit-logs:dates', async () => {
        if (!auditLogs) return [];
        return auditLogs.listDates();
    });

    ipcMain.handle('audit-logs:query', async (_, rawQuery: unknown = {}) => {
        const query = sanitizeAuditQuery(rawQuery);
        if (!auditLogs) {
            return {
                entries: applicationLogs.getLogs(),
                totalMatched: applicationLogs.getLogs().length,
                truncated: false,
                date: 'session',
                today: new Date().toISOString().slice(0, 10),
                retentionDays: 7,
            };
        }
        return auditLogs.queryLogs(query);
    });

    ipcMain.handle('audit-logs:clear', () => {
        applicationLogs.clearLogs();
        auditLogs?.clearSessionEntries();
    });

    ipcMain.handle('audit-logs:open-dir', async () => {
        const dir =
            auditLogs?.getStreamsDir() ||
            path.join(app.getPath('userData'), 'logs');
        fs.mkdirSync(dir, { recursive: true });
        const errMsg = await shell.openPath(dir);
        if (errMsg) {
            throw new Error(errMsg);
        }
        return true;
    });

    ipcMain.handle('audit-logs:export', async (_, rawQuery: unknown = {}) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            throw new Error('主窗口未初始化');
        }
        const isEn = isEnglishLocale();
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const saveRes = await dialog.showSaveDialog(mainWindow, {
            title: isEn ? 'Export Sanitized Audit Logs' : '导出脱敏审计日志',
            defaultPath: path.join(
                app.getPath('downloads'),
                `cabin-audit-logs-${stamp}.json`,
            ),
            filters: [{ name: 'JSON', extensions: ['json'] }],
        });
        if (saveRes.canceled || !saveRes.filePath) {
            return { canceled: true };
        }
        const query = sanitizeAuditQuery(rawQuery);
        const result = auditLogs
            ? await auditLogs.queryLogs({ ...query, limit: 5000 })
            : {
                  entries: applicationLogs.getLogs(),
                  totalMatched: applicationLogs.getLogs().length,
                  truncated: false,
                  date: 'session',
                  retentionDays: 7,
              };
        const payload = {
            schemaVersion: 1,
            exportedAt: new Date().toISOString(),
            appVersion: app.getVersion(),
            query,
            ...(result && typeof result === 'object' ? result : {}),
        };
        fs.writeFileSync(
            saveRes.filePath,
            JSON.stringify(payload, null, 2),
            'utf8',
        );
        shell.showItemInFolder(saveRes.filePath);
        return {
            canceled: false,
            filePath: saveRes.filePath,
            count: Array.isArray((result as { entries?: unknown[] })?.entries)
                ? (result as { entries: unknown[] }).entries.length
                : 0,
        };
    });

    ipcMain.handle('get-settings', async () => {
        try {
            return settingsManager.getSettings();
        } catch (error) {
            log.error('获取应用设置失败:', error);
            throw error;
        }
    });

    ipcMain.handle('save-settings', async (_, settings: unknown) => {
        try {
            const validSettings = sanitizeAppSettingsPayload(settings);
            const saved = await settingsManager.saveSettings(validSettings);
            if (saved) {
                onSettingsSaved();
            }
            return saved;
        } catch (error) {
            log.error('保存应用设置失败:', error);
            throw error;
        }
    });

    ipcMain.handle('kernels:status', () => getKernelStatusPayload());

    ipcMain.handle(
        'kernels:refresh-releases',
        async (_, options: unknown = undefined) => {
            const global = settingsManager.getSettings().globalProxy;
            const hasManaged = options && typeof options === 'object' && 'proxyId' in options;
            const proxyAddress = await resolveDownloadProxy(
                global?.enabled && !hasManaged ? { useGlobalProxy: true } : options, true,
            );
            await kernelManager.fetchAvailableReleases(proxyAddress);
            return getKernelStatusPayload();
        },
    );

    ipcMain.handle(
        'kernels:download',
        async (_, version: unknown, options: unknown = undefined) => {
            const validVersion = validateString(version, '内核版本号');
            const proxyAddress = await resolveDownloadProxy(options, true);
            const installed = await kernelManager.downloadAndInstall(
                validVersion,
                {
                    proxyAddress,
                    onProgress: sendDownloadProgress,
                },
            );
            return {
                installed,
                status: getKernelStatusPayload(),
            };
        },
    );

    ipcMain.handle(
        'kernels:cancel-download',
        (_, target: unknown = 'fingerprint-chromium') =>
            kernelManager.cancelDownload(
                target === 'sing-box' ? 'sing-box' : 'fingerprint-chromium',
            ),
    );

    ipcMain.handle(
        'kernels:refresh-singbox-releases',
        async (_, options: unknown = undefined) => {
            const proxyAddress = await resolveDownloadProxy(options, false);
            await kernelManager.fetchAvailableSingboxReleases(proxyAddress);
            return getKernelStatusPayload();
        },
    );

    ipcMain.handle(
        'kernels:download-singbox',
        async (_, version: unknown, options: unknown = undefined) => {
            const validVersion = validateString(version, 'sing-box 版本号');
            const proxyAddress = await resolveDownloadProxy(options, false);
            const installed = await kernelManager.downloadAndInstallSingbox(
                validVersion,
                {
                    proxyAddress,
                    onProgress: sendDownloadProgress,
                },
            );
            return {
                installed,
                status: getKernelStatusPayload(),
            };
        },
    );

    ipcMain.handle('kernels:import-local-singbox', async () => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            throw new Error('主窗口未初始化');
        }
        const isEn = isEnglishLocale();
        const result = await dialog.showOpenDialog(mainWindow, {
            title: isEn
                ? 'Select official sing-box archive or executable'
                : '选择 sing-box 官方安装包或可执行文件',
            properties: ['openFile'],
            filters: [
                {
                    name: isEn ? 'sing-box Core Files' : 'sing-box 核心文件',
                    extensions: ['zip', 'gz', 'exe'],
                },
                { name: isEn ? 'All Files' : '所有文件', extensions: ['*'] },
            ],
        });
        if (result.canceled || result.filePaths.length === 0) {
            return {
                canceled: true,
                status: getKernelStatusPayload(),
            };
        }
        const imported = await kernelManager.importLocalSingbox(
            result.filePaths[0],
        );
        return {
            canceled: false,
            installed: imported,
            status: getKernelStatusPayload(),
        };
    });

    ipcMain.handle('kernels:set-active-singbox', (_, kernelId: unknown) => {
        const validKernelId = validateString(kernelId, 'sing-box 核心ID');
        kernelManager.setActiveSingbox(validKernelId);
        return getKernelStatusPayload();
    });

    ipcMain.handle('kernels:remove-singbox', (_, kernelId: unknown) => {
        const validKernelId = validateString(kernelId, 'sing-box 核心ID');
        kernelManager.removeSingbox(validKernelId);
        return getKernelStatusPayload();
    });

    ipcMain.handle(
        'kernels:import-local',
        async (_, mode: unknown = 'file') => {
            const mainWindow = getMainWindow();
            if (!mainWindow) {
                throw new Error('主窗口未初始化');
            }
            const isEn = isEnglishLocale();
            const isFolder = mode === 'folder';
            const platformTitle = isEn
                ? 'Select privacy browser package or executable'
                : '选择防关联浏览器安装包或可执行文件';
            const platformFilters =
                process.platform === 'darwin'
                    ? [
                          {
                              name: isEn
                                  ? 'macOS Chromium Kernel'
                                  : 'macOS Chromium 内核',
                              extensions: ['dmg', 'zip', 'app'],
                          },
                          {
                              name: isEn ? 'All Files' : '所有文件',
                              extensions: ['*'],
                          },
                      ]
                    : process.platform === 'linux'
                      ? [
                            {
                                name: isEn
                                    ? 'Linux browser package'
                                    : 'Linux 浏览器内核包',
                                extensions: ['xz', 'gz', 'zip'],
                            },
                            {
                                name: isEn ? 'All Files' : '所有文件',
                                extensions: ['*'],
                            },
                        ]
                      : [
                            {
                                name: isEn
                                    ? 'Windows browser package or executable'
                                    : 'Windows 浏览器内核包或程序',
                                extensions: ['zip', 'exe'],
                            },
                            {
                                name: isEn ? 'All Files' : '所有文件',
                                extensions: ['*'],
                            },
                        ];
            const result = await dialog.showOpenDialog(mainWindow, {
                title: isFolder
                    ? isEn
                        ? 'Select Privacy Browser Folder'
                        : '选择指纹内核所在目录'
                    : platformTitle,
                properties: isFolder ? ['openDirectory'] : ['openFile'],
                filters: isFolder ? undefined : platformFilters,
            });
            if (result.canceled || result.filePaths.length === 0) {
                return {
                    canceled: true,
                    status: getKernelStatusPayload(),
                };
            }
            const imported = await kernelManager.importLocalKernel(
                result.filePaths[0],
            );
            return {
                canceled: false,
                installed: imported,
                status: getKernelStatusPayload(),
            };
        },
    );

    ipcMain.handle('kernels:verify', async (_, kernelId: unknown) => {
        const verified = await kernelManager.verifyForLaunch(validateString(kernelId, '内核ID'));
        return { files: verified.files, treeSha256: verified.treeSha256, status: getKernelStatusPayload() };
    });

    ipcMain.handle('kernels:set-active', async (_, kernelId: unknown) => {
        const validKernelId = validateString(kernelId, '内核ID');
        await kernelManager.setActiveKernel(validKernelId);
        return getKernelStatusPayload();
    });

    ipcMain.handle('kernels:remove-superseded', async (_, ids: unknown) => {
        if (!Array.isArray(ids)) throw new Error('内核 ID 无效');
        await kernelManager.removeSuperseded(ids);
        return getKernelStatusPayload();
    });

    ipcMain.handle('kernels:remove', (_, kernelId: unknown) => {
        const validKernelId = validateString(kernelId, '内核ID');
        kernelManager.removeKernel(validKernelId);
        return getKernelStatusPayload();
    });

    ipcMain.handle('kernels:open-dir', async (_, rawTarget: unknown = 'kernels') => {
        const target =
            rawTarget === 'sing-box' ||
            rawTarget === 'fingerprint-chromium' ||
            rawTarget === 'system-chrome'
                ? rawTarget
                : 'kernels';

        if (target === 'system-chrome') {
            const chromePath = chromeManager.getSystemChromePath();
            if (!chromePath || !fs.existsSync(chromePath)) {
                return false;
            }
            shell.showItemInFolder(chromePath);
            return true;
        }

        if (target === 'sing-box') {
            const activeSingbox = kernelManager.getActiveSingbox();
            if (activeSingbox?.executablePath && fs.existsSync(activeSingbox.executablePath)) {
                shell.showItemInFolder(activeSingbox.executablePath);
                return true;
            }
            const dir = kernelManager.getSingboxDir();
            fs.mkdirSync(dir, { recursive: true });
            const errMsg = await shell.openPath(dir);
            if (errMsg) {
                throw new Error(errMsg);
            }
            return true;
        }

        if (target === 'fingerprint-chromium') {
            const activeKernel = kernelManager.getActiveKernel();
            if (activeKernel?.executablePath && fs.existsSync(activeKernel.executablePath)) {
                shell.showItemInFolder(activeKernel.executablePath);
                return true;
            }
        }

        const dir = kernelManager.getKernelsDir();
        fs.mkdirSync(dir, { recursive: true });
        const errMsg = await shell.openPath(dir);
        if (errMsg) {
            throw new Error(errMsg);
        }
        return true;
    });

    ipcMain.handle('app:get-info', () => {
        const win = getMainWindow();
        return {
            version: app.getVersion(),
            platform: process.platform,
            windowVisible: Boolean(
                win && !win.isDestroyed() && win.isVisible(),
            ),
        };
    });

    ipcMain.handle('app:open-external', async (_, rawUrl: unknown) => {
        let url: string;
        try {
            url = validateOfficialProjectUrl(rawUrl, kernelManager.browserCatalog.snapshot().manifest);
        } catch {
            throw new Error(isEnglishLocale() ? 'Only official project pages are allowed' : '仅允许打开官方项目页面');
        }
        await shell.openExternal(url);
        return true;
    });

    const fetchLatestReleasePayload = async (
        currentVersion: string,
        proxyAddress: string | undefined,
        timeoutMs: number,
    ): Promise<Record<string, unknown>> => {
        const userAgent = `Cabin/${currentVersion}`;
        try {
            return (await fetchOfficialGitHubJson(APP_RELEASES_API_URL, {
                proxyAddress,
                timeoutMs,
                userAgent,
            })) as Record<string, unknown>;
        } catch (apiErr) {
            // Fall back to github.com/releases/latest redirect + SHA256SUMS.txt
            // when anonymous api.github.com requests hit IP rate limits (HTTP 403/429).
            try {
                const redirectedUrl = await resolveOfficialGitHubRedirect(
                    `${APP_REPO_URL}/releases/latest`,
                    { proxyAddress, timeoutMs, userAgent },
                );
                const { tagName } = parseLatestReleaseTagFromLocation(
                    redirectedUrl,
                    APP_REPO_URL,
                );
                let sumsText = '';
                try {
                    sumsText = await fetchOfficialGitHubText(
                        `${APP_REPO_URL}/releases/download/${encodeURIComponent(tagName)}/SHA256SUMS.txt`,
                        { proxyAddress, timeoutMs, userAgent },
                    );
                } catch {
                    // Older releases without SHA256SUMS.txt can still report version & release page.
                }
                return buildReleasePayloadFromTagAndSums({
                    repoUrl: APP_REPO_URL,
                    tagName,
                    sumsText,
                }) as Record<string, unknown>;
            } catch {
                throw apiErr;
            }
        }
    };

    ipcMain.handle('app:check-update', async () => {
        const currentVersion = app.getVersion();
        const globalProxy = settingsManager.getSettings().globalProxy;
        const proxyAddress =
            globalProxy?.enabled && globalProxy.address?.trim()
                ? globalProxy.address.trim()
                : undefined;

        let payload: Record<string, unknown>;
        try {
            payload = await fetchLatestReleasePayload(
                currentVersion,
                proxyAddress,
                10000,
            );
        } catch (err) {
            const msg = err instanceof Error ? err.message : '';
            if (msg.includes('超时')) {
                throw new Error('检查更新超时，请稍后重试');
            }
            if (
                msg.startsWith('HTTP ') ||
                msg.includes('解析版本信息') ||
                msg.includes('代理')
            ) {
                throw new Error(msg);
            }
            throw new Error('网络不可达，无法检查更新');
        }

        const rawTag = String(payload.tag_name || '').trim();
        const latestVersion = rawTag.replace(/^v/i, '');
        if (!latestVersion) {
            throw new Error('未获取到有效版本号');
        }
        const htmlUrl =
            typeof payload.html_url === 'string' &&
            payload.html_url.startsWith(`${APP_REPO_URL}/`)
                ? payload.html_url
                : `${APP_REPO_URL}/releases`;
        const { installer, checksumAsset } = selectPlatformReleaseAsset(
            Array.isArray(payload.assets) ? payload.assets : [],
            process.platform,
            process.arch,
        );
        return {
            currentVersion,
            latestVersion,
            hasUpdate: isNewerCabinRelease(currentVersion, rawTag, payload.assets),
            releaseUrl: htmlUrl,
            canDownloadAsset: Boolean(installer && checksumAsset),
            assetName: installer?.name,
            assetSizeBytes: installer?.sizeBytes,
            publishedAt:
                typeof payload.published_at === 'string'
                    ? payload.published_at
                    : undefined,
        };
    });

    ipcMain.handle('app:download-update', async () => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            throw new Error('主窗口未初始化');
        }
        const isEn = isEnglishLocale();
        const currentVersion = app.getVersion();
        const globalProxy = settingsManager.getSettings().globalProxy;
        const proxyAddress =
            globalProxy?.enabled && globalProxy.address?.trim()
                ? globalProxy.address.trim()
                : undefined;

        const payload = await fetchLatestReleasePayload(
            currentVersion,
            proxyAddress,
            12000,
        );
        if (!isNewerCabinRelease(currentVersion, payload.tag_name, payload.assets)) {
            throw new Error(isEn ? 'No newer Cabin release is available.' : '暂无更新的 Cabin 版本。');
        }

        const { installer, checksumAsset } = selectPlatformReleaseAsset(
            Array.isArray(payload.assets) ? payload.assets : [],
            process.platform,
            process.arch,
        );
        if (!installer || !checksumAsset) {
            throw new Error('当前平台暂无可自动校验的官方安装包，请前往 Releases 页面手动下载');
        }

        const sumsText = await fetchOfficialGitHubText(
            checksumAsset.downloadUrl,
            {
                proxyAddress,
                timeoutMs: 15000,
                userAgent: `Cabin/${currentVersion}`,
            },
        );
        const expectedSha256 = parseSha256Sums(sumsText, installer.name);

        const saveRes = await dialog.showSaveDialog(mainWindow, {
            title: isEn ? 'Save Official Installer' : '保存官方安装包',
            defaultPath: path.join(app.getPath('downloads'), installer.name),
        });
        if (saveRes.canceled || !saveRes.filePath) {
            return { canceled: true };
        }

        const tempFile = `${saveRes.filePath}.part-${Date.now()}`;
        try {
            const resStream = await openOfficialGitHubStream(
                installer.downloadUrl,
                {
                    proxyAddress,
                    timeoutMs: 60000,
                    userAgent: `Cabin/${currentVersion}`,
                },
            );
            const hash = crypto.createHash('sha256');
            const writer = fs.createWriteStream(tempFile);
            await new Promise<void>((resolve, reject) => {
                resStream.on('data', (chunk: Buffer) => {
                    hash.update(chunk);
                });
                resStream.on('error', reject);
                writer.on('error', reject);
                writer.on('finish', resolve);
                resStream.pipe(writer);
            });
            const actualSha256 = hash.digest('hex').toLowerCase();
            if (actualSha256 !== expectedSha256) {
                throw new Error(
                    `安装包 SHA-256 校验失败（期望 ${expectedSha256.slice(0, 12)}…，实际 ${actualSha256.slice(0, 12)}…），已中止安装`,
                );
            }
            fs.renameSync(tempFile, saveRes.filePath);
            shell.showItemInFolder(saveRes.filePath);
            return {
                canceled: false,
                filePath: saveRes.filePath,
                fileName: installer.name,
                sha256: actualSha256,
            };
        } catch (error) {
            try {
                fs.rmSync(tempFile, { force: true });
            } catch {
                /* ignore */
            }
            throw error;
        }
    });

    ipcMain.handle('app:export-diagnostics', async () => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            throw new Error('主窗口未初始化');
        }
        const isEn = isEnglishLocale();
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const saveRes = await dialog.showSaveDialog(mainWindow, {
            title: isEn
                ? 'Export Sanitized Diagnostics'
                : '导出脱敏诊断报告',
            defaultPath: path.join(
                app.getPath('downloads'),
                `cabin-diagnostics-${stamp}.json`,
            ),
            filters: [{ name: 'JSON', extensions: ['json'] }],
        });
        if (saveRes.canceled || !saveRes.filePath) {
            return { canceled: true };
        }

        const settings = settingsManager.getSettings();
        const kernelStatus = getKernelStatusPayload();
        const activeKernel = kernelManager.getActiveKernel();
        const activeSingbox = kernelManager.getActiveSingbox();
        const envs = await chromeManager.getAllEnvironments();
        const deleted = await chromeManager.getDeletedEnvironments();
        const proxies = proxyManager.list();

        const bundle = buildSanitizedSupportBundle({
            appVersion: app.getVersion(),
            locale: settings.locale || 'en-US',
            platform: process.platform,
            arch: process.arch,
            osRelease: os.release(),
            electronVersion: process.versions.electron || '',
            chromeVersion: process.versions.chrome || '',
            nodeVersion: process.version,
            dbIntegrity: chromeManager.checkDatabaseIntegrity(),
            sharedProfileDirectories: countSharedProfileDirectories([...envs, ...deleted]),
            activeProfiles: envs.length,
            deletedProfiles: deleted.length,
            runningProfiles: chromeManager.getRunningEnvironmentSummary().count,
            systemChromeAvailable: kernelStatus.systemChromeAvailable,
            activePrivacyKernelVersion: activeKernel?.version || null,
            activeSingboxVersion: activeSingbox?.version || '1.14.4',
            proxies,
            automation: getAutomationStatus(),
            recentLogs: auditLogs
                ? auditLogs.getSessionEntries()
                : applicationLogs.getLogs(),
        });

        fs.writeFileSync(
            saveRes.filePath,
            JSON.stringify(bundle, null, 2),
            'utf8',
        );
        shell.showItemInFolder(saveRes.filePath);
        return {
            canceled: false,
            filePath: saveRes.filePath,
        };
    });

    ipcMain.handle('backup:export', async (_, password: unknown) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            throw new Error('主窗口未初始化');
        }
        const validPassword = validateBackupPassword(password);
        const isEn = isEnglishLocale();
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const saveRes = await dialog.showSaveDialog(mainWindow, {
            title: isEn ? 'Export Encrypted Backup' : '导出加密备份',
            defaultPath: path.join(
                app.getPath('downloads'),
                `cabin-backup-${stamp}.mcbackup`,
            ),
            filters: [
                {
                    name: isEn
                        ? 'Cabin Encrypted Backup'
                        : 'Cabin 加密备份',
                    extensions: ['mcbackup'],
                },
            ],
        });
        if (saveRes.canceled || !saveRes.filePath) {
            return { canceled: true };
        }
        const encryptedText = await backupService.exportEncryptedBackup(
            validPassword,
        );
        fs.writeFileSync(saveRes.filePath, encryptedText, 'utf8');
        shell.showItemInFolder(saveRes.filePath);
        return {
            canceled: false,
            filePath: saveRes.filePath,
        };
    });

    ipcMain.handle('backup:restore', async (_, password: unknown) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            throw new Error('主窗口未初始化');
        }
        const validPassword = validateBackupPassword(password);
        const isEn = isEnglishLocale();
        const openRes = await dialog.showOpenDialog(mainWindow, {
            title: isEn ? 'Select Encrypted Backup' : '选择加密备份文件',
            properties: ['openFile'],
            filters: [
                {
                    name: isEn
                        ? 'Cabin Encrypted Backup'
                        : 'Cabin 加密备份',
                    extensions: ['mcbackup'],
                },
                { name: isEn ? 'All Files' : '所有文件', extensions: ['*'] },
            ],
        });
        if (openRes.canceled || openRes.filePaths.length === 0) {
            return { canceled: true };
        }
        const rawContent = fs.readFileSync(openRes.filePaths[0], 'utf8');
        const summary = await backupService.restoreEncryptedBackup(
            rawContent,
            validPassword,
        );
        onSettingsSaved();
        return {
            canceled: false,
            ...summary,
        };
    });

    ipcMain.handle('window:set-theme', (_, theme: unknown, isDark: unknown) => {
        if (theme === 'system' || theme === 'light' || theme === 'dark') {
            nativeTheme.themeSource = theme;
        }
        const dark =
            typeof isDark === 'boolean'
                ? isDark
                : nativeTheme.shouldUseDarkColors;
        updateWindowAppearance(dark);
        return true;
    });

    ipcMain.handle('settings:open-config-dir', async () => {
        const dir = app.getPath('userData');
        fs.mkdirSync(dir, { recursive: true });
        const errMsg = await shell.openPath(dir);
        if (errMsg) {
            throw new Error(errMsg);
        }
        return true;
    });

    ipcMain.handle('settings:open-data-dir', async () => {
        const dir =
            settingsManager.getSettings().dataPath || app.getPath('userData');
        fs.mkdirSync(dir, { recursive: true });
        const errMsg = await shell.openPath(dir);
        if (errMsg) {
            throw new Error(errMsg);
        }
        return true;
    });

    ipcMain.handle('select-folder', async () => {
        try {
            const mainWindow = getMainWindow();
            if (!mainWindow) {
                throw new Error('主窗口未初始化');
            }
            const isEn = isEnglishLocale();
            return await dialog.showOpenDialog(mainWindow, {
                properties: ['openDirectory', 'createDirectory'],
                title: isEn ? 'Select Data Storage Folder' : '选择数据存储位置',
            });
        } catch (error) {
            log.error('选择文件夹失败:', error);
            throw error;
        }
    });
}
