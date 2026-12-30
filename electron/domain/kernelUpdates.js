import { isKernelId } from './browserControl.js';

/**
 * @param {unknown} [value]
 * @returns {'auto' | 'notify' | 'pinned'}
 */
export function kernelUpdatePolicy(value = 'notify') {
    if (value !== 'auto' && value !== 'notify' && value !== 'pinned') {
        throw new Error('内核升级策略无效');
    }
    return value;
}

// Version and package revision are distinct. 158.1-12 must never beat 158.1.1-1.
// Only compare releases from the same catalog stream, never across vendors.
export function compareBuilds(a, b) {
    function compare(left, right) {
        const parts = value => String(value ?? '').toLowerCase().match(/\d+|[a-z]+/g) || [];
        const l = parts(left), r = parts(right);
        for (let i = 0; i < Math.max(l.length, r.length); i++) {
            const x = l[i] || '0', y = r[i] || '0';
            if (x === y) continue;
            const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
            if (nx && ny) {
                if (BigInt(x) !== BigInt(y)) return BigInt(x) > BigInt(y) ? 1 : -1;
            } else if (nx !== ny) return nx ? 1 : -1;
            else return x > y ? 1 : -1;
        }
        return 0;
    }
    return compare(a.version, b.version) || compare(a.revision, b.revision);
}

export function sameStream(current, candidate) {
    return Boolean(current?.provider && current.provider === candidate?.provider &&
        current.family === candidate.family && current.platform === candidate.platform &&
        current.arch === candidate.arch && current.repository === candidate.repository);
}

export function recommendedUpgrade(current, releases) {
    if (!current?.installable) return null;
    let best = null;
    for (const target of releases) {
        if (!sameStream(current, target) || !target.installable || !target.recommended ||
            target.review !== 'approved' || !target.provenanceVerified || compareBuilds(target, current) <= 0 ||
            (current.supportsProxy && !target.supportsProxy) || (current.supportsCdp && !target.supportsCdp) ||
            (current.supportsCores && !target.supportsCores) || current.protocol !== target.protocol) continue;
        if (!best || compareBuilds(target, best) > 0) best = target;
    }
    return best;
}

export function requestedUpgrade(profile, current, releases) {
    const policy = kernelUpdatePolicy(profile.kernelUpdatePolicy);
    if (profile.pendingKernelId) {
        const target = releases.find(item => item.id === profile.pendingKernelId);
        if (!target?.installable || !sameStream(current, target) || compareBuilds(target, current) <= 0) {
            throw new Error('待升级版本已不可用，请取消或重新选择');
        }
        return target;
    }
    if (policy !== 'auto') return null;
    const next = recommendedUpgrade(current, releases);
    return next && profile.failedKernelId !== next.id && profile.deferredKernelId !== next.id ? next : null;
}

// This journal is private to the local database. IPC and backups never supply
// paths, snapshot identities, trial states or implicit upgrade consent.
export function readKernelState(raw) {
    if (!raw) return {};
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('内核升级记录无效');
    for (const key of ['pending', 'failed', 'deferred', 'garbage']) {
        if (value[key] != null && !isKernelId(value[key])) throw new Error('内核升级记录无效');
    }
    for (const item of [value.rollback, value.operation]) {
        if (!item) continue;
        if (!isKernelId(item.from) || !isKernelId(item.to) || !isKernelId(item.token) ||
            !isKernelId(item.provider) || item.from === item.to ||
            (item.releaseId != null && !isKernelId(item.releaseId)) ||
            (item.phase !== 'copying' && !/^[0-9a-f]{64}$/.test(item.digest))) {
            throw new Error('内核恢复记录无效');
        }
    }
    const op = value.operation;
    if (op && (!['upgrade', 'rollback'].includes(op.kind) ||
        !['copying', 'trial', 'moving', 'restoring'].includes(op.phase) ||
        (op.kind === 'rollback' && (op.phase === 'copying' ||
            ['token', 'digest', 'provider', 'from', 'to'].some(key => op[key] !== value.rollback?.[key]))))) {
        throw new Error('内核恢复状态无效');
    }
    return value;
}

export function publicKernelState(raw) {
    try {
        const state = readKernelState(raw);
        return {
            pendingKernelId: state.pending,
            failedKernelId: state.failed,
            deferredKernelId: state.deferred,
            rollbackForKernelId: state.rollback?.to,
            rollbackBytes: state.rollback?.bytes,
            cleanupPending: Boolean(state.garbage),
            rollbackKernelId: state.rollback?.from,
            rollbackAt: state.rollback?.at,
            recoveryRequired: Boolean(state.operation),
        };
    } catch {
        return { recoveryRequired: true };
    }
}

export function changeUpdatePolicy(state, policy) {
    if (state.operation) throw new Error('请先完成内核恢复');
    const next = { ...state, deferred: undefined };
    if (kernelUpdatePolicy(policy) === 'pinned') next.pending = undefined;
    return next;
}

// An edit of the browser selector is also an update entry point. Moving
// between providers never runs a downgrade against a previously used folder.
export function planKernelBinding(state, current, target, targetId) {
    if (state.operation) throw new Error('请先完成内核恢复');
    const next = { ...state, pending: undefined, failed: undefined, deferred: undefined };
    if (current && current.provider === target?.provider && !sameStream(current, target)) {
        throw new Error('内核来源或兼容性不匹配，无法共用浏览器数据');
    }
    if (sameStream(current, target)) {
        const order = compareBuilds(target, current);
        if (order < 0) throw new Error('禁止用旧版直接打开新版数据，请使用升级前的恢复点');
        if (order > 0) {
            if (!isKernelId(targetId)) throw new Error('内核 ID 无效');
            return { state: { ...next, pending: targetId }, staged: true };
        }
        if (current.id !== target.id) throw new Error('不能将同版本的不同构建视为同一内核');
    } else {
        const history = { ...state.history };
        if (current) history[current.provider] = { version: current.version, revision: current.revision };
        if (target && history[target.provider] && compareBuilds(target, history[target.provider]) !== 0) {
            throw new Error('请先切回该内核上次使用的版本，再单独升级');
        }
        next.history = history;
    }
    return { state: next, staged: false };
}

export function scheduleRecommended(state, current, releases) {
    if (state.operation) throw new Error('请先完成内核恢复');
    const target = recommendedUpgrade(current, releases);
    if (!target || state.pending) return null;
    return { ...state, pending: target.id, failed: undefined, deferred: undefined };
}
