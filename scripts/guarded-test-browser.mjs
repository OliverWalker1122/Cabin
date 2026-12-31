import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { findSystemChromeExecutable } from '../electron/drivers/chromeDiscovery.js';
import { reserveWindowsTestLaunch } from '../electron/drivers/windowsTestBrowser.js';
import { getKernelCatalog } from '../electron/domain/kernelPolicy.js';
import { verifyKernelTree } from '../electron/drivers/kernelIntegrity.js';
import './require-browser-supervisor.cjs';
import testStorage from './browser-test-storage.cjs';

// Two dedicated, reusable profiles. Callers cannot pass arbitrary directories,
// switches or executables. All test pages run in a separate disposable context.
export async function openTestBrowser(slot = 1, { minimized = false, legacyFixture } = {}) {
    if (slot !== 1 && slot !== 2) throw new Error('Browser probe slot must be 1 or 2');
    const executable = legacyFixture
        ? await checkedLegacyFixture(legacyFixture)
        : findSystemChromeExecutable() || chromium.executablePath();
    if (!fs.existsSync(executable)) throw new Error('No local Chrome or Chromium installation found');
    if (process.platform === 'linux' && /\.exe$/i.test(fs.realpathSync(executable))) {
        throw new Error('Linux browser tests require a native Linux browser');
    }
    const storage = testStorage.configuredRoot();
    const root = storage ? testStorage.ownedDir(path.join(storage, 'probes')) :
        path.join(os.homedir(), '.cache', 'cabin-browser-tests', process.platform);
    const profile = path.join(root, 'slot-' + slot);
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(root).isDirectory()) throw new Error('Invalid browser test root');
    const owner = path.join(profile, '.cabin-test-profile');
    if (!fs.existsSync(profile)) {
        fs.mkdirSync(profile, { mode: 0o700 });
        fs.writeFileSync(owner, '', { flag: 'wx', mode: 0o600 });
    }
    if (!fs.lstatSync(profile).isDirectory() || !fs.lstatSync(owner).isFile()) {
        throw new Error('Refusing to use an unrelated profile');
    }
    const args = [
        '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
        minimized === true ? '--start-minimized' : '--headless=new',
        '--disable-background-networking', '--disable-component-update',
        '--disable-extensions', '--disable-sync', '--disable-quic', '--site-per-process',
        '--proxy-server=http://127.0.0.1:1', '--host-resolver-rules=MAP * ~NOTFOUND',
        '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', 'about:blank',
    ];
    const engine = legacyFixture ? 'fingerprint-chromium' : 'system-chrome';
    const permit = process.platform === 'win32'
        ? await reserveWindowsTestLaunch(process.env.MULTICHROME_TEST_AUDIT_DIR, engine, root)
        : null;
    const launch = flags => spawn(executable, flags, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let child;
    try {
        child = permit ? permit.spawn(args, launch) : launch(args);
    } finally {
        permit?.cancel();
    }
    const exited = once(child, 'exit');
    let browser;
    const close = async () => {
        if (browser?.isConnected()) {
            const session = await browser.newBrowserCDPSession().catch(() => null);
            await session?.send('Browser.close').catch(() => {});
            await browser.close().catch(() => {});
        }
        if (child.exitCode === null && child.signalCode === null) {
            await Promise.race([exited, delay(2500, undefined, { ref: false })]);
            if (child.exitCode === null && child.signalCode === null) child.kill();
        }
        await exited;
    };
    try {
        // Only attach to the loopback endpoint announced by our own child.
        const endpoint = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Browser probe startup timed out')), 15000);
            let tail = '';
            child.stderr.setEncoding('utf8');
            child.stderr.on('data', chunk => {
                tail = (tail + chunk).slice(-4096);
                const match = tail.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f\d-]+)\s/i);
                if (!match) return;
                clearTimeout(timer);
                resolve(match[1]);
            });
            exited.then(() => {
                clearTimeout(timer);
                reject(new Error('Browser exited before startup. Check the selected test slot.'));
            }, reject);
        });
        // Headless mode and Playwright focus emulation both mask native minimization.
        browser = await chromium.connectOverCDP(endpoint, {
            timeout: 10000, noDefaults: minimized === true,
        });
        return { browser, debugPort: Number(new URL(endpoint).port), pid: child.pid, close };
    } catch {
        await close();
        throw new Error('Could not connect to the isolated test browser');
    }
}

// Permit only an unpacked, catalog-pinned legacy test build in the project's
// scratch directory. The same supervisor and diagnostic slot checks apply.
async function checkedLegacyFixture(name) {
    const release = getKernelCatalog(process.platform, process.arch).find(item =>
        item.id === 'fingerprint-chromium-148.0.7778.215' && item.review === 'legacy');
    if (process.platform !== 'win32' || !release ||
        !name.split('/').every(part => /^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(part))) {
        throw new Error('Expected a Windows legacy kernel fixture under .tmp');
    }
    const base = fs.realpathSync(fileURLToPath(new URL('../.tmp/', import.meta.url)));
    const directory = fs.realpathSync(path.join(base, name));
    const relative = path.relative(base, directory);
    if (!relative || path.isAbsolute(relative) || relative.startsWith('..')) {
        throw new Error('Invalid kernel fixture location');
    }
    const executable = path.join(directory, release.entry);
    await verifyKernelTree(executable, release);
    return executable;
}
