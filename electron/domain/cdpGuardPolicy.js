/**
 * Pure CDP Guard Domain Policy (Zero I/O, Zero Network).
 *
 * Inspects client->browser CDP JSON-RPC frames and rewrites CDP HTTP/WS discovery payloads
 * so external Playwright / Puppeteer / MCP clients cannot clobber Cabin's C++ fingerprint
 * or proxy-matched timezone/locale/geolocation, nor create empty incognito contexts, while
 * optionally shaping automated CDP text/key input into natural human keystroke dynamics.
 */
import {
    buildAdaptiveCdpTypingPlan,
    isPauseBoundaryChar,
    resolveUsKeyboardKeySpec,
    segmentTextToGraphemes,
} from './humanTypingPolicy.js';

export const MAX_CDP_HUMANIZE_INSERT_CHARS = 240;

export const SHIFT_LEFT_DOWN_PARAMS = Object.freeze({
    type: 'rawKeyDown',
    modifiers: 8,
    key: 'Shift',
    code: 'ShiftLeft',
    windowsVirtualKeyCode: 16,
    nativeVirtualKeyCode: 16,
    location: 1,
});

export const SHIFT_LEFT_UP_PARAMS = Object.freeze({
    type: 'keyUp',
    modifiers: 0,
    key: 'Shift',
    code: 'ShiftLeft',
    windowsVirtualKeyCode: 16,
    nativeVirtualKeyCode: 16,
    location: 1,
});

export const IGNORED_CDP_OVERRIDE_METHODS = new Set([
    'Emulation.setUserAgentOverride',
    'Network.setUserAgentOverride',
    'Emulation.setTimezoneOverride',
    'Emulation.setLocaleOverride',
    'Emulation.setGeolocationOverride',
    'Emulation.clearGeolocationOverride',
    'Emulation.setDeviceMetricsOverride',
    'Emulation.clearDeviceMetricsOverride',
]);

export const BLOCKED_CDP_CONTEXT_METHODS = new Set([
    'Target.createBrowserContext',
]);

function decodeRawText(rawData) {
    if (typeof rawData === 'string') {
        return rawData;
    }
    if (Buffer.isBuffer(rawData)) {
        return rawData.toString('utf8');
    }
    if (rawData instanceof ArrayBuffer) {
        return Buffer.from(rawData).toString('utf8');
    }
    if (Array.isArray(rawData)) {
        return Buffer.concat(rawData).toString('utf8');
    }
    return null;
}

function decodePrefixText(rawData, maxBytes = 256) {
    if (typeof rawData === 'string') {
        return rawData.slice(0, maxBytes);
    }
    if (Buffer.isBuffer(rawData)) {
        return rawData.subarray(0, maxBytes).toString('utf8');
    }
    if (rawData instanceof ArrayBuffer) {
        return Buffer.from(rawData, 0, Math.min(rawData.byteLength, maxBytes)).toString('utf8');
    }
    if (Array.isArray(rawData) && rawData.length > 0) {
        const chunks = [];
        let collected = 0;
        for (const chunk of rawData) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            const take = Math.min(buf.length, maxBytes - collected);
            if (take > 0) {
                chunks.push(buf.subarray(0, take));
                collected += take;
            }
            if (collected >= maxBytes) break;
        }
        return Buffer.concat(chunks).toString('utf8');
    }
    return null;
}

export function getRawFrameByteLength(rawData) {
    if (typeof rawData === 'string') {
        return Buffer.byteLength(rawData);
    }
    if (Buffer.isBuffer(rawData)) {
        return rawData.length;
    }
    if (rawData instanceof ArrayBuffer) {
        return rawData.byteLength;
    }
    if (Array.isArray(rawData)) {
        let total = 0;
        for (const chunk of rawData) {
            total += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk));
        }
        return total;
    }
    return 0;
}

const CDP_RESPONSE_PREFIX_ID_RE =
    /^\s*\{\s*(?:"sessionId"\s*:\s*"(?:[^"\\]|\\.)*"\s*,\s*)?"id"\s*:\s*(\d+|"(?:[^"\\]|\\.)*")/;

/**
 * Extract CDP request metadata (`id`, `method`, `sessionId`) from a client->browser frame.
 *
 * @param {unknown} rawData
 * @returns {{ id: number | string, method: string, sessionId?: string } | null}
 */
export function extractCdpRequestMeta(rawData) {
    const byteLen = getRawFrameByteLength(rawData);
    if (byteLen === 0) return null;
    if (byteLen <= 65536) {
        const text = decodeRawText(rawData);
        if (!text || !text.includes('"id"')) return null;
        try {
            const parsed = JSON.parse(text);
            if (
                parsed &&
                typeof parsed === 'object' &&
                !Array.isArray(parsed) &&
                (typeof parsed.id === 'number' || typeof parsed.id === 'string') &&
                typeof parsed.method === 'string' &&
                parsed.method
            ) {
                return {
                    id: parsed.id,
                    method: parsed.method,
                    sessionId:
                        typeof parsed.sessionId === 'string' && parsed.sessionId
                            ? parsed.sessionId
                            : undefined,
                };
            }
        } catch {
            return null;
        }
        return null;
    }

    const prefix = decodePrefixText(rawData, 512);
    if (!prefix) return null;
    const idMatch = prefix.match(/"id"\s*:\s*(\d+|"(?:[^"\\]|\\.)*")/);
    const methodMatch = prefix.match(/"method"\s*:\s*"([^"]+)"/);
    if (!idMatch || !methodMatch) return null;
    let id;
    try {
        id = idMatch[1].startsWith('"') ? JSON.parse(idMatch[1]) : Number(idMatch[1]);
    } catch {
        return null;
    }
    const sessionMatch = prefix.match(/"sessionId"\s*:\s*"([^"]+)"/);
    return {
        id,
        method: methodMatch[1],
        sessionId: sessionMatch ? sessionMatch[1] : undefined,
    };
}

/**
 * Extract top-level JSON-RPC response `id` from an upstream Chromium CDP frame in O(1)
 * without parsing multi-megabyte screenshot or DOM snapshot payloads.
 *
 * @param {unknown} rawData
 * @returns {number | string | null}
 */
export function extractCdpResponseId(rawData) {
    const prefix = decodePrefixText(rawData, 256);
    if (!prefix) return null;
    const match = CDP_RESPONSE_PREFIX_ID_RE.exec(prefix);
    if (match) {
        try {
            return match[1].startsWith('"') ? JSON.parse(match[1]) : Number(match[1]);
        } catch {
            return null;
        }
    }
    const byteLen = getRawFrameByteLength(rawData);
    if (byteLen > 0 && byteLen <= 2048) {
        const text = decodeRawText(rawData);
        if (text && text.includes('"id"') && !text.includes('"method"')) {
            try {
                const parsed = JSON.parse(text);
                if (
                    parsed &&
                    typeof parsed === 'object' &&
                    !Array.isArray(parsed) &&
                    (typeof parsed.id === 'number' || typeof parsed.id === 'string')
                ) {
                    return parsed.id;
                }
            } catch {
                return null;
            }
        }
    }
    return null;
}

/**
 * Extract CDP `sessionId` string from a client frame when a session queue is draining.
 *
 * @param {unknown} rawData
 * @returns {string}
 */
export function extractCdpFrameSessionKey(rawData) {
    const text = decodeRawText(rawData);
    if (!text || !text.includes('sessionId')) {
        return '__root__';
    }
    try {
        const parsed = JSON.parse(text);
        return typeof parsed?.sessionId === 'string' && parsed.sessionId
            ? parsed.sessionId
            : '__root__';
    } catch {
        return '__root__';
    }
}

/**
 * Convert a single `humanTypingPolicy` step into pre-dwell and post-dwell CDP command descriptors.
 *
 * @param {{ spec: any, delayBeforeMs: number, dwellMs: number }} step
 * @param {boolean} shiftDown
 */
export function buildCdpCommandsForTypingStep(step, shiftDown) {
    const { spec } = step;
    /** @type {Array<{ method: string, params: Record<string, any> }>} */
    const beforeDwell = [];
    /** @type {Array<{ method: string, params: Record<string, any> }>} */
    const afterDwell = [];
    let nextShiftDown = Boolean(shiftDown);

    if (spec.kind === 'insert-text') {
        if (nextShiftDown) {
            beforeDwell.push({
                method: 'Input.dispatchKeyEvent',
                params: { ...SHIFT_LEFT_UP_PARAMS },
            });
            nextShiftDown = false;
        }
        beforeDwell.push({
            method: 'Input.insertText',
            params: { text: spec.text },
        });
        return { beforeDwell, afterDwell, nextShiftDown };
    }

    const needShift = Boolean(spec.shift);
    if (needShift && !nextShiftDown) {
        beforeDwell.push({
            method: 'Input.dispatchKeyEvent',
            params: { ...SHIFT_LEFT_DOWN_PARAMS },
        });
        nextShiftDown = true;
    } else if (!needShift && nextShiftDown) {
        beforeDwell.push({
            method: 'Input.dispatchKeyEvent',
            params: { ...SHIFT_LEFT_UP_PARAMS },
        });
        nextShiftDown = false;
    }

    const modifiers = nextShiftDown ? 8 : 0;
    const keyCode = spec.keyCode || 0;

    beforeDwell.push({
        method: 'Input.dispatchKeyEvent',
        params: {
            type: 'rawKeyDown',
            modifiers,
            key: spec.key || '',
            code: spec.code || '',
            windowsVirtualKeyCode: keyCode,
            nativeVirtualKeyCode: keyCode,
        },
    });

    if (spec.text) {
        beforeDwell.push({
            method: 'Input.dispatchKeyEvent',
            params: {
                type: 'char',
                modifiers,
                key: spec.key || '',
                code: spec.code || '',
                text: spec.text,
                unmodifiedText: spec.unmodified ?? spec.text,
                windowsVirtualKeyCode: keyCode,
                nativeVirtualKeyCode: keyCode,
            },
        });
    }

    afterDwell.push({
        method: 'Input.dispatchKeyEvent',
        params: {
            type: 'keyUp',
            modifiers,
            key: spec.key || '',
            code: spec.code || '',
            windowsVirtualKeyCode: keyCode,
            nativeVirtualKeyCode: keyCode,
        },
    });

    return { beforeDwell, afterDwell, nextShiftDown };
}

/**
 * Inspect an incoming client CDP message and decide whether to forward, synthesize a guard reply,
 * expand `Input.insertText` into human keystrokes, or pace zero-delay `Input.dispatchKeyEvent` bursts.
 *
 * @param {unknown} rawData
 * @param {{
 *   humanizeInput?: boolean,
 *   speed?: 'careful' | 'normal' | 'fast',
 *   maxBudgetMs?: number,
 *   randInt?: (min: number, max: number) => number,
 * }} [options]
 */
export function inspectClientCdpMessage(rawData, options = {}) {
    const text = decodeRawText(rawData);
    if (!text) {
        return { action: 'forward' };
    }

    const humanizeInput = Boolean(options?.humanizeInput);

    if (
        !text.includes('Override') &&
        !text.includes('createBrowserContext') &&
        (!humanizeInput ||
            (!text.includes('Input.insertText') &&
                !text.includes('Input.dispatchKeyEvent') &&
                !text.includes('Input.dispatchMouseEvent')))
    ) {
        return { action: 'forward' };
    }

    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        return { action: 'forward' };
    }

    if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        typeof parsed.method !== 'string'
    ) {
        return { action: 'forward' };
    }

    const { id, method, sessionId } = parsed;
    if (id === undefined || id === null) {
        return { action: 'forward' };
    }

    const normalizedSessionId =
        typeof sessionId === 'string' && sessionId ? sessionId : undefined;

    if (IGNORED_CDP_OVERRIDE_METHODS.has(method)) {
        const payload = { id, result: {} };
        if (normalizedSessionId) {
            payload.sessionId = normalizedSessionId;
        }
        return {
            action: 'reply',
            reason: 'ignored_override',
            method,
            payload,
        };
    }

    if (BLOCKED_CDP_CONTEXT_METHODS.has(method)) {
        const payload = {
            id,
            error: {
                code: -32000,
                message:
                    'Cabin CDP Guard: Do not call browser.newContext() (Target.createBrowserContext), which opens an empty incognito context without profile cookies. Use browser.contexts()[0] instead.',
            },
        };
        if (normalizedSessionId) {
            payload.sessionId = normalizedSessionId;
        }
        return {
            action: 'reply',
            reason: 'blocked_incognito_context',
            method,
            payload,
        };
    }

    if (!humanizeInput) {
        return { action: 'forward' };
    }

    if (method === 'Input.insertText') {
        const rawText = parsed.params?.text;
        if (typeof rawText !== 'string' || rawText.length === 0) {
            return { action: 'forward' };
        }
        const graphemes = segmentTextToGraphemes(rawText);
        if (
            graphemes.length === 0 ||
            graphemes.length > MAX_CDP_HUMANIZE_INSERT_CHARS
        ) {
            return { action: 'forward' };
        }
        if (
            graphemes.length === 1 &&
            resolveUsKeyboardKeySpec(graphemes[0]).kind === 'insert-text'
        ) {
            return {
                action: 'pace_single_insert',
                id,
                sessionId: normalizedSessionId,
                text: graphemes[0],
                isPauseBoundary: isPauseBoundaryChar(graphemes[0]),
            };
        }
        const plan = buildAdaptiveCdpTypingPlan(
            {
                text: rawText,
                speed: options.speed,
                maxBudgetMs: options.maxBudgetMs,
            },
            options.randInt,
        );
        return {
            action: 'humanize_insert_text',
            id,
            sessionId: normalizedSessionId,
            plan,
        };
    }

    if (method === 'Input.dispatchKeyEvent') {
        const params =
            parsed.params && typeof parsed.params === 'object'
                ? parsed.params
                : {};
        const type = typeof params.type === 'string' ? params.type : '';
        const key = typeof params.key === 'string' ? params.key : '';
        const code = typeof params.code === 'string' ? params.code : '';
        const textVal = typeof params.text === 'string' ? params.text : '';
        const mods = Number(params.modifiers) || 0;
        // Skip chord shortcuts carrying Alt (1), Control (2), or Meta (4); Shift (8) is normal typing
        const hasChordModifier = (mods & 7) !== 0;
        const isTypingKey =
            !hasChordModifier &&
            (key.length === 1 ||
                key === 'Tab' ||
                key === 'Enter' ||
                (textVal.length === 1 &&
                    key !== 'Backspace' &&
                    key !== 'Delete'));

        if (
            isTypingKey &&
            (type === 'keyDown' || type === 'rawKeyDown' || type === 'keyUp')
        ) {
            return {
                action: 'pace_key_event',
                id,
                sessionId: normalizedSessionId,
                eventType: type === 'keyUp' ? 'keyUp' : 'keyDown',
                keyToken: code || key,
                isPauseBoundary: isPauseBoundaryChar(textVal || key),
            };
        }
    }

    if (method === 'Input.dispatchMouseEvent') {
        const params =
            parsed.params && typeof parsed.params === 'object'
                ? parsed.params
                : {};
        const type = typeof params.type === 'string' ? params.type : '';
        const x = Number.isFinite(params.x) ? Number(params.x) : 0;
        const y = Number.isFinite(params.y) ? Number(params.y) : 0;
        const buttons = Number(params.buttons) || 0;

        if (type === 'mouseMoved') {
            if (buttons !== 0) {
                return {
                    action: 'track_mouse_drag',
                    id,
                    sessionId: normalizedSessionId,
                    x,
                    y,
                };
            }
            return {
                action: 'humanize_mouse_move',
                id,
                sessionId: normalizedSessionId,
                x,
                y,
                params,
            };
        }

        if (type === 'mousePressed') {
            return {
                action: 'humanize_mouse_press',
                id,
                sessionId: normalizedSessionId,
                x,
                y,
                clickCount: Number(params.clickCount) || 1,
                params,
            };
        }

        if (type === 'mouseReleased') {
            return {
                action: 'humanize_mouse_release',
                id,
                sessionId: normalizedSessionId,
                x,
                y,
                clickCount: Number(params.clickCount) || 1,
                params,
            };
        }

        if (type === 'mouseWheel') {
            return {
                action: 'humanize_mouse_wheel',
                id,
                sessionId: normalizedSessionId,
                x,
                y,
                deltaX: Number(params.deltaX) || 0,
                deltaY: Number(params.deltaY) || 0,
                params,
            };
        }
    }

    return { action: 'forward', sessionId: normalizedSessionId };
}

export function buildGuardedBrowserWsUrl(
    boundPort,
    profileId,
    isActiveSlot = false,
    leaseOwner = '',
) {
    const suffix = isActiveSlot
        ? `/devtools/browser/active/${encodeURIComponent(profileId)}`
        : `/devtools/browser/${encodeURIComponent(profileId)}`;
    const query =
        typeof leaseOwner === 'string' && leaseOwner.trim()
            ? `?leaseOwner=${encodeURIComponent(leaseOwner.trim())}`
            : '';
    return `ws://127.0.0.1:${boundPort}${suffix}${query}`;
}

export function buildGuardedPageWsUrl(boundPort, profileId, targetId, isActiveSlot = false) {
    const prefix = isActiveSlot
        ? `/devtools/page/active/${encodeURIComponent(profileId)}`
        : `/devtools/page/${encodeURIComponent(profileId)}`;
    return `ws://127.0.0.1:${boundPort}${prefix}/${encodeURIComponent(targetId)}`;
}

export function rewriteVersionMetadata(
    rawVersion,
    { boundPort, profileId, isActiveSlot = false, leaseOwner = '' },
) {
    const base =
        rawVersion && typeof rawVersion === 'object' ? { ...rawVersion } : {};
    base.webSocketDebuggerUrl = buildGuardedBrowserWsUrl(
        boundPort,
        profileId,
        isActiveSlot,
        leaseOwner,
    );
    return base;
}

export function rewriteTargetList(
    rawList,
    { boundPort, profileId, isActiveSlot = false, leaseOwner = '' },
) {
    if (!Array.isArray(rawList)) {
        return [];
    }
    const query =
        typeof leaseOwner === 'string' && leaseOwner.trim()
            ? `?leaseOwner=${encodeURIComponent(leaseOwner.trim())}`
            : '';
    return rawList.map((entry) => {
        if (!entry || typeof entry !== 'object') {
            return entry;
        }
        const next = { ...entry };
        const targetId =
            typeof entry.id === 'string' && entry.id.trim()
                ? entry.id.trim()
                : '';
        if (targetId && typeof entry.webSocketDebuggerUrl === 'string') {
            const wsHostPath = `127.0.0.1:${boundPort}${
                isActiveSlot
                    ? `/devtools/page/active/${encodeURIComponent(profileId)}/${encodeURIComponent(targetId)}`
                    : `/devtools/page/${encodeURIComponent(profileId)}/${encodeURIComponent(targetId)}`
            }`;
            next.webSocketDebuggerUrl = `ws://${wsHostPath}${query}`;
            if (typeof next.devtoolsFrontendUrl === 'string') {
                next.devtoolsFrontendUrl = `/devtools/inspector.html?ws=${wsHostPath}`;
            }
        }
        return next;
    });
}

export function parseCdpHttpRoute(pathname) {
    if (pathname === '/json/version' || pathname === '/json/version/') {
        return { kind: 'version', profileId: null, isActiveSlot: true };
    }
    if (
        pathname === '/json' ||
        pathname === '/json/' ||
        pathname === '/json/list' ||
        pathname === '/json/list/'
    ) {
        return { kind: 'list', profileId: null, isActiveSlot: true };
    }

    const scopedMatch = pathname.match(
        /^\/cdp\/([^/]+)\/json(?:\/(version|list))?\/?$/,
    );
    if (scopedMatch) {
        const profileId = decodeURIComponent(scopedMatch[1]);
        const sub = scopedMatch[2] || 'list';
        return {
            kind: sub === 'version' ? 'version' : 'list',
            profileId,
            isActiveSlot: false,
        };
    }

    return null;
}

export function parseCdpWsRoute(pathname) {
    if (pathname === '/devtools/browser' || pathname === '/devtools/browser/') {
        return {
            targetType: 'browser',
            profileId: null,
            targetId: null,
            isActiveSlot: true,
        };
    }

    const activeBrowserMatch = pathname.match(
        /^\/devtools\/browser\/active\/([^/]+)\/?$/,
    );
    if (activeBrowserMatch) {
        return {
            targetType: 'browser',
            profileId: decodeURIComponent(activeBrowserMatch[1]),
            targetId: null,
            isActiveSlot: true,
        };
    }

    const explicitBrowserMatch = pathname.match(
        /^\/devtools\/browser\/([^/]+)\/?$/,
    );
    if (explicitBrowserMatch) {
        return {
            targetType: 'browser',
            profileId: decodeURIComponent(explicitBrowserMatch[1]),
            targetId: null,
            isActiveSlot: false,
        };
    }

    const activePageMatch = pathname.match(
        /^\/devtools\/page\/active\/([^/]+)\/([^/]+)\/?$/,
    );
    if (activePageMatch) {
        return {
            targetType: 'page',
            profileId: decodeURIComponent(activePageMatch[1]),
            targetId: decodeURIComponent(activePageMatch[2]),
            isActiveSlot: true,
        };
    }

    const explicitPageMatch = pathname.match(
        /^\/devtools\/page\/([^/]+)\/([^/]+)\/?$/,
    );
    if (explicitPageMatch) {
        return {
            targetType: 'page',
            profileId: decodeURIComponent(explicitPageMatch[1]),
            targetId: decodeURIComponent(explicitPageMatch[2]),
            isActiveSlot: false,
        };
    }

    return null;
}
