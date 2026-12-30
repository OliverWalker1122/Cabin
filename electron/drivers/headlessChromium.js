import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';

const LISTENING =
    /DevTools listening on (ws:\/\/127\.0\.0\.1:(\d{1,5})\/devtools\/browser\/[a-f\d-]+)\s/i;

export async function startHeadlessChromium({
    browser,
    directory,
    onExit,
    signal,
    timeoutMs = 20000,
}) {
    if (process.platform !== 'linux' || process.getuid() === 0)
        throw new Error('Use an unprivileged Linux user');
    const defaults = path.join(directory, 'Default');
    await fs.mkdir(defaults, { recursive: true, mode: 0o700 });
    if (!(await fs.lstat(defaults)).isDirectory()) throw new Error('Invalid profile directory');
    const preferences = {
        credentials_enable_service: false,
        profile: { password_manager_enabled: false },
        autofill: { profile_enabled: false, credit_card_enabled: false },
    };
    try {
        await fs.writeFile(path.join(defaults, 'Preferences'), JSON.stringify(preferences), {
            flag: 'wx',
            mode: 0o600,
        });
    } catch (err) {
        if (err.code !== 'EEXIST') throw err;
    }
    signal.throwIfAborted();
    // Do not pass the service token, agent configuration or host shell environment
    // to the browser. Keep Chromium's native sandbox enabled.
    const child = spawn(
        browser,
        [
            '--headless',
            '--user-data-dir=' + directory,
            '--remote-debugging-address=127.0.0.1',
            '--remote-debugging-port=0',
            '--no-first-run',
            '--no-default-browser-check',
            '--disable-background-networking',
            '--disable-sync',
            '--disable-extensions',
            '--disable-component-update',
            '--disable-features=AutofillServerCommunication',
            'about:blank',
        ],
        {
            cwd: directory,
            env: { HOME: directory, LANG: 'C.UTF-8', PATH: '/usr/local/bin:/usr/bin:/bin' },
            stdio: ['ignore', 'ignore', 'pipe'],
            shell: false,
        },
    );
    let active = true;
    let endpoint;
    let terminated;
    const exited = new Promise((resolve) => {
        const done = () => {
            if (!active) return;
            active = false;
            resolve();
            onExit();
        };
        child.once('exit', done);
        child.once('error', done);
    });
    const waitExit = async (ms) => Promise.race([exited, delay(ms, null, { ref: false })]);
    const terminate = async () => {
        if (!active) return;
        if (endpoint) {
            const socket = new WebSocket(endpoint.wsEndpoint, {
                handshakeTimeout: 1200,
                perMessageDeflate: false,
            });
            socket.on('error', () => {});
            socket.once('open', () =>
                socket.send(JSON.stringify({ id: 1, method: 'Browser.close' })),
            );
            await waitExit(2500);
            socket.terminate();
        }
        if (active) {
            child.kill('SIGTERM');
            await waitExit(2000);
        }
        if (active) {
            child.kill('SIGKILL');
            await exited;
        }
    };
    const close = () => (terminated ??= terminate());
    try {
        endpoint = await new Promise((resolve, reject) => {
            let buffer = '';
            const timeout = setTimeout(fail, timeoutMs);
            function cleanup() {
                clearTimeout(timeout);
                child.stderr.off('data', read);
                child.stderr.resume();
                signal.removeEventListener('abort', fail);
                buffer = '';
            }
            function fail() {
                cleanup();
                reject(new Error('Headless browser unavailable'));
            }
            function read(chunk) {
                buffer = (buffer + chunk.toString('utf8')).slice(-8192);
                const found = buffer.match(LISTENING);
                if (!found) return;
                if (Number(found[2]) > 65535 || Number(found[2]) < 1) return fail();
                cleanup();
                resolve({ wsEndpoint: found[1], debugPort: Number(found[2]) });
            }
            child.stderr.on('data', read);
            signal.addEventListener('abort', fail, { once: true });
            void exited.then(fail);
        });
        if (!active || signal.aborted) throw new Error('Browser closed');
        return { endpoint, close };
    } catch {
        await close();
        throw new Error('Headless browser unavailable');
    }
}
