import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createConfigurationDirectoryManager } from '../electron/drivers/configurationDirectory.js';
import resolveInstalledConfigurationDirectory from '../scripts/resolve-configuration-directory.cjs';

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cabin-directory-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    return root;
}

test('fresh installations default to Cabin while legacy data and explicit test directories stay readable', (t) => {
    const root = fixture(t);
    assert.equal(
        createConfigurationDirectoryManager({ appData: root }).resolve(),
        path.join(root, 'Cabin'),
    );
    const legacy = path.join(root, 'multichrome');
    fs.mkdirSync(legacy);
    fs.writeFileSync(path.join(legacy, 'app-settings.json'), '{}');
    assert.equal(
        createConfigurationDirectoryManager({ appData: root }).resolve(),
        legacy,
    );
    const explicitDirectory = path.join(root, 'isolated');
    assert.equal(
        createConfigurationDirectoryManager({
            appData: root,
            explicitDirectory,
        }).resolve(),
        explicitDirectory,
    );
});

test('unified migration copies config, SQLite, profiles, kernels, and logs while keeping originals as backup', (t) => {
    const root = fixture(t);
    const manager = createConfigurationDirectoryManager({ appData: root });
    const source = manager.resolve();
    const target = path.join(root, 'Unified CabinData');
    fs.mkdirSync(target);
    fs.writeFileSync(
        path.join(source, 'app-settings.json'),
        JSON.stringify({ locale: 'zh-CN', requireHealthCheckOnLaunch: false }),
    );
    fs.writeFileSync(
        path.join(source, 'managed-proxies.json'),
        JSON.stringify({ testOnly: 'synthetic-encrypted-payload' }),
    );
    fs.writeFileSync(
        path.join(source, 'fill-preferences.json'),
        JSON.stringify({ agentCardMode: 'focused' }),
    );
    fs.writeFileSync(
        path.join(source, 'identity-vault.json'),
        JSON.stringify({ testOnly: 'synthetic-vault-ciphertext' }),
    );
    fs.writeFileSync(
        path.join(source, 'Local State'),
        'synthetic-encryption-context',
    );
    fs.mkdirSync(path.join(source, 'Local Storage'));
    fs.writeFileSync(
        path.join(source, 'Local Storage', 'fixture'),
        'synthetic-ui-state',
    );
    fs.writeFileSync(
        path.join(source, 'chrome-environments.db'),
        'synthetic-sqlite-bytes',
    );
    fs.writeFileSync(
        path.join(source, 'config.json'),
        JSON.stringify({ chromeExecutablePath: 'C:\\Synthetic\\chrome.exe' }),
    );
    fs.mkdirSync(path.join(source, 'environments', 'a1b2c3d4'), {
        recursive: true,
    });
    fs.writeFileSync(
        path.join(source, 'environments', 'a1b2c3d4', 'Preferences'),
        'synthetic-profile',
    );
    fs.writeFileSync(
        path.join(source, 'environments', 'a1b2c3d4', 'lockfile'),
        'ephemeral-lock',
    );
    fs.mkdirSync(path.join(source, 'kernels', 'sing-box'), {
        recursive: true,
    });
    fs.writeFileSync(
        path.join(source, 'kernels', 'manifest.json'),
        '{"kernels":[]}',
    );
    fs.mkdirSync(path.join(source, 'logs'));
    fs.writeFileSync(path.join(source, 'logs', 'audit.jsonl'), '{}\n');
    fs.writeFileSync(path.join(source, 'unrelated-file'), 'do not copy');

    manager.scheduleChange(target, { copyData: true });
    assert.equal(
        fs.existsSync(path.join(target, 'app-settings.json')),
        false,
        'copy waits until the next startup',
    );
    assert.equal(
        resolveInstalledConfigurationDirectory(root),
        source,
        'read-only test discovery does not migrate pending configuration',
    );

    const restarted = createConfigurationDirectoryManager({ appData: root });
    assert.equal(restarted.resolve(), target);
    assert.equal(restarted.migrationFailed, false);
    assert.deepEqual(
        JSON.parse(
            fs.readFileSync(path.join(target, 'app-settings.json'), 'utf8'),
        ),
        {
            locale: 'zh-CN',
            requireHealthCheckOnLaunch: false,
            dataPath: target,
            initialSetupCompleted: true,
        },
    );
    for (const name of [
        'managed-proxies.json',
        'fill-preferences.json',
        'identity-vault.json',
        'Local State',
        'chrome-environments.db',
        'config.json',
    ]) {
        assert.equal(
            fs.readFileSync(path.join(target, name), 'utf8'),
            fs.readFileSync(path.join(source, name), 'utf8'),
        );
    }
    assert.equal(
        fs.readFileSync(path.join(target, 'Local Storage', 'fixture'), 'utf8'),
        'synthetic-ui-state',
    );
    assert.equal(
        fs.readFileSync(
            path.join(target, 'environments', 'a1b2c3d4', 'Preferences'),
            'utf8',
        ),
        'synthetic-profile',
    );
    assert.equal(
        fs.existsSync(path.join(target, 'environments', 'a1b2c3d4', 'lockfile')),
        false,
        'ephemeral Chromium lock files must not be copied',
    );
    assert.equal(
        fs.readFileSync(path.join(target, 'kernels', 'manifest.json'), 'utf8'),
        '{"kernels":[]}',
    );
    assert.equal(
        fs.readFileSync(path.join(target, 'logs', 'audit.jsonl'), 'utf8'),
        '{}\n',
    );
    assert.equal(fs.existsSync(path.join(target, 'unrelated-file')), false);
    assert.equal(
        fs.existsSync(
            path.join(source, 'environments', 'a1b2c3d4', 'Preferences'),
        ),
        true,
        'original data stays intact as backup',
    );
    assert.equal(
        createConfigurationDirectoryManager({ appData: root }).resolve(),
        target,
    );
    assert.equal(resolveInstalledConfigurationDirectory(root), target);
});

test('legacy split config and data directories merge cleanly into a unified target', (t) => {
    const root = fixture(t);
    const manager = createConfigurationDirectoryManager({ appData: root });
    const configSource = manager.resolve();
    const legacyDataSource = path.join(root, 'LegacyData');
    const unifiedTarget = path.join(root, 'UnifiedTarget');
    fs.mkdirSync(path.join(legacyDataSource, 'environments', '11223344'), {
        recursive: true,
    });
    fs.mkdirSync(path.join(legacyDataSource, 'kernels'), { recursive: true });
    fs.mkdirSync(unifiedTarget);

    fs.writeFileSync(
        path.join(configSource, 'app-settings.json'),
        JSON.stringify({ dataPath: legacyDataSource, locale: 'en-US' }),
    );
    fs.writeFileSync(
        path.join(legacyDataSource, 'chrome-environments.db'),
        'legacy-db',
    );
    fs.writeFileSync(
        path.join(legacyDataSource, 'environments', '11223344', 'Preferences'),
        'legacy-pref',
    );
    fs.writeFileSync(
        path.join(legacyDataSource, 'kernels', 'manifest.json'),
        '{"kernels":[]}',
    );

    manager.scheduleChange(unifiedTarget, {
        sourceDataDirectory: legacyDataSource,
        copyData: true,
    });
    const restarted = createConfigurationDirectoryManager({ appData: root });
    assert.equal(restarted.resolve(), unifiedTarget);
    assert.equal(restarted.migrationFailed, false);
    assert.equal(
        JSON.parse(
            fs.readFileSync(path.join(unifiedTarget, 'app-settings.json'), 'utf8'),
        ).dataPath,
        unifiedTarget,
    );
    assert.equal(
        fs.readFileSync(
            path.join(unifiedTarget, 'chrome-environments.db'),
            'utf8',
        ),
        'legacy-db',
    );
    assert.equal(
        fs.readFileSync(
            path.join(unifiedTarget, 'environments', '11223344', 'Preferences'),
            'utf8',
        ),
        'legacy-pref',
    );
});

test('first-run migration preserves initialSetupCompleted=false and supports creating a recommended target folder', (t) => {
    const root = fixture(t);
    const manager = createConfigurationDirectoryManager({ appData: root });
    manager.resolve();
    const recommendedTarget = path.join(root, 'CabinData');

    assert.throws(() => manager.inspectTarget(recommendedTarget));
    const inspected = manager.inspectTarget(recommendedTarget, {
        allowCreate: true,
    });
    assert.deepEqual(inspected, {
        target: recommendedTarget,
        mode: 'migrate',
        exists: false,
    });

    manager.scheduleChange(recommendedTarget, { allowCreate: true });
    const restarted = createConfigurationDirectoryManager({ appData: root });
    assert.equal(restarted.resolve(), recommendedTarget);
    assert.equal(restarted.migrationFailed, false);
    assert.deepEqual(
        JSON.parse(
            fs.readFileSync(
                path.join(recommendedTarget, 'app-settings.json'),
                'utf8',
            ),
        ),
        {
            dataPath: recommendedTarget,
            initialSetupCompleted: false,
        },
    );
});

test('switching to an existing Cabin data folder preserves its files and updates copied dataPath', (t) => {
    const root = fixture(t);
    const manager = createConfigurationDirectoryManager({ appData: root });
    const source = manager.resolve();
    fs.writeFileSync(
        path.join(source, 'app-settings.json'),
        JSON.stringify({ locale: 'en-US', dataPath: source }),
    );

    const existingBackup = path.join(root, 'CopiedCabinData');
    fs.mkdirSync(path.join(existingBackup, 'environments', 'deadbeef'), {
        recursive: true,
    });
    fs.writeFileSync(
        path.join(existingBackup, 'app-settings.json'),
        JSON.stringify({
            locale: 'zh-CN',
            dataPath: path.join(root, 'OldDrivePath'),
            initialSetupCompleted: true,
        }),
    );
    fs.writeFileSync(
        path.join(existingBackup, 'chrome-environments.db'),
        'existing-db-untouched',
    );

    const inspected = manager.inspectTarget(existingBackup);
    assert.equal(inspected.mode, 'switch');
    manager.scheduleChange(existingBackup);

    const restarted = createConfigurationDirectoryManager({ appData: root });
    assert.equal(restarted.resolve(), existingBackup);
    assert.equal(restarted.migrationFailed, false);
    assert.deepEqual(
        JSON.parse(
            fs.readFileSync(
                path.join(existingBackup, 'app-settings.json'),
                'utf8',
            ),
        ),
        {
            locale: 'zh-CN',
            dataPath: existingBackup,
            initialSetupCompleted: true,
        },
    );
    assert.equal(
        fs.readFileSync(
            path.join(existingBackup, 'chrome-environments.db'),
            'utf8',
        ),
        'existing-db-untouched',
    );
});

test('default point-only change switches directory without copying profiles, kernels, or proxies', (t) => {
    const root = fixture(t);
    const manager = createConfigurationDirectoryManager({ appData: root });
    const source = manager.resolve();
    const target = path.join(root, 'PointOnlyTarget');
    fs.mkdirSync(target);
    fs.writeFileSync(
        path.join(source, 'app-settings.json'),
        JSON.stringify({ locale: 'zh-CN', dataPath: source }),
    );
    fs.writeFileSync(
        path.join(source, 'managed-proxies.json'),
        JSON.stringify({ testOnly: 'synthetic-encrypted-payload' }),
    );
    fs.writeFileSync(
        path.join(source, 'chrome-environments.db'),
        'synthetic-db',
    );
    fs.mkdirSync(path.join(source, 'environments', 'a1b2c3d4'), {
        recursive: true,
    });
    fs.writeFileSync(
        path.join(source, 'environments', 'a1b2c3d4', 'Preferences'),
        'synthetic-profile',
    );
    fs.mkdirSync(path.join(source, 'kernels'), { recursive: true });
    fs.writeFileSync(
        path.join(source, 'kernels', 'manifest.json'),
        '{"kernels":[]}',
    );

    const scheduled = manager.scheduleChange(target);
    assert.equal(scheduled.pendingMode, 'point');

    const restarted = createConfigurationDirectoryManager({ appData: root });
    assert.equal(restarted.resolve(), target);
    assert.equal(restarted.migrationFailed, false);
    assert.deepEqual(
        JSON.parse(
            fs.readFileSync(path.join(target, 'app-settings.json'), 'utf8'),
        ),
        {
            dataPath: target,
            initialSetupCompleted: true,
            locale: 'zh-CN',
        },
    );
    assert.equal(fs.existsSync(path.join(target, 'managed-proxies.json')), false);
    assert.equal(
        fs.existsSync(path.join(target, 'chrome-environments.db')),
        false,
    );
    assert.equal(fs.existsSync(path.join(target, 'environments')), false);
    assert.equal(fs.existsSync(path.join(target, 'kernels')), false);
    assert.equal(
        fs.existsSync(
            path.join(source, 'environments', 'a1b2c3d4', 'Preferences'),
        ),
        true,
    );
});

test('switching to legacy split config folder preserves its existing external dataPath', (t) => {
    const root = fixture(t);
    const manager = createConfigurationDirectoryManager({ appData: root });
    const source = manager.resolve();
    fs.writeFileSync(
        path.join(source, 'app-settings.json'),
        JSON.stringify({ locale: 'en-US', dataPath: source }),
    );

    const externalDataOnly = path.join(root, 'ExternalDriveData');
    fs.mkdirSync(path.join(externalDataOnly, 'environments'), {
        recursive: true,
    });
    fs.writeFileSync(
        path.join(externalDataOnly, 'chrome-environments.db'),
        'real-31-profiles-db',
    );

    const legacyConfig = path.join(root, 'LegacySplitConfig');
    fs.mkdirSync(path.join(legacyConfig, 'environments'), { recursive: true });
    fs.writeFileSync(
        path.join(legacyConfig, 'chrome-environments.db'),
        'old-empty-db',
    );
    fs.writeFileSync(
        path.join(legacyConfig, 'app-settings.json'),
        JSON.stringify({ locale: 'zh-CN', dataPath: externalDataOnly }),
    );

    manager.scheduleChange(legacyConfig);
    const restarted = createConfigurationDirectoryManager({ appData: root });
    assert.equal(restarted.resolve(), legacyConfig);
    assert.equal(restarted.migrationFailed, false);
    assert.deepEqual(
        JSON.parse(
            fs.readFileSync(
                path.join(legacyConfig, 'app-settings.json'),
                'utf8',
            ),
        ),
        {
            locale: 'zh-CN',
            dataPath: externalDataOnly,
        },
    );
});

test('merging legacy split config directly into existing data directory copies only configs without touching profiles', (t) => {
    const root = fixture(t);
    const manager = createConfigurationDirectoryManager({ appData: root });
    const legacyConfig = manager.resolve();
    const existingDataDir = path.join(root, 'ExistingDriveData');
    fs.mkdirSync(path.join(existingDataDir, 'environments', 'aabbccdd'), {
        recursive: true,
    });
    fs.mkdirSync(path.join(existingDataDir, 'kernels'), { recursive: true });
    fs.writeFileSync(
        path.join(existingDataDir, 'chrome-environments.db'),
        '31-profiles-db-untouched',
    );
    fs.writeFileSync(
        path.join(existingDataDir, 'environments', 'aabbccdd', 'Preferences'),
        'profile-untouched',
    );

    fs.writeFileSync(
        path.join(legacyConfig, 'app-settings.json'),
        JSON.stringify({ locale: 'zh-CN', dataPath: existingDataDir }),
    );
    fs.writeFileSync(
        path.join(legacyConfig, 'managed-proxies.json'),
        JSON.stringify({ testOnly: 'encrypted-proxies' }),
    );
    fs.writeFileSync(
        path.join(legacyConfig, 'Local State'),
        'synthetic-dpapi-context',
    );

    const inspected = manager.inspectTarget(existingDataDir, {
        sourceDataDirectory: existingDataDir,
    });
    assert.equal(inspected.mode, 'merge-config');

    // Nested subfolders of the data dir must still be rejected
    assert.throws(
        () =>
            manager.inspectTarget(path.join(existingDataDir, 'environments'), {
                sourceDataDirectory: existingDataDir,
            }),
        /overlapping-directory/,
    );

    const scheduled = manager.scheduleChange(existingDataDir, {
        sourceDataDirectory: existingDataDir,
    });
    assert.equal(scheduled.pendingMode, 'merge-config');

    const restarted = createConfigurationDirectoryManager({ appData: root });
    assert.equal(restarted.resolve(), existingDataDir);
    assert.equal(restarted.migrationFailed, false);
    assert.deepEqual(
        JSON.parse(
            fs.readFileSync(
                path.join(existingDataDir, 'app-settings.json'),
                'utf8',
            ),
        ),
        {
            locale: 'zh-CN',
            dataPath: existingDataDir,
            initialSetupCompleted: true,
        },
    );
    assert.equal(
        fs.readFileSync(
            path.join(existingDataDir, 'managed-proxies.json'),
            'utf8',
        ),
        JSON.stringify({ testOnly: 'encrypted-proxies' }),
    );
    assert.equal(
        fs.readFileSync(path.join(existingDataDir, 'Local State'), 'utf8'),
        'synthetic-dpapi-context',
    );
    assert.equal(
        fs.readFileSync(
            path.join(existingDataDir, 'chrome-environments.db'),
            'utf8',
        ),
        '31-profiles-db-untouched',
    );
    assert.equal(
        fs.readFileSync(
            path.join(existingDataDir, 'environments', 'aabbccdd', 'Preferences'),
            'utf8',
        ),
        'profile-untouched',
    );
    assert.equal(
        fs.existsSync(path.join(legacyConfig, 'managed-proxies.json')),
        true,
        'legacy config backup remains intact',
    );
});

test('unsafe targets (install dir, root, overlapping, unrelated non-empty) are rejected and concurrent changes roll back', (t) => {
    const root = fixture(t);
    const installDirectory = path.join(root, 'InstallDir');
    fs.mkdirSync(path.join(installDirectory, 'sub'), { recursive: true });
    const manager = createConfigurationDirectoryManager({
        appData: root,
        installDirectory,
    });
    const source = manager.resolve();
    const nested = path.join(source, 'nested');
    fs.mkdirSync(nested);

    assert.throws(
        () => manager.inspectTarget(installDirectory),
        /install-directory/,
    );
    assert.throws(
        () => manager.inspectTarget(path.join(installDirectory, 'sub')),
        /install-directory/,
    );
    assert.throws(
        () => manager.inspectTarget(path.parse(root).root),
        /root-directory/,
    );
    for (const target of [source, root, nested, 'relative', null]) {
        assert.throws(() => manager.scheduleChange(target));
    }

    const target = path.join(root, 'target');
    fs.mkdirSync(target);
    manager.scheduleChange(target);
    fs.writeFileSync(path.join(target, 'keep'), 'existing-content');
    const restarted = createConfigurationDirectoryManager({ appData: root });
    assert.equal(restarted.resolve(), source);
    assert.equal(restarted.migrationFailed, true);
    assert.equal(
        fs.readFileSync(path.join(target, 'keep'), 'utf8'),
        'existing-content',
    );
    assert.equal(
        createConfigurationDirectoryManager({ appData: root }).resolve(),
        source,
    );
});
