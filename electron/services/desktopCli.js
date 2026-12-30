import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CliAccess } from './cliAccess.js';
import { connectGuardedBrowser } from '../drivers/browserAdapter.js';
import { createDeviceKeyStore } from '../repositories/vaultRepository.js';

function display(text) {
    return String(text).replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ');
}

export function installCommand(root, platform = process.platform) {
    const source = path.join(root, 'skills', 'cabin');
    if (/[\p{Cc}]/u.test(source) || (platform === 'win32' && /[‘’‚‛]/u.test(source))) return null;
    // Quote for PowerShell on Windows and POSIX shells elsewhere.
    const quoted = "'" + source.replaceAll("'", platform === 'win32' ? "''" : "'\\''") + "'";
    return 'npx skills add ' + quoted + ' --skill cabin -g --copy';
}

// Keep decisions in the main process. Only the original desktop window can
// answer the current request, including when the tray has to recreate it.
function createApproval(windows) {
    let current;
    function pending() {
        if (!current || current.win !== windows.getWindow() || current.win.isDestroyed())
            return null;
        return current.prompt;
    }
    function decide(id, scope, remember) {
        const prompt = pending();
        if (
            !prompt ||
            prompt.id !== id ||
            !['deny', 'scope', 'all'].includes(scope) ||
            typeof remember !== 'boolean'
        )
            return false;
        if (!current.valid() || Date.now() >= prompt.expiresAt) {
            current.cancel();
            return false;
        }
        current.finish({
            allow: scope !== 'deny',
            all: scope === 'all',
            remember: prompt.canRemember && remember,
        });
        return true;
    }
    function request({ client, project, target, canRemember }, valid = () => true) {
        if (current || !valid()) return null;
        windows.showOrRestore();
        const win = windows.getWindow();
        if (!win || win.isDestroyed()) return null;
        const contents = win.webContents;
        const prompt = {
            id: randomUUID(),
            client,
            project: display(project),
            target: target ? { name: display(target.name), id: target.id } : null,
            canRemember,
            expiresAt: Date.now() + 120000,
        };
        return new Promise((resolve) => {
            const notify = () => windows.send('cli-approval-changed');
            const cancel = () => finish(null);
            // The initial load on a cold start is expected. Cancel on a later
            // document change once the trusted frame has read this request.
            function navigation(_event, _url, inPlace, mainFrame) {
                if (mainFrame && !inPlace && current?.delivered) cancel();
            }
            function finish(answer) {
                if (current?.prompt !== prompt) return;
                current = null;
                clearInterval(timer);
                win.off('closed', cancel);
                win.off('hide', cancel);
                contents.off('render-process-gone', cancel);
                contents.off('did-start-navigation', navigation);
                resolve(answer);
                if (!win.isDestroyed() && !contents.isDestroyed()) notify();
            }
            const timer = setInterval(() => {
                if (!valid() || !pending() || Date.now() >= prompt.expiresAt) cancel();
            }, 500);
            timer.unref();
            current = { win, prompt, finish, cancel, valid };
            win.once('closed', cancel);
            win.once('hide', cancel);
            contents.once('render-process-gone', cancel);
            contents.on('did-start-navigation', navigation);
            notify();
        });
    }
    request.cancel = () => current?.cancel();
    return {
        request,
        decide,
        read() {
            const prompt = pending();
            if (prompt) current.delivered = true;
            return prompt;
        },
    };
}

export function createDesktopCli({
    app,
    resources,
    transport,
    store,
    safeStorage,
    windows,
    assistance,
    getToken,
    getRunningProvider,
    listenCli,
    home,
}) {
    const root = app.isPackaged ? path.join(resources, 'standalone') : app.getAppPath();
    const loadCli = () => import(pathToFileURL(path.join(root, 'cli', 'cabin.mjs')).href);
    const endpoint = () => {
        const port = transport.getBoundPort();
        const token = getToken();
        if (!port || !token || !transport.isRunning()) throw new Error('Offline');
        return { port, token };
    };
    const approval = createApproval(windows);
    const access = new CliAccess({
        listenCli,
        home,
        store,
        keys: createDeviceKeyStore(safeStorage),
        approve: approval.request,
        transport,
        assistance,
        execute: async (...args) => (await loadCli()).execute(...args),
        api: async (route, body) => {
            const { createClient } = await loadCli();
            const { port, token } = endpoint();
            return createClient({ base: 'http://127.0.0.1:' + port, token })(route, body);
        },
        connect: async (profileId, client) => {
            const playwright = await (app.isPackaged
                ? import(pathToFileURL(path.join(resources, 'playwright-core', 'index.mjs')).href)
                : import('playwright-core'));
            const { port, token } = endpoint();
            return connectGuardedBrowser({
                provider: getRunningProvider(profileId),
                playwright, port, profileId,
                headers: { Authorization: 'Bearer ' + token, 'X-Cabin-Client': client },
            });
        },
        onChange: () => windows.send('cli-access-changed'),
    });
    return { access, approval, command: installCommand(root) };
}
