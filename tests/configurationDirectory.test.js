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

test('configuration switch survives restart, preserves encryption context and leaves browser data in place', (t) => {
    const root = fixture(t);
    const manager = createConfigurationDirectoryManager({ appData: root });
    const source = manager.resolve();
    const target = path.join(root, 'Custom Config');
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
        path.join(source, 'Local State'),
        'synthetic-encryption-context',
    );
    fs.mkdirSync(path.join(source, 'Local Storage'));
    fs.writeFileSync(
        path.join(source, 'Local Storage', 'fixture'),
        'synthetic-ui-state',
    );
    fs.mkdirSync(path.join(source, 'environments'));
    fs.writeFileSync(
        path.join(source, 'environments', 'fixture'),
        'synthetic-profile',
    );
    fs.writeFileSync(path.join(source, 'unrelated-file'), 'do not copy');
    manager.scheduleChange(target);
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
            dataPath: source,
        },
    );
    for (const name of ['managed-proxies.json', 'Local State'])
        assert.equal(
            fs.readFileSync(path.join(target, name), 'utf8'),
            fs.readFileSync(path.join(source, name), 'utf8'),
        );
    assert.equal(
        fs.readFileSync(path.join(target, 'Local Storage', 'fixture'), 'utf8'),
        'synthetic-ui-state',
    );
    assert.equal(fs.existsSync(path.join(target, 'environments')), false);
    assert.equal(fs.existsSync(path.join(target, 'unrelated-file')), false);
    assert.equal(
        fs.existsSync(path.join(source, 'environments', 'fixture')),
        true,
    );
    assert.equal(
        createConfigurationDirectoryManager({ appData: root }).resolve(),
        target,
    );
    assert.equal(resolveInstalledConfigurationDirectory(root), target);
});

test('unsafe targets are rejected and a changed target rolls back without overwriting files', (t) => {
    const root = fixture(t);
    const manager = createConfigurationDirectoryManager({ appData: root });
    const source = manager.resolve();
    const nested = path.join(source, 'nested');
    fs.mkdirSync(nested);
    for (const target of [source, root, nested, 'relative', null])
        assert.throws(() => manager.scheduleChange(target));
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
