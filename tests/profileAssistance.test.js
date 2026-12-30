import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { validateManageProfileArgs } from '../electron/domain/automationPolicy.js';
import { createMcpHandler } from '../electron/transport/mcpServer.js';
import { createAutomationBackend } from '../electron/services/automationService.js';
import { ProfileAssistance } from '../electron/services/profileAssistance.js';
import { registerVaultIpc } from '../electron/ipc/vaultIpc.js';

function setup({ checkForm } = {}) {
    let now = 0;
    const changes = [];
    const profileId = randomUUID();
    const other = randomUUID();
    const available = randomUUID();
    const events = [];
    const service = new ProfileAssistance({
        onAudit: (event) => events.push(event),
        onChange: (notify) => changes.push(notify),
        now: () => now,
    });
    const backend = createAutomationBackend({
        checkForm,
        chromeManager: {
            ...(checkForm ? { getAutomationConnectionInfo: () => ({ debugPort: 21234 }) } : {}),
            getAllEnvironments: () => [
                { id: profileId, name: 'Fixture', isRunning: true },
                { id: available, name: 'Available', isRunning: true },
                { id: other, name: 'Other', isRunning: false },
            ],
            getActiveEnvironment: (id) => ({ id, name: 'Fixture', isRunning: id !== other }),
        },
        profileAssistance: service,
    });
    const audit = [];
    const handler = createMcpHandler({ backend, onAuditEvent: (event) => audit.push(event) });
    async function call(args) {
        const envelope = await handler.handlePayload({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'manage_profile', arguments: { profileId, ...args } },
        });
        return envelope.result;
    }
    async function request(reason, verificationState) {
        const response = await call({ action: 'request_assistance', reason, verificationState });
        assert.equal(response.isError, false);
        return response.structuredContent;
    }
    return {
        service,
        profileId,
        other,
        available,
        changes,
        events,
        request,
        call,
        audit,
        backend,
        advance: (ms) => {
            now += ms;
        },
    };
}

test('the desktop mode persists, fails closed and cannot change during an agent card request', () => {
    const profileId = randomUUID();
    const modeStore = new Map();
    const open = () => new ProfileAssistance({ onChange() {}, modeStore });
    const first = open();
    assert.equal(first.cardMode(), 'form');
    assert.throws(() => first.setCardMode('auto'), { code: 'invalid_entry' });
    first.setCardMode('focused');
    const next = open();
    assert.equal(next.cardMode(), 'focused');
    const request = next.request(profileId, 'card', {
        origin: 'https://shop.example.invalid',
        source: 'agent',
        fillMode: 'focused',
    });
    assert.throws(() => next.setCardMode('form'), { code: 'card_mode_busy' });
    assert.equal(next.cardMode(), 'focused');
    assert.ok(next.resolve(profileId, request.requestId, 'declined'));
    next.request(profileId, 'card', { source: 'desktop', origin: 'https://shop.example.invalid' });
    assert.equal(next.setCardMode('form'), 'form');
    modeStore.set('agentCardMode', 'unknown');
    assert.throws(() => next.requireCardMode('form'), { code: 'storage_error' });
});

test('only a focused trusted window with the vault unlocked can change the AI card mode', async () => {
    const { service } = setup();
    const handlers = {};
    const rendererUrl = 'file:///cabin/index.html';
    const senderFrame = { url: rendererUrl };
    const sender = { mainFrame: senderFrame };
    const event = { senderFrame, sender };
    let state = 'locked';
    let focused = true;
    registerVaultIpc({
        ipcMain: { handle: (name, fn) => (handlers[name] = fn) },
        getMainWindow: () => ({
            webContents: sender,
            isDestroyed: () => false,
            isFocused: () => focused,
        }),
        registry: { get: () => ({ status: () => ({ state }) }) },
        profileAssistance: service,
        rendererUrl,
    });
    const command = handlers['vault:command'];
    const setMode = (source) => command(source, 'setCardMode', 'focused');
    assert.equal((await setMode(event)).code, 'locked');
    state = 'unlocked';
    focused = false;
    assert.equal((await setMode(event)).code, 'forbidden');
    focused = true;
    assert.equal((await setMode({ sender, senderFrame: { url: rendererUrl } })).code, 'forbidden');
    assert.equal((await command(event, 'cardMode')).data, 'form');
    assert.equal((await setMode(event)).data, 'focused');
    assert.equal(service.cardMode(), 'focused');
});

test('agents can only query mode and mismatches never inspect a page or open a prompt', async () => {
    let scans = 0;
    const { call, profileId, changes, service } = setup({
        checkForm: () => {
            scans++;
            return { status: 'ready' };
        },
    });
    const query = { action: 'card_mode' };
    assert.deepEqual((await call(query)).structuredContent, {
        ...query,
        profileId,
        fillMode: 'form',
    });
    assert.ok((await call({ ...query, fillMode: 'focused' })).isError);
    const card = { reason: 'card', origin: 'https://shop.example.invalid' };
    const focused = { ...card, fillMode: 'focused', placeholder: '{{CABIN:CARD_NUM}}' };
    for (const action of ['fill_check', 'request_fill']) {
        const result = await call({ ...focused, action });
        assert.equal(result.structuredContent.error.code, 'CARD_MODE_FORM_REQUIRED');
    }
    service.setCardMode('focused');
    assert.equal((await call(query)).structuredContent.fillMode, 'focused');
    for (const action of ['fill_check', 'request_fill']) {
        const result = await call({ ...card, action });
        assert.equal(result.structuredContent.error.code, 'CARD_MODE_FOCUSED_REQUIRED');
    }
    assert.equal(scans, 0);
    assert.deepEqual(changes, []);
    assert.equal(
        (await call({ ...card, reason: 'identity', action: 'fill_check' })).structuredContent
            .status,
        'ready',
    );
});

test('a mode change during asynchronous preflight invalidates the in-flight request', async () => {
    const { service, call, changes } = setup({
        checkForm: async () => {
            service.setCardMode('focused');
            return { status: 'ready' };
        },
    });
    const result = await call({
        action: 'request_fill',
        origin: 'https://shop.example.invalid',
        reason: 'card',
    });
    assert.equal(result.structuredContent.error.code, 'CARD_MODE_FOCUSED_REQUIRED');
    assert.deepEqual(changes, []);
    assert.deepEqual(service.pending(), []);
});

test('legacy progress is stateless even after long waits and never interrupts the user', async () => {
    const { request, advance, changes, service } = setup();
    const check = (state) => request('verification', state);
    const waiting = await check('checking');
    assert.equal(waiting.status, 'waiting');
    assert.equal(waiting.retryAfterMs, 2500);
    for (const elapsed of [15_000, 60_000, 600_000]) {
        advance(elapsed);
        assert.equal((await check('checking')).status, 'waiting');
        assert.deepEqual(service.pending(), []);
    }
    assert.equal((await check('passed')).status, 'continue');
    assert.equal((await check('rejected')).status, 'stopped');
    assert.equal((await check('unknown')).status, 'stopped');
    assert.deepEqual(changes, []);
    const legacy = await check('challenge');
    assert.equal(legacy.status, 'pending');
    assert.equal(service.pending()[0].reason, 'blocked');
    assert.deepEqual(await request('blocked'), legacy);
    assert.deepEqual(changes, [true]);
});

test('explicit blocked requests notify once, keep the original page and expire', async () => {
    const { request, advance, changes, service, profileId } = setup();
    const pending = await request('blocked');
    assert.equal(pending.status, 'pending');
    assert.equal(pending.profileId, profileId);
    assert.deepEqual(await request('blocked'), pending);
    assert.deepEqual(changes, [true]);
    assert.equal(service.pending().length, 1);
    advance(600000);
    assert.equal(service.status(profileId, pending.requestId).status, 'expired');
    assert.deepEqual(service.pending(), []);
    assert.deepEqual(changes, [true, false]);
    assert.notEqual((await request('blocked')).requestId, pending.requestId);
});

test('only a pending handoff keeps the selected profile out of idle discovery', async () => {
    const { backend, profileId, request, service, available } = setup();
    const idle = async () =>
        (await backend.listProfiles({ status: 'idle' })).profiles.map((p) => p.id);
    assert.ok((await idle()).includes(profileId));
    const { requestId } = await request('card');
    assert.deepEqual(await idle(), [available]);
    assert.equal(service.resolve(profileId, requestId, 'user_done'), true);
    assert.ok((await idle()).includes(profileId));
});

test('handoff is profile bound, desktop only and never proof of site acceptance', async () => {
    const { service, profileId, other, call, request, changes } = setup();
    const { requestId } = await request('card');
    const poll = () => call({ action: 'assistance_status', requestId });
    assert.equal((await poll()).structuredContent.status, 'pending');
    assert.equal((await call({ action: 'request_assistance', reason: 'identity' })).isError, true);
    assert.equal(
        (await call({ action: 'request_assistance', reason: 'login', profileId: other })).isError,
        true,
    );
    assert.equal(service.status(other, requestId).status, 'expired');
    assert.equal(service.resolve(other, requestId, 'user_done'), false);
    const handlers = {};
    const rendererUrl = 'file:///cabin/index.html';
    const senderFrame = { url: rendererUrl };
    const sender = { mainFrame: senderFrame };
    const event = { senderFrame, sender };
    registerVaultIpc({
        ipcMain: {
            handle: (name, fn) => {
                handlers[name] = fn;
            },
        },
        getMainWindow: () => ({
            webContents: sender,
            isDestroyed: () => false,
            isFocused: () => true,
        }),
        profileAssistance: service,
        rendererUrl,
    });
    const resolve = handlers['profile-assistance:resolve'];
    assert.equal(handlers['profile-assistance:pending'](event)[0].reason, 'card');
    assert.equal(resolve({}, profileId, requestId, 'user_done'), false);
    assert.equal(resolve(event, profileId, requestId, 'approve_payment'), false);
    assert.equal(resolve(event, profileId, requestId, 'user_done'), true);
    assert.equal(resolve(event, profileId, requestId, 'user_done'), false);
    const result = (await poll()).structuredContent;
    assert.equal(result.status, 'user_done');
    assert.deepEqual(Object.keys(result).sort(), [
        'action',
        'expiresAt',
        'profileId',
        'requestId',
        'status',
    ]);
    assert.deepEqual(changes, [true, false]);
    const second = await request('identity');
    assert.equal((await poll()).structuredContent.status, 'expired');
    assert.equal(resolve(event, profileId, second.requestId, 'declined'), true);
    assert.equal(service.status(profileId, second.requestId).status, 'declined');
    const third = await request('login');
    service.prune(() => []);
    assert.equal(service.status(profileId, third.requestId).status, 'expired');
});

test('assistance input is limited to fixed states and identifiers', async () => {
    const { profileId, call, audit } = setup();
    const args = { profileId, action: 'request_assistance', reason: 'login' };
    const canary = randomUUID();
    for (const extra of [
        { notes: canary },
        { fields: { password: canary } },
        { cardNumber: canary },
        { name: canary },
        { [canary]: true },
        { profileId: 'not-an-id-' + canary },
        { reason: 'verification' },
        { reason: canary },
        { reason: 'verification', verificationState: canary },
        { verificationState: 'checking' },
        { reason: 'blocked', verificationState: 'checking' },
        { action: 'assistance_status', requestId: randomUUID() },
    ]) {
        assert.throws(() => validateManageProfileArgs({ ...args, ...extra }));
        const reply = await call({ ...args, ...extra });
        assert.equal(reply.isError, true);
        assert.equal(JSON.stringify(reply).includes(canary), false);
    }
    assert.equal(JSON.stringify(audit).includes(canary), false);
});

test('ordinary checkout requests accept only profile, exact site and category, with one approval', async () => {
    const { call, service, profileId, other, changes, audit, backend } = setup();
    const origin = 'https://store.example.invalid';
    const itemId = randomUUID();
    const ask = { action: 'request_fill', profileId, origin, reason: 'card' };
    for (const extra of [
        { origin: origin + '/checkout' },
        { origin: origin + '?source=ignored' },
        { origin: 'https://user@store.example.invalid' },
        { origin: 'http://store.example.invalid' },
        { origin: null },
        { reason: 'verification' },
        { reason: 'login' },
        { reason: 'blocked' },
        { securityCode: 'synthetic' },
        { resumeAfterFill: true },
        { itemId },
        { fields: ['cardNumber'] },
        { selector: 'input' },
        { profileId: other },
        { action: 'request_assistance' },
    ])
        assert.equal((await call({ ...ask, ...extra })).isError, true);
    assert.equal(service.pending().length, 0);
    const reply = (await call(ask)).structuredContent;
    const { requestId } = reply;
    assert.equal(reply.status, 'pending');
    assert.deepEqual((await call(ask)).structuredContent, reply);
    assert.equal((await call({ ...ask, origin: 'https://another.example.invalid' })).isError, true);
    assert.deepEqual(changes, [true]);
    assert.equal(service.pending()[0].origin, origin);
    assert.equal(service.pending()[0].source, 'agent');
    assert.ok(!JSON.stringify([reply, audit]).includes(origin));
    assert.ok(!JSON.stringify(audit).includes('synthetic'));
    assert.equal(service.matchesFill(profileId, requestId, origin, 'identity', itemId), false);
    assert.equal(service.matchesFill(other, requestId, origin, 'card', itemId), false);
    assert.equal(service.matchesFill(profileId, requestId, origin, 'card', itemId), true);
    assert.ok(service.markFilled(profileId, requestId, 4));
    assert.ok(!service.markFilled(profileId, requestId, 4));
    assert.ok(!service.matchesFill(profileId, requestId, origin, 'card', itemId));
    const poll = async () => {
        const query = { action: 'assistance_status', profileId, requestId };
        const result = await call(query);
        assert.deepEqual(result.structuredContent, await backend.manageProfile(query));
        assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
        return result.structuredContent;
    };
    const status = await poll();
    assert.equal(status.status, 'pending');
    assert.equal(status.filled, 4);
    assert.deepEqual(Object.keys(status).sort(), [
        'action',
        'expiresAt',
        'filled',
        'profileId',
        'requestId',
        'status',
    ]);
    assert.ok(service.resolve(profileId, requestId, 'user_done'));
    assert.equal((await poll()).status, 'user_done');
    assert.equal((await poll()).nextStep, undefined);
});

test('Pi checks the top-level checkout, waits for a previous client, then requests only a card', async () => {
    const origin = 'https://merchant.example.invalid';
    const processor = 'https://processor.example.invalid';
    const checks = [];
    const { call, service, changes, audit, events, profileId, backend, available } = setup({
        checkForm: async (conn, site, kind) => {
            assert.equal(conn.debugPort, 21234);
            checks.push({ site, kind });
            return site === origin
                ? { status: 'ready', embedded: kind === 'card' }
                : { status: 'site_not_found' };
        },
    });
    const closed = [];
    backend.attachCdpGuard({ disconnectProfileSessions: (id) => closed.push(id) });
    const probe = { action: 'fill_check', reason: 'card', origin };
    const ask = { action: 'request_fill', reason: 'card', origin, clientId: 'pi' };
    assert.deepEqual((await call(probe)).structuredContent, {
        action: 'fill_check',
        profileId,
        status: 'ready',
        embedded: true,
    });
    assert.deepEqual(changes, []);
    assert.equal((await call({ ...ask, origin: processor })).isError, true);
    assert.deepEqual(service.pending(), []);
    const prior = (await call({ ...ask, clientId: 'codex', reason: 'identity' })).structuredContent;
    assert.equal(prior.status, 'pending');
    const occupied = (await call(probe)).structuredContent;
    assert.deepEqual(occupied, {
        action: 'fill_check',
        profileId,
        status: 'busy',
        reason: 'identity',
        expiresAt: prior.expiresAt,
    });
    const conflict = await call(ask);
    assert.equal(conflict.isError, true);
    assert.ok(JSON.stringify(conflict).includes('ASSISTANCE_PENDING'));
    assert.ok(!JSON.stringify(conflict).includes(prior.requestId));
    assert.equal(checks.length, 3);
    assert.deepEqual(closed, []);
    assert.equal(service.pending()[0].clientId, 'codex');
    assert.ok(service.resolve(profileId, prior.requestId, 'declined'));
    const next = (await call(ask)).structuredContent;
    assert.equal(next.status, 'pending');
    assert.deepEqual((await call(ask)).structuredContent, next);
    assert.deepEqual(closed, [profileId]);
    assert.equal(service.pending()[0].clientId, 'pi');
    assert.equal(checks.length, 4);
    assert.equal((await call({ ...ask, clientId: 'claude' })).isError, true);
    assert.equal((await call(probe)).structuredContent.status, 'busy');
    assert.equal(checks.length, 4);
    assert.throws(() => backend.assertPageAccess(profileId), { code: 'CARD_REVIEW_ACTIVE' });
    assert.doesNotThrow(() => backend.assertPageAccess(available));
    await assert.rejects(backend.resolveGuardedCdpTarget(profileId), {
        code: 'CARD_REVIEW_ACTIVE',
    });
    service.beginCard(profileId, next.requestId, origin);
    assert.equal(service.resolve(profileId, next.requestId, 'user_done'), false);
    assert.ok(service.markFilled(profileId, next.requestId, 3));
    assert.equal(service.resolve(profileId, next.requestId, 'declined'), false);
    assert.equal(service.status(profileId, next.requestId).status, 'pending');
    assert.ok(service.resolve(profileId, next.requestId, 'user_done'));
    assert.doesNotThrow(() => backend.assertPageAccess(profileId));
    assert.deepEqual(
        events.map((e) => e.action),
        [
            'assistance.requested',
            'assistance.declined',
            'assistance.requested',
            'assistance.approved',
            'assistance.filled',
            'assistance.user_done',
        ],
    );
    for (const forbidden of [origin, processor, next.requestId, prior.requestId]) {
        assert.ok(!JSON.stringify([events, audit]).includes(forbidden));
    }
});

test('card hints accept only distinct bounded positions and a complete card layout', () => {
    const args = {
        profileId: randomUUID(),
        origin: 'https://merchant.example.invalid',
        reason: 'card',
    };
    const valid = { cardNumber: [0, 1], expiry: [1, 0], cvc: [2, 0] };
    for (const action of ['fill_check', 'request_fill']) {
        const run = (cardHints, reason = 'card') =>
            validateManageProfileArgs({ ...args, action, reason, cardHints });
        for (const hints of [
            null,
            [],
            {},
            { cardNumber: [0] },
            { cardNumber: [0], month: [1] },
            { ...valid, year: [3], month: [4] },
            { ...valid, selector: 'untrusted' },
            { ...valid, cvc: valid.expiry },
            { ...valid, expiry: [] },
            { ...valid, cardholder: ['0'] },
            { ...valid, cardNumber: [0.3] },
            { ...valid, cvc: [-1] },
            { ...valid, month: [1] },
            { ...valid, cvc: [48, 0] },
            { ...valid, expiry: [1000] },
            { ...valid, expiry: Array(9).fill(0) },
            { ...valid, cvc: { value: 'untrusted' } },
        ])
            assert.throws(() => run(hints), { code: 'INVALID_INPUT' });
        assert.throws(() => run(valid, 'identity'), { code: 'INVALID_INPUT' });
        const hints = { cardNumber: [0], month: [1], year: [2], cardholder: [3] };
        assert.deepEqual(run(hints).cardHints, hints);
        const result = run(valid);
        assert.deepEqual(result.cardHints, valid);
        assert.ok(Object.isFrozen(result.cardHints.cardNumber));
    }
});

test('a reviewed card plan stays private, immutable and bound to one request', async () => {
    const cardHints = { cardNumber: [0, 0], expiry: [1, 0] };
    const checks = [];
    const { call, service, audit, events, profileId } = setup({
        checkForm: (_connection, _site, _kind, hints) => {
            checks.push(hints);
            return { status: 'ready', embedded: true, cardHints };
        },
    });
    const args = { origin: 'https://shop.example.invalid', reason: 'card', cardHints };
    const checked = await call({ ...args, action: 'fill_check' });
    const ask = { ...args, action: 'request_fill', clientId: 'pi' };
    const result = await call(ask);
    const { requestId } = result.structuredContent;
    assert.equal(result.structuredContent.status, 'pending');
    assert.deepEqual(checks, [cardHints, cardHints]);
    assert.deepEqual(service.cardHintsFor(profileId, requestId), cardHints);
    assert.equal(service.cardHintsFor(profileId, randomUUID()), undefined);
    const reordered = { expiry: [1, 0], cardNumber: [0, 0] };
    assert.equal(
        (await call({ ...ask, cardHints: reordered })).structuredContent.requestId,
        requestId,
    );
    const conflict = await call({ ...ask, cardHints: { ...cardHints, expiry: [2, 0] } });
    assert.equal(conflict.structuredContent.error.code, 'ASSISTANCE_PENDING');
    assert.equal((await call({ ...ask, cardHints: undefined })).isError, true);
    assert.ok(
        !JSON.stringify([audit, events, service.pending(), checked, result, conflict]).includes(
            'cardNumber',
        ),
    );
    assert.ok(service.resolve(profileId, requestId, 'declined'));
    assert.equal(service.cardHintsFor(profileId, requestId), undefined);
});

test('preflight and requests reject selectors, arbitrary labels and content without echoing it', async () => {
    const { call, service, audit } = setup({
        checkForm: () => {
            throw new Error('private-site-error');
        },
    });
    const secret = randomUUID();
    const args = { origin: 'https://checkout.example.invalid', reason: 'card' };
    for (const action of ['fill_check', 'request_fill']) {
        for (const extra of [
            { selector: secret },
            { keyboard: true },
            { cardNumber: secret },
            { clientId: secret },
            { grantId: secret },
            { fields: [secret] },
            { origin: args.origin + '/' + secret },
        ]) {
            const reply = await call({ action, ...args, ...extra });
            assert.ok(reply.isError);
            assert.ok(!JSON.stringify(reply).includes(secret));
        }
    }
    assert.equal(
        (await call({ action: 'fill_check', ...args })).structuredContent.status,
        'unavailable',
    );
    const result = await call({ action: 'request_fill', ...args });
    assert.ok(result.isError);
    assert.ok(!JSON.stringify([audit, result]).includes('private-site-error'));
    assert.ok(!JSON.stringify(audit).includes(secret));
    assert.deepEqual(service.pending(), []);
});

test('only known structural issues reach Pi and manual handoff has a separate argument set', async () => {
    const site = 'https://shop.example.invalid';
    const args = { origin: site, reason: 'card' };
    const marker = randomUUID();
    let issue = 'not_editable';
    const { call, service, audit, profileId } = setup({
        checkForm: () => ({ status: 'unsupported', issue, selector: marker, origin: site }),
    });
    const check = () => call({ action: 'fill_check', ...args });
    const request = () => call({ action: 'request_fill', clientId: 'pi', ...args });
    assert.deepEqual((await check()).structuredContent, {
        action: 'fill_check',
        profileId,
        status: 'unsupported',
        issue,
    });
    const refusal = (await request()).structuredContent.error;
    assert.equal(refusal.code, 'FILL_UNSUPPORTED');
    assert.deepEqual(refusal.details, { issue });
    for (issue of [marker, 'not_editable\n' + marker, { issue: marker }, ['multiple_tabs']]) {
        const probe = await check();
        const reply = await request();
        assert.deepEqual(probe.structuredContent, {
            action: 'fill_check',
            profileId,
            status: 'unsupported',
        });
        assert.equal(reply.structuredContent.error.details, undefined);
        assert.ok(!JSON.stringify([probe, reply, audit]).includes(marker));
    }
    const bad = await call({ action: 'request_assistance', ...args, clientId: 'pi' });
    assert.equal(bad.structuredContent.error.code, 'INVALID_INPUT');
    assert.deepEqual(service.pending(), []);
    const manual = await call({ action: 'request_assistance', reason: 'card' });
    assert.equal(manual.structuredContent.status, 'pending');
    assert.equal(service.pending()[0].origin, undefined);
    assert.ok(service.isProtected(profileId));
    assert.ok(service.resolve(profileId, manual.structuredContent.requestId, 'declined'));
});

test('Pi can distinguish a failed card write from approval pending without exposing browser details', async () => {
    const origin = 'https://shop.example.invalid';
    const { call, profileId, service, backend, events } = setup();
    const marker = randomUUID();
    for (const issue of ['field_not_visible', 'input_rejected', 'card_type_unverified', marker]) {
        const { requestId } = (
            await call({ action: 'request_fill', origin, reason: 'card', clientId: 'pi' })
        ).structuredContent;
        const status = async () =>
            (await call({ action: 'assistance_status', requestId })).structuredContent;
        assert.equal((await status()).uncertain, undefined);
        service.beginCard(profileId, requestId, origin);
        assert.equal((await status()).writing, true);
        service.uncertain(profileId, requestId, issue);
        const reply = await status();
        assert.equal(reply.status, 'pending');
        assert.equal(reply.uncertain, true);
        assert.equal(reply.writing, undefined);
        assert.equal(reply.filled, undefined);
        assert.equal(reply.issue, issue === marker ? 'form_changed' : issue);
        assert.equal(service.pending()[0].issue, reply.issue);
        assert.equal(events.at(-1).details.issue, reply.issue);
        assert.ok(!JSON.stringify([reply, events, service.pending()]).includes(marker));
        assert.throws(() => backend.assertPageAccess(profileId), { code: 'CARD_REVIEW_ACTIVE' });
        assert.equal(service.resolve(profileId, requestId, 'declined'), false);
        assert.ok(service.resolve(profileId, requestId, 'user_done'));
    }
});

test('expired or extension requests cannot authorize an automatic handback', () => {
    for (const source of ['agent', 'extension']) {
        const { service, profileId, advance } = setup();
        const origin = 'https://merchant.example.invalid';
        const { requestId } = service.request(profileId, 'card', { origin, source });
        service.beginCard(profileId, requestId, origin);
        if (source === 'agent') advance(600001);
        service.markFilled(profileId, requestId, 3, true);
        assert.ok(service.isProtected(profileId));
        assert.equal(service.status(profileId, requestId).resumedAfterFill, undefined);
        assert.ok(service.resolve(profileId, requestId, 'user_done'));
    }
});

test('an expired card write cannot reopen page access, replay or claim user confirmation', async () => {
    const { call, service, events, profileId, advance, backend } = setup();
    const origin = 'https://merchant.example.invalid';
    const args = { action: 'request_fill', reason: 'card', origin, clientId: 'pi' };
    const first = (await call(args)).structuredContent;
    advance(600001);
    assert.equal(service.status(profileId, first.requestId).status, 'expired');
    assert.equal(service.isProtected(profileId), false);
    const next = (await call(args)).structuredContent;
    assert.equal(service.beginCard(profileId, next.requestId, origin), next.requestId);
    assert.ok(service.markFilled(profileId, next.requestId, 4));
    advance(600001);
    assert.equal(service.status(profileId, next.requestId).status, 'expired');
    assert.equal(service.pending()[0].expired, true);
    assert.throws(() => backend.assertPageAccess(profileId), { code: 'CARD_REVIEW_ACTIVE' });
    assert.equal((await call(args)).isError, true);
    assert.equal(service.resolve(profileId, next.requestId, 'declined'), false);
    assert.ok(service.resolve(profileId, next.requestId, 'user_done'));
    assert.equal(service.status(profileId, next.requestId).status, 'expired');
    assert.equal(service.isProtected(profileId), false);
    assert.equal(events.filter((e) => e.action === 'assistance.expired').length, 2);
    assert.equal(events.at(-1).action, 'assistance.released');
});

test('a late desktop decision survives the next poll without extending access to the form', async () => {
    const { request, service, profileId, advance } = setup();
    const { requestId } = await request('blocked');
    advance(599999);
    assert.ok(service.resolve(profileId, requestId, 'user_done'));
    advance(2000);
    assert.equal(service.status(profileId, requestId).status, 'user_done');
    assert.equal(service.isPending(profileId), false);
    assert.equal(service.resolve(profileId, requestId, 'declined'), false);
    advance(600001);
    assert.deepEqual(service.status(profileId, requestId), { status: 'expired' });
    const next = await request('identity');
    const old = service.status(profileId, requestId);
    assert.deepEqual(old, { status: 'expired', profileBusy: true });
    assert.ok(!JSON.stringify(old).includes(next.requestId));
    assert.ok(service.resolve(profileId, next.requestId, 'declined'));
});
