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

export interface FingerprintConfig {
    seed: number;
    platform: FingerprintPlatform;
    platformVersion: string;
    brand: FingerprintBrand;
    hardwareConcurrency: number;
    windowSize: {
        width: number;
        height: number;
    };
    spoofing: FingerprintSpoofingOptions;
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

export type KernelUpdatePolicy = 'notify' | 'auto' | 'pinned';

export type KernelProfileAction = { ids: string[] } & (
    | { action: 'policy'; policy: KernelUpdatePolicy }
    | { action: 'schedule' | 'cancel' }
    | { action: 'rollback' | 'discard'; confirmed: true; expected: { from: string; to: string; at: string } }
);

export interface InstalledKernel {
    revoked?: boolean;
    upgradeId?: string;
    replacementId?: string;
    revision?: string;
    provider?: string;
    repository?: string;
    tag?: string;
    selectable: boolean;
    missing?: boolean;
    integrityFailed?: boolean;
    references: number;
    review: 'legacy' | 'preview' | 'approved' | 'unverified';
    family?: 'chromium' | 'gecko';
    protocol?: 'cdp' | 'juggler' | 'bidi';
    supportsCdp?: boolean;
    supportsProxy?: boolean;
    supportsCores?: boolean;
    separateProfile?: boolean;
    provenanceVerified?: boolean;
    id: string;
    kind: 'fingerprint-chromium';
    name: string;
    version: string;
    chromeMajor?: number;
    installDir: string;
    executablePath: string;
    source: 'github-release' | 'local-import';
    sourceUrl?: string;
    sourceTagUrl?: string;
    sourceAuditable: boolean;
    checksumVerified?: boolean;
    archiveSha256?: string;
    executableSha256: string;
    sizeBytes?: number;
    installedAt: string;
}

export interface InstalledSingboxCore {
    id: string;
    kind: 'sing-box';
    name: string;
    version: string;
    installDir: string;
    executablePath: string;
    source: 'github-release' | 'local-import';
    sourceUrl?: string;
    releaseUrl?: string;
    checksumVerified?: boolean;
    archiveSha256?: string;
    executableSha256: string;
    sizeBytes?: number;
    installedAt: string;
}

export interface KernelReleaseInfo {
    revoked?: boolean;
    revision?: string;
    tag: string;
    repository: string;
    id: string;
    provider: string;
    review: 'legacy' | 'candidate' | 'preview' | 'approved';
    family: 'chromium' | 'gecko';
    supportsCdp: boolean;
    supportsProxy: boolean;
    supportsCores: boolean;
    separateProfile: boolean;
    protocol: 'cdp' | 'bidi' | 'juggler';
    testedProtocols?: string[];
    provenanceVerified: boolean;
    patchesUrl: string;
    attestationUrl?: string;
    version: string;
    chromeMajor?: number;
    name: string;
    publishedAt?: string;
    sourceAuditable: boolean;
    sourceTagUrl?: string;
    assetName: string;
    downloadUrl: string;
    sha256?: string;
    sizeBytes?: number;
    recommended?: boolean;
}

export interface SingboxReleaseInfo {
    version: string;
    name: string;
    publishedAt?: string;
    assetName: string;
    downloadUrl: string;
    releaseUrl?: string;
    sha256: string;
    sizeBytes?: number;
    recommended?: boolean;
}

export interface KernelDownloadProgress {
    target?: 'fingerprint-chromium' | 'sing-box';
    version: string;
    stage: 'downloading' | 'extracting' | 'verifying' | 'done' | 'error';
    percent: number;
    receivedBytes?: number;
    totalBytes?: number;
    message?: string;
}

export interface KernelUpdateSummary {
    policyMode: 'curated-manifest';
    manifestVersion: number;
    fingerprint: {
        hasUpdate: boolean;
        currentVersion: string | null;
        recommendedVersion: string | null;
        recommendedChromeMajor: number | null;
        installedCount: number;
    };
    singbox: {
        hasUpdate: boolean;
        currentVersion: string | null;
        recommendedVersion: string | null;
        installedCount: number;
    };
    hasAnyUpdate: boolean;
    updateCount: number;
}

export type KernelOpenDirTarget =
    | 'kernels'
    | 'sing-box'
    | 'fingerprint-chromium'
    | 'system-chrome';

export interface KernelStatus {
    catalog?: {
        source: 'bundled' | 'verified' | 'expired' | 'invalid';
        sequence?: number;
        issuedAt?: string;
        expiresAt?: string;
        checkFailed?: boolean;
    };
    manifestUnreadable?: boolean;
    kernelsDir: string;
    activeKernelId: string | null;
    installedKernels: InstalledKernel[];
    availableReleases: KernelReleaseInfo[];
    candidates?: KernelReleaseInfo[];
    systemChromePath: string;
    systemChromeAvailable: boolean;
    downloading: {
        version: string;
        stage: string;
        percent: number;
    } | null;
    singboxDir?: string;
    activeSingboxId?: string | null;
    installedSingbox?: InstalledSingboxCore[];
    availableSingboxReleases?: SingboxReleaseInfo[];
    downloadingSingbox?: {
        version: string;
        stage: string;
        percent: number;
    } | null;
    updateSummary?: KernelUpdateSummary;
}

// Chrome环境接口
export interface ChromeEnvironment {
    id: string;
    name: string;
    groupName: string;
    notes: string;
    dataDir: string;
    tags: string[];
    proxy?: string;
    proxyId?: string;
    proxyLabel?: string; // 代理标签(如"菲律宾"、"美国")
    userAgent?: string;
    timezone?: string; // 时区(如"America/Los_Angeles")
    language?: string; // 语言(如"en-US")
    startupUrl?: string; // 环境级启动页（优先于分组与全局启动页）
    browserEngine?: BrowserEngineType; // 浏览器引擎
    kernelId?: string;
    kernelUpdatePolicy?: KernelUpdatePolicy;
    pendingKernelId?: string;
    failedKernelId?: string;
    deferredKernelId?: string;
    rollbackKernelId?: string;
    rollbackForKernelId?: string;
    rollbackAt?: string;
    rollbackBytes?: number;
    recoveryRequired?: boolean;
    cleanupPending?: boolean;
    fingerprintConfig?: FingerprintConfig; // 持久化独立指纹配置
    createdAt: string;
    lastUsed: string;
    deletedAt?: string; // 软删除时间戳
    isRunning: boolean;
    processId?: number;
    activeCdpSessions?: number;
}

export interface DeleteGroupOptions {
    action: 'move' | 'trash';
    targetGroup?: string;
}

export interface DeleteGroupResult {
    groupName: string;
    action: 'move' | 'trash';
    targetGroup?: string;
    affectedCount: number;
}

export interface EnvironmentStorageStats {
    exists: boolean;
    totalBytes: number;
    cacheBytes: number;
}

export interface ClearEnvironmentCacheResult {
    freedBytes: number;
    removedCount: number;
    afterTotalBytes: number;
    afterCacheBytes: number;
}

export type WindowArrangeMode =
    | 'grid'
    | 'split-grid'
    | 'stack'
    | 'cascade'
    | 'minimize'
    | 'restore'
    | 'reset-app-window';

export interface WindowArrangeResult {
    mode?: WindowArrangeMode | string;
    tiledCount: number;
    consoleDocked?: boolean;
    consoleBounds?: {
        x: number;
        y: number;
        width: number;
        height: number;
    } | null;
}

export interface RunningResourceStats {
    totalMemoryBytes: number;
    totalProcesses: number;
    environments: Record<
        string,
        { memoryBytes: number; processCount: number }
    >;
}

export interface EnvironmentHealthItem {
    id: string;
    label: string;
    status: 'pass' | 'warn' | 'fail';
    value: string;
    detail: string;
}

export interface EnvironmentHealthReport {
    overall: 'pass' | 'warn' | 'fail';
    checkedAt: string;
    summary: {
        ip?: string;
        countryCode?: string;
        timezone?: string;
        language: string;
        geolocation?: { latitude: number; longitude: number };
        proxyMode: 'managed' | 'manual' | 'global' | 'direct';
        browserEngine: BrowserEngineType;
    };
    items: EnvironmentHealthItem[];
}

export interface LaunchConsistencyIssue {
    id: string;
    severity: 'error' | 'warning';
    title: string;
    detail: string;
    autoFixPatch?: Partial<ChromeEnvironment>;
}

export interface LaunchGuardEntry {
    env: ChromeEnvironment;
    report: LaunchConsistencyReport;
    incomplete?: boolean;
}

export interface LaunchConsistencyReport {
    ok: boolean;
    hasError: boolean;
    canAutoAlign: boolean;
    issues: LaunchConsistencyIssue[];
    suggestedPatch?: Partial<ChromeEnvironment>;
    exitSummary?: {
        ip?: string;
        countryCode?: string;
        timezone?: string;
        latitude?: number;
        longitude?: number;
    };
}

export interface RenameGroupResult {
    oldName: string;
    newName: string;
    affectedCount: number;
}

export type HumanTypingSpeed = 'careful' | 'normal' | 'fast';

export interface HumanTypingOptions {
    text: string;
    speed?: HumanTypingSpeed;
    startDelaySeconds?: number;
    pressEnterAfter?: boolean;
}

export interface HumanTypingResult {
    typedCount: number;
    totalSteps: number;
    characterCount: number;
    aborted: boolean;
}

// 预加载API类型定义
export type ProxyIpVersion = 'dual' | 'ipv4' | 'ipv6';

export interface ProxySubscription {
    id: string;
    name: string;
    hours: number;
    lastChecked?: number;
    lastSuccess?: number;
    error?: string;
    skipped?: number;
    count: number;
    stale: number;
    pending: number;
    refreshing: boolean;
}

export interface ProxyExitInfo {
    status: 'idle' | 'checking' | 'ready' | 'error';
    ip?: string;
    ipv6?: string;
    country?: string;
    countryCode?: string;
    region?: string;
    city?: string;
    latencyMs?: number;
    checkedAt?: string;
    error?: string;
}

export interface BatchImportProxiesInput {
    text: string;
    namePrefix?: string;
    skipDuplicates?: boolean;
}

export interface BatchImportProxiesResult {
    imported: ManagedProxy[];
    skippedDuplicates: Array<{
        lineNumber: number;
        name: string;
        host: string;
        port: number;
    }>;
    errors: Array<{
        lineNumber: number;
        raw: string;
        error: string;
    }>;
}

export type DirectDnsPreset = 'alidns' | 'dnspod' | 'cloudflare' | 'google';

export interface NetworkInterfaceOption {
    name: string;
    description: string;
    isPhysical: boolean;
    isUp: boolean;
    hasIpv4: boolean;
    hasIpv6: boolean;
    hasDefaultRoute: boolean;
    recommended: boolean;
}

export interface ManagedProxy {
    subscriptionId?: string;
    subscriptionState?: 'current' | 'missing' | 'pending';
    id: string;
    name: string;
    isBuiltin?: boolean;
    protocol: string;
    mode: 'simple' | 'json' | 'direct';
    coreVersion?: string;
    host: string;
    port: number;
    username: string;
    hasPassword: boolean;
    interfaceName?: string;
    activeInterfaceName?: string;
    dnsPreset?: DirectDnsPreset;
    ipVersion?: ProxyIpVersion;
    preferIpv4?: boolean;
    status: 'running' | 'stopped' | 'error';
    localAddress?: string;
    lastError?: string;
    hasRotationUrl?: boolean;
    exitInfo?: ProxyExitInfo;
}

export interface SimpleProxyInput {
    id?: string;
    name: string;
    mode?: 'simple';
    protocol: 'http' | 'https' | 'socks5';
    host: string;
    port: number;
    username: string;
    password?: string;
    ipVersion?: ProxyIpVersion;
    rotationUrl?: string;
}

export interface DirectProxyInput {
    id?: string;
    name: string;
    mode: 'direct';
    interfaceName: string;
    dnsPreset?: DirectDnsPreset;
    ipVersion?: ProxyIpVersion;
    preferIpv4?: boolean;
}

export type ProxyInput =
    | SimpleProxyInput
    | DirectProxyInput
    | {
          id?: string;
          name: string;
          mode: 'paste' | 'json' | 'yaml';
          config: string;
          ipVersion?: ProxyIpVersion;
          rotationUrl?: string;
      }
    | {
          id?: string;
          name: string;
          mode: 'line';
          line: string;
          ipVersion?: ProxyIpVersion;
          rotationUrl?: string;
      };

export interface ProxyConfigView {
    json: string;
    redacted: boolean;
    running: boolean;
    sourcePath: string;
    coreVersion: string;
}

export interface ProxyCoreInfo {
    version: string;
    available: boolean;
    configDirectory: string;
}

export interface StorageDirectoryInfo {
    dataDirectory: string;
    configDirectory: string;
    isUnified: boolean;
    recommendedDirectory: string | null;
}

export interface StorageTargetInspection {
    targetPath: string;
    mode: 'migrate' | 'switch' | 'merge-config';
    exists: boolean;
}

export type ThemePalette = 'neutral' | 'cabin' | 'professional';
export type ThemeMode = 'system' | 'light' | 'dark';
export type AppLocale = 'zh-CN' | 'en-US';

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

export interface AppSettings {
    dataPath: string;
    globalProxy?: {
        enabled: boolean;
        address: string;
    };
    startupUrl?: string;
    theme?: ThemeMode;
    palette?: ThemePalette;
    locale?: AppLocale;
    memorySaverMode?: boolean;
    bookmarkTemplates?: BookmarkTemplate[];
    extensionTemplates?: ExtensionTemplate[];
    inlineVaultFill?: boolean;
    showAiCursor?: boolean;
    autoCheckKernelCatalog?: boolean;
    defaultKernelUpdatePolicy?: KernelUpdatePolicy;
    allowExtensionsOnFingerprintKernel?: boolean;
    requireHealthCheckOnLaunch?: boolean;
    initialSetupCompleted?: boolean;
    groupStartupUrls?: Record<string, string>;
    fingerprint?: DefaultFingerprintSettings;
}

export interface AppInfo {
    version: string;
    platform: string;
}

export interface ProxyLog {
    id: string;
    proxyId: string;
    time: string;
    level: 'info' | 'error';
    message: string;
}

export type AuditLogCategory = 'app' | 'profile' | 'automation' | 'proxy';
export type AuditLogActor = 'manual' | 'mcp' | 'rest' | 'cdp' | 'system';

export interface AppLog {
    id: string;
    time: string;
    level: 'debug' | 'info' | 'warn' | 'error';
    message: string;
    category?: AuditLogCategory;
    actor?: AuditLogActor;
    action?: string;
    profileId?: string;
    profileName?: string;
    proxyId?: string;
    proxyName?: string;
    sessionId?: string;
    durationMs?: number;
    outcome?: 'ok' | 'error' | 'blocked' | 'skipped';
    details?: Record<string, unknown>;
}

export interface AuditLogDateSummary {
    date: string;
    totalBytes: number;
    files: number;
    categories?: Record<string, number>;
}

export interface AuditLogQuery {
    date?: string;
    category?: AuditLogCategory | 'all';
    profileId?: string;
    relatedProxyId?: string;
    includeBoundProxy?: boolean;
    proxyId?: string;
    actor?: AuditLogActor | 'all';
    level?: 'all' | 'debug' | 'info' | 'warn' | 'error';
    search?: string;
    limit?: number;
}

export interface AuditLogQueryResult {
    entries: AppLog[];
    totalMatched: number;
    truncated: boolean;
    date: string;
    today: string;
    retentionDays: number;
}

export type RunStatus = 'all' | 'running' | 'stopped';

export type OptionalEnvColumn =
    | 'timezone'
    | 'language'
    | 'notes'
    | 'createdAt'
    | 'id';

export interface ProxyEditorState {
    id?: string;
    isBuiltin?: boolean;
    mode: 'paste' | 'simple' | 'direct';
    name: string;
    protocol: SimpleProxyInput['protocol'];
    host: string;
    port: string;
    username: string;
    password: string;
    hasPassword: boolean;
    clearCredentials: boolean;
    line: string;
    config: string;
    rotationUrl: string;
    interfaceName: string;
    dnsPreset: DirectDnsPreset;
    ipVersion: ProxyIpVersion;
    preferIpv4: boolean;
}

export interface BatchCreateEnvironmentsInput {
    namePrefix: string;
    groupName: string;
    count: number;
    startNumber?: number;
    notes?: string;
    browserEngine?: BrowserEngineType;
    kernelId?: string;
    kernelUpdatePolicy?: KernelUpdatePolicy;
    proxyMode?: 'none' | 'single' | 'sequential';
    proxyIds?: string[];
    tags?: string[];
}

export interface BatchActionEnvironmentsInput {
    ids: string[];
    action: 'moveGroup' | 'bindProxy' | 'addTags' | 'delete';
    groupName?: string;
    proxyId?: string;
    tags?: string[];
}

export interface BackupRestoreResult {
    canceled: boolean;
    restoredEnvironments?: number;
    skippedEnvironments?: number;
    restoredProxies?: number;
    skippedProxies?: number;
    exportedAt?: string;
    appVersion?: string;
}

export interface AppUpdateCheckResult {
    currentVersion: string;
    latestVersion: string;
    hasUpdate: boolean;
    releaseUrl: string;
    canDownloadAsset?: boolean;
    assetName?: string;
    assetSizeBytes?: number;
    publishedAt?: string;
}

export interface DisplayOption {
    id: number;
    index: number;
    isPrimary: boolean;
    label: string;
    width: number;
    height: number;
    workArea: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
}

export interface RunningProfileOption {
    id: string;
    name: string;
}

export type CliDecision = 'deny' | 'scope' | 'all';
export interface CliApproval {
    id: string;
    client: 'pi' | 'codex' | 'claude' | 'other';
    project: string;
    target: { id: string; name: string } | null;
    canRemember: boolean;
    expiresAt: number;
}

export interface CliAccessState {
    command: string | null;
    ready: boolean;
    unavailable?: boolean;
    grants: Array<{
        id: string;
        client: string;
        project: string;
        scope: string;
        remember: boolean;
        created: number;
    }>;
}

export interface AutomationSession {
    sessionId: string;
    profileId: string;
    profileName?: string;
    connectedMs: number;
    client: string;
}

export interface AutomationStatus {
    enabled: boolean;
    localApiEnabled: boolean;
    mcpEnabled: boolean;
    humanizeInput?: boolean;
    startOnLoginInTray?: boolean;
    authRequired?: boolean;
    port: number;
    baseUrl: string;
    cdpEndpoint?: string;
    mcpEndpoint?: string;
    running: boolean;
    lastError?: string;
    selectedProfileId?: string | null;
    activeProfileId?: string | null;
    activeProfileName?: string | null;
    runningProfiles?: RunningProfileOption[];
    stdioBridgePath: string;
}

export interface AutomationConfigPatch {
    enabled?: boolean;
    localApiEnabled?: boolean;
    mcpEnabled?: boolean;
    humanizeInput?: boolean;
    startOnLoginInTray?: boolean;
    port?: number;
}

export interface WorkspaceResult {
    ok: boolean;
    cancelled?: boolean;
    exists?: boolean;
    id?: string;
    ticket?: string;
    bookmarks?: number;
    preferences?: number;
    skipped?: number;
}

export interface ElectronAPI {
    preview?: import('./workbench').PreviewApi;
    profileImport?: import('./profileImport').ProfileImportApi;
    workspace?: (action:string,input?:Record<string,string>)=>Promise<WorkspaceResult>;
    vault?: import('./vault').VaultApi;
    profileAssistance?: import('./vault').ProfileAssistanceApi;
    proxies: {
        subscription: (op:string, input?:Record<string,unknown>) => Promise<{ok:true;items:ProxySubscription[]}|{ok:false;code:string}>;
        list: () => Promise<ManagedProxy[]>;
        save: (input: ProxyInput) => Promise<ManagedProxy>;
        batchImport: (
            input: BatchImportProxiesInput,
        ) => Promise<BatchImportProxiesResult>;
        remove: (id: string) => Promise<void>;
        start: (id: string) => Promise<string>;
        stop: (id: string) => Promise<void>;
        refreshExitInfo: (id: string) => Promise<ProxyExitInfo>;
        getLogs: (id?: string) => Promise<ProxyLog[]>;
        clearLogs: (id?: string) => Promise<void>;
        getEditor: (
            id: string,
            asJson?: boolean,
        ) => Promise<{
            mode: 'simple' | 'json' | 'direct';
            isBuiltin?: boolean;
            config?: string;
            rotationUrl?: string;
            interfaceName?: string;
            dnsPreset?: DirectDnsPreset;
            ipVersion?: ProxyIpVersion;
            preferIpv4?: boolean;
        }>;
        getConfig: (id: string, reveal?: boolean) => Promise<ProxyConfigView>;
        getCoreInfo: () => Promise<ProxyCoreInfo>;
        listNetworkInterfaces?: () => Promise<NetworkInterfaceOption[]>;
        rotateIp?: (id: string) => Promise<{
            ok: boolean;
            statusCode: number;
            exitInfo?: ProxyExitInfo;
        }>;
        batchRemove?: (ids: string[]) => Promise<{
            removedCount: number;
            skippedInUseCount: number;
            failedCount?: number;
            remainingIds?: string[];
        }>;
    };
    appLogs: {
        getLogs: () => Promise<AppLog[]>;
        clearLogs: () => Promise<void>;
        listDates?: () => Promise<AuditLogDateSummary[]>;
        query?: (query?: AuditLogQuery) => Promise<AuditLogQueryResult>;
        clearAuditSession?: () => Promise<void>;
        openDir?: () => Promise<boolean>;
        exportLogs?: (
            query?: AuditLogQuery,
        ) => Promise<{ canceled?: boolean; filePath?: string; count?: number }>;
    };
    chromeEnvironments: {
        getAll: () => Promise<ChromeEnvironment[]>;
        create: (
            name: string,
            groupName: string,
            notes: string,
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
        ) => Promise<ChromeEnvironment>;
        clone: (
            id: string,
            customName?: string,
        ) => Promise<ChromeEnvironment>;
        getStorageStats: (id: string) => Promise<EnvironmentStorageStats>;
        clearCache: (id: string) => Promise<ClearEnvironmentCacheResult>;
        openDataDir: (id: string) => Promise<boolean>;
        regenerateFingerprint: (id: string) => Promise<ChromeEnvironment>;
        launch: (id: string) => Promise<boolean>;
        checkLaunchConsistency?: (id: string) => Promise<LaunchConsistencyReport>;
        inspectHealth?: (id: string) => Promise<EnvironmentHealthReport>;
        openUrl?: (id: string, url: string) => Promise<boolean>;
        close: (id: string) => Promise<boolean>;
        closeAll?: () => Promise<
            number | { closedCount: number; failedCount: number }
        >;
        getRunningResourceStats?: () => Promise<RunningResourceStats>;
        delete: (id: string) => Promise<boolean>; // 软删除（移到回收站）
        update: (
            id: string,
            data: Partial<ChromeEnvironment>,
        ) => Promise<ChromeEnvironment>;
        getEmptyGroups: () => Promise<string[]>;
        renameGroup: (
            oldName: string,
            newName: string,
        ) => Promise<RenameGroupResult>;
        deleteGroup: (
            groupName: string,
            options?: DeleteGroupOptions,
        ) => Promise<DeleteGroupResult>;
        deleteEmptyGroup: (groupName: string) => Promise<boolean>;
        batchCreate?: (
            payload: BatchCreateEnvironmentsInput,
        ) => Promise<ChromeEnvironment[]>;
        batchAction?: (
            payload: BatchActionEnvironmentsInput,
        ) => Promise<{
            succeededCount: number;
            skippedRunningCount: number;
        }>;
        exportCookies?: (
            id: string,
            format?: 'json' | 'netscape',
        ) => Promise<{
            count: number;
            format: 'json' | 'netscape';
            content: string;
        }>;
        importCookies?: (
            id: string,
            rawText: string,
        ) => Promise<{ importedCount: number }>;
        typeAsHuman?: (
            id: string,
            options: HumanTypingOptions,
        ) => Promise<HumanTypingResult>;
        cancelHumanTyping?: (id: string) => Promise<boolean>;
        tileWindows?: (options?: {
            mode?: WindowArrangeMode;
            envIds?: string[];
            displayId?: number;
        }) => Promise<WindowArrangeResult>;
        getDisplays?: () => Promise<DisplayOption[]>;
        focusWindow?: (
            id: string,
            options?: { highlightOnly?: boolean },
        ) => Promise<boolean>;
    };
    kernels?: {
        setSystemChromePath: (executablePath: string) => Promise<KernelStatus>;
        selectSystemChrome: () => Promise<{ canceled: boolean; filePaths: string[] }>;
        getStatus: () => Promise<KernelStatus>;
        manageProfiles: (payload: KernelProfileAction) => Promise<{ changed: number; skipped: number }>;
        refreshReleases: (options?: {
            proxyId?: string;
            useGlobalProxy?: boolean;
        }) => Promise<KernelStatus>;
        download: (
            version: string,
            options?: { proxyId?: string; useGlobalProxy?: boolean },
        ) => Promise<{ installed: InstalledKernel; status: KernelStatus }>;
        cancelDownload: (
            target?: 'fingerprint-chromium' | 'sing-box',
        ) => Promise<boolean>;
        importLocal: (mode?: 'file' | 'folder') => Promise<{
            canceled: boolean;
            installed?: InstalledKernel;
            status: KernelStatus;
        }>;
        verify: (kernelId: string) => Promise<{ files: number; treeSha256: string; status: KernelStatus }>;
        setActive: (kernelId: string) => Promise<KernelStatus>;
        remove: (kernelId: string) => Promise<KernelStatus>;
        removeSuperseded: (ids: string[]) => Promise<KernelStatus>;
        refreshSingboxReleases: (options?: {
            useGlobalProxy?: boolean;
        }) => Promise<KernelStatus>;
        downloadSingbox: (
            version: string,
            options?: { useGlobalProxy?: boolean },
        ) => Promise<{ installed: InstalledSingboxCore; status: KernelStatus }>;
        importLocalSingbox: () => Promise<{
            canceled: boolean;
            installed?: InstalledSingboxCore;
            status: KernelStatus;
        }>;
        setActiveSingbox: (kernelId: string) => Promise<KernelStatus>;
        removeSingbox: (kernelId: string) => Promise<KernelStatus>;
        openDir: (target?: KernelOpenDirTarget) => Promise<boolean>;
    };
    trash: {
        getDeletedEnvironments: () => Promise<ChromeEnvironment[]>;
        restore: (id: string) => Promise<boolean>;
        permanentlyDelete: (id: string) => Promise<boolean>;
        cleanup: () => Promise<number>;
    };
    settings: {
        getSettings: () => Promise<AppSettings>;
        saveSettings: (settings: AppSettings) => Promise<boolean>;
        selectFolder: () => Promise<{ canceled: boolean; filePaths: string[] }>;
        changeConfigDir: (
            directory: string,
            options?: { allowCreate?: boolean; copyData?: boolean },
        ) => Promise<boolean>;
        openConfigDir?: () => Promise<boolean>;
        openDataDir?: () => Promise<boolean>;
        getStorageInfo?: () => Promise<StorageDirectoryInfo>;
        inspectStorageTarget?: (
            directory: string,
            options?: { allowCreate?: boolean },
        ) => Promise<StorageTargetInspection>;
    };
    automation?: {
        cliApproval: () => Promise<CliApproval | null>;
        decideCli: (id: string, scope: CliDecision, remember: boolean) => Promise<boolean>;
        cliAccess: () => Promise<CliAccessState | null>;
        revokeCli: (id: string) => Promise<boolean>;
        listSessions: () => Promise<AutomationSession[]>;
        disconnectSession: (profileId:string,sessionId:string) => Promise<boolean>;
        configureProject: (operation:'bind'|'install',value:string) => Promise<'ok'|'exists'|'failed'|'cancelled'>;
        testConnection: () => Promise<string>;
        getStatus: () => Promise<AutomationStatus>;
        updateConfig: (
            patch: AutomationConfigPatch,
        ) => Promise<AutomationStatus>;
        pickAvailablePort?: () => Promise<AutomationStatus>;
        setActiveProfile?: (
            profileId: string | null,
        ) => Promise<AutomationStatus>;
        getToken?: () => Promise<string | null>;
        rotateToken?: () => Promise<string | null>;
    };
    app?: {
        getInfo: () => Promise<AppInfo>;
        openExternal?: (url: string) => Promise<boolean>;
        checkUpdate?: () => Promise<AppUpdateCheckResult>;
        downloadUpdate?: () => Promise<{
            canceled: boolean;
            filePath?: string;
            fileName?: string;
            sha256?: string;
        }>;
        exportDiagnostics?: () => Promise<{
            canceled: boolean;
            filePath?: string;
        }>;
        exportBackup?: (
            password: string,
        ) => Promise<{ canceled: boolean; filePath?: string }>;
        restoreBackup?: (password: string) => Promise<BackupRestoreResult>;
        setTheme: (theme: ThemeMode, isDark: boolean) => Promise<boolean>;
        platform: string;
    };
    on: (channel: string, callback: (...args: unknown[]) => void) => void;
    removeListener: (
        channel: string,
        callback: (...args: unknown[]) => void,
    ) => void;
}

// 全局Window类型扩展
declare global {
    interface Window {
        electronAPI: ElectronAPI;
    }
}

// 导出错误类型
export * from './errors';
