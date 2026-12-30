// Public upstream metadata is untrusted. A scan never updates Cabin's catalog,
// executes a downloaded file or follows any asset URL supplied by the API.
import { catalogSources } from '../electron/domain/browserCatalog.js';
import { getKernelCatalog } from '../electron/domain/kernelPolicy.js';
import { verifyGitHubBuild } from '../electron/drivers/browserCatalogSignature.js';
import { fetchOfficialGitHubJson } from '../electron/drivers/githubProxyTransport.js';

const api = async path => fetchOfficialGitHubJson('https://api.github.com/repos/' + path, {
    maxBytes: 6 * 1024 * 1024, signal: AbortSignal.timeout(20000),
});

function targetOf(name) {
    if (/(?:-win\.x86_64|_windows_x64)\.zip$/.test(name)) return 'win32-x64';
    if (/(?:-lin\.x86_64\.zip|-x86_64_linux\.tar\.xz)$/.test(name)) return 'linux-x64';
    if (/_macos(?:_arm64)?\.dmg$/.test(name)) return 'darwin-arm64';
    return null;
}

export function selectCandidates(source, releases, manifest) {
    const known = Object.keys(source.entries).flatMap(target =>
        getKernelCatalog(...target.split('-'), manifest).filter(item => item.provider === source.provider));
    const candidates = [];
    for (const release of releases) {
        if (release.draft || typeof release.tag_name !== 'string' ||
            !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(release.tag_name) || !Array.isArray(release.assets)) continue;
        for (const { name, size, digest } of release.assets) {
            const target = typeof name === 'string' && targetOf(name);
            if (!target || !Object.hasOwn(source.entries, target) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/.test(name) ||
                !Number.isSafeInteger(size) || size <= 0) continue;
            const sha256 = /^sha256:[0-9a-f]{64}$/.test(digest) ? digest.slice(7) : null;
            const existing = known.find(item => item.tag === release.tag_name && item.assetName === name);
            if (existing && existing.sha256 === sha256 && existing.sizeBytes === size) continue;
            // Check replacements first. A past release with changed bytes is an
            // incident even when a newer release already exists for this target.
            if (!existing && known.some(item => item.platform + '-' + item.arch === target &&
                Date.parse(item.publishedAt) > Date.parse(release.published_at))) continue;
            candidates.push({
                provider: source.provider, repository: source.repository, tag: release.tag_name, target,
                name, sizeBytes: size, sha256,
                state: existing ? 'changed' : !sha256 ? 'missing-digest' :
                    manifest.revokedSha256?.includes(sha256) ? 'revoked' : 'candidate',
            });
        }
    }
    return candidates;
}

export async function discoverCandidates(manifest, get = api) {
    const results = await Promise.all(catalogSources().map(async source => {
        const releases = await get(source.repository + '/releases?per_page=10');
        if (!Array.isArray(releases)) throw new Error('Invalid upstream release list');
        return selectCandidates(source, releases, manifest);
    }));
    return results.flat();
}

export function assertRuntimeReview(release, review) {
    const { archive, runtime } = review;
    if (!archive || !runtime ||
        [archive, runtime].some(item => item.id !== release.id || item.platform !== release.platform ||
            item.arch !== release.arch || item.archive !== release.sha256 || item.tree !== release.treeSha256 ||
            item.executable !== release.executableSha256) ||
        archive.provenance !== 'verified' || !(archive.files > 0) ||
        runtime.protocol !== release.protocol || runtime.passed !== true ||
        (release.supportsProxy && runtime.proxyFailureBlocked !== true) ||
        (release.supportsCdp && runtime.guardedCdp !== true)) {
        throw new Error('Missing package or runtime evidence for ' + release.id);
    }
}

// Look up the signed build for the reviewed bytes, then check source and the
// public release separately. The maintainer must still review the actual diff.
export async function checkUpstream(release, get = api) {
    const { repository, tag, sourceCommit, patches, sha256, provenance } = release;
    if (!release.provenanceVerified) throw new Error('Missing reviewed provenance for ' + release.id);
    const apiRoot = repository + '/';
    const published = await get(apiRoot + 'releases/tags/' + tag);
    const asset = published.assets?.find(item => item.name === release.assetName);
    if (published.draft || published.tag_name !== tag || asset?.digest !== 'sha256:' + sha256 ||
        asset.size !== release.sizeBytes) throw new Error('Release asset mismatch for ' + release.id);
    const files = await get(apiRoot + 'git/trees/' + sourceCommit + '?recursive=1');
    const present = name => files.tree.some(file => file.type === 'blob' && file.path === name);
    if (files.truncated || !present(provenance.workflow) ||
        !files.tree.some(file => file.type === 'blob' && /^licen[sc]e(\.[\w-]+)?$/i.test(file.path)) ||
        !files.tree.some(file => file.type === 'blob' && file.path.startsWith(patches + '/') &&
            /\.(patch|diff)$/i.test(file.path))) throw new Error('Source files missing for ' + release.id);
    const result = await get(apiRoot + 'attestations/sha256:' + sha256);
    const proof = result.attestations?.find(item => {
        try {
            return new URL(item.bundle_url).pathname.endsWith('/' + provenance.attestation + '.json.sn');
        } catch { return false; }
    });
    let verified;
    try {
        verified = proof && verifyGitHubBuild(proof.bundle, {
            repository: 'https://github.com/' + repository, ref: provenance.ref, path: provenance.workflow,
            constraints: [10, 13, 19].map(oid => [oid, sourceCommit]),
        });
    } catch { /* Do not relay any remote content. */ }
    if (!verified?.subjects?.some(subject => subject.name === release.assetName && subject.digest?.sha256 === sha256)) {
        throw new Error('Attestation mismatch for ' + release.id);
    }
}
