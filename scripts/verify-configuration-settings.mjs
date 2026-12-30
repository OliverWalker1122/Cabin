import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { _electron as electron } from 'playwright-core';

const project = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
);
const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'cabin-settings-'));
const source = path.join(fixture, 'Original Config');
const firstRunTarget = path.join(fixture, 'FirstRun CabinData');
const pointOnlyTarget = path.join(fixture, 'PointOnly CabinData');
const migratedTarget = path.join(fixture, 'Migrated CabinData');
await fs.mkdir(firstRunTarget);
await fs.mkdir(pointOnlyTarget);
await fs.mkdir(migratedTarget);
const childEnv = {
    ...process.env,
    SKIP_DOTENV: 'true',
    DOTENV_CONFIG_PATH: '/dev/null',
    NODE_ENV: 'production',
};
delete childEnv.ELECTRON_RUN_AS_NODE;
delete childEnv.MULTICHROME_USER_DATA;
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
async function waitForGracefulExit(appInstance) {
    await new Promise((resolve, reject) => {
        if (appInstance.process().exitCode !== null) return resolve();
        const timeout = setTimeout(
            () => reject(new Error('Storage directory restart did not exit')),
            15000,
        );
        appInstance.process().once('exit', () => {
            clearTimeout(timeout);
            resolve();
        });
    });
}
const deadline = setTimeout(() => {
    console.error('[FAIL] Settings verification timed out');
    void closeApplication().finally(() => process.exit(1));
}, 120000);
try {
    // 1. First-run onboarding: pick unified data folder BEFORE installing components
    application = await launch();
    let page = await application.firstWindow();
    page.setDefaultTimeout(15000);
    await page.getByTestId('initial-setup-dialog').waitFor();
    await page.getByTestId('initial-setup-data-path').waitFor();
    await capture(page, 'settings-first-run');
    const originalSettings = await page.evaluate(() =>
        window.electronAPI.settings.getSettings(),
    );
    assert.equal(originalSettings.requireHealthCheckOnLaunch, true);
    assert.equal(originalSettings.initialSetupCompleted, false);

    await application.evaluate(({ app, dialog }, target) => {
        app.relaunch = () => {};
        dialog.showOpenDialog = async () => ({
            canceled: false,
            filePaths: [target],
        });
    }, firstRunTarget);
    await page.getByTestId('initial-setup-change-dir').click();
    await page.getByTestId('initial-setup-confirm-dir').waitFor();
    await page.getByTestId('initial-setup-confirm-dir').click();
    await waitForGracefulExit(application);

    // Reopen after first-run directory switch: onboarding must remain open on the chosen folder
    application = await launch();
    page = await application.firstWindow();
    page.setDefaultTimeout(15000);
    await page.getByTestId('initial-setup-dialog').waitFor();
    assert.equal(
        await application.evaluate(({ app }) => app.getPath('userData')),
        firstRunTarget,
    );
    const switchedFirstRunSettings = await page.evaluate(() =>
        window.electronAPI.settings.getSettings(),
    );
    assert.equal(switchedFirstRunSettings.dataPath, firstRunTarget);
    assert.equal(switchedFirstRunSettings.initialSetupCompleted, false);
    assert.equal(switchedFirstRunSettings.requireHealthCheckOnLaunch, true);
    console.log(
        '[PASS] First-run unified data directory selection persists across restart before component install',
    );

    // 2. First-run component installation with failure retry & completion persistence
    const status = await page.evaluate(() =>
        window.electronAPI.kernels.getStatus(),
    );
    assert.equal(status.kernelsDir, path.join(firstRunTarget, 'kernels'));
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

    // 3. Create profile + seed synthetic kernels inside firstRunTarget, then migrate all data to migratedTarget
    // A generated token belongs only to this disposable fixture and is never printed.
    const originalToken = await page.evaluate(() =>
        window.electronAPI.automation.getToken(),
    );
    assert.ok(originalToken);
    const passphrase = randomUUID();
    const vaulted = await page.evaluate(async (password) => {
        const api = window.electronAPI.vault;
        const status = await api.status();
        if (!status.ok) return status.code;
        if (status.data.state !== 'empty') return 'unexpected_initial_state';
        if (!(await api.create(password)).ok) return 'create_failed';
        const saved = await api.save({
            kind: 'identity',
            title: 'Migration fixture',
            fields: { fullName: 'Synthetic User' },
        });
        await api.lock();
        return saved.ok ? 'created' : 'save_failed';
    }, passphrase);
    assert.ok(
        vaulted === 'created' ||
            (process.platform === 'linux' && vaulted === 'keychain_unavailable'),
    );
    const createdEnv = await page.evaluate(() =>
        window.electronAPI.chromeEnvironments.create(
            'Directory migration fixture',
            'Fixture',
            '',
            { browserEngine: 'system-chrome' },
        ),
    );
    assert.ok(
        createdEnv.dataDir.startsWith(path.join(firstRunTarget, 'environments')),
    );
    await fs.writeFile(
        path.join(createdEnv.dataDir, 'synthetic-marker.txt'),
        'profile-payload',
    );
    const syntheticFpExe = path.join(
        firstRunTarget,
        'kernels',
        'fingerprint-chromium-142.0.0.1',
        process.platform === 'win32' ? 'chrome.exe' : 'chrome',
    );
    const syntheticSbExe = path.join(
        firstRunTarget,
        'kernels',
        'sing-box',
        'sing-box-1.14.4',
        process.platform === 'win32' ? 'sing-box.exe' : 'sing-box',
    );
    await fs.mkdir(path.dirname(syntheticFpExe), { recursive: true });
    await fs.mkdir(path.dirname(syntheticSbExe), { recursive: true });
    await fs.writeFile(syntheticFpExe, 'synthetic-fp-binary');
    await fs.writeFile(syntheticSbExe, 'synthetic-sb-binary');
    await fs.writeFile(
        path.join(firstRunTarget, 'kernels', 'manifest.json'),
        JSON.stringify({
            activeKernelId: 'fixture-fp',
            kernels: [
                {
                    id: 'fixture-fp',
                    kind: 'fingerprint-chromium',
                    name: 'Fixture FP',
                    version: '142.0.0.1',
                    installDir: path.dirname(syntheticFpExe),
                    executablePath: syntheticFpExe,
                    source: 'github-release',
                },
            ],
            activeSingboxId: 'fixture-sb',
            singboxKernels: [
                {
                    id: 'fixture-sb',
                    kind: 'sing-box',
                    name: 'Fixture SB',
                    version: '1.14.4',
                    installDir: path.dirname(syntheticSbExe),
                    executablePath: syntheticSbExe,
                    source: 'github-release',
                },
            ],
        }),
    );

    await application.close();
    console.log(
        '[CHECK] Reopening completed fixture to test point-only switch (default), existing-folder switch, and optional copy migration',
    );
    application = await launch();
    page = await application.firstWindow();
    page.setDefaultTimeout(15000);
    await page.getByRole('button', { name: /^Settings\b/ }).click();
    await page.getByTestId('change-config-directory').waitFor();
    assert.equal(await page.getByTestId('initial-setup-dialog').count(), 0);
    assert.equal(
        await page.getByTestId('storage-data-directory').inputValue(),
        firstRunTarget,
    );

    // 3a. Default choice: point to empty folder WITHOUT copying existing profiles or kernels
    await application.evaluate(({ app, dialog }, target) => {
        // The test owns the subsequent launch, while the real graceful shutdown still runs.
        app.relaunch = () => {};
        dialog.showOpenDialog = async () => ({
            canceled: false,
            filePaths: [target],
        });
    }, pointOnlyTarget);
    await page.getByTestId('change-config-directory').click();
    await page
        .getByRole('button', { name: 'Switch and Restart', exact: true })
        .waitFor();
    await capture(page, 'settings-change-directory');
    await page
        .getByRole('button', { name: 'Switch and Restart', exact: true })
        .click();
    await waitForGracefulExit(application);

    application = await launch();
    page = await application.firstWindow();
    page.setDefaultTimeout(15000);
    await page.getByRole('button', { name: /^Settings\b/ }).waitFor();
    assert.equal(
        await application.evaluate(({ app }) => app.getPath('userData')),
        pointOnlyTarget,
    );
    assert.equal(
        await page.evaluate(() =>
            window.electronAPI.settings.getSettings().then((s) => s.dataPath),
        ),
        pointOnlyTarget,
    );
    assert.equal(
        (
            await page.evaluate(() =>
                window.electronAPI.chromeEnvironments.getAll(),
            )
        ).length,
        0,
        'Point-only switch must not copy existing profiles',
    );
    assert.equal(
        (await page.evaluate(() => window.electronAPI.kernels.getStatus()))
            .installedKernels.length,
        0,
        'Point-only switch must not copy existing kernels',
    );
    console.log(
        '[PASS] Default point-only directory change switches pointer without copying existing data',
    );

    // 3b. Switch directly back to existing firstRunTarget without overwriting files
    await page.getByRole('button', { name: /^Settings\b/ }).click();
    await page.getByTestId('change-config-directory').waitFor();
    await application.evaluate(({ app, dialog }, target) => {
        app.relaunch = () => {};
        dialog.showOpenDialog = async () => ({
            canceled: false,
            filePaths: [target],
        });
    }, firstRunTarget);
    await page.getByTestId('change-config-directory').click();
    await page
        .getByRole('button', { name: 'Switch and Restart', exact: true })
        .waitFor();
    await page
        .getByRole('button', { name: 'Switch and Restart', exact: true })
        .click();
    await waitForGracefulExit(application);

    application = await launch();
    page = await application.firstWindow();
    page.setDefaultTimeout(15000);
    await page.getByRole('button', { name: /^Settings\b/ }).waitFor();
    assert.equal(
        await application.evaluate(({ app }) => app.getPath('userData')),
        firstRunTarget,
    );
    assert.ok(
        (
            await page.evaluate(() =>
                window.electronAPI.chromeEnvironments.getAll(),
            )
        ).some((item) => item.name === 'Directory migration fixture'),
    );
    console.log(
        '[PASS] Direct switch to an existing Cabin data folder preserves existing files without overwriting',
    );

    // 4. Optional copy migration: explicitly choose "Copy current data to this folder and switch"
    await page.getByRole('button', { name: /^Settings\b/ }).click();
    await page.getByTestId('change-config-directory').waitFor();
    await application.evaluate(({ app, dialog }, target) => {
        app.relaunch = () => {};
        dialog.showOpenDialog = async () => ({
            canceled: false,
            filePaths: [target],
        });
    }, migratedTarget);
    await page.getByTestId('change-config-directory').click();
    await page.getByTestId('storage-mode-copy').click();
    await page
        .getByRole('button', { name: 'Copy and Restart', exact: true })
        .waitFor();
    await page
        .getByRole('button', { name: 'Copy and Restart', exact: true })
        .click();
    console.log('[CHECK] Waiting for graceful copy migration restart');
    await waitForGracefulExit(application);

    application = await launch();
    application.process().stderr?.on('data', (chunk) => {
        const match = String(chunk).match(
            /Configuration directory migration failed: ([A-Za-z0-9_-]+)/,
        );
        if (match) console.error(`[FAIL] Configuration migration: ${match[1]}`);
    });
    page = await application.firstWindow();
    page.setDefaultTimeout(15000);
    await page.getByRole('button', { name: /^Settings\b/ }).waitFor();
    assert.equal(
        await application.evaluate(({ app }) => app.getPath('userData')),
        migratedTarget,
    );
    const restored = await page.evaluate(() =>
        window.electronAPI.settings.getSettings(),
    );
    assert.equal(restored.dataPath, migratedTarget);
    assert.equal(restored.initialSetupCompleted, true);
    assert.equal(restored.requireHealthCheckOnLaunch, true);
    assert.ok(
        (await page.evaluate(() =>
            window.electronAPI.automation.getToken(),
        )) === originalToken,
        'The isolated access token must remain decryptable after migration',
    );
    if (vaulted === 'created') {
        assert.ok(
            await page.evaluate(async (password) => {
                const api = window.electronAPI.vault;
                const status = await api.status();
                if (!status.ok || status.data.state !== 'locked') return false;
                const opened = await api.unlock(password);
                await api.lock();
                return (
                    opened.ok &&
                    opened.data.items.length === 1 &&
                    opened.data.items[0].title === 'Migration fixture'
                );
            }, passphrase),
            'The vault must be locked and decryptable after directory migration',
        );
        console.log('[PASS] Local vault survived restart and unified data directory migration');
    }
    const migratedEnvs = await page.evaluate(() =>
        window.electronAPI.chromeEnvironments.getAll(),
    );
    const migratedProfile = migratedEnvs.find(
        (item) => item.name === 'Directory migration fixture',
    );
    assert.ok(migratedProfile);
    assert.ok(
        migratedProfile.dataDir.startsWith(
            path.join(migratedTarget, 'environments'),
        ),
        `Profile dataDir must relocate into migrated target, got ${migratedProfile.dataDir}`,
    );
    assert.equal(
        await fs.readFile(
            path.join(migratedProfile.dataDir, 'synthetic-marker.txt'),
            'utf8',
        ),
        'profile-payload',
    );
    const migratedKernels = await page.evaluate(() =>
        window.electronAPI.kernels.getStatus(),
    );
    assert.equal(migratedKernels.activeKernelId, 'fixture-fp');
    assert.equal(migratedKernels.activeSingboxId, 'fixture-sb');
    assert.ok(
        migratedKernels.installedKernels[0].executablePath.startsWith(
            path.join(migratedTarget, 'kernels'),
        ),
    );
    assert.ok(
        migratedKernels.installedSingbox[0].executablePath.startsWith(
            path.join(migratedTarget, 'kernels'),
        ),
    );
    // Original folder remains intact as backup
    await fs.access(path.join(firstRunTarget, 'app-settings.json'));
    await fs.access(path.join(migratedTarget, 'app-settings.json'));
    console.log(
        '[PASS] Optional copy migration relocates profiles, kernels, settings, and encrypted token while preserving backup',
    );
} finally {
    await closeApplication();
    clearTimeout(deadline);
    await fs.rm(fixture, { recursive: true, force: true });
}
