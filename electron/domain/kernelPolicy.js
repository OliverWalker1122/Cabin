import { createRequire } from 'node:module';
import { camouCanConfigureCores } from './camouConfig.js';
import { browserControl, isKernelId } from './browserControl.js';
import { recommendedUpgrade } from './kernelUpdates.js';

const require = createRequire(import.meta.url);
const BUNDLED_MANIFEST = require('./kernelManifest.json');

let cachedManifest = null;

export function loadKernelManifest(manifestInput = BUNDLED_MANIFEST) {
    if (manifestInput === BUNDLED_MANIFEST && cachedManifest) {
        return cachedManifest;
    }
    const parsed =
        typeof manifestInput === 'string'
            ? require(manifestInput)
            : manifestInput;
    if (
        !parsed ||
        typeof parsed !== 'object' ||
        !parsed.fingerprintChromium ||
        !parsed.singBox
    ) {
        throw new Error('kernelManifest.json 格式无效');
    }
    if (manifestInput === BUNDLED_MANIFEST) {
        cachedManifest = parsed;
    }
    return parsed;
}

export function compareDotVersions(a, b) {
    const parseParts = (ver) =>
        String(ver || '')
            .trim()
            .replace(/^v/i, '')
            .split(/[^0-9]+/)
            .filter(Boolean)
            .map((part) => Number.parseInt(part, 10));

    const partsA = parseParts(a);
    const partsB = parseParts(b);
    const maxLen = Math.max(partsA.length, partsB.length);
    for (let i = 0; i < maxLen; i += 1) {
        const numA = partsA[i] ?? 0;
        const numB = partsB[i] ?? 0;
        if (numA !== numB) return numA > numB ? 1 : -1;
    }
    return 0;
}

const digest = /^[0-9a-f]{64}$/;
const validPart = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

// Return evidence for evaluation separately from the desktop install list.
export function getKernelCatalog(
    platform = process.platform,
    arch = process.arch,
    manifest = loadKernelManifest(),
    locale = 'zh-CN',
) {
    const isEn = locale?.toLowerCase().startsWith('en');
    const releases = [];
    if (manifest.schemaVersion !== 2) return releases;
    const legacy = Object.entries(manifest.fingerprintChromium || {}).map(
        ([version, item]) => ({ ...item, version, tag: version }),
    );
    for (const info of [...legacy, ...(manifest.browsers || [])]) {
        const platformAsset = info.assets?.[platform];
        const asset = info.assets?.[platform + '-' + arch] ??
            (platformAsset?.arch === arch ? platformAsset : undefined);
        if (!asset || (asset.arch && asset.arch !== arch)) continue;
        const { provider, repository, version, revision, tag, sourceCommit } = info;
        if (info.sourceAuditable !== true || !/^[a-f0-9]{40}$/.test(sourceCommit || '') ||
            typeof info.patches !== 'string' || !info.patches.split('/').every(part => validPart.test(part)) ||
            !info.license || !info.baseline ||
            !/^[\w-]+\/[\w.-]+$/.test(repository) ||
            ![tag, version, asset.name, revision ?? '0'].every(part => typeof part === 'string' && validPart.test(part)) ||
            !digest.test(asset.sha256) || !Number.isSafeInteger(asset.sizeBytes) || asset.sizeBytes <= 0) continue;
        const control = browserControl(provider);
        if (!control.repository || control.repository !== repository) continue;
        const id = provider === 'adryfish' && !revision
            ? 'fingerprint-chromium-' + version
            : [provider, version, revision, platform, arch].filter(Boolean).join('-');
        const proof = asset.provenance;
        const provenanceVerified = Boolean(/^\d+$/.test(proof?.attestation) &&
            /^\.github\/workflows\/[\w-]+\.ya?ml$/.test(proof.workflow) &&
            /^refs\/(heads|tags)\/[\w./-]+$/.test(proof.ref) &&
            proof.verifiedSha256 === asset.sha256 && proof.commit === sourceCommit &&
            proof.repository === repository && proof.name === asset.name);
        const hasIntegrity = Boolean(typeof asset.entry === 'string' &&
            asset.entry.split('/').every(part => validPart.test(part)) && digest.test(asset.executableSha256) &&
            digest.test(asset.treeSha256));
        const review = asset.review ?? info.review;
        // A signed build cannot inherit a different revision's acceptance.
        // Preview drivers need explicit per-platform acceptance of these bytes.
        const accepted = !control.preview || asset.acceptedSha256 === asset.sha256;
        const approved = accepted && review === 'approved' && provenanceVerified &&
            asset.securityReviewed === true && asset.runtimeVerified === true;
        const legacyRelease = provider === 'adryfish' && version === '148.0.7778.215' &&
            !revision && review === 'legacy';
        // A preview is an explicit user choice, never a recommendation.
        // All source, build identity and payload requirements still apply.
        const preview = control.preview && review === 'preview' && provenanceVerified;
        const revoked = asset.revoked === true || Boolean(manifest.revokedSha256?.includes(asset.sha256));
        const installable = Boolean(hasIntegrity && !revoked && (preview || approved || legacyRelease));
        const recommended = Boolean(!manifest.suspendRecommendations && installable && approved && asset.recommended === true);
        const suffix = revoked ? (isEn ? 'Revoked' : '已撤销')
            : recommended ? (isEn ? 'Recommended' : '推荐')
            : legacyRelease ? (isEn ? 'Legacy' : '历史兼容')
            : preview ? (isEn ? 'Preview' : '预览版')
            : approved ? (isEn ? 'Reviewed' : '已验收')
            : (isEn ? 'Under review' : '待验收');
        const base = 'https://github.com/' + repository;
        const sourceTagUrl = base + '/tree/' + sourceCommit;
        const label = control.label + ' ' + version + (revision ? '-' + revision : '');
        releases.push({
            id, provider, platform, arch, version, revision, tag, repository, sourceCommit,
            baseline: info.baseline, license: info.license, patches: info.patches,
            family: control.family, protocol: control.protocol,
            supportsCdp: control.guarded && control.protocol === 'cdp' && asset.supportsCdp !== false,
            supportsCores: provider === 'adryfish' || camouCanConfigureCores(provider, platform),
            supportsProxy: !control.directOnly && asset.supportsProxy !== false, separateProfile: Boolean(control.separateProfile),
            testedProtocols: asset.testedProtocols,
            chromeMajor: control.family === 'chromium' ? Number.parseInt(version, 10) : undefined,
            name: label + ' (' + suffix + ')', publishedAt: info.publishedAt,
            sourceAuditable: true, sourceTagUrl, patchesUrl: sourceTagUrl + '/' + info.patches,
            attestationUrl: provenanceVerified ? base + '/attestations/' + proof.attestation : undefined,
            assetName: asset.name, downloadUrl: base + '/releases/download/' + tag + '/' + asset.name,
            sha256: asset.sha256, sizeBytes: asset.sizeBytes,
            entry: asset.entry, treeSha256: asset.treeSha256, executableSha256: asset.executableSha256,
            provenance: proof, provenanceVerified, review, recommended, installable, revoked,
        });
    }
    if (new Set(releases.map(item => item.id)).size !== releases.length) {
        throw new Error('受控清单存在重复的内核 ID');
    }
    return releases;
}

export function getAllowedFingerprintReleases(
    platform = process.platform,
    manifest = loadKernelManifest(),
    locale = 'zh-CN',
    arch = process.arch,
) {
    return getKernelCatalog(platform, arch, manifest, locale).filter(item => item.installable);
}

export function getAllowedSingboxReleases(
    platform = process.platform,
    arch = process.arch,
    manifest = loadKernelManifest(),
    locale = 'zh-CN',
) {
    const isEn =
        typeof locale === 'string' && locale.toLowerCase().startsWith('en');
    const key = `${platform}-${arch}`;
    const list = [];
    for (const [version, info] of Object.entries(manifest.singBox || {})) {
        const asset = info?.assets?.[key];
        if (!asset) continue;
        const suffix = isEn
            ? info.recommended
                ? 'Official Stable · Recommended'
                : 'Official Stable'
            : info.recommended
              ? '官方稳定版 · 推荐'
              : '官方稳定版';
        list.push({
            version,
            name: `sing-box v${version} (${suffix})`,
            publishedAt: info.publishedAt,
            assetName: asset.name,
            downloadUrl: `https://github.com/SagerNet/sing-box/releases/download/v${version}/${asset.name}`,
            releaseUrl: `https://github.com/SagerNet/sing-box/releases/tag/v${version}`,
            sha256: asset.sha256,
            sizeBytes: asset.sizeBytes,
            recommended: Boolean(info.recommended),
        });
    }
    return list;
}

export function assertAllowedFingerprintRelease(
    version,
    platform = process.platform,
    manifest = loadKernelManifest(),
    arch = process.arch,
) {
    const releases = getAllowedFingerprintReleases(platform, manifest, 'zh-CN', arch);
    const found = releases.find(item => item.id === version) ||
        releases.find(item => item.provider === 'adryfish' && !item.revision && item.version === version);
    if (!found) {
        throw new Error(
            `指纹内核版本 ${version} 不在受控白名单清单中，已禁止安装以保障兼容性`,
        );
    }
    return found;
}

export function assertAllowedSingboxRelease(
    version,
    platform = process.platform,
    arch = process.arch,
    manifest = loadKernelManifest(),
) {
    const releases = getAllowedSingboxReleases(platform, arch, manifest);
    const found = releases.find((item) => item.version === version);
    if (!found) {
        throw new Error(
            `sing-box 版本 ${version} 不在受控白名单清单中，已禁止安装以保障兼容性`,
        );
    }
    return found;
}

function pickCurrentInstalledVersion(items, activeId) {
    if (!Array.isArray(items) || items.length === 0) return null;
    if (activeId) {
        const active = items.find((item) => item?.id === activeId);
        if (active?.version) return active.version;
    }
    const sorted = [...items]
        .filter((item) => Boolean(item?.version))
        .sort((a, b) => compareDotVersions(b.version, a.version));
    return sorted[0]?.version || null;
}

export function matchInstalledRelease(record, releases) {
    if (!record || !isKernelId(record.id)) return null;
    const matches = releases.filter(release => {
        if (record.executableSha256 !== release.executableSha256 ||
            (record.treeSha256 && record.treeSha256 !== release.treeSha256) ||
            (record.archiveSha256 && record.archiveSha256 !== release.sha256)) return false;
        // Historical local IDs predate provider IDs and included a binary hash.
        return record.id === release.id ||
            (record.source === 'local-import' && (
                record.id === 'local-' + release.id ||
                (record.id === 'local-' + record.version + '-' + release.executableSha256.slice(0, 8) &&
                    /^(?:custom|local-\d+|\d+\.\d+\.\d+\.\d+)$/.test(record.version))
            ));
    });
    return matches.length === 1 ? matches[0] : null;
}

function displayVersion(release) {
    if (!release?.version) return null;
    return release.revision ? release.version + '-' + release.revision : release.version;
}

export function getKernelUpdateSummary({
    installedKernels = [],
    activeKernelId = null,
    installedSingbox = [],
    activeSingboxId = null,
    platform = process.platform,
    arch = process.arch,
    manifest = loadKernelManifest(),
    locale = 'zh-CN',
} = {}) {
    const fpReleases = getAllowedFingerprintReleases(
        platform,
        manifest,
        locale,
        arch,
    );
    const currentFp = installedKernels.find(item => item.id === activeKernelId);
    const currentRelease = matchInstalledRelease(currentFp, fpReleases);
    const upgrade = recommendedUpgrade(currentRelease, fpReleases);
    const recommendedFp = upgrade || (currentRelease?.recommended ? currentRelease : null) ||
        (!currentFp ? fpReleases.find(item => item.recommended) : null);
    const currentFpVersion = displayVersion(currentRelease || currentFp);
    const fpHasUpdate = Boolean(upgrade);

    const sbReleases = getAllowedSingboxReleases(
        platform,
        arch,
        manifest,
        locale,
    );
    const recommendedSb =
        sbReleases.find((item) => item.recommended) || sbReleases[0] || null;
    const currentSbVersion = pickCurrentInstalledVersion(
        installedSingbox,
        activeSingboxId,
    );
    const sbHasUpdate = Boolean(
        installedSingbox.length > 0 &&
            currentSbVersion &&
            recommendedSb?.version &&
            compareDotVersions(recommendedSb.version, currentSbVersion) > 0,
    );

    const updateCount = (fpHasUpdate ? 1 : 0) + (sbHasUpdate ? 1 : 0);

    return {
        policyMode: 'curated-manifest',
        manifestVersion: Number(manifest.schemaVersion) || 1,
        fingerprint: {
            hasUpdate: fpHasUpdate,
            currentVersion: currentFpVersion,
            recommendedVersion: displayVersion(recommendedFp),
            recommendedChromeMajor: recommendedFp?.chromeMajor || null,
            recommendedName: recommendedFp?.name || null,
            installedCount: installedKernels.length,
        },
        singbox: {
            hasUpdate: sbHasUpdate,
            currentVersion: currentSbVersion,
            recommendedVersion: recommendedSb?.version || null,
            recommendedName: recommendedSb?.name || null,
            installedCount: installedSingbox.length,
        },
        hasAnyUpdate: updateCount > 0,
        updateCount,
    };
}
