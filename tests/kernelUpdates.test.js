import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { browserControl, assertBrowserUse } from '../electron/domain/browserControl.js';
import { getKernelCatalog, getKernelUpdateSummary, loadKernelManifest, matchInstalledRelease } from '../electron/domain/kernelPolicy.js';
import {
    changeUpdatePolicy, compareBuilds, kernelUpdatePolicy, planKernelBinding, publicKernelState,
    readKernelState, recommendedUpgrade, requestedUpgrade, scheduleRecommended,
} from '../electron/domain/kernelUpdates.js';
import { assertSnapshotSpace } from '../electron/drivers/kernelSnapshot.js';
import { KernelManager } from '../electron/services/kernelService.js';
import { KernelUpgradeService } from '../electron/services/kernelUpgradeService.js';

const base = {
    id: 'fixture-a', version: '10.9', revision: '2', provider: 'camouwolf', platform: 'win32',
    arch: 'x64', family: 'chromium', repository: 'test/fixture', protocol: 'cdp', supportsProxy: true,
    supportsCdp: true, supportsCores: true, installable: true, provenanceVerified: true,
    review: 'approved', recommended: true,
};
const next = { ...base, id: 'fixture-b', version: '10.10' };

test('automatic updates require a newer recommended package in the exact same stream', () => {
    for (const [key, value] of Object.entries({
        provider: 'adryfish', platform: 'linux', arch: 'arm64', repository: 'other/project',
        family: 'gecko', protocol: 'bidi', supportsCdp: false, supportsProxy: false, supportsCores: false,
        review: 'preview', installable: false, recommended: false, provenanceVerified: false,
    })) assert.equal(recommendedUpgrade(base, [{ ...next, [key]: value }]), null, key);
    assert.equal(recommendedUpgrade(base, [base]), null);
    assert.equal(recommendedUpgrade(next, [base]), null);
    assert.equal(recommendedUpgrade(null, [next]), null);
    assert.equal(recommendedUpgrade(base, [next, { ...base, revision: '999' }]), next);
    assert.ok(compareBuilds({ ...base, revision: '12' }, base) > 0);
    assert.ok(compareBuilds({ version: '159.0' }, { version: '159.0-beta.54' }) > 0);
    assert.ok(compareBuilds({ version: '159.0-beta.54' }, { version: '159.0-beta.9' }) > 0);
});

test('a package can be accepted on only one platform, explicitly restricted, or revoked', () => {
    const manifest = structuredClone(loadKernelManifest());
    const wolf = manifest.browsers.find(item => item.provider === 'camouwolf');
    const asset = wolf.assets['win32-x64'];
    const release = (platform = 'win32') => getKernelCatalog(platform, 'x64', manifest)
        .find(item => item.provider === 'camouwolf');
    Object.assign(asset, { review: 'approved', securityReviewed: true, runtimeVerified: true,
        recommended: true, acceptedSha256: asset.sha256 });
    assert.equal(release().recommended, true);
    assert.equal(release('linux').recommended, false);
    asset.supportsProxy = false;
    asset.supportsCdp = false;
    const restricted = browserControl('camouwolf', release());
    assert.throws(() => assertBrowserUse(restricted, { proxyConfigured: true }), /代理/);
    assert.throws(() => assertBrowserUse(restricted, { automation: true }), /自动化/);
    asset.revoked = true;
    assert.equal(release().installable, false);
    assert.equal(release().recommended, false);
    const cat = browserControl('camoucat', { supportsProxy: true, supportsCdp: true });
    assert.ok(!cat.guarded && cat.directOnly);
});

test('the update summary shows package revisions and ignores unverifiable installation records', () => {
    const manifest = structuredClone(loadKernelManifest());
    const wolf = manifest.browsers.find(item => item.provider === 'camouwolf');
    const newer = structuredClone(wolf);
    newer.revision = String(Number(wolf.revision) + 1);
    const asset = newer.assets['win32-x64'];
    asset.sha256 = '1'.repeat(64);
    asset.provenance.verifiedSha256 = asset.sha256;
    Object.assign(asset, { review: 'approved', securityReviewed: true, runtimeVerified: true,
        recommended: true, acceptedSha256: asset.sha256 });
    manifest.browsers.push(newer);
    const old = getKernelCatalog('win32', 'x64', manifest).find(item => item.provider === 'camouwolf');
    const summary = record => getKernelUpdateSummary({
        manifest, platform: 'win32', arch: 'x64', installedKernels: [record], activeKernelId: record.id,
    }).fingerprint;
    const result = summary(old);
    assert.equal(result.hasUpdate, true);
    assert.equal(result.currentVersion, wolf.version + '-' + wolf.revision);
    assert.equal(result.recommendedVersion, wolf.version + '-' + newer.revision);
    assert.equal(summary({ ...old, executableSha256: 'x' }).hasUpdate, false);
});

test('a legacy executable hash shared by two revisions never selects the first match', () => {
    const a = { ...base, executableSha256: '1'.repeat(64), treeSha256: '2'.repeat(64) };
    const b = { ...a, id: next.id, revision: '3', treeSha256: '3'.repeat(64) };
    const record = { id: 'local-custom-11111111', source: 'local-import', version: 'custom', executableSha256: a.executableSha256 };
    assert.equal(matchInstalledRelease(record, [a, b]), null);
    assert.equal(matchInstalledRelease({ ...record, treeSha256: b.treeSha256 }, [a, b]), b);
    assert.equal(matchInstalledRelease({ ...record, id: a.id, treeSha256: b.treeSha256 }, [a, b]), null);
});

test('policy, selection, cancellation and a failed target are per profile', () => {
    assert.equal(kernelUpdatePolicy(), 'notify');
    assert.throws(() => kernelUpdatePolicy('latest'));
    for (const policy of ['notify', 'pinned', undefined]) {
        assert.equal(requestedUpgrade({ kernelUpdatePolicy: policy }, base, [next]), null);
    }
    const auto = { kernelUpdatePolicy: 'auto' };
    assert.equal(requestedUpgrade(auto, base, [next]), next);
    assert.equal(requestedUpgrade({ ...auto, failedKernelId: next.id }, base, [next]), null);
    assert.equal(requestedUpgrade({ ...auto, deferredKernelId: next.id }, base, [next]), null);
    const chosen = scheduleRecommended({}, base, [next]);
    assert.equal(changeUpdatePolicy(chosen, 'pinned').pending, undefined);
    assert.equal(requestedUpgrade({ kernelUpdatePolicy: 'pinned', pendingKernelId: chosen.pending }, base, [next]), next);
    assert.throws(() => requestedUpgrade({ pendingKernelId: next.id }, base, []), /不可用/);
    assert.throws(() => requestedUpgrade({ pendingKernelId: base.id }, next, [base]), /不可用/);
    assert.throws(() => changeUpdatePolicy({ operation: {} }, 'auto'), /恢复/);
    assert.throws(() => readKernelState('{"pending":"../../some-path"}'));
    assert.equal(publicKernelState('bad json').recoveryRequired, true);
});

test('the ordinary edit form cannot downgrade or bypass the guard by switching providers', () => {
    assert.ok(planKernelBinding({}, base, next, next.id).staged);
    assert.throws(() => planKernelBinding({}, next, base, base.id), /旧版/);
    assert.throws(() => planKernelBinding({}, base, { ...next, repository: 'different/repo' }, next.id), /不匹配/);
    const cat = { ...base, id: 'other', provider: 'camoucat', family: 'gecko' };
    const switched = planKernelBinding({ pending: next.id }, next, cat, cat.id);
    assert.equal(switched.staged, false);
    assert.equal(switched.state.pending, undefined);
    assert.throws(() => planKernelBinding(switched.state, cat, base, base.id), /上次/);
    assert.equal(planKernelBinding(switched.state, cat, next, next.id).staged, false);
    assert.equal(planKernelBinding({}, undefined, base, base.id).staged, false);
});

// Only synthetic text trees. No browser, test slot, account, or user profile.
async function fixture(t, provider = 'camouwolf') {
    const temp = await realpath(os.tmpdir());
    const root = await mkdtemp(path.join(temp, 'cabin-upgrade-'));
    t.after(async () => {
        assert.equal(path.dirname(await realpath(root)), temp);
        await rm(root, { recursive: true, force: true });
    });
    const id = randomUUID();
    const dataDir = path.join(root, id.slice(0, 8));
    const active = provider === 'adryfish' ? dataDir : path.join(dataDir, '.cabin-' + provider);
    const file = path.join(active, 'folder', 'sample.txt');
    const other = path.join(dataDir, '.cabin-camoucat');
    const store = path.join(dataDir, '.cabin-kernel-snapshots');
    await mkdir(path.dirname(file), { recursive: true });
    await mkdir(other);
    await writeFile(file, 'before');
    await writeFile(path.join(other, 'other.txt'), 'separate');
    const profile = { id, dataDir, kernelId: base.id, browserEngine: 'fingerprint-chromium', kernelUpdatePolicy: 'auto' };
    const releases = [base, next].map(item => ({ ...item, provider }));
    const control = { state: {}, running: '', local: false, startCalls: 0, verified: [] };
    const repository = {
        assertKernelDataOwner(p) { assert.equal(p.dataDir, dataDir); },
        findActiveById() { return { ...profile, ...publicKernelState(JSON.stringify(control.state)) }; },
        getKernelState() { return readKernelState(JSON.stringify(control.state)); },
        commitKernelState(key, expected, state, target = expected, policy) {
            assert.equal(id, key);
            assert.equal(expected, profile.kernelId);
            control.state = readKernelState(JSON.stringify(state));
            profile.kernelId = target;
            if (policy) profile.kernelUpdatePolicy = policy;
        },
    };
    const kernelService = {
        getManagedReleases: () => releases,
        preferredInstallation: target => target.id,
        getKernel: key => releases.find(item => item.id === key),
        getReleaseForKernel: record => record,
        ensureUpgradeInstalled: async (_release, resolveProxy) => { control.route = await resolveProxy(); },
        verifyForLaunch: async key => {
            control.verified.push(key);
            return kernelService.getKernel(key);
        },
    };
    const deps = {
        repository, kernelService,
        settingsRepository: { getSettings: () => ({}) },
        running: (_id, key) => Boolean(control.running && (!key || control.running === key)),
        closeTrial: async () => { control.running = ''; },
        checkLocal: async () => ({ running: control.local }),
        ensureProxy: async () => undefined,
    };
    const service = new KernelUpgradeService(deps);
    const start = async key => {
        control.startCalls++;
        assert.equal(profile.kernelId, base.id, 'the old binding must survive until readiness');
        assert.equal(key, next.id);
        await writeFile(file, 'after');
        await writeFile(path.join(active, 'new.txt'), 'new');
        control.running = key;
        return true;
    };
    const read = async () => readFile(file, 'utf8');
    return { id, root, dataDir, active, file, other, store, profile, releases, deps, control, service, start, read };
}

for (const provider of ['camouwolf', 'adryfish']) {
    test(provider + ' upgrades in place and restores only its own data after explicit confirmation', async t => {
        const { id, service, control, start, read, profile, other, active, store, deps } = await fixture(t, provider);
        profile.proxy = 'http://127.0.0.1:8000';
        assert.ok(await service.launch(id, {}, start));
        assert.equal(control.route, profile.proxy);
        assert.equal(profile.kernelId, next.id);
        assert.equal(await read(), 'after');
        const point = control.state.rollback;
        assert.equal(point.from, base.id);
        assert.equal(point.to, next.id);
        assert.equal((await readdir(store)).length, 1);
        assert.ok(!JSON.stringify(deps.repository.findActiveById(id)).includes(point.token));
        await assert.rejects(service.manageSnapshot(id, 'rollback', point), /使用中/);
        control.running = '';
        await assert.rejects(service.manageSnapshot(id, 'rollback', { ...point, at: 'old' }), /变更/);
        await service.manageSnapshot(id, 'rollback', point);
        assert.equal(await read(), 'before');
        await assert.rejects(readFile(path.join(active, 'new.txt')), { code: 'ENOENT' });
        assert.equal(await readFile(path.join(other, 'other.txt'), 'utf8'), 'separate');
        assert.equal(profile.kernelId, base.id);
        assert.equal(profile.kernelUpdatePolicy, 'pinned');
        assert.equal(control.state.rollback, undefined);
        await assert.rejects(readdir(store), { code: 'ENOENT' });
        assert.deepEqual(control.verified, [base.id, next.id, base.id]);
    });
}

test('failure before readiness closes the trial, restores data and suppresses repeated trials', async t => {
    const { service, start, id, read, control, profile, store } = await fixture(t);
    await assert.rejects(service.launch(id, {}, async key => {
        await start(key);
        throw new Error('not ready');
    }), /not ready/);
    assert.equal(control.running, '');
    assert.equal(await read(), 'before');
    assert.equal(profile.kernelId, base.id);
    assert.equal(control.state.failed, next.id);
    assert.equal(control.state.operation, undefined);
    assert.ok(await service.launch(id, {}, key => !key));
    assert.equal(control.startCalls, 1);
    await assert.rejects(readdir(store), { code: 'ENOENT' });
});

test('busy browser leaves an intact journal and recovery precedes any new launch', async t => {
    const { service, deps, start, id, read, control } = await fixture(t);
    await assert.rejects(service.launch(id, {}, async key => {
        await start(key);
        control.local = true;
        return false;
    }), /使用中/);
    assert.equal(control.state.operation.phase, 'trial');
    assert.equal(await read(), 'after');
    const restart = new KernelUpgradeService(deps);
    await assert.rejects(restart.launch(id, {}, start), /使用中/);
    control.local = false;
    await assert.rejects(restart.launch(id, {}, start), /已恢复/);
    assert.equal(await read(), 'before');
    assert.equal(control.startCalls, 1);
    assert.equal(control.state.operation, undefined);
});

test('restoration resumes between top-level renames and retains user confirmation', async t => {
    const { service, deps, start, id, read, control, active, store, profile } = await fixture(t);
    await writeFile(path.join(active, 'second.txt'), 'old');
    await service.launch(id, {}, start);
    control.running = '';
    const point = control.state.rollback;
    const slot = path.join(store, point.token);
    await mkdir(path.join(slot, 'discard'));
    control.state.operation = { ...point, kind: 'rollback', phase: 'moving' };
    await rename(path.join(active, 'new.txt'), path.join(slot, 'discard', 'new.txt'));
    const commit = deps.repository.commitKernelState;
    deps.repository.commitKernelState = (...args) => {
        commit(...args);
        if (args[2].operation?.phase === 'restoring') throw new Error('interrupted');
    };
    await assert.rejects(service.launch(id, {}, start), /interrupted/);
    assert.equal(control.state.operation.phase, 'restoring');
    await rename(path.join(slot, 'data', 'folder'), path.join(active, 'folder'));
    deps.repository.commitKernelState = commit;
    await assert.rejects(new KernelUpgradeService(deps).launch(id, {}, start), /已恢复/);
    assert.equal(await read(), 'before');
    assert.equal(await readFile(path.join(active, 'second.txt'), 'utf8'), 'old');
    assert.equal(profile.kernelUpdatePolicy, 'pinned');
    assert.equal(profile.kernelId, base.id);
    assert.equal(control.startCalls, 1);
});

test('tampered restore points and link redirection fail before any active data is moved', async t => {
    const { service, start, id, read, control, store, profile, root } = await fixture(t);
    await service.launch(id, {}, start);
    control.running = '';
    const point = control.state.rollback;
    const data = path.join(store, point.token, 'data');
    control.state.rollback = { ...point, to: 'different-id' };
    profile.kernelId = 'different-id';
    await assert.rejects(service.manageSnapshot(id, 'rollback', control.state.rollback), /不完整/);
    assert.equal(await read(), 'after');
    profile.kernelId = point.to;
    control.state.rollback = point;
    await writeFile(path.join(data, 'folder', 'sample.txt'), 'broken');
    await assert.rejects(service.manageSnapshot(id, 'rollback', point), /不完整/);
    assert.equal(await read(), 'after');
    assert.equal(profile.kernelId, next.id);
    assert.equal(control.state.operation, undefined);
    await service.manageSnapshot(id, 'discard', point);
    assert.equal(control.state.rollback, undefined);
    assert.equal(await read(), 'after');
    const outside = path.join(root, 'outside');
    await mkdir(outside);
    await symlink(outside, store, 'junction');
    control.state.garbage = randomUUID();
    await assert.rejects(service.cleanup(profile, control.state), /不安全/);
    assert.deepEqual(await readdir(outside), []);
});

test('storage budget, busy data, proxy unavailability and verification failure stop before first write', async t => {
    assert.throws(() => assertSnapshotSpace(128, { bavail: 1, bsize: 256 * 1024 ** 2 }), /空间/);
    const { service, start, id, read, control, profile, store, deps } = await fixture(t);
    control.local = true;
    await assert.rejects(service.launch(id, {}, start), /使用中/);
    control.local = false;
    profile.proxyId = 'fixture-proxy';
    await assert.rejects(service.launch(id, {}, start), /代理/);
    control.state = {};
    deps.kernelService.verifyForLaunch = async () => { throw new Error('invalid tree'); };
    await assert.rejects(service.launch(id, {}, start), /invalid tree/);
    assert.equal(control.startCalls, 0);
    assert.equal(profile.kernelId, base.id);
    assert.equal(await read(), 'before');
    await assert.rejects(readdir(store), { code: 'ENOENT' });
});

test('second upgrade replaces one recovery point and cannot overlap another change', async t => {
    const { service, start, id, control, releases, store, profile } = await fixture(t);
    await service.launch(id, {}, start);
    const old = control.state.rollback;
    control.running = '';
    releases.push({ ...next, id: 'fixture-c', version: '11' });
    await service.launch(id, {}, async key => {
        await assert.rejects(service.manageSnapshot(id, 'discard', old), /变更/);
        control.running = key;
        return true;
    });
    assert.equal(profile.kernelId, 'fixture-c');
    assert.equal(control.state.rollback.from, next.id);
    assert.notEqual(control.state.rollback.token, old.token);
    assert.deepEqual(await readdir(store), [control.state.rollback.token]);
});

test('old-build cleanup protects imports, defaults, references, busy packages and verification races', async t => {
    const { root } = await fixture(t);
    const manager = new KernelManager({ getDataPath: () => root });
    const releases = [base, next];
    const kernels = await Promise.all(releases.map(async release => {
        const installDir = path.join(manager.getKernelsDir(), release.id + '-' + randomUUID());
        const executablePath = path.join(installDir, 'sample.txt');
        await mkdir(installDir, { recursive: true });
        await writeFile(executablePath, 'synthetic');
        return { id: release.id, version: release.version, source: 'github-release', installDir, executablePath };
    }));
    const manifest = { kernels, singboxKernels: [], activeKernelId: next.id };
    manager.readManifest = () => manifest;
    manager.writeManifest = () => {};
    manager.getReleaseForKernel = record => releases.find(item => item.id === record.id);
    const eligible = () => manager.getStatus().installedKernels.find(item => item.id === base.id)?.replacementId;
    assert.equal(eligible(), next.id);
    manifest.activeKernelId = base.id;
    assert.equal(eligible(), undefined);
    manifest.activeKernelId = next.id;
    kernels[0].source = 'local-import';
    assert.equal(eligible(), undefined);
    kernels[0].source = 'github-release';
    manager.kernelInUse = () => true;
    assert.equal(eligible(), undefined);
    manager.kernelInUse = () => false;
    let intervened = false;
    manager.kernelReferences = () => Number(intervened);
    manager.verifyForLaunch = async id => {
        if (id === next.id) intervened = true;
        return manager.getKernel(id);
    };
    await assert.rejects(manager.removeSuperseded([next.id]), /变更/);
    await assert.rejects(manager.removeSuperseded([base.id]), /变更/);
    assert.equal(await readFile(kernels[0].executablePath, 'utf8'), 'synthetic');
    intervened = false;
    manager.verifyForLaunch = async id => manager.getKernel(id);
    await manager.removeSuperseded([base.id]);
    assert.equal(manifest.kernels.length, 1);
    assert.equal(manifest.activeKernelId, next.id);
    await assert.rejects(readdir(kernels[0].installDir), { code: 'ENOENT' });
    assert.equal(await readFile(kernels[1].executablePath, 'utf8'), 'synthetic');
});

test('an already verified local installation is reused for both explicit and automatic updates', async t => {
    for (const mode of ['notify', 'auto']) {
        const { service, profile, control, deps, id, file } = await fixture(t);
        profile.kernelUpdatePolicy = mode;
        const localId = 'local-' + next.id;
        const local = { ...next, id: localId, executablePath: file, source: 'local-import',
            executableSha256: '1'.repeat(64) };
        const release = { ...next, executableSha256: local.executableSha256 };
        const manager = new KernelManager({ getDataPath: () => profile.dataDir });
        assert.equal(manager.preferredInstallation(release, [local]), local.id);
        assert.equal(manager.preferredInstallation(release, [local, next]), next.id);
        assert.equal(manager.preferredInstallation(release, [{ ...local, executableSha256: 'unrecognized' }]), next.id);
        if (mode === 'notify') control.state = planKernelBinding({}, base, next, local.id).state;
        const api = deps.kernelService;
        const get = api.getKernel;
        api.getKernel = key => key === localId ? local : get(key);
        api.getReleaseForKernel = item => item === local ? release : item;
        api.preferredInstallation = () => local.id;
        api.ensureUpgradeInstalled = () => assert.fail('the existing build should not be downloaded');
        await service.launch(id, {}, async binding => {
            assert.equal(binding, local.id);
            control.running = binding;
            return true;
        });
        assert.deepEqual(control.verified, [base.id, local.id]);
        assert.equal(profile.kernelId, local.id);
        assert.equal(control.state.rollback.to, local.id);
        assert.equal(control.state.pending, undefined);
    }
});

test('concurrent upgrades share one verified package acquisition and release the slot on failure', async t => {
    const { root } = await fixture(t);
    const manager = new KernelManager({ getDataPath: () => root });
    const [target] = manager.getManagedReleases();
    if (!target) return t.skip('No admitted package for this platform');
    let downloads = 0;
    let resolutions = 0;
    manager.downloadAndInstall = async (id, options) => {
        assert.equal(id, target.id);
        assert.equal(options.proxyAddress, 'http://127.0.0.1:8080');
        if (++downloads === 1) throw new Error('simulated failure');
    };
    const install = () => manager.ensureUpgradeInstalled(target, async () => {
        resolutions++;
        return 'http://127.0.0.1:8080';
    });
    const results = await Promise.allSettled([install(), install()]);
    assert.equal(results.filter(item => item.status === 'rejected').length, 2);
    assert.equal(downloads, 1);
    await Promise.all([install(), install()]);
    assert.equal(downloads, 2);
    assert.equal(resolutions, 2);
    assert.equal(manager.upgradeDownloads.size, 0);
});

test('a revoked source still guards against downgrades and allows only explicit migration with a cold copy', async t => {
    const { service, start, id, control, deps, releases, profile, store } = await fixture(t);
    const revoked = { ...releases.shift(), installable: false, revoked: true, recommended: false };
    const target = releases[0];
    deps.kernelService.describeBinding = () => revoked;
    assert.equal(requestedUpgrade(profile, revoked, releases), null);
    assert.throws(() => planKernelBinding({}, revoked, { ...target, version: '9.0' }, target.id), /旧版/);
    control.state = planKernelBinding({}, revoked, target, target.id).state;
    assert.equal(control.state.pending, target.id);
    assert.ok(await service.launch(id, {}, start));
    assert.equal(profile.kernelId, target.id);
    assert.deepEqual(control.verified, [target.id]);
    assert.equal(control.state.rollback.from, revoked.id);
    assert.ok((await readdir(store)).length);
    control.running = '';
    deps.kernelService.verifyForLaunch = async () => { throw new Error('内核已撤销'); };
    await assert.rejects(service.manageSnapshot(id, 'rollback', control.state.rollback), /撤销/);
    assert.equal(profile.kernelId, target.id);
});

test('withdrawal before upgrade readiness closes the new instance and restores the old data', async t => {
    const { service, start, id, control, releases, profile, read } = await fixture(t);
    await assert.rejects(service.launch(id, {}, async key => {
        await start(key);
        releases.pop();
        return true;
    }), /准入/);
    assert.equal(control.running, '');
    assert.equal(profile.kernelId, base.id);
    assert.equal(await read(), 'before');
    assert.equal(control.state.operation, undefined);
});
