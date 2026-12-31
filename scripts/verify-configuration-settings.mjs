import assert from 'node:assert/strict';
import './require-browser-supervisor.cjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import testStorage from './browser-test-storage.cjs';
import { createDesktopFixture } from './desktop-test-fixture.mjs';

const project = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
);
const { fixture, launch, close, dispose } = await createDesktopFixture(project);
const firstRunTarget = path.join(fixture, 'FirstRun CabinData');
const pointOnlyTarget = path.join(fixture, 'PointOnly CabinData');
const migratedTarget = path.join(fixture, 'Migrated CabinData');
await fs.mkdir(firstRunTarget);
await fs.mkdir(pointOnlyTarget);
await fs.mkdir(migratedTarget);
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
const closeApplication = () => close(application);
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
}, process.argv.some(value => value.startsWith('--browser-archive=')) ? 300000 : 120000);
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
    assert.equal(originalSettings.showAiCursor, true);
    if (process.platform === 'win32' && process.argv.includes('--cursor')) {
        const { verifyCursorOverlay } = await import('./verify-cursor-overlay.mjs');
        await verifyCursorOverlay(application, project);
        const changed = await page.evaluate(async () => {
            const api = window.electronAPI.settings;
            const { dataPath } = await api.getSettings();
            const values = [];
            for (const showAiCursor of [false, true]) {
                await api.saveSettings({ dataPath, showAiCursor });
                values.push((await api.getSettings()).showAiCursor);
            }
            return values;
        });
        assert.deepEqual(changed, [false, true]);
    }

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
        let failProxyOnce = true;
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
                if (kind === 'sing-box' && failProxyOnce) {
                    failProxyOnce = false;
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
                    installed.selectable = true;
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
    assert.deepEqual(downloads, ['sing-box', 'sing-box']);
    assert.equal(
        (await page.evaluate(() => window.electronAPI.kernels.getStatus())).activeKernelId,
        null,
        'Setup must not promote a non-recommended browser',
    );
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
    // Setup may offer the first profile. Close the unsaved draft and reuse
    // the single synthetic directory-migration record below.
    const firstDraft = page.getByRole('dialog');
    if (await firstDraft.isVisible()) {
        await firstDraft.getByRole('button', { name: 'Cancel', exact: true }).click();
        await firstDraft.waitFor({ state: 'hidden' });
    }
    await page.getByRole('button', { name: /^Settings\b/ }).click();
    await page.getByTestId('settings-tab-components').click();
    await page.getByTestId('browser-catalog-status').filter({ hasText: /included with Cabin/ }).waitFor();
    const autoCatalog = page.getByRole('switch', { name: /Check the catalog online/ });
    assert.equal(await autoCatalog.isChecked(), false);
    assert.equal((await page.evaluate(() => window.electronAPI.settings.getSettings())).autoCheckKernelCatalog, false);
    await autoCatalog.click();
    await page.getByText(/Each profile controls upgrades/).waitFor();
    await autoCatalog.click();
    assert.equal(await autoCatalog.isChecked(), false);
    console.log('[PASS] Built-in catalog, optional online checks and separate profile policy');
    const defaults = page.getByTestId('default-kernel-policy');
    assert.equal(await defaults.inputValue(), 'notify');
    const changePolicy = async policy => {
        await defaults.selectOption(policy);
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        await page.waitForFunction(async wanted =>
            (await window.electronAPI.settings.getSettings()).defaultKernelUpdatePolicy === wanted, policy);
    };
    await changePolicy('auto');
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
    assert.equal(createdEnv.kernelUpdatePolicy, 'auto');
    await changePolicy('notify');
    const existingPolicy = () => page.evaluate(async id =>
        (await window.electronAPI.chromeEnvironments.getAll()).find(item => item.id === id)?.kernelUpdatePolicy,
    createdEnv.id);
    assert.equal(await existingPolicy(), 'auto');
    const changed = await page.evaluate(id => window.electronAPI.chromeEnvironments.update(id, {
        kernelUpdatePolicy: 'pinned', pendingKernelId: 'forged', kernelState: '{"pending":"forged"}',
    }), createdEnv.id);
    assert.equal(changed.kernelUpdatePolicy, 'pinned');
    assert.equal(changed.pendingKernelId, undefined);
    assert.equal('kernelState' in changed, false);
    await assert.rejects(page.evaluate(id => window.electronAPI.kernels.manageProfiles({
        ids: [id], action: 'policy', policy: 'unknown',
    }), createdEnv.id), /无效/);
    await assert.rejects(page.evaluate(id => window.electronAPI.kernels.manageProfiles({
        ids: [id], action: 'rollback',
    }), createdEnv.id), /确认/);
    assert.equal(await existingPolicy(), 'pinned');
    console.log('[PASS] Update policy UI, unchanged existing policy, private journal and IPC validation');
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
    assert.equal(migratedProfile.kernelUpdatePolicy, 'pinned');
    assert.equal((await page.evaluate(() => window.electronAPI.settings.getSettings())).defaultKernelUpdatePolicy, 'notify');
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
    assert.equal(migratedKernels.installedKernels[0].selectable, false);
    assert.equal(migratedKernels.installedKernels[0].sourceAuditable, false);
    await assert.rejects(page.evaluate(() => window.electronAPI.kernels.setActive('fixture-fp')));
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
    // Read the already-verified test installation in place. Reuse the one
    // migration profile. No archive extraction and no browser process.
    const reuse = process.argv.find(arg => arg.startsWith('--reuse-preview='))?.split('=')[1];
    if (reuse) {
        const { getAllowedFingerprintReleases } = await import('../electron/domain/kernelPolicy.js');
        const build = getAllowedFingerprintReleases().find(item => item.provider === reuse && item.review === 'preview');
        assert.ok(build, 'Unknown preview provider');
        const base = testStorage.checkedDir(path.join(testStorage.previewRoot(), 'data', 'kernels'));
        const folders = (await fs.readdir(base)).filter(name => name.startsWith(build.id + '-'));
        assert.equal(folders.length, 1, 'Expected one pre-existing verified preview');
        const directory = testStorage.checkedDir(path.join(base, folders[0]));
        await application.evaluate(({ dialog }, folder) => {
            dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
        }, directory);
        const imported = await page.evaluate(() => window.electronAPI.kernels.importLocal('folder'));
        assert.equal(imported.installed.treeSha256, build.treeSha256);
        assert.equal(imported.installed.id, 'local-' + build.id);
        const selected = await page.evaluate(({ id, kernelId }) =>
            window.electronAPI.chromeEnvironments.update(id, { browserEngine: 'fingerprint-chromium', kernelId }),
        { id: migratedProfile.id, kernelId: imported.installed.id });
        assert.equal(selected.kernelId, imported.installed.id);
        await page.reload();
        await page.getByRole('button', { name: 'New Profile', exact: true }).first().click();
        const draft = page.getByRole('dialog');
        await draft.locator('select:has(option[value="fingerprint-chromium"])').selectOption('fingerprint-chromium');
        assert.equal(await draft.getByTestId('profile-kernel-policy').inputValue(), 'notify');
        await draft.getByRole('button', { name: 'Cancel', exact: true }).click();
        const row = page.locator('tr[data-virtual-id]').filter({ hasText: migratedProfile.name }).first();
        await row.getByText(migratedProfile.name, { exact: true }).first().dblclick();
        const details = page.locator('[data-details-panel]');
        const policy = details.getByTestId('profile-kernel-policy');
        assert.equal(await policy.inputValue(), 'pinned');
        assert.equal(await details.getByRole('combobox', { name: 'Browser build' }).inputValue(), selected.kernelId);
        await policy.selectOption('auto');
        await details.getByRole('button', { name: 'Save', exact: true }).click();
        const checkPolicy = async expected => page.waitForFunction(async ({ id, expected, kernelId }) => {
            const rows = await window.electronAPI.chromeEnvironments.getAll();
            return rows.length === 1 && rows[0].id === id && rows[0].kernelId === kernelId &&
                rows[0].kernelUpdatePolicy === expected && !rows[0].pendingKernelId;
        }, { id: migratedProfile.id, expected, kernelId: selected.kernelId });
        await checkPolicy('auto');
        await details.getByRole('button', { name: 'Close details panel' }).click();
        await row.getByRole('checkbox', { name: 'Select ' + migratedProfile.name }).check();
        await page.getByTestId('batch-kernel-updates').click();
        await page.getByRole('menuitem', { name: 'Pin current builds' }).click();
        await checkPolicy('pinned');
        await assert.rejects(page.evaluate(id => window.electronAPI.kernels.remove(id), selected.kernelId), /引用/);
        console.log('[PASS] Shared preview installation, new draft, individual and selected-profile update controls');
    }
    // Optional real package check. Mock only the OS file picker. Verify and
    // install through normal IPC in the disposable data directory. Never launch.
    const archive = process.argv.find(value => value.startsWith('--browser-archive='))?.split('=').slice(1).join('=');
    if (archive) {
        const { getAllowedFingerprintReleases } = await import('../electron/domain/kernelPolicy.js');
        const release = getAllowedFingerprintReleases().find(item => item.assetName === path.basename(archive));
        assert.ok(release && path.isAbsolute(archive), 'Use a catalog archive with its original file name');
        await application.evaluate(({ dialog }, file) => {
            dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
        }, archive);
        const result = await page.evaluate(() => window.electronAPI.kernels.importLocal('file'));
        assert.equal(result.installed.id, release.id);
        assert.equal(result.installed.treeSha256, release.treeSha256);
        assert.equal(result.status.activeKernelId, 'fixture-fp');
        assert.ok(result.installed.executablePath.startsWith(path.join(migratedTarget, 'kernels') + path.sep));
        const dialog = page.getByRole('dialog');
        const chooseImported = async () => {
            await page.reload();
            await page.getByRole('button', { name: 'New Profile', exact: true }).first().click();
            await dialog.getByPlaceholder(/US Account 01/).fill('Pinned browser fixture');
            await dialog.locator('select:has(option[value="fingerprint-chromium"])').selectOption('fingerprint-chromium');
            await dialog.getByRole('combobox', { name: 'Browser build' }).selectOption(release.id);
        };
        if (!release.supportsProxy) {
            const setFallback = enabled => page.evaluate(async enabled => {
                const api = window.electronAPI.settings;
                const { dataPath } = await api.getSettings();
                await api.saveSettings({ dataPath, globalProxy: { enabled, address: enabled ? 'http://127.0.0.1:1' : '' } });
            }, enabled);
            await setFallback(true);
            await chooseImported();
            await dialog.getByText(/Keep the proxy and select another browser/).waitFor({ timeout: 10000 });
            assert.equal(await dialog.getByRole('button', { name: 'Create', exact: true }).isDisabled(), true);
            assert.equal(await page.evaluate(async () => (await window.electronAPI.settings.getSettings()).globalProxy.enabled), true);
            await setFallback(false);
            console.log('[PASS] Desktop-only build blocks incompatible creation without discarding the global proxy');
        }
        await chooseImported();
        if (release.separateProfile) await dialog.getByText(/Sign-ins and data are separate/).waitFor();
        await dialog.getByRole('button', { name: 'Create', exact: true }).click();
        await dialog.waitFor({ state: 'hidden' });
        const row = page.locator('tr[data-virtual-id]').filter({ hasText: 'Pinned browser fixture' }).first();
        await row.getByText('Pinned browser fixture', { exact: true }).first().dblclick();
        const pinned = page.locator('[data-details-panel]').getByRole('combobox', { name: 'Browser build' });
        assert.equal(await pinned.inputValue(), release.id);
        const status = await page.evaluate(() => window.electronAPI.kernels.getStatus());
        assert.equal(status.activeKernelId, 'fixture-fp');
        assert.equal(status.installedKernels.find(item => item.id === release.id).references, 1);
        await assert.rejects(page.evaluate(id => window.electronAPI.kernels.remove(id), release.id), /引用/);
        const verify = () => page.evaluate(id => window.electronAPI.kernels.verify(id), release.id);
        const proof = await verify();
        assert.equal(proof.treeSha256, release.treeSha256);
        assert.ok(proof.files > 1);
        await page.reload();
        await page.getByRole('button', { name: /^Settings\b/ }).click();
        await page.getByTestId('settings-tab-components').click();
        const browserPicker = page.getByRole('combobox', { name: 'Select browser build' });
        for (const other of proof.status.availableReleases.filter(item => item.review === 'preview' && item.id !== release.id)) {
            await browserPicker.selectOption(other.id);
            await page.getByTestId('selected-build-capabilities')
                .filter({ hasText: other.supportsCdp ? /Guarded CDP/ : /without a proxy or CDP/ }).waitFor();
            assert.equal(await page.getByTestId('component-source-fingerprint').getAttribute('href'),
                'https://github.com/' + other.repository + '/releases/tag/' + encodeURIComponent(other.tag));
        }
        await page.getByTestId('component-toggle-fingerprint').click();
        for (const item of [...proof.status.availableReleases, ...proof.status.candidates]) {
            const evidence = page.getByTestId('kernel-evidence-' + item.id);
            const patches = evidence.getByRole('link', { name: 'Source patches' });
            assert.equal(await patches.getAttribute('href'), item.patchesUrl);
            const certificate = evidence.getByRole('link', { name: 'Attestation' });
            if (item.provenanceVerified) assert.equal(await certificate.getAttribute('href'), item.attestationUrl);
            else assert.equal(await certificate.count(), 0);
            assert.equal(await evidence.getByRole('button', { name: /Copy archive SHA-256/ }).count(), 1);
        }
        await page.getByTestId('component-toggle-fingerprint').click();
        const marker = path.join(path.dirname(result.installed.executablePath), 'cabin-synthetic-foreign-file.txt');
        await fs.writeFile(marker, 'unexpected fixture', { flag: 'wx' });
        await page.getByRole('button', { name: 'Verify files', exact: true }).click();
        await page.getByText(/Verification failed\. Restore this version to launch/).waitFor();
        await page.getByText('Browser file verification failed. Restore the original build.').waitFor();
        const failed = await page.evaluate(() => window.electronAPI.kernels.getStatus());
        const damaged = failed.installedKernels.find(item => item.id === release.id);
        assert.equal(damaged.integrityFailed, true);
        assert.equal(damaged.selectable, false);
        await assert.rejects(verify(), /文件清单/);
        const repaired = await page.evaluate(() => window.electronAPI.kernels.importLocal('file'));
        assert.equal(repaired.installed.id, release.id);
        assert.notEqual(repaired.installed.executablePath, result.installed.executablePath);
        await fs.access(marker);
        assert.equal(repaired.status.activeKernelId, 'fixture-fp');
        const replacement = repaired.status.installedKernels.find(item => item.id === release.id);
        assert.equal(replacement.references, 1);
        assert.equal(replacement.selectable, true);
        assert.equal(replacement.integrityFailed, false);
        assert.equal((await verify()).treeSha256, proof.treeSha256);
        console.log('[PASS] Real archive, unchanged default, profile pin, deletion protection, tamper detection and same-version repair');
    }
} finally {
    await closeApplication();
    clearTimeout(deadline);
    await dispose();
}
