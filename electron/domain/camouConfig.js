// Native options for the two audited CamouBrowser interfaces. Keep this
// independent from adryfish's Chromium flags and from the Python launchers.
// The Windows build of Camouwolf 158 reports host parallelism even when
// given navigator.hardwareConcurrency. Keep the sandbox and omit that claim.
export function camouCanConfigureCores(provider, platform = process.platform) {
    return provider === 'camoucat' || (provider === 'camouwolf' && platform === 'linux');
}

export function buildCamouConfig(provider, fingerprint, { language, timezone, userAgent } = {}) {
    if (!['camouwolf', 'camoucat'].includes(provider)) throw new Error('不支持的浏览器发行方');
    const config = {};
    if (language) {
        const locale = new Intl.Locale(language);
        config['locale:language'] = locale.language;
        if (locale.region) config['locale:region'] = locale.region;
        if (locale.script) config['locale:script'] = locale.script;
        if (provider === 'camoucat') config['navigator.language'] = locale.baseName;
        else config['navigator.languages'] = [...new Set([locale.baseName, locale.language])];
    }
    if (timezone) {
        // Only a timezone accepted by ICU may also become the process TZ.
        config.timezone = new Intl.DateTimeFormat('en', { timeZone: timezone }).resolvedOptions().timeZone;
    }
    const cores = fingerprint?.hardwareConcurrency;
    if (camouCanConfigureCores(provider) && Number.isInteger(cores) && cores >= 2 && cores <= 32) {
        config['navigator.hardwareConcurrency'] = cores;
    }
    if (userAgent && provider === 'camoucat') {
        if (typeof userAgent !== 'string' || userAgent.length > 1024 || /\p{Cc}/u.test(userAgent)) {
            throw new Error('无效的 User-Agent');
        }
        config['navigator.userAgent'] = userAgent;
    }
    return config;
}

export function camouWindowArgs(provider, fingerprint) {
    const { width, height } = fingerprint?.windowSize || {};
    if (!Number.isInteger(width) || !Number.isInteger(height) ||
        width < 800 || width > 3840 || height < 600 || height > 2160) return [];
    return provider === 'camoucat'
        ? ['-width', String(width), '-height', String(height)]
        : ['--window-size=' + width + ',' + height];
}

function chunks(prefix, value) {
    // Gecko's Windows autoconfig reads the ANSI code page. Keep the native
    // JSON ASCII and each chunk below the 2047-character launcher limit.
    const ascii = JSON.stringify(value).replace(/[^\x20-\x7e]/g,
        ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
    const out = {};
    for (let i = 0; i < ascii.length; i += 2000) out[prefix + (1 + i / 2000)] = ascii.slice(i, i + 2000);
    return out;
}

export function camouVariables(provider, fingerprint, options) {
    const config = buildCamouConfig(provider, fingerprint, options);
    const vars = chunks('CAMOU_CONFIG_', config);
    if (config.timezone) vars.TZ = config.timezone;
    if (provider === 'camoucat') {
        const prefs = {
            'browser.shell.checkDefaultBrowser': false,
            'browser.startup.homepage': 'about:blank',
            'browser.startup.firstrunSkipsHomepage': true,
            'browser.newtabpage.enabled': false,
            'browser.aboutwelcome.enabled': false,
            'browser.sessionstore.resume_from_crash': false,
            'browser.formfill.enable': false,
            'signon.rememberSignons': false,
            'datareporting.healthreport.uploadEnabled': false,
            'datareporting.policy.dataSubmissionEnabled': false,
            'toolkit.telemetry.enabled': false,
            'network.captive-portal-service.enabled': false,
            'network.connectivity-service.enabled': false,
            'media.peerconnection.enabled': false,
            'network.http.http3.enable': false,
            'network.dns.disablePrefetch': true,
            'network.dns.disablePrefetchFromHTTPS': true,
            'network.prefetch-next': false,
            'network.predictor.enabled': false,
            'network.http.speculative-parallel-limit': 0,
        };
        if (config['navigator.language']) {
            prefs['intl.locale.requested'] = config['navigator.language'];
            prefs['intl.accept_languages'] = [...new Set([
                config['navigator.language'], config['locale:language'],
            ])].join(', ');
        }
        Object.assign(vars, chunks('CAMOU_PREFS_', prefs));
    }
    return vars;
}
