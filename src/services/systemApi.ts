import type {
    AppInfo,
    AppLog,
    AppSettings,
    AuditLogDateSummary,
    AuditLogQuery,
    AuditLogQueryResult,
    StorageDirectoryInfo,
    StorageTargetInspection,
    ThemeMode,
} from '../types';
import { getAppPlatform, getElectronApi } from './ipcGateway';

export const systemApi = {
    getPlatform: getAppPlatform,

    hasSettingsApi: (): boolean => Boolean(getElectronApi()?.settings),

    getSettings: async (): Promise<AppSettings> => {
        const api = getElectronApi()?.settings;
        if (!api) throw new Error('Settings API is not loaded properly');
        return api.getSettings();
    },

    saveSettings: async (settings: AppSettings): Promise<boolean> => {
        const api = getElectronApi()?.settings;
        if (!api) throw new Error('Settings API is not loaded properly');
        return api.saveSettings(settings);
    },

    selectFolder: async (): Promise<{
        canceled: boolean;
        filePaths: string[];
    }> => {
        const api = getElectronApi()?.settings;
        if (!api) return { canceled: true, filePaths: [] };
        return api.selectFolder();
    },

    openConfigDir: async (): Promise<boolean> => {
        const fn = getElectronApi()?.settings?.openConfigDir;
        if (!fn) return false;
        return fn();
    },

    openDataDir: async (): Promise<boolean> => {
        const fn =
            getElectronApi()?.settings?.openDataDir ||
            getElectronApi()?.settings?.openConfigDir;
        if (!fn) return false;
        return fn();
    },

    getStorageInfo: async (): Promise<StorageDirectoryInfo | null> => {
        const fn = getElectronApi()?.settings?.getStorageInfo;
        if (!fn) return null;
        return fn();
    },

    inspectStorageTarget: async (
        directory: string,
        options?: { allowCreate?: boolean },
    ): Promise<StorageTargetInspection> => {
        const api = getElectronApi()?.settings;
        if (!api?.inspectStorageTarget) {
            return { targetPath: directory, mode: 'migrate', exists: true };
        }
        return api.inspectStorageTarget(directory, options);
    },

    changeConfigDir: async (
        directory: string,
        options?: { allowCreate?: boolean; copyData?: boolean },
    ): Promise<boolean> => {
        const api = getElectronApi()?.settings;
        if (!api) throw new Error('Settings API unavailable');
        return api.changeConfigDir(directory, options);
    },

    getAppInfo: async (): Promise<AppInfo | null> => {
        const api = getElectronApi()?.app;
        if (!api?.getInfo) return null;
        return api.getInfo();
    },

    openExternal: async (url: string): Promise<boolean> => {
        const fn = getElectronApi()?.app?.openExternal;
        if (!fn) return false;
        return fn(url);
    },

    checkUpdate: async () => {
        const fn = getElectronApi()?.app?.checkUpdate;
        if (!fn) return null;
        return fn();
    },

    downloadUpdate: async () => {
        const fn = getElectronApi()?.app?.downloadUpdate;
        if (!fn) throw new Error('Electron API failed to load');
        return fn();
    },

    exportDiagnostics: async () => {
        const fn = getElectronApi()?.app?.exportDiagnostics;
        if (!fn) throw new Error('Electron API failed to load');
        return fn();
    },

    exportBackup: async (password: string) => {
        const fn = getElectronApi()?.app?.exportBackup;
        if (!fn) throw new Error('Electron API failed to load');
        return fn(password);
    },

    restoreBackup: async (password: string) => {
        const fn = getElectronApi()?.app?.restoreBackup;
        if (!fn) throw new Error('Electron API failed to load');
        return fn(password);
    },

    setTheme: async (theme: ThemeMode, isDark: boolean): Promise<boolean> => {
        const fn = getElectronApi()?.app?.setTheme;
        if (!fn) return false;
        return fn(theme, isDark);
    },

    getAppLogs: async (): Promise<AppLog[]> => {
        const api = getElectronApi()?.appLogs;
        if (!api) return [];
        return api.getLogs();
    },

    clearAppLogs: async (): Promise<void> => {
        const api = getElectronApi()?.appLogs;
        if (!api) return;
        return api.clearLogs();
    },

    listAuditLogDates: async (): Promise<AuditLogDateSummary[]> => {
        const fn = getElectronApi()?.appLogs?.listDates;
        if (!fn) return [];
        return fn();
    },

    queryAuditLogs: async (
        query: AuditLogQuery = {},
    ): Promise<AuditLogQueryResult> => {
        const api = getElectronApi()?.appLogs;
        if (api?.query) {
            return api.query(query);
        }
        const fallback = api?.getLogs ? await api.getLogs() : [];
        return {
            entries: fallback,
            totalMatched: fallback.length,
            truncated: false,
            date: 'session',
            today: new Date().toISOString().slice(0, 10),
            retentionDays: 7,
        };
    },

    openAuditLogsDir: async (): Promise<boolean> => {
        const fn = getElectronApi()?.appLogs?.openDir;
        if (!fn) return false;
        return fn();
    },

    exportAuditLogs: async (
        query: AuditLogQuery = {},
    ): Promise<{ canceled?: boolean; filePath?: string; count?: number }> => {
        const fn = getElectronApi()?.appLogs?.exportLogs;
        if (!fn) return { canceled: true };
        return fn(query);
    },
};
