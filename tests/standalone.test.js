import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { startDaemon } from '../cli/daemon.mjs';
import { createClient, execute } from '../cli/cabin.mjs';
import { generateAutomationToken } from '../electron/domain/automationPolicy.js';
import { StandaloneProfiles } from '../electron/services/standaloneProfiles.js';

const token = generateAutomationToken();
async function fixture(t) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cabin-standalone-'));
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    let closes = 0;
    const launch = async ({ onExit }) => ({
        endpoint: {
            debugPort: 15433,
            wsEndpoint: 'ws://127.0.0.1:15433/devtools/browser/' + randomUUID(),
        },
        close: async () => {
            closes++;
            onExit();
        },
    });
    return {
        directory,
        launch,
        browser: process.execPath,
        token,
        port: 0,
        maxRunning: 1,
        closes: () => closes,
    };
}
test('standalone registration and CLI use pinned IDs and never expose internal ports', async (t) => {
    const opts = await fixture(t);
    await assert.rejects(startDaemon({ ...opts, token: '' }), { code: 'NO_TOKEN' });
    const service = await startDaemon(opts);
    const base = 'http://127.0.0.1:' + service.port;
    const request = createClient({ token, base });
    const command = (...args) => execute(args, { request, cwd: opts.directory });
    try {
        await assert.rejects(startDaemon(opts));
        assert.equal((await fetch(base + '/api/v1/status')).status, 401);
        assert.equal((await command('doctor')).runtime.mode, 'standalone');
        const first = await command('create', '--name', 'Test A', '--group', 'Studio');
        const second = await command('create', '--name', 'Test B', '--group', 'Studio');
        const result = await command('start', '--id', first.profileId);
        assert.equal(
            result.wsEndpoint,
            'ws://127.0.0.1:' + service.port + '/devtools/browser/' + first.profileId,
        );
        await assert.rejects(command('start', '--id', second.profileId), { code: 'CAPACITY' });
        for (const data of [
            { browserEngine: 'fingerprint-chromium' },
            { proxyId: randomUUID() },
            { startupUrl: 'https://example.invalid' },
        ]) {
            await assert.rejects(
                request('profiles/manage', { action: 'create', name: 'Not supported', ...data }),
                { code: 'UNSUPPORTED_OPERATION' },
            );
        }
        await assert.rejects(
            request('profiles/manage', {
                action: 'create',
                name: 'Reject unsupported network options',
                proxy: 'http://invalid.example:8000',
            }),
            { code: 'INVALID_INPUT' },
        );
        assert.equal((await command('list')).profiles.length, 2);
        assert.equal((await command('stop', '--id', first.profileId)).stopped, true);
        await command('start', '--id', second.profileId);
    } finally {
        await service.stop();
    }
    assert.equal(opts.closes(), 2);
    const restarted = await startDaemon(opts);
    try {
        const client = createClient({ base: 'http://127.0.0.1:' + restarted.port, token });
        const list = await client('profiles');
        assert.equal(list.profiles.length, 2);
        assert.ok(list.profiles.every((p) => !p.isRunning));
        assert.ok(
            !(await fs.readFile(path.join(opts.directory, 'cabin-profiles.json'), 'utf8')).includes(
                token,
            ),
        );
    } finally {
        await restarted.stop();
    }
});
test('standalone refuses shared data roots and records with proxy bindings', async (t) => {
    const opts = await fixture(t);
    await fs.writeFile(path.join(opts.directory, 'existing'), 'owned');
    await assert.rejects(startDaemon(opts), /dedicated/);
    const bad = {
        version: 1,
        profiles: [
            {
                id: randomUUID(),
                name: 'Invalid',
                groupName: 'QA',
                tags: [],
                browserEngine: 'system-chrome',
                proxyId: randomUUID(),
            },
        ],
    };
    await fs.writeFile(path.join(opts.directory, 'cabin-profiles.json'), JSON.stringify(bad));
    await assert.rejects(startDaemon(opts), { code: 'UNSUPPORTED_OPERATION' });
    assert.equal(opts.closes(), 0);
});
test('closing while launching cancels the pending child and frees the directory', async (t) => {
    const opts = await fixture(t);
    let cancelled = false;
    const profiles = await new StandaloneProfiles({
        ...opts,
        launch: ({ signal }) =>
            new Promise((_, reject) => {
                signal.addEventListener(
                    'abort',
                    () => {
                        cancelled = true;
                        reject(new Error('cancel'));
                    },
                    { once: true },
                );
            }),
    }).open();
    const row = profiles.createEnvironment('Fixture', 'Test');
    const pending = assert.rejects(profiles.launchEnvironmentForAutomation(row.id), {
        code: 'LAUNCH_FAILED',
    });
    await profiles.shutdown();
    await pending;
    assert.ok(cancelled);
    assert.equal(profiles.getRunningEnvironmentSummary().count, 0);
});
