import path from 'path';
import {
    app,
    BrowserWindow,
    dialog,
    nativeTheme,
    screen,
    shell,
    systemPreferences,
} from 'electron';
import log from 'electron-log';
import { computeDefaultMainWindowBounds } from '../domain/windowTiling.js';
import { getNativeWindowColors } from '../domain/themePalette.js';
import { configureDevelopmentTaskbar } from './windowsTaskbar.js';
import { parseSafeExternalUrl } from '../drivers/githubProxyTransport.js';
import type { SettingsManager } from '../repositories/settingsRepository.js';

function nativeWindowColors(isDark: boolean, palette: string) {
    const forcedColors = process.platform === 'win32' && nativeTheme.inForcedColorsMode
        ? {
              background: systemPreferences.getColor('window'),
              foreground: systemPreferences.getColor('window-text'),
          }
        : undefined;
    return getNativeWindowColors(process.platform, isDark, palette, forcedColors);
}

export interface MainWindowManagerOptions {
    electronRootDir: string;
    isDev: boolean;
    settingsRepository: SettingsManager;
    isEnglishLocale: () => boolean;
    getRunningSummary: () => { count: number; ids: string[]; names: string[] };
    hasRunningProxyProfiles: () => Promise<boolean>;
    onMinimizeToTray: () => void;
    onConfirmCloseAllAndQuit: () => Promise<void>;
    isQuitReady: () => boolean;
    isCheckingQuit: () => boolean;
    setCheckingQuit: (val: boolean) => void;
    isAutomationRunning?: () => boolean;
}

/**
 * Electron Main Window Shell Adapter (Layer 3 Host Shell).
 *
 * Encapsulates `BrowserWindow` creation, Acrylic/Vibrancy materials, CSP headers,
 * safe external link opening, close confirmation dialog, and typed IPC broadcast forwarding.
 */
export class MainWindowManager {
    private mainWindow: BrowserWindow | null = null;
    private suppressAutoShow = false;
    private background = false;

    constructor(private readonly options: MainWindowManagerOptions) {}

    public getWindow(): BrowserWindow | null {
        return this.mainWindow;
    }

    public send(channel: string, payload?: unknown): void {
        if (!this.mainWindow || this.mainWindow.isDestroyed()) return;
        if (payload === undefined) {
            this.mainWindow.webContents.send(channel);
        } else {
            this.mainWindow.webContents.send(channel, payload);
        }
    }

    public showOrRestore(): void {
        this.background = false;
        this.suppressAutoShow = false;
        if (!this.mainWindow || this.mainWindow.isDestroyed()) {
            this.create();
            return;
        }
        if (this.mainWindow.isMinimized()) this.mainWindow.restore();
        this.mainWindow.show();
        this.mainWindow.focus();
    }

    public hide(): void {
        this.background = true;
        this.suppressAutoShow = true;
        const win = this.mainWindow;
        if (win && !win.isDestroyed()) {
            win.hide();
            // Complete the native close event before destroying its renderer.
            // A concurrent tray click cancels disposal.
            setImmediate(() => {
                if (this.background && this.mainWindow === win && !win.isDestroyed()) win.destroy();
            });
        }
    }

    public isBackground(): boolean {
        return this.background;
    }

    public updateAppearance(isDark = nativeTheme.shouldUseDarkColors): void {
        const win = this.mainWindow;
        if (!win || win.isDestroyed()) return;
        const { palette } = this.options.settingsRepository.getAppearance();
        const colors = nativeWindowColors(isDark, palette);
        win.setBackgroundColor(colors.backgroundColor);
        if (process.platform === 'win32') win.setTitleBarOverlay(colors.titleBarOverlay);
    }

    public create(opts?: { startHidden?: boolean }): BrowserWindow {
        if (this.mainWindow && !this.mainWindow.isDestroyed()) return this.mainWindow;
        this.background = false;
        this.suppressAutoShow = Boolean(opts?.startHidden);
        const primaryDisplay = screen.getPrimaryDisplay();
        const defaultBounds = computeDefaultMainWindowBounds(
            primaryDisplay.workArea,
        );
        const { theme, palette } = this.options.settingsRepository.getAppearance();
        nativeTheme.themeSource = theme;
        const colors = nativeWindowColors(nativeTheme.shouldUseDarkColors, palette);
        const icon = path.join(
            app.getAppPath(),
            'assets',
            process.platform === 'win32' ? 'icon.ico' : 'icon.png',
        );

        const win = new BrowserWindow({
            title: 'Cabin',
            x: defaultBounds.x,
            y: defaultBounds.y,
            width: defaultBounds.width,
            height: defaultBounds.height,
            minWidth: 740,
            minHeight: 540,
            show: false,
            autoHideMenuBar: true,
            frame: true,
            backgroundColor: colors.backgroundColor,
            ...(process.platform === 'win32'
                ? {
                      backgroundMaterial: 'acrylic' as const,
                      titleBarStyle: 'hidden' as const,
                      titleBarOverlay: colors.titleBarOverlay,
                  }
                : process.platform === 'darwin'
                  ? {
                        vibrancy: 'under-window' as const,
                        visualEffectState: 'active' as const,
                        titleBarStyle: 'hiddenInset' as const,
                    }
                  : { titleBarStyle: 'default' as const }),
            webPreferences: {
                preload: path.join(
                    this.options.electronRootDir,
                    'preload.cjs',
                ),
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
                webSecurity: true,
                allowRunningInsecureContent: false,
                experimentalFeatures: false,
            },
            icon,
        });
        configureDevelopmentTaskbar(win, app, icon);

        this.mainWindow = win;
        const onNativeThemeUpdated = () => this.updateAppearance();
        nativeTheme.on('updated', onNativeThemeUpdated);

        win.webContents.session.webRequest.onHeadersReceived(
            (details, callback) => {
                callback({
                    responseHeaders: {
                        ...details.responseHeaders,
                        'Content-Security-Policy': [
                            this.options.isDev
                                ? "default-src 'self' 'unsafe-inline' 'unsafe-eval' http://localhost:5173 ws://localhost:5173; script-src 'self' 'unsafe-inline' 'unsafe-eval' http://localhost:5173; style-src 'self' 'unsafe-inline' http://localhost:5173; img-src 'self' data: blob: http://localhost:5173;"
                                : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none';",
                        ],
                    },
                });
            },
        );

        if (this.options.isDev) {
            const devUrl = 'http://localhost:5173';
            let retryCount = 0;
            win.webContents.on(
                'did-fail-load',
                (_event, errorCode, errorDesc) => {
                    log.warn(`开发页面加载失败 (${errorCode}): ${errorDesc}`);
                    if (
                        retryCount < 20 &&
                        this.mainWindow &&
                        !this.mainWindow.isDestroyed()
                    ) {
                        retryCount += 1;
                        setTimeout(() => {
                            if (
                                this.mainWindow &&
                                !this.mainWindow.isDestroyed()
                            ) {
                                void this.mainWindow.loadURL(devUrl);
                            }
                        }, 500);
                    }
                },
            );
            void win.loadURL(devUrl);
            win.webContents.openDevTools();
        } else {
            win.webContents.on(
                'did-fail-load',
                (_event, errorCode, errorDesc, validatedURL) => {
                    log.error(
                        `页面加载失败 (${errorCode}): ${errorDesc} - ${validatedURL}`,
                    );
                },
            );
            void win.loadFile(
                path.join(
                    this.options.electronRootDir,
                    '../renderer/index.html',
                ),
            );
        }

        win.webContents.on('did-finish-load', () => {
            log.info(
                'Renderer did-finish-load:',
                this.mainWindow?.webContents.getURL(),
            );
            if (
                !this.suppressAutoShow &&
                this.mainWindow &&
                !this.mainWindow.isVisible()
            ) {
                this.mainWindow.show();
                this.mainWindow.setMenuBarVisibility(false);
            }
        });

        win.webContents.setWindowOpenHandler(({ url }) => {
            const safeUrl = parseSafeExternalUrl(url);
            if (safeUrl) {
                void shell.openExternal(safeUrl);
            } else {
                log.warn('已拦截非安全外部链接打开请求');
            }
            return { action: 'deny' };
        });

        win.once('ready-to-show', () => {
            log.info('MainWindow ready-to-show');
            if (!this.suppressAutoShow) {
                this.mainWindow?.show();
                this.mainWindow?.setMenuBarVisibility(false);
            }
        });

        win.on('close', (event) => {
            if (this.options.isQuitReady()) return;
            const summary = this.options.getRunningSummary();
            if (summary.count === 0) {
                if (this.options.isAutomationRunning?.()) {
                    event.preventDefault();
                    this.options.onMinimizeToTray();
                    this.hide();
                }
                return;
            }

            event.preventDefault();
            if (this.options.isCheckingQuit()) return;
            this.options.setCheckingQuit(true);
            void (async () => {
                const hasProxyProfiles =
                    await this.options.hasRunningProxyProfiles();
                const isEn = this.options.isEnglishLocale();
                const previewNames = summary.names
                    .slice(0, 4)
                    .join(isEn ? ', ' : '、');
                const nameSuffix =
                    summary.names.length > 4
                        ? isEn
                            ? ` and ${summary.count - 4} more`
                            : ` 等 ${summary.count} 个环境`
                        : '';
                const detailLines = isEn
                    ? [
                          `Running: ${previewNames}${nameSuffix}.`,
                          hasProxyProfiles
                              ? 'Quitting directly will stop the built-in proxy service and disconnect these profiles. Minimize to tray to keep running in the background, or close all profiles before quitting.'
                              : 'You can minimize Cabin to the system tray to keep monitoring in the background, or close all running profiles first.',
                      ]
                    : [
                          `正在运行：${previewNames}${nameSuffix}。`,
                          hasProxyProfiles
                              ? '直接退出会停止内置代理服务并中断这些环境的网络连接。建议最小化到托盘保持后台运行，或先关闭全部环境后安全退出。'
                              : '您可以将主程序最小化到系统托盘继续在后台监控状态，或先安全关闭全部运行环境再退出。',
                      ];
                const parentWin =
                    this.mainWindow && !this.mainWindow.isDestroyed()
                        ? this.mainWindow
                        : undefined;
                const boxOptions = {
                    type: 'question' as const,
                    title: isEn ? 'Quit Cabin' : '退出 Cabin',
                    message: isEn
                        ? `${summary.count} browser profile${summary.count > 1 ? 's are' : ' is'} still running`
                        : `当前仍有 ${summary.count} 个浏览器环境正在运行`,
                    detail: detailLines.join('\n\n'),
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
                    this.options.onMinimizeToTray();
                    this.hide();
                    return;
                }
                if (result.response === 1) {
                    this.options.setCheckingQuit(false);
                    await this.options.onConfirmCloseAllAndQuit();
                }
            })()
                .catch((error) => {
                    log.error('退出前运行态检查失败:', error);
                })
                .finally(() => {
                    if (!this.options.isQuitReady()) {
                        this.options.setCheckingQuit(false);
                    }
                });
        });

        win.on('closed', () => {
            nativeTheme.off('updated', onNativeThemeUpdated);
            if (this.mainWindow === win) this.mainWindow = null;
        });

        return win;
    }
}
