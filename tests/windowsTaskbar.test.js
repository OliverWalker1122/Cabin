import test from 'node:test';
import assert from 'node:assert/strict';
import { configureDevelopmentTaskbar } from '../electron/app/windowsTaskbar.js';

test('Windows source launches and recreated windows use the Cabin icon and project', () => {
    const root = 'D:\\Example Projects\\Cabin';
    const icon = root + '\\assets\\icon.ico';
    const app = { isPackaged: false, getAppPath: () => root };
    const runtime = {
        platform: 'win32',
        execPath: root + '\\node_modules\\electron\\dist\\electron.exe',
        argv: ['ignored', '--cabin-profile=not-for-relaunch'],
    };
    for (const stage of ['startup', 'restored from tray']) {
        const calls = [];
        configureDevelopmentTaskbar(
            { setAppDetails: (info) => calls.push(info) },
            app,
            icon,
            runtime,
        );
        assert.deepEqual(
            calls,
            [
                {
                    appId: 'com.multichrome.app.dev',
                    appIconPath: icon,
                    appIconIndex: 0,
                    relaunchCommand: `"${runtime.execPath}" "${root}"`,
                    relaunchDisplayName: 'Cabin',
                },
            ],
            stage,
        );
    }
});

test('installed Windows builds and other platforms keep their native taskbar metadata', () => {
    for (const platform of ['win32', 'darwin', 'linux']) {
        for (const isPackaged of [true, false]) {
            if (platform === 'win32' && !isPackaged) continue;
            configureDevelopmentTaskbar({}, { isPackaged }, 'unused', { platform });
        }
    }
});
