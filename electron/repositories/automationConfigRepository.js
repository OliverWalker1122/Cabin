import {
    DEFAULT_AUTOMATION_PORT,
    generateAutomationToken,
    isValidAutomationTokenFormat,
    validateAutomationPort,
} from '../domain/automationPolicy.js';

const AUTOMATION_STORE_KEY = 'automation';

function isEnLocale(getLocale) {
    try {
        return typeof getLocale === 'function' && getLocale() === 'en-US';
    } catch {
        return false;
    }
}

export class AutomationConfigRepository {
    /**
     * @param {{
     *   store: { get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void },
     *   secretStorage?: { isEncryptionAvailable?: () => boolean, getSelectedStorageBackend?: () => string, encryptString?: (plain: string) => Buffer, decryptString?: (buf: Buffer) => string } | null,
     *   defaultPort?: number,
     *   getLocale?: (() => string) | null,
     *   onLoginItemChange?: ((enabled: boolean) => void) | null,
     * }} options
     */
    constructor({
        store,
        secretStorage = null,
        defaultPort = DEFAULT_AUTOMATION_PORT,
        getLocale = null,
        onLoginItemChange = null,
    }) {
        if (
            !store ||
            typeof store.get !== 'function' ||
            typeof store.set !== 'function'
        ) {
            throw new Error('AutomationConfigManager requires a valid store');
        }
        this.store = store;
        this.secretStorage = secretStorage || null;
        this.getLocale = typeof getLocale === 'function' ? getLocale : null;
        this.onLoginItemChange =
            typeof onLoginItemChange === 'function' ? onLoginItemChange : null;

        let validatedDefaultPort = DEFAULT_AUTOMATION_PORT;
        try {
            validatedDefaultPort = validateAutomationPort(defaultPort);
        } catch {
            validatedDefaultPort = DEFAULT_AUTOMATION_PORT;
        }
        this.defaultPort = validatedDefaultPort;
        this.token = null;

        this.state = this.loadState();
    }

    canEncrypt() {
        return Boolean(
            this.secretStorage &&
                typeof this.secretStorage.isEncryptionAvailable ===
                    'function' &&
                this.secretStorage.isEncryptionAvailable() &&
                (process.platform !== 'linux' || this.secretStorage.getSelectedStorageBackend?.() !== 'basic_text') &&
                typeof this.secretStorage.encryptString === 'function' &&
                typeof this.secretStorage.decryptString === 'function',
        );
    }

    assertEncryptionReady() {
        if (!this.secretStorage) return;
        if (!this.canEncrypt()) {
            const en = isEnLocale(this.getLocale);
            throw new Error(
                en
                    ? 'OS secure storage is unavailable; refusing to store plaintext automation token'
                    : '系统安全加密存储不可用，已拒绝明文保存自动化访问密钥',
            );
        }
    }

    decryptStoredToken(encryptedBase64) {
        if (
            !this.canEncrypt() ||
            typeof encryptedBase64 !== 'string' ||
            !encryptedBase64.trim()
        ) {
            return null;
        }
        try {
            const plain = this.secretStorage.decryptString(
                Buffer.from(encryptedBase64.trim(), 'base64'),
            );
            return isValidAutomationTokenFormat(plain) ? plain.trim() : null;
        } catch {
            return null;
        }
    }

    encryptTokenForStore(plainToken) {
        this.assertEncryptionReady();
        if (!this.secretStorage) return undefined;
        return this.secretStorage
            .encryptString(plainToken)
            .toString('base64');
    }

    loadState() {
        const raw = this.store.get(AUTOMATION_STORE_KEY, null);
        const obj =
            raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};

        let port = this.defaultPort;
        try {
            if (obj.port !== undefined) {
                port = validateAutomationPort(obj.port);
            }
        } catch {
            port = this.defaultPort;
        }

        const enabled =
            typeof obj.enabled === 'boolean'
                ? obj.enabled
                : Boolean(obj.localApiEnabled || obj.mcpEnabled);

        const humanizeInput =
            typeof obj.humanizeInput === 'boolean' ? obj.humanizeInput : true;

        const startOnLoginInTray =
            typeof obj.startOnLoginInTray === 'boolean'
                ? obj.startOnLoginInTray
                : false;

        const encryptedToken =
            typeof obj.encryptedToken === 'string' && obj.encryptedToken.trim()
                ? obj.encryptedToken.trim()
                : undefined;

        return {
            enabled,
            humanizeInput,
            startOnLoginInTray,
            port,
            encryptedToken,
        };
    }

    persistState(nextState) {
        const enabled = Boolean(nextState.enabled);
        const humanizeInput =
            nextState.humanizeInput !== undefined
                ? Boolean(nextState.humanizeInput)
                : this.state?.humanizeInput !== false;
        const startOnLoginInTray =
            nextState.startOnLoginInTray !== undefined
                ? Boolean(nextState.startOnLoginInTray)
                : Boolean(this.state?.startOnLoginInTray);
        const encryptedToken =
            nextState.encryptedToken !== undefined
                ? nextState.encryptedToken
                : this.state?.encryptedToken;

        const persisted = {
            enabled,
            // Preserve legacy booleans in store for backward compatibility across versions
            localApiEnabled: enabled,
            mcpEnabled: enabled,
            humanizeInput,
            startOnLoginInTray,
            port: nextState.port,
            ...(encryptedToken ? { encryptedToken } : {}),
        };
        this.store.set(AUTOMATION_STORE_KEY, persisted);
        this.state = {
            enabled,
            humanizeInput,
            startOnLoginInTray,
            port: nextState.port,
            encryptedToken,
        };
        return this.state;
    }

    ensureToken() {
        if (!this.secretStorage) {
            return null;
        }
        if (this.token && isValidAutomationTokenFormat(this.token)) {
            return this.token;
        }
        this.assertEncryptionReady();
        if (this.state.encryptedToken) {
            const restored = this.decryptStoredToken(this.state.encryptedToken);
            if (!restored) {
                throw new Error(isEnLocale(this.getLocale)
                    ? 'Unable to unlock the saved access token. Unlock OS secure storage and retry.'
                    : '无法解密已保存的访问密钥，请解锁系统密钥库后重试');
            }
            this.token = restored;
            return restored;
        }
        return this.rotateToken();
    }

    getToken() {
        if (!this.secretStorage) {
            return null;
        }
        return this.ensureToken();
    }

    rotateToken() {
        this.assertEncryptionReady();
        const fresh = generateAutomationToken();
        const encryptedToken = this.secretStorage
            ? this.encryptTokenForStore(fresh)
            : undefined;
        this.persistState({
            enabled: this.state.enabled,
            port: this.state.port,
            encryptedToken,
        });
        this.token = fresh;
        return fresh;
    }

    getConfig() {
        return {
            enabled: this.state.enabled,
            localApiEnabled: this.state.enabled,
            mcpEnabled: this.state.enabled,
            humanizeInput: this.state.humanizeInput !== false,
            startOnLoginInTray: Boolean(this.state.startOnLoginInTray),
            port: this.state.port,
            authRequired: Boolean(this.secretStorage || this.token),
        };
    }

    updateConfig(patch = {}) {
        const en = isEnLocale(this.getLocale);
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
            throw new Error(
                en ? 'Invalid automation configuration' : '自动化配置格式无效',
            );
        }

        let nextEnabled = this.state.enabled;
        if ('enabled' in patch) {
            nextEnabled = Boolean(patch.enabled);
        } else if ('localApiEnabled' in patch || 'mcpEnabled' in patch) {
            const nextLocal =
                'localApiEnabled' in patch
                    ? Boolean(patch.localApiEnabled)
                    : this.state.enabled;
            const nextMcp =
                'mcpEnabled' in patch
                    ? Boolean(patch.mcpEnabled)
                    : this.state.enabled;
            nextEnabled = Boolean(nextLocal || nextMcp);
        }

        if (nextEnabled && this.secretStorage) {
            this.ensureToken();
        }

        const nextPort =
            'port' in patch && patch.port !== undefined
                ? validateAutomationPort(patch.port, en ? 'en-US' : 'zh-CN')
                : this.state.port;

        const nextHumanizeInput =
            'humanizeInput' in patch
                ? Boolean(patch.humanizeInput)
                : this.state.humanizeInput !== false;

        const prevStartOnLogin = Boolean(this.state.startOnLoginInTray);
        const nextStartOnLogin =
            'startOnLoginInTray' in patch
                ? Boolean(patch.startOnLoginInTray)
                : prevStartOnLogin;

        this.persistState({
            enabled: nextEnabled,
            humanizeInput: nextHumanizeInput,
            startOnLoginInTray: nextStartOnLogin,
            port: nextPort,
        });

        if (nextStartOnLogin !== prevStartOnLogin && this.onLoginItemChange) {
            try {
                this.onLoginItemChange(nextStartOnLogin);
            } catch {
                // ignore OS login item registration error in non-packaged environments
            }
        }

        return this.getConfig();
    }

    getStatus({
        running = false,
        lastError = undefined,
        stdioBridgePath = '',
        selectedProfileId = null,
        activeProfileId = null,
        activeProfileName = null,
        runningProfiles = [],
    } = {}) {
        const resolvedError =
            typeof lastError === 'string' && lastError.trim()
                ? lastError.trim()
                : undefined;
        const baseUrl = `http://127.0.0.1:${this.state.port}`;

        return {
            enabled: this.state.enabled,
            localApiEnabled: this.state.enabled,
            mcpEnabled: this.state.enabled,
            humanizeInput: this.state.humanizeInput !== false,
            startOnLoginInTray: Boolean(this.state.startOnLoginInTray),
            authRequired: Boolean(this.secretStorage || this.token),
            port: this.state.port,
            baseUrl,
            cdpEndpoint: baseUrl,
            mcpEndpoint: `${baseUrl}/mcp`,
            running: Boolean(running),
            ...(resolvedError ? { lastError: resolvedError } : {}),
            selectedProfileId,
            activeProfileId:
                typeof activeProfileId === 'string' && activeProfileId
                    ? activeProfileId
                    : null,
            activeProfileName:
                typeof activeProfileName === 'string' && activeProfileName
                    ? activeProfileName
                    : null,
            runningProfiles: Array.isArray(runningProfiles)
                ? runningProfiles
                : [],
            stdioBridgePath:
                typeof stdioBridgePath === 'string' ? stdioBridgePath : '',
        };
    }
}

export { AutomationConfigRepository as AutomationConfigManager };
