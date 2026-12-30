import { VaultError } from '../domain/vaultPolicy.js';
import { isMainFrame } from './mainFrame.js';

// This channel is private to Cabin's main window. It is never registered as
// an automation backend, a page preload, an MCP resource or an HTTP route.
export function registerVaultIpc({
    ipcMain,
    getMainWindow,
    rendererUrl,
    registry,
    desktopFill,
    profileAssistance,
    archiveFiles,
    deliverSandbox,
}) {
    if (profileAssistance) {
        ipcMain.handle('profile-assistance:pending', (event) => {
            if (!isMainFrame(event, getMainWindow(), rendererUrl)) return [];
            return profileAssistance.pending();
        });
        ipcMain.handle('profile-assistance:resolve', (event, profileId, requestId, decision) => {
            const win = getMainWindow();
            if (!isMainFrame(event, win, rendererUrl) || !win.isFocused()) return false;
            return profileAssistance.resolve(profileId, requestId, decision);
        });
    }

    ipcMain.handle('vault:command', async (event, action, input) => {
        try {
            const win = getMainWindow();
            if (!isMainFrame(event, win, rendererUrl)) throw new VaultError('forbidden');
            const provider = registry.get('local');
            switch (action) {
                case 'cardMode':
                    return { ok: true, data: profileAssistance.cardMode() };
                case 'setCardMode':
                    if (!win.isFocused()) throw new VaultError('forbidden');
                    if (provider.status().state !== 'unlocked') throw new VaultError('locked');
                    return { ok: true, data: profileAssistance.setCardMode(input) };
                case 'status':
                    return { ok: true, data: await provider.status() };
                case 'create':
                case 'unlock': {
                    const data = await provider.unlock(input, action === 'create');
                    // A fill dialog may have unlocked the vault over another vault view.
                    win.webContents.send?.('vault-changed');
                    return { ok: true, data };
                }
                case 'lock':
                    registry.lockAll();
                    return { ok: true };
                case 'save':
                    if (
                        (input?.saveCode !== undefined || input?.securityCode !== undefined) &&
                        !win.isFocused()
                    )
                        throw new VaultError('forbidden');
                    return { ok: true, data: await provider.save(input) };
                case 'remove':
                    return { ok: true, data: await provider.remove(input) };
                case 'authorize':
                case 'revoke':
                    if (!win.isFocused()) throw new VaultError('forbidden');
                    return { ok: true, data: await provider[action](input) };
                case 'cancelFill':
                    if (typeof input !== 'string') throw new VaultError('forbidden');
                    desktopFill?.cancel(input);
                    return { ok: true };
                case 'fillSites':
                case 'pickPosition':
                case 'previewFill':
                case 'confirmFill': {
                    const focused = () =>
                        isMainFrame(event, getMainWindow(), rendererUrl) &&
                        !win.isDestroyed() &&
                        win.isFocused();
                    if (!desktopFill || !focused()) throw new VaultError('forbidden');
                    try {
                        if (action === 'confirmFill') {
                            return { ok: true, data: await desktopFill.confirm(input, focused) };
                        }
                        let data;
                        if (action === 'pickPosition')
                            data = await desktopFill.pickPosition(provider, input);
                        else if (action === 'fillSites')
                            data = await desktopFill.sites(provider, input);
                        else data = await desktopFill.preview(provider, input, focused);
                        if (!focused()) throw new VaultError('forbidden');
                        return { ok: true, data };
                    } catch (error) {
                        if (error instanceof VaultError) throw error;
                        throw new VaultError('form_unavailable');
                    }
                }
                case 'fillTestCard':
                    if (!win.isFocused() || !deliverSandbox) throw new VaultError('forbidden');
                    try {
                        return {
                            ok: true,
                            data: await provider.fillTestCard(input, deliverSandbox),
                        };
                    } catch (err) {
                        if (err instanceof VaultError) throw err;
                        throw new VaultError('sandbox_unavailable');
                    }
                case 'archive': {
                    if (!win.isFocused()) throw new VaultError('forbidden');
                    const encrypted = await provider.backup(input);
                    const saved = await archiveFiles.write(win, encrypted);
                    return { ok: true, data: { ...provider.status(), saved } };
                }
                case 'restore': {
                    if (!win.isFocused()) throw new VaultError('forbidden');
                    const raw = await archiveFiles.read(win);
                    return {
                        ok: true,
                        data: raw === null ? provider.status() : await provider.restore(raw, input),
                    };
                }
                case 'revealCode':
                case 'reveal': {
                    if (!win.isFocused()) throw new VaultError('forbidden');
                    const data =
                        action === 'revealCode'
                            ? await provider.revealCode(input?.id, input?.passphrase)
                            : await provider.reveal(input?.id, input?.field);
                    if (!isMainFrame(event, getMainWindow(), rendererUrl) || !win.isFocused()) {
                        throw new VaultError('forbidden');
                    }
                    return { ok: true, data };
                }
                default:
                    throw new VaultError('forbidden');
            }
        } catch (error) {
            if (error instanceof VaultError) {
                return { ok: false, code: error.code, field: error.field };
            }
            // Electron's rejected invoke errors otherwise include arbitrary
            // exception text, which may originate in a keychain or filesystem.
            return { ok: false, code: 'storage_error' };
        }
    });
}
