#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { generateAutomationToken } from '../electron/domain/automationPolicy.js';
import { CABIN_SKILL_FILES } from '../electron/drivers/installSkill.js';
const { values, positionals } = parseArgs({
    options: { film: { type: 'boolean' }, package: { type: 'string' } },
    allowPositionals: true,
});
const film = values.film;
const binary = positionals[0] || '/usr/bin/google-chrome';
const distribution = values.package
    ? path.resolve(values.package)
    : fileURLToPath(new URL('../dist/standalone/', import.meta.url));
const cli = path.join(distribution, 'cli', 'cabin.mjs');
const { startLab } = await import(
    pathToFileURL(path.join(distribution, 'scripts', 'cabin-lab.mjs')).href
);
const token = generateAutomationToken();
const env = {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    SKIP_DOTENV: 'true',
    DOTENV_CONFIG_PATH: '/dev/null',
    MULTICHROME_API_TOKEN: token,
};
const at = () => performance.now();
let phase = 'startup';
function check(condition, label) {
    if (!condition) throw new Error(label);
}
async function until(fn, ms = 25000) {
    const end = at() + ms;
    while (at() < end) {
        const result = await fn();
        if (result) return result;
        await delay(100);
    }
    throw new Error('timeout');
}

async function verify() {
    if (process.platform !== 'linux' || process.getuid() === 0)
        throw new Error('linux-user-required');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cabin-headless-lab-'));
    const lab = await startLab();
    const args = { env: { ...env, HOME: root }, cwd: root, stdio: ['pipe', 'pipe', 'pipe'] };
    const run = (argv, input = '') =>
        new Promise((resolve, reject) => {
            const task = spawn(process.execPath, [cli, ...argv], args);
            let out = '';
            task.stdout.on('data', (chunk) => {
                out += chunk.toString();
            });
            task.stderr.resume();
            task.stdin.end(input);
            task.once('error', () => reject(new Error('cli-error')));
            task.once('close', (code) => {
                try {
                    const json = JSON.parse(out.trim());
                    if (code || json.ok === false)
                        reject(
                            new Error(
                                [
                                    'LAUNCH_FAILED',
                                    'AUTH',
                                    'CAPACITY',
                                    'OFFLINE',
                                    'UNSUPPORTED_OPERATION',
                                ].includes(json.error?.code)
                                    ? json.error.code
                                    : 'cli-failed',
                            ),
                        );
                    else resolve(json.data ?? json);
                } catch {
                    reject(new Error('invalid-response'));
                }
            });
        });
    const call = (...cmd) => run([...cmd, '--json']);
    const mcp = (name, input) =>
        run(
            ['mcp'],
            JSON.stringify({
                jsonrpc: '2.0',
                method: 'tools/call',
                id: 1,
                params: { name, arguments: input },
            }) + '\n',
        );
    let child;
    const start = async () => {
        const since = at();
        child = spawn(
            process.execPath,
            [
                cli,
                'service',
                '--directory',
                path.join(root, 'data'),
                '--browser',
                binary,
                '--port',
                '0',
            ],
            args,
        );
        child.stderr.resume();
        child.stdin.end();
        let ready = '';
        child.stdout.on('data', (b) => {
            ready += b.toString();
        });
        const port = await until(() => {
            check(child.exitCode === null, 'daemon-exited');
            return ready.match(/ready on 127\.0\.0\.1:(\d+)/)?.[1];
        });
        args.env.MULTICHROME_API_URL = 'http://127.0.0.1:' + port;
        return Math.round(at() - since);
    };
    const stop = async () => {
        if (!child || child.exitCode !== null || child.signalCode) return;
        const monitor = once(child, 'exit');
        child.kill('SIGTERM');
        const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
        const [code] = await monitor;
        clearTimeout(timer);
        check(code === 0, 'shutdown');
    };

    const browsers = [];
    try {
        phase = 'package';
        for (const name of ['README.md', 'LICENSE', 'LICENSE-ws']) {
            check((await fs.stat(path.join(distribution, name))).size > 0, 'missing-files');
        }
        const installed = [];
        for (const [client, prefix] of [
            ['codex', '.agents'],
            ['claude', '.claude'],
            ['other', ''],
        ]) {
            const result = await call('install-skill', '--client', client);
            check(result.installed, 'skill-install');
            const folder = path.join(root, prefix, 'skills', 'cabin');
            for (const name of CABIN_SKILL_FILES) {
                check((await fs.stat(path.join(folder, name))).size > 0, 'missing-skill');
            }
            installed.push(client);
        }
        phase = 'startup';
        const readyMs = await start();
        phase = 'auth';
        check(
            (await fetch(args.env.MULTICHROME_API_URL + '/api/v1/status')).status === 401,
            'auth',
        );
        const idle = (await call('doctor')).runtime;
        check(idle.mode === 'standalone' && idle.renderers === 0, 'mode');
        const ids = [];
        const names = ['north', 'west', 'east'];
        for (const name of names) {
            phase = 'create-' + name;
            const result = await call('create', '--name', name, '--group', 'Lab');
            ids.push(result.profileId);
        }
        phase = 'mcp-list';
        const viaMcp = await mcp('list_profiles', { view: 'summary' });
        check(viaMcp.result?.structuredContent?.count === 3, 'list');
        // Each workspace gets its own synthetic session before the task starts.
        // The common report URL derives the result from the restored browser state.
        phase = 'seed';
        const connect = async (profile) => {
            const browser = await chromium.connectOverCDP(profile.wsEndpoint, {
                headers: { Authorization: 'Bearer ' + token, 'X-Cabin-Client': 'playwright' },
                timeout: 16000,
            });
            browsers.push(browser);
            const page = browser.contexts()[0].pages()[0];
            page.setDefaultTimeout(6000);
            // Keep the native viewport for each profile.
            return { browser, page };
        };
        const starts = () => Promise.all(ids.map((id) => call('start', '--id', id)));
        const seeds = await starts();
        const captures = { ready: {}, reports: {} };
        const capture = async (page, bucket, key) => {
            if (film)
                bucket[key] =
                    'data:image/png;base64,' + (await page.screenshot()).toString('base64');
        };
        await Promise.all(
            seeds.map(async (profile, i) => {
                const { browser, page } = await connect(profile);
                const name = names[i];
                const blank = await page.goto(lab.origin + '/demo/report');
                check(
                    blank.status() === 401 &&
                        (await page.evaluate(() => localStorage.getItem('lab'))) === null,
                    'new-profile',
                );
                await page.goto(lab.origin + '/demo/' + name);
                await page.getByRole('link', { name: 'Open report' }).waitFor();
                await page.evaluate((n) => localStorage.setItem('lab', n), name);
                await capture(page, captures.ready, name);
                await browser.close();
            }),
        );
        await until(async () => (await call('sessions')).sessions.length === 0);
        await Promise.all(ids.map((id) => call('stop', '--id', id)));
        check(
            (await call('list')).profiles.every((p) => !p.running),
            'preparation',
        );
        phase = 'launch';
        const started = at();
        const profiles = await starts();
        const launchMs = Math.round(at() - started);
        phase = 'reports';
        const reports = await Promise.all(
            profiles.map(async (profile, i) => {
                const { page } = await connect(profile);
                const name = names[i];
                const first = await page.goto(lab.origin + '/demo/report');
                const recovered = first.status() === 503;
                check(recovered === (name === 'west'), 'recovery-profile');
                check(
                    (await page.evaluate(() => localStorage.getItem('lab'))) === name,
                    'isolation',
                );
                if (recovered) {
                    await capture(page, captures, 'error');
                    const retry = await page.reload();
                    check(retry.status() === 200, 'recovery');
                } else check(first.status() === 200, 'report-http');
                check(
                    (await page.locator('h1').innerText()).toLowerCase() === name + ' studio',
                    'identity',
                );
                const count = Number(await page.locator('output').innerText());
                check(count === [12, 7, 5][i], 'per-profile-count');
                await capture(page, captures.reports, name);
                return { name, count, recovered };
            }),
        );
        phase = 'sessions';
        const active = await call('sessions');
        check(
            active.sessions.length === 3 && active.sessions.every((s) => s.client === 'Playwright'),
            'sessions',
        );
        check(
            reports.reduce((n, item) => n + item.count, 0) === 24 &&
                reports.filter((r) => r.recovered).length === 1,
            'report',
        );
        const busy = (await call('status')).runtime;
        await Promise.all(browsers.map((b) => b.close()));
        await until(async () => (await call('sessions')).sessions.length === 0);
        phase = 'stop';
        const stopped = await mcp('stop_profile', { profileId: ids[0] });
        check(stopped.result?.structuredContent?.stopped, 'mcp-stop');
        await stop();
        phase = 'restart';
        await start();
        const saved = (await call('list')).profiles;
        check(
            saved.length === 3 && saved.every((p) => !p.running && ids.includes(p.id)),
            'persistence',
        );
        phase = 'mcp-start';
        const wake = await mcp('start_profile', { profileId: ids[0], setActive: false });
        const attached = await chromium.connectOverCDP(wake.result.structuredContent.wsEndpoint, {
            headers: { Authorization: 'Bearer ' + token },
            timeout: 15000,
        });
        browsers.push(attached);
        const tab = attached.contexts()[0].pages()[0];
        await tab.goto(lab.origin + '/demo/report');
        check((await tab.locator('output').innerText()) === '12', 'restored-report');
        check(await tab.evaluate(() => localStorage.getItem('lab') === 'north'), 'profile-state');
        if (film) {
            phase = 'render';
            const { renderFilm } = await import('./render-lab-demo.mjs');
            await renderFilm(tab, { captures, reports, launchMs, readyMs });
        }
        await attached.close();
        await until(async () => (await call('sessions')).sessions.length === 0);
        await call('stop', '--id', ids[0]);
        await stop();
        console.log(
            JSON.stringify({
                ok: true,
                installed,
                readyMs,
                launchMs,
                idle,
                busy,
                reports,
                profilesRestored: saved.length,
                localStateRestored: true,
                shutdown: true,
            }),
        );
    } finally {
        await Promise.allSettled(browsers.map((b) => b.close()));
        await stop();
        await lab.close();
        await fs.rm(root, { recursive: true, force: true });
    }
}
verify().catch((err) => {
    const safe = /^[A-Z_-]+$/.test(err.message) ? err.message : err.name;
    console.error('Headless verification failed at ' + phase + ' (' + safe + ')');
    process.exitCode = 1;
});
