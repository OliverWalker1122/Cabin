import fs from 'node:fs/promises';
import path from 'node:path';
import { constants } from 'node:fs';
import { parseArgs } from 'node:util';
import { StandaloneProfiles } from '../electron/services/standaloneProfiles.js';
import { createAutomationBackend } from '../electron/services/automationService.js';
import { AutomationServer } from '../electron/transport/automationServer.js';
import {
    DEFAULT_AUTOMATION_PORT,
    createValidationError,
    isValidAutomationTokenFormat,
} from '../electron/domain/automationPolicy.js';

function failure(code) {
    throw Object.assign(new Error(code), { code });
}

export async function startDaemon({
    directory,
    browser,
    port = DEFAULT_AUTOMATION_PORT,
    token,
    launch,
    maxRunning = 8,
}) {
    if (!isValidAutomationTokenFormat(token) || token !== token.trim()) failure('NO_TOKEN');
    if (
        !path.isAbsolute(directory) ||
        !path.isAbsolute(browser) ||
        !Number.isInteger(maxRunning) ||
        maxRunning < 1 ||
        maxRunning > 32
    )
        failure('INVALID_INPUT');
    if (!launch) {
        if (process.platform !== 'linux' || process.getuid() === 0) failure('LINUX_USER');
        await fs.access(browser, constants.X_OK).catch(() => failure('BROWSER_MISSING'));
    }
    const profiles = await new StandaloneProfiles({
        directory,
        browser,
        launch,
        maxRunning,
    }).open();
    try {
        const backend = createAutomationBackend({
            chromeManager: profiles,
            runtimeInfo: () => ({
                mode: 'standalone',
                mainRssBytes: process.memoryUsage.rss(),
                windows: 0,
                renderers: 0,
            }),
        });
        const manage = backend.manageProfile;
        backend.manageProfile = async (args) => {
            // Reject unsupported options before creating any persistent state.
            if (
                args.action !== 'create' ||
                args.proxyId ||
                args.startupUrl ||
                (args.browserEngine && args.browserEngine !== 'system-chrome')
            ) {
                throw createValidationError(
                    'Standalone supports creating unbound system Chrome profiles only.',
                    'UNSUPPORTED_OPERATION',
                    501,
                );
            }
            return manage(args);
        };
        const server = new AutomationServer({
            backend,
            getRequiredToken: () => token,
            cdpGuardOptions: { humanizeInput: false },
            logger: { info() {}, warn() {}, error() {}, debug() {} },
        });
        profiles.onExit = (id) => server.cdpGuard.disconnectProfileSessions(id, 'Browser exited');
        const { port: boundPort } = await server.start({ port });
        let stopping;
        const shutdown = async () => {
            try {
                await server.stop();
            } finally {
                await profiles.shutdown();
            }
        };
        return { port: boundPort, stop: () => (stopping ??= shutdown()) };
    } catch (error) {
        await profiles.shutdown();
        throw error;
    }
}

export async function runDaemon(args) {
    let flags;
    try {
        flags = parseArgs({
            args,
            strict: true,
            options: {
                directory: { type: 'string' },
                browser: { type: 'string' },
                port: { type: 'string' },
                'max-running': { type: 'string' },
            },
        }).values;
    } catch {
        failure('INVALID_INPUT');
    }
    if (!flags.directory || !flags.browser) failure('INVALID_INPUT');
    const service = await startDaemon({
        directory: path.resolve(flags.directory),
        browser: path.resolve(flags.browser),
        port: Number(flags.port ?? DEFAULT_AUTOMATION_PORT),
        maxRunning: Number(flags['max-running'] ?? 8),
        token: process.env.MULTICHROME_API_TOKEN,
    });
    const signal = new Promise((resolve) => {
        process.once('SIGTERM', resolve);
        process.once('SIGINT', resolve);
    });
    console.log('Cabin service ready on 127.0.0.1:' + service.port);
    await signal;
    await service.stop();
    return 0;
}
