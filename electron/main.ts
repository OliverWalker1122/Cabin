import {
    app,
    BrowserWindow,
    dialog,
    ipcMain,
    Notification,
    powerMonitor,
    screen,
    shell,
    safeStorage,
} from 'electron';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import log from 'electron-log';
import Store from 'electron-store';
import { createApplicationLogBuffer } from './app/applicationLogs.js';
import { TrayManager } from './app/trayManager.js';
import { WindowHighlightOverlay } from './app/windowHighlightOverlay.js';
import { CursorOverlay } from './app/cursorOverlay.js';
import { AiCursor } from './services/aiCursor.js';
import { MainWindowManager } from './app/windowManager.js';
import { WINDOWS_DEV_APP_ID } from './app/windowsTaskbar.js';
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
import { ProxySubscriptions } from './services/proxySubscriptions.js';
import { AutomationServer } from './transport/automationServer.js';
import { isSilentTrayLaunchRequested } from './domain/aiRuntimeGovernancePolicy.js';
import { inferProfileContextFromLogMessage } from './domain/auditLogPolicy.js';
import { createConfigurationDirectoryManager } from './drivers/configurationDirectory.js';
import { registerConfigurationDirectoryIpc } from './ipc/configurationDirectoryIpc.js';
import { registerVaultIpc } from './ipc/vaultIpc.js';
import { VaultRepository, createDeviceKeyStore } from './repositories/vaultRepository.js';
import { LocalVaultProvider, createVaultRegistry } from './services/vaultService.js';
import { ProfileAssistance } from './services/profileAssistance.js';
import { openLivePreview } from './drivers/livePreview.js';
import { LiveWorkbench } from './services/liveWorkbench.js';
import { registerLiveWorkbenchIpc } from './ipc/liveWorkbenchIpc.js';
import { registerProfileImportIpc } from './ipc/profileImportIpc.js';
import { createInlineSuggestions } from './services/inlineSuggestions.js';
import { DesktopFill } from './services/desktopFill.js';
import { createArchiveFiles } from './drivers/vaultArchiveFiles.js';
import { createIdentityBroker } from './services/identityBroker.js';
import { deliverForm } from './drivers/consentedForm.js';
import { registerProjectIpc, registerCliIpc } from './ipc/projectIpc.js';
import { listenCli } from './transport/cliPipe.js';
import { createDesktopCli } from './services/desktopCli.js';
import { registerSubscriptionIpc } from './ipc/proxyIpc.js';
import { createShortcutQueue, registerWorkspaceIpc } from './ipc/workspaceIpc.js';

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
        app.isPackaged ? 'com.multichrome.app' : WINDOWS_DEV_APP_ID,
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
    catalogDirectory: path.join(app.getPath('userData'), 'browser-catalog'),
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

const subscriptions = new ProxySubscriptions({ coordinator: proxyCoordinator });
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

const vaultRegistry = createVaultRegistry({
    local: new LocalVaultProvider({
        repository: new VaultRepository(userDirectory),
        keyStore: createDeviceKeyStore(safeStorage),
        onLock: () => {
            desktopFill.cancel(undefined);
            desktopFill.focusedFill?.revokeAll();
            inlineSuggestions.clear();
            windowManager.send('vault-locked');
        },
    }),
});

app.on('browser-window-created', (_, win) => {
    const pausePreviews = () => {
        if (win !== windowManager.getWindow()) return;
        workbench.close();
        windowManager.send('preview-closed');
    };
    const lockMainWindow = () => {
        if (win === windowManager.getWindow()) {
            workbench.close();
            vaultRegistry.lockAll();
        }
    };
    win.on('minimize', pausePreviews);
    win.on('hide', () => {
        pausePreviews();
        if (win === windowManager.getWindow()) vaultRegistry.lockAll();
    });
    win.on('closed', () => {
        if (win === windowManager.getWindow()) {
            lockMainWindow();
            windowHighlightOverlay.destroy();
        }
    });
    win.webContents.on('render-process-gone', lockMainWindow);
    win.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
        if (mainFrame && !inPlace) lockMainWindow();
    });
});

const profileAssistance = new ProfileAssistance({
    modeStore: new Store({ name: 'fill-preferences' }),
    onAudit: (event: Record<string, unknown>) => {
        windowManager.send('assistance-activity', { profileId: event.profileId, kind: event.action });
        auditLogService.record(event);
    },
    onChange: (notify: boolean) => {
        for (const item of profileAssistance.pending()) {
            if (item.reason !== 'blocked') workbench.protect(item.profileId);
        }
        windowManager.send('profile-assistance-changed');
        if (!notify || windowManager.getWindow()?.isFocused()) return;
        if (Notification.isSupported()) {
            const notice = new Notification({
                title: 'Cabin',
                body: isEnglishLocale()
                    ? 'A browser profile needs your attention. Open Cabin to review.'
                    : '一个浏览器环境需要你处理，请打开 Cabin 查看。',
            });
            notice.on('click', () => windowManager.showOrRestore());
            notice.on('failed', () => windowManager.showOrRestore());
            notice.show();
        } else {
            windowManager.showOrRestore();
        }
    },
});

const workbench: LiveWorkbench = new LiveWorkbench({
    hideCursor: (id: string) => aiCursor.hide(id),
    getProcess: (id: string) => environmentService.runningProcesses.get(id),
    proxyRunning: (id: string) => proxyService.isRunning(id),
    pending: (id: string) => profileAssistance.isPending(id) || automationBackend.profileOperationPending(id),
    open: openLivePreview,
    disconnect: (id: string) => {
        automationServer.cdpGuard.disconnectProfileSessions(
            id,
            'Manual control active. Wait for release in Cabin.',
            { closeCode: 1001, status: 409, code: 'PROFILE_BUSY' },
        );
    },
});
const aiCursor: AiCursor = new AiCursor({
    getProcess: (id: string) => environmentService.runningProcesses.get(id),
    workbench,
    overlay: process.platform === 'win32' ? new CursorOverlay(__dirname, isDev) : undefined,
});
aiCursor.setEnabled(settingsRepository.aiCursorEnabled());
const beginPrivateWrite = (id: string) => workbench.beginWrite(id);

const desktopFill = new DesktopFill({
    getConnection: (id: string) => environmentService.getAutomationConnectionInfo(id),
    assistance: profileAssistance,
    beginPrivateWrite,
});

const inlineSuggestions = createInlineSuggestions({
    local: vaultRegistry.get('local'),
    assistance: profileAssistance,
    enabled: () => settingsRepository.inlineFillEnabled(),
    focus: () => windowManager.showOrRestore(),
});
environmentService.launchService.inlineVault = {
    path: app.isPackaged ? path.join(process.resourcesPath, 'cabin-fill')
        : path.join(app.getAppPath(), 'extensions', 'cabin-fill'),
    dispatch: inlineSuggestions.handle,
};

const unsubscribeEnvStatus = environmentService.subscribeStatusChange(() => {
    workbench.refresh();
    aiCursor.refresh();
    profileAssistance.prune(() => environmentService.getRunningEnvironmentSummary().ids);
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
            workbench.refresh();
            aiCursor.refresh();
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
    underDesktopControl: (id: string) => boolean;
    profileAssistance: ProfileAssistance;
    focusedFill: typeof desktopFill.focusedFill;
    identityBroker: ReturnType<typeof createIdentityBroker>;
    runtimeInfo: () => Record<string, unknown>;
    proxyManager: ProxyService;
    proxyIntegration: ProxyCoordinator;
    kernelManager: KernelService;
    auditLogService: AuditLogService;
    appVersion: string;
}) => ReturnType<typeof createAutomationBackend>;

const automationBackend = buildAutomationBackend({
    chromeManager: environmentService,
    underDesktopControl: (id: string) => workbench.controlling(id),
    runtimeInfo: () => {
        const processes = app.getAppMetrics();
        return {
            mode: 'desktop',
            windows: BrowserWindow.getAllWindows().length,
            renderers: processes.filter((metric) => metric.type === 'Tab').length,
            mainRssBytes: process.memoryUsage().rss,
            workingSetBytes: processes.reduce(
                (sum, metric) => sum + (metric.memory?.workingSetSize ?? 0) * 1024,
                0,
            ),
        };
    },
    profileAssistance,
    focusedFill: desktopFill.focusedFill,
    identityBroker: createIdentityBroker({
        local: vaultRegistry.get('local'),
        beginPrivateWrite,
        getConnection: (id: string) => environmentService.getAutomationConnectionInfo(id),
        changed: () => windowManager.send('vault-changed'),
    }),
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
        onPointer: (sample: Parameters<AiCursor['observe']>[0]) => aiCursor.observe(sample),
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

const desktopCli = createDesktopCli({
    app,
    getRunningProvider: (profileId: string) => environmentService.runningProcesses.get(profileId)?.provider,
    listenCli,
    resources: process.resourcesPath,
    transport: automationServer,
    home: process.env.MULTICHROME_TEST_AUDIT_DIR ? userDirectory : undefined,
    store: new Store({ name: 'cli-grants' }),
    safeStorage,
    windows: windowManager,
    assistance: profileAssistance,
    getToken: () => automationConfigRepository.getToken(),
});

const automationService = new AutomationService({
    configManager: automationConfigRepository,
    server: automationServer,
    stdioBridgePath: resolveStdioBridgePath(
        app.isPackaged
            ? path.join(process.resourcesPath, 'app.asar.unpacked')
            : app.getAppPath(),
    ),
    onStateChange: (status: unknown) => {
        void desktopCli.access.sync().catch(() => log.warn('[Automation] Local CLI unavailable'));
        windowManager.send('automation-state-changed', status);
    },
    logger: log,
});

// ---------------------------------------------------------------------------
// Layer 4: Application Lifecycle & Graceful Shutdown
// ---------------------------------------------------------------------------
const shortcuts = createShortcutQueue(process.argv, () => windowManager.send('workspace-launch'));
app.on('second-instance', (_, args) => {
    windowManager.showOrRestore();
    shortcuts.receive(args);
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
        windowManager.hide();
    } else {
        windowManager.create();
    }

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
        onSettingsSaved: () => {
            aiCursor.setEnabled(settingsRepository.aiCursorEnabled());
            trayManager.updateMenu();
        },
        updateWindowAppearance: isDark => windowManager.updateAppearance(isDark),
        flashWindowHighlight: (bounds, label) =>
            windowHighlightOverlay.flash(bounds, label),
    });

    registerSubscriptionIpc({
        ipcMain,
        getMainWindow: () => windowManager.getWindow(),
        subscriptions,
    });
    subscriptions.start();
    registerWorkspaceIpc({
        ipcMain,
        app,
        shell,
        dialog,
        getMainWindow: () => windowManager.getWindow(),
        environmentService,
        shortcuts,
    });
    const rendererUrl = isDev
        ? 'http://localhost:5173/'
        : pathToFileURL(path.join(__dirname, '../renderer/index.html')).href;
    registerCliIpc({ ipcMain, windows: windowManager, rendererUrl, ...desktopCli });
    const clearImport = registerProfileImportIpc({
        ipcMain, dialog, getMainWindow: () => windowManager.getWindow(),
        rendererUrl, environmentService, proxyService,
    });
    registerLiveWorkbenchIpc({
        ipcMain,
        screen,
        getMainWindow: () => windowManager.getWindow(),
        rendererUrl,
        workbench,
    });
    registerProjectIpc({
        ipcMain,
        dialog,
        getMainWindow: () => windowManager.getWindow(),
        getProfiles: () => environmentService.getAllEnvironments(),
        skillsRoot: path.join(app.getAppPath(), 'skills'),
    });
    registerVaultIpc({
        ipcMain,
        getMainWindow: () => windowManager.getWindow(),
        rendererUrl,
        registry: vaultRegistry,
        desktopFill,
        profileAssistance,
        archiveFiles: createArchiveFiles(dialog),
        deliverSandbox: async (
            scope: { profileId: string; origin: string },
            obtain: () => object,
        ) =>
            deliverForm(
                await environmentService.getAutomationConnectionInfo(scope.profileId),
                scope.origin,
                obtain,
                { sandbox: true },
            ),
    });
    const lockDesktop = () => {
        aiCursor.lock(true);
        clearImport();
        workbench.close();
        vaultRegistry.lockAll();
        windowManager.send('preview-closed');
    };
    let screenLocked = false;
    powerMonitor.on('lock-screen', () => {
        screenLocked = true;
        lockDesktop();
    });
    powerMonitor.on('unlock-screen', () => {
        screenLocked = false;
        aiCursor.lock(false);
    });
    powerMonitor.on('suspend', lockDesktop);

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
        if (!screenLocked) aiCursor.lock(false);
        log.info(
            '检测到系统从休眠恢复，将在下次启动时自动重建空闲 sing-box 通道',
        );
        proxyService.markAllStale('system-resume');
    });

    app.on('activate', () => windowManager.showOrRestore());
});

app.on('window-all-closed', () => {
    if (!quitReady && windowManager.isBackground()) return;
    // Closing WebContents (including via accessibility or CDP) can bypass the
    // native window close handler. Keep the local service reachable in that case.
    if (!quitReady && !checkingQuit && automationServer.isRunning()) {
        trayManager.ensure();
        windowManager.hide();
        return;
    }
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
        desktopCli.access.stop();
        await automationService.shutdown();
        subscriptions.close();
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
    aiCursor.clear();
    workbench.close();
    vaultRegistry.lockAll();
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
