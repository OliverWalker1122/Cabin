import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getKernelCatalog, loadKernelManifest } from '../electron/domain/kernelPolicy.js';
import { matchesVerifiedBuild } from '../electron/domain/kernelProvenance.js';
import { verifySystemChrome } from '../electron/drivers/browserAdapter.js';
import { getKernelRoot, inspectKernelTree, verifyKernelTree } from '../electron/drivers/kernelIntegrity.js';
import { KernelManager } from '../electron/services/kernelService.js';
import { validateManageProfileArgs } from '../electron/domain/automationPolicy.js';
import { createAutomationBackend } from '../electron/services/automationService.js';
import { execute } from '../cli/cabin.mjs';

async function fixture(t) {
    const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cabin-kernel-')));
    t.after(() => rm(dir, { recursive: true, force: true }));
    return dir;
}

function successfulBuild(release) {
    const repository = 'https://github.com/' + release.repository;
    const { ref, workflow } = release.provenance;
    return {
        signature: { certificate: {
            sourceRepositoryURI: repository, sourceRepositoryDigest: release.sourceCommit,
            sourceRepositoryRef: ref, buildSignerURI: repository + '/' + workflow + '@' + ref,
            buildSignerDigest: release.sourceCommit, runnerEnvironment: 'github-hosted',
        } },
        statement: {
            _type: 'https://in-toto.io/Statement/v1',
            predicateType: 'https://slsa.dev/provenance/v1',
            predicate: { buildDefinition: { externalParameters: {
                workflow: { path: workflow, repository, ref },
            } } },
            subject: [{ name: release.assetName, digest: { sha256: release.sha256 } }],
        },
    };
}

test('a successful verifier response must identify the precise upstream build and package', () => {
    for (const platform of ['linux', 'win32']) {
        for (const release of getKernelCatalog(platform, 'x64').filter(item => item.review === 'candidate')) {
            const verified = successfulBuild(release);
            assert.equal(matchesVerifiedBuild(verified, release), true);
            assert.match(release.treeSha256, /^[a-f0-9]{64}$/);
            assert.match(release.executableSha256, /^[a-f0-9]{64}$/);
            for (const key of Object.keys(verified.signature.certificate)) {
                const other = structuredClone(verified);
                other.signature.certificate[key] += '-other';
                assert.equal(matchesVerifiedBuild(other, release), false, key);
            }
            for (const key of ['ref', 'repository', 'path']) {
                const other = structuredClone(verified);
                other.statement.predicate.buildDefinition.externalParameters.workflow[key] += '-other';
                assert.equal(matchesVerifiedBuild(other, release), false, key);
            }
            for (const change of [
                { predicateType: 'other' }, { _type: 'other' }, { subject: [] },
                { subject: [{ name: 'other.zip', digest: { sha256: release.sha256 } }] },
                { subject: [{ name: release.assetName, digest: { sha256: '0'.repeat(64) } }] },
            ]) {
                assert.equal(matchesVerifiedBuild({
                    ...verified, statement: { ...verified.statement, ...change },
                }, release), false);
            }
            assert.equal(matchesVerifiedBuild({}, release), false);
            assert.equal(matchesVerifiedBuild(verified, { ...release, provenanceVerified: false }), false);
        }
    }
});

test('review, provenance, source, supported driver and architecture are independent checks', () => {
    const catalog = data => getKernelCatalog('linux', 'x64', data);
    for (const field of ['name', 'repository', 'verifiedSha256', 'commit', 'attestation', 'workflow', 'ref']) {
        const manifest = structuredClone(loadKernelManifest());
        const asset = manifest.browsers[0].assets['linux-x64'];
        asset.provenance[field] = 'different';
        const release = catalog(manifest).find(item => item.provider === 'camouwolf');
        assert.equal(release.provenanceVerified, false, field);
        assert.equal(release.attestationUrl, undefined, field);
        assert.equal(release.installable, false, field);
    }
    for (const field of ['patches', 'license', 'sourceAuditable', 'sourceCommit', 'baseline']) {
        const manifest = structuredClone(loadKernelManifest());
        delete manifest.browsers[0][field];
        assert.ok(!catalog(manifest).some(item => item.provider === 'camouwolf'), field);
    }
    const manifest = structuredClone(loadKernelManifest());
    const [version] = Object.keys(manifest.fingerprintChromium);
    const legacy = manifest.fingerprintChromium[version];
    delete legacy.assets.linux.arch;
    assert.ok(!catalog(manifest).some(item => item.provider === 'adryfish'));
    const wolf = manifest.browsers[0];
    Object.assign(wolf.assets['linux-x64'], {
        review: 'approved', securityReviewed: true, runtimeVerified: true, recommended: true,
    });
    assert.ok(catalog(manifest).every(item => !item.recommended));
    assert.equal(catalog(manifest).find(item => item.provider === 'camouwolf').installable, false);
    assert.equal(catalog(manifest).find(item => item.provider === 'camoucat').installable, true);
    manifest.browsers.push({ ...wolf, revision: '3' });
    assert.equal(new Set(catalog(manifest).map(item => item.id)).size, 3);
    manifest.browsers.push(wolf);
    assert.throws(() => catalog(manifest), /重复/);
});

test('the complete installed payload is checked, including DLLs and extra or renamed files', async t => {
    const root = await fixture(t);
    const entry = 'bundle/chrome.exe';
    const executable = path.join(root, entry);
    const library = path.join(root, 'bundle', 'browser.dll');
    await mkdir(path.dirname(executable));
    await writeFile(executable, 'test binary');
    await writeFile(library, 'payload');
    const release = { entry, ...await inspectKernelTree(root, entry) };
    assert.equal(release.files, 2);
    assert.equal((await verifyKernelTree(executable, release)).treeSha256, release.treeSha256);
    assert.throws(() => getKernelRoot(executable, '../chrome.exe'), /路径/);
    assert.throws(() => getKernelRoot(executable, 'fake/chrome.exe'), /清单/);
    await writeFile(library, 'changed');
    await assert.rejects(verifyKernelTree(executable, release), /文件清单/);
    await rm(library);
    await assert.rejects(verifyKernelTree(executable, release), /文件清单/);
    await writeFile(path.join(root, 'other.dll'), 'payload');
    await assert.rejects(verifyKernelTree(executable, release), /文件清单/);
    await writeFile(library, 'payload');
    await assert.rejects(verifyKernelTree(executable, release), /文件清单/);
    await writeFile(executable, 'replacement');
    await assert.rejects(verifyKernelTree(executable, release), /主程序/);
});

test('package links cannot escape the reviewed root', async t => {
    const dir = await fixture(t);
    const root = path.join(dir, 'package');
    await mkdir(root);
    await writeFile(path.join(root, 'browser'), 'fixture');
    await symlink(dir, path.join(root, 'external'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(inspectKernelTree(root, 'browser'), /链接/);
});

test('the system Chrome path cannot substitute a managed installation or an unsigned user file', async t => {
    const root = await fixture(t);
    const kernels = path.join(root, 'kernels');
    const name = process.platform === 'win32' ? 'chrome.exe'
        : process.platform === 'darwin' ? 'Google Chrome.app/Contents/MacOS/Google Chrome' : 'chrome';
    const managed = path.join(kernels, name);
    const local = path.join(root, 'local', name);
    for (const filename of [managed, local]) {
        await mkdir(path.dirname(filename), { recursive: true });
        await writeFile(filename, 'not an executable', { mode: 0o755 });
    }
    await assert.rejects(verifySystemChrome(managed, kernels), /受管内核/);
    await assert.rejects(verifySystemChrome(local, kernels), /签名|系统管理员/);
});

test('unknown binaries stay quarantined and cannot be promoted by the local installation record', async t => {
    const root = await fixture(t);
    const manager = new KernelManager({ getDataPath: () => root });
    const archive = path.join(root, 'test.zip');
    const name = process.platform === 'win32' ? 'chrome.exe' : process.platform === 'darwin' ? 'Chromium' : 'chrome';
    const executable = path.join(root, name);
    await writeFile(archive, 'unrecognized');
    await writeFile(executable, 'test binary');
    await assert.rejects(manager.importLocalKernel(archive), /拒绝解压/);
    const imported = await manager.importLocalKernel(executable);
    const other = path.join(root, 'other', name);
    await mkdir(path.dirname(other));
    await writeFile(other, 'test binary');
    await assert.rejects(manager.importLocalKernel(other), /已经登记/);
    assert.equal(manager.getKernel(imported.id).executablePath, executable);
    assert.equal(imported.sourceAuditable, false);
    assert.equal(manager.getActiveKernel(), null);
    const data = manager.readManifest();
    Object.assign(data.kernels[0], {
        provider: 'adryfish', selectable: true, review: 'approved', checksumVerified: true,
        sourceAuditable: true, provenanceVerified: true,
    });
    manager.writeManifest(data);
    const [record] = manager.getStatus().installedKernels;
    assert.equal(record.selectable, false);
    assert.equal(record.review, 'unverified');
    assert.equal(record.sourceAuditable, false);
    assert.equal(record.checksumVerified, false);
    assert.equal(record.provenanceVerified, false);
    assert.deepEqual(manager.listKernelOptions(), []);
    await assert.rejects(manager.verifyForLaunch(imported.id), /未核验/);
    await assert.rejects(manager.setActiveKernel(imported.id), /未核验/);
    manager.kernelReferences = () => 1;
    assert.throws(() => manager.removeKernel(imported.id), /仍有环境引用/);
    manager.kernelReferences = () => 0;
    manager.kernelInUse = () => true;
    assert.throws(() => manager.removeKernel(imported.id), /仍有环境引用/);
    manager.kernelInUse = () => false;
    assert.equal(manager.removeKernel(imported.id), true);
    assert.equal(await readFile(executable, 'utf8'), 'test binary');
});

test('a forged digest in a local record does not authorize a replacement binary', async t => {
    const release = getKernelCatalog().find(item => item.installable);
    if (!release) return t.skip('No managed browser on this architecture');
    const root = await fixture(t);
    const manager = new KernelManager({ getDataPath: () => root });
    const executablePath = path.join(root, release.entry);
    await mkdir(path.dirname(executablePath), { recursive: true });
    await writeFile(executablePath, 'substitution');
    const record = {
        id: release.id, executablePath, installDir: root,
        provider: 'untrusted', version: '999', executableSha256: release.executableSha256,
        archiveSha256: release.sha256, treeSha256: release.treeSha256,
    };
    manager.writeManifest({ kernels: [record], activeKernelId: 'old-missing' });
    assert.equal(manager.getActiveKernel(), null);
    assert.equal(manager.getStatus().activeKernelId, 'old-missing');
    const [option] = manager.listKernelOptions();
    assert.deepEqual(option, {
        id: record.id, provider: release.provider, version: release.version,
        revision: release.revision, family: release.family, protocol: release.protocol,
        supportsCdp: release.supportsCdp, supportsProxy: release.supportsProxy,
        supportsCores: release.supportsCores,
        review: release.review, isDefault: false,
    });
    await assert.rejects(manager.verifyForLaunch('old-missing'), /不存在/);
    await assert.rejects(manager.setActiveKernel(record.id), /主程序/);
    assert.equal(manager.readManifest().activeKernelId, 'old-missing');
    assert.equal(manager.integrityChecks.size, 0);
    assert.equal(manager.getStatus().installedKernels[0].integrityFailed, true);
    assert.equal(manager.getBoundKernel(record.id), null);
    assert.deepEqual(manager.listKernelOptions(), []);
    const local = {
        ...record, source: 'local-import', version: 'custom',
        id: 'local-custom-' + release.executableSha256.slice(0, 8),
    };
    assert.equal(manager.getReleaseForKernel(local).id, record.id);
    assert.equal(manager.getReleaseForKernel({ ...local, archiveSha256: '1'.repeat(64) }), null);
});

test('a relocated missing installation stays pinned and cannot use the old disk', async t => {
    const root = await fixture(t);
    const old = new KernelManager({ getDataPath: () => path.join(root, 'old') });
    const current = new KernelManager({ getDataPath: () => path.join(root, 'new') });
    const installDir = path.join(old.getKernelsDir(), 'sample');
    const executablePath = path.join(installDir, 'chrome.exe');
    await mkdir(installDir, { recursive: true });
    await writeFile(executablePath, 'previous disk');
    old.writeManifest({ activeKernelId: 'sample', kernels: [{ id: 'sample', installDir, executablePath }] });
    await mkdir(current.getKernelsDir(), { recursive: true });
    await writeFile(current.getManifestPath(), await readFile(old.getManifestPath()));
    assert.equal(current.readManifest().activeKernelId, 'sample');
    assert.equal(current.getActiveKernel(), null);
    assert.equal(current.getStatus().installedKernels[0].missing, true);
    current.writeManifest(current.readManifest());
    assert.equal(current.readManifest().kernels[0].executablePath, path.join(current.getKernelsDir(), 'sample', 'chrome.exe'));
    await assert.rejects(current.verifyForLaunch('sample'), /不存在/);
});

test('corrupt or ambiguous installation metadata never replaces the previous manifest', async t => {
    const root = await fixture(t);
    const manager = new KernelManager({ getDataPath: () => root });
    const record = { id: 'duplicate', executablePath: path.join(root, 'chrome.exe') };
    await mkdir(manager.getKernelsDir());
    for (const raw of ['{', '[]', JSON.stringify({ kernels: [record, record] })]) {
        await writeFile(manager.getManifestPath(), raw);
        assert.equal(manager.getActiveKernel(), null);
        assert.throws(() => manager.writeManifest(manager.readManifest()), /停止写入/);
        assert.equal(await readFile(manager.getManifestPath(), 'utf8'), raw);
    }
});

test('CLI and automation can list and pin IDs without exposing local paths or accepting file names', async t => {
    const cwd = await fixture(t);
    const kernel = { id: 'test-1', provider: 'adryfish', review: 'legacy', version: '1', isDefault: false };
    const backend = createAutomationBackend({ chromeManager: {
        getAllEnvironments: async () => [],
        listKernelOptions: () => [kernel],
        async createEnvironment(name, groupName, notes, options) {
            assert.equal(options.kernelId, kernel.id);
            assert.equal(options.browserEngine, 'fingerprint-chromium');
            return { id: 'test-profile', name, groupName, notes, ...options };
        },
    } });
    const request = async (endpoint, body) => {
        if (endpoint === 'status') return backend.getStatus();
        assert.equal(endpoint, 'profiles/manage');
        const result = await backend.manageProfile(validateManageProfileArgs(body));
        assert.equal(result.profile.kernelId, kernel.id);
        return result;
    };
    assert.deepEqual(await execute(['kernels'], { cwd, request }), { kernels: [kernel] });
    assert.equal((await execute(['create', '--name', 'test', '--kernel', kernel.id], { cwd, request })).profileId,
        'test-profile');
    const valid = { name: 'test', action: 'create', browserEngine: 'fingerprint-chromium', kernelId: kernel.id };
    for (const bad of ['../path', '/bin/test', '  ', 'a'.repeat(161), 1, false, null]) {
        assert.throws(() => validateManageProfileArgs({ ...valid, kernelId: bad }), { code: 'INVALID_INPUT' });
    }
    for (const change of [{ browserEngine: 'system-chrome' }, { browserEngine: undefined }, { action: 'clone' }]) {
        assert.throws(() => validateManageProfileArgs({ ...valid, ...change }), { code: 'INVALID_INPUT' });
    }
    await assert.rejects(execute(['create', '--name', 'test', '--kernel', '../path'], { cwd, request: assert.fail }),
        { code: 'INVALID_INPUT' });
});
