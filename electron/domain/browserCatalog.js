import { createHash } from 'node:crypto';
import { browserControl, isKernelId } from './browserControl.js';
import { getKernelCatalog, loadKernelManifest } from './kernelPolicy.js';

// This channel carries data for adapters already shipped by Cabin. Never take
// code, command lines, URLs, trust roots or proxy policy from the publication.
export const CATALOG_REPOSITORY = 'OliverWalker1122/Cabin';
export const CATALOG_URL = 'https://raw.githubusercontent.com/' + CATALOG_REPOSITORY + '/browser-catalog/v1.json';
export const CATALOG_SUBJECT = 'browser-catalog-v1.json';
export const CATALOG_MAX_BYTES = 1024 * 1024;
export const CATALOG_LIFETIME = 30 * 86400000;
export const CATALOG_CLOCK_SKEW = 5 * 60000;

const hash = /^[a-f0-9]{64}$/;
const metadata = ['provider', 'version', 'revision', 'tag', 'baseline', 'publishedAt',
    'repository', 'sourceCommit', 'patches', 'license', 'sourceAuditable', 'assets'];
const artifact = ['name', 'entry', 'sha256', 'sizeBytes', 'treeSha256', 'executableSha256',
    'provenance', 'review', 'testedProtocols', 'securityReviewed', 'runtimeVerified',
    'acceptedSha256', 'recommended', 'supportsProxy', 'supportsCdp'];
const proof = ['attestation', 'commit', 'repository', 'name', 'workflow', 'ref', 'verifiedSha256'];

function requireValid(valid) {
    if (!valid) throw new Error('浏览器版本清单格式或准入证据无效');
}

function fields(value, allowed) {
    requireValid(value && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).every(key => allowed.includes(key)));
}

export function catalogDigest(payload) {
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function catalogTime(value) {
    const stamp = Date.parse(value);
    requireValid(typeof value === 'string' && Number.isFinite(stamp) && new Date(stamp).toISOString() === value);
    return stamp;
}

// Derive the boundaries from the shipped adapter and its reviewed packages.
// Adding another supplier, license, platform or entry point requires a Cabin review.
export function catalogSources() {
    const { browsers, fingerprintChromium } = loadKernelManifest();
    return [Object.values(fingerprintChromium)[0], ...browsers].map(build => ({
        provider: build.provider, repository: build.repository, license: build.license, patches: build.patches,
        entries: Object.fromEntries(Object.entries(build.assets).map(([key, asset]) =>
            [asset.arch ? key + '-' + asset.arch : key, asset.entry])),
    }));
}

function inspectArtifact(build, target, asset, source) {
    fields(asset, artifact);
    fields(asset.provenance, proof);
    const control = browserControl(build.provider);
    const { testedProtocols, provenance } = asset;
    requireValid(Object.hasOwn(source.entries, target) && asset.entry === source.entries[target] &&
        typeof asset.name === 'string' && asset.name.length <= 200 && /\.(zip|tar\.xz|tar\.gz|dmg)$/.test(asset.name) &&
        [asset.sha256, asset.treeSha256, asset.executableSha256].every(s => typeof s === 'string' && hash.test(s)) &&
        asset.acceptedSha256 === asset.sha256 && asset.runtimeVerified === true &&
        ['securityReviewed', 'recommended', 'supportsProxy', 'supportsCdp']
            .every(key => asset[key] === undefined || typeof asset[key] === 'boolean') &&
        Array.isArray(testedProtocols) && testedProtocols.includes(control.protocol) &&
        testedProtocols.every(name => name === control.protocol || (name === 'bidi' && control.family === 'gecko')) &&
        (!asset.supportsProxy || !control.directOnly) && (!asset.supportsCdp || control.guarded) &&
        typeof provenance.attestation === 'string' && typeof provenance.ref === 'string' &&
        typeof provenance.workflow === 'string' && !provenance.ref.includes('..') &&
        (asset.review === 'approved' || (asset.review === 'preview' && !asset.recommended)));
    const [platform, arch] = target.split('-');
    const [release] = getKernelCatalog(platform, arch, {
        schemaVersion: 2, browsers: [{ ...build, assets: { [target]: asset } }],
    });
    requireValid(release?.installable && isKernelId(release.id) && release.provenanceVerified &&
        release.recommended === Boolean(asset.recommended));
    return release;
}

function identity(release) {
    return JSON.stringify([release.provider, release.version, release.revision, release.repository,
        release.tag, release.sourceCommit, release.baseline, release.patches, release.license,
        release.assetName, release.sizeBytes, release.sha256, release.entry, release.executableSha256,
        release.treeSha256, release.provenance?.workflow, release.provenance?.ref,
        release.provenance?.attestation]);
}

// Compile a complete overlay. A build can be promoted only with identical
// bytes and source identity. The legacy exception stays in the bundled file.
export function parseBrowserCatalog(payload) {
    fields(payload, ['schemaVersion', 'sequence', 'issuedAt', 'expiresAt', 'browsers', 'revokedSha256']);
    const { sequence, issuedAt, expiresAt, browsers, revokedSha256 } = payload;
    const lifetime = catalogTime(expiresAt) - catalogTime(issuedAt);
    requireValid(payload.schemaVersion === 1 && Number.isSafeInteger(sequence) && sequence >= 1 &&
        lifetime > 0 && lifetime <= CATALOG_LIFETIME && Array.isArray(browsers) && browsers.length <= 256 &&
        Array.isArray(revokedSha256) && revokedSha256.length <= 1024 &&
        revokedSha256.every(value => typeof value === 'string' && hash.test(value)) &&
        new Set(revokedSha256).size === revokedSha256.length);
    const base = loadKernelManifest();
    const sources = catalogSources();
    const builds = new Map();
    const identities = new Map();
    const recommended = new Set();
    const digests = new Map();
    for (const legacy of Object.values(base.fingerprintChromium)) {
        for (const asset of Object.values(legacy.assets)) digests.set(asset.sha256, 'legacy');
    }
    for (const info of base.browsers) {
        for (const [target, asset] of Object.entries(info.assets)) {
            const [platform, arch] = target.split('-');
            const [release] = getKernelCatalog(platform, arch, { schemaVersion: 2, browsers: [info] });
            builds.set(release.id, { ...info, assets: { [target]: asset } });
            digests.set(release.sha256, release.id);
        }
    }
    for (const info of browsers) {
        fields(info, metadata);
        const source = sources.find(item => item.provider === info.provider);
        requireValid(source && info.repository === source.repository && info.patches === source.patches &&
            info.license === source.license && typeof info.version === 'string' && /^\d+(\.\d+){1,4}$/.test(info.version) &&
            typeof info.revision === 'string' && /^(?:\d+|(?:alpha|beta|rc)\.\d+)$/.test(info.revision) &&
            typeof info.baseline === 'string' && /^\d+(\.\d+){1,4}$/.test(info.baseline) &&
            typeof info.sourceCommit === 'string' && typeof info.publishedAt === 'string' &&
            Number.isFinite(Date.parse(info.publishedAt)) && typeof info.tag === 'string' && info.tag.length <= 100);
        fields(info.assets, Object.keys(source.entries));
        requireValid(Object.keys(info.assets).length > 0);
        for (const [target, asset] of Object.entries(info.assets)) {
            const release = inspectArtifact(info, target, asset, source);
            const { id, sha256 } = release;
            const previous = builds.get(id);
            const [platform, arch] = target.split('-');
            requireValid(!identities.has(id) && (!digests.has(sha256) || digests.get(sha256) === id));
            if (previous) {
                const [known] = getKernelCatalog(platform, arch, { schemaVersion: 2, browsers: [previous] });
                requireValid(identity(release) === identity(known) && !known.revoked);
            }
            if (release.recommended) {
                const stream = info.provider + '-' + target;
                requireValid(!recommended.has(stream) && !revokedSha256.includes(sha256));
                recommended.add(stream);
            }
            identities.set(id, { identity: identity(release), sha256 });
            digests.set(sha256, id);
            builds.set(id, { ...info, assets: { [target]: asset } });
        }
    }
    const manifest = {
        ...base, browsers: [...builds.values()],
        revokedSha256: [...new Set([...(base.revokedSha256 || []), ...revokedSha256])],
    };
    return { sequence, issuedAt, expiresAt, digest: catalogDigest(payload), manifest, identities };
}

export function assertCatalogSuccessor(next, current, now = Date.now()) {
    if (catalogTime(next.issuedAt) > now + CATALOG_CLOCK_SKEW || catalogTime(next.expiresAt) <= now) {
        throw new Error('浏览器版本清单已过期或时间异常');
    }
    if (!current) return;
    if (next.sequence < current.sequence || (next.sequence === current.sequence && next.digest !== current.digest)) {
        throw new Error('浏览器版本清单序号回退或冲突');
    }
    const revoked = new Set(next.manifest.revokedSha256);
    if (current.manifest.revokedSha256.some(item => !revoked.has(item))) {
        throw new Error('浏览器版本清单丢失已有撤销记录');
    }
    for (const [id, prior] of current.identities) {
        const replacement = next.identities.get(id);
        // Retain revoked identities for downgrade protection and manual rescue.
        if (!replacement || replacement.identity !== prior.identity) {
            throw new Error('浏览器构建身份被替换或丢失');
        }
    }
}
