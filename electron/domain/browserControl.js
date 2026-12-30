// Engine names are the public, backward-compatible profile field. A provider
// selects the actual package and driver. Neither comes from a local manifest.
const providers = new Map([
    ['system-chrome', {
        label: 'Google Chrome', family: 'chromium', protocol: 'cdp',
        guarded: true, nativeFingerprint: false,
    }],
    ['adryfish', {
        repository: 'adryfish/fingerprint-chromium',
        label: 'Fingerprint Chromium', family: 'chromium', protocol: 'cdp',
        guarded: true, nativeFingerprint: true,
    }],
    ['camouwolf', {
        repository: 'CamouBrowser/camouwolf',
        label: 'Camouwolf', family: 'chromium', protocol: 'cdp',
        guarded: true, nativeFingerprint: true, separateProfile: true, preview: true,
    }],
    ['camoucat', {
        repository: 'daijro/camoucat',
        label: 'Camoucat', family: 'gecko', protocol: 'juggler',
        // Only the desktop owns the private Juggler pipe. The browser
        // must not run behind a proxy until its local DNS is contained.
        guarded: false, nativeFingerprint: true, separateProfile: true, preview: true, directOnly: true,
    }],
    ['firefox', {
        label: 'Firefox', family: 'gecko', protocol: 'bidi',
        guarded: false, nativeFingerprint: false,
    }],
]);

export const privateProfileFolders = Object.freeze(
    [...providers].filter(([, control]) => control.separateProfile)
        .map(([provider, control]) => Object.freeze({ name: '.cabin-' + provider, family: control.family })),
);

/** @param {{supportsProxy?: boolean, supportsCdp?: boolean} | null} [release] */
export function browserControl(provider, release = undefined) {
    const capabilities = providers.get(provider);
    if (!capabilities) throw new Error('不支持的浏览器发行方');
    return {
        ...capabilities, provider,
        // The catalog can further restrict a build, never enable a missing driver.
        guarded: capabilities.guarded && release?.supportsCdp !== false,
        directOnly: Boolean(capabilities.directOnly || release?.supportsProxy === false),
    };
}

export function requireGuardedControl(provider, protocol) {
    const control = browserControl(provider);
    if (!control.guarded || control.protocol !== protocol) {
        throw new Error('此浏览器尚不支持所需的受保护控制协议');
    }
    return control;
}

export function assertBrowserUse(control, { proxyConfigured = false, automation = false } = {}) {
    if (control.directOnly && proxyConfigured) {
        if (control.provider !== 'camoucat') throw new Error('该版本不支持代理，已阻止启动');
        throw new Error('Camoucat 尚未通过代理 DNS 隔离验证，已阻止启动。请保留代理并选择其他内核');
    }
    if (automation && !control.guarded) {
        throw new Error('此内核只支持桌面交互，无法使用受保护的 CDP 自动化');
    }
}

export function hasProfileProxy(profile, globalProxyEnabled = false) {
    return Boolean(profile?.proxyId || profile?.proxy || globalProxyEnabled);
}

export function profileProxyBlocked(provider, profile, globalProxyEnabled = false) {
    const directOnly = typeof provider === 'object' && provider
        ? provider.supportsProxy === false || providers.get(provider.provider)?.directOnly
        : providers.get(provider)?.directOnly;
    return Boolean(directOnly && hasProfileProxy(profile, globalProxyEnabled));
}

// Package verification and proxy startup can both be slow. Never spawn from
// a stale direct route if a user bound a proxy while we were waiting.
export function assertLaunchUnchanged(profile, current, globalProxy, currentGlobal) {
    if (!current || current.dataDir !== profile.dataDir || current.kernelId !== profile.kernelId ||
        current.browserEngine !== profile.browserEngine || current.proxyId !== profile.proxyId ||
        current.proxy !== profile.proxy || Boolean(currentGlobal?.enabled) !== Boolean(globalProxy?.enabled) ||
        (globalProxy?.enabled && globalProxy.address !== currentGlobal?.address)) {
        throw new Error('启动期间环境或代理配置已变更，请重新启动');
    }
}

export function isKernelId(value) {
    return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/.test(value);
}

export function validateKernelId(value) {
    if (!isKernelId(value)) {
        throw new Error('内核 ID 无效');
    }
    return value;
}

export function requireBrowserEngine(value) {
    if (value !== 'system-chrome' && value !== 'fingerprint-chromium') {
        throw new Error('不支持的浏览器引擎，请明确选择可用引擎');
    }
    return value;
}
