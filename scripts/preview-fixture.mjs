import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeFileSha256 } from '../electron/drivers/kernelIntegrity.js';
import { isProfileId } from '../electron/drivers/profileDirectory.js';
import testStorage from './browser-test-storage.cjs';

// Reuse only the exact catalog entry that was imported into this fixture.
// Fail on an interrupted install or an unexpected record instead of adding
// another copy to a damaged cache.
export async function previewInstall(kernels, release, archive) {
    const root = kernels.getKernelsDir();
    const manifest = kernels.readManifest();
    assert.ok(!manifest.unreadable && !manifest.activeKernelId);
    const entries = manifest.kernels.filter(item => item.id === release.id);
    const directories = fs.existsSync(root)
        ? fs.readdirSync(testStorage.checkedDir(root)).filter(name => name.startsWith(release.id + '-')) : [];
    if (!entries.length) {
        assert.equal(directories.length, 0, 'Unregistered preview directory. Inspect the test cache.');
        assert.ok(archive, 'First run requires --preview-archive=<absolute path to catalog ZIP>');
        testStorage.requireSpace(path.dirname(root), 12);
        return { installed: await kernels.importLocalKernel(archive), reused: false };
    }
    assert.equal(entries.length, 1);
    const record = entries[0];
    assert.equal(record.archiveSha256, release.sha256);
    assert.equal(directories.length, 1, 'Missing or duplicate preview installation');
    const directory = testStorage.checkedDir(path.join(root, directories[0]));
    assert.equal(path.relative(directory, record.installDir), '');
    assert.ok(path.relative(directory, record.executablePath).split(path.sep)[0] !== '..' &&
        !path.isAbsolute(path.relative(directory, record.executablePath)));
    if (archive) {
        const stat = fs.lstatSync(archive);
        assert.ok(stat.isFile() && stat.size === release.sizeBytes);
        assert.equal(await computeFileSha256(archive), release.sha256, 'Unexpected preview ZIP');
    }
    return { installed: await kernels.verifyForLaunch(release.id), reused: true };
}

// One synthetic Cabin environment, with distinct native data subfolders
// for the two incompatible browser families. Never silently replace a slot.
export async function previewEnvironment(manager, dataPath, kernelId, proxy, requireExisting = false) {
    const base = testStorage.checkedDir(path.join(dataPath, 'environments'));
    const profiles = await manager.getAllEnvironments();
    const deleted = await manager.getDeletedEnvironments();
    const directories = fs.readdirSync(base, { withFileTypes: true })
        .filter(item => item.isDirectory() || item.isSymbolicLink());
    assert.equal(deleted.length, 0, 'Unexpected deleted preview profile');
    assert.equal(directories.length, profiles.length, 'Unexpected preview profile directory');
    const target = { browserEngine: 'fingerprint-chromium', kernelId, proxy };
    if (!profiles.length) {
        assert.ok(!requireExisting, 'Existing preview fixture is required');
        const profile = await manager.createEnvironment('Preview fixture', 'E2E', '', {
            ...target, fingerprintConfig: { hardwareConcurrency: 6, windowSize: { width: 1280, height: 720 } },
        });
        return { profile, reused: false };
    }
    assert.equal(profiles.length, 1);
    const [profile] = profiles;
    assert.ok(isProfileId(profile.id) && profile.name === 'Preview fixture' && profile.groupName === 'E2E' &&
        !profile.isRunning && !profile.proxyId && profile.browserEngine === target.browserEngine,
    'Unexpected or busy preview test environment');
    const expected = path.join(base, profile.id.slice(0, 8).toLowerCase());
    assert.equal(path.relative(testStorage.checkedDir(expected), profile.dataDir), '');
    return { profile: await manager.updateEnvironment(profile.id, target), reused: true };
}
