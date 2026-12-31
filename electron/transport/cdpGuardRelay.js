import { randomUUID } from 'node:crypto';
import http from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';
import { createCursorObserver } from './cursorObserver.js';
import {
    authenticateAutomationRequest,
    createValidationError,
    sanitizeAutomationErrorDetails,
    sanitizeAutomationErrorMessage,
    verifyLoopbackRequestSecurity,
} from '../domain/automationPolicy.js';
import {
    BLOCKED_CDP_CONTEXT_METHODS,
    IGNORED_CDP_OVERRIDE_METHODS,
    MAX_CDP_HUMANIZE_INSERT_CHARS,
    SHIFT_LEFT_UP_PARAMS,
    buildCdpCommandsForTypingStep,
    buildGuardedBrowserWsUrl,
    buildGuardedPageWsUrl,
    extractCdpFrameSessionKey,
    extractCdpRequestMeta,
    extractCdpResponseId,
    getRawFrameByteLength,
    inspectClientCdpMessage,
    parseCdpHttpRoute,
    parseCdpWsRoute,
    rewriteTargetList,
    rewriteVersionMetadata,
} from '../domain/cdpGuardPolicy.js';
import {
    computeCdpKeyPacingDelayMs,
    isPauseBoundaryChar,
} from '../domain/humanTypingPolicy.js';
import {
    buildHumanMouseApproachSteps,
    buildHumanWheelSteps,
    computeHumanClickDwellMs,
    computeHumanPointerSettleMs,
    computeHumanPreClickPauseMs,
    computeSafeClickJitterPoint,
    pickInitialCursorPoint,
} from '../domain/humanPointerPolicy.js';

export {
    BLOCKED_CDP_CONTEXT_METHODS,
    IGNORED_CDP_OVERRIDE_METHODS,
    MAX_CDP_HUMANIZE_INSERT_CHARS,
    buildCdpCommandsForTypingStep,
    buildGuardedBrowserWsUrl,
    buildGuardedPageWsUrl,
    extractCdpFrameSessionKey,
    inspectClientCdpMessage,
    parseCdpHttpRoute,
    parseCdpWsRoute,
    rewriteTargetList,
    rewriteVersionMetadata,
};

function fetchInternalJson(port, pathname, timeoutMs = 2000) {
    return new Promise((resolve, reject) => {
        const startedAt = Date.now();
        const req = http.get(
            `http://127.0.0.1:${port}${pathname}`,
            (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
                res.on('end', () => {
                    const text = Buffer.concat(chunks).toString('utf8');
                    if (res.statusCode !== 200) {
                        reject(
                            new Error(
                                `Upstream DevTools GET ${pathname} returned HTTP ${res.statusCode}`,
                            ),
                        );
                        return;
                    }
                    try {
                        resolve(JSON.parse(text));
                    } catch {
                        reject(
                            new Error(
                                `Invalid JSON from upstream DevTools GET ${pathname}`,
                            ),
                        );
                    }
                });
            },
        );
        req.on('error', (err) => reject(err));
        req.setTimeout(timeoutMs, () => {
            const elapsedMs = Math.max(0, Date.now() - startedAt);
            req.destroy();
            reject(
                new Error(
                    `Upstream DevTools GET ${pathname} timed out after ${elapsedMs}ms (limit ${timeoutMs}ms)`,
                ),
            );
        });
    });
}

function writeUpgradeError(
    socket,
    statusCode,
    statusText,
    message,
    errorCode = undefined,
    details = undefined,
) {
    try {
        const safeMessage = sanitizeAutomationErrorMessage(message, statusText);
        const safeDetails = sanitizeAutomationErrorDetails(details);
        const code =
            typeof errorCode === 'string' && errorCode
                ? errorCode
                : statusText.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
        const body = JSON.stringify({
            ok: false,
            error: {
                code,
                message: safeMessage,
                ...(safeDetails ? { details: safeDetails } : {}),
            },
        });
        socket.write(
            `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
                'Content-Type: application/json; charset=utf-8\r\n' +
                'Connection: close\r\n' +
                `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n` +
                body,
        );
    } catch {
        // ignore socket write error
    } finally {
        try {
            socket.destroy();
        } catch {
            // ignore
        }
    }
}

export function createCdpGuard({
    backend,
    getBoundPort,
    getRequiredToken = () => null,
    isHumanizeInputEnabled = () => true,
    humanizeSpeed = 'normal',
    humanizeMaxBudgetMs = 3000,
    slowCommandWarnMs = 10000,
    watchdogIntervalMs = 2000,
    randInt = undefined,
    onSessionsChanged = null,
    onPointer = null,
    onAuditEvent = null,
    fetchJson = fetchInternalJson,
    WebSocketImpl = WebSocket,
    logger = console,
}) {
    if (!backend || typeof backend !== 'object') {
        throw new Error('createCdpGuard requires backend');
    }

    const wss = new WebSocketServer({ noServer: true });
    /** @type {Set<any>} */
    const sessions = new Set();
    /** @type {Set<{ profileId: string, targetType: string, targetId?: string, isActiveSlot: boolean }>} */
    const connectingClaims = new Set();
    /** @type {Array<Record<string, any>>} */
    const recentClosures = [];
    const MAX_RECENT_CLOSURES = 30;

    function countProfileSessions(profileId) {
        let count = 0;
        for (const entry of sessions) {
            if (!entry.closed && entry.profileId === profileId) {
                count += 1;
            }
        }
        for (const claim of connectingClaims) {
            if (claim.profileId === profileId) {
                count += 1;
            }
        }
        return count;
    }

    function hasConflictingOccupancy(profileId, wsRoute) {
        const targetType = wsRoute.targetType;
        const targetId = wsRoute.targetId || '';
        for (const entry of sessions) {
            if (entry.closed || entry.profileId !== profileId) continue;
            if (targetType === 'browser' || entry.targetType === 'browser') {
                return true;
            }
            if (targetId && entry.targetId === targetId) {
                return true;
            }
        }
        for (const claim of connectingClaims) {
            if (claim.profileId !== profileId) continue;
            if (targetType === 'browser' || claim.targetType === 'browser') {
                return true;
            }
            if (targetId && claim.targetId === targetId) {
                return true;
            }
        }
        return false;
    }

    function getActiveSlotProfileIds() {
        const ids = new Set();
        for (const entry of sessions) {
            if (!entry.closed && entry.isActiveSlot && entry.profileId) {
                ids.add(entry.profileId);
            }
        }
        for (const claim of connectingClaims) {
            if (claim.isActiveSlot && claim.profileId) {
                ids.add(claim.profileId);
            }
        }
        return Array.from(ids);
    }

    function recordSessionClosure(summary) {
        recentClosures.unshift(summary);
        if (recentClosures.length > MAX_RECENT_CLOSURES) {
            recentClosures.length = MAX_RECENT_CLOSURES;
        }
    }

    function snapshotPendingCommands(entry, nowMs = Date.now(), limit = 10) {
        if (!entry?.pendingClientReplies || entry.pendingClientReplies.size === 0) {
            return [];
        }
        return Array.from(entry.pendingClientReplies.values())
            .map((reqInfo) => ({
                method: reqInfo.method || 'unknown',
                ...(reqInfo.sessionId ? { cdpSessionId: reqInfo.sessionId } : {}),
                phase: reqInfo.phase || 'upstream',
                elapsedMs: Math.max(0, nowMs - (reqInfo.sentAt || reqInfo.receivedAt || nowMs)),
                ...(reqInfo.targetDetached ? { targetDetached: true } : {}),
            }))
            .sort((a, b) => b.elapsedMs - a.elapsedMs)
            .slice(0, limit);
    }

    // Keep only coarse, known labels. Raw headers can contain confidential
    // URLs or tokens. A label is a UI hint, never an authentication decision.
    const clientLabels = new Map([
        ['pi', 'Pi'],
        ['codex', 'Codex'],
        ['claude', 'Claude Code'],
        ['playwright', 'Playwright'],
        ['devtools', 'Chrome DevTools'],
        ['selenium', 'Selenium'],
        ['puppeteer', 'Puppeteer'],
    ]);

    function clientLabel(req) {
        const declared = String(req.headers?.['x-cabin-client'] || '').toLowerCase();
        if (clientLabels.has(declared)) return clientLabels.get(declared);
        const agent = String(req.headers?.['user-agent'] || '').toLowerCase();
        for (const name of ['playwright', 'puppeteer', 'selenium']) {
            if (agent.includes(name)) return clientLabels.get(name);
        }
        return 'CDP';
    }

    function buildActiveSessionDiagnostics(entry, nowMs = Date.now()) {
        const pending = snapshotPendingCommands(entry, nowMs, 10);
        const stalled =
            slowCommandWarnMs > 0
                ? pending.filter((cmd) => cmd.elapsedMs >= slowCommandWarnMs)
                : [];
        return {
            sessionId: entry.auditSessionId,
            client: entry.client,
            profileId: entry.profileId,
            profileName: entry.profileName || undefined,
            targetType: entry.targetType,
            isActiveSlot: Boolean(entry.isActiveSlot),
            connectedMs: Math.max(0, nowMs - (entry.startedAt || nowMs)),
            lastUpstreamActivityMs: Math.max(
                0,
                nowMs - (entry.lastUpstreamMessageAt || entry.startedAt || nowMs),
            ),
            inFlightCount: entry.pendingClientReplies?.size || 0,
            inFlightCommands: pending,
            stalledCommands: stalled,
            inputErrors: entry.stats?.inputErrors || 0,
            upstreamErrors: entry.stats?.upstreamErrors || 0,
            ...(entry.lastUpstreamError
                ? { lastUpstreamError: { ...entry.lastUpstreamError } }
                : {}),
        };
    }

    function getDiagnosticsSnapshot(profileId = null) {
        const nowMs = Date.now();
        const activeSessions = [];
        for (const entry of sessions) {
            if (entry.closed) continue;
            if (profileId && entry.profileId !== profileId) continue;
            activeSessions.push(buildActiveSessionDiagnostics(entry, nowMs));
        }
        const closures = profileId
            ? recentClosures.filter((item) => item.profileId === profileId)
            : recentClosures;
        return {
            activeSessions,
            recentClosures: closures.slice(0, profileId ? 5 : 15).map((item) => structuredClone(item)),
        };
    }

    function getProfileDiagnostics(profileId) {
        const snap = getDiagnosticsSnapshot(profileId);
        return {
            activeSessions: snap.activeSessions,
            lastSessionClose: snap.recentClosures[0] || null,
        };
    }

    function emitAudit(event) {
        if (typeof onAuditEvent !== 'function') return;
        try {
            onAuditEvent(event);
        } catch {
            // never let audit sink errors disrupt CDP relay
        }
    }

    function getAllProfileSessionCounts() {
        /** @type {Record<string, number>} */
        const counts = {};
        for (const entry of sessions) {
            if (!entry.closed && entry.profileId) {
                counts[entry.profileId] =
                    (counts[entry.profileId] || 0) + 1;
            }
        }
        for (const claim of connectingClaims) {
            if (claim.profileId) {
                counts[claim.profileId] =
                    (counts[claim.profileId] || 0) + 1;
            }
        }
        return counts;
    }

    function notifySessionsChanged() {
        if (typeof onSessionsChanged === 'function') {
            try {
                onSessionsChanged(getAllProfileSessionCounts());
            } catch {
                // ignore listener error
            }
        }
    }

    function flushSessionTypingSummary(entry, state, trigger = 'transition') {
        if (!state || !state.pacedKeyCount) return;
        const keys = state.pacedKeyCount;
        const startedAt = state.pacedBurstStartAt || Date.now();
        const durationMs = Math.max(0, Date.now() - startedAt);
        state.pacedKeyCount = 0;
        state.pacedBurstStartAt = 0;
        entry.stats.typingBursts += 1;
        entry.stats.typingChars += keys;
        emitAudit({
            level: 'info',
            category: 'automation',
            actor: 'cdp',
            action: 'cdp.humanize.typing',
            outcome: 'ok',
            profileId: entry.profileId,
            profileName: entry.profileName,
            sessionId: entry.auditSessionId,
            durationMs,
            message: `拟人键盘节奏整形 · ${keys} 次按键 · 耗时 ${durationMs}ms`,
            details: {
                mode: 'key_pacing',
                keys,
                trigger,
            },
        });
    }

    function closeSessionPair(entry, code = 1001, reason = 'Session closed') {
        if (!sessions.has(entry)) return;
        sessions.delete(entry);
        entry.closed = true;
        entry.cursor?.close();
        if (entry.watchdogTimer) {
            clearInterval(entry.watchdogTimer);
            entry.watchdogTimer = null;
        }
        notifySessionsChanged();

        if (entry.sessionStates && entry.sessionStates.size > 0) {
            for (const state of entry.sessionStates.values()) {
                flushSessionTypingSummary(entry, state, 'session_close');
            }
        }

        const nowMs = Date.now();
        const durationMs = Math.max(
            0,
            nowMs - (entry.startedAt || nowMs),
        );
        const safeReason = sanitizeAutomationErrorMessage(reason, 'Session closed');
        const abandonedCommands = snapshotPendingCommands(entry, nowMs, 10);

        if (
            entry.pendingClientReplies &&
            entry.pendingClientReplies.size > 0 &&
            entry.clientWs.readyState === WebSocketImpl.OPEN
        ) {
            for (const reqInfo of entry.pendingClientReplies.values()) {
                const waitedMs = Math.max(
                    0,
                    nowMs - (reqInfo.sentAt || reqInfo.receivedAt || nowMs),
                );
                try {
                    entry.clientWs.send(
                        JSON.stringify({
                            id: reqInfo.id,
                            ...(reqInfo.sessionId
                                ? { sessionId: reqInfo.sessionId }
                                : {}),
                            error: {
                                code: -32000,
                                message: `Cabin CDP Relay closed while waiting for ${reqInfo.method || 'CDP command'} (${waitedMs}ms): ${safeReason}`,
                            },
                        }),
                    );
                } catch {
                    break;
                }
            }
        }
        entry.pendingClientReplies?.clear?.();

        const s = entry.stats || {};
        const possibleMouseBypass =
            (s.scriptEvalCalls || 0) >= 3 &&
            (s.mouseClicks || 0) === 0 &&
            (s.mouseMoves || 0) === 0;
        const topAbandoned = abandonedCommands[0] || null;
        const abandonedSummary = topAbandoned
            ? ` · 未响应命令 ${abandonedCommands.length} 条（${topAbandoned.method} 等待 ${topAbandoned.elapsedMs}ms${topAbandoned.targetDetached ? '，目标已分离' : ''}）`
            : '';

        recordSessionClosure({
            sessionId: entry.auditSessionId,
            profileId: entry.profileId,
            profileName: entry.profileName || undefined,
            closedAt: new Date(nowMs).toISOString(),
            closeCode: code,
            reason: safeReason,
            durationMs,
            targetType: entry.targetType,
            isActiveSlot: Boolean(entry.isActiveSlot),
            abandonedCommands,
            stalledCommands: s.stalledCommands || 0,
            inputErrors: s.inputErrors || 0,
            upstreamErrors: s.upstreamErrors || 0,
            ...(entry.lastUpstreamError
                ? { lastUpstreamError: { ...entry.lastUpstreamError } }
                : {}),
        });

        emitAudit({
            level: code === 1011 || abandonedCommands.length > 0 ? 'warn' : 'info',
            category: 'automation',
            actor: 'cdp',
            action: 'cdp.session.close',
            outcome: code === 1011 || abandonedCommands.length > 0 ? 'error' : 'ok',
            profileId: entry.profileId,
            profileName: entry.profileName,
            sessionId: entry.auditSessionId,
            durationMs,
            message:
                `CDP 会话结束（${safeReason}）${abandonedSummary} · 点击 ${s.mouseClicks || 0} 次（合成轨迹 ${(s.mouseMoveSyntheticSteps || 0) + (s.mouseClickSyntheticSteps || 0)} 步）· 滚轮 ${s.mouseWheels || 0} 次 · 输入 ${s.typingBursts || 0} 段 · 守卫拦截 ${s.guardBlocks || 0} 次` +
                (possibleMouseBypass ? ' · 检测到脚本调用但无原生鼠标事件' : ''),
            details: {
                closeCode: code,
                reason: safeReason,
                targetType: entry.targetType,
                isActiveSlot: entry.isActiveSlot,
                mouseMoves: s.mouseMoves || 0,
                mouseMoveSyntheticSteps: s.mouseMoveSyntheticSteps || 0,
                mouseClicks: s.mouseClicks || 0,
                mouseClickSyntheticSteps: s.mouseClickSyntheticSteps || 0,
                mouseWheels: s.mouseWheels || 0,
                mouseWheelSyntheticSteps: s.mouseWheelSyntheticSteps || 0,
                typingBursts: s.typingBursts || 0,
                typingChars: s.typingChars || 0,
                guardBlocks: s.guardBlocks || 0,
                scriptEvalCalls: s.scriptEvalCalls || 0,
                inputErrors: s.inputErrors || 0,
                stalledCommands: s.stalledCommands || 0,
                upstreamErrors: s.upstreamErrors || 0,
                abandonedCommands,
                ...(entry.lastUpstreamError
                    ? { lastUpstreamError: { ...entry.lastUpstreamError } }
                    : {}),
                possibleMouseBypass,
            },
        });

        if (entry.abortListeners && entry.abortListeners.size > 0) {
            for (const fn of Array.from(entry.abortListeners)) {
                try {
                    fn();
                } catch {
                    // ignore
                }
            }
            entry.abortListeners.clear();
        }

        if (entry.pendingSynthetic && entry.pendingSynthetic.size > 0) {
            for (const pending of entry.pendingSynthetic.values()) {
                clearTimeout(pending.timer);
                pending.reject(new Error(reason));
            }
            entry.pendingSynthetic.clear();
        }

        try {
            if (
                entry.clientWs.readyState === WebSocketImpl.OPEN ||
                entry.clientWs.readyState === WebSocketImpl.CONNECTING
            ) {
                entry.clientWs.close(code, reason);
            }
        } catch {
            try {
                entry.clientWs.terminate?.();
            } catch {
                // ignore
            }
        }
        try {
            if (
                entry.upstreamWs.readyState === WebSocketImpl.OPEN ||
                entry.upstreamWs.readyState === WebSocketImpl.CONNECTING
            ) {
                entry.upstreamWs.close();
            }
        } catch {
            try {
                entry.upstreamWs.terminate?.();
            } catch {
                // ignore
            }
        }
    }

    function disconnectProfileSessions(
        profileId,
        reason = 'Profile or bound proxy stopped (Fail-Closed)',
        { closeCode = 1011, status = 503, code = 'PROFILE_STOPPED' } = {},
    ) {
        for (const entry of Array.from(sessions)) {
            if (entry.profileId === profileId) {
                closeSessionPair(entry, closeCode, reason);
            }
        }
        for (const claim of Array.from(connectingClaims)) {
            if (claim.profileId === profileId) {
                claim.abort?.(reason, status, code);
            }
        }
    }

    function disconnectActiveSlotSessions(
        exceptProfileId = null,
        reason = 'Active target profile switched',
    ) {
        for (const entry of Array.from(sessions)) {
            if (
                entry.isActiveSlot &&
                (!exceptProfileId || entry.profileId !== exceptProfileId)
            ) {
                closeSessionPair(entry, 1001, reason);
            }
        }
        for (const claim of Array.from(connectingClaims)) {
            if (
                claim.isActiveSlot &&
                (!exceptProfileId || claim.profileId !== exceptProfileId)
            ) {
                claim.abort?.(reason, 409, 'ACTIVE_PROFILE_CHANGED');
            }
        }
    }

    function closeAll() {
        for (const entry of Array.from(sessions)) {
            closeSessionPair(entry, 1001, 'CDP Guard shutting down');
        }
        for (const claim of Array.from(connectingClaims)) {
            claim.abort?.('CDP Guard shutting down', 503, 'SERVICE_STOPPED');
        }
    }

    async function handleHttpDiscovery(req, res, pathname) {
        const route = parseCdpHttpRoute(pathname);
        if (!route) {
            return false;
        }

        if (req.method !== 'GET') {
            emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'cdp',
                action: 'cdp.discovery.rejected',
                outcome: 'blocked',
                profileId: route.profileId || undefined,
                message: `CDP 发现接口拒绝不支持的方法 (${req.method})`,
                details: {
                    statusCode: 405,
                    errorCode: 'METHOD_NOT_ALLOWED',
                    method: req.method,
                    route: pathname,
                },
            });
            res.writeHead(405, {
                'Content-Type': 'application/json; charset=utf-8',
                Allow: 'GET',
            });
            res.end(
                JSON.stringify({
                    ok: false,
                    error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET' },
                }),
            );
            return true;
        }

        const boundPort = getBoundPort();
        let resolved;
        try {
            resolved = await backend.resolveGuardedCdpTarget(route.profileId);
        } catch (err) {
            const statusCode =
                err && typeof err === 'object' && Number.isInteger(err.statusCode)
                    ? err.statusCode
                    : 503;
            const errCode =
                err && typeof err === 'object' && typeof err.code === 'string'
                    ? err.code
                    : 'TARGET_UNAVAILABLE';
            const safeReason = sanitizeAutomationErrorMessage(err);
            logger?.warn?.(
                `[CDPGuard] Discovery rejected (${statusCode}): ${safeReason}`,
            );
            emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'cdp',
                action: 'cdp.discovery.rejected',
                outcome: 'blocked',
                profileId: route.profileId || undefined,
                message: `CDP 发现接口请求被拒绝 (${statusCode}): ${safeReason}`,
                details: {
                    statusCode,
                    errorCode: errCode,
                    route: pathname,
                    isActiveSlot: route.isActiveSlot,
                },
            });
            throw err;
        }

        const discoveryPath = route.kind === 'version' ? '/json/version' : '/json/list';
        let rawPayload;
        try {
            rawPayload = await fetchJson(
                resolved.internalDebugPort,
                discoveryPath,
            );
        } catch (err) {
            const safeMsg = sanitizeAutomationErrorMessage(
                err,
                'Failed to query upstream browser DevTools endpoint',
            );
            const isTimeout = /timed out/i.test(safeMsg);
            emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'cdp',
                action: 'cdp.discovery.error',
                outcome: 'error',
                profileId: resolved.profileId,
                profileName: resolved.name,
                message: `CDP 发现接口查询失败（${discoveryPath}）：${safeMsg}`,
                details: {
                    route: discoveryPath,
                    isActiveSlot: route.isActiveSlot,
                    errorCode: isTimeout
                        ? 'UPSTREAM_DEVTOOLS_TIMEOUT'
                        : 'UPSTREAM_DEVTOOLS_UNAVAILABLE',
                },
            });
            throw createValidationError(
                `Upstream browser DevTools endpoint failed on ${discoveryPath}: ${safeMsg}`,
                isTimeout
                    ? 'UPSTREAM_DEVTOOLS_TIMEOUT'
                    : 'UPSTREAM_DEVTOOLS_UNAVAILABLE',
                isTimeout ? 504 : 502,
                {
                    profileId: resolved.profileId,
                    profileName: resolved.name,
                    route: discoveryPath,
                    hint: 'Check profile health via list_profiles or diagnostics; restart the profile if Chrome stopped responding.',
                },
            );
        }

        backend.assertPageAccess?.(resolved.profileId);
        if (route.kind === 'version') {
            const payload = rewriteVersionMetadata(rawPayload, {
                boundPort,
                profileId: resolved.profileId,
                isActiveSlot: route.isActiveSlot,
            });
            res.writeHead(200, {
                'Cache-Control': 'no-store',
                'Content-Type': 'application/json; charset=utf-8',
            });
            res.end(JSON.stringify(payload));
            return true;
        }

        const payload = rewriteTargetList(rawPayload, {
            boundPort,
            profileId: resolved.profileId,
            isActiveSlot: route.isActiveSlot,
        });
        res.writeHead(200, {
            'Cache-Control': 'no-store',
            'Content-Type': 'application/json; charset=utf-8',
        });
        res.end(JSON.stringify(payload));
        return true;
    }

    async function handleUpgrade(req, socket, head) {
        const boundPort = getBoundPort();
        const securityCheck = verifyLoopbackRequestSecurity(req, boundPort);
        if (!securityCheck.ok) {
            emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'cdp',
                action: 'cdp.upgrade.rejected',
                outcome: 'blocked',
                message: `CDP 连接升级被安全策略拒绝 (${securityCheck.status}): ${securityCheck.message}`,
                details: {
                    statusCode: securityCheck.status,
                    errorCode: securityCheck.code,
                },
            });
            writeUpgradeError(
                socket,
                securityCheck.status,
                'Forbidden',
                securityCheck.message,
                securityCheck.code,
            );
            return;
        }

        const requiredToken =
            typeof getRequiredToken === 'function' ? getRequiredToken() : null;
        const authCheck = authenticateAutomationRequest(
            req,
            requiredToken,
            boundPort,
        );
        if (!authCheck.ok) {
            emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'cdp',
                action: 'cdp.upgrade.rejected',
                outcome: 'blocked',
                message: `CDP 连接升级鉴权失败 (${authCheck.status}): ${authCheck.code}`,
                details: {
                    statusCode: authCheck.status,
                    errorCode: authCheck.code,
                },
            });
            writeUpgradeError(
                socket,
                authCheck.status,
                authCheck.status === 401 ? 'Unauthorized' : 'Bad Request',
                authCheck.message,
                authCheck.code,
            );
            return;
        }

        const pathname = authCheck.pathname;

        const wsRoute = parseCdpWsRoute(pathname);
        if (!wsRoute) {
            emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'cdp',
                action: 'cdp.upgrade.rejected',
                outcome: 'blocked',
                message: `CDP 连接路径无效 (404): ${pathname}`,
                details: {
                    statusCode: 404,
                    errorCode: 'UNKNOWN_CDP_PATH',
                },
            });
            writeUpgradeError(
                socket,
                404,
                'Not Found',
                `Unknown CDP WebSocket path: ${pathname}`,
                'UNKNOWN_CDP_PATH',
            );
            return;
        }

        let resolved;
        try {
            resolved = await backend.resolveGuardedCdpTarget(
                wsRoute.isActiveSlot ? null : wsRoute.profileId,
            );
            backend.assertPageAccess?.(resolved.profileId);
            if (wsRoute.isActiveSlot && wsRoute.profileId && wsRoute.profileId !== resolved.profileId) {
                emitAudit({
                    level: 'warn',
                    category: 'automation',
                    actor: 'cdp',
                    action: 'cdp.upgrade.rejected',
                    outcome: 'blocked',
                    profileId: resolved.profileId,
                    profileName: resolved.name,
                    message: `CDP 默认槽连接拒绝 (409)：当前默认环境已切换为 [${resolved.name}]`,
                    details: {
                        statusCode: 409,
                        errorCode: 'ACTIVE_PROFILE_CHANGED',
                        requestedProfileId: wsRoute.profileId,
                        activeProfileId: resolved.profileId,
                    },
                });
                writeUpgradeError(
                    socket,
                    409,
                    'Conflict',
                    'Active profile changed. Refresh discovery.',
                    'ACTIVE_PROFILE_CHANGED',
                    {
                        requestedProfileId: wsRoute.profileId,
                        activeProfileId: resolved.profileId,
                        activeProfileName: resolved.name,
                    },
                );
                return;
            }
        } catch (err) {
            const statusCode =
                err &&
                typeof err === 'object' &&
                Number.isInteger(err.statusCode)
                    ? err.statusCode
                    : 503;
            const errCode =
                err && typeof err === 'object' && typeof err.code === 'string'
                    ? err.code
                    : statusCode === 409
                      ? 'CONFLICT'
                      : 'TARGET_UNAVAILABLE';
            const errDetails =
                err && typeof err === 'object' ? err.details : undefined;
            const safeReason = sanitizeAutomationErrorMessage(err);
            logger?.warn?.(
                `[CDPGuard] Upgrade rejected (${statusCode}): ${safeReason}`,
            );
            emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'cdp',
                action: 'cdp.upgrade.rejected',
                outcome: 'blocked',
                profileId: wsRoute.profileId || undefined,
                message: `CDP 连接升级被拒绝 (${statusCode}): ${safeReason}`,
                details: {
                    statusCode,
                    errorCode: errCode,
                    targetType: wsRoute.targetType,
                    isActiveSlot: wsRoute.isActiveSlot,
                },
            });
            writeUpgradeError(
                socket,
                statusCode,
                statusCode === 409 ? 'Conflict' : 'Service Unavailable',
                err instanceof Error ? err.message : 'Target unavailable',
                errCode,
                errDetails,
            );
            return;
        }

        // Atomic single-owner occupancy check before upstream handshake (no await between check & claim)
        if (hasConflictingOccupancy(resolved.profileId, wsRoute)) {
            const activeCount = countProfileSessions(resolved.profileId);
            const busyMsg = `Profile "${resolved.name}" is already occupied by an active AI CDP session. Wait for the requested profile in list_profiles(status="idle").`;
            logger?.warn?.(
                `[CDPGuard] Upgrade rejected (409 PROFILE_BUSY): ${resolved.name}`,
            );
            emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'cdp',
                action: 'cdp.upgrade.rejected',
                outcome: 'blocked',
                profileId: resolved.profileId,
                profileName: resolved.name,
                message: `拒绝 CDP 接入 [${resolved.name}]：环境正被其他 AI 会话占用`,
                details: {
                    statusCode: 409,
                    errorCode: 'PROFILE_BUSY',
                    targetType: wsRoute.targetType,
                    isActiveSlot: wsRoute.isActiveSlot,
                    activeCdpSessions: activeCount,
                },
            });
            writeUpgradeError(
                socket,
                409,
                'Conflict',
                busyMsg,
                'PROFILE_BUSY',
                {
                    profileId: resolved.profileId,
                    profileName: resolved.name,
                    activeCdpSessions: activeCount,
                    targetType: wsRoute.targetType,
                    hint: 'Select another available profile via list_profiles(status="idle") or close the active CDP client first.',
                },
            );
            return;
        }

        const claim = {
            profileId: resolved.profileId,
            targetType: wsRoute.targetType,
            targetId: wsRoute.targetId || '',
            isActiveSlot: Boolean(wsRoute.isActiveSlot),
            aborted: false,
            abort: null,
        };
        connectingClaims.add(claim);
        let claimReleased = false;
        const releaseClaim = () => {
            if (claimReleased) return;
            claimReleased = true;
            connectingClaims.delete(claim);
        };
        socket.once('close', releaseClaim);

        const upstreamUrl =
            wsRoute.targetType === 'browser'
                ? resolved.internalWsEndpoint
                : `ws://127.0.0.1:${resolved.internalDebugPort}/devtools/page/${encodeURIComponent(wsRoute.targetId)}`;

        let upstreamWs;
        try {
            upstreamWs = new WebSocketImpl(upstreamUrl, {
                perMessageDeflate: false,
                maxPayload: 128 * 1024 * 1024,
            });
        } catch (err) {
            releaseClaim();
            socket.off('close', releaseClaim);
            const safeMsg = sanitizeAutomationErrorMessage(
                err,
                'Upstream connect failed',
            );
            emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'cdp',
                action: 'cdp.upgrade.failed',
                outcome: 'error',
                profileId: resolved.profileId,
                profileName: resolved.name,
                message: `连接浏览器内部 CDP 端点失败：${safeMsg}`,
                details: {
                    errorCode: 'UPSTREAM_CONNECT_FAILED',
                    targetType: wsRoute.targetType,
                },
            });
            writeUpgradeError(
                socket,
                502,
                'Bad Gateway',
                safeMsg,
                'UPSTREAM_CONNECT_FAILED',
                {
                    profileId: resolved.profileId,
                    profileName: resolved.name,
                    targetType: wsRoute.targetType,
                },
            );
            return;
        }

        let opened = false;
        const connectStartedAt = Date.now();
        const connectTimer = setTimeout(() => {
            if (!opened && !claim.aborted) {
                releaseClaim();
                socket.off('close', releaseClaim);
                const elapsedMs = Math.max(0, Date.now() - connectStartedAt);
                try {
                    upstreamWs.terminate?.();
                } catch {
                    // ignore
                }
                emitAudit({
                    level: 'warn',
                    category: 'automation',
                    actor: 'cdp',
                    action: 'cdp.upgrade.failed',
                    outcome: 'error',
                    profileId: resolved.profileId,
                    profileName: resolved.name,
                    durationMs: elapsedMs,
                    message: `连接浏览器内部 CDP 端点超时（${wsRoute.targetType}，耗时 ${elapsedMs}ms，上限 5000ms）`,
                    details: {
                        errorCode: 'UPSTREAM_CONNECT_TIMEOUT',
                        targetType: wsRoute.targetType,
                        elapsedMs,
                        timeoutMs: 5000,
                    },
                });
                writeUpgradeError(
                    socket,
                    504,
                    'Gateway Timeout',
                    `Timed out connecting to browser CDP ${wsRoute.targetType} endpoint after ${elapsedMs}ms (limit 5000ms)`,
                    'UPSTREAM_CONNECT_TIMEOUT',
                    {
                        profileId: resolved.profileId,
                        profileName: resolved.name,
                        targetType: wsRoute.targetType,
                        elapsedMs,
                        timeoutMs: 5000,
                    },
                );
            }
        }, 5000);

        claim.abort = (reason, statusCode = 503, code = 'UPGRADE_ABORTED') => {
            if (claim.aborted || opened) return;
            claim.aborted = true;
            clearTimeout(connectTimer);
            releaseClaim();
            socket.off('close', releaseClaim);
            try {
                upstreamWs.terminate?.();
            } catch {
                // ignore
            }
            emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'cdp',
                action: 'cdp.upgrade.rejected',
                outcome: 'blocked',
                profileId: resolved.profileId,
                profileName: resolved.name,
                message: `CDP 握手被中止 (${statusCode}): ${reason}`,
                details: {
                    statusCode,
                    errorCode: code,
                    targetType: wsRoute.targetType,
                    isActiveSlot: wsRoute.isActiveSlot,
                },
            });
            writeUpgradeError(
                socket,
                statusCode,
                statusCode === 409 ? 'Conflict' : 'Service Unavailable',
                reason,
                code,
                {
                    profileId: resolved.profileId,
                    profileName: resolved.name,
                },
            );
        };

        upstreamWs.once('error', (err) => {
            if (!opened && !claim.aborted) {
                clearTimeout(connectTimer);
                releaseClaim();
                socket.off('close', releaseClaim);
                const safeMsg = sanitizeAutomationErrorMessage(
                    err,
                    'Failed to connect to browser CDP endpoint',
                );
                emitAudit({
                    level: 'warn',
                    category: 'automation',
                    actor: 'cdp',
                    action: 'cdp.upgrade.failed',
                    outcome: 'error',
                    profileId: resolved.profileId,
                    profileName: resolved.name,
                    message: `连接浏览器内部 CDP 端点失败：${safeMsg}`,
                    details: {
                        errorCode: 'UPSTREAM_CONNECT_ERROR',
                        targetType: wsRoute.targetType,
                    },
                });
                writeUpgradeError(
                    socket,
                    502,
                    'Bad Gateway',
                    safeMsg,
                    'UPSTREAM_CONNECT_ERROR',
                    {
                        profileId: resolved.profileId,
                        profileName: resolved.name,
                        targetType: wsRoute.targetType,
                    },
                );
            }
        });

        upstreamWs.once('open', () => {
            if (claim.aborted) {
                upstreamWs.terminate();
                return;
            }
            opened = true;
            clearTimeout(connectTimer);

            // Discovery and the upstream connection may straddle an active-target switch.
            const snapshot = wsRoute.isActiveSlot && backend.getActiveTargetSnapshot?.();
            if (snapshot && snapshot.activeProfileId !== resolved.profileId) {
                releaseClaim();
                socket.off('close', releaseClaim);
                upstreamWs.terminate();
                emitAudit({
                    level: 'warn',
                    category: 'automation',
                    actor: 'cdp',
                    action: 'cdp.upgrade.rejected',
                    outcome: 'blocked',
                    profileId: resolved.profileId,
                    profileName: resolved.name,
                    message: `CDP 默认槽握手期间目标环境已切换，连接已中止`,
                    details: {
                        statusCode: 409,
                        errorCode: 'ACTIVE_PROFILE_CHANGED',
                        requestedProfileId: resolved.profileId,
                        activeProfileId: snapshot.activeProfileId,
                    },
                });
                writeUpgradeError(
                    socket,
                    409,
                    'Conflict',
                    'Active profile changed. Refresh discovery.',
                    'ACTIVE_PROFILE_CHANGED',
                    {
                        requestedProfileId: resolved.profileId,
                        activeProfileId: snapshot.activeProfileId,
                        activeProfileName: snapshot.activeProfileName,
                    },
                );
                return;
            }
            if (socket.destroyed) {
                releaseClaim();
                socket.off('close', releaseClaim);
                upstreamWs.terminate();
                return;
            }
            wss.handleUpgrade(req, socket, head, (clientWs) => {
                const startedAt = Date.now();
                const entry = {
                    client: clientLabel(req),
                    profileId: resolved.profileId,
                    profileName: resolved.name || '',
                    targetType: wsRoute.targetType,
                    targetId: wsRoute.targetId || '',
                    isActiveSlot: wsRoute.isActiveSlot,
                    auditSessionId: randomUUID().slice(0, 8),
                    startedAt,
                    lastClientMessageAt: startedAt,
                    lastUpstreamMessageAt: startedAt,
                    lastUpstreamError: null,
                    watchdogTimer: null,
                    clientWs,
                    upstreamWs,
                    closed: false,
                    syntheticSeq: 1000000000,
                    pendingSynthetic: new Map(),
                    pendingClientReplies: new Map(),
                    abortListeners: new Set(),
                    sessionStates: new Map(),
                    stats: {
                        mouseMoves: 0,
                        mouseMoveSyntheticSteps: 0,
                        mouseClicks: 0,
                        mouseClickSyntheticSteps: 0,
                        mouseWheels: 0,
                        mouseWheelSyntheticSteps: 0,
                        typingBursts: 0,
                        typingChars: 0,
                        guardBlocks: 0,
                        scriptEvalCalls: 0,
                        inputErrors: 0,
                        stalledCommands: 0,
                        upstreamErrors: 0,
                    },
                };
                entry.cursor = createCursorObserver(entry, resolved.internalDebugPort, onPointer);
                sessions.add(entry);
                releaseClaim();
                socket.off('close', releaseClaim);
                notifySessionsChanged();

                if (slowCommandWarnMs > 0) {
                    const intervalMs = Math.max(50, Number(watchdogIntervalMs) || 2000);
                    entry.watchdogTimer = setInterval(() => {
                        if (entry.closed || entry.pendingClientReplies.size === 0) {
                            return;
                        }
                        const nowMs = Date.now();
                        const newlySlowByMethod = new Map();
                        for (const reqInfo of entry.pendingClientReplies.values()) {
                            if (reqInfo.warned) continue;
                            const elapsedMs = Math.max(
                                0,
                                nowMs - (reqInfo.sentAt || reqInfo.receivedAt || nowMs),
                            );
                            if (elapsedMs >= slowCommandWarnMs) {
                                reqInfo.warned = true;
                                entry.stats.stalledCommands += 1;
                                const methodKey = reqInfo.method || 'unknown';
                                let group = newlySlowByMethod.get(methodKey);
                                if (!group) {
                                    group = {
                                        method: methodKey,
                                        count: 0,
                                        maxElapsedMs: 0,
                                        cdpSessionId: reqInfo.sessionId || undefined,
                                        phase: reqInfo.phase,
                                        targetDetached: false,
                                    };
                                    newlySlowByMethod.set(methodKey, group);
                                }
                                group.count += 1;
                                if (elapsedMs >= group.maxElapsedMs) {
                                    group.maxElapsedMs = elapsedMs;
                                    group.cdpSessionId =
                                        reqInfo.sessionId || group.cdpSessionId;
                                    group.phase = reqInfo.phase;
                                }
                                if (reqInfo.targetDetached) {
                                    group.targetDetached = true;
                                }
                            }
                        }
                        if (newlySlowByMethod.size > 0) {
                            const lastUpstreamAgeMs = Math.max(
                                0,
                                nowMs - (entry.lastUpstreamMessageAt || entry.startedAt),
                            );
                            for (const group of newlySlowByMethod.values()) {
                                const countLabel =
                                    group.count > 1
                                        ? ` 等 ${group.count} 条并发请求`
                                        : '';
                                emitAudit({
                                    level: 'warn',
                                    category: 'automation',
                                    actor: 'cdp',
                                    action: 'cdp.command.slow',
                                    outcome: 'error',
                                    profileId: entry.profileId,
                                    profileName: entry.profileName,
                                    sessionId: entry.auditSessionId,
                                    durationMs: group.maxElapsedMs,
                                    message: `CDP 命令长时间无响应：${group.method}${countLabel}（${group.count > 1 ? '最长' : ''}已等待 ${group.maxElapsedMs}ms${group.targetDetached ? '，目标已分离' : ''}）`,
                                    details: {
                                        method: group.method,
                                        stalledCount: group.count,
                                        cdpSessionId: group.cdpSessionId,
                                        phase: group.phase,
                                        elapsedMs: group.maxElapsedMs,
                                        inFlightCount:
                                            entry.pendingClientReplies.size,
                                        lastUpstreamAgeMs,
                                        targetDetached: group.targetDetached,
                                    },
                                });
                            }
                        }
                    }, intervalMs);
                    entry.watchdogTimer.unref?.();
                }

                const initialHumanizeEnabled = Boolean(
                    isHumanizeInputEnabled?.(),
                );
                emitAudit({
                    level: 'info',
                    category: 'automation',
                    actor: 'cdp',
                    action: 'cdp.session.open',
                    outcome: 'ok',
                    profileId: entry.profileId,
                    profileName: entry.profileName,
                    sessionId: entry.auditSessionId,
                    message: `CDP 会话已建立（${wsRoute.isActiveSlot ? '默认活跃端口' : '环境专属端点'} · ${wsRoute.targetType} · 拟人输入${initialHumanizeEnabled ? '已开启' : '已关闭'}）`,
                    details: {
                        targetType: wsRoute.targetType,
                        isActiveSlot: wsRoute.isActiveSlot,
                        humanizeInput: initialHumanizeEnabled,
                    },
                });

                function trackPendingClientReply(meta, phase = 'upstream') {
                    if (!meta || meta.id === undefined || meta.id === null) {
                        return;
                    }
                    const nowMs = Date.now();
                    entry.pendingClientReplies.set(meta.id, {
                        id: meta.id,
                        method: meta.method || 'unknown',
                        sessionId: meta.sessionId || undefined,
                        receivedAt: nowMs,
                        sentAt: nowMs,
                        phase,
                        warned: false,
                        targetDetached: false,
                    });
                }

                function forwardToUpstream(frameData, isBinary, meta = null) {
                    if (meta && meta.id !== undefined && meta.id !== null) {
                        const existing = entry.pendingClientReplies.get(meta.id);
                        if (existing) {
                            existing.phase = 'upstream';
                            existing.sentAt = Date.now();
                        } else {
                            trackPendingClientReply(meta, 'upstream');
                        }
                    }
                    if (upstreamWs.readyState !== WebSocketImpl.OPEN) {
                        if (meta && meta.id !== undefined && meta.id !== null) {
                            entry.pendingClientReplies.delete(meta.id);
                            sendClientErrorReply(
                                meta.id,
                                meta.sessionId,
                                new Error(
                                    `Upstream browser CDP socket is not open while forwarding ${meta.method || 'CDP command'}`,
                                ),
                            );
                        }
                        closeSessionPair(
                            entry,
                            1011,
                            'Upstream browser CDP socket is not open',
                        );
                        return false;
                    }
                    try {
                        upstreamWs.send(frameData, { binary: Boolean(isBinary) });
                        if (!isBinary && meta?.method === 'Input.dispatchMouseEvent') {
                            entry.cursor?.sent(frameData);
                        }
                        return true;
                    } catch (sendErr) {
                        const safeMsg = sanitizeAutomationErrorMessage(
                            sendErr,
                            'Failed to forward CDP command to browser',
                        );
                        if (meta && meta.id !== undefined && meta.id !== null) {
                            entry.pendingClientReplies.delete(meta.id);
                            sendClientErrorReply(
                                meta.id,
                                meta.sessionId,
                                new Error(
                                    `Failed to forward ${meta.method || 'CDP command'} to browser: ${safeMsg}`,
                                ),
                            );
                        }
                        emitAudit({
                            level: 'warn',
                            category: 'automation',
                            actor: 'cdp',
                            action: 'cdp.forward.error',
                            outcome: 'error',
                            profileId: entry.profileId,
                            profileName: entry.profileName,
                            sessionId: entry.auditSessionId,
                            message: `转发 CDP 命令到浏览器失败（${meta?.method || 'unknown'}）：${safeMsg}`,
                            details: {
                                method: meta?.method || 'unknown',
                                cdpSessionId: meta?.sessionId || undefined,
                            },
                        });
                        closeSessionPair(
                            entry,
                            1011,
                            `Browser forward error: ${safeMsg}`,
                        );
                        return false;
                    }
                }

                function isEntryHealthy() {
                    if (entry.closed) return false;
                    if (
                        clientWs.readyState !== WebSocketImpl.OPEN ||
                        upstreamWs.readyState !== WebSocketImpl.OPEN
                    ) {
                        return false;
                    }
                    if (
                        typeof backend.isProfileProxyHealthy === 'function' &&
                        !backend.isProfileProxyHealthy(resolved.profileId)
                    ) {
                        closeSessionPair(
                            entry,
                            1011,
                            'Bound proxy disconnected (Fail-Closed)',
                        );
                        return false;
                    }
                    return true;
                }

                function sendClientReply(payload) {
                    if (payload && payload.id !== undefined && payload.id !== null) {
                        entry.pendingClientReplies.delete(payload.id);
                    }
                    try {
                        if (
                            !entry.closed &&
                            clientWs.readyState === WebSocketImpl.OPEN
                        ) {
                            clientWs.send(JSON.stringify(payload));
                        }
                    } catch (sendErr) {
                        logger?.warn?.(
                            `[CDPGuard] Reply failed: ${sanitizeAutomationErrorMessage(sendErr)}`,
                        );
                    }
                }

                function sleepAbortable(ms) {
                    if (!isEntryHealthy()) return Promise.resolve(false);
                    if (!Number.isFinite(ms) || ms <= 0) {
                        return Promise.resolve(true);
                    }
                    return new Promise((resolve) => {
                        let remaining = Math.round(ms);
                        let timer = null;
                        let finished = false;

                        const finish = (ok) => {
                            if (finished) return;
                            finished = true;
                            if (timer !== null) {
                                clearTimeout(timer);
                                timer = null;
                            }
                            entry.abortListeners.delete(onAbort);
                            resolve(ok);
                        };

                        const onAbort = () => finish(false);
                        entry.abortListeners.add(onAbort);

                        const tick = () => {
                            if (!isEntryHealthy()) {
                                finish(false);
                                return;
                            }
                            if (remaining <= 0) {
                                finish(true);
                                return;
                            }
                            const slice = Math.min(remaining, 35);
                            remaining -= slice;
                            timer = setTimeout(tick, slice);
                        };

                        tick();
                    });
                }

                function nextSyntheticCallId() {
                    entry.syntheticSeq += 1;
                    if (entry.syntheticSeq > 1900000000) {
                        entry.syntheticSeq = 1000000001;
                    }
                    return entry.syntheticSeq;
                }

                function sendSyntheticUpstream(method, params, sessionId) {
                    if (!isEntryHealthy()) {
                        return Promise.reject(new Error('CDP session closed'));
                    }
                    const callId = nextSyntheticCallId();
                    const startedAt = Date.now();
                    return new Promise((resolve, reject) => {
                        const timer = setTimeout(() => {
                            if (entry.pendingSynthetic.has(callId)) {
                                entry.pendingSynthetic.delete(callId);
                                const elapsedMs = Math.max(
                                    0,
                                    Date.now() - startedAt,
                                );
                                reject(
                                    new Error(
                                        `Synthetic CDP command timed out: ${method} after ${elapsedMs}ms (limit 5000ms)`,
                                    ),
                                );
                            }
                        }, 5000);
                        entry.pendingSynthetic.set(callId, {
                            resolve,
                            reject,
                            timer,
                        });
                        try {
                            const frame = {
                                id: callId,
                                method,
                                params,
                                ...(sessionId ? { sessionId } : {}),
                            };
                            upstreamWs.send(JSON.stringify(frame));
                            if (method === 'Input.dispatchMouseEvent') {
                                entry.cursor?.mouse(params, sessionId);
                            }
                        } catch (err) {
                            clearTimeout(timer);
                            entry.pendingSynthetic.delete(callId);
                            reject(err);
                        }
                    });
                }

                function sendClientErrorReply(id, sessionId, err) {
                    if (id === undefined || id === null) return;
                    const cdpError =
                        err &&
                        typeof err === 'object' &&
                        err.cdpError &&
                        typeof err.cdpError === 'object'
                            ? err.cdpError
                            : {
                                  code: -32000,
                                  message: sanitizeAutomationErrorMessage(
                                      err,
                                      'CDP Guard input shaping failed',
                                  ),
                              };
                    sendClientReply({
                        id,
                        ...(sessionId ? { sessionId } : {}),
                        error: cdpError,
                    });
                }

                async function sendSyntheticChecked(method, params, sessionId) {
                    const ack = await sendSyntheticUpstream(
                        method,
                        params,
                        sessionId,
                    );
                    if (ack?.error) {
                        const wrapped = new Error(
                            typeof ack.error.message === 'string'
                                ? ack.error.message
                                : `Synthetic CDP command failed: ${method}`,
                        );
                        wrapped.cdpError = ack.error;
                        throw wrapped;
                    }
                    return ack;
                }

                async function dispatchPipelinedSyntheticSteps(
                    stepDescriptors,
                    sessionId,
                ) {
                    let firstError = null;
                    const inflight = [];
                    let dispatched = 0;

                    for (const step of stepDescriptors) {
                        if (firstError) break;
                        if (step.delayBeforeMs > 0) {
                            const ok = await sleepAbortable(step.delayBeforeMs);
                            if (!ok) {
                                return { completed: false, dispatched };
                            }
                        } else if (!isEntryHealthy()) {
                            return { completed: false, dispatched };
                        }
                        if (firstError) break;
                        const pending = sendSyntheticChecked(
                            step.method,
                            step.params,
                            sessionId,
                        ).catch((err) => {
                            if (!firstError) firstError = err;
                        });
                        inflight.push(pending);
                        dispatched += 1;
                    }

                    if (inflight.length > 0) {
                        await Promise.all(inflight);
                    }
                    if (firstError) {
                        throw firstError;
                    }
                    return { completed: isEntryHealthy(), dispatched };
                }

                function getSessionState(sessionKey) {
                    let state = entry.sessionStates.get(sessionKey);
                    if (!state) {
                        const initialCursor = pickInitialCursorPoint(randInt);
                        state = {
                            queueTail: Promise.resolve(),
                            pendingCount: 0,
                            burstStartedAt: 0,
                            lastKeyDownAt: 0,
                            lastKeyDownToken: '',
                            lastDownPauseBoundary: false,
                            lastCharCompletedAt: 0,
                            lastWasPause: false,
                            streakCount: 0,
                            pacedKeyCount: 0,
                            pacedBurstStartAt: 0,
                            cursorX: initialCursor.x,
                            cursorY: initialCursor.y,
                            lastMouseMoveAt: 0,
                            lastMoveSummary: null,
                            activePress: null,
                            lastClickRawX: -999,
                            lastClickRawY: -999,
                            lastClickAdjusted: null,
                            lastWheelAt: 0,
                        };
                        entry.sessionStates.set(sessionKey, state);
                    }
                    return state;
                }

                function resetTypingBurstState(state, trigger = 'transition') {
                    flushSessionTypingSummary(entry, state, trigger);
                    state.streakCount = 0;
                    state.burstStartedAt = 0;
                    state.lastCharCompletedAt = 0;
                    state.lastKeyDownAt = 0;
                    state.lastWasPause = false;
                }

                function enqueueSessionWork(
                    sessionKey,
                    workFn,
                    replyMeta = null,
                ) {
                    const state = getSessionState(sessionKey);
                    state.pendingCount += 1;
                    state.queueTail = state.queueTail
                        .then(() => workFn(state))
                        .catch((err) => {
                            if (!entry.closed) {
                                const safeMsg =
                                    sanitizeAutomationErrorMessage(err);
                                entry.stats.inputErrors += 1;
                                logger?.warn?.(
                                    `[CDPGuard] Input shaper error: ${safeMsg}`,
                                );
                                emitAudit({
                                    level: 'warn',
                                    category: 'automation',
                                    actor: 'cdp',
                                    action: 'cdp.input.error',
                                    outcome: 'error',
                                    profileId: entry.profileId,
                                    profileName: entry.profileName,
                                    sessionId: entry.auditSessionId,
                                    message: `CDP 输入整形失败: ${safeMsg}`,
                                    details: {
                                        action: replyMeta?.action || 'unknown',
                                    },
                                });
                                if (
                                    replyMeta &&
                                    replyMeta.id !== undefined &&
                                    replyMeta.id !== null
                                ) {
                                    sendClientErrorReply(
                                        replyMeta.id,
                                        replyMeta.sessionId,
                                        err,
                                    );
                                }
                            }
                        })
                        .finally(() => {
                            state.pendingCount = Math.max(
                                0,
                                state.pendingCount - 1,
                            );
                        });
                }

                clientWs.on('message', (data, isBinary) => {
                    if (!isEntryHealthy()) {
                        return;
                    }
                    entry.lastClientMessageAt = Date.now();
                    let requestMeta = null;

                    if (!isBinary) {
                        const humanizeActive = Boolean(
                            isHumanizeInputEnabled?.(),
                        );
                        const verdict = inspectClientCdpMessage(data, {
                            humanizeInput: humanizeActive,
                            speed: humanizeSpeed,
                            maxBudgetMs: humanizeMaxBudgetMs,
                            randInt,
                        });

                        if (verdict.action === 'reply') {
                            entry.stats.guardBlocks += 1;
                            emitAudit({
                                level:
                                    verdict.reason ===
                                    'blocked_incognito_context'
                                        ? 'warn'
                                        : 'info',
                                category: 'automation',
                                actor: 'cdp',
                                action: 'cdp.guard.block',
                                outcome: 'blocked',
                                profileId: entry.profileId,
                                profileName: entry.profileName,
                                sessionId: entry.auditSessionId,
                                message:
                                    verdict.reason ===
                                    'blocked_incognito_context'
                                        ? `CDP 守卫已拦截新建无痕上下文 (${verdict.method})`
                                        : `CDP 守卫已忽略外部覆盖指令 (${verdict.method})`,
                                details: {
                                    reason: verdict.reason,
                                    method: verdict.method,
                                },
                            });
                            sendClientReply(verdict.payload);
                            return;
                        }

                        if (verdict.action === 'humanize_insert_text') {
                            const sessionKey = verdict.sessionId || '__root__';
                            trackPendingClientReply(
                                {
                                    id: verdict.id,
                                    method: 'Input.insertText',
                                    sessionId: verdict.sessionId,
                                },
                                'shaping',
                            );
                            enqueueSessionWork(
                                sessionKey,
                                async (state) => {
                                    const startedAt = Date.now();
                                    let shiftDown = false;
                                    try {
                                        for (const step of verdict.plan.steps) {
                                            if (step.delayBeforeMs > 0) {
                                                const ok = await sleepAbortable(
                                                    step.delayBeforeMs,
                                                );
                                                if (!ok) return;
                                            } else if (!isEntryHealthy()) {
                                                return;
                                            }

                                            const {
                                                beforeDwell,
                                                afterDwell,
                                                nextShiftDown,
                                            } = buildCdpCommandsForTypingStep(
                                                step,
                                                shiftDown,
                                            );
                                            shiftDown = nextShiftDown;

                                            for (const cmd of beforeDwell) {
                                                if (!isEntryHealthy()) return;
                                                await sendSyntheticChecked(
                                                    cmd.method,
                                                    cmd.params,
                                                    verdict.sessionId,
                                                );
                                            }

                                            if (step.dwellMs > 0) {
                                                const ok = await sleepAbortable(
                                                    step.dwellMs,
                                                );
                                                if (!ok) return;
                                            }

                                            for (const cmd of afterDwell) {
                                                if (!isEntryHealthy()) return;
                                                await sendSyntheticChecked(
                                                    cmd.method,
                                                    cmd.params,
                                                    verdict.sessionId,
                                                );
                                            }
                                        }
                                    } finally {
                                        if (
                                            shiftDown &&
                                            !entry.closed &&
                                            upstreamWs.readyState ===
                                                WebSocketImpl.OPEN
                                        ) {
                                            await sendSyntheticUpstream(
                                                'Input.dispatchKeyEvent',
                                                { ...SHIFT_LEFT_UP_PARAMS },
                                                verdict.sessionId,
                                            ).catch(() => {});
                                        }
                                    }

                                    if (!isEntryHealthy()) return;
                                    const durationMs = Math.max(
                                        0,
                                        Date.now() - startedAt,
                                    );
                                    const steps = verdict.plan.steps;
                                    state.lastCharCompletedAt = Date.now();
                                    const lastStep = steps[steps.length - 1];
                                    const lastChar =
                                        lastStep?.spec?.text ||
                                        lastStep?.spec?.key ||
                                        '';
                                    state.lastWasPause = Boolean(
                                        lastChar &&
                                            isPauseBoundaryChar(lastChar),
                                    );
                                    entry.stats.typingBursts += 1;
                                    entry.stats.typingChars += steps.length;
                                    emitAudit({
                                        level: 'info',
                                        category: 'automation',
                                        actor: 'cdp',
                                        action: 'cdp.humanize.typing',
                                        outcome: 'ok',
                                        profileId: entry.profileId,
                                        profileName: entry.profileName,
                                        sessionId: entry.auditSessionId,
                                        durationMs,
                                        message: `拟人文本输入展开 · ${steps.length} 步按键 · 耗时 ${durationMs}ms`,
                                        details: {
                                            mode: 'insert_text',
                                            steps: steps.length,
                                        },
                                    });
                                    sendClientReply({
                                        id: verdict.id,
                                        result: {},
                                        ...(verdict.sessionId
                                            ? { sessionId: verdict.sessionId }
                                            : {}),
                                    });
                                },
                                {
                                    id: verdict.id,
                                    sessionId: verdict.sessionId,
                                    action: verdict.action,
                                },
                            );
                            return;
                        }

                        if (verdict.action === 'pace_single_insert') {
                            const sessionKey = verdict.sessionId || '__root__';
                            const meta = {
                                id: verdict.id,
                                method: 'Input.insertText',
                                sessionId: verdict.sessionId,
                            };
                            trackPendingClientReply(meta, 'shaping');
                            enqueueSessionWork(
                                sessionKey,
                                async (state) => {
                                    const now = Date.now();
                                    if (
                                        state.lastCharCompletedAt === 0 ||
                                        now - state.lastCharCompletedAt > 350
                                    ) {
                                        if (state.pacedKeyCount > 0) {
                                            flushSessionTypingSummary(
                                                entry,
                                                state,
                                                'idle_gap',
                                            );
                                        }
                                        state.streakCount = 0;
                                        state.burstStartedAt = now;
                                    }
                                    if (!state.pacedBurstStartAt) {
                                        state.pacedBurstStartAt = now;
                                    }
                                    const elapsed =
                                        state.lastCharCompletedAt > 0
                                            ? now - state.lastCharCompletedAt
                                            : Infinity;
                                    const burstElapsedMs =
                                        state.burstStartedAt > 0
                                            ? Math.max(
                                                  0,
                                                  now - state.burstStartedAt,
                                              )
                                            : 0;
                                    const delayMs = computeCdpKeyPacingDelayMs(
                                        {
                                            phase: 'flight',
                                            elapsedMs: elapsed,
                                            streakCount: state.streakCount,
                                            burstElapsedMs,
                                            afterPauseBoundary:
                                                state.lastWasPause,
                                            speed: humanizeSpeed,
                                        },
                                        randInt,
                                    );
                                    if (delayMs > 0) {
                                        const ok =
                                            await sleepAbortable(delayMs);
                                        if (!ok) return;
                                    } else if (!isEntryHealthy()) {
                                        return;
                                    }
                                    state.streakCount += 1;
                                    state.pacedKeyCount += 1;
                                    state.lastCharCompletedAt = Date.now();
                                    state.lastWasPause = Boolean(
                                        verdict.isPauseBoundary,
                                    );
                                    forwardToUpstream(data, false, meta);
                                },
                                {
                                    id: verdict.id,
                                    sessionId: verdict.sessionId,
                                    action: verdict.action,
                                },
                            );
                            return;
                        }

                        if (verdict.action === 'pace_key_event') {
                            const sessionKey = verdict.sessionId || '__root__';
                            const meta = {
                                id: verdict.id,
                                method: 'Input.dispatchKeyEvent',
                                sessionId: verdict.sessionId,
                            };
                            trackPendingClientReply(meta, 'shaping');
                            enqueueSessionWork(
                                sessionKey,
                                async (state) => {
                                    const now = Date.now();
                                    if (verdict.eventType === 'keyDown') {
                                        if (
                                            state.lastCharCompletedAt === 0 ||
                                            now - state.lastCharCompletedAt >
                                                350
                                        ) {
                                            if (state.pacedKeyCount > 0) {
                                                flushSessionTypingSummary(
                                                    entry,
                                                    state,
                                                    'idle_gap',
                                                );
                                            }
                                            state.streakCount = 0;
                                            state.burstStartedAt = now;
                                        }
                                        if (!state.pacedBurstStartAt) {
                                            state.pacedBurstStartAt = now;
                                        }
                                        const elapsed =
                                            state.lastCharCompletedAt > 0
                                                ? now -
                                                  state.lastCharCompletedAt
                                                : Infinity;
                                        const burstElapsedMs =
                                            state.burstStartedAt > 0
                                                ? Math.max(
                                                      0,
                                                      now -
                                                          state.burstStartedAt,
                                                  )
                                                : 0;
                                        const delayMs =
                                            computeCdpKeyPacingDelayMs(
                                                {
                                                    phase: 'flight',
                                                    elapsedMs: elapsed,
                                                    streakCount:
                                                        state.streakCount,
                                                    burstElapsedMs,
                                                    afterPauseBoundary:
                                                        state.lastWasPause,
                                                    speed: humanizeSpeed,
                                                },
                                                randInt,
                                            );
                                        if (delayMs > 0) {
                                            const ok =
                                                await sleepAbortable(delayMs);
                                            if (!ok) return;
                                        } else if (!isEntryHealthy()) {
                                            return;
                                        }
                                        state.lastKeyDownAt = Date.now();
                                        state.lastKeyDownToken =
                                            verdict.keyToken;
                                        state.lastDownPauseBoundary = Boolean(
                                            verdict.isPauseBoundary,
                                        );
                                        forwardToUpstream(data, false, meta);
                                        return;
                                    }

                                    // eventType === 'keyUp'
                                    const matchesDown =
                                        state.lastKeyDownAt > 0 &&
                                        (!state.lastKeyDownToken ||
                                            state.lastKeyDownToken ===
                                                verdict.keyToken);
                                    const elapsed = matchesDown
                                        ? now - state.lastKeyDownAt
                                        : Infinity;
                                    const burstElapsedMs =
                                        state.burstStartedAt > 0
                                            ? Math.max(
                                                  0,
                                                  now - state.burstStartedAt,
                                              )
                                            : 0;
                                    const delayMs = computeCdpKeyPacingDelayMs(
                                        {
                                            phase: 'dwell',
                                            elapsedMs: elapsed,
                                            streakCount: state.streakCount,
                                            burstElapsedMs,
                                            speed: humanizeSpeed,
                                        },
                                        randInt,
                                    );
                                    if (delayMs > 0) {
                                        const ok =
                                            await sleepAbortable(delayMs);
                                        if (!ok) return;
                                    } else if (!isEntryHealthy()) {
                                        return;
                                    }
                                    state.streakCount += 1;
                                    state.pacedKeyCount += 1;
                                    state.lastCharCompletedAt = Date.now();
                                    state.lastWasPause = Boolean(
                                        state.lastDownPauseBoundary ||
                                            verdict.isPauseBoundary,
                                    );
                                    state.lastKeyDownAt = 0;
                                    forwardToUpstream(data, false, meta);
                                },
                                {
                                    id: verdict.id,
                                    sessionId: verdict.sessionId,
                                    action: verdict.action,
                                },
                            );
                            return;
                        }

                        // Preserve strict FIFO ordering if a typing burst is currently draining on this session
                        if (verdict.action === 'track_mouse_drag') {
                            const sessionKey = verdict.sessionId || '__root__';
                            const meta = {
                                id: verdict.id,
                                method: 'Input.dispatchMouseEvent',
                                sessionId: verdict.sessionId,
                            };
                            trackPendingClientReply(meta, 'shaping');
                            enqueueSessionWork(
                                sessionKey,
                                async (state) => {
                                    if (!isEntryHealthy()) return;
                                    state.cursorX = verdict.x;
                                    state.cursorY = verdict.y;
                                    state.lastMouseMoveAt = Date.now();
                                    forwardToUpstream(data, false, meta);
                                },
                                {
                                    id: verdict.id,
                                    sessionId: verdict.sessionId,
                                    action: verdict.action,
                                },
                            );
                            return;
                        }

                        if (verdict.action === 'humanize_mouse_move') {
                            const sessionKey = verdict.sessionId || '__root__';
                            const meta = {
                                id: verdict.id,
                                method: 'Input.dispatchMouseEvent',
                                sessionId: verdict.sessionId,
                            };
                            trackPendingClientReply(meta, 'shaping');
                            enqueueSessionWork(
                                sessionKey,
                                async (state) => {
                                    const startedAt = Date.now();
                                    const fromX = state.cursorX;
                                    const fromY = state.cursorY;
                                    const distancePx = Math.round(
                                        Math.hypot(
                                            verdict.x - fromX,
                                            verdict.y - fromY,
                                        ),
                                    );
                                    let syntheticSteps = 0;
                                    let skipReason = null;

                                    if (startedAt - state.lastMouseMoveAt >= 18) {
                                        const steps =
                                            buildHumanMouseApproachSteps(
                                                {
                                                    fromX,
                                                    fromY,
                                                    toX: verdict.x,
                                                    toY: verdict.y,
                                                },
                                                randInt,
                                            );
                                        if (steps.length > 1) {
                                            const descriptors = steps
                                                .slice(0, -1)
                                                .map((s) => ({
                                                    delayBeforeMs:
                                                        s.delayBeforeMs,
                                                    method: 'Input.dispatchMouseEvent',
                                                    params: {
                                                        ...verdict.params,
                                                        type: 'mouseMoved',
                                                        x: s.x,
                                                        y: s.y,
                                                    },
                                                }));
                                            const pipeRes =
                                                await dispatchPipelinedSyntheticSteps(
                                                    descriptors,
                                                    verdict.sessionId,
                                                );
                                            if (!pipeRes.completed) return;
                                            syntheticSteps = pipeRes.dispatched;
                                            const finalDelay =
                                                steps[steps.length - 1]
                                                    .delayBeforeMs;
                                            if (finalDelay > 0) {
                                                const ok = await sleepAbortable(
                                                    finalDelay,
                                                );
                                                if (!ok) return;
                                            }
                                        } else {
                                            skipReason = 'short_hop';
                                        }
                                    } else {
                                        skipReason = 'recent_stream';
                                    }
                                    if (!isEntryHealthy()) return;
                                    const completedAt = Date.now();
                                    const durationMs = Math.max(
                                        0,
                                        completedAt - startedAt,
                                    );
                                    state.cursorX = verdict.x;
                                    state.cursorY = verdict.y;
                                    state.lastMouseMoveAt = completedAt;
                                    state.lastMoveSummary = {
                                        at: completedAt,
                                        toX: verdict.x,
                                        toY: verdict.y,
                                        fromX,
                                        fromY,
                                        distancePx,
                                        syntheticSteps,
                                        durationMs,
                                    };
                                    entry.stats.mouseMoves += 1;
                                    entry.stats.mouseMoveSyntheticSteps +=
                                        syntheticSteps;
                                    if (syntheticSteps > 0) {
                                        emitAudit({
                                            level: 'debug',
                                            category: 'automation',
                                            actor: 'cdp',
                                            action: 'cdp.humanize.mouse_move',
                                            outcome: 'ok',
                                            profileId: entry.profileId,
                                            profileName: entry.profileName,
                                            sessionId: entry.auditSessionId,
                                            durationMs,
                                            message: `模拟鼠标移动 (${Math.round(fromX)}, ${Math.round(fromY)}) -> (${Math.round(verdict.x)}, ${Math.round(verdict.y)}) · 贝塞尔 ${syntheticSteps + 1} 步 · ${distancePx}px`,
                                            details: {
                                                fromX,
                                                fromY,
                                                toX: verdict.x,
                                                toY: verdict.y,
                                                distancePx,
                                                bezierSteps: syntheticSteps + 1,
                                            },
                                        });
                                    } else if (
                                        skipReason &&
                                        distancePx >= 24
                                    ) {
                                        emitAudit({
                                            level: 'debug',
                                            category: 'automation',
                                            actor: 'cdp',
                                            action: 'cdp.humanize.mouse_move',
                                            outcome: 'skipped',
                                            profileId: entry.profileId,
                                            profileName: entry.profileName,
                                            sessionId: entry.auditSessionId,
                                            durationMs,
                                            message: `鼠标移动透传 (${Math.round(verdict.x)}, ${Math.round(verdict.y)}) · 跳过插值 (${skipReason})`,
                                            details: {
                                                toX: verdict.x,
                                                toY: verdict.y,
                                                distancePx,
                                                skipReason,
                                            },
                                        });
                                    }
                                    forwardToUpstream(data, false, meta);
                                },
                                {
                                    id: verdict.id,
                                    sessionId: verdict.sessionId,
                                    action: verdict.action,
                                },
                            );
                            return;
                        }

                        if (verdict.action === 'humanize_mouse_press') {
                            const sessionKey = verdict.sessionId || '__root__';
                            const meta = {
                                id: verdict.id,
                                method: 'Input.dispatchMouseEvent',
                                sessionId: verdict.sessionId,
                            };
                            trackPendingClientReply(meta, 'shaping');
                            enqueueSessionWork(
                                sessionKey,
                                async (state) => {
                                    const startedAt = Date.now();
                                    const isRepeatMultiClick =
                                        verdict.clickCount >= 2 &&
                                        state.lastClickAdjusted &&
                                        Math.hypot(
                                            verdict.x - state.lastClickRawX,
                                            verdict.y - state.lastClickRawY,
                                        ) < 4;
                                    const adjusted = isRepeatMultiClick
                                        ? state.lastClickAdjusted
                                        : computeSafeClickJitterPoint(
                                              verdict.x,
                                              verdict.y,
                                              randInt,
                                          );

                                    const dist = Math.hypot(
                                        adjusted.x - state.cursorX,
                                        adjusted.y - state.cursorY,
                                    );
                                    const moveModifiers =
                                        Number(verdict.params.modifiers) || 0;
                                    let pressApproachSteps = 0;
                                    let settled = false;

                                    if (dist >= 24) {
                                        const steps =
                                            buildHumanMouseApproachSteps(
                                                {
                                                    fromX: state.cursorX,
                                                    fromY: state.cursorY,
                                                    toX: adjusted.x,
                                                    toY: adjusted.y,
                                                },
                                                randInt,
                                            );
                                        const descriptors = steps.map((s) => ({
                                            delayBeforeMs: s.delayBeforeMs,
                                            method: 'Input.dispatchMouseEvent',
                                            params: {
                                                type: 'mouseMoved',
                                                x: s.x,
                                                y: s.y,
                                                button: 'none',
                                                buttons: 0,
                                                modifiers: moveModifiers,
                                            },
                                        }));
                                        const pipeRes =
                                            await dispatchPipelinedSyntheticSteps(
                                                descriptors,
                                                verdict.sessionId,
                                            );
                                        if (!pipeRes.completed) return;
                                        pressApproachSteps = pipeRes.dispatched;
                                        state.cursorX = adjusted.x;
                                        state.cursorY = adjusted.y;
                                        state.lastMouseMoveAt = Date.now();
                                    } else if (dist > 0.05) {
                                        // Smoothly settle pointer onto the exact jittered click point
                                        // so the final mousemove coordinate always matches mousedown.
                                        const settleMs =
                                            computeHumanPointerSettleMs(
                                                randInt,
                                            );
                                        const ok =
                                            await sleepAbortable(settleMs);
                                        if (!ok) return;
                                        await sendSyntheticChecked(
                                            'Input.dispatchMouseEvent',
                                            {
                                                type: 'mouseMoved',
                                                x: adjusted.x,
                                                y: adjusted.y,
                                                button: 'none',
                                                buttons: 0,
                                                modifiers: moveModifiers,
                                            },
                                            verdict.sessionId,
                                        );
                                        settled = true;
                                        pressApproachSteps += 1;
                                        state.cursorX = adjusted.x;
                                        state.cursorY = adjusted.y;
                                        state.lastMouseMoveAt = Date.now();
                                    }
                                    if (!isEntryHealthy()) return;

                                    const elapsedSinceMoveMs =
                                        state.lastMouseMoveAt > 0
                                            ? Math.max(
                                                  0,
                                                  Date.now() -
                                                      state.lastMouseMoveAt,
                                              )
                                            : Infinity;
                                    const preClickPauseMs =
                                        computeHumanPreClickPauseMs(
                                            {
                                                clickCount: verdict.clickCount,
                                                elapsedSinceMoveMs,
                                            },
                                            randInt,
                                        );
                                    if (preClickPauseMs > 0) {
                                        const ok =
                                            await sleepAbortable(
                                                preClickPauseMs,
                                            );
                                        if (!ok) return;
                                    } else if (!isEntryHealthy()) {
                                        return;
                                    }

                                    // Clicking starts a fresh field focus context so subsequent typing
                                    // resumes at natural normal cadence instead of inheriting prior field speed.
                                    resetTypingBurstState(state, 'mouse_click');

                                    const priorMove =
                                        state.lastMoveSummary &&
                                        Date.now() - state.lastMoveSummary.at <
                                            1000 &&
                                        Math.hypot(
                                            verdict.x -
                                                state.lastMoveSummary.toX,
                                            verdict.y -
                                                state.lastMoveSummary.toY,
                                        ) < 4
                                            ? state.lastMoveSummary
                                            : null;

                                    entry.stats.mouseClickSyntheticSteps +=
                                        pressApproachSteps;
                                    state.activePress = {
                                        rawX: verdict.x,
                                        rawY: verdict.y,
                                        x: adjusted.x,
                                        y: adjusted.y,
                                        startedAt,
                                        pressedAt: Date.now(),
                                        clickCount: verdict.clickCount,
                                        preClickPauseMs,
                                        pressApproachSteps,
                                        priorMoveSteps:
                                            priorMove?.syntheticSteps || 0,
                                        priorMoveDurationMs:
                                            priorMove?.durationMs || 0,
                                        settled,
                                    };
                                    state.lastClickRawX = verdict.x;
                                    state.lastClickRawY = verdict.y;
                                    state.lastClickAdjusted = adjusted;
                                    state.cursorX = adjusted.x;
                                    state.cursorY = adjusted.y;
                                    state.lastMouseMoveAt = Date.now();

                                    const rewritten = {
                                        id: verdict.id,
                                        method: 'Input.dispatchMouseEvent',
                                        params: {
                                            ...verdict.params,
                                            x: adjusted.x,
                                            y: adjusted.y,
                                        },
                                        ...(verdict.sessionId
                                            ? { sessionId: verdict.sessionId }
                                            : {}),
                                    };
                                    forwardToUpstream(
                                        JSON.stringify(rewritten),
                                        false,
                                        meta,
                                    );
                                },
                                {
                                    id: verdict.id,
                                    sessionId: verdict.sessionId,
                                    action: verdict.action,
                                },
                            );
                            return;
                        }

                        if (verdict.action === 'humanize_mouse_release') {
                            const sessionKey = verdict.sessionId || '__root__';
                            const meta = {
                                id: verdict.id,
                                method: 'Input.dispatchMouseEvent',
                                sessionId: verdict.sessionId,
                            };
                            trackPendingClientReply(meta, 'shaping');
                            enqueueSessionWork(
                                sessionKey,
                                async (state) => {
                                    const press = state.activePress;
                                    const now = Date.now();
                                    const elapsed = press
                                        ? now - press.pressedAt
                                        : Infinity;
                                    const dwellMs = computeHumanClickDwellMs(
                                        {
                                            clickCount: verdict.clickCount,
                                            elapsedMs: elapsed,
                                        },
                                        randInt,
                                    );
                                    if (dwellMs > 0) {
                                        const ok =
                                            await sleepAbortable(dwellMs);
                                        if (!ok) return;
                                    } else if (!isEntryHealthy()) {
                                        return;
                                    }

                                    const sameSpot =
                                        press &&
                                        Math.hypot(
                                            verdict.x - press.rawX,
                                            verdict.y - press.rawY,
                                        ) < 4;
                                    const outX = sameSpot ? press.x : verdict.x;
                                    const outY = sameSpot ? press.y : verdict.y;
                                    const releasedAt = Date.now();
                                    const totalDwellMs = press
                                        ? Math.max(
                                              0,
                                              releasedAt - press.pressedAt,
                                          )
                                        : dwellMs;
                                    const totalDurationMs = press
                                        ? Math.max(
                                              0,
                                              releasedAt - press.startedAt,
                                          ) + (press.priorMoveDurationMs || 0)
                                        : dwellMs;
                                    const totalTrajectorySteps =
                                        (press?.priorMoveSteps || 0) +
                                        (press?.pressApproachSteps || 0);
                                    state.activePress = null;
                                    state.cursorX = outX;
                                    state.cursorY = outY;

                                    entry.stats.mouseClicks += 1;
                                    emitAudit({
                                        level: 'info',
                                        category: 'automation',
                                        actor: 'cdp',
                                        action: 'cdp.humanize.mouse_click',
                                        outcome: 'ok',
                                        profileId: entry.profileId,
                                        profileName: entry.profileName,
                                        sessionId: entry.auditSessionId,
                                        durationMs: totalDurationMs,
                                        message: `模拟鼠标点击 (${Math.round(press?.rawX ?? verdict.x)}, ${Math.round(press?.rawY ?? verdict.y)}) -> (${outX}, ${outY}) · 合成移动 ${totalTrajectorySteps} 步 · 点击前停顿 ${press?.preClickPauseMs ?? 0}ms · 按压驻留 ${totalDwellMs}ms`,
                                        details: {
                                            rawX: press?.rawX ?? verdict.x,
                                            rawY: press?.rawY ?? verdict.y,
                                            x: outX,
                                            y: outY,
                                            clickCount: verdict.clickCount,
                                            trajectorySteps:
                                                totalTrajectorySteps,
                                            priorMoveSteps:
                                                press?.priorMoveSteps || 0,
                                            pressApproachSteps:
                                                press?.pressApproachSteps || 0,
                                            settled: Boolean(press?.settled),
                                            preClickPauseMs:
                                                press?.preClickPauseMs ?? 0,
                                            dwellMs: totalDwellMs,
                                        },
                                    });

                                    const rewritten = {
                                        id: verdict.id,
                                        method: 'Input.dispatchMouseEvent',
                                        params: {
                                            ...verdict.params,
                                            x: outX,
                                            y: outY,
                                        },
                                        ...(verdict.sessionId
                                            ? { sessionId: verdict.sessionId }
                                            : {}),
                                    };
                                    forwardToUpstream(
                                        JSON.stringify(rewritten),
                                        false,
                                        meta,
                                    );
                                },
                                {
                                    id: verdict.id,
                                    sessionId: verdict.sessionId,
                                    action: verdict.action,
                                },
                            );
                            return;
                        }

                        if (verdict.action === 'humanize_mouse_wheel') {
                            const sessionKey = verdict.sessionId || '__root__';
                            const meta = {
                                id: verdict.id,
                                method: 'Input.dispatchMouseEvent',
                                sessionId: verdict.sessionId,
                            };
                            trackPendingClientReply(meta, 'shaping');
                            enqueueSessionWork(
                                sessionKey,
                                async (state) => {
                                    const startedAt = Date.now();
                                    const steps =
                                        startedAt - state.lastWheelAt >= 28
                                            ? buildHumanWheelSteps(
                                                  {
                                                      deltaX: verdict.deltaX,
                                                      deltaY: verdict.deltaY,
                                                  },
                                                  randInt,
                                              )
                                            : [
                                                  {
                                                      deltaX: verdict.deltaX,
                                                      deltaY: verdict.deltaY,
                                                      delayBeforeMs: 0,
                                                  },
                                              ];
                                    state.lastWheelAt = startedAt;
                                    entry.stats.mouseWheels += 1;

                                    if (steps.length <= 1) {
                                        if (!isEntryHealthy()) return;
                                        forwardToUpstream(data, false, meta);
                                        return;
                                    }

                                    const descriptors = steps
                                        .slice(0, -1)
                                        .map((s) => ({
                                            delayBeforeMs: s.delayBeforeMs,
                                            method: 'Input.dispatchMouseEvent',
                                            params: {
                                                ...verdict.params,
                                                type: 'mouseWheel',
                                                deltaX: s.deltaX,
                                                deltaY: s.deltaY,
                                            },
                                        }));
                                    const pipeRes =
                                        await dispatchPipelinedSyntheticSteps(
                                            descriptors,
                                            verdict.sessionId,
                                        );
                                    if (!pipeRes.completed) return;
                                    const syntheticFrames = pipeRes.dispatched;

                                    const lastStep = steps[steps.length - 1];
                                    if (lastStep.delayBeforeMs > 0) {
                                        const ok = await sleepAbortable(
                                            lastStep.delayBeforeMs,
                                        );
                                        if (!ok) return;
                                    } else if (!isEntryHealthy()) {
                                        return;
                                    }

                                    const durationMs = Math.max(
                                        0,
                                        Date.now() - startedAt,
                                    );
                                    entry.stats.mouseWheelSyntheticSteps +=
                                        syntheticFrames;
                                    emitAudit({
                                        level: 'info',
                                        category: 'automation',
                                        actor: 'cdp',
                                        action: 'cdp.humanize.mouse_wheel',
                                        outcome: 'ok',
                                        profileId: entry.profileId,
                                        profileName: entry.profileName,
                                        sessionId: entry.auditSessionId,
                                        durationMs,
                                        message: `模拟滚轮动量拆分 · delta(${verdict.deltaX}, ${verdict.deltaY}) · ${steps.length} 帧 · 耗时 ${durationMs}ms`,
                                        details: {
                                            deltaX: verdict.deltaX,
                                            deltaY: verdict.deltaY,
                                            frames: steps.length,
                                        },
                                    });

                                    const finalFrame = {
                                        id: verdict.id,
                                        method: 'Input.dispatchMouseEvent',
                                        params: {
                                            ...verdict.params,
                                            type: 'mouseWheel',
                                            deltaX: lastStep.deltaX,
                                            deltaY: lastStep.deltaY,
                                        },
                                        ...(verdict.sessionId
                                            ? { sessionId: verdict.sessionId }
                                            : {}),
                                    };
                                    forwardToUpstream(
                                        JSON.stringify(finalFrame),
                                        false,
                                        meta,
                                    );
                                },
                                {
                                    id: verdict.id,
                                    sessionId: verdict.sessionId,
                                    action: verdict.action,
                                },
                            );
                            return;
                        }

                        requestMeta = extractCdpRequestMeta(data);

                        const rawFrameText = Buffer.isBuffer(data)
                            ? data.toString('utf8')
                            : typeof data === 'string'
                              ? data
                              : '';
                        if (
                            (requestMeta &&
                                (requestMeta.method === 'Runtime.evaluate' ||
                                    requestMeta.method ===
                                        'Runtime.callFunctionOn')) ||
                            (rawFrameText &&
                                (rawFrameText.includes('"Runtime.evaluate"') ||
                                    rawFrameText.includes(
                                        '"Runtime.callFunctionOn"',
                                    )))
                        ) {
                            entry.stats.scriptEvalCalls += 1;
                        }

                        if (entry.sessionStates.size > 0) {
                            const sessionKey =
                                verdict.sessionId ||
                                requestMeta?.sessionId ||
                                extractCdpFrameSessionKey(data);
                            const existingState =
                                entry.sessionStates.get(sessionKey);
                            if (existingState) {
                                // Field transitions during multi-field `fill_form` emit `DOM.focus` or
                                // `Runtime.callFunctionOn` between fields; reset typing burst state so each
                                // field gets its own natural cadence and independent timeout budget.
                                const isFieldTransition =
                                    requestMeta?.method === 'DOM.focus' ||
                                    requestMeta?.method ===
                                        'Runtime.callFunctionOn' ||
                                    (Boolean(rawFrameText) &&
                                        (rawFrameText.includes('"DOM.focus"') ||
                                            rawFrameText.includes(
                                                '"Runtime.callFunctionOn"',
                                            )));

                                if (existingState.pendingCount > 0) {
                                    trackPendingClientReply(
                                        requestMeta,
                                        'shaping',
                                    );
                                    enqueueSessionWork(
                                        sessionKey,
                                        async (state) => {
                                            if (!isEntryHealthy()) return;
                                            if (isFieldTransition) {
                                                resetTypingBurstState(
                                                    state,
                                                    'field_transition',
                                                );
                                            }
                                            forwardToUpstream(
                                                data,
                                                false,
                                                requestMeta,
                                            );
                                        },
                                        requestMeta
                                            ? {
                                                  id: requestMeta.id,
                                                  sessionId:
                                                      requestMeta.sessionId,
                                                  action: 'queued_passthrough',
                                              }
                                            : null,
                                    );
                                    return;
                                }
                                if (isFieldTransition) {
                                    resetTypingBurstState(
                                        existingState,
                                        'field_transition',
                                    );
                                }
                            }
                        }
                    }

                    forwardToUpstream(data, Boolean(isBinary), requestMeta);
                });

                upstreamWs.on('message', (data, isBinary) => {
                    const nowMs = Date.now();
                    entry.lastUpstreamMessageAt = nowMs;

                    if (!isBinary) {
                        const responseId = extractCdpResponseId(data);
                        if (responseId === null) entry.cursor?.received(data);
                        if (
                            responseId !== null &&
                            entry.pendingSynthetic.size > 0 &&
                            entry.pendingSynthetic.has(responseId)
                        ) {
                            const byteLen = getRawFrameByteLength(data);
                            if (byteLen <= 262144) {
                                try {
                                    const text = Buffer.isBuffer(data)
                                        ? data.toString('utf8')
                                        : String(data);
                                    const parsed = JSON.parse(text);
                                    const pending =
                                        entry.pendingSynthetic.get(responseId);
                                    entry.pendingSynthetic.delete(responseId);
                                    clearTimeout(pending.timer);
                                    pending.resolve(parsed);
                                    return;
                                } catch {
                                    // fall through to pass-through
                                }
                            }
                        }

                        if (
                            responseId !== null &&
                            entry.pendingClientReplies.has(responseId)
                        ) {
                            const reqInfo =
                                entry.pendingClientReplies.get(responseId);
                            entry.pendingClientReplies.delete(responseId);
                            const byteLen = getRawFrameByteLength(data);
                            if (byteLen > 0 && byteLen <= 8192) {
                                const text = Buffer.isBuffer(data)
                                    ? data.toString('utf8')
                                    : typeof data === 'string'
                                      ? data
                                      : '';
                                if (text.includes('"error"')) {
                                    try {
                                        const parsed = JSON.parse(text);
                                        if (parsed && parsed.error) {
                                            entry.stats.upstreamErrors += 1;
                                            entry.lastUpstreamError = {
                                                at: new Date(nowMs).toISOString(),
                                                method: reqInfo.method,
                                                ...(reqInfo.sessionId
                                                    ? {
                                                          cdpSessionId:
                                                              reqInfo.sessionId,
                                                      }
                                                    : {}),
                                                code:
                                                    typeof parsed.error.code ===
                                                    'number'
                                                        ? parsed.error.code
                                                        : undefined,
                                                message:
                                                    sanitizeAutomationErrorMessage(
                                                        parsed.error.message,
                                                        'Upstream CDP error',
                                                    ),
                                            };
                                        }
                                    } catch {
                                        // ignore malformed frame
                                    }
                                }
                            }
                        } else if (
                            responseId === null &&
                            entry.pendingClientReplies.size > 0
                        ) {
                            const byteLen = getRawFrameByteLength(data);
                            if (byteLen > 0 && byteLen <= 4096) {
                                const text = Buffer.isBuffer(data)
                                    ? data.toString('utf8')
                                    : typeof data === 'string'
                                      ? data
                                      : '';
                                if (text.includes('"Target.detachedFromTarget"')) {
                                    try {
                                        const parsed = JSON.parse(text);
                                        const detachedId =
                                            parsed?.params?.sessionId;
                                        if (
                                            typeof detachedId === 'string' &&
                                            detachedId
                                        ) {
                                            for (const reqInfo of entry.pendingClientReplies.values()) {
                                                if (
                                                    reqInfo.sessionId ===
                                                    detachedId
                                                ) {
                                                    reqInfo.targetDetached = true;
                                                }
                                            }
                                        }
                                    } catch {
                                        // ignore malformed event
                                    }
                                }
                            }
                        }
                    }

                    if (clientWs.readyState === WebSocketImpl.OPEN) {
                        try {
                            clientWs.send(data, { binary: Boolean(isBinary) });
                        } catch {
                            // close handler will clean up the broken socket pair
                        }
                    }
                });

                clientWs.once('close', () => {
                    closeSessionPair(entry, 1000, 'Client disconnected');
                });
                clientWs.once('error', () => {
                    closeSessionPair(entry, 1011, 'Client socket error');
                });
                upstreamWs.once('close', () => {
                    closeSessionPair(entry, 1001, 'Browser disconnected');
                });
                upstreamWs.once('error', () => {
                    closeSessionPair(entry, 1011, 'Browser socket error');
                });
            });
        });
    }

    return {
        handleHttpDiscovery,
        handleUpgrade,
        disconnectProfileSessions,
        disconnectSession(profileId, sessionId) {
            const targets = [...sessions].filter(
                (entry) =>
                    !entry.closed &&
                    entry.profileId === profileId &&
                    entry.auditSessionId === sessionId,
            );
            if (targets.length !== 1) return false;
            closeSessionPair(targets[0], 1000, 'Disconnected in Cabin');
            return true;
        },
        disconnectActiveSlotSessions,
        closeAll,
        closeAllSessions: closeAll,
        getActiveSessionCount: () => sessions.size + connectingClaims.size,
        getProfileSessionCount: (profileId) => countProfileSessions(profileId),
        getActiveSlotSessionCount: () => {
            let count = 0;
            for (const entry of sessions) {
                if (!entry.closed && entry.isActiveSlot) {
                    count += 1;
                }
            }
            for (const claim of connectingClaims) {
                if (claim.isActiveSlot) {
                    count += 1;
                }
            }
            return count;
        },
        getActiveSlotProfileIds,
        getAllProfileSessionCounts,
        getProfileDiagnostics,
        getDiagnosticsSnapshot,
    };
}
