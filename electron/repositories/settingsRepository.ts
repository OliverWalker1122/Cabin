import path from 'path';
import fs from 'fs';
import Store from 'electron-store';
import log from 'electron-log';
import { app, safeStorage } from 'electron';
import { kernelUpdatePolicy } from '../domain/kernelUpdates.js';
import { normalizeThemePalette } from '../domain/themePalette.js';
import { createProxyAddressStorage } from './proxyAddressStorage.js';
import {
    DEFAULT_FINGERPRINT_SETTINGS,
    normalizeDefaultFingerprintSettings,
} from '../domain/fingerprintProfile.js';
import {
    normalizeBookmarkTemplates,
    normalizeExtensionTemplates,
    normalizeGroupStartupUrls,
} from '../domain/profileTemplatePolicy.js';

export interface BookmarkTemplate {
    id: string;
    name: string;
    url: string;
    folder?: string;
}

export interface ExtensionTemplate {
    id: string;
    name: string;
    path: string;
    enabled: boolean;
}

// 应用设置接口
export type ThemeMode = 'system' | 'light' | 'dark';
export type AppLocale = 'zh-CN' | 'en-US';
export type BrowserEngineType = 'system-chrome' | 'fingerprint-chromium';
export type FingerprintPlatform = 'windows' | 'macos' | 'linux';
export type FingerprintBrand = 'Chrome' | 'Edge' | 'Opera' | 'Vivaldi';

export interface FingerprintSpoofingOptions {
    canvas: boolean;
    audio: boolean;
    font: boolean;
    clientrects: boolean;
    gpu: boolean;
}

export interface DefaultFingerprintSettings {
    defaultEngine: BrowserEngineType;
    platform: FingerprintPlatform;
    brand: FingerprintBrand;
    autoMatchTimezone: boolean;
    autoMatchLanguage?: boolean;
    autoMatchGeolocation?: boolean;
    defaultLanguage: string;
    spoofing: FingerprintSpoofingOptions;
}

export interface AppSettings {
    dataPath: string;
    globalProxy?: {
        enabled: boolean;
        address: string;
    };
    startupUrl?: string;
    theme?: ThemeMode;
    palette?: 'neutral' | 'cabin' | 'professional';
    locale?: AppLocale;
    memorySaverMode?: boolean;
    showAiCursor?: boolean;
    bookmarkTemplates?: BookmarkTemplate[];
    extensionTemplates?: ExtensionTemplate[];
    inlineVaultFill?: boolean;
    autoCheckKernelCatalog?: boolean;
    defaultKernelUpdatePolicy?: 'auto' | 'notify' | 'pinned';
    allowExtensionsOnFingerprintKernel?: boolean;
    requireHealthCheckOnLaunch?: boolean;
    initialSetupCompleted?: boolean;
    groupStartupUrls?: Record<string, string>;
    fingerprint?: DefaultFingerprintSettings;
}

// 设置管理器类
export class SettingsManager {
    private store: Store<AppSettings>;
    readonly proxyAddresses: ReturnType<typeof createProxyAddressStorage>;

    constructor(options: {
        directory?: string;
        proxyAddresses?: ReturnType<typeof createProxyAddressStorage>;
    } = {}) {
        const hadSettings = fs.existsSync(path.join(options.directory || app.getPath('userData'), 'app-settings.json'));
        this.proxyAddresses = options.proxyAddresses ?? createProxyAddressStorage(safeStorage);
        this.store = new Store<AppSettings>({
            name: 'app-settings',
            cwd: options.directory,
            schema: {
                dataPath: {
                    type: 'string',
                    default: app.getPath('userData'),
                },
                globalProxy: {
                    type: 'object',
                    properties: {
                        enabled: {
                            type: 'boolean',
                            default: false,
                        },
                        address: {
                            type: 'string',
                            default: '',
                        },
                    },
                    default: {
                        enabled: false,
                        address: '',
                    },
                },
                startupUrl: {
                    type: 'string',
                    default: '',
                },
                theme: {
                    type: 'string',
                    enum: ['system', 'light', 'dark'],
                    default: 'system',
                },
                palette: {
                    type: 'string',
                    // Accept legacy values so settings files stay readable after upgrading.
                    enum: ['neutral', 'cabin', 'professional', 'blue', 'sage'],
                    default: 'cabin',
                },
                locale: {
                    type: 'string',
                    enum: ['zh-CN', 'en-US'],
                    default: 'en-US',
                },
                memorySaverMode: {
                    type: 'boolean',
                    default: false,
                },
                showAiCursor: {
                    type: 'boolean',
                    default: true,
                },
                bookmarkTemplates: {
                    type: 'array',
                    default: [],
                },
                extensionTemplates: {
                    type: 'array',
                    default: [],
                },
                inlineVaultFill: {
                    type: 'boolean',
                    default: false,
                },
                autoCheckKernelCatalog: { type: 'boolean', default: false },
                defaultKernelUpdatePolicy: {
                    type: 'string',
                    enum: ['notify', 'auto', 'pinned'],
                    default: 'notify',
                },
                allowExtensionsOnFingerprintKernel: {
                    type: 'boolean',
                    default: false,
                },
                requireHealthCheckOnLaunch: {
                    type: 'boolean',
                    default: true,
                },
                initialSetupCompleted: {
                    type: 'boolean',
                    default: hadSettings,
                },
                groupStartupUrls: {
                    type: 'object',
                    default: {},
                },
                fingerprint: {
                    type: 'object',
                    default:
                        DEFAULT_FINGERPRINT_SETTINGS as DefaultFingerprintSettings,
                },
            },
        });

        log.info('SettingsManager initialized');
    }

    // 获取应用设置
    public getAppearance(): Required<Pick<AppSettings, 'theme' | 'palette'>> {
        return {
            theme: this.store.get('theme') || 'system',
            palette: normalizeThemePalette(this.store.get('palette')) ?? 'cabin',
        };
    }

    // Field focus needs only this opt-in, not the proxy or other settings.
    public inlineFillEnabled(): boolean {
        return this.store.get('inlineVaultFill') === true;
    }

    public aiCursorEnabled(): boolean {
        return this.store.get('showAiCursor') !== false;
    }

    public getSettings(): AppSettings {
        try {
            const storedProxy = this.store.get('globalProxy');
            const addresses = this.proxyAddresses;
            return {
                dataPath: this.store.get('dataPath'),
                globalProxy: storedProxy && {
                    enabled: storedProxy.enabled,
                    get address() { return addresses.open('global', storedProxy.address); },
                },
                startupUrl: this.store.get('startupUrl'),
                ...this.getAppearance(),
                locale:
                    this.store.get('locale') === 'zh-CN' ? 'zh-CN' : 'en-US',
                memorySaverMode: Boolean(this.store.get('memorySaverMode')),
                showAiCursor: this.aiCursorEnabled(),
                bookmarkTemplates: normalizeBookmarkTemplates(
                    this.store.get('bookmarkTemplates'),
                ) as BookmarkTemplate[],
                extensionTemplates: normalizeExtensionTemplates(
                    this.store.get('extensionTemplates'),
                ) as ExtensionTemplate[],
                inlineVaultFill: Boolean(this.store.get('inlineVaultFill')),
                autoCheckKernelCatalog: this.store.get('autoCheckKernelCatalog') === true,
                defaultKernelUpdatePolicy: kernelUpdatePolicy(this.store.get('defaultKernelUpdatePolicy')),
                allowExtensionsOnFingerprintKernel: Boolean(
                    this.store.get('allowExtensionsOnFingerprintKernel'),
                ),
                requireHealthCheckOnLaunch: Boolean(
                    this.store.get('requireHealthCheckOnLaunch'),
                ),
                initialSetupCompleted: Boolean(this.store.get('initialSetupCompleted')),
                groupStartupUrls: normalizeGroupStartupUrls(
                    this.store.get('groupStartupUrls'),
                ) as Record<string, string>,
                fingerprint: normalizeDefaultFingerprintSettings(
                    this.store.get('fingerprint'),
                ) as DefaultFingerprintSettings,
            };
        } catch (error) {
            log.error('获取设置失败:', error);
            // 返回默认设置
            return {
                dataPath: app.getPath('userData'),
                globalProxy: {
                    enabled: false,
                    address: '',
                },
                startupUrl: '',
                theme: 'system',
                requireHealthCheckOnLaunch: true,
                initialSetupCompleted: false,
                fingerprint: normalizeDefaultFingerprintSettings(
                    undefined,
                ) as DefaultFingerprintSettings,
            };
        }
    }

    // 保存应用设置
    public async saveSettings(settings: AppSettings): Promise<boolean> {
        try {
            // 验证路径是否有效
            if (!settings.dataPath || !this.isValidPath(settings.dataPath)) {
                log.error('无效的路径:', settings.dataPath);
                return false;
            }

            // 确保文件夹存在
            if (!fs.existsSync(settings.dataPath)) {
                fs.mkdirSync(settings.dataPath, { recursive: true });
            }

            this.assertRestoreTargetWritable(settings.dataPath);

            // Persist once so a failed encryption or a failed disk write leaves the prior settings intact.
            const previousDataPath =
                this.store.get('dataPath') || app.getPath('userData');
            const next: Partial<AppSettings> = { dataPath: settings.dataPath };
            if (settings.globalProxy !== undefined) {
                next.globalProxy = {
                    enabled: settings.globalProxy.enabled,
                    address: this.proxyAddresses.seal('global', settings.globalProxy.address),
                };
            }
            if (typeof settings.autoCheckKernelCatalog === 'boolean') {
                next.autoCheckKernelCatalog = settings.autoCheckKernelCatalog;
            }
            if (settings.defaultKernelUpdatePolicy !== undefined) {
                next.defaultKernelUpdatePolicy = kernelUpdatePolicy(settings.defaultKernelUpdatePolicy);
            }
            if (settings.startupUrl !== undefined) next.startupUrl = settings.startupUrl;
            if (['system', 'light', 'dark'].includes(settings.theme || '')) next.theme = settings.theme;
            const palette = normalizeThemePalette(settings.palette);
            if (palette) next.palette = palette;
            if (settings.locale === 'zh-CN' || settings.locale === 'en-US') next.locale = settings.locale;
            for (const key of ['memorySaverMode', 'showAiCursor', 'inlineVaultFill', 'allowExtensionsOnFingerprintKernel', 'requireHealthCheckOnLaunch', 'initialSetupCompleted'] as const) {
                if (typeof settings[key] === 'boolean') next[key] = settings[key];
            }
            if (
                next.initialSetupCompleted === undefined &&
                this.store.get('initialSetupCompleted') === false
            ) {
                next.initialSetupCompleted = false;
            }
            if (settings.bookmarkTemplates !== undefined) next.bookmarkTemplates = normalizeBookmarkTemplates(settings.bookmarkTemplates);
            if (settings.extensionTemplates !== undefined) next.extensionTemplates = normalizeExtensionTemplates(settings.extensionTemplates);
            if (settings.groupStartupUrls !== undefined) next.groupStartupUrls = normalizeGroupStartupUrls(settings.groupStartupUrls);
            if (settings.fingerprint !== undefined) next.fingerprint = normalizeDefaultFingerprintSettings(settings.fingerprint) as DefaultFingerprintSettings;
            this.store.set(next);

            // 仅在数据路径相对上次保存真正变化时记录迁移日志
            if (settings.dataPath !== previousDataPath) {
                log.info(
                    `数据路径已更改: ${previousDataPath} -> ${settings.dataPath}`,
                );
            }

            log.info('设置已保存');
            return true;
        } catch (error) {
            log.error('保存设置失败:', error);
            return false;
        }
    }

    public assertRestoreTargetWritable(dataPath: string): void {
        if (!this.isValidPath(dataPath) || !fs.statSync(dataPath).isDirectory()) {
            throw new Error('Invalid settings directory');
        }
        fs.accessSync(dataPath, fs.constants.W_OK);
        fs.accessSync(path.dirname(this.store.path), fs.constants.W_OK);
    }

    // 检查路径是否有效
    private isValidPath(pathStr: string): boolean {
        try {
            // 检查路径是否绝对路径
            if (!path.isAbsolute(pathStr)) {
                log.error('路径不是绝对路径:', pathStr);
                return false;
            }

            // 检查路径是否包含非法字符 - Windows平台的特殊检查
            if (process.platform === 'win32') {
                const pathParts = pathStr.split(path.sep).filter(Boolean);
                const invalidChars = /[<>"|?*]/;

                for (const part of pathParts) {
                    if (invalidChars.test(part)) {
                        log.error('路径包含非法字符:', part);
                        return false;
                    }
                }

                const drivePattern = /^[A-Za-z]:$/;
                if (pathParts.length > 0 && !drivePattern.test(pathParts[0])) {
                    if (!pathStr.startsWith('\\\\')) {
                        log.error(
                            'Windows路径必须以有效的盘符开头:',
                            pathParts[0],
                        );
                        return false;
                    }
                }
            }

            return true;
        } catch (error) {
            log.error('验证路径失败:', error);
            return false;
        }
    }
}

export { SettingsManager as SettingsRepository };
