import { randomUUID } from 'node:crypto';
import { previewChrome } from '../drivers/chromeMigration.js';
import { createProfileShortcut, shortcutProfile } from '../drivers/profileShortcut.js';

export function createShortcutQueue(argv, notify) {
    let pending = shortcutProfile(argv);
    return {
        receive(args) {
            const id = shortcutProfile(args);
            if (id) {
                pending = id;
                notify();
            }
        },
        take() {
            const id = pending;
            pending = null;
            return id;
        },
    };
}

export function registerWorkspaceIpc({
    ipcMain,
    app,
    shell,
    dialog,
    getMainWindow,
    environmentService,
    shortcuts,
}) {
    let preview = null;
    let expiration;
    const clear = () => {
        preview = null;
        clearTimeout(expiration);
    };
    ipcMain.handle('workspace:command', async (event, action, input = {}) => {
        const win = getMainWindow();
        if (
            !win ||
            win.isDestroyed() ||
            win.webContents !== event.sender ||
            win.webContents.mainFrame !== event.senderFrame
        )
            return { ok: false };
        if (action === 'launch-request') return { ok: true, id: shortcuts.take() };
        if (action === 'cancel') {
            clear();
            return { ok: true };
        }
        if (!win.isFocused()) return { ok: false };
        try {
            if (action === 'shortcut') {
                const profile = environmentService.getActiveEnvironment(input.id);
                if (!profile) return { ok: false };
                await createProfileShortcut({
                    profile,
                    desktop: app.getPath('desktop'),
                    platform: process.platform,
                    executable: process.execPath,
                    project: app.isPackaged ? '' : app.getAppPath(),
                    writeShortcut: (...args) => shell.writeShortcutLink(...args),
                });
                return { ok: true };
            }
            if (action === 'preview') {
                clear();
                const { canceled, filePaths } = await dialog.showOpenDialog(win, {
                    properties: ['openDirectory'],
                });
                if (canceled || filePaths.length !== 1) return { ok: false, cancelled: true };
                const content = await previewChrome(filePaths[0]);
                if (win.isDestroyed() || win !== getMainWindow()) return { ok: false };
                const ticket = randomUUID();
                preview = { ticket, content, sender: event.sender };
                expiration = setTimeout(clear, 120_000);
                expiration.unref();
                return { ok: true, ticket, ...content.summary };
            }
            if (action === 'import') {
                if (!preview || preview.sender !== event.sender || input.ticket !== preview.ticket)
                    return { ok: false };
                const name = typeof input.name === 'string' ? input.name.trim() : '';
                if (!name || name.length > 64 || /\p{Cc}/u.test(name)) return { ok: false };
                const { content } = preview;
                clear();
                const profile = await environmentService.createEnvironment(
                    name,
                    'Chrome',
                    '',
                    { browserEngine: 'system-chrome' },
                    content.initialize,
                );
                return { ok: true, id: profile.id, ...content.summary };
            }
        } catch (err) {
            return { ok: false, exists: err.code === 'EEXIST' };
        }
        return { ok: false };
    });
}
