import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import storage from '../scripts/browser-test-storage.cjs';
import { previewEnvironment, previewInstall } from '../scripts/preview-fixture.mjs';

function fixture(t) {
    const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'cabin-storage-'));
    t.after(() => fs.rmSync(base, { recursive: true, maxRetries: 4 }));
    const root = storage.ownedDir(path.join(base, 'test-only'));
    return { root, base };
}

test('Windows test storage only accepts a drive and fails on low space', () => {
    assert.equal(storage.configuredDrive('e:\r\n'), 'E:\\');
    for (const bad of ['', '..', 'E:\\Cabin', 'C', 'E:/', '\\\\server\\test', 'E:\nD:']) {
        assert.throws(() => storage.configuredDrive(bad), /drive letter/);
    }
    const free = { bavail: 12, bsize: 1024 ** 3 };
    storage.requireSpace('unused', 12, free);
    assert.throws(() => storage.requireSpace('unused', 12, { ...free, bavail: 11 }), /free space/);
});

test('one supervised scratch session, cleanup retains the same test-only preview slot', t => {
    const { root, base } = fixture(t);
    assert.throws(() => storage.ownedDir(base), /unmarked/);
    const preview = storage.previewRoot(root);
    const payload = path.join(preview, 'saved');
    fs.writeFileSync(payload, 'retained');
    const session = storage.beginSession(root, []);
    assert.throws(() => storage.beginSession(root, []), /Previous browser test session/);
    fs.writeFileSync(path.join(session.scratch, 'temporary'), 'delete after exit');
    session.finish();
    assert.equal(fs.existsSync(session.scratch), false);
    const second = storage.beginSession(root, []);
    assert.equal(second.scratch, session.scratch);
    second.finish();
    assert.equal(storage.previewRoot(root), preview);
    assert.equal(fs.readFileSync(payload, 'utf8'), 'retained');
});

test('cleanup refuses replaced session directories and redirected preview paths', t => {
    const { root, base } = fixture(t);
    const session = storage.beginSession(root, []);
    fs.renameSync(session.scratch, path.join(base, 'moved'));
    fs.mkdirSync(session.scratch);
    const unrelated = path.join(session.scratch, 'keep');
    fs.writeFileSync(unrelated, 'keep');
    assert.throws(() => session.finish(), /changed/);
    assert.ok(fs.existsSync(unrelated));
    const preview = storage.previewRoot(root);
    const target = path.join(base, 'redirected');
    fs.renameSync(preview, target);
    fs.symlinkSync(target, preview, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => storage.previewRoot(root), /redirected/);
});

test('reuse rechecks the selected package, rejects a changed ZIP or broken cache and never unpacks again', async t => {
    const { root } = fixture(t);
    const zip = path.join(root, 'test.zip');
    fs.writeFileSync(zip, 'original');
    const release = {
        id: 'preview-1', sha256: createHash('sha256').update('original').digest('hex'), sizeBytes: 8,
    };
    const dir = path.join(root, 'kernels');
    const installDir = path.join(dir, 'preview-1-test');
    const record = {
        id: release.id, archiveSha256: release.sha256, installDir, executablePath: path.join(installDir, 'test'),
    };
    let checks = 0;
    const kernels = {
        getKernelsDir: () => dir,
        readManifest: () => ({ kernels: [record] }),
        async importLocalKernel() { assert.fail('unexpected reinstallation'); },
        async verifyForLaunch(id) { assert.equal(id, release.id); checks++; return record; },
    };
    fs.mkdirSync(installDir, { recursive: true });
    assert.equal((await previewInstall(kernels, release, zip)).reused, true);
    assert.equal((await previewInstall(kernels, release)).reused, true);
    assert.equal(checks, 2);
    fs.writeFileSync(zip, 'modified');
    await assert.rejects(previewInstall(kernels, release, zip), /Unexpected preview ZIP/);
    kernels.verifyForLaunch = async () => { throw new Error('tampered tree'); };
    await assert.rejects(previewInstall(kernels, release), /tampered tree/);
    kernels.readManifest = () => ({ kernels: [] });
    await assert.rejects(previewInstall(kernels, release, zip), /Unregistered/);
});

test('switching preview providers reuses one closed environment, rejects orphaned or foreign slots', async t => {
    const { root } = fixture(t);
    const base = path.join(root, 'environments');
    fs.mkdirSync(base);
    const profiles = [];
    const manager = {
        getAllEnvironments: () => profiles,
        getDeletedEnvironments: () => [],
        createEnvironment(name, groupName, notes, options) {
            const dataDir = path.join(base, '12345678');
            fs.mkdirSync(dataDir);
            const profile = { id: '12345678-0000-4000-8000-000000000000', dataDir, name, groupName, notes, ...options };
            profiles.push(profile);
            return profile;
        },
        updateEnvironment(id, changes) {
            assert.equal(id, profiles[0].id);
            return Object.assign(profiles[0], changes);
        },
    };
    const first = await previewEnvironment(manager, root, 'wolf', 'http://127.0.0.1:1');
    assert.equal(first.reused, false);
    const next = await previewEnvironment(manager, root, 'cat', '');
    assert.equal(next.reused, true);
    assert.equal(next.profile.id, first.profile.id);
    assert.equal(next.profile.proxy, '');
    assert.equal(profiles.length, 1);
    profiles[0].isRunning = true;
    await assert.rejects(previewEnvironment(manager, root, 'cat', ''), /busy/);
    profiles[0].isRunning = false;
    profiles[0].name = 'Other';
    await assert.rejects(previewEnvironment(manager, root, 'cat', ''), /Unexpected/);
    profiles.length = 0;
    await assert.rejects(previewEnvironment(manager, root, 'cat', ''), /directory/);
});
