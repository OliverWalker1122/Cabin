import crypto from 'node:crypto';
import { isIP } from 'node:net';
import { normalizeOrigin } from './identityGrants.js';
import { normalizeCardHints } from './cardHints.js';
import { placeholderRole } from './cardPlaceholders.js';
import { isKernelId } from './browserControl.js';

export const DEFAULT_AUTOMATION_PORT = 18922;
export const MIN_AUTOMATION_PORT = 1024;
export const MAX_AUTOMATION_PORT = 65535;
export const AUTOMATION_TOKEN_PREFIX = 'mc_live_';

export function generateAutomationToken() {
    return `${AUTOMATION_TOKEN_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;
}

export function isValidAutomationTokenFormat(token) {
    return (
        typeof token === 'string' &&
        /^mc_live_[A-Za-z0-9_-]{20,128}$/.test(token.trim())
    );
}

export function verifyAutomationTokenConstantTime(candidate, expectedToken) {
    if (
        typeof candidate !== 'string' ||
        !candidate ||
        typeof expectedToken !== 'string' ||
        !expectedToken
    ) {
        return false;
    }
    const hashCandidate = crypto
        .createHash('sha256')
        .update(candidate, 'utf8')
        .digest();
    const hashExpected = crypto
        .createHash('sha256')
        .update(expectedToken, 'utf8')
        .digest();
    return crypto.timingSafeEqual(hashCandidate, hashExpected);
}

export function authenticateAutomationRequest(req, expectedToken, basePort = DEFAULT_AUTOMATION_PORT) {
    let urlObj;
    try {
        urlObj = new URL(
            req?.url || '/',
            `http://127.0.0.1:${basePort || DEFAULT_AUTOMATION_PORT}`,
        );
    } catch {
        return {
            ok: false,
            status: 400,
            code: 'INVALID_URL',
            message: 'Malformed request URL',
            pathname: '/',
            urlObj: null,
        };
    }

    let pathname = urlObj.pathname || '/';
    let pathToken = '';
    const pathCapMatch = pathname.match(/^\/t\/([^/]+)(\/.*)?$/);
    if (pathCapMatch) {
        try {
            pathToken = decodeURIComponent(pathCapMatch[1]);
        } catch {
            pathToken = '';
        }
        pathname = pathCapMatch[2] || '/';
        urlObj.pathname = pathname;
    }

    if (typeof expectedToken !== 'string' || !expectedToken.trim()) {
        return {
            ok: true,
            pathname,
            urlObj,
        };
    }

    const headers = req && typeof req === 'object' ? req.headers || {} : {};
    let headerToken = '';
    const rawAuth =
        typeof headers.authorization === 'string'
            ? headers.authorization.trim()
            : '';
    if (/^Bearer\s+/i.test(rawAuth)) {
        headerToken = rawAuth.replace(/^Bearer\s+/i, '').trim();
    } else if (
        typeof headers['x-multichrome-token'] === 'string' &&
        headers['x-multichrome-token'].trim()
    ) {
        headerToken = headers['x-multichrome-token'].trim();
    }

    const queryToken = (urlObj.searchParams.get('token') || '').trim();
    const candidate = pathToken || headerToken || queryToken;

    if (!verifyAutomationTokenConstantTime(candidate, expectedToken)) {
        return {
            ok: false,
            status: 401,
            code: 'UNAUTHORIZED',
            message:
                'Missing or invalid Cabin access token. Copy the current token or integration snippet from Settings -> Automation & MCP.',
            pathname,
            urlObj,
        };
    }

    return {
        ok: true,
        pathname,
        urlObj,
    };
}

export function formatAutomationBindError(error, port) {
    const code = error && typeof error === 'object' ? error.code : undefined;
    if (code === 'EADDRINUSE') {
        return `端口 ${port} 已被占用或被系统保留，无法启动自动化控制面`;
    }
    if (code === 'EACCES') {
        return `端口 ${port} 被系统保留或权限受限，无法启动自动化控制面`;
    }
    return sanitizeAutomationErrorMessage(
        error,
        'Failed to start local automation server',
    );
}

export function validateAutomationPort(port, locale = 'zh-CN') {
    const parsed =
        typeof port === 'string' && /^\d+$/.test(port.trim())
            ? Number(port.trim())
            : port;
    if (
        typeof parsed !== 'number' ||
        !Number.isInteger(parsed) ||
        parsed < MIN_AUTOMATION_PORT ||
        parsed > MAX_AUTOMATION_PORT
    ) {
        throw new Error(
            locale === 'en-US'
                ? `Automation port must be an integer between ${MIN_AUTOMATION_PORT} and ${MAX_AUTOMATION_PORT}`
                : `自动化服务端口必须为 ${MIN_AUTOMATION_PORT} 到 ${MAX_AUTOMATION_PORT} 的整数`,
        );
    }
    return parsed;
}

function isLoopbackRemoteAddress(remoteAddress) {
    if (typeof remoteAddress !== 'string' || !remoteAddress) {
        return true;
    }
    const normalized = remoteAddress.trim().toLowerCase();
    return (
        normalized === '127.0.0.1' ||
        normalized === '::1' ||
        normalized === '::ffff:127.0.0.1'
    );
}

export function verifyLoopbackRequestSecurity(req, boundPort) {
    const headers = req && typeof req === 'object' ? req.headers || {} : {};

    if (
        Object.prototype.hasOwnProperty.call(headers, 'origin') &&
        headers.origin !== undefined
    ) {
        return {
            ok: false,
            status: 403,
            code: 'FORBIDDEN_ORIGIN',
            message: 'Cross-origin browser requests are forbidden',
        };
    }

    const remoteAddress = req?.socket?.remoteAddress;
    if (
        typeof remoteAddress === 'string' &&
        remoteAddress &&
        !isLoopbackRemoteAddress(remoteAddress)
    ) {
        return {
            ok: false,
            status: 403,
            code: 'FORBIDDEN_REMOTE',
            message: 'Non-loopback client address is forbidden',
        };
    }

    const rawHost = headers.host;
    if (typeof rawHost !== 'string' || !rawHost.trim()) {
        return {
            ok: false,
            status: 403,
            code: 'FORBIDDEN_HOST',
            message: 'Missing or invalid Host header',
        };
    }

    const host = rawHost.trim().toLowerCase();
    const allowedHosts = new Set(['127.0.0.1', 'localhost']);
    if (
        typeof boundPort === 'number' &&
        Number.isInteger(boundPort) &&
        boundPort > 0
    ) {
        allowedHosts.add(`127.0.0.1:${boundPort}`);
        allowedHosts.add(`localhost:${boundPort}`);
    }

    if (!allowedHosts.has(host)) {
        return {
            ok: false,
            status: 403,
            code: 'FORBIDDEN_HOST',
            message:
                'Host header must target loopback 127.0.0.1 or localhost',
        };
    }

    return { ok: true };
}

function redactManualProxyCredentials(proxyStr) {
    if (typeof proxyStr !== 'string') {
        return undefined;
    }
    const trimmed = proxyStr.trim();
    if (!trimmed) {
        return undefined;
    }

    if (
        !trimmed.includes('://') &&
        !trimmed.includes('@') &&
        !trimmed.startsWith('[')
    ) {
        const parts = trimmed.split(':');
        if (parts.length >= 4 && /^\d+$/.test(parts[1])) {
            return `${parts[0]}:${parts[1]}:[redacted]`;
        }
    }

    const hasScheme = trimmed.includes('://');
    try {
        const parsed = new URL(hasScheme ? trimmed : `http://${trimmed}`);
        if (parsed.username || parsed.password) {
            const pathSuffix =
                parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
            const prefix = hasScheme ? `${parsed.protocol}//` : '';
            return `${prefix}[redacted]@${parsed.host}${pathSuffix}`;
        }
        return trimmed;
    } catch {
        return trimmed.replace(/(\/\/|^)[^/\s@]+@/g, '$1[redacted]@');
    }
}

export function normalizeCdpConnectionInfo(connectionInfo) {
    if (!connectionInfo || typeof connectionInfo !== 'object') {
        return null;
    }
    let debugPort = connectionInfo.debugPort;
    const wsEndpoint =
        typeof connectionInfo.wsEndpoint === 'string' &&
        connectionInfo.wsEndpoint.trim()
            ? connectionInfo.wsEndpoint.trim()
            : typeof connectionInfo.webSocketDebuggerUrl === 'string' &&
                connectionInfo.webSocketDebuggerUrl.trim()
              ? connectionInfo.webSocketDebuggerUrl.trim()
              : null;

    if (
        (!Number.isInteger(debugPort) || debugPort <= 0) &&
        wsEndpoint
    ) {
        try {
            const parsedWs = new URL(wsEndpoint);
            const parsedPort = Number(parsedWs.port);
            if (Number.isInteger(parsedPort) && parsedPort > 0) {
                debugPort = parsedPort;
            }
        } catch {
            // ignore unparseable wsEndpoint
        }
    }

    if (!Number.isInteger(debugPort) || debugPort <= 0) {
        return null;
    }

    return {
        debugPort,
        httpEndpoint:
            typeof connectionInfo.httpEndpoint === 'string' &&
            connectionInfo.httpEndpoint.trim()
                ? connectionInfo.httpEndpoint.trim()
                : `http://127.0.0.1:${debugPort}`,
        wsEndpoint,
        debuggerAddress:
            typeof connectionInfo.debuggerAddress === 'string' &&
            connectionInfo.debuggerAddress.trim()
                ? connectionInfo.debuggerAddress.trim()
                : `127.0.0.1:${debugPort}`,
    };
}

export function sanitizeProxyForAutomation(proxySummary) {
    if (!proxySummary || typeof proxySummary !== 'object') {
        return null;
    }
    return {
        id: proxySummary.id,
        name: typeof proxySummary.name === 'string' ? proxySummary.name : '',
        protocol:
            typeof proxySummary.protocol === 'string' && proxySummary.protocol
                ? proxySummary.protocol
                : 'sing-box',
        status:
            typeof proxySummary.status === 'string' && proxySummary.status
                ? proxySummary.status
                : 'stopped',
        exitInfo:
            proxySummary.exitInfo && typeof proxySummary.exitInfo === 'object'
                ? structuredClone(proxySummary.exitInfo)
                : { status: 'idle' },
    };
}

export function sanitizeProfileForAutomation(
    env,
    guardedCdp = null,
    proxySummary = null,
    isActiveTarget = false,
    activeCdpSessions = undefined,
) {
    if (!env || typeof env !== 'object') {
        return null;
    }
    const sanitizedManagedProxy = proxySummary
        ? sanitizeProxyForAutomation(proxySummary)
        : null;

    let cdp = null;
    if (
        guardedCdp &&
        typeof guardedCdp === 'object' &&
        typeof guardedCdp.wsEndpoint === 'string' &&
        guardedCdp.wsEndpoint.trim()
    ) {
        cdp = {
            wsEndpoint: guardedCdp.wsEndpoint.trim(),
            ...(typeof guardedCdp.httpEndpoint === 'string' &&
            guardedCdp.httpEndpoint.trim()
                ? { httpEndpoint: guardedCdp.httpEndpoint.trim() }
                : {}),
        };
    }

    const sessionCount = Math.max(
        0,
        Number(
            activeCdpSessions !== undefined
                ? activeCdpSessions
                : env.activeCdpSessions,
        ) || 0,
    );

    const result = {
        id: env.id,
        name: env.name,
        groupName: env.groupName,
        notes: typeof env.notes === 'string' ? env.notes : '',
        tags: Array.isArray(env.tags) ? [...env.tags] : [],
        proxy: redactManualProxyCredentials(env.proxy),
        proxyId: env.proxyId || undefined,
        proxyLabel: env.proxyLabel || undefined,
        userAgent: env.userAgent || undefined,
        timezone: env.timezone || undefined,
        language: env.language || undefined,
        startupUrl: env.startupUrl || undefined,
        browserEngine: env.browserEngine || 'system-chrome',
        ...(env.browserEngine === 'fingerprint-chromium' && env.kernelId ? { kernelId: env.kernelId } : {}),
        fingerprintConfig: env.fingerprintConfig
            ? structuredClone(env.fingerprintConfig)
            : undefined,
        createdAt: env.createdAt,
        lastUsed: env.lastUsed,
        isRunning: Boolean(env.isRunning || cdp),
        isActiveTarget: Boolean(isActiveTarget),
        activeCdpSessions: sessionCount,
        aiConnected: sessionCount > 0,
        cdp,
    };

    if (sanitizedManagedProxy) {
        result.managedProxy = sanitizedManagedProxy;
    }

    return result;
}

function redactSensitiveText(text) {
    return text
        .replace(/\/t\/[^/\s"'?#]+/g, '/t/[redacted]')
        .replace(/mc_live_[A-Za-z0-9_-]+/g, 'mc_live_[redacted]')
        .replace(
            /Bearer[ \t]+(?!token\b|auth(?:orization)?\b|header\b)[^\s]+/gi,
            'Bearer [redacted]',
        )
        .replace(
            /(https?|socks5h?|socks|vless|vmess|trojan|ss|hy2|hysteria2|tuic):\/\/[^/\s@]+@/gi,
            '$1://[redacted]@',
        )
        .replace(
            /\b((?:[0-9]{1,3}\.){3}[0-9]{1,3}):(\d{1,5}):([^:\s]+):([^\s]+)/g,
            (full, ip, port) => (isIP(ip) ? `${ip}:${port}:[redacted]` : full),
        )
        .replace(/([A-Za-z]:\\Users\\|\/Users\/|\/home\/)[^\\/\s]+/g, '$1[user]');
}

export function sanitizeAutomationErrorMessage(
    error,
    fallbackMessage = 'Operation failed',
) {
    const raw =
        error instanceof Error
            ? error.message
            : typeof error === 'string'
              ? error
              : '';
    if (!raw || !raw.trim()) {
        return fallbackMessage;
    }
    const meaningfulLines = raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !/^at\s+/.test(line))
        .slice(0, 6);
    if (meaningfulLines.length === 0) {
        return fallbackMessage;
    }
    return redactSensitiveText(meaningfulLines.join(' | ')).slice(0, 800);
}

const REDACTED_DETAIL_KEY_RE =
    /(token|secret|password|passwd|cookie|authorization|credential|apikey|api_key|privatekey|private_key)/i;

export function sanitizeAutomationErrorDetails(value, depth = 0) {
    if (value === undefined || value === null) {
        return undefined;
    }
    if (typeof value === 'boolean' || typeof value === 'number') {
        return Number.isNaN(value) ? undefined : value;
    }
    if (typeof value === 'string') {
        return redactSensitiveText(value.replace(/\r?\n/g, ' ').trim()).slice(
            0,
            500,
        );
    }
    if (depth >= 4) {
        return undefined;
    }
    if (Array.isArray(value)) {
        return value
            .slice(0, 25)
            .map((item) => sanitizeAutomationErrorDetails(item, depth + 1))
            .filter((item) => item !== undefined);
    }
    if (typeof value === 'object') {
        const out = {};
        let count = 0;
        for (const [k, v] of Object.entries(value)) {
            if (count >= 25) break;
            if (REDACTED_DETAIL_KEY_RE.test(k)) {
                out[k] = '[redacted]';
                count += 1;
                continue;
            }
            const clean = sanitizeAutomationErrorDetails(v, depth + 1);
            if (clean !== undefined) {
                out[k] = clean;
                count += 1;
            }
        }
        return Object.keys(out).length > 0 ? out : undefined;
    }
    return undefined;
}

const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hasControlCharacters(value) {
    return [...value].some((char) => {
        const code = char.charCodeAt(0);
        return code < 32 || code === 127;
    });
}

export function createValidationError(
    message,
    code = 'VALIDATION_ERROR',
    statusCode = 400,
    details = undefined,
) {
    const error = new Error(message);
    error.code = code;
    error.statusCode = statusCode;
    if (details && typeof details === 'object') {
        error.details = details;
    }
    return error;
}

export function validateUuid(value, label = 'id') {
    if (typeof value !== 'string' || !UUID_REGEX.test(value.trim())) {
        throw createValidationError(
            `Invalid ${label}: expected a valid UUID`,
            'INVALID_ID',
            400,
        );
    }
    return value.trim().toLowerCase();
}

export function validateOptionalString(
    value,
    label = 'value',
    { maxLength = 500, allowNewlines = false } = {},
) {
    if (value === undefined || value === null) {
        return undefined;
    }
    if (typeof value !== 'string') {
        throw createValidationError(
            `${label} must be a string`,
            'INVALID_INPUT',
            400,
        );
    }
    const trimmed = value.trim();
    if (trimmed.length > maxLength) {
        throw createValidationError(
            `${label} must not exceed ${maxLength} characters`,
            'INVALID_INPUT',
            400,
        );
    }
    if (!allowNewlines && hasControlCharacters(trimmed)) {
        throw createValidationError(
            `${label} contains invalid control characters`,
            'INVALID_INPUT',
            400,
        );
    }
    return trimmed;
}

function checkKeys(args, keys) {
    const unknownKeys = Object.keys(args).filter((key) => !keys.includes(key));
    if (unknownKeys.length > 0) {
        throw createValidationError(
            `Unknown tool argument(s): ${unknownKeys.join(', ')}. Allowed arguments: ${keys.join(', ')}`,
            'INVALID_INPUT',
            400,
            {
                unknownKeys,
                allowedKeys: [...keys],
            },
        );
    }
}

export function validateProfileAction(args, start = false) {
    checkKeys(
        args,
        start
            ? ['profileId', 'name', 'setActive', 'background']
            : ['profileId', 'name', 'clearCache', 'force'],
    );
    const profileId = args.profileId == null ? undefined : validateUuid(args.profileId, 'profileId');
    const name = validateOptionalString(args.name, 'name', { maxLength: 120 });
    if (Boolean(profileId) === Boolean(name)) {
        throw createValidationError('Exactly one of profileId or name is required', 'INVALID_INPUT', 400);
    }
    if (start) {
        if (args.setActive !== undefined && typeof args.setActive !== 'boolean') {
            throw createValidationError('setActive must be a boolean', 'INVALID_INPUT', 400);
        }
        if (args.background !== undefined && typeof args.background !== 'boolean') {
            throw createValidationError('background must be a boolean', 'INVALID_INPUT', 400);
        }
        return {
            profileId,
            name,
            setActive: args.setActive ?? true,
            ...(typeof args.setActive === 'boolean'
                ? { explicitSetActive: args.setActive }
                : {}),
            background: args.background ?? true,
        };
    }
    if (args.clearCache !== undefined && typeof args.clearCache !== 'boolean') {
        throw createValidationError('clearCache must be a boolean', 'INVALID_INPUT', 400);
    }
    if (args.force !== undefined && typeof args.force !== 'boolean') {
        throw createValidationError('force must be a boolean', 'INVALID_INPUT', 400);
    }
    return {
        profileId,
        name,
        ...(args.clearCache ? { clearCache: true } : {}),
        ...(args.force ? { force: true } : {}),
    };
}

const VALID_PROFILE_STATUS_FILTERS = new Set([
    'all',
    'running',
    'stopped',
    'idle',
]);

export function validateProfileListFilters(raw = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw createValidationError(
            'Profile filters must be an object',
            'INVALID_FILTER',
            400,
        );
    }
    checkKeys(raw, ['group', 'tag', 'name', 'query', 'status', 'view', 'limit', 'offset']);
    if (raw.view !== undefined && !['summary', 'detail'].includes(raw.view)) {
        throw createValidationError('Invalid profile view', 'INVALID_FILTER', 400);
    }
    for (const [key, min, max] of [['limit', 1, 200], ['offset', 0, Number.MAX_SAFE_INTEGER]]) {
        if (raw[key] !== undefined && (!Number.isSafeInteger(raw[key]) || raw[key] < min || raw[key] > max)) {
            throw createValidationError('Invalid pagination parameter', 'INVALID_FILTER', 400);
        }
    }
    const group = validateOptionalString(raw.group, 'group', { maxLength: 120 });
    const tag = validateOptionalString(raw.tag, 'tag', { maxLength: 60 });
    const name = validateOptionalString(raw.name, 'name', { maxLength: 120 });
    const query = validateOptionalString(raw.query, 'query', { maxLength: 200 });
    const rawStatus =
        raw.status === undefined || raw.status === null || raw.status === ''
            ? 'all'
            : raw.status;
    if (
        typeof rawStatus !== 'string' ||
        !VALID_PROFILE_STATUS_FILTERS.has(rawStatus)
    ) {
        throw createValidationError(
            'status must be one of: all, running, stopped, idle',
            'INVALID_FILTER',
            400,
        );
    }
    return {
        group: group || undefined,
        tag: tag || undefined,
        name: name || undefined,
        status: rawStatus,
        query: query || undefined,
        ...(raw.view && { view: raw.view }),
        ...(raw.limit !== undefined && { limit: raw.limit }),
        ...(raw.offset !== undefined && { offset: raw.offset }),
    };
}

const VALID_MANAGE_PROFILE_ACTIONS = new Set([
    'create',
    'clone',
    'rotate_ip',
    'clear_cache',
    'export_cookies',
    'import_cookies',
    'request_assistance',
    'card_mode',
    'request_fill',
    'fill_field',
    'cancel_fill',
    'fill_check',
    'assistance_status',
    'identity_catalog',
    'use_identity',
]);

export const ASSISTANCE_REASONS = Object.freeze(['blocked', 'identity', 'login', 'card']);
// Accept previously installed v0.23 skills without advertising verification as a workflow.
const LEGACY_VERIFICATION_STATES = Object.freeze([
    'checking',
    'passed',
    'challenge',
    'rejected',
    'unknown',
]);

export function validateManageProfileArgs(raw = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw createValidationError(
            'Manage profile arguments must be an object',
            'INVALID_INPUT',
            400,
        );
    }
    const action = typeof raw.action === 'string' ? raw.action.trim() : '';
    if (action !== 'create' && raw.kernelId !== undefined) {
        throw createValidationError('kernelId is only valid for create', 'INVALID_INPUT', 400);
    }
    if (action === 'card_mode') {
        if (Object.keys(raw).some((key) => key !== 'action' && key !== 'profileId'))
            throw createValidationError('Card mode is read-only. Pass just the profileId.', 'INVALID_INPUT');
        return { action, profileId: validateUuid(raw.profileId, 'profileId') };
    }
    if (action === 'fill_field' || action === 'cancel_fill') {
        const profileId = validateUuid(raw.profileId, 'profileId');
        const requestId = validateUuid(raw.requestId, 'requestId');
        const keys = ['action', 'profileId', 'requestId'];
        if (action === 'fill_field') {
            keys.push('placeholder');
            const role = placeholderRole(raw.placeholder);
            if (!role || role === 'cardNumber') {
                throw createValidationError('Expected an approved follow-up placeholder', 'INVALID_INPUT');
            }
        }
        if (Object.keys(raw).some((key) => !keys.includes(key)))
            throw createValidationError('Unexpected field argument', 'INVALID_INPUT');
        return { action, profileId, requestId, ...(action === 'fill_field' ? {placeholder:raw.placeholder} : {}) };
    }
    if (action === 'request_fill' || action === 'fill_check') {
        const profileId = validateUuid(raw.profileId, 'profileId');
        const { reason, clientId } = raw;
        const keys = ['action', 'profileId', 'reason', 'origin'];
        if (action === 'request_fill') keys.push('clientId');
        const mode = raw.fillMode === undefined ? 'form' : raw.fillMode;
        if (reason === 'card') {
            keys.push('fillMode');
            if (mode === 'form') keys.push('cardHints');
            else if (mode === 'focused') keys.push('placeholder');
        }
        if (!['form','focused'].includes(mode) ||
            (mode === 'focused' && (placeholderRole(raw.placeholder) !== 'cardNumber' ||
                typeof raw.origin !== 'string' || !raw.origin.startsWith('https://'))))
            throw createValidationError('Focused mode starts at the card number on an HTTPS merchant.', 'INVALID_INPUT');
        if (
            !['card', 'identity'].includes(reason) ||
            (clientId !== undefined && !['pi', 'codex', 'claude', 'other'].includes(clientId)) ||
            Object.keys(raw).some((key) => !keys.includes(key))
        ) {
            throw createValidationError('Expected profileId, reason and top-level origin. Only card requests accept positional cardHints. Only request_fill accepts a client label.', 'INVALID_INPUT');
        }
        let cardHints;
        if (raw.cardHints !== undefined) {
            try {
                cardHints = normalizeCardHints(raw.cardHints);
            } catch {
                throw createValidationError('Expected unique card field positions with a number and complete expiry.', 'INVALID_INPUT');
            }
        }
        try {
            return { action, profileId, reason, origin: normalizeOrigin(raw.origin),
                ...(mode === 'focused' ? {fillMode: mode, placeholder:raw.placeholder} : {}),
                ...(clientId ? { clientId } : {}), ...(cardHints ? { cardHints } : {}) };
        } catch {
            throw createValidationError('An exact site origin is required', 'INVALID_INPUT');
        }
    }
    if (action === 'identity_catalog' || action === 'use_identity') {
        const profileId = validateUuid(raw.profileId, 'profileId');
        const allowed = ['action', 'profileId', 'origin', 'clientId'];
        if (action === 'use_identity') allowed.push('fields', 'grantId');
        if (
            !/^[a-zA-Z0-9_.-]{1,48}$/.test(raw.clientId || '') ||
            typeof raw.clientId !== 'string' ||
            typeof raw.origin !== 'string' ||
            raw.origin.length > 512 ||
            Object.keys(raw).some((key) => !allowed.includes(key))
        ) {
            throw createValidationError(
                'Expected only a profile, site and client label',
                'INVALID_INPUT',
            );
        }
        const result = { action, profileId, clientId: raw.clientId, origin: raw.origin };
        if (action === 'use_identity') {
            if (
                !Array.isArray(raw.fields) ||
                !raw.fields.length ||
                raw.fields.length > 24 ||
                raw.fields.some((key) => typeof key !== 'string' || key.length > 64)
            ) {
                throw createValidationError(
                    'Expected authorized field names only',
                    'INVALID_INPUT',
                );
            }
            return { ...result, grantId: validateUuid(raw.grantId, 'grantId'), fields: raw.fields };
        }
        return result;
    }
    if (action === 'request_assistance' || action === 'assistance_status') {
        const profileId = validateUuid(raw.profileId, 'profileId');
        const allowed =
            action === 'assistance_status'
                ? ['action', 'profileId', 'requestId']
                : ['action', 'profileId', 'reason', 'verificationState'];
        if (Object.keys(raw).some((key) => !allowed.includes(key))) {
            throw createValidationError('Unexpected assistance argument', 'INVALID_INPUT');
        }
        if (action === 'assistance_status') {
            return { action, profileId, requestId: validateUuid(raw.requestId, 'requestId') };
        }
        const { reason, verificationState } = raw;
        if (reason === 'verification' && LEGACY_VERIFICATION_STATES.includes(verificationState)) {
            return { action, profileId, reason, verificationState };
        }
        if (!ASSISTANCE_REASONS.includes(reason) || verificationState !== undefined) {
            throw createValidationError('Invalid assistance reason', 'INVALID_INPUT');
        }
        return { action, profileId, reason };
    }
    checkKeys(raw, [
        'action',
        'profileId',
        'name',
        'newName',
        'groupName',
        'notes',
        'browserEngine',
        'kernelId',
        'proxyId',
        'tags',
        'startupUrl',
        'format',
        'cookiesText',
        'cookies',
    ]);

    if (!VALID_MANAGE_PROFILE_ACTIONS.has(action)) {
        throw createValidationError(
            'action must be one of: ' + [...VALID_MANAGE_PROFILE_ACTIONS].join(', '),
            'INVALID_INPUT',
            400,
        );
    }

    if (action === 'create') {
        const name = validateOptionalString(raw.name, 'name', { maxLength: 120 });
        if (!name) {
            throw createValidationError(
                'name is required when action is create',
                'INVALID_INPUT',
                400,
            );
        }
        const groupName =
            validateOptionalString(raw.groupName, 'groupName', {
                maxLength: 120,
            }) || '用户分组';
        const notes =
            validateOptionalString(raw.notes, 'notes', {
                maxLength: 1000,
                allowNewlines: true,
            }) || '';
        let browserEngine;
        if (raw.browserEngine !== undefined && raw.browserEngine !== null) {
            if (
                raw.browserEngine !== 'system-chrome' &&
                raw.browserEngine !== 'fingerprint-chromium'
            ) {
                throw createValidationError(
                    'browserEngine must be system-chrome or fingerprint-chromium',
                    'INVALID_INPUT',
                    400,
                );
            }
            browserEngine = raw.browserEngine;
        }
        if (raw.kernelId !== undefined &&
            (browserEngine !== 'fingerprint-chromium' || !isKernelId(raw.kernelId))) {
            throw createValidationError('Invalid kernelId for browserEngine', 'INVALID_INPUT', 400);
        }
        const proxyId =
            raw.proxyId === undefined || raw.proxyId === null || raw.proxyId === ''
                ? undefined
                : validateUuid(raw.proxyId, 'proxyId');
        let tags;
        if (raw.tags !== undefined) {
            if (!Array.isArray(raw.tags) || raw.tags.length > 20) {
                throw createValidationError(
                    'tags must be an array of at most 20 strings',
                    'INVALID_INPUT',
                    400,
                );
            }
            tags = raw.tags
                .map((item) =>
                    validateOptionalString(item, 'tag', { maxLength: 40 }),
                )
                .filter(Boolean);
        }
        let startupUrl;
        if (
            raw.startupUrl !== undefined &&
            raw.startupUrl !== null &&
            raw.startupUrl !== ''
        ) {
            const cleanedUrl = validateOptionalString(
                raw.startupUrl,
                'startupUrl',
                { maxLength: 2048 },
            );
            try {
                const parsed = new URL(cleanedUrl);
                if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
                    throw new Error('protocol');
                }
                startupUrl = parsed.toString();
            } catch {
                throw createValidationError(
                    'startupUrl must be a valid http:// or https:// URL',
                    'INVALID_INPUT',
                    400,
                );
            }
        }
        return {
            action: 'create',
            name,
            groupName,
            notes,
            ...(browserEngine ? { browserEngine } : {}),
            ...(raw.kernelId ? { kernelId: raw.kernelId } : {}),
            ...(proxyId ? { proxyId } : {}),
            ...(tags ? { tags } : {}),
            ...(startupUrl ? { startupUrl } : {}),
        };
    }

    const profileId =
        raw.profileId == null ? undefined : validateUuid(raw.profileId, 'profileId');
    const name = validateOptionalString(raw.name, 'name', { maxLength: 120 });
    if (Boolean(profileId) === Boolean(name)) {
        throw createValidationError(
            'Exactly one of profileId or name is required',
            'INVALID_INPUT',
            400,
        );
    }

    if (action === 'clone') {
        const newName = validateOptionalString(raw.newName, 'newName', {
            maxLength: 120,
        });
        return {
            action: 'clone',
            profileId,
            name,
            ...(newName ? { newName } : {}),
        };
    }

    if (action === 'export_cookies') {
        const format =
            raw.format === undefined || raw.format === null || raw.format === ''
                ? 'json'
                : raw.format;
        if (format !== 'json' && format !== 'netscape') {
            throw createValidationError(
                'format must be json or netscape',
                'INVALID_INPUT',
                400,
            );
        }
        return {
            action: 'export_cookies',
            profileId,
            name,
            format,
        };
    }

    if (action === 'import_cookies') {
        const rawCookiePayload =
            raw.cookiesText !== undefined
                ? raw.cookiesText
                : Array.isArray(raw.cookies)
                  ? JSON.stringify(raw.cookies)
                  : raw.cookies;
        const cookiesText = validateOptionalString(
            rawCookiePayload,
            'cookiesText',
            { maxLength: 524288, allowNewlines: true },
        );
        if (!cookiesText) {
            throw createValidationError(
                'cookiesText (or cookies) is required when action is import_cookies',
                'INVALID_INPUT',
                400,
            );
        }
        return {
            action: 'import_cookies',
            profileId,
            name,
            cookiesText,
        };
    }

    return {
        action,
        profileId,
        name,
    };
}
