export const DEFAULT_LEASE_TTL_SECONDS = 900;
export const MIN_LEASE_TTL_SECONDS = 10;
export const MAX_LEASE_TTL_SECONDS = 86400;

export const VALID_CHECKPOINT_KINDS = new Set([
    'captcha',
    'two_factor',
    'auth_expired',
    'rate_limited',
    'attention',
]);

const SILENT_TRAY_FLAGS = new Set([
    '--tray',
    '--minimized',
    '--hidden',
    '--daemon',
]);

function createPolicyError(message, code = 'INVALID_INPUT', statusCode = 400) {
    const err = new Error(message);
    err.code = code;
    err.statusCode = statusCode;
    return err;
}

function hasControlChars(value) {
    for (let i = 0; i < value.length; i += 1) {
        const code = value.charCodeAt(i);
        if (code < 32 || code === 127) return true;
    }
    return false;
}

/**
 * Validate an optional `leaseOwner` identifier (1..80 printable characters).
 *
 * @param {unknown} value
 * @param {{ required?: boolean }} [options]
 * @returns {string | undefined}
 */
export function validateLeaseOwner(value, { required = false } = {}) {
    if (value === undefined || value === null || value === '') {
        if (required) {
            throw createPolicyError(
                'leaseOwner is required for this operation',
                'INVALID_INPUT',
                400,
            );
        }
        return undefined;
    }
    if (typeof value !== 'string') {
        throw createPolicyError(
            'leaseOwner must be a string',
            'INVALID_INPUT',
            400,
        );
    }
    const trimmed = value.trim();
    if (!trimmed) {
        if (required) {
            throw createPolicyError(
                'leaseOwner cannot be empty',
                'INVALID_INPUT',
                400,
            );
        }
        return undefined;
    }
    if (trimmed.length > 80 || hasControlChars(trimmed)) {
        throw createPolicyError(
            'leaseOwner must be 1 to 80 printable characters',
            'INVALID_INPUT',
            400,
        );
    }
    return trimmed;
}

/**
 * Validate optional `leaseTtlSeconds` in [10, 86400], defaulting to 900s (15 min).
 *
 * @param {unknown} value
 * @returns {number}
 */
export function validateLeaseTtlSeconds(value) {
    if (value === undefined || value === null) {
        return DEFAULT_LEASE_TTL_SECONDS;
    }
    if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < MIN_LEASE_TTL_SECONDS ||
        value > MAX_LEASE_TTL_SECONDS
    ) {
        throw createPolicyError(
            `leaseTtlSeconds must be an integer between ${MIN_LEASE_TTL_SECONDS} and ${MAX_LEASE_TTL_SECONDS}`,
            'INVALID_INPUT',
            400,
        );
    }
    return value;
}

/**
 * Validate checkpoint `kind` against allowed AI workflow states.
 *
 * @param {unknown} value
 * @returns {'captcha' | 'two_factor' | 'auth_expired' | 'rate_limited' | 'attention'}
 */
export function validateCheckpointKind(value) {
    const normalized = typeof value === 'string' ? value.trim() : '';
    if (!VALID_CHECKPOINT_KINDS.has(normalized)) {
        throw createPolicyError(
            'checkpointKind must be one of: captcha, two_factor, auth_expired, rate_limited, attention',
            'INVALID_INPUT',
            400,
        );
    }
    /** @type {any} */
    const valid = normalized;
    return valid;
}

/**
 * Check whether an in-memory lease record is still active at `nowMs`.
 *
 * @param {any} lease
 * @param {number} [nowMs]
 */
export function isLeaseActive(lease, nowMs = Date.now()) {
    return Boolean(
        lease &&
            typeof lease === 'object' &&
            typeof lease.owner === 'string' &&
            lease.owner.length > 0 &&
            Number.isFinite(lease.expiresAt) &&
            lease.expiresAt > nowMs,
    );
}

/**
 * Format an active lease record into a public, ISO-timestamped view, or `null` if expired.
 *
 * @param {any} lease
 * @param {number} [nowMs]
 */
export function formatLeaseForAutomation(lease, nowMs = Date.now()) {
    if (!isLeaseActive(lease, nowMs)) {
        return null;
    }
    const acquiredMs = Number.isFinite(lease.acquiredAt)
        ? lease.acquiredAt
        : nowMs;
    return {
        owner: lease.owner,
        acquiredAt: new Date(acquiredMs).toISOString(),
        expiresAt: new Date(lease.expiresAt).toISOString(),
        remainingSeconds: Math.max(
            1,
            Math.ceil((lease.expiresAt - nowMs) / 1000),
        ),
    };
}

/**
 * Evaluate whether `requesterOwner` may operate on a profile currently holding `currentLease`.
 *
 * @param {any} currentLease
 * @param {string | undefined} requesterOwner
 * @param {number} [nowMs]
 */
export function evaluateLeaseAccess(
    currentLease,
    requesterOwner,
    nowMs = Date.now(),
) {
    if (!isLeaseActive(currentLease, nowMs)) {
        return { allowed: true, activeLease: null, renewed: false };
    }
    if (requesterOwner && requesterOwner === currentLease.owner) {
        return { allowed: true, activeLease: currentLease, renewed: true };
    }
    return {
        allowed: false,
        activeLease: currentLease,
        holder: currentLease.owner,
        expiresAt: new Date(currentLease.expiresAt).toISOString(),
    };
}

/**
 * Build or renew an in-memory lease record.
 *
 * @param {string} owner
 * @param {number} [ttlSeconds]
 * @param {number} [nowMs]
 * @param {any} [previousLease]
 */
export function createLeaseRecord(
    owner,
    ttlSeconds = DEFAULT_LEASE_TTL_SECONDS,
    nowMs = Date.now(),
    previousLease = null,
) {
    const acquiredAt =
        isLeaseActive(previousLease, nowMs) && previousLease.owner === owner
            ? previousLease.acquiredAt
            : nowMs;
    return {
        owner,
        acquiredAt,
        expiresAt: nowMs + ttlSeconds * 1000,
    };
}

/**
 * Build a sanitized checkpoint state entry for a profile.
 *
 * @param {{ kind: string, message?: string, flaggedBy?: string }} input
 * @param {number} [nowMs]
 */
export function createCheckpointRecord(
    { kind, message = '', flaggedBy = '' },
    nowMs = Date.now(),
) {
    const validKind = validateCheckpointKind(kind);
    const cleanMsg =
        typeof message === 'string'
            ? message.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 240)
            : '';
    const cleanBy =
        typeof flaggedBy === 'string' ? flaggedBy.trim().slice(0, 80) : '';
    return {
        kind: validKind,
        ...(cleanMsg ? { message: cleanMsg } : {}),
        flaggedAt: new Date(nowMs).toISOString(),
        ...(cleanBy ? { flaggedBy: cleanBy } : {}),
    };
}

/**
 * Determine if a self-healing action automatically resolves an existing checkpoint.
 *
 * @param {any} checkpoint
 * @param {string} action
 */
export function shouldAutoClearCheckpointOnAction(checkpoint, action) {
    if (!checkpoint || typeof checkpoint !== 'object') return false;
    if (action === 'rotate_ip' && checkpoint.kind === 'rate_limited') {
        return true;
    }
    if (action === 'import_cookies' && checkpoint.kind === 'auth_expired') {
        return true;
    }
    return false;
}

/**
 * Determine whether the host process was started in silent background tray-daemon mode
 * via CLI arguments (`--tray`, `--minimized`, `--hidden`, `--daemon`) or OS hidden login item.
 *
 * @param {string[]} [argv]
 * @param {Record<string, any> | null} [loginItemSettings]
 */
export function isSilentTrayLaunchRequested(
    argv = [],
    loginItemSettings = null,
) {
    if (loginItemSettings && loginItemSettings.wasOpenedAsHidden === true) {
        return true;
    }
    if (!Array.isArray(argv)) return false;
    for (const rawArg of argv) {
        if (typeof rawArg !== 'string') continue;
        const normalized = rawArg.trim().toLowerCase();
        if (SILENT_TRAY_FLAGS.has(normalized)) {
            return true;
        }
    }
    return false;
}
