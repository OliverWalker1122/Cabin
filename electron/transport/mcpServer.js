import { APP_VERSION } from '../domain/appVersion.js';
import { LEGACY_MCP_VERSIONS, MCP_VERSIONS, MODERN_MCP_VERSION, requestVersion, unsupportedVersion } from '../domain/mcpProtocol.js';
import {
    createValidationError,
    sanitizeAutomationErrorDetails,
    sanitizeAutomationErrorMessage,
    validateManageProfileArgs,
    validateProfileAction,
    validateProfileListFilters,
} from '../domain/automationPolicy.js';

export const SUPPORTED_MCP_PROTOCOL_VERSIONS = LEGACY_MCP_VERSIONS;
export const DEFAULT_MCP_PROTOCOL_VERSION = '2025-06-18';
export const DEFAULT_MCP_SERVER_NAME = 'cabin-mcp';
export const DEFAULT_MCP_SERVER_VERSION = APP_VERSION;

export const MCP_RESOURCES = [
    {
        uri: 'multichrome://status',
        name: 'Cabin Status',
        description:
            'Current Cabin local CDP endpoint, active target profile, and running profile counts.',
        mimeType: 'application/json',
    },
    {
        uri: 'multichrome://profiles',
        name: 'Cabin Browser Profiles',
        description:
            'Sanitized list of Cabin browser profiles with redacted proxy state and guarded CDP endpoints.',
        mimeType: 'application/json',
    },
    {
        uri: 'multichrome://diagnostics',
        name: 'Cabin Runtime Diagnostics',
        description:
            'Live Guarded CDP sessions, in-flight or stalled commands, recent disconnect reasons, and sanitized runtime warnings and errors.',
        mimeType: 'application/json',
    },
    {
        uri: 'multichrome://playbook',
        name: 'Cabin AI Agent Playbook',
        description:
            'Token-free AI-First orchestration rules for selecting idle profiles, driving trusted CDP interactions, inspecting diagnostics, and managing bound proxies.',
        mimeType: 'text/markdown',
    },
];

const PROFILE_SELECTOR_PROPERTIES = {
    profileId: {
        type: 'string',
        format: 'uuid',
        description: 'Target profile UUID (provide either profileId or name).',
    },
    name: {
        type: 'string',
        description:
            'Exact profile name in Cabin, e.g. "Profile-1" (provide either profileId or name).',
    },
};

export const MCP_TOOLS = [
    {
        name: 'list_profiles',
        description:
            'List Cabin browser profiles, their proxy status, active target flag, and guarded CDP WebSocket endpoints.',
        annotations: {
            title: 'List Browser Profiles',
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
        },
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                view: { type: 'string', enum: ['summary', 'detail'], description: 'Use summary for discovery and detail for inspection.' },
                limit: { type: 'integer', minimum: 1, maximum: 200 },
                offset: { type: 'integer', minimum: 0 },
                group: {
                    type: 'string',
                    description: 'Optional group name filter.',
                },
                tag: {
                    type: 'string',
                    description: 'Optional tag filter.',
                },
                status: {
                    type: 'string',
                    enum: ['all', 'running', 'stopped', 'idle'],
                    description:
                        'Filter by state (`idle` returns running profiles currently available for a new AI session; defaults to all).',
                },
                name: {
                    type: 'string',
                    description:
                        'Optional exact profile name filter (case-insensitive), matching start_profile and switch_active_profile semantics.',
                },
                query: {
                    type: 'string',
                    description:
                        'Optional case-insensitive substring matching profile name, notes, or id.',
                },
            },
        },
    },
    {
        name: 'start_profile',
        description:
            'Launch a Cabin profile with its Fail-Closed proxy, timezone and language coherence, and C++ fingerprint seed, then return its guarded CDP endpoint for @playwright/mcp, chrome-devtools-mcp, or Playwright connectOverCDP. Returns 409 PROFILE_BUSY if another active AI CDP session already occupies this profile.',
        annotations: {
            title: 'Start Browser Profile',
            readOnlyHint: false,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: true,
        },
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            oneOf: [{ required: ['profileId'] }, { required: ['name'] }],
            properties: {
                ...PROFILE_SELECTOR_PROPERTIES,
                setActive: {
                    type: 'boolean',
                    description:
                        'Set this profile as the active default CDP target on http://127.0.0.1:<port> (defaults to true when the active slot is free).',
                },
                background: {
                    type: 'boolean',
                    description:
                        'Launch without stealing OS foreground focus (defaults to true for AI workflows).',
                },
            },
        },
    },
    {
        name: 'stop_profile',
        description:
            'Shut down the browser process for the selected profile, closing all open pages. Returns 409 PROFILE_BUSY if an active AI CDP session is still connected unless force: true is passed. A shared proxy may stay warm for other profiles.',
        annotations: {
            title: 'Stop Browser Profile',
            readOnlyHint: false,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
        },
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            oneOf: [{ required: ['profileId'] }, { required: ['name'] }],
            properties: {
                ...PROFILE_SELECTOR_PROPERTIES,
                clearCache: {
                    type: 'boolean',
                    description:
                        'Optionally clear HTTP, code, and GPU caches right after stopping while keeping cookies intact.',
                },
                force: {
                    type: 'boolean',
                    description:
                        'Forcefully disconnect active AI CDP sessions and stop the browser process (defaults to false).',
                },
            },
        },
    },
    {
        name: 'switch_active_profile',
        description:
            'Switch which running Cabin profile is exposed at the default CDP endpoint http://127.0.0.1:<port> (used by @playwright/mcp or chrome-devtools-mcp).',
        annotations: {
            title: 'Switch Active CDP Target Profile',
            readOnlyHint: false,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
        },
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            oneOf: [{ required: ['profileId'] }, { required: ['name'] }],
            properties: {
                ...PROFILE_SELECTOR_PROPERTIES,
            },
        },
    },
    {
        name: 'manage_profile',
        description:
            'Provision or maintain Cabin profile infrastructure: create, clone, rotate bound managed proxy IP (`rotate_ip`), clear disk cache, and import or export cookies over native CDP.',
        annotations: {
            title: 'Manage Profile Infrastructure',
            readOnlyHint: false,
            destructiveHint: false,
            idempotentHint: false,
            openWorldHint: true,
        },
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['action'],
            properties: {
                action: {
                    type: 'string',
                    enum: [
                        'create',
                        'clone',
                        'rotate_ip',
                        'clear_cache',
                        'export_cookies',
                        'import_cookies',
                    ],
                    description: 'Infrastructure operation to execute.',
                },
                ...PROFILE_SELECTOR_PROPERTIES,
                newName: {
                    type: 'string',
                    description: 'Optional name for the cloned profile (`clone`).',
                },
                groupName: {
                    type: 'string',
                    description: 'Optional group name when creating a profile (`create`).',
                },
                notes: {
                    type: 'string',
                    description: 'Optional profile notes (`create`).',
                },
                browserEngine: {
                    type: 'string',
                    enum: ['system-chrome', 'fingerprint-chromium'],
                    description: 'Browser engine when creating a profile (`create`).',
                },
                proxyId: {
                    type: 'string',
                    format: 'uuid',
                    description: 'Optional managed proxy UUID to bind (`create`).',
                },
                tags: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Optional tags when creating a profile (`create`).',
                },
                startupUrl: {
                    type: 'string',
                    description: 'Optional startup http(s) URL (`create`).',
                },
                format: {
                    type: 'string',
                    enum: ['json', 'netscape'],
                    description: 'Cookie serialization format for `export_cookies` (defaults to json).',
                },
                cookiesText: {
                    type: 'string',
                    description: 'JSON or Netscape cookie payload for `import_cookies`.',
                },
                cookies: {
                    description: 'Alias for `cookiesText`: accepts JSON or Netscape string or JSON cookie array for `import_cookies`.',
                },
            },
        },
    },
];

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function buildJsonRpcResult(id, result) {
    return { jsonrpc: '2.0', id, result };
}

function buildJsonRpcError(id, code, message) {
    return {
        jsonrpc: '2.0',
        id,
        error: {
            code,
            message: sanitizeAutomationErrorMessage(
                message,
                'MCP request failed',
            ),
        },
    };
}

function buildToolSuccess(structuredData) {
    return {
        content: [
            {
                type: 'text',
                text: JSON.stringify(structuredData, null, 2),
            },
        ],
        structuredContent: structuredData,
        isError: false,
    };
}

function buildToolError(error) {
    const safeMessage = sanitizeAutomationErrorMessage(
        error,
        'Tool execution failed',
    );
    const errorCode =
        error && typeof error === 'object' && typeof error.code === 'string'
            ? error.code
            : 'TOOL_EXECUTION_ERROR';
    const safeDetails = sanitizeAutomationErrorDetails(
        error && typeof error === 'object' ? error.details : undefined,
    );
    const payload = {
        ok: false,
        error: {
            code: errorCode,
            message: safeMessage,
            ...(safeDetails ? { details: safeDetails } : {}),
        },
    };

    return {
        content: [
            {
                type: 'text',
                text: JSON.stringify(payload, null, 2),
            },
        ],
        structuredContent: payload,
        isError: true,
    };
}

export function createMcpHandler({
    backend,
    serverName = DEFAULT_MCP_SERVER_NAME,
    serverVersion = DEFAULT_MCP_SERVER_VERSION,
    onAuditEvent = null,
}) {
    if (!backend || typeof backend !== 'object') {
        throw new Error('createMcpHandler requires a backend implementation');
    }

    function emitAudit(event) {
        if (typeof onAuditEvent !== 'function') return;
        try {
            onAuditEvent(event);
        } catch {
            // ignore audit sink errors
        }
    }

    function summarizeMcpArgs(toolName, args) {
        if (!args || typeof args !== 'object') return {};
        const summary = {};
        if (typeof args.action === 'string') summary.action = args.action;
        if (typeof args.profileId === 'string')
            summary.profileId = args.profileId;
        if (typeof args.name === 'string') summary.name = args.name;
        if (typeof args.status === 'string') summary.status = args.status;
        if (typeof args.group === 'string') summary.group = args.group;
        if (typeof args.tag === 'string') summary.tag = args.tag;
        if (typeof args.setActive === 'boolean')
            summary.setActive = args.setActive;
        if (typeof args.clearCache === 'boolean')
            summary.clearCache = args.clearCache;
        if (typeof args.force === 'boolean')
            summary.force = args.force;
        if (toolName === 'manage_profile' && args.action === 'import_cookies') {
            summary.hasCookiePayload = Boolean(
                args.cookiesText || args.cookies,
            );
        }
        return summary;
    }

    function extractProfileIdentity(args, result, error = null) {
        const errDetails =
            error && typeof error === 'object' && error.details && typeof error.details === 'object'
                ? error.details
                : null;
        const profileId =
            (typeof result?.profileId === 'string' && result.profileId) ||
            (typeof result?.activeProfileId === 'string' &&
                result.activeProfileId) ||
            (typeof result?.profile?.id === 'string' && result.profile.id) ||
            (typeof errDetails?.profileId === 'string' && errDetails.profileId) ||
            (typeof args?.profileId === 'string' && args.profileId) ||
            undefined;
        const profileName =
            (typeof result?.name === 'string' && result.name) ||
            (typeof result?.profile?.name === 'string' &&
                result.profile.name) ||
            (typeof errDetails?.profileName === 'string' &&
                errDetails.profileName) ||
            (typeof args?.name === 'string' && args.name) ||
            undefined;
        return { profileId, profileName };
    }

    async function executeTool(name, rawArgs) {
        if (rawArgs !== undefined && !isPlainObject(rawArgs)) {
            throw createValidationError(
                'Tool arguments must be a JSON object',
                'INVALID_ARGUMENTS',
                400,
            );
        }
        const args = rawArgs || {};

        switch (name) {
            case 'list_profiles': {
                const filters = validateProfileListFilters(args);
                return backend.listProfiles(filters);
            }
            case 'start_profile': {
                return backend.startProfile(validateProfileAction(args, true));
            }
            case 'stop_profile': {
                const selector = validateProfileAction(args);
                return backend.stopProfile(selector);
            }
            case 'switch_active_profile': {
                const selector = validateProfileAction(args);
                return backend.switchActiveProfile(selector);
            }
            case 'manage_profile': {
                const validated = validateManageProfileArgs(args);
                return backend.manageProfile(validated);
            }
            default: {
                const availableTools = MCP_TOOLS.map((tool) => tool.name).join(', ');
                const unknownErr = new Error(
                    `Unknown MCP tool: ${String(name)}. Available tools: ${availableTools}`,
                );
                unknownErr.isUnknownTool = true;
                throw unknownErr;
            }
        }
    }

    async function handleSingleMessage(msg) {
        const version = requestVersion(msg);
        if (version && !MCP_VERSIONS.includes(version)) {
            emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'mcp',
                action: 'mcp.protocol.rejected',
                outcome: 'blocked',
                message: `MCP 请求使用了不支持的协议版本: ${version}`,
                details: { version, errorCode: 'UNSUPPORTED_PROTOCOL_VERSION' },
            });
            return unsupportedVersion(msg?.id, version);
        }
        const response = await dispatch(msg);
        if (version === MODERN_MCP_VERSION && response?.result) response.result.resultType = 'complete';
        return response;
    }

    async function dispatch(msg) {
        if (!isPlainObject(msg) || msg.jsonrpc !== '2.0') {
            emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'mcp',
                action: 'mcp.request.invalid',
                outcome: 'error',
                message: 'MCP 请求格式无效：不是合法的 JSON-RPC 2.0 对象',
                details: { errorCode: 'INVALID_REQUEST' },
            });
            return buildJsonRpcError(
                isPlainObject(msg) && 'id' in msg ? msg.id : null,
                -32600,
                'Invalid JSON-RPC 2.0 request',
            );
        }

        const hasId = Object.prototype.hasOwnProperty.call(msg, 'id');
        if (!hasId) {
            return null;
        }
        const id = msg.id;

        if (typeof msg.method !== 'string' || !msg.method.trim()) {
            emitAudit({
                level: 'warn',
                category: 'automation',
                actor: 'mcp',
                action: 'mcp.request.invalid',
                outcome: 'error',
                message: 'MCP 请求缺少 method 字段',
                details: { errorCode: 'INVALID_REQUEST' },
            });
            return buildJsonRpcError(id, -32600, 'Missing JSON-RPC method');
        }

        const method = msg.method;
        const params = isPlainObject(msg.params) ? msg.params : {};

        try {
            switch (method) {
                case 'server/discover':
                    return buildJsonRpcResult(id, {
                        resultType: 'complete', supportedVersions: MCP_VERSIONS, capabilities: { tools: {}, resources: {} },
                        _meta: { 'io.modelcontextprotocol/serverInfo': { name: serverName, version: serverVersion } },
                    });
                case 'initialize': {
                    const requestedVersion =
                        typeof params.protocolVersion === 'string'
                            ? params.protocolVersion
                            : '';
                    const negotiatedVersion =
                        SUPPORTED_MCP_PROTOCOL_VERSIONS.includes(requestedVersion)
                            ? requestedVersion
                            : DEFAULT_MCP_PROTOCOL_VERSION;

                    return buildJsonRpcResult(id, {
                        protocolVersion: negotiatedVersion,
                        capabilities: {
                            tools: { listChanged: false },
                            resources: { subscribe: false, listChanged: false },
                        },
                        serverInfo: { name: serverName, version: serverVersion },
                        instructions:
                            'Cabin manages persistent browser profiles and fail-closed proxy routing. Use list_profiles, start_profile, or switch_active_profile to select a profile, then use standard @playwright/mcp, chrome-devtools-mcp, or Playwright connectOverCDP against the profile-specific profileCdpEndpoint or wsEndpoint for page automation. Keep page interactions trusted: always use native click, fill, fill_form, type_text, and press_key tools so Guarded CDP shapes realistic pointer curves and keystroke rhythms; never mutate inputs (.value =) or trigger el.click() or dispatchEvent via evaluate_script (reserve evaluate_script for read-only inspection), and prefer type_text or chunked input for >= 100-char fields. Whenever any tool or CDP session errors, disconnects, or stops responding, inspect the returned error.details, list_profiles(name=..., view="detail") diagnostics, or multichrome://diagnostics to see stalled commands and runtime errors before choosing the next action.',
                    });
                }

                case 'ping':
                    return buildJsonRpcResult(id, {});

                case 'tools/list':
                    return buildJsonRpcResult(id, { tools: MCP_TOOLS });

                case 'tools/call': {
                    const toolName =
                        typeof params.name === 'string' ? params.name.trim() : '';
                    if (!toolName) {
                        emitAudit({
                            level: 'warn',
                            category: 'automation',
                            actor: 'mcp',
                            action: 'mcp.tools.call',
                            outcome: 'error',
                            message: 'MCP tools/call 缺少必需参数 name',
                            details: { errorCode: 'INVALID_PARAMS' },
                        });
                        return buildJsonRpcError(
                            id,
                            -32602,
                            'Missing required parameter: name',
                        );
                    }
                    const startedAt = Date.now();
                    const safeArgs = isPlainObject(params.arguments)
                        ? params.arguments
                        : {};
                    const actionLabel =
                        toolName === 'manage_profile' &&
                        typeof safeArgs.action === 'string'
                            ? `${toolName}:${safeArgs.action}`
                            : toolName;
                    try {
                        const data = await executeTool(toolName, params.arguments);
                        const durationMs = Math.max(0, Date.now() - startedAt);
                        const { profileId, profileName } =
                            extractProfileIdentity(safeArgs, data);
                        const targetLabel = profileName
                            ? ` [${profileName}]`
                            : '';
                        emitAudit({
                            level: 'info',
                            category: 'automation',
                            actor: 'mcp',
                            action: `mcp.${actionLabel}`,
                            outcome: 'ok',
                            profileId,
                            profileName,
                            durationMs,
                            message: `MCP 调用 ${actionLabel}${targetLabel} 成功（${durationMs}ms）`,
                            details: summarizeMcpArgs(toolName, safeArgs),
                        });
                        return buildJsonRpcResult(id, buildToolSuccess(data));
                    } catch (toolErr) {
                        const durationMs = Math.max(0, Date.now() - startedAt);
                        const { profileId, profileName } =
                            extractProfileIdentity(safeArgs, null, toolErr);
                        const errMessage = sanitizeAutomationErrorMessage(
                            toolErr,
                            'Tool execution failed',
                        );
                        const errCode =
                            toolErr &&
                            typeof toolErr === 'object' &&
                            typeof toolErr.code === 'string'
                                ? toolErr.code
                                : 'TOOL_EXECUTION_ERROR';
                        emitAudit({
                            level: 'warn',
                            category: 'automation',
                            actor: 'mcp',
                            action: `mcp.${actionLabel}`,
                            outcome: 'error',
                            profileId,
                            profileName,
                            durationMs,
                            message: `MCP 调用 ${actionLabel}${profileName ? ` [${profileName}]` : ''} 失败 (${errCode}): ${errMessage}`,
                            details: {
                                ...summarizeMcpArgs(toolName, safeArgs),
                                errorCode: errCode,
                            },
                        });
                        if (toolErr && toolErr.isUnknownTool) {
                            return buildJsonRpcError(id, -32602, toolErr.message);
                        }
                        return buildJsonRpcResult(id, buildToolError(toolErr));
                    }
                }

                case 'resources/list':
                    return buildJsonRpcResult(id, { resources: MCP_RESOURCES });

                case 'resources/templates/list':
                    return buildJsonRpcResult(id, { resourceTemplates: [] });

                case 'resources/read': {
                    const uri =
                        typeof params.uri === 'string' ? params.uri.trim() : '';
                    if (uri === 'multichrome://status') {
                        const statusData = await backend.getStatus();
                        return buildJsonRpcResult(id, {
                            contents: [
                                {
                                    uri,
                                    mimeType: 'application/json',
                                    text: JSON.stringify(statusData, null, 2),
                                },
                            ],
                        });
                    }
                    if (uri === 'multichrome://profiles') {
                        const profilesData = await backend.listProfiles({});
                        return buildJsonRpcResult(id, {
                            contents: [
                                {
                                    uri,
                                    mimeType: 'application/json',
                                    text: JSON.stringify(profilesData, null, 2),
                                },
                            ],
                        });
                    }
                    if (uri === 'multichrome://diagnostics') {
                        const diagnosticsData =
                            typeof backend.getDiagnostics === 'function'
                                ? await backend.getDiagnostics({})
                                : {
                                      generatedAt: new Date().toISOString(),
                                      cdp: { activeSessions: [], recentClosures: [] },
                                      recentIssues: [],
                                  };
                        return buildJsonRpcResult(id, {
                            contents: [
                                {
                                    uri,
                                    mimeType: 'application/json',
                                    text: JSON.stringify(diagnosticsData, null, 2),
                                },
                            ],
                        });
                    }
                    if (uri === 'multichrome://playbook') {
                        const playbookLines = [
                            '# Cabin AI-First Agent Playbook',
                            '',
                            '1. Discover ready profiles: call `list_profiles` with `status: "idle"` (automatically excludes busy profiles, profiles mid-launch/close, and profiles with unhealthy bound proxies) or filter directly by `name` or `query`. If `start_profile` or CDP connection returns `409 PROFILE_BUSY`, another agent already occupies that profile—re-query `status: "idle"` and pick another profile.',
                            '2. Start safely without stealing focus: call `start_profile` (`background: true` is automatic). For parallel sessions, always connect to each profile\'s returned profile-scoped `wsEndpoint` (`browser.contexts()[0]`) rather than the shared default CDP slot.',
                            '3. Keep page interactions trusted: always use native CDP click, scroll, and typing tools so Guarded CDP shapes realistic pointer curves and keystroke rhythms. Avoid `evaluate_script` DOM `el.click()` or synthetic `dispatchEvent(new MouseEvent or KeyboardEvent)` (`isTrusted: false`). For inputs >= 100 chars on Puppeteer or `chrome-devtools-mcp`, prefer `type_text` (or chunked input) because Puppeteer `fill()` falls back to direct `el.value` assignment at 100+ chars.',
                            '4. Inspect errors and recover autonomously: when any tool call fails or a CDP session stalls or disconnects, inspect the structured `error.details`, call `list_profiles(name="<ProfileName>", view="detail")`, or read `multichrome://diagnostics` to see stalled CDP methods, disconnect reasons, and recent runtime warnings or errors, then decide whether to `rotate_ip`, `import_cookies`, reconnect, or restart the profile.',
                            '5. Clean up: disconnect your CDP client when your task finishes so the profile immediately returns to `idle`. Call `stop_profile` only when you want to shut down the browser process (pass `force: true` only to terminate an active CDP session).',
                        ];
                        return buildJsonRpcResult(id, {
                            contents: [
                                {
                                    uri,
                                    mimeType: 'text/markdown',
                                    text: playbookLines.join('\n'),
                                },
                            ],
                        });
                    }
                    emitAudit({
                        level: 'warn',
                        category: 'automation',
                        actor: 'mcp',
                        action: 'mcp.resources.read',
                        outcome: 'error',
                        message: `MCP 请求读取未知资源 URI: ${uri || '(empty)'}`,
                        details: { uri: uri || '(empty)', errorCode: 'UNKNOWN_RESOURCE' },
                    });
                    return buildJsonRpcError(
                        id,
                        -32602,
                        `Unknown resource URI: ${uri || '(empty)'}`,
                    );
                }

                case 'prompts/list':
                    return buildJsonRpcResult(id, { prompts: [] });

                default:
                    emitAudit({
                        level: 'warn',
                        category: 'automation',
                        actor: 'mcp',
                        action: 'mcp.method_not_found',
                        outcome: 'error',
                        message: `MCP 请求调用未知方法: ${method}`,
                        details: { method, errorCode: 'METHOD_NOT_FOUND' },
                    });
                    return buildJsonRpcError(
                        id,
                        -32601,
                        `Method not found: ${method}`,
                    );
            }
        } catch (err) {
            emitAudit({
                level: 'error',
                category: 'automation',
                actor: 'mcp',
                action: `mcp.${method}`,
                outcome: 'error',
                message: `MCP 请求 ${method} 发生内部错误: ${sanitizeAutomationErrorMessage(err)}`,
                details: { method, errorCode: 'INTERNAL_ERROR' },
            });
            return buildJsonRpcError(id, -32603, err);
        }
    }

    async function handlePayload(payload) {
        if (Array.isArray(payload)) {
            if (payload.length === 0) {
                return buildJsonRpcError(
                    null,
                    -32600,
                    'Empty JSON-RPC batch is invalid',
                );
            }
            const responses = [];
            for (const item of payload) {
                const res = await handleSingleMessage(item);
                if (res !== null) {
                    responses.push(res);
                }
            }
            return responses.length > 0 ? responses : null;
        }
        return handleSingleMessage(payload);
    }

    return { handlePayload };
}
