import { getElectronApi, subscribeIpcEvent } from './ipcGateway';
import type { WorkspaceResult } from '../types';

export const workspaceApi = {
    command: async (action: string, input?: Record<string, string>): Promise<WorkspaceResult> => {
        try {
            return (await getElectronApi()?.workspace?.(action, input)) ?? { ok: false };
        } catch {
            return { ok: false };
        }
    },
    onLaunch: (handler: () => void) => subscribeIpcEvent('workspace-launch', handler),
};
