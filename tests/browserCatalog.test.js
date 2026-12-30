import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { TrustedRoot } from '@sigstore/protobuf-specs';
import { toTrustMaterial, Verifier } from '@sigstore/verify';
import {
    assertCatalogSuccessor, CATALOG_MAX_BYTES, CATALOG_SUBJECT, CATALOG_URL, catalogDigest, catalogSources, parseBrowserCatalog,
} from '../electron/domain/browserCatalog.js';
import { getKernelCatalog, loadKernelManifest } from '../electron/domain/kernelPolicy.js';
import { requestedUpgrade } from '../electron/domain/kernelUpdates.js';
import { validateOfficialProjectUrl } from '../electron/domain/officialProjectUrl.js';
import { BrowserCatalogStore } from '../electron/drivers/browserCatalogStore.js';
import { verifyBrowserCatalog } from '../electron/drivers/browserCatalogSignature.js';
import { assertOfficialGitHubUrl } from '../electron/drivers/githubProxyTransport.js';
import { KernelManager } from '../electron/services/kernelService.js';
import { assertRuntimeReview, checkUpstream, selectCandidates } from '../scripts/browser-catalog-review.mjs';

// Public fixture generated offline with @sigstore/mock, a throwaway CA, CT and
// Rekor logs. No production trust root can authenticate these synthetic builds.
const fixture = JSON.parse(await readFile(new URL('fixtures/browser-catalog-test.json', import.meta.url), 'utf8'));
const verifier = new Verifier(toTrustMaterial(TrustedRoot.fromJSON(fixture.root)));
const one = JSON.stringify(fixture.one);
const two = JSON.stringify(fixture.two);
const time = Date.parse(fixture.one.catalog.issuedAt) + 1000;
const expiry = Date.parse(fixture.one.catalog.expiresAt);
const verify = text => verifyBrowserCatalog(text, verifier);
const copy = () => structuredClone(fixture.one.catalog);
const windows = manifest => getKernelCatalog('win32', 'x64', manifest);
const newer = manifest => windows(manifest).find(item => item.revision === '3');

async function setup(t) {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'cabin-catalog-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const cache = path.join(dir, 'browser-catalog');
    const calls = [];
    const live = { response: one, now: time };
    const options = {
        verifier, now: () => live.now,
        fetchText: async (url, options) => {
            calls.push([url, options]);
            if (live.response instanceof Error) throw live.response;
            return live.response;
        },
    };
    const open = () => new BrowserCatalogStore(cache, options);
    return { dir, cache, calls, open, live, store: open() };
}

test('signed statements bind exact bytes, certificate, workflow, log inclusion and publication time', () => {
    assert.equal(verify(one).sequence, 1);
    assert.equal(verify(two).sequence, 2);
    assert.throws(() => verifyBrowserCatalog(one), /签名/);
    assert.throws(() => verify(JSON.stringify(fixture.other)), /签名/);
    assert.throws(() => verify('x'.repeat(CATALOG_MAX_BYTES + 1)), /签名/);
    for (const edit of [
        doc => { doc.catalog.sequence++; },
        doc => { doc.catalog.browsers[0].assets['win32-x64'].recommended = false; },
        doc => { doc.bundle.verificationMaterial.tlogEntries = []; },
        doc => { doc.bundle.dsseEnvelope.signatures[0].sig = 'AAAA'; },
        doc => { doc.bundle.dsseEnvelope.payloadType = 'application/json'; },
        doc => { doc.bundle = fixture.two.bundle; },
    ]) {
        const doc = structuredClone(fixture.one);
        edit(doc);
        assert.throws(() => verify(JSON.stringify(doc)), /签名/);
    }
    assert.throws(() => verifyBrowserCatalog(JSON.stringify({ ...fixture.one, root: fixture.root })), /签名/);
});

test('new browser releases share the shipped control and upgrade policy without replacing system or proxy software', () => {
    const { manifest } = verify(one);
    const current = windows(manifest).find(item => item.revision === '2');
    const target = newer(manifest);
    assert.ok(current.installable && target.installable && target.recommended);
    assert.equal(target.protocol, 'cdp');
    assert.equal(target.review, 'approved');
    assert.equal(manifest.singBox, loadKernelManifest().singBox);
    assert.equal(manifest.fingerprintChromium, loadKernelManifest().fingerprintChromium);
    assert.equal(requestedUpgrade({ kernelUpdatePolicy: 'auto' }, current, windows(manifest)).id, target.id);
    for (const policy of ['notify', 'pinned']) {
        assert.equal(requestedUpgrade({ kernelUpdatePolicy: policy }, current, windows(manifest)), null);
    }
    assert.throws(() => validateOfficialProjectUrl(target.attestationUrl));
    assert.equal(validateOfficialProjectUrl(target.attestationUrl, manifest), target.attestationUrl);
    assert.throws(() => validateOfficialProjectUrl(target.attestationUrl + '/other', manifest));
    assert.equal(newer(loadKernelManifest()), undefined);
    assert.deepEqual(getKernelCatalog('darwin', 'arm64', manifest), getKernelCatalog('darwin', 'arm64'));
});

test('admission rejects arbitrary execution fields, wrong providers, archives, platform and incomplete review', () => {
    for (const edit of [
        doc => { doc.singBox = {}; },
        doc => { doc.schemaVersion = 9; },
        doc => { doc.sequence = 0; },
        doc => { doc.expiresAt = doc.issuedAt; },
        doc => { doc.expiresAt = new Date(expiry + 1).toISOString(); },
        doc => { doc.revokedSha256 = ['bogus']; },
        doc => { doc.revokedSha256 = ['a'.repeat(64)]; },
        doc => { doc.browsers.push(doc.browsers[0]); },
        (_, info) => { info.provider = 'moltskin'; },
        (_, info) => { info.repository = 'someone/other'; },
        (_, info) => { info.provider = 'system-chrome'; },
        (_, info) => { info.assets['freebsd-x64'] = info.assets['linux-x64']; },
        (_, info) => { info.sourceAuditable = false; },
        (_, info) => { info.license = 'unknown'; },
        (_, info) => { info.patches = '../../outside'; },
        (_, info) => { info.sourceCommit = '1'.repeat(40); },
        (_, info) => { info.tag = '../../outside'; },
        (_, info) => { info.revision = '2'; },
        (_, __, asset) => { asset.name = '../payload.zip'; },
        (_, __, asset) => { asset.downloadUrl = 'https://example.invalid'; },
        (_, __, asset) => { asset.entry = 'malware.exe'; },
        (_, __, asset) => { asset.args = ['--other']; },
        (_, __, asset) => { asset.review = 'legacy'; },
        (_, __, asset) => { asset.review = 'preview'; },
        (_, __, asset) => { asset.testedProtocols = []; },
        (_, __, asset) => { asset.acceptedSha256 = '0'.repeat(64); },
        (_, __, asset) => { asset.provenance.verifiedSha256 = '0'.repeat(64); },
        (_, __, asset) => { asset.securityReviewed = false; },
        (_, __, asset) => { asset.runtimeVerified = false; },
    ]) {
        const doc = copy();
        const info = doc.browsers[0];
        edit(doc, info, info.assets['win32-x64']);
        assert.throws(() => parseBrowserCatalog(doc), undefined, String(edit));
    }
    const doc = copy();
    const gecko = structuredClone(loadKernelManifest().browsers.find(item => item.provider === 'camoucat'));
    doc.browsers = [gecko];
    for (const asset of Object.values(gecko.assets)) {
        asset.acceptedSha256 = asset.sha256;
        asset.runtimeVerified = true;
    }
    assert.ok(parseBrowserCatalog(doc));
    gecko.assets['win32-x64'].supportsProxy = true;
    assert.throws(() => parseBrowserCatalog(doc), /准入/);
});

test('monotonic revisions, immutable identities and cumulative revocation apply to each platform', () => {
    const first = verify(one);
    const second = verify(two);
    assertCatalogSuccessor(first, first, time);
    assertCatalogSuccessor(second, first, time);
    assert.throws(() => assertCatalogSuccessor(first, second, time), /回退/);
    assert.throws(() => assertCatalogSuccessor(first, null, expiry), /时间/);
    assert.throws(() => assertCatalogSuccessor(first, null, time - 3600000), /时间/);
    const doc = copy();
    doc.browsers[0].assets['linux-x64'].recommended = false;
    assert.throws(() => assertCatalogSuccessor(parseBrowserCatalog(doc), first, time), /冲突/);
    doc.sequence = 3;
    assert.throws(() => assertCatalogSuccessor(parseBrowserCatalog(doc), second, time), /撤销/);
    doc.browsers[0].assets['linux-x64'].treeSha256 = '1'.repeat(64);
    assert.throws(() => assertCatalogSuccessor(parseBrowserCatalog(doc), first, time), /替换/);
    doc.browsers = [];
    assert.throws(() => assertCatalogSuccessor(parseBrowserCatalog(doc), first, time), /丢失/);
    doc.revokedSha256 = [...second.manifest.revokedSha256];
    assert.throws(() => assertCatalogSuccessor(parseBrowserCatalog(doc), second, time), /丢失/);
    doc.browsers = structuredClone(fixture.two.catalog.browsers);
    assertCatalogSuccessor(parseBrowserCatalog(doc), second, time);
    assert.ok(windows(second.manifest).filter(item => item.provider === 'camouwolf')
        .every(item => item.revoked && !item.installable && !item.recommended));
    assert.ok(windows(second.manifest).find(item => item.provider === 'camoucat').installable);
    doc.revokedSha256.push(windows().find(item => item.provider === 'adryfish').sha256);
    assert.equal(windows(parseBrowserCatalog(doc).manifest).find(item => item.provider === 'adryfish').installable, false);
});

test('refresh uses only the fixed HTTPS endpoint and selected proxy, keeps the last trusted bytes on error', async t => {
    const { store, open, calls, cache, live } = await setup(t);
    assert.equal(store.snapshot().status.source, 'bundled');
    assert.equal(calls.length, 0);
    assert.equal(assertOfficialGitHubUrl(CATALOG_URL).href, CATALOG_URL);
    assert.throws(() => assertOfficialGitHubUrl(CATALOG_URL + '?mirror=1'));
    assert.throws(() => assertOfficialGitHubUrl(CATALOG_URL.replace('v1', 'other')));
    await assert.rejects(store.refresh('  '), /无法下载/);
    assert.equal(calls.length, 0);
    const proxy = 'socks5://127.0.0.1:1080';
    await store.refresh(proxy);
    assert.equal(calls[0][0], CATALOG_URL);
    assert.equal(calls[0][1].proxyAddress, proxy);
    assert.equal(calls[0][1].maxBytes, CATALOG_MAX_BYTES);
    assert.ok(calls[0][1].signal);
    const [filename] = (await readdir(cache)).filter(name => name.endsWith('.json'));
    const disk = () => readFile(path.join(cache, filename), 'utf8');
    assert.equal(await disk(), one);
    assert.equal(open().snapshot().status.sequence, 1);
    assert.equal(calls.length, 1);
    for (const response of ['{}', 'invalid', JSON.stringify(fixture.other), new Error('private route details')]) {
        live.response = response;
        await assert.rejects(store.refresh(proxy), error => !error.message.includes('private'));
        assert.equal(calls.at(-1)[1].proxyAddress, proxy);
        assert.equal(store.snapshot().status.sequence, 1);
        assert.equal(await disk(), one);
    }
    assert.equal(calls.length, 5);
    live.now = expiry;
    assert.equal(store.snapshot().canInstall, false);
    assert.equal(open().snapshot().status.source, 'expired');
    assert.ok(newer(store.snapshot().manifest).installable);
    assert.ok(!newer(store.snapshot().manifest).recommended);
    live.response = two;
    await assert.rejects(store.refresh(proxy), /时间/);
    assert.equal(await disk(), one);
});

test('out-of-order checks cannot roll back the cache, including after restart or a damaged local snapshot', async t => {
    const { store, open, cache, live } = await setup(t);
    let resolve;
    live.response = new Promise(done => { resolve = done; });
    const slow = store.refresh();
    live.response = two;
    await store.refresh();
    resolve(one);
    await assert.rejects(slow, /回退/);
    assert.equal(open().snapshot().status.sequence, 2);
    live.response = one;
    await assert.rejects(open().refresh(), /回退/);
    const files = (await readdir(cache)).filter(name => name.endsWith('.json'));
    assert.equal(files.length, 1);
    live.now = expiry;
    assert.ok(newer(open().snapshot().manifest).revoked);
    live.now = time;
    await rm(path.join(cache, files[0]));
    const lost = open();
    assert.equal(lost.snapshot().status.source, 'invalid');
    await assert.rejects(lost.refresh(), /冲突/);
    await writeFile(path.join(cache, files[0]), one);
    const damaged = open();
    assert.equal(damaged.snapshot().status.source, 'invalid');
    assert.deepEqual(windows(damaged.snapshot().manifest), []);
    await assert.rejects(damaged.refresh(), /冲突/);
    live.response = two;
    await damaged.refresh();
    assert.ok(newer(open().snapshot().manifest).revoked);
});

test('a failed cache write never activates an update only in memory', async t => {
    const { store, cache } = await setup(t);
    assert.equal(store.snapshot().status.source, 'bundled');
    await writeFile(cache, 'occupied');
    await assert.rejects(store.refresh(), /写入/);
    assert.equal(store.snapshot().status.source, 'bundled');
    assert.equal(await readFile(cache, 'utf8'), 'occupied');
});

test('KernelManager status, bindings, imports, downloads and upgrades share a revocation decision', async t => {
    const current = getKernelCatalog().find(item => item.provider === 'camouwolf');
    if (!current) return t.skip('No fixture for this platform');
    const { store, dir, live } = await setup(t);
    const manager = new KernelManager({ getDataPath: () => dir });
    manager.catalogStore = store;
    const executablePath = path.join(dir, current.entry);
    await mkdir(path.dirname(executablePath), { recursive: true });
    await writeFile(executablePath, 'never executed');
    const record = {
        id: current.id, version: current.version, source: 'github-release',
        executablePath, installDir: dir, executableSha256: current.executableSha256,
        treeSha256: current.treeSha256, archiveSha256: current.sha256,
    };
    manager.writeManifest({ kernels: [record], activeKernelId: record.id });
    const initial = await readFile(manager.getManifestPath(), 'utf8');
    const reports = () => manager.getStatus('', 'en-US');
    assert.equal(reports().catalog.source, 'bundled');
    await manager.fetchAvailableReleases();
    const target = reports().availableReleases.find(item => item.recommended);
    assert.equal(reports().installedKernels[0].upgradeId, target.id);
    assert.ok(reports().updateSummary.fingerprint.hasUpdate);
    assert.ok(manager.getManagedReleases().some(item => item.id === target.id));
    assert.equal(manager.requireInstallable(target.id).sha256, target.sha256);
    live.now = expiry;
    assert.equal(reports().installedKernels[0].upgradeId, undefined);
    assert.equal(reports().updateSummary.fingerprint.hasUpdate, false);
    assert.ok(manager.getBoundKernel(record.id));
    await assert.rejects(manager.downloadAndInstall(target.id), /清单/);
    await assert.rejects(manager.importLocalKernel(executablePath), /清单/);
    await assert.rejects(manager.fetchAvailableReleases(), /时间/);
    assert.equal(reports().catalog.checkFailed, true);
    live.now = time;
    live.response = two;
    await manager.fetchAvailableReleases();
    assert.equal(reports().catalog.checkFailed, false);
    assert.equal(reports().installedKernels[0].revoked, true);
    assert.equal(reports().installedKernels[0].selectable, false);
    assert.equal(reports().activeKernelId, current.id);
    assert.equal(manager.getBoundKernel(record.id), null);
    assert.deepEqual(manager.listKernelOptions(), []);
    assert.equal(manager.getReleaseForKernel({ ...record, source: 'local-import', id: 'local-' + current.id }), null);
    assert.ok(manager.describeBinding(current.id).revoked);
    await assert.rejects(manager.verifyForLaunch(current.id), /已撤销/);
    await assert.rejects(manager.downloadAndInstall(target.id), /清单/);
    await assert.rejects(manager.ensureUpgradeInstalled(target, assert.fail), /清单/);
    assert.equal(await readFile(manager.getManifestPath(), 'utf8'), initial);
});

test('discovery reports changes to old bytes, ignores history and does not authorize a download', async () => {
    const source = catalogSources().find(item => item.provider === 'camouwolf');
    const manifest = loadKernelManifest();
    const current = windows(manifest).find(item => item.provider === source.provider);
    const asset = { name: current.assetName, size: current.sizeBytes, digest: 'sha256:' + current.sha256 };
    const latest = { tag_name: current.tag, published_at: current.publishedAt, assets: [asset] };
    assert.deepEqual(selectCandidates(source, [latest], manifest), []);
    const old = { ...latest, tag_name: 'older', published_at: '2020-01-01T00:00:00Z' };
    const future = { ...latest, tag_name: 'newer', published_at: '2090-01-01T00:00:00Z' };
    const changed = { ...latest, assets: [{ ...asset, size: 1 }] };
    const missing = { ...future, assets: [{ ...asset, digest: null }] };
    const seen = selectCandidates(source, [old, changed, future, missing, { ...future, draft: true }], manifest);
    assert.deepEqual(seen.map(item => item.state), ['changed', 'candidate', 'missing-digest']);
    assert.ok(!windows(manifest).some(item => item.tag === 'newer'));
    await assert.rejects(checkUpstream(current, async () => changed), /mismatch/);
    await assert.rejects(checkUpstream(current, async url =>
        url.includes('git/trees') ? { tree: [], truncated: true } : latest), /Source/);
});

test('package and runtime receipts must refer to the same executable, tree, platform and archive', () => {
    const release = newer(verify(one).manifest);
    const common = {
        id: release.id, platform: release.platform, arch: release.arch, archive: release.sha256,
        tree: release.treeSha256, executable: release.executableSha256,
    };
    const archive = { ...common, provenance: 'verified', files: 2 };
    const runtime = { ...common, passed: true, guardedCdp: true, proxyFailureBlocked: true, protocol: 'cdp' };
    assertRuntimeReview(release, { archive, runtime });
    for (const field of Object.keys(runtime)) {
        assert.throws(() => assertRuntimeReview(release, { archive, runtime: { ...runtime, [field]: undefined } }));
    }
    assert.throws(() => assertRuntimeReview(release, { archive: { ...archive, provenance: 'unavailable' }, runtime }));
});

test('first publication requires explicit approval and invalid signatures cannot produce a public file', async t => {
    const { dir } = await setup(t);
    const script = fileURLToPath(new URL('../scripts/browser-catalog.mjs', import.meta.url));
    const plan = { browsers: [], revokedSha256: [] };
    await mkdir(path.join(dir, 'catalog'));
    await writeFile(path.join(dir, 'catalog', 'browser-releases.json'), JSON.stringify(plan));
    const run = (...args) => promisify(execFile)(process.execPath, [script, ...args], { cwd: dir, windowsHide: true });
    const approval = '--approved=' + catalogDigest(plan);
    assert.match((await run('check')).stdout, new RegExp(catalogDigest(plan)));
    await assert.rejects(run('prepare', approval), /ENOENT/);
    await assert.rejects(run('prepare', '--bootstrap', '--approved=wrong'), /approved digest/);
    await run('prepare', '--bootstrap', approval);
    const out = path.join(dir, '.tmp', 'browser-catalog');
    const contents = await readFile(path.join(out, CATALOG_SUBJECT), 'utf8');
    const draft = JSON.parse(contents);
    assert.equal(contents, JSON.stringify(draft));
    assert.equal(draft.sequence, 1);
    assertCatalogSuccessor(parseBrowserCatalog(draft), null);
    await writeFile(path.join(dir, 'attestation.json'), JSON.stringify(fixture.one.bundle));
    await assert.rejects(run('seal', '--bundle=attestation.json'), /签名/);
    await assert.rejects(readFile(path.join(out, 'v1.json')), { code: 'ENOENT' });
    await writeFile(path.join(out, 'previous.json'), one);
    await assert.rejects(run('prepare', approval), /签名/);
});
