import fs from 'fs';
import { changeUpdatePolicy, kernelUpdatePolicy, planKernelBinding, scheduleRecommended } from '../domain/kernelUpdates.js';
import { profileProxyBlocked, requireBrowserEngine, validateKernelId } from '../domain/browserControl.js';
import {
    initializeReservedProfile,
    reserveProfileDirectory,
} from '../drivers/profileDirectory.js';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import log from 'electron-log';
import {
    EnvironmentRepository,
    type ChromeEnvironment,
    type DeleteGroupOptions,
    type DeleteGroupResult,
    type FingerprintConfig,
    type RenameGroupResult,
} from '../repositories/environmentRepository.js';
import {
    SettingsManager,
    type BrowserEngineType,
} from '../repositories/settingsRepository.js';
import { clearProfileCache, inspectProfileStorage } from '../drivers/profileStorage.js';
import { browserProfilePath } from '../drivers/browserAdapter.js';
import { isProfileRunningLocally } from '../drivers/profileLock.js';
import { findSystemChromeExecutable } from '../drivers/chromeDiscovery.js';
import { validateSystemChromePath } from '../drivers/systemChromePath.js';
import { parseProxyAddress } from '../drivers/proxyProbeClient.js';
import {
    generateFingerprintConfig,
    normalizeDefaultFingerprintSettings,
    normalizeFingerprintConfig,
} from '../domain/fingerprintProfile.js';
import { buildBulkEnvironmentSpecs } from '../domain/bulkEnvironmentPolicy.js';
import { normalizeEnvironmentTags } from '../domain/environmentTags.js';
import { evaluateLaunchConsistency } from '../domain/launchGuard.js';
import { evaluateEnvironmentHealth } from '../domain/healthCheck.js';
import { resolveTimezoneForCountry } from '../domain/proxyGeo.js';
import {
    removeGroupStartupUrl,
    renameGroupStartupUrl,
} from '../domain/profileTemplatePolicy.js';
import {
    BrowserLaunchService,
    type ProxyExitInfo,
    type RunningEnvironmentRecord,
} from './browserLaunchService.js';
import { KernelManager, type KernelService } from './kernelService.js';
import type { ProxyService } from './proxyService.js';

export type {
    ChromeEnvironment,
    DeleteGroupOptions,
    DeleteGroupResult,
    FingerprintConfig,
    RenameGroupResult,
};

interface ManagedProxyRecord {
    id: string;
    name?: string;
    status?: string;
    localAddress?: string;
    exitInfo?: {
        status?: string;
        ip?: string;
        countryCode?: string;
        timezone?: string;
        latitude?: number;
        longitude?: number;
    };
}

/**
 * Environment Application Service (Layer 2).
 *
 * Orchestrates `EnvironmentRepository` (SQLite persistence), `BrowserLaunchService`
 * (process & CDP lifecycle), `SettingsRepository`, `KernelService`, and `ProxyService`.
 * Zero `electron` (`BrowserWindow` / `ipcMain`), zero raw SQLite queries.
 */
export class EnvironmentService {
    public readonly repository: EnvironmentRepository;
    public readonly launchService: BrowserLaunchService;
    private readonly environmentsDataDir: string;
    private readonly settingsManager: SettingsManager;
    private readonly kernelManager: KernelService;
    private readonly proxyManager: ProxyService;
    private activeCdpSessionCountGetter: ((id: string) => number) | null = null;

    constructor(
        proxyManager: ProxyService,
        settingsManager?: SettingsManager,
        kernelManager?: KernelService,
        options?: {
            repository?: EnvironmentRepository;
            launchService?: BrowserLaunchService;
            appDataPath?: string;
        },
    ) {
        this.proxyManager = proxyManager;
        this.settingsManager = settingsManager || new SettingsManager();
        const appDataPath =
            options?.appDataPath ||
            this.settingsManager.getSettings().dataPath;
        log.info(`App data path: ${appDataPath}`);

        this.kernelManager =
            kernelManager ||
            new KernelManager({
                getDataPath: () =>
                    this.settingsManager.getSettings().dataPath || appDataPath,
                logger: log,
            });

        this.environmentsDataDir = path.join(appDataPath, 'environments');
        if (!fs.existsSync(this.environmentsDataDir)) {
            fs.mkdirSync(this.environmentsDataDir, { recursive: true });
        }

        this.repository =
            options?.repository ||
            new EnvironmentRepository({
                appDataPath,
                proxyAddresses: this.settingsManager.proxyAddresses,
                defaultChromeExecutable: findSystemChromeExecutable(),
            });

        const manifest = this.kernelManager.readManifest();
        if (!manifest.unreadable) this.repository.pinLegacyKernels(manifest.activeKernelId);
        this.kernelManager.kernelReferences = (kernelId: string) =>
            this.repository.countKernelReferences(kernelId);

        this.launchService =
            options?.launchService ||
            new BrowserLaunchService({
                repository: this.repository,
                proxyService: this.proxyManager,
                settingsRepository: this.settingsManager,
                kernelService: this.kernelManager,
            });

        this.kernelManager.kernelInUse = (id: string) => this.launchService.isKernelInUse(id);
        log.info('EnvironmentService initialized');
    }

    public get runningProcesses(): Map<string, RunningEnvironmentRecord> {
        return this.launchService.runningProcesses;
    }

    public subscribeStatusChange(listener: () => void): () => void {
        return this.launchService.subscribeStatusChange(listener);
    }

    public stopStatusMonitoring(): void {
        this.launchService.stopStatusMonitoring();
    }

    public closeDatabase(): void {
        this.repository.close();
    }

    public getSystemChromePath(): string {
        return this.launchService.getSystemChromePath();
    }

    public listKernelOptions() {
        return this.kernelManager.listKernelOptions();
    }

    public setSystemChromePath(executablePath: unknown): void {
        const selectedPath = executablePath === ''
            ? findSystemChromeExecutable()
            : validateSystemChromePath(executablePath, {
                locale: this.settingsManager.getSettings().locale || 'en-US',
            });
        this.repository.setCachedChromePath(selectedPath);
    }

    private selectKernel(engine: BrowserEngineType, kernelId?: string): string | undefined {
        if (engine !== 'fingerprint-chromium') {
            if (kernelId !== undefined) throw new Error('系统浏览器不能绑定第三方内核');
            return undefined;
        }
        const selected = kernelId === undefined
            ? this.kernelManager.readManifest().activeKernelId
            : validateKernelId(kernelId);
        // Legacy clients can prepare a profile before installing a browser.
        // The repository stores an explicit unbound value and launch stays blocked.
        if (!selected && kernelId === undefined) return undefined;
        if (!this.kernelManager.getBoundKernel(selected)) {
            throw new Error('请先选择可用的指纹内核，或在组件设置中完成安装和核验');
        }
        return selected;
    }

    private reserveDirectory(importedId?: string) {
        return reserveProfileDirectory(this.environmentsDataDir, (directory: string) => this.repository.hasDataDir(directory), importedId);
    }

    public getActiveEnvironment(id: string): ChromeEnvironment | null {
        return this.repository.findActiveById(id, this.launchService.isRunning(id));
    }

    public setActiveCdpSessionCountGetter(
        getter: ((id: string) => number) | null,
    ): void {
        this.activeCdpSessionCountGetter = getter;
    }

    public async getAllEnvironments(): Promise<ChromeEnvironment[]> {
        try {
            const list = this.repository.findAllActive((id) =>
                this.launchService.isRunning(id),
            );
            if (!this.activeCdpSessionCountGetter) {
                return list;
            }
            return list.map((env) => ({
                ...env,
                activeCdpSessions: env.isRunning
                    ? Math.max(
                          0,
                          Number(this.activeCdpSessionCountGetter?.(env.id)) ||
                              0,
                      )
                    : 0,
            }));
        } catch (error) {
            log.error('获取所有环境失败:', error);
            throw error;
        }
    }

    public async getDeletedEnvironments(): Promise<ChromeEnvironment[]> {
        try {
            return this.repository.findAllDeleted();
        } catch (error) {
            log.error('获取已删除环境失败:', error);
            throw error;
        }
    }

    public async createEnvironment(
        name: string,
        groupName: string,
        notes = '',
        options?: {
            browserEngine?: BrowserEngineType;
            kernelId?: string;
            kernelUpdatePolicy?: ChromeEnvironment['kernelUpdatePolicy'];
            fingerprintConfig?: Partial<FingerprintConfig>;
            proxyId?: string;
            proxy?: string;
            proxyLabel?: string;
            tags?: string[];
        },
        initializeDirectory?: (directory: string) => Promise<void>,
    ): Promise<ChromeEnvironment> {
        try {
            const now = new Date().toISOString();
            const fpDefaults = normalizeDefaultFingerprintSettings(
                this.settingsManager.getSettings().fingerprint,
            );
            const requestedEngine = requireBrowserEngine(
                options?.browserEngine ?? fpDefaults.defaultEngine,
            ) as BrowserEngineType;
            const kernelId = this.selectKernel(requestedEngine, options?.kernelId);
            const { id, dataDir } = this.reserveDirectory();

            const fingerprintConfig = options?.fingerprintConfig
                ? (normalizeFingerprintConfig(
                      options.fingerprintConfig,
                      fpDefaults,
                  ) as FingerprintConfig)
                : (generateFingerprintConfig(fpDefaults) as FingerprintConfig);

            const proxyId = options?.proxyId?.trim() || undefined;
            const proxy = !proxyId
                ? options?.proxy?.trim() || undefined
                : undefined;
            const proxyLabel = !proxyId
                ? options?.proxyLabel?.trim() || undefined
                : undefined;

            const env: ChromeEnvironment = {
                id,
                name,
                groupName,
                notes,
                dataDir,
                tags: normalizeEnvironmentTags(options?.tags),
                proxy,
                proxyId,
                proxyLabel,
                browserEngine: requestedEngine,
                kernelId,
                kernelUpdatePolicy: kernelUpdatePolicy(options?.kernelUpdatePolicy ?? this.settingsManager.getSettings().defaultKernelUpdatePolicy),
                fingerprintConfig,
                createdAt: now,
                lastUsed: now,
                isRunning: false,
            };

            if (initializeDirectory) {
                await initializeReservedProfile(
                    this.environmentsDataDir,
                    env,
                    initializeDirectory,
                    this.repository,
                );
            } else {
                this.repository.insert(env);
            }
            log.info(
                `创建新环境: ${name} (${id}), 引擎=${env.browserEngine}, 指纹种子=${env.fingerprintConfig?.seed}`,
            );
            return env;
        } catch (error) {
            log.error('创建环境失败:', error);
            throw error;
        }
    }

    public async cloneEnvironment(
        sourceId: string,
        customName?: string,
    ): Promise<ChromeEnvironment> {
        try {
            const source = this.repository.findActiveById(sourceId, false);
            if (!source) {
                throw new Error('源环境不存在或已移入回收站');
            }

            const { id, dataDir } = this.reserveDirectory();

            const now = new Date().toISOString();
            const fpDefaults = normalizeDefaultFingerprintSettings(
                this.settingsManager.getSettings().fingerprint,
            );
            const freshFp = generateFingerprintConfig({
                ...fpDefaults,
                platform:
                    source.fingerprintConfig?.platform || fpDefaults.platform,
                brand: source.fingerprintConfig?.brand || fpDefaults.brand,
                spoofing:
                    source.fingerprintConfig?.spoofing || fpDefaults.spoofing,
            }) as FingerprintConfig;

            const isEn =
                this.settingsManager.getSettings().locale !== 'zh-CN';
            const name =
                customName?.trim() ||
                (isEn ? `${source.name} - Copy` : `${source.name} - 副本`);
            const cloned: ChromeEnvironment = {
                id,
                name,
                groupName: source.groupName,
                notes: source.notes || '',
                dataDir,
                tags: [...source.tags],
                proxy: source.proxy,
                proxyId: source.proxyId,
                proxyLabel: source.proxyLabel,
                userAgent: source.userAgent,
                timezone: source.timezone,
                language: source.language,
                startupUrl: source.startupUrl,
                browserEngine: source.browserEngine || 'system-chrome',
                kernelId: source.kernelId,
                kernelUpdatePolicy: source.kernelUpdatePolicy,
                fingerprintConfig: freshFp,
                createdAt: now,
                lastUsed: now,
                isRunning: false,
            };

            this.repository.insert(cloned);
            log.info(
                `克隆环境: ${source.name} -> ${cloned.name} (${cloned.id}), 新指纹种子=${cloned.fingerprintConfig?.seed}`,
            );
            return cloned;
        } catch (error) {
            log.error('克隆环境失败:', error);
            throw error;
        }
    }

    public async checkLaunchConsistency(
        id: string,
    ): Promise<ReturnType<typeof evaluateLaunchConsistency>> {
        const env = this.repository.findActiveById(
            id,
            this.launchService.isRunning(id),
        );
        if (!env) {
            throw new Error('环境不存在');
        }
        const settings = this.settingsManager.getSettings();
        const boundKernel = this.kernelManager.getBoundKernel(env.kernelId);
        const provider = boundKernel?.provider;
        const blockedProxy = profileProxyBlocked(boundKernel, env, settings.globalProxy?.enabled);
        const hasFingerprintKernel = Boolean(boundKernel);

        let managedProxy: ManagedProxyRecord | null = null;
        if (env.proxyId && this.proxyManager) {
            managedProxy =
                (this.proxyManager.list() as ManagedProxyRecord[]).find(
                    (item) => item.id === env.proxyId,
                ) || null;
        }

        let proxyAddress: string | undefined;
        if (managedProxy?.localAddress) {
            proxyAddress = managedProxy.localAddress;
        } else if (!env.proxyId) {
            if (env.proxy?.trim()) {
                proxyAddress = env.proxy.trim();
            } else if (
                settings.globalProxy?.enabled &&
                settings.globalProxy.address
            ) {
                proxyAddress = settings.globalProxy.address;
            }
        }

        let exitInfo: ProxyExitInfo | null = null;
        if (
            managedProxy?.exitInfo?.status === 'ready' &&
            managedProxy.exitInfo.ip
        ) {
            exitInfo = {
                ip: managedProxy.exitInfo.ip,
                countryCode: managedProxy.exitInfo.countryCode,
                timezone:
                    managedProxy.exitInfo.timezone ||
                    resolveTimezoneForCountry(managedProxy.exitInfo.countryCode),
                latitude: managedProxy.exitInfo.latitude,
                longitude: managedProxy.exitInfo.longitude,
            };
        }

        if (proxyAddress && !blockedProxy) {
            const parsed = parseProxyAddress(proxyAddress);
            if (parsed) {
                const cacheKey = `${parsed.protocol}//${parsed.host}:${parsed.port}`;
                const cached = this.launchService.getCachedProxyGeo(cacheKey);
                if (cached && cached.expiresAt > Date.now()) {
                    exitInfo = {
                        ...(exitInfo || {}),
                        ...cached.info,
                    };
                } else if (
                    (env.timezone?.trim() ||
                        (env.language?.trim() &&
                            env.language.trim().toLowerCase() !== 'auto')) &&
                    (!exitInfo?.timezone || !exitInfo?.countryCode)
                ) {
                    try {
                        const probed = await Promise.race([
                            env.proxyId
                                ? this.launchService.resolveManagedProxyExitInfoBeforeLaunch(
                                      env.proxyId,
                                      proxyAddress,
                                      { needTimezone: true, timeoutMs: 1800 },
                                  )
                                : this.launchService.resolveProxyExitInfoBeforeLaunch(
                                      proxyAddress,
                                      { needTimezone: true },
                                  ),
                            new Promise<null>((resolve) =>
                                setTimeout(() => resolve(null), 1800),
                            ),
                        ]);
                        if (probed) {
                            exitInfo = {
                                ...(exitInfo || {}),
                                ...probed,
                            };
                        }
                    } catch {
                        // probe timeout does not block launch
                    }
                }
            }
        }

        return evaluateLaunchConsistency({
            env,
            proxy: managedProxy,
            exitInfo,
            hasFingerprintKernel,
            provider,
            supportsProxy: boundKernel?.supportsProxy,
            globalProxyEnabled: Boolean(settings.globalProxy?.enabled),
            locale: settings.locale || 'en-US',
        });
    }

    public async inspectEnvironmentHealth(
        id: string,
    ): Promise<ReturnType<typeof evaluateEnvironmentHealth>> {
        const env = this.repository.findActiveById(
            id,
            this.launchService.isRunning(id),
        );
        if (!env) {
            throw new Error('环境不存在');
        }
        const settings = this.settingsManager.getSettings();
        const fpDefaults = normalizeDefaultFingerprintSettings(
            settings.fingerprint,
        );
        const boundKernel = this.kernelManager.getBoundKernel(env.kernelId);
        const provider = boundKernel?.provider;
        const blockedProxy = profileProxyBlocked(boundKernel, env, settings.globalProxy?.enabled);
        const hasFingerprintKernel = Boolean(boundKernel);

        let managedProxy: ManagedProxyRecord | null = null;
        let proxyAddress = '';
        if (env.proxyId && this.proxyManager) {
            managedProxy =
                (this.proxyManager.list() as ManagedProxyRecord[]).find(
                    (item) => item.id === env.proxyId,
                ) || null;
            if (managedProxy && !blockedProxy) {
                try {
                    // 健康自检可能在环境已运行时触发：绝不排除当前环境 ID，避免误判代理空闲而重建端口、切断运行中浏览器网络
                    proxyAddress =
                        await this.launchService.ensureManagedProxyReady(
                            env.proxyId,
                        );
                } catch (err) {
                    log.warn(
                        `健康自检按需启动或重建内置代理失败 (${managedProxy.name}):`,
                        err,
                    );
                }
                managedProxy =
                    (this.proxyManager.list() as ManagedProxyRecord[]).find(
                        (item) => item.id === env.proxyId,
                    ) || managedProxy;
            }
        }

        if (!proxyAddress && managedProxy?.localAddress) {
            proxyAddress = managedProxy.localAddress;
        } else if (!env.proxyId) {
            if (env.proxy?.trim()) {
                proxyAddress = env.proxy.trim();
            } else if (
                settings.globalProxy?.enabled &&
                settings.globalProxy.address
            ) {
                proxyAddress = settings.globalProxy.address;
            }
        }

        let exitInfo: ProxyExitInfo | null = null;
        if (
            managedProxy?.exitInfo?.status === 'ready' &&
            managedProxy.exitInfo.ip
        ) {
            exitInfo = {
                ip: managedProxy.exitInfo.ip,
                countryCode: managedProxy.exitInfo.countryCode,
                timezone:
                    managedProxy.exitInfo.timezone ||
                    resolveTimezoneForCountry(managedProxy.exitInfo.countryCode),
                latitude: managedProxy.exitInfo.latitude,
                longitude: managedProxy.exitInfo.longitude,
            };
        }

        if (proxyAddress && !blockedProxy && (!exitInfo?.ip || !exitInfo?.timezone)) {
            try {
                const probed = await Promise.race([
                    env.proxyId
                        ? this.launchService.resolveManagedProxyExitInfoBeforeLaunch(
                              env.proxyId,
                              proxyAddress,
                              { needTimezone: true, timeoutMs: 8000 },
                          )
                        : this.launchService.resolveProxyExitInfoBeforeLaunch(
                              proxyAddress,
                              { needTimezone: true, bypassCache: true },
                          ),
                    new Promise<null>((resolve) =>
                        setTimeout(() => resolve(null), 8000),
                    ),
                ]);
                if (probed) {
                    exitInfo = {
                        ...(exitInfo || {}),
                        ...probed,
                    };
                }
            } catch {
                // keep existing info
            }
        }

        let prefsSnapshot: Record<string, unknown> | null = null;
        try {
            const profileDir = provider ? browserProfilePath(env.dataDir, provider) : env.dataDir;
            const prefPath = path.join(profileDir, 'Default', 'Preferences');
            if (provider !== 'camoucat' &&
                (profileDir === env.dataDir || fs.lstatSync(profileDir, { throwIfNoEntry: false })?.isDirectory()) &&
                fs.existsSync(prefPath)) {
                prefsSnapshot = JSON.parse(
                    fs.readFileSync(prefPath, 'utf-8'),
                ) as Record<string, unknown>;
            }
        } catch {
            prefsSnapshot = null;
        }

        return evaluateEnvironmentHealth({
            env,
            proxy: managedProxy,
            proxyAddress,
            exitInfo,
            fpDefaults,
            hasFingerprintKernel,
            provider,
            supportsProxy: boundKernel?.supportsProxy,
            globalProxyEnabled: Boolean(settings.globalProxy?.enabled),
            prefsSnapshot,
            locale: settings.locale || 'en-US',
        });
    }

    public getRunningResourceStats() {
        return this.launchService.getRunningResourceStats();
    }

    public openUrlInEnvironment(id: string, url: string): Promise<boolean> {
        return this.launchService.openUrlInEnvironment(id, url);
    }

    public async regenerateFingerprint(id: string): Promise<ChromeEnvironment> {
        if (this.launchService.isRunning(id)) {
            throw new Error('环境正在运行，请先关闭后再重新生成指纹');
        }
        const fpDefaults = normalizeDefaultFingerprintSettings(
            this.settingsManager.getSettings().fingerprint,
        );
        const nextFp = generateFingerprintConfig(
            fpDefaults,
        ) as FingerprintConfig;
        return this.updateEnvironment(id, { fingerprintConfig: nextFp });
    }

    public launchEnvironment(
        id: string,
        options?: { background?: boolean },
    ): Promise<boolean> {
        return this.launchService.launchEnvironment(id, options);
    }

    public getAutomationConnectionInfo(id: string) {
        return this.launchService.getAutomationConnectionInfo(id);
    }

    public launchEnvironmentForAutomation(
        id: string,
        timeoutMs = 15000,
        options?: { background?: boolean },
    ) {
        return this.launchService.launchEnvironmentForAutomation(
            id,
            timeoutMs,
            options,
        );
    }

    public closeEnvironment(id: string): Promise<boolean> {
        return this.launchService.closeEnvironment(id);
    }

    public closeAllEnvironments() {
        return this.launchService.closeAllEnvironments();
    }

    public exportEnvironmentCookies(
        id: string,
        format: 'json' | 'netscape' = 'json',
    ) {
        return this.launchService.exportEnvironmentCookies(id, format);
    }

    public importEnvironmentCookies(id: string, rawText: string) {
        return this.launchService.importEnvironmentCookies(id, rawText);
    }

    public typeHumanTextInEnvironment(
        id: string,
        options: {
            text: string;
            speed?: 'careful' | 'normal' | 'fast';
            startDelaySeconds?: number;
            pressEnterAfter?: boolean;
        },
    ) {
        return this.launchService.typeHumanTextInEnvironment(id, options);
    }

    public cancelHumanTypingInEnvironment(id: string): boolean {
        return this.launchService.cancelHumanTypingInEnvironment(id);
    }

    public tileRunningWindows(workArea: {
        x: number;
        y: number;
        width: number;
        height: number;
    }) {
        return this.launchService.tileRunningWindows(workArea);
    }

    public arrangeRunningWindows(
        workArea: {
            x: number;
            y: number;
            width: number;
            height: number;
        },
        options?: {
            mode?: string;
            envIds?: string[];
            platform?: string;
        },
    ) {
        return this.launchService.arrangeRunningWindows(workArea, options);
    }

    public focusEnvironmentWindow(
        id: string,
        options?: { highlightOnly?: boolean },
    ): ReturnType<BrowserLaunchService['focusEnvironmentWindow']> {
        return this.launchService.focusEnvironmentWindow(id, options);
    }

    public async batchCreateEnvironments(input: {
        namePrefix: string;
        groupName: string;
        count: number;
        startNumber?: number;
        notes?: string;
        browserEngine?: BrowserEngineType;
        kernelId?: string;
        kernelUpdatePolicy?: ChromeEnvironment['kernelUpdatePolicy'];
        proxyMode?: 'none' | 'single' | 'sequential';
        proxyIds?: string[];
        tags?: string[];
    }): Promise<ChromeEnvironment[]> {
        const fpDefaults = normalizeDefaultFingerprintSettings(
            this.settingsManager.getSettings().fingerprint,
        );
        const requestedEngine = requireBrowserEngine(
            input.browserEngine ?? fpDefaults.defaultEngine,
        ) as BrowserEngineType;
        const kernelId = this.selectKernel(requestedEngine, input.kernelId);
        const policy = kernelUpdatePolicy(input.kernelUpdatePolicy ?? this.settingsManager.getSettings().defaultKernelUpdatePolicy);

        const specs = buildBulkEnvironmentSpecs(
            { ...input, browserEngine: requestedEngine },
            fpDefaults,
        );
        const created: ChromeEnvironment[] = [];
        const baseTime = Date.now();
        for (let i = 0; i < specs.length; i += 1) {
            const spec = specs[i];
            const { id, dataDir } = this.reserveDirectory();
            const iso = new Date(baseTime + i).toISOString();
            const env: ChromeEnvironment = {
                id,
                name: spec.name,
                groupName: spec.groupName,
                notes: spec.notes,
                dataDir,
                tags: spec.tags,
                proxyId: spec.proxyId,
                browserEngine: spec.browserEngine as BrowserEngineType,
                kernelId,
                kernelUpdatePolicy: policy,
                fingerprintConfig: spec.fingerprintConfig as FingerprintConfig,
                createdAt: iso,
                lastUsed: iso,
                isRunning: false,
            };
            this.repository.insert(env);
            created.push(env);
        }
        log.info(
            `批量创建环境完成: 数量=${created.length}, 分组=${input.groupName}`,
        );
        return created;
    }

    public async batchActionEnvironments(input: {
        ids: string[];
        action: 'moveGroup' | 'bindProxy' | 'addTags' | 'delete';
        groupName?: string;
        proxyId?: string;
        tags?: string[];
    }): Promise<{ succeededCount: number; skippedRunningCount: number }> {
        const uniqueIds = Array.from(
            new Set(
                (Array.isArray(input.ids) ? input.ids : [])
                    .map((id) => (typeof id === 'string' ? id.trim() : ''))
                    .filter(Boolean),
            ),
        );
        if (uniqueIds.length === 0) {
            return { succeededCount: 0, skippedRunningCount: 0 };
        }
        const fpDefaults = normalizeDefaultFingerprintSettings(
            this.settingsManager.getSettings().fingerprint,
        );
        let succeededCount = 0;
        let skippedRunningCount = 0;

        for (const id of uniqueIds) {
            const existing = this.repository.findActiveById(
                id,
                this.launchService.isRunning(id),
            );
            if (!existing) continue;

            if (input.action === 'delete') {
                const deleted = await this.deleteEnvironment(id);
                if (deleted) succeededCount += 1;
                continue;
            }

            if (input.action === 'moveGroup') {
                const targetGroup = input.groupName?.trim();
                if (!targetGroup) throw new Error('请选择目标分组');
                this.repository.update(
                    id,
                    { groupName: targetGroup },
                    fpDefaults,
                    this.launchService.isRunning(id),
                );
                succeededCount += 1;
                continue;
            }

            if (input.action === 'bindProxy') {
                if (this.launchService.isRunningOrLaunching(id)) {
                    skippedRunningCount += 1;
                    continue;
                }
                const nextProxyId = input.proxyId?.trim() || undefined;
                this.repository.update(
                    id,
                    {
                        proxyId: nextProxyId ?? (null as unknown as string),
                        proxy: null as unknown as string,
                        proxyLabel: null as unknown as string,
                    },
                    fpDefaults,
                    false,
                );
                succeededCount += 1;
                continue;
            }

            if (input.action === 'addTags') {
                const merged = normalizeEnvironmentTags([
                    ...(existing.tags || []),
                    ...(Array.isArray(input.tags) ? input.tags : []),
                ]);
                this.repository.update(
                    id,
                    { tags: merged },
                    fpDefaults,
                    this.launchService.isRunning(id),
                );
                succeededCount += 1;
            }
        }
        return { succeededCount, skippedRunningCount };
    }

    public importEnvironmentsFromBackup(
        envs: Array<Partial<ChromeEnvironment>>,
    ): { restoredCount: number; skippedCount: number } {
        if (!Array.isArray(envs) || envs.length === 0) {
            return { restoredCount: 0, skippedCount: 0 };
        }
        const fpDefaults = normalizeDefaultFingerprintSettings(
            this.settingsManager.getSettings().fingerprint,
        );
        let restoredCount = 0;
        let skippedCount = 0;

        const reserved: string[] = [];
        try {
            this.repository.transaction(() => {
                for (const raw of envs) {
                    const id =
                        typeof raw?.id === 'string' && raw.id.trim()
                            ? raw.id.trim()
                            : uuidv4();
                    if (this.repository.findAnyById(id, false)) {
                        skippedCount += 1;
                        continue;
                    }
                    const name =
                        typeof raw?.name === 'string' && raw.name.trim()
                            ? raw.name.trim()
                            : `Profile ${id.substring(0, 6)}`;
                    const groupName =
                        typeof raw?.groupName === 'string' && raw.groupName.trim()
                            ? raw.groupName.trim()
                            : '默认分组';
                    const { dataDir } = this.reserveDirectory(id);
                    reserved.push(dataDir);
                    const now = new Date().toISOString();
                    const env: ChromeEnvironment = {
                        id,
                        name,
                        groupName,
                        notes: typeof raw?.notes === 'string' ? raw.notes : '',
                        dataDir,
                        tags: normalizeEnvironmentTags(raw?.tags),
                        proxy: typeof raw?.proxy === 'string' ? raw.proxy : undefined,
                        proxyId:
                            typeof raw?.proxyId === 'string' ? raw.proxyId : undefined,
                        proxyLabel:
                            typeof raw?.proxyLabel === 'string'
                                ? raw.proxyLabel
                                : undefined,
                        userAgent:
                            typeof raw?.userAgent === 'string'
                                ? raw.userAgent
                                : undefined,
                        timezone:
                            typeof raw?.timezone === 'string'
                                ? raw.timezone
                                : undefined,
                        language:
                            typeof raw?.language === 'string'
                                ? raw.language
                                : undefined,
                        startupUrl:
                            typeof raw?.startupUrl === 'string'
                                ? raw.startupUrl
                                : undefined,
                        browserEngine: requireBrowserEngine(
                            raw?.browserEngine || fpDefaults.defaultEngine,
                        ) as BrowserEngineType,
                        // Missing packages stay pinned on restore. Backup data cannot grant trust.
                        kernelId: raw.kernelId ? validateKernelId(raw.kernelId) : undefined,
                        kernelUpdatePolicy: kernelUpdatePolicy(raw.kernelUpdatePolicy),
                        fingerprintConfig: normalizeFingerprintConfig(
                            raw?.fingerprintConfig,
                            fpDefaults,
                        ) as FingerprintConfig,
                        createdAt:
                            typeof raw?.createdAt === 'string' ? raw.createdAt : now,
                        lastUsed:
                            typeof raw?.lastUsed === 'string' ? raw.lastUsed : now,
                        isRunning: false,
                    };
                    this.repository.insert(env);
                    restoredCount += 1;
                }
            });
        } catch (error) {
            for (const directory of reserved) {
                // rmdir only accepts empty directories reserved by this transaction.
                try { fs.rmdirSync(directory); } catch { log.warn('Could not release an empty restore directory'); }
            }
            throw error;
        }
        return { restoredCount, skippedCount };
    }

    public checkDatabaseIntegrity(): string {
        return this.repository.checkIntegrity();
    }

    public getRunningEnvironmentSummary(): {
        count: number;
        ids: string[];
        names: string[];
    } {
        const ids = this.launchService.getRunningIds();
        if (ids.length === 0) {
            return { count: 0, ids: [], names: [] };
        }
        const nameMap = this.repository.findNamesByIds(ids);
        const names = ids.map((id) => nameMap.get(id) || id.substring(0, 8));
        return { count: ids.length, ids, names };
    }

    public getEnvironmentDataDir(id: string): string {
        return this.repository.findDataDirById(id);
    }

    public async getEnvironmentStorageStats(id: string): Promise<{
        exists: boolean;
        totalBytes: number;
        cacheBytes: number;
    }> {
        const dataDir = this.getEnvironmentDataDir(id);
        return inspectProfileStorage(dataDir);
    }

    public async clearEnvironmentCache(id: string): Promise<{
        freedBytes: number;
        removedCount: number;
        afterTotalBytes: number;
        afterCacheBytes: number;
    }> {
        const dataDir = this.getEnvironmentDataDir(id);
        if (this.launchService.isRunningOrLaunching(id) || this.repository.getKernelState(id).operation) {
            throw new Error('环境正在启动、恢复或运行，请先关闭浏览器并完成恢复后再清理缓存');
        }
        const local = await isProfileRunningLocally(dataDir);
        if (local.running) {
            throw new Error('检测到该环境浏览器仍在运行，请先关闭后再清理缓存');
        }
        const result = await clearProfileCache(dataDir);
        log.info(
            `已清理环境缓存 (${id.substring(0, 8)}): 释放 ${result.freedBytes} 字节，清理目录数=${result.removedCount}`,
        );
        return result;
    }

    public async deleteEnvironment(id: string): Promise<boolean> {
        try {
            if (this.launchService.isTransitioning(id)) throw new Error('环境正在启动或恢复中，请稍后删除');
            if (this.launchService.isRunning(id)) {
                await this.closeEnvironment(id);
            }
            if (this.launchService.isTransitioning(id)) throw new Error('环境正在启动或恢复中，请稍后删除');
            const res = this.repository.softDelete(id);
            if (!res.deleted) {
                log.error(`尝试删除不存在或已删除的环境: ${id}`);
                return false;
            }
            log.info(`软删除Chrome环境: ${res.name} (${id})`);
            return true;
        } catch (error) {
            log.error('软删除环境失败:', error);
            throw error;
        }
    }

    public async restoreEnvironment(id: string): Promise<boolean> {
        try {
            const res = this.repository.restore(id);
            if (!res.restored) {
                log.error(`尝试恢复不存在或未删除的环境: ${id}`);
                return false;
            }
            log.info(`恢复Chrome环境: ${res.name} (${id})`);
            return true;
        } catch (error) {
            log.error('恢复环境失败:', error);
            throw error;
        }
    }

    public async permanentlyDeleteEnvironment(id: string): Promise<boolean> {
        try {
            const target = this.repository.findAnyById(id);
            if (!target || !target.deletedAt) {
                log.error(`尝试永久删除不存在或未删除的环境: ${id}`);
                return false;
            }
            if (fs.existsSync(target.dataDir)) {
                await this.launchService.ensureProfileDirectoryUnlocked?.(
                    id,
                    target.dataDir,
                    target.name,
                );
                await fs.promises.rm(target.dataDir, {
                    recursive: true,
                    force: true,
                    maxRetries: 10,
                    retryDelay: 200,
                });
            }
            const env = this.repository.hardDeleteDeleted(id);
            if (!env) {
                return false;
            }
            log.info(`永久删除Chrome环境: ${env.name} (${id})`);
            return true;
        } catch (error) {
            log.error('永久删除环境失败:', error);
            throw error;
        }
    }

    public async cleanupTrash(): Promise<number> {
        try {
            const thirtyDaysAgo = new Date();
            thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
            const cutoffDate = thirtyDaysAgo.toISOString();

            const envs = this.repository.purgeDeletedBefore(cutoffDate);
            let cleanedCount = 0;
            for (const env of envs) {
                if (fs.existsSync(env.dataDir)) {
                    await this.launchService.ensureProfileDirectoryUnlocked?.(
                        env.id,
                        env.dataDir,
                        env.name,
                    );
                    await fs.promises.rm(env.dataDir, {
                        recursive: true,
                        force: true,
                        maxRetries: 10,
                        retryDelay: 200,
                    });
                }
                cleanedCount += 1;
            }
            log.info(`清理回收站: 删除了 ${cleanedCount} 个过期环境`);
            return cleanedCount;
        } catch (error) {
            log.error('清理回收站失败:', error);
            throw error;
        }
    }

    public async manageKernelUpdates(input: {
        ids: string[];
        action: 'policy' | 'schedule' | 'cancel' | 'rollback' | 'discard';
        policy?: ChromeEnvironment['kernelUpdatePolicy'];
        expected?: { from: string; to: string; at: string };
    }): Promise<{ changed: number; skipped: number }> {
        const { ids, action, expected } = input;
        if (action === 'rollback' || action === 'discard') {
            if (ids.length !== 1 || !expected) throw new Error('请单独确认恢复点');
            await this.launchService.manageKernelSnapshot(ids[0], action, expected);
            return { changed: 1, skipped: 0 };
        }
        const releases = action === 'schedule' ? this.kernelManager.getManagedReleases() : [];
        const installed = action === 'schedule' ? this.kernelManager.readManifest().kernels : [];
        return this.repository.transaction(() => {
            let changed = 0;
            for (const id of ids) {
                const profile = this.repository.findActiveById(id);
                if (!profile?.kernelId || profile.recoveryRequired || this.launchService.isRunningOrLaunching(id)) continue;
                const state = this.repository.getKernelState(id);
                let next;
                if (action === 'policy' && input.policy) {
                    next = changeUpdatePolicy(state, input.policy);
                } else if (action === 'cancel' && state.pending) {
                    const target = this.kernelManager.getReleaseForKernel(this.kernelManager.getKernel(state.pending));
                    next = { ...state, deferred: target?.id || state.pending, pending: undefined };
                } else if (action === 'schedule') {
                    const record = installed.find((item: { id: string }) => item.id === profile.kernelId);
                    const current = this.kernelManager.getReleaseForKernel(record, releases);
                    next = scheduleRecommended(state, current, releases);
                    if (next) {
                        const targetId = next.pending;
                        const target = releases.find((item: { id: string }) => item.id === targetId);
                        if (!target) continue;
                        next.pending = this.kernelManager.preferredInstallation(target, installed);
                    }
                }
                if (!next) continue;
                this.repository.commitKernelState(id, profile.kernelId, next, profile.kernelId,
                    action === 'policy' ? input.policy : undefined);
                changed++;
            }
            return { changed, skipped: ids.length - changed };
        });
    }

    public async updateEnvironment(
        id: string,
        data: Partial<ChromeEnvironment>,
    ): Promise<ChromeEnvironment> {
        try {
            const fpDefaults = normalizeDefaultFingerprintSettings(
                this.settingsManager.getSettings().fingerprint,
            );
            if (this.launchService.isTransitioning(id)) throw new Error('环境正在启动或恢复中，请稍后再编辑');
            if (('proxyId' in data || 'proxy' in data) && this.launchService.isRunningOrLaunching(id)) {
                const current = this.repository.findActiveById(id, true);
                const bound = current && this.kernelManager.getBoundKernel(current.kernelId);
                if (bound && profileProxyBlocked(bound, data)) {
                    throw new Error('运行中的内核不支持代理，请先关闭环境并切换内核');
                }
            }
            let nextState;
            if ('browserEngine' in data || 'kernelId' in data || 'kernelUpdatePolicy' in data) {
                const current = this.repository.findActiveById(id, this.launchService.isRunning(id));
                if (!current) throw new Error('环境不存在');
                if (data.kernelUpdatePolicy !== undefined && data.kernelUpdatePolicy !== current.kernelUpdatePolicy) {
                    nextState = changeUpdatePolicy(this.repository.getKernelState(id), data.kernelUpdatePolicy);
                }
                const engine = data.browserEngine ?? current.browserEngine ?? 'system-chrome';
                if (engine !== current.browserEngine ||
                    ('kernelId' in data && data.kernelId !== current.kernelId)) {
                    if (this.launchService.isRunningOrLaunching(id)) {
                        throw new Error('请先关闭正在运行或启动中的环境，再切换内核');
                    }
                    const selected = this.selectKernel(engine, data.kernelId);
                    const plan = planKernelBinding(nextState || this.repository.getKernelState(id),
                        this.kernelManager.describeBinding(current.kernelId),
                        this.kernelManager.describeBinding(selected), selected);
                    if (plan.staged && !this.kernelManager.browserCatalog.snapshot().canInstall) {
                        throw new Error('请先更新有效的浏览器版本清单');
                    }
                    nextState = plan.state;
                    data = { ...data, kernelId: plan.staged ? current.kernelId : selected };
                }
            }
            const updated = this.repository.update(
                id,
                data,
                fpDefaults,
                this.launchService.isRunning(id),
                nextState,
            );
            log.info(`更新Chrome环境: ${updated.name} (${id})`);
            return updated;
        } catch (error) {
            log.error('更新环境失败:', error);
            throw error;
        }
    }

    public async getProxyBindings(): Promise<
        Array<{ id: string; proxyId?: string; isRunning: boolean }>
    > {
        const rows = this.repository.findAllProxyRows();
        return Promise.all(
            rows.map(async (row) => {
                if (this.launchService.isRunning(row.id)) {
                    return { id: row.id, proxyId: row.proxyId, isRunning: true };
                }
                const local = row.dataDir
                    ? await isProfileRunningLocally(row.dataDir)
                    : { running: false };
                return {
                    id: row.id,
                    proxyId: row.proxyId,
                    isRunning: local.running,
                };
            }),
        );
    }

    public async renameGroup(
        oldName: string,
        newName: string,
    ): Promise<RenameGroupResult> {
        try {
            const result = this.repository.renameGroup(oldName, newName);
            log.info(
                `重命名分组: ${result.oldName} -> ${result.newName}, 影响环境数=${result.affectedCount}`,
            );
            try {
                const currentSettings = this.settingsManager.getSettings();
                const migrated = renameGroupStartupUrl(
                    currentSettings.groupStartupUrls,
                    result.oldName,
                    result.newName,
                );
                if (migrated.changed) {
                    await this.settingsManager.saveSettings({
                        dataPath: currentSettings.dataPath,
                        groupStartupUrls: migrated.next,
                    });
                }
            } catch (syncError) {
                log.warn('同步分组启动页配置失败:', syncError);
            }
            return result;
        } catch (error) {
            log.error('重命名分组失败:', error);
            throw error;
        }
    }

    public async deleteGroup(
        groupName: string,
        options?: DeleteGroupOptions,
    ): Promise<DeleteGroupResult> {
        try {
            const result = await this.repository.deleteGroup(
                groupName,
                options,
                async (envId: string) => {
                    if (this.launchService.isTransitioning(envId)) throw new Error('分组内有环境正在启动或恢复');
                    if (this.launchService.isRunning(envId)) {
                        await this.closeEnvironment(envId);
                    }
                },
            );
            log.info(
                `删除分组: ${result.groupName}, 方式=${result.action}, 影响环境数=${result.affectedCount}` +
                    (result.targetGroup
                        ? `, 目标分组=${result.targetGroup}`
                        : ''),
            );
            try {
                const currentSettings = this.settingsManager.getSettings();
                const cleaned = removeGroupStartupUrl(
                    currentSettings.groupStartupUrls,
                    result.groupName,
                );
                if (cleaned.changed) {
                    await this.settingsManager.saveSettings({
                        dataPath: currentSettings.dataPath,
                        groupStartupUrls: cleaned.next,
                    });
                }
            } catch (syncError) {
                log.warn('清理已删除分组启动页配置失败:', syncError);
            }
            return result;
        } catch (error) {
            log.error('删除分组失败:', error);
            throw error;
        }
    }

    public async deleteEmptyGroup(groupName: string): Promise<boolean> {
        return this.repository.isGroupEmpty(groupName);
    }

    public async getEmptyGroups(): Promise<string[]> {
        return this.repository.getEmptyGroups();
    }
}

export { EnvironmentService as ChromeManager };
