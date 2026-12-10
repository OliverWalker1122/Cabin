import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { _electron as electron } from 'playwright-core';

const project = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
);
const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'cabin-settings-'));
const source = path.join(fixture, 'Original Config');
const target = path.join(fixture, 'Selected Config');
await fs.mkdir(target);
const childEnv = {
    ...process.env,
    SKIP_DOTENV: 'true',
    DOTENV_CONFIG_PATH: '/dev/null',
    NODE_ENV: 'production',
};
delete childEnv.ELECTRON_RUN_AS_NODE;
const launch = () =>
    electron.launch({
        args: [project, `--user-data-dir=${source}`],
        env: childEnv,
        cwd: project,
    });
async function capture(page, name) {
    if (!process.argv.includes('--screenshots')) return;
    const directory = path.join(project, '.tmp', 'ui-screenshots');
    await fs.mkdir(directory, { recursive: true });
    await page.screenshot({
        path: path.join(directory, `${name}.png`),
        animations: 'disabled',
    });
}
let application;
async function closeApplication() {
    const current = application;
    if (!current) return;
    const child = current.process();
    if (child.exitCode !== null) return;
    let timer;
    await Promise.race([
        current.close().catch(() => {}),
        new Promise((resolve) => {
            timer = setTimeout(resolve, 5000);
        }),
    ]);
    clearTimeout(timer);
    if (child.exitCode === null) {
        if (process.platform === 'win32') {
            await promisify(execFile)(
                'taskkill.exe',
                ['/PID', String(child.pid), '/T', '/F'],
                { windowsHide: true },
            );
        } else {
            child.kill('SIGKILL');
        }
    }
}
const deadline = setTimeout(() => {
    console.error('[FAIL] Settings verification timed out');
    void closeApplication().finally(() => process.exit(1));
}, 90000);
try {
    application = await launch();
    let page = await application.firstWindow();
    page.setDefaultTimeout(15000);
    await page.getByTestId('initial-setup-dialog').waitFor();
    await capture(page, 'settings-first-run');
    const originalSettings = await page.evaluate(() =>
        window.electronAPI.settings.getSettings(),
    );
    assert.equal(originalSettings.requireHealthCheckOnLaunch, true);
    assert.equal(originalSettings.initialSetupCompleted, false);
    const status = await page.evaluate(() =>
        window.electronAPI.kernels.getStatus(),
    );
    // Simulate downloads only in this isolated app. Never contact a release server.
    await application.evaluate(({ ipcMain }, status) => {
        const state = {
            ...status,
            installedKernels: [],
            activeKernelId: null,
            installedSingbox: [],
            activeSingboxId: null,
        };
        globalThis.settingsTestDownloads = [];
        let failFingerprintOnce = true;
        ipcMain.removeHandler('proxies:core-info');
        ipcMain.handle('proxies:core-info', () => ({
            available: false,
            version: '',
            configDirectory: '',
        }));
        ipcMain.removeHandler('kernels:status');
        ipcMain.handle('kernels:status', () => state);
        for (const [channel, kind] of [
            ['kernels:download-singbox', 'sing-box'],
            ['kernels:download', 'fingerprint-chromium'],
        ]) {
            ipcMain.removeHandler(channel);
            ipcMain.handle(channel, (_, version) => {
                globalThis.settingsTestDownloads.push(kind);
                if (kind === 'fingerprint-chromium' && failFingerprintOnce) {
                    failFingerprintOnce = false;
                    throw new Error('Synthetic download failure');
                }
                const installed = {
                    id: `fixture-${kind}`,
                    version,
                    source: 'github-release',
                    name: kind,
                };
                if (kind === 'sing-box') {
                    state.activeSingboxId = installed.id;
                    state.installedSingbox = [installed];
                } else {
                    state.activeKernelId = installed.id;
                    state.installedKernels = [installed];
                }
                return { installed, status: state };
            });
        }
    }, status);
    await page.reload();
    await page.getByTestId('initial-setup-install').click();
    await page
        .getByText('Synthetic download failure', { exact: false })
        .waitFor();
    await page.getByTestId('initial-setup-install').click();
    await page
        .getByRole('button', { name: 'Get Started', exact: true })
        .waitFor();
    const downloads = await application.evaluate(
        () => globalThis.settingsTestDownloads,
    );
    assert.deepEqual(downloads, [
        'sing-box',
        'fingerprint-chromium',
        'fingerprint-chromium',
    ]);
    await page.getByTestId('initial-setup-install').click();
    await page.getByTestId('initial-setup-dialog').waitFor({ state: 'hidden' });
    assert.equal(
        await page.evaluate(() =>
            window.electronAPI.settings
                .getSettings()
                .then((s) => s.initialSetupCompleted),
        ),
        true,
    );
    console.log(
        '[PASS] First-run component installation, error recovery, and completion persistence (simulated downloads)',
    );
    // A generated token belongs only to this disposable fixture and is never printed.
    const originalToken = await page.evaluate(() =>
        window.electronAPI.automation.getToken(),
    );
    assert.ok(originalToken);
    await page.evaluate(() =>
        window.electronAPI.chromeEnvironments.create(
            'Directory migration fixture',
            'Fixture',
            '',
            { browserEngine: 'system-chrome' },
        ),
    );
    await application.close();
    console.log('[CHECK] Reopening the completed first-run fixture');
    application = await launch();
    page = await application.firstWindow();
    page.setDefaultTimeout(15000);
    await page.getByRole('button', { name: /^Settings\b/ }).click();
    await page.getByTestId('change-config-directory').waitFor();
    assert.equal(await page.getByTestId('initial-setup-dialog').count(), 0);
    await application.evaluate(({ app, dialog }, target) => {
        // The test owns the subsequent launch, while the real graceful shutdown still runs.
        app.relaunch = () => {};
        dialog.showOpenDialog = async () => ({
            canceled: false,
            filePaths: [target],
        });
    }, target);
    await page.getByTestId('change-config-directory').click();
    await page
        .getByRole('button', { name: 'Copy and Restart', exact: true })
        .waitFor();
    await capture(page, 'settings-change-directory');
    await page
        .getByRole('button', { name: 'Copy and Restart', exact: true })
        .click();
    console.log('[CHECK] Waiting for graceful configuration restart');
    await new Promise((resolve, reject) => {
        if (application.process().exitCode !== null) return resolve();
        const timeout = setTimeout(
            () => reject(new Error('Configuration restart did not exit')),
            15000,
        );
        application.process().once('exit', () => {
            clearTimeout(timeout);
            resolve();
        });
    });
    application = await launch();
    application.process().stderr?.on('data', (chunk) => {
        const match = String(chunk).match(
            /Configuration directory migration failed: ([A-Z_]+)/,
        );
        if (match) console.error(`[FAIL] Configuration migration: ${match[1]}`);
    });
    page = await application.firstWindow();
    page.setDefaultTimeout(15000);
    await page.getByRole('button', { name: /^Settings\b/ }).waitFor();
    assert.equal(
        await application.evaluate(({ app }) => app.getPath('userData')),
        target,
    );
    const restored = await page.evaluate(() =>
        window.electronAPI.settings.getSettings(),
    );
    assert.equal(restored.dataPath, source);
    assert.equal(restored.initialSetupCompleted, true);
    assert.equal(restored.requireHealthCheckOnLaunch, true);
    assert.ok(
        (await page.evaluate(() =>
            window.electronAPI.automation.getToken(),
        )) === originalToken,
        'The isolated access token must remain decryptable after migration',
    );
    assert.ok(
        (
            await page.evaluate(() =>
                window.electronAPI.chromeEnvironments.getAll(),
            )
        ).some((item) => item.name === 'Directory migration fixture'),
    );
    await fs.access(path.join(source, 'app-settings.json'));
    await fs.access(path.join(target, 'app-settings.json'));
    console.log(
        '[PASS] Configuration folder UI, graceful restart, original data retention, and encrypted token recovery',
    );
} finally {
    await closeApplication();
    clearTimeout(deadline);
    await fs.rm(fixture, { recursive: true, force: true });
}
