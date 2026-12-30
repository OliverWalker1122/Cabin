import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { findProjectBinding, isProfileId, resolveSelection } from '../drivers/projectBinding.js';
import { CliBrowser, parsePageCommand } from '../drivers/cliBrowser.js';
import { sanitizeFormIssue } from '../domain/formIssues.js';

const hints = {
    OFFLINE: 'Enable the local service in Cabin.',
    ACCESS_DENIED: 'The owner did not authorize this request. Stop here.',
    ACCESS_CANCELLED:
        'Authorization was cancelled. Do not repeat an action with an unknown result.',
    PAIRING_BUSY: 'Another request is waiting for approval.',
    KEYCHAIN_UNAVAILABLE: 'The system keychain is unavailable. Check Cabin permissions.',
    INVALID_INPUT: 'Check the Cabin Skill command and flags.',
    INVALID_BINDING: 'Check the project binding in Cabin.',
    PROFILE_REQUIRED: 'Start a named profile, specify --id or bind a project.',
    PROFILE_NOT_FOUND: 'Keep the original target. Check its exact name or ID.',
    PROFILE_AMBIGUOUS: 'Use the exact profile ID.',
    PROFILE_MISMATCH: 'Keep the exact profile pinned to this project.',
    PROFILE_NOT_RUNNING: 'Start the original profile in Cabin.',
    PROFILE_BUSY: 'Wait for the original profile. Never switch identity.',
    COMMAND_BUSY: 'Wait for the current command to finish.',
    SESSION_ENDED: 'The control connection ended. Check the original profile in Cabin.',
    NO_TAB: 'Choose an existing web tab with tabs and tab.',
    MULTIPLE_TABS: 'Run tabs and select an exact tab before continuing.',
    NOT_WEB_PAGE: 'Use goto with an HTTP(S) address or select an existing web tab.',
    STALE_REF: 'The page changed. Get a fresh snapshot. Do not replay submissions.',
    SENSITIVE_FIELD: 'Use desktop approval or ask the owner to enter private data.',
    CARD_MODE_FORM_REQUIRED:
        'Cabin requires whole-form filling. Stop and consult the owner. Do not retry.',
    CARD_MODE_FOCUSED_REQUIRED:
        'Cabin requires focused filling. Stop and consult the owner. Do not retry.',
    CARD_REVIEW_ACTIVE: 'Pause page controls. Only poll the original fill-status.',
    ASSISTANCE_PENDING: 'Wait for the existing Cabin request.',
    FILL_SITE_NOT_FOUND: 'Check the merchant origin on the original page. Do not retry.',
    FILL_AMBIGUOUS: 'Keep only the intended tab and form. Ask the owner to review.',
    FILL_NO_FORM: 'Keep the page open for manual assistance.',
    FILL_UNSUPPORTED: 'Ask the owner for manual assistance. Do not change modes.',
    FILL_UNAVAILABLE: 'Ask the owner to review the original page.',
    FOCUSED_FILL_INACTIVE: 'The approval has ended. Stop here.',
    FOCUSED_FIELD_UNAVAILABLE: 'The field is no longer approved. Do not retry.',
    FOCUSED_FILL_STOPPED: 'Ask the owner to check the page. Do not retry.',
    VAULT_LOCKED: 'Ask the owner to unlock Cabin locally.',
    REQUEST_MISMATCH: 'Use the original request and project.',
    UNAVAILABLE: 'Check the original page and Cabin. Do not repeat an uncertain action.',
};
const assistanceCommands = new Set([
    'card',
    'card-mode',
    'fill',
    'fill-check',
    'fill-status',
    'fill-field',
    'cancel-fill',
]);
const browseCommands = new Set([
    'tabs',
    'tab',
    'goto',
    'click',
    'focus',
    'select',
    'snapshot',
    'scroll',
    'press',
    'disconnect',
]);
const clients = ['pi', 'codex', 'claude', 'other'];
const scopes = ['list', 'doctor', 'status', 'sessions', 'kernels'];
const storeKey = 'pairedCliV1';

function fail(code) {
    throw Object.assign(new Error(code), { code });
}
function parse(args) {
    if (
        !Array.isArray(args) ||
        !args.length ||
        args.length > 24 ||
        args.some((x) => typeof x !== 'string' || x.includes('\0'))
    )
        fail('INVALID_INPUT');
    let result;
    try {
        result = parseArgs({
            args,
            allowPositionals: true,
            options: {
                client: { type: 'string' },
                id: { type: 'string' },
                json: { type: 'boolean' },
                structure: { type: 'boolean' },
                origin: { type: 'string' },
                mode: { type: 'string' },
                kind: { type: 'string' },
                request: { type: 'string' },
                placeholder: { type: 'string' },
                'card-hints': { type: 'string' },
            },
        });
    } catch {
        fail('INVALID_INPUT');
    }
    const { client = 'other', id, json: ignored, structure, ...params } = result.values;
    void ignored;
    if (!clients.includes(client) || (id !== undefined && !isProfileId(id))) fail('INVALID_INPUT');
    const [cmd, ...rest] = result.positionals;
    if (structure && cmd !== 'snapshot') fail('INVALID_INPUT');
    const browse = browseCommands.has(cmd) || (cmd === 'fill' && rest.length > 0);
    if (!browse && !assistanceCommands.has(cmd) && !['start', 'stop', ...scopes].includes(cmd))
        fail('INVALID_INPUT');
    if ((browse || !assistanceCommands.has(cmd)) && Object.keys(params).length)
        fail('INVALID_INPUT');
    if (
        !browse &&
        rest.length &&
        (cmd !== 'start' || rest.length !== 1 || id || !rest[0].trim() || rest[0].length > 150)
    )
        fail('INVALID_INPUT');
    if (scopes.includes(cmd) && id) fail('INVALID_INPUT');
    return {
        cmd,
        client,
        id: id?.toLowerCase(),
        params,
        structure,
        name: cmd === 'start' ? rest[0] : undefined,
        page: browse ? parsePageCommand(result.positionals) : null,
    };
}

// The trust boundary is the local OS account. A project and a self-reported
// client label partition grants; neither one authenticates a particular binary.
// Desktop grants never mint API keys for the caller.
export class CliAccess {
    constructor({
        listenCli,
        store,
        keys,
        approve,
        transport,
        connect,
        api,
        execute,
        assistance,
        onChange = () => {},
        home,
    }) {
        Object.assign(this, {
            listenCli,
            store,
            keys,
            approve,
            transport,
            connect,
            api,
            execute,
            assistance,
            onChange,
            home,
        });
        this.grants = new Map();
        this.selected = new Map();
        this.sessions = new Map();
        this.tickets = new Map();
        this.busy = new Set();
        this.version = 0;
        this.loaded = false;
    }
    load() {
        if (this.loaded) return;
        const saved = this.store.get(storeKey);
        if (saved) {
            try {
                const entries = JSON.parse(this.keys.unwrap(saved));
                if (!Array.isArray(entries)) fail('KEYCHAIN_UNAVAILABLE');
                for (const grant of entries) {
                    if (
                        !isProfileId(grant.id) ||
                        !clients.includes(grant.client) ||
                        !path.isAbsolute(grant.project) ||
                        !(
                            grant.scope === '*' ||
                            grant.scope === 'list' ||
                            isProfileId(grant.scope)
                        ) ||
                        grant.remember !== true
                    )
                        fail('KEYCHAIN_UNAVAILABLE');
                }
                this.grants = new Map(entries.map((g) => [g.id, g]));
            } catch {
                fail('KEYCHAIN_UNAVAILABLE');
            }
        }
        this.loaded = true;
    }
    save() {
        const grants = this.list().filter((g) => g.remember);
        try {
            this.store.set(storeKey, grants.length ? this.keys.wrap(JSON.stringify(grants)) : null);
        } catch {
            fail('KEYCHAIN_UNAVAILABLE');
        }
    }
    list() {
        this.load();
        return Array.from(this.grants.values());
    }
    async sync() {
        if (!this.transport.isRunning()) {
            this.stop();
            return;
        }
        if (this.closePipe || this.opening) return;
        const version = this.version;
        this.opening = true;
        try {
            const close = await this.listenCli({
                home: this.home,
                command: (req, live) => this.command(req, live),
            });
            if (version !== this.version) close();
            else this.closePipe = close;
        } finally {
            this.opening = false;
            if (version !== this.version && this.transport.isRunning())
                void this.sync().catch(() => {});
            this.onChange();
        }
    }
    stop() {
        this.version++;
        this.approve.cancel?.();
        this.closePipe?.();
        this.closePipe = null;
        for (const grant of this.grants.values()) {
            this.release(grant.id);
            if (!grant.remember) this.grants.delete(grant.id);
        }
        this.selected.clear();
    }
    release(id) {
        for (const [key, session] of this.sessions)
            if (session.grant === id) void this.disconnect(key);
        for (const [key, ticket] of this.tickets)
            if (ticket.grant === id) {
                this.assistance.resolve(ticket.profileId, ticket.requestId, 'declined');
                this.tickets.delete(key);
            }
    }
    revoke(id) {
        this.load();
        const grant = this.grants.get(id);
        if (!grant) return false;
        this.grants.delete(id);
        this.release(id);
        this.selected.delete(JSON.stringify([grant.project, grant.client]));
        if (grant.remember) {
            try {
                this.save();
            } catch (error) {
                // Keep the failed revocation visible and retryable.
                this.grants.set(id, grant);
                throw error;
            }
        }
        this.onChange();
        return true;
    }
    async disconnect(key) {
        const session = this.sessions.get(key);
        if (!session) return;
        this.sessions.delete(key);
        clearTimeout(session.timer);
        await session.browser.close();
    }
    async allow(project, client, target, valid) {
        const scope = target?.id || 'list';
        const matching = this.list().filter((g) => g.project === project && g.client === client);
        const granted =
            matching.find((g) => g.scope === scope) || matching.find((g) => g.scope === '*');
        if (granted) return granted;
        if (this.prompting) fail('PAIRING_BUSY');
        if (this.grants.size >= 100) fail('ACCESS_DENIED');
        this.prompting = true;
        let answer;
        try {
            answer = await this.approve(
                {
                    client,
                    project,
                    target,
                    canRemember: this.keys.available(),
                },
                valid,
            );
        } finally {
            this.prompting = false;
        }
        if (!valid()) fail('ACCESS_CANCELLED');
        if (!answer?.allow) fail('ACCESS_DENIED');
        const grant = {
            id: randomUUID(),
            client,
            project,
            scope: answer.all ? '*' : scope,
            remember: answer.remember === true,
            created: Date.now(),
        };
        // A remembered all-profiles grant supersedes smaller grants. Otherwise
        // a later revoke could leave a second authorization silently active.
        const replaced = answer.all && grant.remember ? matching : [];
        for (const previous of replaced) this.grants.delete(previous.id);
        this.grants.set(grant.id, grant);
        try {
            if (grant.remember) this.save();
        } catch (e) {
            this.grants.delete(grant.id);
            for (const previous of replaced) this.grants.set(previous.id, previous);
            throw e;
        }
        for (const previous of replaced) this.release(previous.id);
        this.onChange();
        return grant;
    }
    async command({ args, project }, live = () => true) {
        let owner;
        try {
            const flags = parse(args);
            if (
                !path.isAbsolute(project) ||
                /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(project) ||
                (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(project))
            )
                fail('INVALID_INPUT');
            project = await realpath(project);
            const caller = JSON.stringify([project, flags.client]);
            if (this.busy.has(caller)) fail('COMMAND_BUSY');
            owner = caller;
            this.busy.add(caller);
            const version = this.version;
            const valid = () => live() && version === this.version && this.transport.isRunning();
            if (!valid()) fail('OFFLINE');
            const bound = await findProjectBinding(project);
            const { cmd, id, client, name, page, params } = flags;
            const meta = scopes.includes(cmd);
            let profileId = null,
                target = null;
            if (!meta) {
                if (name !== undefined && bound) fail('PROFILE_MISMATCH');
                if (name === undefined)
                    profileId = resolveSelection(
                        bound,
                        id ?? bound ?? this.selected.get(caller),
                    ).profileId;
                const profiles = await this.transport.backend.listProfiles({
                    view: 'summary',
                    ...(name ? { name } : {}),
                });
                const matches = profiles.profiles.filter((p) =>
                    name !== undefined ? p.name === name : p.id === profileId,
                );
                if (matches.length !== 1)
                    fail(matches.length ? 'PROFILE_AMBIGUOUS' : 'PROFILE_NOT_FOUND');
                target = matches[0];
                profileId = target.id;
                if (!isProfileId(profileId)) fail('PROFILE_NOT_FOUND');
            }
            if (!valid()) fail('ACCESS_CANCELLED');
            const grant = await this.allow(project, client, target, valid);
            const authorized = () => valid() && this.grants.get(grant.id) === grant;
            if (!authorized() || (await findProjectBinding(project)) !== bound || !authorized())
                fail('ACCESS_CANCELLED');
            const key = JSON.stringify([caller, profileId]);
            const session = this.sessions.get(key);
            const ticket = this.tickets.get(key);
            const held = profileId && this.assistance.isProtected(profileId);
            if (held && cmd !== 'fill-status' && cmd !== 'disconnect') fail('CARD_REVIEW_ACTIVE');
            const continuing =
                ticket &&
                !ticket.awaiting &&
                ticket.grant === grant.id &&
                this.assistance.status(profileId, ticket.requestId).remaining?.length;
            if (
                profileId &&
                !continuing &&
                this.assistance.isPending(profileId) &&
                !['fill-status', 'disconnect', 'fill-check'].includes(cmd)
            )
                fail('ASSISTANCE_PENDING');
            if (ticket?.awaiting && !['fill-status', 'disconnect'].includes(cmd))
                fail('ASSISTANCE_PENDING');
            let data;
            if (page) {
                if (cmd === 'disconnect') {
                    await this.disconnect(key);
                    data = { disconnected: true };
                } else {
                    if (!target.isRunning) fail('PROFILE_NOT_RUNNING');
                    const record = session || {
                        grant: grant.id,
                        browser: new CliBrowser(() => this.connect(profileId, client)),
                    };
                    if (record.grant !== grant.id) fail('ACCESS_DENIED');
                    this.sessions.set(key, record);
                    clearTimeout(record.timer);
                    record.timer = setTimeout(() => void this.disconnect(key), 600000);
                    record.timer.unref();
                    try {
                        data = await record.browser.perform(
                            page,
                            !!ticket?.card || flags.structure,
                        );
                        if (this.assistance.isProtected(profileId)) fail('CARD_REVIEW_ACTIVE');
                    } catch (error) {
                        if (!record.browser.browser?.isConnected()) await this.disconnect(key);
                        throw error;
                    }
                }
                data = { profileId, ...data };
            } else {
                if (
                    ['fill-status', 'fill-field', 'cancel-fill'].includes(cmd) &&
                    (!ticket || ticket.grant !== grant.id || ticket.requestId !== params.request)
                )
                    fail('REQUEST_MISMATCH');
                if (cmd === 'stop') await this.disconnect(key);
                if (cmd === 'card' && !params.origin && session?.browser.currentOrigin())
                    params.origin = session.browser.currentOrigin();
                const argv = [cmd, ...(profileId ? ['--id', profileId] : [])];
                if (cmd === 'card' || cmd === 'fill') argv.push('--client', client);
                for (const [key, value] of Object.entries(params))
                    argv.push('--' + key + '=' + value);
                const request = async (endpoint, body) => {
                    if (!authorized()) fail('ACCESS_CANCELLED');
                    if (body && (!profileId || body.profileId !== profileId))
                        fail('PROFILE_MISMATCH');
                    return this.api(endpoint, body);
                };
                data = await this.execute(argv, { cwd: project, request });
                if (cmd === 'start') {
                    if (authorized()) this.selected.set(caller, profileId);
                    delete data.wsEndpoint;
                }
                if (cmd === 'stop' && this.selected.get(caller) === profileId)
                    this.selected.delete(caller);
                if ((cmd === 'card' || cmd === 'fill') && data.requestId) {
                    if (!authorized())
                        this.assistance.resolve(profileId, data.requestId, 'declined');
                    else
                        this.tickets.set(key, {
                            grant: grant.id,
                            profileId,
                            requestId: data.requestId,
                            card: cmd === 'card' || params.kind === 'card',
                            awaiting: true,
                        });
                    await this.disconnect(key);
                }
                if (cmd === 'fill-status' && data.status !== 'pending') {
                    ticket.awaiting = false;
                    if (!data.resumedAfterFill) this.tickets.delete(key);
                }
                if (cmd === 'stop' || cmd === 'cancel-fill') this.tickets.delete(key);
            }
            if (!authorized()) fail('ACCESS_CANCELLED');
            return { ok: true, data };
        } catch (error) {
            const code = Object.hasOwn(hints, error?.code) ? error.code : 'UNAVAILABLE';
            const issue = sanitizeFormIssue(error?.details?.issue);
            return { ok: false, error: { code, hint: hints[code], ...(issue ? { issue } : {}) } };
        } finally {
            if (owner) this.busy.delete(owner);
        }
    }
}
