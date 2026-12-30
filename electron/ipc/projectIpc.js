import { isMainFrame } from './mainFrame.js';
import { bindProject } from '../drivers/projectBinding.js';
import { installProjectSkill } from '../drivers/installSkill.js';

export function registerProjectIpc({ ipcMain, dialog, getMainWindow, getProfiles, skillsRoot }) {
    ipcMain.handle('automation:configure-project', async (event, operation, value) => {
        const win = getMainWindow();
        if (
            !win ||
            win.isDestroyed() ||
            !win.isFocused() ||
            win.webContents !== event.sender ||
            win.webContents.mainFrame !== event.senderFrame ||
            !['bind', 'install'].includes(operation)
        )
            return 'failed';
        try {
            const { canceled, filePaths } = await dialog.showOpenDialog(win, {
                properties: ['openDirectory'],
            });
            if (canceled || filePaths.length !== 1) return 'cancelled';
            if (win.isDestroyed() || win !== getMainWindow()) return 'failed';
            if (operation === 'bind') {
                if (!(await getProfiles()).some((p) => p.id === value)) return 'failed';
                await bindProject(filePaths[0], value);
            } else {
                await installProjectSkill(filePaths[0], value, skillsRoot);
            }
            return 'ok';
        } catch (err) {
            return ['SKILL_EXISTS', 'PROFILE_MISMATCH', 'INVALID_BINDING'].includes(err.code)
                ? 'exists'
                : 'failed';
        }
    });
}

export function registerCliIpc({ ipcMain, windows, rendererUrl, access, command, approval }) {
    const trusted = (event) => isMainFrame(event, windows.getWindow(), rendererUrl);
    ipcMain.handle('automation:cli-approval', (event) => (trusted(event) ? approval.read() : null));
    ipcMain.handle('automation:decide-cli', (event, id, scope, remember) => {
        if (!trusted(event) || !windows.getWindow().isFocused()) return false;
        return approval.decide(id, scope, remember);
    });
    ipcMain.handle('automation:cli-access', (event) => {
        if (!trusted(event)) return null;
        try {
            return { command, grants: access.list(), ready: !!access.closePipe };
        } catch {
            return { command, grants: [], ready: false, unavailable: true };
        }
    });
    ipcMain.handle('automation:revoke-cli', (event, id) => {
        if (!trusted(event) || !windows.getWindow().isFocused()) return false;
        try {
            return access.revoke(id);
        } catch {
            return false;
        }
    });
}
