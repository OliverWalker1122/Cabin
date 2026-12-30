#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { normalizeOrigin } from '../electron/domain/identityGrants.js';
import { sanitizeFormIssue, sanitizeWriteIssue } from '../electron/domain/formIssues.js';
import { normalizeCardHints } from '../electron/domain/cardHints.js';
import { placeholderRole } from '../electron/domain/cardPlaceholders.js';
import { desktopCommand } from '../skills/cabin/scripts/cabin.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import {
    findProjectBinding,
    bindProject,
    unbindProject,
    resolveSelection,
    isProfileId,
} from '../electron/drivers/projectBinding.js';
import { installProjectSkill } from '../electron/drivers/installSkill.js';

const help = [
    'Cabin · local browser control',
    '  cabin doctor | status | list | kernels | sessions [--json]',
    '  cabin create --name NAME [--group GROUP] [--kernel ID] [--json]',
    '  cabin start [NAME | --id UUID | --pool GROUP] [--json]',
    '  Desktop: cabin tabs | tab t1 | goto URL | snapshot | click e1 | focus e1',
    '  Desktop: cabin fill e1 TEXT | select e1 OPTION | press Enter | scroll down | disconnect',
    '  Desktop: cabin card-mode [--id UUID] (read before locating card fields)',
    '  Desktop: cabin card --mode form|focused --origin https://example.org',
    '  cabin fill-field --request UUID --placeholder LABEL | cancel-fill --request UUID',
    '  Use --client pi|codex|claude|other consistently with the paired desktop.',
    '  cabin stop [--id UUID] [--json]',
    '  cabin bind --id UUID [--project DIR]',
    '  cabin unbind --id UUID [--project DIR]',
    '  cabin identities --origin https://example.org --client codex [--id UUID]',
    '  cabin fill-check --kind card|identity --origin https://example.org [--id UUID]',
    '  cabin fill --kind card|identity --origin https://example.org [--client pi|codex|claude|other] [--id UUID]',
    '  cabin fill-status --request UUID [--id UUID]',
    '  For card fill-check and fill only: --card-hints JSON (zero-based iframe and control positions, never values)',
    '  cabin install-skill --client codex|claude|other [--project DIR]',
    '  cabin service --directory DIR --browser PATH [--port PORT] [--max-running COUNT]',
    '  cabin mcp',
    'Approve access in Cabin. Explicit MULTICHROME_API_TOKEN and MULTICHROME_API_URL retain legacy API access.',
].join('\n');

const hints = {
    LINUX_USER: 'Run the standalone service as an unprivileged Linux user.',
    BROWSER_MISSING: 'Specify an executable Linux Chrome or Chromium binary with --browser.',
    LAUNCH_FAILED: 'Check the Chrome binary, native sandbox and profile directory permissions.',
    UNSUPPORTED_OPERATION: 'This operation is not available in this service mode.',
    CAPACITY: 'The configured browser limit was reached.',
    NO_TOKEN: 'Enable AI access in Cabin and configure MULTICHROME_API_TOKEN locally.',
    INVALID_URL: 'Use a loopback MULTICHROME_API_URL with no credentials or path.',
    OFFLINE:
        'Check that Cabin is running, the local API is enabled and the port matches. In WSL check localhost forwarding.',
    AUTH: 'Refresh the local access key in AI access. Never paste it in an issue.',
    PROFILE_MISMATCH:
        'This project is pinned. Use its original profile and never substitute a pool.',
    PROFILE_REQUIRED: 'Select a profile with --id UUID or bind the current project.',
    POOL_INVALID: 'Use --pool with one group for interchangeable tasks only.',
    POOL_EMPTY: 'No eligible idle profile in this group. Keep the current task pending.',
    INVALID_BINDING: 'Inspect .cabin-profile.json locally. Its format or file type is unsafe.',
    BIND_FAILED:
        'Could not change the local .cabin-profile.json safely. Check the project root and write access.',
    INVALID_CLIENT: 'Choose codex, claude or other.',
    SKILL_EXISTS: 'A project skill already exists. Local changes have been preserved.',
    PROFILE_BUSY: 'Wait for the requested profile or disconnect the existing client in Cabin.',
    PROFILE_NOT_FOUND: 'Select an existing profile in Cabin.',
    VAULT_LOCKED: 'Unlock your vault in the desktop app.',
    ASSISTANCE_PENDING:
        'Ask the user to resolve the existing request in Cabin. Keep the original profile and fill category.',
    CARD_MODE_FORM_REQUIRED:
        'Cabin requires whole-form filling. Stop and consult the owner. Do not retry.',
    CARD_MODE_FOCUSED_REQUIRED:
        'Cabin requires focused filling. Stop and consult the owner. Do not retry.',
    CARD_REVIEW_ACTIVE: 'Wait for user_done. Only poll fill-status on the original request.',
    FOCUSED_FIELD_UNAVAILABLE: 'Stop. Check the approved remaining fields in Cabin.',
    FOCUSED_FILL_STOPPED: 'Review the original page in person. Never retry.',
    FOCUSED_FILL_INACTIVE: 'No active approval. Do not retry.',
    PROFILE_AMBIGUOUS: 'Use the exact profile ID. Do not substitute another profile.',
    FILL_SITE_NOT_FOUND:
        'Use the exact top-level site origin from the address bar, never a frame origin.',
    FILL_AMBIGUOUS: 'Keep only one matching tab and form. Never guess or change fill category.',
    FILL_NO_FORM: 'No matching form. Keep this page and ask for manual assistance.',
    FILL_UNSUPPORTED: 'This form needs manual assistance for the same category.',
    FILL_UNAVAILABLE: 'Keep the original page visible and check form availability.',
    PROFILE_NOT_RUNNING: 'Start the original profile before requesting a fill.',
    IDENTITY_UNAVAILABLE: 'Check the grant, origin and client in the desktop app.',
    INVALID_INPUT: 'Check the command and arguments with cabin --help.',
    INVALID_RESPONSE: 'Unexpected response. Verify the local port belongs to Cabin.',
    UNAVAILABLE: 'The operation is unavailable. Check the local service and permissions.',
};
function fail(code, issue) {
    throw Object.assign(new Error(code), { code, ...(issue ? { details: { issue } } : {}) });
}

export function loopbackOrigin(raw) {
    let url;
    try {
        url = new URL(raw || 'http://127.0.0.1:18922');
    } catch {
        fail('INVALID_URL');
    }
    if (
        !['http:', 'https:'].includes(url.protocol) ||
        !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ||
        url.username ||
        url.password ||
        url.hash ||
        url.search ||
        url.pathname !== '/'
    )
        fail('INVALID_URL');
    return url.origin;
}

export function createClient({ base, token, fetchImpl = fetch }) {
    const origin = loopbackOrigin(base);
    if (!token) fail('NO_TOKEN');
    return async (endpoint, body) => {
        let res;
        try {
            res = await fetchImpl(origin + '/api/v1/' + endpoint, {
                method: body ? 'POST' : 'GET',
                redirect: 'error',
                signal: AbortSignal.timeout(body ? 90000 : 7000),
                headers: {
                    Authorization: 'Bearer ' + token,
                    ...(body ? { 'Content-Type': 'application/json' } : {}),
                },
                body: body ? JSON.stringify(body) : undefined,
            });
        } catch {
            fail('OFFLINE');
        }
        if ([401, 403].includes(res.status)) fail('AUTH');
        const reply = await res.json().catch(() => null);
        if (!reply) fail('INVALID_RESPONSE');
        if (!reply.ok || !res.ok) {
            const code = reply.error?.code;
            if (typeof code !== 'string' || !Object.hasOwn(hints, code)) fail('UNAVAILABLE');
            const issue =
                body?.action === 'request_fill' && code.startsWith('FILL_')
                    ? sanitizeFormIssue(reply.error?.details?.issue)
                    : undefined;
            fail(code, issue);
        }
        return reply.data;
    };
}

const clientCommands = {
    doctor: [],
    status: [],
    kernels: [],
    list: [],
    sessions: [],
    bind: ['id'],
    unbind: ['id'],
    start: ['id', 'pool'],
    stop: ['id'],
    create: ['name', 'group', 'kernel'],
    'install-skill': ['client'],
    identities: ['id', 'origin', 'client'],
    fill: ['id', 'kind', 'origin', 'client', 'card-hints', 'mode'],
    'card-mode': ['id'],
    'fill-check': ['id', 'kind', 'origin', 'card-hints', 'mode'],
    'fill-status': ['id', 'request'],
    'fill-field': ['id', 'request', 'placeholder'],
    'cancel-fill': ['id', 'request'],
};
function parse(argv) {
    try {
        const { values, positionals } = parseArgs({
            args: argv,
            allowPositionals: true,
            strict: true,
            options: {
                json: { type: 'boolean' },
                help: { type: 'boolean', short: 'h' },
                id: { type: 'string' },
                pool: { type: 'string' },
                project: { type: 'string' },
                origin: { type: 'string' },
                kind: { type: 'string' },
                mode: { type: 'string' },
                placeholder: { type: 'string' },
                request: { type: 'string' },
                client: { type: 'string' },
                'card-hints': { type: 'string' },
                name: { type: 'string' },
                group: { type: 'string' },
                kernel: { type: 'string' },
            },
        });
        let command = positionals[0] || 'help';
        if (command === 'card') {
            if (values.kind !== undefined) fail('INVALID_INPUT');
            command = 'fill';
            values.kind = 'card';
        }
        if (command === 'start' && positionals.length === 2 && !values.pool && !values.id) {
            values.profileName = positionals.pop();
        }
        if (command === 'help' || values.help) return { command: 'help' };
        if (
            !Object.hasOwn(clientCommands, command) ||
            positionals.length !== 1 ||
            Object.keys(values).some(
                (k) => !['project', 'json', 'profileName', ...clientCommands[command]].includes(k),
            )
        )
            fail('INVALID_INPUT');
        return { command, ...values };
    } catch {
        fail('INVALID_INPUT');
    }
}

export async function execute(args, { cwd = process.cwd(), request, base, token } = {}) {
    const flags = parse(args);
    const { command, id, pool, client, origin } = flags;
    if (command === 'help') return { help };
    const project = path.resolve(cwd, flags.project || '.');
    if (command === 'install-skill')
        return installProjectSkill(
            project,
            client,
            fileURLToPath(new URL('../skills/', import.meta.url)),
        );
    if (command === 'unbind') return unbindProject(project, id);
    const api = request || createClient({ base, token });
    const bound = await findProjectBinding(project);
    const list = async (filter) => {
        const result = await api('profiles?' + new URLSearchParams({ view: 'summary', ...filter }));
        if (!Array.isArray(result?.profiles)) fail('INVALID_RESPONSE');
        return result.profiles.map(
            ({ id, name, groupName, isRunning, aiConnected, activeCdpSessions, proxyStatus }) => ({
                id,
                name,
                group: groupName || '',
                running: isRunning,
                connected: aiConnected,
                sessions: activeCdpSessions,
                proxy: proxyStatus ?? null,
            }),
        );
    };
    if (command === 'doctor' || command === 'status') {
        const res = await api('status');
        if (res?.status !== 'ok' || !res.profiles) fail('INVALID_RESPONSE');
        const data = {
            status: 'ok',
            version: res.version,
            profiles: res.profiles,
            activeProfileId: res.activeProfileId,
            sessions: res.diagnosticsSummary?.activeCdpSessions || 0,
            projectProfileId: bound,
        };
        if (res.runtime) {
            const { mode, windows, renderers, mainRssBytes, workingSetBytes } = res.runtime;
            data.runtime = { mode, windows, renderers, mainRssBytes, workingSetBytes };
        }
        if (command === 'doctor') {
            const profiles = await list({});
            if (bound && !profiles.some((p) => p.id === bound)) fail('PROFILE_NOT_FOUND');
            data.checks = [
                'Loopback API reachable',
                'Access key accepted',
                'Profile list readable',
                bound ? 'Project profile found' : 'No project binding',
            ];
        }
        return data;
    }
    if (command === 'list') return { profiles: await list({}), projectProfileId: bound };
    if (command === 'kernels') {
        const { kernels } = await api('status');
        if (!Array.isArray(kernels)) fail('INVALID_RESPONSE');
        return { kernels: kernels.map(({ id, provider, version, review, isDefault,
            revision, family, protocol, supportsCdp, supportsProxy }) => ({
            id, provider, version, review, isDefault,
            ...(revision ? { revision } : {}),
            ...(family ? { family, protocol, supportsCdp, supportsProxy } : {}),
        })) };
    }
    if (command === 'create') {
        if (bound) fail('PROFILE_MISMATCH');
        if (!flags.name?.trim() || (flags.kernel !== undefined &&
            !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/.test(flags.kernel))) fail('INVALID_INPUT');
        const { profile } = await api('profiles/manage', {
            action: 'create',
            name: flags.name,
            groupName: flags.group,
            browserEngine: flags.kernel ? 'fingerprint-chromium' : 'system-chrome',
            ...(flags.kernel ? { kernelId: flags.kernel } : {}),
        });
        return { profileId: profile.id, name: profile.name, group: profile.groupName };
    }
    if (command === 'sessions') {
        const res = await api('diagnostics');
        return {
            sessions: res.cdp.activeSessions.map(
                ({ sessionId, profileId, profileName, client, connectedMs }) => ({
                    sessionId,
                    profileId,
                    profileName,
                    client: client || 'CDP',
                    connectedMs,
                }),
            ),
        };
    }
    if (command === 'bind') {
        if (!isProfileId(id)) fail('PROFILE_REQUIRED');
        const { profileId } = resolveSelection(bound, id);
        if (!(await list({})).some((p) => p.id === profileId)) fail('PROFILE_NOT_FOUND');
        return bindProject(project, profileId);
    }
    let requested = id;
    if (flags.profileName !== undefined) {
        if (bound) fail('PROFILE_MISMATCH');
        if (!flags.profileName.trim()) fail('INVALID_INPUT');
        const matches = (await list({ name: flags.profileName })).filter(
            (p) => p.name === flags.profileName,
        );
        if (matches.length !== 1) fail(matches.length ? 'PROFILE_AMBIGUOUS' : 'PROFILE_NOT_FOUND');
        requested = matches[0].id;
    }
    const selection = resolveSelection(bound, requested, pool);
    let profileId = selection.profileId;
    if (selection.pool) {
        const eligible = await list({ group: selection.pool, status: 'idle' });
        const available = eligible.find(
            (p) =>
                p.group === selection.pool &&
                p.running === true &&
                !p.connected &&
                !p.sessions &&
                isProfileId(p.id),
        );
        if (!available) fail('POOL_EMPTY');
        profileId = available.id;
    }
    if (command === 'card-mode') {
        const data = await api('profiles/manage', { action: 'card_mode', profileId });
        if (data?.profileId !== profileId || !['form', 'focused'].includes(data.fillMode))
            fail('INVALID_RESPONSE');
        return { profileId, fillMode: data.fillMode };
    }
    if (['fill', 'fill-check', 'fill-status', 'fill-field', 'cancel-fill'].includes(command)) {
        let operation;
        if (command === 'fill' || command === 'fill-check') {
            if (client !== undefined && !['pi', 'codex', 'claude', 'other'].includes(client))
                fail('INVALID_INPUT');
            if (!['card', 'identity'].includes(flags.kind)) fail('INVALID_INPUT');
            try {
                operation = {
                    action: command === 'fill-check' ? 'fill_check' : 'request_fill',
                    ...(client ? { clientId: client } : {}),
                    reason: flags.kind,
                    origin: normalizeOrigin(origin),
                };
                if (flags.mode !== undefined) {
                    if (flags.kind !== 'card' || !['form', 'focused'].includes(flags.mode))
                        fail('INVALID_INPUT');
                    if (flags.mode === 'focused') {
                        if (flags['card-hints'] !== undefined || !origin.startsWith('https://'))
                            fail('INVALID_INPUT');
                        operation.fillMode = 'focused';
                        operation.placeholder = '{{CABIN:CARD_NUM}}';
                    }
                }
                if (flags['card-hints'] !== undefined) {
                    if (flags.kind !== 'card' || flags['card-hints'].length > 1024)
                        fail('INVALID_INPUT');
                    operation.cardHints = normalizeCardHints(JSON.parse(flags['card-hints']));
                }
            } catch {
                fail('INVALID_INPUT');
            }
        } else {
            if (!isProfileId(flags.request)) fail('INVALID_INPUT');
            operation = { action: 'assistance_status', requestId: flags.request };
            if (command === 'fill-field') {
                const role = placeholderRole(flags.placeholder);
                if (!role || role === 'cardNumber') fail('INVALID_INPUT');
                operation = {
                    action: 'fill_field',
                    requestId: flags.request,
                    placeholder: flags.placeholder,
                };
            }
            if (command === 'cancel-fill') operation.action = 'cancel_fill';
        }
        const data = await api('profiles/manage', { profileId, ...operation });
        if (command === 'fill-check') {
            if (data?.profileId !== profileId) fail('INVALID_RESPONSE');
            const { status, reason, expiresAt, embedded } = data;
            if (status === 'ready' && typeof embedded === 'boolean')
                return { profileId, status, embedded };
            if (
                status === 'busy' &&
                ['card', 'identity', 'login', 'blocked'].includes(reason) &&
                Number.isSafeInteger(expiresAt)
            )
                return { profileId, status, reason, expiresAt };
            if (
                ['no_form', 'site_not_found', 'ambiguous', 'unsupported', 'unavailable'].includes(
                    status,
                )
            ) {
                const issue = sanitizeFormIssue(data.issue);
                return { profileId, status, ...(issue ? { issue } : {}) };
            }
            fail('INVALID_RESPONSE');
        }
        if (
            data?.profileId !== profileId ||
            !['pending', 'declined', 'expired', 'user_done'].includes(data.status)
        )
            fail('INVALID_RESPONSE');
        if (data.status === 'expired')
            return {
                profileId,
                status: 'expired',
                ...(data.profileBusy === true ? { profileBusy: true } : {}),
            };
        if (
            !isProfileId(data.requestId) ||
            (flags.request && flags.request !== data.requestId) ||
            !Number.isSafeInteger(data.expiresAt)
        )
            fail('INVALID_RESPONSE');
        return {
            profileId,
            requestId: data.requestId,
            status: data.status,
            expiresAt: data.expiresAt,
            ...(data.writing === true ? { writing: true } : {}),
            ...(data.status === 'user_done' && data.resumedAfterFill === true
                ? { resumedAfterFill: true }
                : {}),
            ...(data.status === 'user_done' &&
            data.resumedAfterFill === true &&
            Array.isArray(data.remaining)
                ? {
                      remaining: [
                          ...new Set(
                              data.remaining.filter(
                                  (p) => placeholderRole(p) && placeholderRole(p) !== 'cardNumber',
                              ),
                          ),
                      ],
                  }
                : {}),
            ...(data.uncertain === true
                ? { uncertain: true, issue: sanitizeWriteIssue(data.issue) }
                : {}),
            ...(Number.isInteger(data.filled) && data.filled > 0 && data.filled <= 32
                ? { filled: data.filled }
                : {}),
        };
    }
    if (command === 'identities') {
        if (!origin || !client) fail('INVALID_INPUT');
        const data = await api('profiles/manage', {
            action: 'identity_catalog',
            profileId,
            origin,
            clientId: client,
        });
        return {
            profileId,
            identities: data.identities.map(({ grantId, fields, alias, remember }) => ({
                grantId,
                alias,
                fields,
                remember,
            })),
        };
    }
    const start = command === 'start';
    const result = await api('profiles/' + command, {
        profileId,
        ...(start ? { setActive: false, background: true } : {}),
    });
    if (result?.profileId !== profileId) fail('INVALID_RESPONSE');
    return start
        ? { profileId, name: result.name, started: result.started, wsEndpoint: result.wsEndpoint }
        : { profileId, name: result.name, stopped: result.stopped };
}

function render(result) {
    if (result.help) return result.help;
    return Object.entries(result)
        .map(([key, value]) => {
            if (Array.isArray(value))
                return (
                    key +
                    ' (' +
                    value.length +
                    ')\n' +
                    value
                        .map((v) =>
                            typeof v === 'string'
                                ? '  ✓ ' + v
                                : '  ' +
                                  Object.entries(v)
                                      .map(([k, x]) => k + '=' + (x ?? '–'))
                                      .join('  '),
                        )
                        .join('\n')
                );
            return (
                key +
                '  ' +
                (typeof value === 'object' && value ? JSON.stringify(value) : (value ?? '–'))
            );
        })
        .join('\n')
        .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/gu, '');
}

export async function run(argv, options = {}) {
    const json = argv.includes('--json');
    const write = options.write || console.log;
    try {
        if (argv[0] === 'service') {
            const { runDaemon } = await import('./daemon.mjs');
            return await runDaemon(argv.slice(1));
        }
        if (argv[0] === 'mcp' && argv.length === 1) {
            const { runStdioBridge } = await import('../electron/transport/mcpStdioBridge.js');
            await runStdioBridge({
                projectProfileId: await findProjectBinding(options.cwd || process.cwd()),
            });
            return 0;
        }
        if (
            options.desktop &&
            argv.length &&
            !['help', '-h', '--help', 'install-skill', 'bind', 'unbind'].includes(argv[0]) &&
            !argv.includes('--help')
        ) {
            const result = await desktopCommand(argv, options);
            write(JSON.stringify(result));
            return result.ok ? 0 : 1;
        }
        const data = await execute(argv, options);
        write(json ? JSON.stringify({ ok: true, data }) : render(data));
        return 0;
    } catch (err) {
        const code =
            typeof err?.code === 'string' && Object.hasOwn(hints, err.code)
                ? err.code
                : 'UNAVAILABLE';
        const issue = code.startsWith('FILL_') && sanitizeFormIssue(err?.details?.issue);
        const error = { code, hint: hints[code], ...(issue ? { details: { issue } } : {}) };
        write(
            json
                ? JSON.stringify({ ok: false, error })
                : [code, issue, error.hint].filter(Boolean).join(' · '),
        );
        return 1;
    }
}

if (
    process.argv[1] &&
    !process.versions.electron &&
    pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
) {
    process.exitCode = await run(process.argv.slice(2), {
        desktop: !process.env.MULTICHROME_API_TOKEN && !process.env.MULTICHROME_API_URL,
        base: process.env.MULTICHROME_API_URL,
        token: process.env.MULTICHROME_API_TOKEN,
    });
}
