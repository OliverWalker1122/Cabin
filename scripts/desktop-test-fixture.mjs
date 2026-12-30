import './require-browser-supervisor.cjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { _electron as electron } from 'playwright-core';

// Shared isolated Cabin desktop. Browser windows are opened exclusively
// through the supervised browser probe, never through this fixture.
export async function createDesktopFixture(project) {
    const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'cabin-settings-'));
    const source = path.join(fixture, 'Original Config');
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

    async function close(current) {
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
                await promisify(execFile)('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
                    windowsHide: true,
                });
            } else {
                child.kill('SIGKILL');
            }
        }
    }

    return {
        fixture,
        launch,
        close,
        dispose: () => fs.rm(fixture, { recursive: true, force: true }),
    };
}
