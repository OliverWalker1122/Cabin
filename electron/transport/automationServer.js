import { APP_VERSION } from '../domain/appVersion.js';
import http from 'node:http';
import { validateTransport, requestVersion, MODERN_MCP_VERSION } from '../domain/mcpProtocol.js';
import {
    DEFAULT_AUTOMATION_PORT,
    authenticateAutomationRequest,
    formatAutomationBindError,
    sanitizeAutomationErrorDetails,
    sanitizeAutomationErrorMessage,
    validateAutomationPort,
    validateManageProfileArgs,
    validateProfileAction,
    validateProfileListFilters,
    validateUuid,
    verifyLoopbackRequestSecurity,
} from '../domain/automationPolicy.js';
import { parseCdpHttpRoute } from '../domain/cdpGuardPolicy.js';
import { createCdpGuard } from './cdpGuardRelay.js';
import { createMcpHandler } from './mcpServer.js';

export const MAX_AUTOMATION_BODY_BYTES = 256 * 1024;

const BASE_SECURITY_HEADERS = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
};

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

class PayloadTooLargeError extends Error {
    constructor() {
        super('Request body exceeds 256 KB limit');
        this.statusCode = 413;
        this.code = 'PAYLOAD_TOO_LARGE';
    }
}

class BadJsonError extends Error {
    constructor(message = 'Invalid JSON request body') {
        super(message);
        this.statusCode = 400;
        this.code = 'INVALID_JSON';
    }
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
    if (res.writableEnded) return;
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
        ...BASE_SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        ...extraHeaders,
    });
    res.end(body);
}

function sendError(
    res,
    statusCode,
    code,
    message,
    extraHeaders = {},
    details = undefined,
) {
    const safeDetails = sanitizeAutomationErrorDetails(details);
    sendJson(
        res,
        statusCode,
        {
            ok: false,
            error: {
                code,
                message: sanitizeAutomationErrorMessage(
                    message,
                    'Request failed',
                ),
                ...(safeDetails ? { details: safeDetails } : {}),
            },
        },
        extraHeaders,
    );
}

function readRequestBody(req, maxBodyBytes) {
    const contentLengthHeader = req.headers['content-length'];
    if (contentLengthHeader !== undefined) {
        const declared = Number(contentLengthHeader);
        if (Number.isFinite(declared) && declared > maxBodyBytes) {
            return Promise.reject(new PayloadTooLargeError());
        }
    }

    return new Promise((resolve, reject) => {
        const chunks = [];
        let totalBytes = 0;
        let settled = false;

        const cleanup = () => {
            req.off('data', onData);
            req.off('end', onEnd);
            req.off('error', onError);
            req.off('aborted', onAborted);
        };

        const onData = (chunk) => {
            if (settled) return;
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buf.length;
            if (totalBytes > maxBodyBytes) {
                settled = true;
                cleanup();
                reject(new PayloadTooLargeError());
                return;
            }
            chunks.push(buf);
        };

        const onEnd = () => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(Buffer.concat(chunks).toString('utf8'));
        };

        const onError = (err) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err);
        };

        const onAborted = () => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new BadJsonError('Request aborted'));
        };

        req.on('data', onData);
        req.on('end', onEnd);
        req.on('error', onError);
        req.on('aborted', onAborted);
    });
}

async function parseOptionalJsonBody(req, maxBodyBytes) {
    const raw = await readRequestBody(req, maxBodyBytes);
    const trimmed = raw.trim();
    if (!trimmed) {
        return {};
    }
    let parsed;
    try {
        parsed = JSON.parse(trimmed);
    } catch {
        throw new BadJsonError('Malformed JSON payload');
    }
    if (!isPlainObject(parsed)) {
        throw new BadJsonError('Request body must be a JSON object');
    }
    return parsed;
}

export class AutomationServer {
    /**
     * @param {{
     *   backend: any,
     *   serverVersion?: string,
     *   logger?: { info?: (...args: any[]) => void, warn?: (...args: any[]) => void, error?: (...args: any[]) => void },
     *   maxBodyBytes?: number,
     *   getRequiredToken?: () => string | null,
     *   cdpGuardOptions?: Record<string, any>,
     *   onAuditEvent?: ((event: Record<string, any>) => void) | null,
     * }} options
     */
    constructor({
        backend,
        serverVersion = APP_VERSION,
        logger = console,
        maxBodyBytes = MAX_AUTOMATION_BODY_BYTES,
        getRequiredToken = () => null,
        cdpGuardOptions = {},
        onAuditEvent = null,
    }) {
        if (!backend || typeof backend !== 'object') {
            throw new Error('AutomationServer requires a backend instance');
        }
        this.backend = backend;
        this.logger = logger;
        this.onAuditEvent =
            typeof onAuditEvent === 'function' ? onAuditEvent : null;
        this.maxBodyBytes = maxBodyBytes;
        this.getRequiredToken =
            typeof getRequiredToken === 'function'
                ? getRequiredToken
                : () => null;
        this.server = null;
        this.sockets = new Set();
        this.boundPort = 0;
        this.enabled = false;
        this.humanizeInput =
            typeof cdpGuardOptions.humanizeInput === 'boolean'
                ? cdpGuardOptions.humanizeInput
                : true;
        this.lastError = undefined;

        const externalHumanizeGetter =
            typeof cdpGuardOptions.isHumanizeInputEnabled === 'function'
                ? cdpGuardOptions.isHumanizeInputEnabled
                : null;

        this.mcpHandler = createMcpHandler({
            backend,
            serverVersion,
            onAuditEvent: this.onAuditEvent,
        });

        this.cdpGuard = createCdpGuard({
            backend,
            getBoundPort: () => this.boundPort || DEFAULT_AUTOMATION_PORT,
            getRequiredToken: this.getRequiredToken,
            logger,
            ...cdpGuardOptions,
            onAuditEvent: cdpGuardOptions.onAuditEvent || this.onAuditEvent,
            isHumanizeInputEnabled: () =>
                externalHumanizeGetter
                    ? Boolean(externalHumanizeGetter())
                    : this.humanizeInput,
        });

        if (typeof backend.attachCdpGuard === 'function') {
            backend.attachCdpGuard(this.cdpGuard);
        }
        if (typeof backend.setBoundPortGetter === 'function') {
            backend.setBoundPortGetter(
                () => this.boundPort || DEFAULT_AUTOMATION_PORT,
            );
        }
    }

    isRunning() {
        return Boolean(this.server && this.server.listening);
    }

    getBoundPort() {
        return this.boundPort;
    }

    getLastError() {
        return this.lastError;
    }

    disconnectAllSessions() {
        this.cdpGuard.closeAll();
    }

    emitAudit(event) {
        if (!this.onAuditEvent) return;
        try {
            this.onAuditEvent(event);
        } catch {
            // never disrupt HTTP handling on audit sink error
        }
    }

    async syncConfig({
        enabled,
        localApiEnabled,
        mcpEnabled,
        humanizeInput,
        port = DEFAULT_AUTOMATION_PORT,
    } = {}) {
        if (typeof humanizeInput === 'boolean') {
            this.humanizeInput = humanizeInput;
        }
        const shouldRun =
            typeof enabled === 'boolean'
                ? enabled
                : Boolean(localApiEnabled || mcpEnabled);

        if (!shouldRun) {
            await this.stop();
            this.enabled = false;
            this.lastError = undefined;
            return { running: false, port: 0 };
        }

        const validatedPort =
            port === 0 ? 0 : validateAutomationPort(port);

        if (this.isRunning() && this.boundPort === validatedPort) {
            this.enabled = true;
            this.lastError = undefined;
            return { running: true, port: this.boundPort };
        }

        await this.stop();
        return this.start({ port: validatedPort });
    }

    async start({ port = DEFAULT_AUTOMATION_PORT } = {}) {
        const targetPort = port === 0 ? 0 : validateAutomationPort(port);
        this.enabled = true;

        const server = http.createServer((req, res) => {
            void this.handleRequest(req, res);
        });

        server.on('connection', (socket) => {
            this.sockets.add(socket);
            socket.on('close', () => {
                this.sockets.delete(socket);
            });
        });

        server.on('upgrade', (req, socket, head) => {
            if (!this.enabled) {
                this.emitAudit({
                    level: 'warn',
                    category: 'automation',
                    actor: 'cdp',
                    action: 'cdp.upgrade.rejected',
                    outcome: 'blocked',
                    message: 'CDP 连接升级被拒绝 (503): 本地自动化服务已关闭',
                    details: { statusCode: 503, errorCode: 'SERVICE_DISABLED' },
                });
                const body = JSON.stringify({
                    ok: false,
                    error: {
                        code: 'SERVICE_DISABLED',
                        message: 'Local CDP & MCP service is disabled',
                    },
                });
                try {
                    socket.write(
                        `HTTP/1.1 503 Service Unavailable\r\n` +
                            `Content-Type: application/json; charset=utf-8\r\n` +
                            `Content-Length: ${Buffer.byteLength(body)}\r\n` +
                            `Connection: close\r\n\r\n${body}`,
                    );
                } catch {
                    // ignore socket write errors
                }
                socket.destroy();
                return;
            }
            void this.cdpGuard.handleUpgrade(req, socket, head);
        });

        try {
            const actualPort = await new Promise((resolve, reject) => {
                const onListening = () => {
                    server.off('error', onError);
                    const addr = server.address();
                    const resolvedPort =
                        addr && typeof addr === 'object'
                            ? addr.port
                            : targetPort;
                    resolve(resolvedPort);
                };
                const onError = (err) => {
                    server.off('listening', onListening);
                    reject(err);
                };
                server.once('listening', onListening);
                server.once('error', onError);
                server.listen(targetPort, '127.0.0.1');
            });

            server.on('error', (err) => {
                this.lastError = sanitizeAutomationErrorMessage(err);
                this.logger?.error?.(
                    `[AutomationServer] Runtime error: ${this.lastError}`,
                );
            });

            this.server = server;
            this.boundPort = actualPort;
            this.lastError = undefined;
            this.logger?.info?.(
                `[AutomationServer] Listening on http://127.0.0.1:${actualPort} (CDP Guard + MCP)`,
            );
            return { running: true, port: actualPort };
        } catch (err) {
            const safeMsg = formatAutomationBindError(err, targetPort);
            this.lastError = safeMsg;
            try {
                server.close();
            } catch {
                // ignore
            }
            throw new Error(safeMsg);
        }
    }

    async stop() {
        this.cdpGuard.closeAll();

        const server = this.server;
        this.server = null;
        this.boundPort = 0;

        if (!server) {
            this.sockets.clear();
            return;
        }

        for (const socket of this.sockets) {
            try {
                socket.destroy();
            } catch {
                // ignore
            }
        }
        this.sockets.clear();

        await new Promise((resolve) => {
            try {
                server.close(() => resolve());
            } catch {
                resolve();
            }
        });
    }

    async handleRequest(req, res) {
        try {
            const method = (req.method || 'GET').toUpperCase();
            const securityCheck = verifyLoopbackRequestSecurity(
                req,
                this.boundPort,
            );
            if (!securityCheck.ok) {
                this.emitAudit({
                    level: 'warn',
                    category: 'automation',
                    actor: 'rest',
                    action: 'http.security.rejected',
                    outcome: 'blocked',
                    message: `本地自动化请求被安全策略拒绝 (${securityCheck.status}): ${securityCheck.message}`,
                    details: {
                        method,
                        statusCode: securityCheck.status,
                        errorCode: securityCheck.code,
                    },
                });
                sendError(
                    res,
                    securityCheck.status,
                    securityCheck.code,
                    securityCheck.message,
                );
                return;
            }

            if (!this.enabled) {
                this.emitAudit({
                    level: 'warn',
                    category: 'automation',
                    actor: 'rest',
                    action: 'http.service_disabled',
                    outcome: 'blocked',
                    message: '本地自动化服务未启用，请求已拒绝 (503)',
                    details: {
                        method,
                        statusCode: 503,
                        errorCode: 'SERVICE_DISABLED',
                    },
                });
                sendError(
                    res,
                    503,
                    'SERVICE_DISABLED',
                    'Local CDP & MCP service is disabled',
                );
                return;
            }

            const requiredToken = this.getRequiredToken();
            const authCheck = authenticateAutomationRequest(
                req,
                requiredToken,
                this.boundPort || DEFAULT_AUTOMATION_PORT,
            );
            if (!authCheck.ok) {
                this.emitAudit({
                    level: 'warn',
                    category: 'automation',
                    actor: 'rest',
                    action: 'http.auth.rejected',
                    outcome: 'blocked',
                    message: `本地自动化接口鉴权失败 (${authCheck.status}): ${authCheck.message}`,
                    details: {
                        method,
                        statusCode: authCheck.status,
                        errorCode: authCheck.code,
                    },
                });
                sendError(
                    res,
                    authCheck.status,
                    authCheck.code,
                    authCheck.message,
                    authCheck.status === 401
                        ? {
                              'WWW-Authenticate':
                                  'Bearer realm="Cabin Local Automation"',
                          }
                        : {},
                );
                return;
            }

            const urlObj = authCheck.urlObj;
            const pathname = authCheck.pathname;

            // 1. Standard Chrome DevTools Protocol discovery (/json/version, /json/list, /json, /cdp/<id>/json/...)
            if (parseCdpHttpRoute(pathname)) {
                await this.cdpGuard.handleHttpDiscovery(req, res, pathname, urlObj);
                return;
            }

            // 2. Streamable HTTP MCP (/mcp)
            if (pathname === '/mcp' || pathname === '/mcp/') {
                await this.handleMcpRequest(req, res);
                return;
            }

            // 3. Minimal local HTTP helper endpoints (/api/v1/*)
            if (pathname.startsWith('/api/v1')) {
                const restStart = Date.now();
                const pathProfileMatch = pathname.match(
                    /^\/api\/v1\/profiles\/([0-9a-f-]{36})(?:\/|$)/i,
                );
                const routeProfileId = pathProfileMatch
                    ? pathProfileMatch[1]
                    : undefined;
                try {
                    await this.handleRestRequest(req, res, urlObj);
                    if (
                        this.onAuditEvent &&
                        (method !== 'GET' || res.statusCode >= 400)
                    ) {
                        const durationMs = Math.max(0, Date.now() - restStart);
                        this.emitAudit({
                            level: res.statusCode >= 400 ? 'warn' : 'info',
                            category: 'automation',
                            actor: 'rest',
                            action: `rest.${method.toLowerCase()}`,
                            outcome: res.statusCode >= 400 ? 'error' : 'ok',
                            profileId: routeProfileId,
                            durationMs,
                            message: `本地 API ${method} ${pathname} -> HTTP ${res.statusCode}（${durationMs}ms）`,
                            details: {
                                method,
                                path: pathname,
                                statusCode: res.statusCode,
                            },
                        });
                    }
                } catch (restErr) {
                    const durationMs = Math.max(0, Date.now() - restStart);
                    const errStatus =
                        restErr &&
                        typeof restErr === 'object' &&
                        typeof restErr.statusCode === 'number'
                            ? restErr.statusCode
                            : 500;
                    const errCode =
                        restErr &&
                        typeof restErr === 'object' &&
                        typeof restErr.code === 'string'
                            ? restErr.code
                            : 'INTERNAL_ERROR';
                    const errProfileId =
                        routeProfileId ||
                        (typeof restErr?.details?.profileId === 'string'
                            ? restErr.details.profileId
                            : undefined);
                    const errProfileName =
                        typeof restErr?.details?.profileName === 'string'
                            ? restErr.details.profileName
                            : undefined;
                    this.emitAudit({
                        level: errStatus >= 500 ? 'error' : 'warn',
                        category: 'automation',
                        actor: 'rest',
                        action: `rest.${method.toLowerCase()}`,
                        outcome: 'error',
                        profileId: errProfileId,
                        profileName: errProfileName,
                        durationMs,
                        message: `本地 API ${method} ${pathname}${errProfileName ? ` [${errProfileName}]` : ''} 失败 (${errStatus} ${errCode}): ${sanitizeAutomationErrorMessage(restErr)}`,
                        details: {
                            method,
                            path: pathname,
                            statusCode: errStatus,
                            errorCode: errCode,
                        },
                    });
                    throw restErr;
                }
                return;
            }

            this.emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'rest',
                action: 'http.not_found',
                outcome: 'error',
                message: `本地自动化请求访问未知路径 (404): ${method} ${pathname}`,
                details: {
                    method,
                    path: pathname,
                    statusCode: 404,
                    errorCode: 'NOT_FOUND',
                },
            });
            sendError(res, 404, 'NOT_FOUND', `Unknown endpoint: ${pathname}`);
        } catch (err) {
            const statusCode =
                err &&
                typeof err === 'object' &&
                typeof err.statusCode === 'number'
                    ? err.statusCode
                    : 500;
            const code =
                err && typeof err === 'object' && typeof err.code === 'string'
                    ? err.code
                    : 'INTERNAL_ERROR';
            const details =
                err && typeof err === 'object' ? err.details : undefined;
            sendError(res, statusCode, code, err, {}, details);
        }
    }

    async handleMcpRequest(req, res) {
        const method = (req.method || 'GET').toUpperCase();

        if (method === 'GET') {
            this.emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'mcp',
                action: 'mcp.transport.rejected',
                outcome: 'blocked',
                message: 'MCP 接口拒绝 GET 请求 (405)：请使用 POST /mcp',
                details: {
                    method,
                    statusCode: 405,
                    errorCode: 'METHOD_NOT_ALLOWED',
                },
            });
            sendError(
                res,
                405,
                'METHOD_NOT_ALLOWED',
                'Use POST /mcp for JSON-RPC Streamable HTTP requests',
                { Allow: 'POST, DELETE' },
            );
            return;
        }

        if (method === 'DELETE') {
            res.writeHead(204, BASE_SECURITY_HEADERS);
            res.end();
            return;
        }

        if (method !== 'POST') {
            this.emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'mcp',
                action: 'mcp.transport.rejected',
                outcome: 'blocked',
                message: `MCP 接口拒绝不支持的方法 (${method}, 405)`,
                details: {
                    method,
                    statusCode: 405,
                    errorCode: 'METHOD_NOT_ALLOWED',
                },
            });
            sendError(
                res,
                405,
                'METHOD_NOT_ALLOWED',
                `Unsupported HTTP method: ${method}`,
                { Allow: 'POST, DELETE' },
            );
            return;
        }

        const rawBody = await readRequestBody(req, this.maxBodyBytes);
        if (!rawBody.trim()) {
            this.emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'mcp',
                action: 'mcp.transport.rejected',
                outcome: 'error',
                message: 'MCP 请求体为空 (400)',
                details: {
                    statusCode: 400,
                    errorCode: 'EMPTY_BODY',
                },
            });
            sendJson(res, 400, {
                jsonrpc: '2.0',
                id: null,
                error: { code: -32600, message: 'Empty JSON-RPC request body' },
            });
            return;
        }

        let parsed;
        try {
            parsed = JSON.parse(rawBody);
        } catch {
            this.emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'mcp',
                action: 'mcp.transport.rejected',
                outcome: 'error',
                message: 'MCP 请求 JSON 解析失败 (400)',
                details: {
                    statusCode: 400,
                    errorCode: 'PARSE_ERROR',
                },
            });
            sendJson(res, 400, {
                jsonrpc: '2.0',
                id: null,
                error: { code: -32700, message: 'Parse error' },
            });
            return;
        }

        const invalid = validateTransport(parsed, req.headers);
        if (invalid) {
            this.emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'mcp',
                action: 'mcp.transport.rejected',
                outcome: 'error',
                message: `MCP 传输层校验失败 (400): ${sanitizeAutomationErrorMessage(invalid?.error?.message, 'Invalid MCP transport headers')}`,
                details: {
                    statusCode: 400,
                    errorCode: 'INVALID_MCP_TRANSPORT',
                },
            });
            sendJson(res, 400, invalid);
            return;
        }
        const rpcResponse = await this.mcpHandler.handlePayload(parsed);
        if (rpcResponse === null) {
            res.writeHead(202, BASE_SECURITY_HEADERS);
            res.end();
            return;
        }

        const missingModernMethod = requestVersion(parsed) === MODERN_MCP_VERSION && rpcResponse.error?.code === -32601;
        sendJson(res, missingModernMethod ? 404 : 200, rpcResponse);
    }

    async handleRestRequest(req, res, urlObj) {
        const method = (req.method || 'GET').toUpperCase();
        const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';

        if (method === 'GET' && pathname === '/api/v1/status') {
            const data = await this.backend.getStatus();
            sendJson(res, 200, { ok: true, data });
            return;
        }

        if (method === 'GET' && pathname === '/api/v1/diagnostics') {
            const rawProfileId = urlObj.searchParams.get('profileId');
            const rawName = urlObj.searchParams.get('name');
            const rawLimit = urlObj.searchParams.get('limit');
            const limit =
                rawLimit !== null && rawLimit !== ''
                    ? Number(rawLimit)
                    : undefined;
            if (
                limit !== undefined &&
                (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
            ) {
                sendError(
                    res,
                    400,
                    'INVALID_FILTER',
                    'limit must be an integer between 1 and 100',
                    {},
                    { field: 'limit', min: 1, max: 100 },
                );
                return;
            }
            const data =
                typeof this.backend.getDiagnostics === 'function'
                    ? await this.backend.getDiagnostics({
                          profileId: rawProfileId || undefined,
                          name: rawName || undefined,
                          limit,
                      })
                    : {
                          generatedAt: new Date().toISOString(),
                          cdp: { activeSessions: [], recentClosures: [] },
                          recentIssues: [],
                      };
            sendJson(res, 200, { ok: true, data });
            return;
        }

        if (method === 'GET' && pathname === '/api/v1/profiles') {
            const filters = validateProfileListFilters({
                group: urlObj.searchParams.get('group') ?? undefined,
                tag: urlObj.searchParams.get('tag') ?? undefined,
                name: urlObj.searchParams.get('name') ?? undefined,
                status: urlObj.searchParams.get('status') ?? undefined,
                query: urlObj.searchParams.get('query') ?? undefined,
                view: urlObj.searchParams.get('view') ?? undefined,
                limit: urlObj.searchParams.has('limit') ? Number(urlObj.searchParams.get('limit')) : undefined,
                offset: urlObj.searchParams.has('offset') ? Number(urlObj.searchParams.get('offset')) : undefined,
            });
            const data = await this.backend.listProfiles(filters);
            sendJson(res, 200, { ok: true, data });
            return;
        }

        if (
            method === 'POST' &&
            (pathname === '/api/v1/profiles/start' ||
                pathname === '/api/v1/profiles/stop')
        ) {
            const body = await parseOptionalJsonBody(req, this.maxBodyBytes);
            const start = pathname.endsWith('/start');
            const selector = validateProfileAction(body, start);
            if (start) {
                const data = await this.backend.startProfile(selector);
                sendJson(res, 200, { ok: true, data });
                return;
            }
            const data = await this.backend.stopProfile(selector);
            sendJson(res, 200, { ok: true, data });
            return;
        }

        const actionMatch = pathname.match(
            /^\/api\/v1\/profiles\/([^/]+)\/(start|stop)$/,
        );
        if (actionMatch && method === 'POST') {
            const profileId = validateUuid(
                decodeURIComponent(actionMatch[1]),
                'profileId',
            );
            const action = actionMatch[2];
            if (action === 'start') {
                const body = await parseOptionalJsonBody(req, this.maxBodyBytes);
                if ('profileId' in body || 'name' in body) throw new BadJsonError('Target is already specified in path');
                const data = await this.backend.startProfile(validateProfileAction({ ...body, profileId }, true));
                sendJson(res, 200, { ok: true, data });
                return;
            }
            const body = await parseOptionalJsonBody(req, this.maxBodyBytes);
            const data = await this.backend.stopProfile(
                validateProfileAction({ ...body, profileId }, false),
            );
            sendJson(res, 200, { ok: true, data });
            return;
        }

        if (method === 'POST' && pathname === '/api/v1/profiles/manage') {
            const body = await parseOptionalJsonBody(req, this.maxBodyBytes);
            const data = await this.backend.manageProfile(
                validateManageProfileArgs(body),
            );
            sendJson(res, 200, { ok: true, data });
            return;
        }

        const directManageMap = {
            '/api/v1/profiles/create': 'create',
            '/api/v1/profiles/clone': 'clone',
            '/api/v1/profiles/rotate-ip': 'rotate_ip',
            '/api/v1/profiles/clear-cache': 'clear_cache',
            '/api/v1/profiles/export-cookies': 'export_cookies',
            '/api/v1/profiles/import-cookies': 'import_cookies',
        };
        if (method === 'POST' && directManageMap[pathname]) {
            const body = await parseOptionalJsonBody(
                req,
                Math.max(this.maxBodyBytes, 600 * 1024),
            );
            const data = await this.backend.manageProfile(
                validateManageProfileArgs({
                    ...body,
                    action: directManageMap[pathname],
                }),
            );
            sendJson(res, 200, { ok: true, data });
            return;
        }

        const scopedInfraMatch = pathname.match(
            /^\/api\/v1\/profiles\/([^/]+)\/(clone|rotate-ip|clear-cache|cookies)$/,
        );
        if (scopedInfraMatch) {
            const profileId = validateUuid(
                decodeURIComponent(scopedInfraMatch[1]),
                'profileId',
            );
            const sub = scopedInfraMatch[2];
            if (sub === 'cookies' && method === 'GET') {
                const format = urlObj.searchParams.get('format') || 'json';
                const data = await this.backend.manageProfile(
                    validateManageProfileArgs({
                        action: 'export_cookies',
                        profileId,
                        format,
                    }),
                );
                sendJson(res, 200, { ok: true, data });
                return;
            }
            if (sub === 'cookies' && method === 'POST') {
                const body = await parseOptionalJsonBody(
                    req,
                    Math.max(this.maxBodyBytes, 600 * 1024),
                );
                if ('profileId' in body || 'name' in body) {
                    throw new BadJsonError('Target is already specified in path');
                }
                const data = await this.backend.manageProfile(
                    validateManageProfileArgs({
                        ...body,
                        action: 'import_cookies',
                        profileId,
                    }),
                );
                sendJson(res, 200, { ok: true, data });
                return;
            }
            if (method === 'POST') {
                const body = await parseOptionalJsonBody(req, this.maxBodyBytes);
                if ('profileId' in body || 'name' in body) {
                    throw new BadJsonError('Target is already specified in path');
                }
                const actionByRoute = {
                    clone: 'clone',
                    'rotate-ip': 'rotate_ip',
                    'clear-cache': 'clear_cache',
                };
                const data = await this.backend.manageProfile(
                    validateManageProfileArgs({
                        ...body,
                        action: actionByRoute[sub],
                        profileId,
                    }),
                );
                sendJson(res, 200, { ok: true, data });
                return;
            }
        }

        if (method === 'POST' && pathname === '/api/v1/active-profile') {
            const body = await parseOptionalJsonBody(req, this.maxBodyBytes);
            const data = await this.backend.switchActiveProfile(validateProfileAction(body));
            sendJson(res, 200, { ok: true, data });
            return;
        }

        sendError(
            res,
            404,
            'NOT_FOUND',
            `Unknown API route: ${method} ${pathname}`,
        );
    }
}
