/**
 * Pure Audit & Diagnostics Log Domain Policy (Layer 0: Zero I/O, Zero Electron).
 *
 * Defines Cabin's unified structured audit log schema, privacy redaction rules,
 * automatic profile attribution from legacy runtime logs, 7-day daily single-file
 * rotation (`cabin-YYYY-MM-DD.jsonl`), and cross-category profile timeline filtering.
 */
import { randomUUID } from 'node:crypto';

export const AUDIT_LOG_CATEGORIES = Object.freeze([
    'app',
    'profile',
    'automation',
    'proxy',
]);

export const AUDIT_LOG_ACTORS = Object.freeze([
    'manual',
    'mcp',
    'rest',
    'cdp',
    'system',
]);

export const AUDIT_LOG_LEVELS = Object.freeze([
    'debug',
    'info',
    'warn',
    'error',
]);

export const DEFAULT_LOG_RETENTION_DAYS = 7;
export const DEFAULT_MAX_LOG_FILE_BYTES = 20 * 1024 * 1024; // 20 MiB per daily part
export const DEFAULT_MAX_PARTS_PER_DAY = 3;

const MAX_MESSAGE_LENGTH = 4000;
const MAX_STRING_LENGTH = 32000;
const MAX_OBJECT_ITEMS = 30;
const MAX_DETAIL_DEPTH = 4;
const REDACTED = '[已隐藏]';

const SECRET_FIELD =
    /password|passwd|pwd|username|authorization|cookie|cookies|cookiestext|token|secret|credential|privatekey|apikey|headers|密码|令牌|凭据|^(?:auth|authentication|session|sessionid|env|processenv|text|inputtext|typedtext)$/i;

const CATEGORY_SET = new Set(AUDIT_LOG_CATEGORIES);
const ACTOR_SET = new Set(AUDIT_LOG_ACTORS);
const LEVEL_SET = new Set(AUDIT_LOG_LEVELS);

// Unified daily single-file format (`cabin-YYYY-MM-DD.jsonl`, optional `.p1` overflow part)
// plus legacy per-category prefix support for clean rolling expiry.
const LOG_FILE_RE =
    /^(cabin|app|profile|automation|proxy)-(\d{4}-\d{2}-\d{2})(?:\.p(\d+))?\.jsonl$/;

/**
 * Sanitize arbitrary log text: strip control chars, mask credentials, tokens,
 * URL query/path/userinfo, private keys, and OS home usernames.
 *
 * @param {string} input
 * @returns {string}
 */
export function sanitizeLogText(input) {
    if (typeof input !== 'string') return '';
    return (
        input
            .slice(0, MAX_STRING_LENGTH)
            // Strip terminal escape/control characters from console-originated data.
            // eslint-disable-next-line no-control-regex
            .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
            // eslint-disable-next-line no-control-regex
            .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
            .replace(
                /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g,
                '[私钥已隐藏]',
            )
            .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"']+/gi, (value) => {
                try {
                    const url = new URL(value);
                    if (url.protocol === 'file:') return 'file://[本地路径]';
                    if (!url.host) return '[链接已隐藏]';
                    // Paths can contain session tokens; host is enough for diagnostics.
                    return `${url.protocol}//${url.host}${url.pathname && url.pathname !== '/' ? '/[路径已隐藏]' : '/'}${url.search || url.hash ? '?[参数已隐藏]' : ''}`;
                } catch {
                    return '[链接已隐藏]';
                }
            })
            // Mask OS home usernames across Windows, macOS, and Linux
            .replace(/([A-Za-z]:\\Users\\)([^\\\s"'`]+)/g, '$1[用户]')
            .replace(/(\/Users\/)([^/\s"'`]+)/g, '$1[用户]')
            .replace(/(\/home\/)([^/\s"'`]+)/g, '$1[用户]')
            .replace(/\b(Bearer|Basic)\s+[^\s,;"']+/gi, `$1 ${REDACTED}`)
            .replace(
                /(["']?(?:(?:proxy-)?authorization|(?:set-)?cookie)["']?\s*[:=]\s*)[^\r\n]*/gi,
                `$1${REDACTED}`,
            )
            .replace(
                /((?:["']?)(?:password|passwd|pwd|username|authorization|proxy-authorization|cookie|set-cookie|access[_-]?token|refresh[_-]?token|id[_-]?token|token|api[_-]?key|client[_-]?secret|secret|credentials?|private[_-]?key|密码|令牌|凭据)(?:["']?)\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\r\n,;]+)/gi,
                `$1${REDACTED}`,
            )
    );
}

/**
 * Safely inspect and sanitize arbitrary JS values without invoking getters or custom toJSON.
 *
 * @param {unknown} value
 * @param {WeakSet<object>} [seen]
 * @param {number} [depth]
 * @returns {unknown}
 */
export function sanitizeLogValue(value, seen = new WeakSet(), depth = 0) {
    if (typeof value === 'string') return sanitizeLogText(value);
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number')
        return Number.isFinite(value) ? value : String(value);
    if (typeof value === 'bigint') return String(value);
    if (typeof value === 'undefined') return '[undefined]';
    if (typeof value !== 'object') return `[${typeof value}]`;
    if (seen.has(value)) return '[循环引用]';
    if (depth >= MAX_DETAIL_DEPTH) return '[内容已折叠]';
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer)
        return '[二进制内容已隐藏]';

    seen.add(value);
    try {
        if (Array.isArray(value)) {
            const limited = value
                .slice(0, MAX_OBJECT_ITEMS)
                .map((item) => sanitizeLogValue(item, seen, depth + 1));
            if (value.length > MAX_OBJECT_ITEMS) {
                limited.push('[更多内容已省略]');
            }
            return limited;
        }

        // Inspect only stored own properties: never invoke getters or custom inspect.
        const descriptors = Object.getOwnPropertyDescriptors(value);
        const keys =
            value instanceof Error
                ? ['message', 'stack', 'code', 'cause']
                : Object.keys(descriptors).slice(0, MAX_OBJECT_ITEMS);
        const result = Object.create(null);
        for (const key of keys) {
            const descriptor = descriptors[key];
            if (!descriptor) continue;
            const cleanKey = sanitizeLogText(key).slice(0, 100);
            result[cleanKey] = SECRET_FIELD.test(key.replace(/[-_\s]/g, ''))
                ? REDACTED
                : 'value' in descriptor
                  ? sanitizeLogValue(descriptor.value, seen, depth + 1)
                  : '[访问器已省略]';
        }
        if (Object.keys(descriptors).length > MAX_OBJECT_ITEMS) {
            result['…'] = '[更多内容已省略]';
        }
        return result;
    } catch {
        return '[内容无法显示]';
    } finally {
        seen.delete(value);
    }
}

/**
 * Format electron-log argument list into a single sanitized string.
 *
 * @param {unknown} data
 * @returns {string}
 */
export function formatLogData(data) {
    const values = (Array.isArray(data) ? data : [data]).slice(
        0,
        MAX_OBJECT_ITEMS,
    );
    const text = values
        .map((value) => {
            const clean = sanitizeLogValue(value, new WeakSet());
            return typeof clean === 'string' ? clean : JSON.stringify(clean);
        })
        .join(' ');
    const sanitized = sanitizeLogText(text);
    return sanitized.length > MAX_MESSAGE_LENGTH
        ? `${sanitized.slice(0, MAX_MESSAGE_LENGTH)}…`
        : sanitized;
}

/**
 * Sanitize structured metadata details attached to an audit event.
 *
 * @param {unknown} details
 * @returns {Record<string, unknown> | undefined}
 */
export function sanitizeAuditDetails(details) {
    if (!details || typeof details !== 'object' || Array.isArray(details)) {
        return undefined;
    }
    const clean = sanitizeLogValue(details, new WeakSet(), 0);
    if (!clean || typeof clean !== 'object' || Array.isArray(clean)) {
        return undefined;
    }
    const plain = {};
    for (const [k, v] of Object.entries(clean)) {
        if (v !== '[undefined]') {
            plain[k] = v;
        }
    }
    return Object.keys(plain).length > 0 ? plain : undefined;
}

/**
 * Infer profile attribution (`profileId`, `profileName`, `proxyId`) from existing
 * `electron-log` messages emitted by `browserLaunchService`, `cdpManager`, and
 * `environmentService` (e.g. `[Oracle] 使用 C++ 指纹内核 ...`, `ID:82958c63`, `(82958c63-...)`),
 * so profile startup, kernel, and internal CDP events automatically appear on that
 * profile's unified timeline instead of being stranded in generic system logs.
 *
 * @param {string} message
 * @param {ReadonlyArray<{ id: string, name?: string, proxyId?: string }>} profiles
 * @returns {{ profileId: string, profileName?: string, proxyId?: string } | null}
 */
export function inferProfileContextFromLogMessage(message, profiles) {
    if (
        typeof message !== 'string' ||
        !message.trim() ||
        !Array.isArray(profiles) ||
        profiles.length === 0
    ) {
        return null;
    }

    // 1. Exact full UUID match anywhere in the log line (highest precision)
    const uuidMatch = message.match(
        /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i,
    );
    if (uuidMatch) {
        const needle = uuidMatch[1].toLowerCase();
        const found = profiles.find(
            (p) => typeof p?.id === 'string' && p.id.toLowerCase() === needle,
        );
        if (found) {
            return {
                profileId: found.id,
                profileName: found.name || undefined,
                proxyId: found.proxyId || undefined,
            };
        }
    }

    // 2. Short 8-char profile ID patterns emitted by launch/CDP layers:
    //    `ID:82958c63`, `(82958c63)`, `: 82958c63`, `[82958c63]`
    const shortIdPatterns = [
        /\bID[:=]\s*([0-9a-f]{8})\b/i,
        /\(([0-9a-f]{8})\)/i,
        /\[([0-9a-f]{8})\]/i,
        /[:：]\s*([0-9a-f]{8})(?:\s|$)/i,
    ];
    for (const re of shortIdPatterns) {
        const match = message.match(re);
        if (!match) continue;
        const prefix = match[1].toLowerCase();
        const hits = profiles.filter(
            (p) =>
                typeof p?.id === 'string' &&
                p.id.toLowerCase().startsWith(prefix),
        );
        if (hits.length === 1) {
            return {
                profileId: hits[0].id,
                profileName: hits[0].name || undefined,
                proxyId: hits[0].proxyId || undefined,
            };
        }
    }

    // 3. Leading `[ProfileName]` or `✅ [ProfileName]` / `❌ [ProfileName]` tag
    const bracketMatch = message.match(
        /^(?:(?:✅|❌|⚠️?)\s*)?\[([^\]]{1,80})\]\s+/,
    );
    if (bracketMatch) {
        const label = bracketMatch[1].trim();
        if (
            label &&
            !/^(?:CDP|CDPGuard|Automation|AutomationServer|代理预解析)$/i.test(
                label,
            )
        ) {
            const hits = profiles.filter((p) => p?.name === label);
            if (hits.length === 1) {
                return {
                    profileId: hits[0].id,
                    profileName: hits[0].name || undefined,
                    proxyId: hits[0].proxyId || undefined,
                };
            }
        }
    }

    return null;
}

/**
 * Format a Date (or timestamp) into local calendar date key `YYYY-MM-DD`.
 *
 * @param {Date | string | number} [input]
 * @returns {string}
 */
export function formatLocalDateKey(input = new Date()) {
    const date = input instanceof Date ? input : new Date(input);
    const safe = Number.isFinite(date.getTime()) ? date : new Date();
    const year = safe.getFullYear();
    const month = String(safe.getMonth() + 1).padStart(2, '0');
    const day = String(safe.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Validate a `YYYY-MM-DD` date key.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function normalizeDateKey(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
    const [y, m, d] = trimmed.split('-').map(Number);
    const probe = new Date(y, m - 1, d);
    if (
        probe.getFullYear() !== y ||
        probe.getMonth() !== m - 1 ||
        probe.getDate() !== d
    ) {
        return null;
    }
    return trimmed;
}

/**
 * Build a unified daily rotating JSONL filename:
 *   `cabin-YYYY-MM-DD.jsonl` (part 0)
 *   `cabin-YYYY-MM-DD.p<part>.jsonl` (part >= 1)
 *
 * @param {string} dateKey
 * @param {number} [part]
 * @returns {string}
 */
export function buildDailyLogFileName(dateKey, part = 0) {
    const safeDate = normalizeDateKey(dateKey) || formatLocalDateKey();
    const safePart = Number.isInteger(part) && part > 0 ? part : 0;
    return safePart > 0
        ? `cabin-${safeDate}.p${safePart}.jsonl`
        : `cabin-${safeDate}.jsonl`;
}

/**
 * Parse a rotating JSONL filename into `{ prefix, dateKey, part }` or `null`.
 *
 * @param {string} fileName
 */
export function parseLogFileName(fileName) {
    if (typeof fileName !== 'string') return null;
    const match = fileName.match(LOG_FILE_RE);
    if (!match) return null;
    const dateKey = normalizeDateKey(match[2]);
    if (!dateKey) return null;
    const part = match[3] ? Number(match[3]) : 0;
    if (!Number.isInteger(part) || part < 0) return null;
    return {
        prefix: match[1],
        dateKey,
        part,
    };
}

function dateKeyToEpochDays(dateKey) {
    const [y, m, d] = dateKey.split('-').map(Number);
    return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

/**
 * Determine whether `dateKey` is older than the retention window (default 7 local calendar days,
 * keeping today + previous 6 days = 7 days total).
 *
 * @param {string} dateKey
 * @param {Date | string | number} [now]
 * @param {number} [retentionDays]
 */
export function isDateKeyExpired(
    dateKey,
    now = new Date(),
    retentionDays = DEFAULT_LOG_RETENTION_DAYS,
) {
    const validKey = normalizeDateKey(dateKey);
    if (!validKey) return false;
    const keepDays = Number.isFinite(retentionDays)
        ? Math.max(1, Math.floor(retentionDays))
        : DEFAULT_LOG_RETENTION_DAYS;
    const todayKey = formatLocalDateKey(now);
    const diffDays = dateKeyToEpochDays(todayKey) - dateKeyToEpochDays(validKey);
    return diffDays >= keepDays;
}

/**
 * Return the list of filenames in an audit log directory that exceed `retentionDays`.
 *
 * @param {string[]} fileNames
 * @param {Date | string | number} [now]
 * @param {number} [retentionDays]
 * @returns {string[]}
 */
export function selectExpiredLogFiles(
    fileNames,
    now = new Date(),
    retentionDays = DEFAULT_LOG_RETENTION_DAYS,
) {
    if (!Array.isArray(fileNames)) return [];
    const expired = [];
    for (const name of fileNames) {
        const parsed = parseLogFileName(name);
        if (!parsed) continue;
        if (isDateKeyExpired(parsed.dateKey, now, retentionDays)) {
            expired.push(name);
        }
    }
    return expired;
}

/**
 * Normalize and sanitize a structured audit log entry.
 *
 * @param {Record<string, any>} input
 */
export function normalizeAuditLogEntry(input = {}) {
    const rawTime = input.time ?? input.timestamp;
    const parsedDate =
        rawTime instanceof Date
            ? rawTime
            : rawTime !== undefined
              ? new Date(rawTime)
              : new Date();
    const validDate = Number.isFinite(parsedDate.getTime())
        ? parsedDate
        : new Date();

    const level = LEVEL_SET.has(input.level) ? input.level : 'info';
    const category = CATEGORY_SET.has(input.category) ? input.category : 'app';
    const actor = ACTOR_SET.has(input.actor) ? input.actor : 'system';
    const action =
        typeof input.action === 'string' && input.action.trim()
            ? sanitizeLogText(input.action.trim()).slice(0, 120)
            : `${category}.event`;

    const rawMessage =
        typeof input.message === 'string'
            ? sanitizeLogText(input.message)
            : formatLogData(input.message ?? '');
    const message =
        rawMessage.length > MAX_MESSAGE_LENGTH
            ? `${rawMessage.slice(0, MAX_MESSAGE_LENGTH)}…`
            : rawMessage;

    const entry = {
        id:
            typeof input.id === 'string' && input.id.trim()
                ? input.id.trim()
                : randomUUID(),
        time: validDate.toISOString(),
        level,
        category,
        actor,
        action,
        message,
    };

    if (typeof input.profileId === 'string' && input.profileId.trim()) {
        entry.profileId = input.profileId.trim().slice(0, 80);
    }
    if (typeof input.profileName === 'string' && input.profileName.trim()) {
        entry.profileName = sanitizeLogText(input.profileName.trim()).slice(
            0,
            120,
        );
    }
    if (typeof input.proxyId === 'string' && input.proxyId.trim()) {
        entry.proxyId = input.proxyId.trim().slice(0, 80);
    }
    if (typeof input.proxyName === 'string' && input.proxyName.trim()) {
        entry.proxyName = sanitizeLogText(input.proxyName.trim()).slice(0, 120);
    }
    if (typeof input.sessionId === 'string' && input.sessionId.trim()) {
        entry.sessionId = sanitizeLogText(input.sessionId.trim()).slice(0, 80);
    }
    if (
        typeof input.durationMs === 'number' &&
        Number.isFinite(input.durationMs) &&
        input.durationMs >= 0
    ) {
        entry.durationMs = Math.round(input.durationMs);
    }
    if (
        input.outcome === 'ok' ||
        input.outcome === 'error' ||
        input.outcome === 'blocked' ||
        input.outcome === 'skipped'
    ) {
        entry.outcome = input.outcome;
    }

    const cleanDetails = sanitizeAuditDetails(input.details);
    if (cleanDetails) {
        entry.details = cleanDetails;
    }

    return entry;
}

/**
 * Filter a list of structured audit log entries.
 * When `profileId` and `relatedProxyId` are both provided, entries belonging either
 * to that profile OR to its bound managed proxy are merged into one unified timeline.
 *
 * @param {Array<Record<string, any>>} entries
 * @param {{
 *   category?: string,
 *   profileId?: string,
 *   relatedProxyId?: string,
 *   proxyId?: string,
 *   actor?: string,
 *   level?: string,
 *   search?: string,
 * }} [filters]
 */
export function filterAuditLogEntries(entries, filters = {}) {
    if (!Array.isArray(entries) || entries.length === 0) return [];
    const category =
        typeof filters.category === 'string' &&
        filters.category !== 'all' &&
        CATEGORY_SET.has(filters.category)
            ? filters.category
            : null;
    const profileId =
        typeof filters.profileId === 'string' &&
        filters.profileId.trim() &&
        filters.profileId !== 'all'
            ? filters.profileId.trim()
            : null;
    const relatedProxyId =
        typeof filters.relatedProxyId === 'string' &&
        filters.relatedProxyId.trim() &&
        filters.relatedProxyId !== 'all'
            ? filters.relatedProxyId.trim()
            : null;
    const proxyId =
        typeof filters.proxyId === 'string' &&
        filters.proxyId.trim() &&
        filters.proxyId !== 'all'
            ? filters.proxyId.trim()
            : null;
    const actor =
        typeof filters.actor === 'string' &&
        filters.actor !== 'all' &&
        ACTOR_SET.has(filters.actor)
            ? filters.actor
            : null;
    const level =
        typeof filters.level === 'string' &&
        filters.level !== 'all' &&
        LEVEL_SET.has(filters.level)
            ? filters.level
            : null;
    const search =
        typeof filters.search === 'string' && filters.search.trim()
            ? filters.search.trim().toLowerCase()
            : null;

    return entries.filter((entry) => {
        if (!entry || typeof entry !== 'object') return false;
        if (category && entry.category !== category) return false;
        if (profileId) {
            const matchesProfile = entry.profileId === profileId;
            const matchesBoundProxy = Boolean(
                relatedProxyId &&
                    entry.category === 'proxy' &&
                    entry.proxyId === relatedProxyId,
            );
            if (!matchesProfile && !matchesBoundProxy) return false;
        } else if (proxyId && entry.proxyId !== proxyId) {
            return false;
        }
        if (actor && entry.actor !== actor) return false;
        if (level && entry.level !== level) return false;
        if (search) {
            const parts = [
                entry.message || '',
                entry.action || '',
                entry.profileName || '',
                entry.proxyName || '',
                entry.actor || '',
                entry.category || '',
                entry.details ? JSON.stringify(entry.details) : '',
            ];
            const hay = parts.join(' ').toLowerCase();
            if (!hay.includes(search)) return false;
        }
        return true;
    });
}

export const DEFAULT_AUDIT_BURST_WINDOW_MS = 5000;

/**
 * Pure sliding-window deduplicator for noisy repeated proxy/system alerts
 * (e.g. multiple concurrent TCP sockets failing in the same second during an
 * upstream blip). Keeps the first alert immediately, suppresses identical
 * repeats within `windowMs`, and reports the merged count on the next window.
 *
 * @param {{ windowMs?: number, maxKeys?: number }} [options]
 */
export function createAuditBurstDeduplicator(options = {}) {
    const windowMs =
        typeof options.windowMs === 'number' &&
        Number.isFinite(options.windowMs) &&
        options.windowMs >= 0
            ? options.windowMs
            : DEFAULT_AUDIT_BURST_WINDOW_MS;
    const maxKeys =
        typeof options.maxKeys === 'number' &&
        Number.isFinite(options.maxKeys) &&
        options.maxKeys >= 8
            ? Math.floor(options.maxKeys)
            : 256;
    /** @type {Map<string, { windowStart: number, suppressed: number }>} */
    const buckets = new Map();

    const prune = (nowMs) => {
        if (buckets.size <= maxKeys) return;
        for (const [k, state] of buckets.entries()) {
            if (nowMs - state.windowStart >= windowMs) {
                buckets.delete(k);
            }
        }
        while (buckets.size > maxKeys) {
            const oldestKey = buckets.keys().next().value;
            if (oldestKey === undefined) break;
            buckets.delete(oldestKey);
        }
    };

    return {
        /**
         * @param {string} key
         * @param {number} [nowMs]
         * @returns {{ emit: boolean, mergedPrevious: number }}
         */
        evaluate(key, nowMs = Date.now()) {
            if (windowMs <= 0) {
                return { emit: true, mergedPrevious: 0 };
            }
            const normalizedKey = String(key || '');
            const existing = buckets.get(normalizedKey);
            if (!existing) {
                buckets.set(normalizedKey, {
                    windowStart: nowMs,
                    suppressed: 0,
                });
                prune(nowMs);
                return { emit: true, mergedPrevious: 0 };
            }
            if (nowMs - existing.windowStart < windowMs) {
                existing.suppressed += 1;
                return { emit: false, mergedPrevious: 0 };
            }
            const mergedPrevious = existing.suppressed;
            existing.windowStart = nowMs;
            existing.suppressed = 0;
            return { emit: true, mergedPrevious };
        },
        /**
         * Clear tracked buckets matching an optional key prefix and return total
         * suppressed duplicates that had not yet been reported.
         *
         * @param {string} [prefix]
         * @returns {number}
         */
        clear(prefix = '') {
            let suppressedTotal = 0;
            for (const [k, state] of buckets.entries()) {
                if (!prefix || k.startsWith(prefix)) {
                    suppressedTotal += state.suppressed;
                    buckets.delete(k);
                }
            }
            return suppressedTotal;
        },
    };
}
