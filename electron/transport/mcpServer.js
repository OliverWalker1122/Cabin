import { APP_VERSION } from '../domain/appVersion.js';
import { CARD_ROLES } from '../domain/cardHints.js';
import { CARD_PLACEHOLDERS } from '../domain/cardPlaceholders.js';
import { LEGACY_MCP_VERSIONS, MCP_VERSIONS, MODERN_MCP_VERSION, requestVersion, unsupportedVersion } from '../domain/mcpProtocol.js';
import {
    ASSISTANCE_REASONS,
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

const FILL_GUIDANCE =
    'Use the task context and authorized tools first, including any configured verification flow. ' +
    'Cabin fills are optional when contact or card details have no known source or the user specifically requests a Vault fill. ' +
    'Ask for help only if blocked or personal action is required.';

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
            'Manage profiles, cookies and desktop assistance. ' +
            FILL_GUIDANCE +
            ' For a Cabin card fill, call card_mode with only profileId before locating fields. Use the returned fillMode. For desktop review, call request_fill once with reason card or identity (contacts), original profileId and the top-level site origin, even inside payment frames. Optional clientId pi, codex, claude or other. This includes a structural check. Optional fill_check alone never opens the vault or prompts. Never send secrets, selectors or page content. Never fall back to identity for cards. The user approves locally. Guarded CDP pauses for card review. While pending keep this turn active and poll only assistance_status on the original profileId and requestId every 15s, even after filled. On user_done with resumedAfterFill=true reconnect immediately to the original profile without reading card fields. Never retry. Submission needs separate user authorization. For explicitly granted identity forms use identity_catalog and use_identity with profileId, origin, clientId, grantId and fields as appropriate. For manual assistance use request_assistance.',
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
                        'request_assistance',
                        'card_mode',
                        'request_fill',
                        'fill_field',
                        'cancel_fill',
                        'fill_check',
                        'assistance_status',
                        'identity_catalog',
                        'use_identity',
                    ],
                    description: 'Infrastructure operation to execute.',
                },
                ...PROFILE_SELECTOR_PROPERTIES,
                origin: { type: 'string', description: 'Top-level site origin (scheme, host and optional port). Never a frame URL, path or query.' },
                clientId: { type: 'string', description: 'Identity grant label. For request_fill an optional display label only: pi, codex, claude or other.' },
                grantId: { type: 'string', format: 'uuid', description: 'Grant from identity_catalog for a participating site.' },
                fields: { type: 'array', items: { type: 'string' }, description: 'Authorized ordinary field names only. Never send values.' },
                fillMode: {
                    type: 'string',
                    enum: ['form', 'focused'],
                    description: 'For card request_fill or fill_check. Read card_mode first. Mode form fills reviewed fields together, optionally using cardHints. For focused, first focus the empty card number using CDP, then send placeholder {{CABIN:CARD_NUM}}. Never type a placeholder into a website.',
                },
                placeholder: {
                    type: 'string',
                    enum: Object.keys(CARD_PLACEHOLDERS),
                    description: 'Focused mode only. After desktop approval and user_done, focus one remaining field and call fill_field with original profileId, requestId and one remaining placeholder. CARD_EXP combines month and year. CARD_EXP_M and CARD_EXP_Y are separate. Never send values. Use cancel_fill with both IDs to revoke unused fields.',
                },
                cardHints: {
                    type: 'object',
                    description: 'Optional for card fill_check/request_fill on nonstandard or split fields. Before any sensitive entry, use only structural positions. Each path is zero-based iframe indices from the merchant followed by the index among all input,select,textarea in that document (include hidden controls). Example: {"cardNumber":[0,0],"expiry":[1,0],"cvc":[2,0]}. Use expiry OR month+year. Never send values, selectors or frame IDs. Only locally verified positions can be approved.',
                    additionalProperties: false,
                    required: ['cardNumber'],
                    properties: Object.fromEntries(CARD_ROLES.map(role => [role, {
                        type: 'array', minItems: 1, maxItems: 8,
                        items: { type: 'integer', minimum: 0, maximum: 999 },
                    }])),
                },
                reason: {
                    type: 'string',
                    enum: ASSISTANCE_REASONS,
                    description: 'For request_fill and fill_check use card or identity. Check error.details.issue on refusal. Manual request_assistance takes only action, profileId and reason (blocked, identity, login or card). Omit origin and clientId. No page content or secrets.',
                },
                requestId: {
                    type: 'string',
                    format: 'uuid',
                    description: 'Original requestId for assistance_status, fill_field or cancel_fill. Pending holds page access. writing=true means in progress. uncertain=true means the user approved but filling was not confirmed. Report the safe issue and wait for manual review, never retry or request another card.',
                },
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
                const result = await backend.manageProfile(validated);
                // Keep these directions in the MCP reply so clients that did
                // not load the playbook can distinguish fill from handback.
                if (result.fillMode === 'focused' && result.status === 'user_done' && result.remaining?.length) {
                    return {
                        ...result,
                        nextStep: 'Focused mode. Reconnect to the same profile if needed. Focus one empty approved field via CDP. Call fill_field with only the same profileId, requestId and its placeholder from remaining. Use combined expiry OR separate month and year. Never type labels into the page, read back, capture, submit or retry. If unable to continue, cancel_fill using both IDs.',
                    };
                }
                if (validated.action === 'assistance_status' && result.status === 'user_done' && result.resumedAfterFill) {
                    return {
                        ...result,
                        nextStep: 'The owner allowed browser access to resume after verified filling. Reconnect to the original profile now. Continue only independently authorized actions. Never read, record or capture card fields. No retry. This receipt does not authorize submission or payment.',
                    };
                }
                if (validated.action === 'assistance_status' && result.filled && !result.uncertain && result.status === 'pending') {
                    return {
                        ...result,
                        nextStep: 'Filled. Tell the owner once to review the site, leave the sensitive page and click Cabin “已处理，继续” (Done, resume). Keep this turn active. Poll only assistance_status on the same request every 15s. No page access or retry. Resume only on user_done. Stop on declined or expired.',
                    };
                }
                return result;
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
                            'Cabin manages persistent browser profiles and fail-closed proxy routing. Use list_profiles, start_profile, or switch_active_profile to select a profile, then use standard @playwright/mcp, chrome-devtools-mcp, or Playwright connectOverCDP against the profile-specific profileCdpEndpoint or wsEndpoint for page automation. Keep page interactions trusted: always use native click, fill, fill_form, type_text, and press_key tools so Guarded CDP shapes realistic pointer curves and keystroke rhythms; never mutate inputs (.value =) or trigger el.click() or dispatchEvent via evaluate_script (reserve evaluate_script for read-only inspection), and prefer type_text or chunked input for >= 100-char fields. ' +
                            FILL_GUIDANCE +
                            ' For a Cabin card fill, read card_mode with profileId before locating fields. Use only the returned mode for request_fill with reason card and the top-level merchant origin. CDP pauses during card review. While pending, including after filled, poll assistance_status only and wait for user_done to reconnect. For other tool or CDP errors, inspect the returned error.details, list_profiles(name=..., view="detail") diagnostics, or multichrome://diagnostics to see stalled commands and runtime errors before choosing the next action. Observe verification progress first. For authorized identity_catalog and use_identity or local user assistance see multichrome://playbook. Never read back filled fields or collect secrets.',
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
                    const rawArgs = isPlainObject(params.arguments) ? params.arguments : {};
                    // Malformed handoff inputs can contain personal information
                    // in unrelated keys. Only audit the action and resolved ID.
                    const safeArgs =
                        toolName === 'manage_profile' &&
                        typeof rawArgs.action === 'string' &&
                        [
                            'request_assistance',
                            'card_mode',
                            'request_fill',
                            'fill_field',
                            'cancel_fill',
                            'fill_check',
                            'assistance_status',
                            'identity_catalog',
                            'use_identity',
                        ].includes(rawArgs.action.trim())
                            ? { action: rawArgs.action.trim() }
                            : rawArgs;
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
                            '1. Discover ready profiles with `list_profiles` using `status: "idle"` or use the specified `name`. On `409 PROFILE_BUSY`, wait for a specified profile to become idle.',
                            "2. Start safely without stealing focus: call `start_profile` (`background: true` is automatic). For parallel sessions, always connect to each profile's returned profile-scoped `wsEndpoint` (`browser.contexts()[0]`) rather than the shared default CDP slot.",
                            '3. Keep page interactions trusted: always use native CDP click, scroll, and typing tools so Guarded CDP shapes realistic pointer curves and keystroke rhythms. Avoid `evaluate_script` DOM `el.click()` or synthetic `dispatchEvent(new MouseEvent or KeyboardEvent)` (`isTrusted: false`). For inputs >= 100 chars on Puppeteer or `chrome-devtools-mcp`, prefer `type_text` (or chunked input) because Puppeteer `fill()` falls back to direct `el.value` assignment at 100+ chars.',
                            '4. Inspect `error.details` and `multichrome://diagnostics` on tool failures. Keep the original profile and page. Never switch profiles, rotate IPs, import cookies, restart or resubmit because of verification, rejection or an unknown submission result.',
                            '5. Clean up: disconnect your CDP client when your task finishes so the profile immediately returns to `idle`. Call `stop_profile` only when you want to shut down the browser process (pass `force: true` only to terminate an active CDP session).',
                            '6. ' + FILL_GUIDANCE,
                            'For preauthorized contacts on participating sites, use `manage_profile` with `action: "identity_catalog"`, original `profileId`, exact `origin` and agreed `clientId`. Match the expected alias. Send `action: "use_identity"` with the same scope, `grantId` and minimal `fields`. Verify only the count. Never read back, capture, submit or retry the fill.',
                            '7. For optional Cabin desktop review, use `manage_profile` with `action: "request_fill"` once, original `profileId`, top-level address bar `origin` and `reason: "card"` for cards or `reason: "identity"` for contacts. Keep the merchant origin even for embedded payment frames. An optional `clientId` can label Pi, Codex or Claude in lowercase. Never switch to identity or identity_catalog for a card. Never extract private files or send secrets, selectors or page content. The request includes preflight. To diagnose only, use `fill_check` without clientId. On busy or ASSISTANCE_PENDING wait for the owner to resolve the previous request.',
                            'For a Cabin card fill, first call card_mode with only profileId, before locating controls. Respect the returned fillMode. On mismatch stop without retrying. Mode form uses the entire form. For empty split or nonstandard card fields, suggest optional cardHints before handoff. Use the same zero-based iframe and control positions for fill_check and request_fill. Use only structure, never read values or take screenshots. Do not guess or override a refusal.',
                            'For fillMode=focused first focus the empty card number via CDP, then request with placeholder={{CABIN:CARD_NUM}} and no cardHints. After approval on user_done, reconnect and focus one empty field per fill_field call within two minutes. Use original profileId, requestId and one exact placeholder from remaining. Never type placeholders into a site. Stop when remaining is empty or cancel_fill with both IDs. No retry or mode switching.',
                            '8. Check error.details.issue on a fill refusal. Keep the page open. For manual help only, use `manage_profile` with just `action: "request_assistance"`, original `profileId` and `reason: "blocked"` or the same category (`identity`, `login` or `card`). Omit origin and clientId. Do not send progress reports, page data or secrets.',
                            '9. Losing the CDP connection during card review is expected. A filled count still means wait while pending. writing=true means filling is in progress. uncertain=true means approval was received but the fill was not confirmed. Tell the owner to check the original page, report only the fixed issue code and do not retry. While pending keep the browser and page open, pause page actions, snapshots and reads. Poll only `action: "assistance_status"` with `profileId` and `requestId`. Keep polling every 15s while pending. Only on `user_done` reconnect to the same profile. With `resumedAfterFill=true` the owner opted in to immediate handback. Continue separately authorized actions without reading or capturing any card fields. Stop on declined or expired. Never read secrets from the vault, clipboard or page, or request card numbers, passwords or codes.',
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
