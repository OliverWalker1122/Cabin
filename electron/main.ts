import {
    app,
    BrowserWindow,
    dialog,
    ipcMain,
    powerMonitor,
    safeStorage,
} from 'electron';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import log from 'electron-log';
import Store from 'electron-store';
import { createApplicationLogBuffer } from './app/applicationLogs.js';
import { TrayManager } from './app/trayManager.js';
import { WindowHighlightOverlay } from './app/windowHighlightOverlay.js';
import { MainWindowManager } from './app/windowManager.js';
import { registerAllIpcHandlers } from './ipc/index.js';
import { AuditLogRepository } from './repositories/auditLogRepository.js';
import { AutomationConfigRepository } from './repositories/automationConfigRepository.js';
import { ProxyRepository } from './repositories/proxyRepository.js';
import { SettingsRepository } from './repositories/settingsRepository.js';
import { AuditLogService } from './services/auditLogService.js';
import {
    AutomationService,
    createAutomationBackend,
    resolveStdioBridgePath,
} from './services/automationService.js';
import { EnvironmentService } from './services/environmentService.js';
import { KernelService } from './services/kernelService.js';
import { BackupService } from './services/backupService.js';
import { ProxyCoordinator } from './services/proxyCoordinator.js';
import { ProxyService } from './services/proxyService.js';
import { AutomationServer } from './transport/automationServer.js';
import { isSilentTrayLaunchRequested } from './domain/aiRuntimeGovernancePolicy.js';
import { inferProfileContextFromLogMessage } from './domain/auditLogPolicy.js';
import { createConfigurationDirectoryManager } from './drivers/configurationDirectory.js';
import { registerConfigurationDirectoryIpc } from './ipc/configurationDirectoryIpc.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Electron uses the application name in the OS key store. Keep the original
// key-store identity so existing encrypted credentials remain readable.
app.setName('multichrome');
const appData = app.getPath('appData');
const explicitDirectory = process.env.MULTICHROME_USER_DATA || app.commandLine.getSwitchValue('user-data-dir');
const installDirectory = app.isPackaged ? path.dirname(process.execPath) : '';
const directoryManager = createConfigurationDirectoryManager({ appData, explicitDirectory, installDirectory });
app.setPath('userData', directoryManager.lockDirectory);

// Only one process may own the stored proxy configuration and local listeners.
if (!app.requestSingleInstanceLock()) {
    process.exit(0);
}
const userDirectory = directoryManager.resolve();
app.setPath('userData', userDirectory);
app.setPath('sessionData', userDirectory);

if (process.platform === 'win32') {
    app.setAppUserModelId(
        app.isPackaged ? 'com.multichrome.app' : 'com.multichrome.app.dev',
    );
}

log.transports.file.level = 'debug';
log.transports.console.level = 'debug';
const auditLogRepository = new AuditLogRepository({
    logsDir: path.join(userDirectory, 'logs'),
    retentionDays: 7,
});
const auditLogService = new AuditLogService({
    repository: auditLogRepository,
});
let profileSnapshotCache: {
    at: number;
    items: Array<{ id: string; name?: string; proxyId?: string }>;
} = { at: 0, items: [] };
let getProfileSnapshotForAudit: () => Array<{
    id: string;
    name?: string;
    proxyId?: string;
}> = () => [];

const applicationLogs = createApplicationLogBuffer({
    onEntry: (entry) => {
        const inferred = inferProfileContextFromLogMessage(
            entry.message,
            getProfileSnapshotForAudit(),
        );
        auditLogService.record({
            id: entry.id,
            time: entry.time,
            level: entry.level,
            category: inferred ? 'profile' : 'app',
            actor: 'system',
            action: inferred ? 'profile.runtime' : 'app.log',
            profileId: inferred?.profileId,
            profileName: inferred?.profileName,
            proxyId: inferred?.proxyId,
            message: entry.message,
        });
    },
});
applicationLogs.attach(log);
log.info('Application starting...');

const isDev = process.env.NODE_ENV === 'development';
log.info('Development mode:', isDev);

let quitReady = false;
let checkingQuit = false;

// ---------------------------------------------------------------------------
// Layer 1: Repositories
// ---------------------------------------------------------------------------
const settingsRepository = new SettingsRepository();

function isEnglishLocale(): boolean {
    try {
        return settingsRepository.getSettings().locale !== 'zh-CN';
    } catch {
        return true;
    }
}

const proxyRepository = new ProxyRepository({
    store: new Store({ name: 'managed-proxies' }),
    secretStorage: safeStorage,
    configDirectory: app.getPath('userData'),
});

const automationConfigRepository = new AutomationConfigRepository({
    store: new Store({ name: 'automation-settings' }),
    secretStorage: safeStorage,
    getLocale: () => settingsRepository.getSettings().locale || 'en-US',
    onLoginItemChange: (enabled: boolean) => {
        if (!app.isPackaged) return;
        try {
            app.setLoginItemSettings({
                openAtLogin: enabled,
                args: ['--tray'],
            });
        } catch (err) {
            log.warn('[Automation] 更新开机自启托盘配置失败:', err);
        }
    },
});

// ---------------------------------------------------------------------------
// Layer 2: Application Services
// ---------------------------------------------------------------------------
const kernelService = new KernelService({
    getDataPath: () =>
        settingsRepository.getSettings().dataPath || app.getPath('userData'),
    logger: log,
});

const proxyService = new ProxyService({
    repository: proxyRepository,
    resolveBinary: () => {
        const active = kernelService.getActiveSingbox();
        if (active) {
            return {
                binaryPath: active.executablePath,
                version: active.version,
            };
        }
        return null;
    },
    binaryPath: path.join(
        app.isPackaged
            ? process.resourcesPath
            : path.join(app.getAppPath(), 'resources'),
        'sing-box',
        process.platform === 'win32' ? 'sing-box.exe' : 'sing-box',
    ),
    configDirectory: app.getPath('userData'),
    getLocale: () => settingsRepository.getSettings().locale || 'en-US',
    onAuditEvent: (event: Record<string, unknown>) => {
        auditLogService.record(event);
    },
});

const environmentService = new EnvironmentService(
    proxyService,
    settingsRepository,
    kernelService,
);

getProfileSnapshotForAudit = () => {
    const now = Date.now();
    if (now - profileSnapshotCache.at > 2000) {
        try {
            const active = environmentService.repository.findAllActive(
                () => false,
            );
            profileSnapshotCache = {
                at: now,
                items: active.map((env) => ({
                    id: env.id,
                    name: env.name,
                    proxyId: env.proxyId,
                })),
            };
        } catch {
            // keep last snapshot
        }
    }
    return profileSnapshotCache.items;
};

auditLogService.setProfileProxyResolver((profileId: string) => {
    try {
        return environmentService.getActiveEnvironment(profileId)?.proxyId || undefined;
    } catch {
        return undefined;
    }
});

const proxyCoordinator = new ProxyCoordinator({
    proxyManager: proxyService,
    chromeManager: environmentService,
});

const backupService = new BackupService({
    environmentService,
    proxyService,
    settingsRepository,
    getAppVersion: () => app.getVersion(),
});

// ---------------------------------------------------------------------------
// Layer 3: Host Shell & Transport Adapters
// ---------------------------------------------------------------------------
const windowHighlightOverlay = new WindowHighlightOverlay();

const trayManager = new TrayManager({
    isEnglishLocale,
    onShowWindow: () => windowManager.showOrRestore(),
    onCloseAllAndQuit: () => {
        void performGracefulQuit(true);
    },
});

const windowManager = new MainWindowManager({
    electronRootDir: __dirname,
    isDev,
    settingsRepository,
    isEnglishLocale,
    getRunningSummary: () => environmentService.getRunningEnvironmentSummary(),
    hasRunningProxyProfiles: () => proxyCoordinator.hasRunningProfiles(),
    onMinimizeToTray: () => trayManager.ensure(),
    onConfirmCloseAllAndQuit: () => performGracefulQuit(true),
    isQuitReady: () => quitReady,
    isCheckingQuit: () => checkingQuit,
    setCheckingQuit: (val) => {
        checkingQuit = val;
    },
    isAutomationRunning: () => Boolean(automationServer?.isRunning?.()),
});

const unsubscribeEnvStatus = environmentService.subscribeStatusChange(() => {
    windowManager.send('chrome-status-changed');
});

let proxyNotifyTimer: NodeJS.Timeout | null = null;
let pendingProxyNotifyState = false;
let pendingProxyNotifyLog = false;

const unsubscribeProxyChanges = proxyService.subscribe(
    (event: { kind?: string }) => {
        if (event?.kind === 'log') {
            pendingProxyNotifyLog = true;
        } else {
            pendingProxyNotifyState = true;
        }
        if (proxyNotifyTimer) return;
        proxyNotifyTimer = setTimeout(() => {
            proxyNotifyTimer = null;
            const payload = {
                state: pendingProxyNotifyState,
                log: pendingProxyNotifyLog,
            };
            pendingProxyNotifyState = false;
            pendingProxyNotifyLog = false;
            windowManager.send('proxy-state-changed', payload);
        }, 150);
    },
);

const automationAppVersion = app.getVersion();
const buildAutomationBackend = createAutomationBackend as unknown as (options: {
    chromeManager: EnvironmentService;
    proxyManager: ProxyService;
    proxyIntegration: ProxyCoordinator;
    kernelManager: KernelService;
    auditLogService: AuditLogService;
    appVersion: string;
}) => ReturnType<typeof createAutomationBackend>;

const automationBackend = buildAutomationBackend({
    chromeManager: environmentService,
    proxyManager: proxyService,
    proxyIntegration: proxyCoordinator,
    kernelManager: kernelService,
    auditLogService,
    appVersion: automationAppVersion,
});

const automationServer = new AutomationServer({
    backend: automationBackend,
    serverVersion: automationAppVersion,
    getRequiredToken: () => automationConfigRepository.getToken(),
    cdpGuardOptions: {
        isHumanizeInputEnabled: () =>
            automationConfigRepository.getConfig().humanizeInput !== false,
        onSessionsChanged: () => {
            windowManager.send('chrome-status-changed');
            automationService.emitStateChange();
        },
    },
    onAuditEvent: (event: Record<string, unknown>) => {
        auditLogService.record(event);
    },
    logger: log,
});

environmentService.setActiveCdpSessionCountGetter(
    (id: string) =>
        (
            automationServer as unknown as {
                cdpGuard?: { getProfileSessionCount?: (id: string) => number };
            }
        ).cdpGuard?.getProfileSessionCount?.(id) ?? 0,
);

const governanceBackend = automationBackend as unknown as {
    setGovernanceListener?: (fn: () => void) => void;
    getProfileRuntimeGovernance?: (id: string) => {
        lease?: {
            owner: string;
            acquiredAt: string;
            expiresAt: string;
            remainingSeconds: number;
        } | null;
        checkpoint?: {
            kind:
                | 'captcha'
                | 'two_factor'
                | 'auth_expired'
                | 'rate_limited'
                | 'attention';
            message?: string;
            flaggedAt: string;
            flaggedBy?: string;
        } | null;
    };
    clearProfileCheckpoint?: (id: string) => {
        profileId: string;
        cleared: boolean;
    };
};

governanceBackend.setGovernanceListener?.(() => {
    windowManager.send('chrome-status-changed');
});
environmentService.setRuntimeGovernanceGetter((id: string) =>
    governanceBackend.getProfileRuntimeGovernance?.(id) ?? {},
);
environmentService.setClearCheckpointHandler(
    (id: string) =>
        governanceBackend.clearProfileCheckpoint?.(id) ?? {
            profileId: id,
            cleared: false,
        },
);

const automationService = new AutomationService({
    configManager: automationConfigRepository,
    server: automationServer,
    stdioBridgePath: resolveStdioBridgePath(
        app.isPackaged
            ? path.join(process.resourcesPath, 'app.asar.unpacked')
            : app.getAppPath(),
    ),
    onStateChange: (status: unknown) => {
        windowManager.send('automation-state-changed', status);
    },
    logger: log,
});

// ---------------------------------------------------------------------------
// Layer 4: Application Lifecycle & Graceful Shutdown
// ---------------------------------------------------------------------------
app.on('second-instance', () => {
    windowManager.showOrRestore();
});

app.whenReady().then(() => {
    app.setAboutPanelOptions({ applicationName: 'Cabin' });
    const startHiddenInTray = isSilentTrayLaunchRequested(
        process.argv,
        app.isPackaged
            ? (app.getLoginItemSettings() as unknown as Record<string, unknown>)
            : null,
    );
    if (startHiddenInTray) {
        trayManager.ensure();
    }
    const initialWin = windowManager.create({
        startHidden: startHiddenInTray,
    });
    initialWin.on('closed', () => {
        windowHighlightOverlay.destroy();
    });

    registerAllIpcHandlers({
        ipcMain,
        getMainWindow: () => windowManager.getWindow(),
        environmentService,
        proxyService,
        proxyCoordinator,
        kernelService,
        backupService,
        settingsRepository,
        automationService,
        applicationLogs,
        auditLogs: auditLogService,
        isEnglishLocale,
        onSettingsSaved: () => trayManager.updateMenu(),
        updateWindowAppearance: isDark => windowManager.updateAppearance(isDark),
        flashWindowHighlight: (bounds, label) =>
            windowHighlightOverlay.flash(bounds, label),
    });

    registerConfigurationDirectoryIpc({
        ipcMain,
        directoryManager,
        isEnglishLocale,
        getDataPath: () =>
            settingsRepository.getSettings().dataPath || app.getPath('userData'),
        getConfigDirectory: () => app.getPath('userData'),
        appDataPath: appData,
        execPath: process.execPath,
        isPackaged: app.isPackaged,
        canRestart: () => !checkingQuit && environmentService.getRunningEnvironmentSummary().count === 0
            && !kernelService.getStatus().downloading && !kernelService.getStatus().downloadingSingbox,
        restart: (request: {
            target: string;
            allowCreate?: boolean;
            copyData?: boolean;
            sourceDataDirectory?: string;
        }) => performGracefulQuit(false, request),
    });
    if (directoryManager.migrationFailed) {
        log.error('Configuration directory migration failed:', directoryManager.migrationFailureCode);
        dialog.showErrorBox(isEnglishLocale() ? 'Data directory unchanged' : '数据目录未更改',
            isEnglishLocale() ? 'Moving the data directory failed. Cabin is using the original directory; all original data is intact.' : '数据目录迁移失败，Cabin 已继续使用原目录，原数据完整保留。');
    }

    // Asynchronously prune rolling audit log files older than 7 days without blocking startup
    void auditLogService.pruneExpiredAsync().catch(() => {});

    const automationCfg = automationConfigRepository.getConfig();
    if (automationCfg.localApiEnabled || automationCfg.mcpEnabled) {
        void automationService
            .init()
            .then(() => {
                automationService.emitStateChange();
            })
            .catch((err) => {
                log.warn('[Automation] 本地自动化控制面初始化异常:', err);
            });
    }

    powerMonitor.on('resume', () => {
        log.info(
            '检测到系统从休眠恢复，将在下次启动时自动重建空闲 sing-box 通道',
        );
        proxyService.markAllStale('system-resume');
    });

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            windowManager.create();
        }
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

async function performGracefulQuit(
    closeAllEnvironmentsFirst = false,
    nextDirectoryRequest?: {
        target: string;
        allowCreate?: boolean;
        copyData?: boolean;
        sourceDataDirectory?: string;
    },
): Promise<void> {
    if (quitReady || checkingQuit) return;
    checkingQuit = true;
    proxyCoordinator.closing = true;
    try {
        await proxyCoordinator.pending;
        if (closeAllEnvironmentsFirst) {
            await environmentService.closeAllEnvironments();
        } else {
            const summary = environmentService.getRunningEnvironmentSummary();
            const hasProxyProfiles =
                await proxyCoordinator.hasRunningProfiles();
            if (summary.count > 0 || hasProxyProfiles) {
                const isEn = isEnglishLocale();
                const countLabel =
                    summary.count > 0
                        ? `${summary.count} 个`
                        : '正在使用内置代理的';
                const currentWin = windowManager.getWindow();
                const parentWin =
                    currentWin && !currentWin.isDestroyed()
                        ? currentWin
                        : undefined;
                const boxOptions = {
                    type: 'question' as const,
                    title: isEn ? 'Quit Cabin' : '退出 Cabin',
                    message: isEn
                        ? summary.count > 0
                            ? `${summary.count} browser profile${summary.count > 1 ? 's are' : ' is'} still running`
                            : 'Browser profiles using the built-in proxy are still running'
                        : `当前仍有 ${countLabel} 浏览器环境正在运行`,
                    detail: isEn
                        ? hasProxyProfiles
                            ? 'Quitting directly will stop the built-in proxy service and disconnect these profiles. Close all profiles first or minimize to the system tray.'
                            : 'Close all running profiles before quitting, or minimize to the system tray.'
                        : hasProxyProfiles
                          ? '直接退出会停止内置代理服务并中断这些环境的网络连接。建议先关闭全部环境再退出，或最小化到系统托盘。'
                          : '建议先关闭全部运行环境再退出，或最小化到系统托盘保持后台运行。',
                    buttons: isEn
                        ? ['Minimize to Tray', 'Close All & Quit', 'Cancel']
                        : ['最小化到托盘', '关闭全部环境并退出', '取消'],
                    defaultId: 0,
                    cancelId: 2,
                };
                const result = parentWin
                    ? await dialog.showMessageBox(parentWin, boxOptions)
                    : await dialog.showMessageBox(boxOptions);

                if (result.response === 0) {
                    trayManager.ensure();
                    windowManager.hide();
                    return;
                }
                if (result.response === 1) {
                    await environmentService.closeAllEnvironments();
                } else {
                    windowManager.showOrRestore();
                    return;
                }
            }
        }

        if (nextDirectoryRequest) {
            directoryManager.scheduleChange(nextDirectoryRequest.target, {
                allowCreate: nextDirectoryRequest.allowCreate,
                copyData: nextDirectoryRequest.copyData,
                sourceDataDirectory: nextDirectoryRequest.sourceDataDirectory,
            });
        }
        await automationService.shutdown();
        await proxyCoordinator.shutdown();
        unsubscribeEnvStatus();
        unsubscribeProxyChanges();
        if (proxyNotifyTimer) {
            clearTimeout(proxyNotifyTimer);
            proxyNotifyTimer = null;
        }
        environmentService.stopStatusMonitoring();
        environmentService.closeDatabase();
        await auditLogService.flush();
        auditLogService.flushSync();
        windowHighlightOverlay.destroy();
        trayManager.destroy();
        quitReady = true;
        if (nextDirectoryRequest) app.relaunch();
        app.quit();
    } catch {
        log.error('关闭内置代理失败，请重试退出');
        windowManager.showOrRestore();
        const isEn = isEnglishLocale();
        dialog.showErrorBox(
            isEn ? 'Unable to Quit Right Now' : '暂时无法退出',
            isEn
                ? 'Unable to verify browser state or stop the built-in proxy. Cabin will keep running; please try quitting again.'
                : '无法确认浏览器状态或关闭内置代理，程序已继续运行，请重试。',
        );
    } finally {
        checkingQuit = false;
        if (nextDirectoryRequest && !quitReady) directoryManager.cancelChange();
        if (!quitReady) proxyCoordinator.closing = false;
    }
}

app.on('before-quit', (event) => {
    if (quitReady) return;
    event.preventDefault();
    void performGracefulQuit(false);
});

process.on('uncaughtException', (error) => {
    log.error('未捕获的异常:', error);
});

process.on('unhandledRejection', (reason) => {
    log.error('未处理的 Promise 拒绝:', reason);
});
