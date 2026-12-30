import type { AutomationConfigPatch, AutomationStatus, CliDecision } from '../types';
import { getElectronApi, subscribeIpcEvent } from './ipcGateway';

export const automationApi = {
    cliApproval: async () => getElectronApi()?.automation?.cliApproval?.() ?? null,
    onCliApproval: (callback: () => void) => subscribeIpcEvent('cli-approval-changed', callback),
    decideCli: async (id: string, scope: CliDecision, remember: boolean) =>
        getElectronApi()?.automation?.decideCli?.(id, scope, remember) ?? false,
    cliAccess: async () => getElectronApi()?.automation?.cliAccess?.() ?? null,
    revokeCli: async (id: string) => getElectronApi()?.automation?.revokeCli?.(id) ?? false,
    onCliAccess: (callback: () => void) => subscribeIpcEvent('cli-access-changed', callback),
    listSessions: async () => getElectronApi()?.automation?.listSessions?.() ?? [],
    disconnectSession: async (id: string, sessionId: string) =>
        getElectronApi()?.automation?.disconnectSession?.(id, sessionId) ?? false,
    configureProject: async (operation: 'bind' | 'install', value: string) =>
        getElectronApi()?.automation?.configureProject?.(operation, value) ?? 'failed',
    isAvailable: (): boolean => Boolean(getElectronApi()?.automation),

    canPickAvailablePort: (): boolean => Boolean(getElectronApi()?.automation?.pickAvailablePort),

    getStatus: async (): Promise<AutomationStatus | null> => {
        const api = getElectronApi()?.automation;
        if (!api?.getStatus) return null;
        return api.getStatus();
    },

    updateConfig: async (patch: AutomationConfigPatch): Promise<AutomationStatus> => {
        const api = getElectronApi()?.automation;
        if (!api?.updateConfig) throw new Error('Automation API unavailable');
        return api.updateConfig(patch);
    },

    pickAvailablePort: async (): Promise<AutomationStatus> => {
        const api = getElectronApi()?.automation;
        if (!api?.pickAvailablePort) {
            throw new Error('Automation port picker unavailable');
        }
        return api.pickAvailablePort();
    },

    setActiveProfile: async (profileId: string | null): Promise<AutomationStatus> => {
        const api = getElectronApi()?.automation;
        if (!api?.setActiveProfile) {
            throw new Error('Automation active profile switcher unavailable');
        }
        return api.setActiveProfile(profileId);
    },

    testConnection: async (): Promise<string> => {
        const api = getElectronApi()?.automation;
        if (!api?.testConnection) throw new Error('Connection check unavailable');
        return api.testConnection();
    },

    getToken: async (): Promise<string | null> => {
        const api = getElectronApi()?.automation;
        if (!api?.getToken) return null;
        return api.getToken();
    },

    rotateToken: async (): Promise<string | null> => {
        const api = getElectronApi()?.automation;
        if (!api?.rotateToken) {
            throw new Error('Automation token rotation unavailable');
        }
        return api.rotateToken();
    },

    onStateChanged: (handler: (status: AutomationStatus) => void): (() => void) =>
        subscribeIpcEvent('automation-state-changed', (arg) => {
            if (arg && typeof arg === 'object') {
                handler(arg as AutomationStatus);
            }
        }),
};
