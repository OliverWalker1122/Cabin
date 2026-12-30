import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DesktopFill } from '../electron/services/desktopFill.js';
import { ProfileAssistance } from '../electron/services/profileAssistance.js';
import { createInlineSuggestions } from '../electron/services/inlineSuggestions.js';
import { connectSuggestionWorker } from '../electron/drivers/suggestionWorker.js';
import { registerVaultIpc } from '../electron/ipc/vaultIpc.js';
import { cardNetwork } from '../electron/drivers/cardType.js';

test('card type resolves supported networks locally and rejects ambiguous ranges', () => {
    const fixture = (start, length = 16) => start.padEnd(length, '0');
    for (const prefix of ['51', '55', '2221', '2720'])
        assert.equal(cardNetwork(fixture(prefix)), 'mastercard');
    for (const prefix of ['34', '37']) assert.equal(cardNetwork(fixture(prefix, 15)), 'amex');
    assert.equal(cardNetwork(fixture('42')), 'visa');
    assert.equal(cardNetwork(fixture('42', 19)), 'visa');
    for (const prefix of ['50', '56', '2220', '2721', '37', '401178', '493698', '62', '45xx'])
        assert.equal(cardNetwork(fixture(prefix)), null);
    assert.equal(cardNetwork(null), null);
});

const origin = 'https://shop.example.invalid';
const lab = 'http://127.0.0.1:4567';
function scenario(t, { sandbox = false, kind = 'card', withRequest = true } = {}) {
    let time = 123456;
    const now = () => time;
    const profileId = randomUUID();
    const itemId = randomUUID();
    const assistance = new ProfileAssistance({ now, onChange: () => {} });
    const state = {
        port: 1234,
        focused: true,
        connected: true,
        close: 0,
        obtained: 0,
        valid: true,
        fields: [],
        saved: false,
    };
    const item = {
        sandbox,
        kind,
        hasCode: kind === 'card',
        present: kind === 'card' ? ['cardNumber', 'expiry', 'city'] : ['fullName', 'email'],
        obtain(keys, saved) {
            state.obtained++;
            state.saved = saved;
            return Object.fromEntries(keys.map((field) => [field, 'fake']));
        },
    };
    const provider = {
        beginDesktopFill: (id) => {
            assert.equal(id, itemId);
            return item;
        },
    };
    const input = { profileId, itemId, origin: sandbox ? lab : origin };
    if (withRequest)
        input.requestId = assistance.request(profileId, kind, {
            origin: input.origin,
            source: 'agent',
        }).requestId;
    const service = new DesktopFill({
        now,
        assistance,
        getConnection: async () => (state.connected ? { debugPort: state.port } : null),
        list: async () => [
            origin,
            lab,
            'http://bad.invalid',
            'https://shop.example.invalid/private',
            'https://localhost',
        ],
        prepare: async () => ({
            preview: {
                fields: item.present,
                ...(state.frameOrigins ? { frameOrigins: state.frameOrigins } : {}),
                cvc: kind === 'card',
                expiryFormat: kind === 'card' ? 'MM/YY' : '',
            },
            apply: async (obtain, _authorized, keyboard) => {
                state.keyboard = keyboard;
                if (!state.valid) return false;
                if (state.delay) await state.delay;
                state.fields = Object.keys(obtain());
                if (state.blurAfterWrite) state.focused = false;
                if (state.uncertain) throw new Error('delivery interrupted');
                return true;
            },
            close: () => {
                state.close++;
            },
        }),
    });
    t.after(() => {
        service.cancel();
        assistance.prune(() => []);
    });
    const focused = () => state.focused;
    const preview = (overrides) => service.preview(provider, { ...input, ...overrides }, focused);
    const confirm = (ticket, opts = {}) =>
        service.confirm({ ticket, fields: [item.present[0]], ...opts }, focused);
    return {
        service,
        preview,
        confirm,
        input,
        provider,
        item,
        state,
        assistance,
        advance: (ms) => {
            time += ms;
        },
    };
}

test('desktop fill selects only reviewed fields, consumes the preview, and keeps the user in control', async (t) => {
    const { service, provider, input, preview, confirm, state, assistance } = scenario(t);
    assert.deepEqual(await service.sites(provider, input), [origin]);
    await assert.rejects(preview({ origin: lab }), { code: 'invalid_scope' });
    await assert.rejects(preview({ origin: 'https://wrong.example.invalid' }), {
        code: 'request_expired',
    });
    const info = await preview();
    assert.deepEqual(Object.keys(info).sort(), [
        'cvc',
        'expiresAt',
        'expiryFormat',
        'fields',
        'origin',
        'ticket',
    ]);
    assert.equal(state.obtained, 0);
    assert.deepEqual(await confirm(info.ticket, { useSavedCode: true }), { filled: 2 });
    assert.equal(state.saved, true);
    assert.deepEqual(state.fields, ['cardNumber']);
    assert.equal(state.close, 1);
    assert.ok(assistance.isPending(input.profileId));
    await assert.rejects(confirm(info.ticket), { code: 'form_changed' });
    await assert.rejects(preview(), { code: 'request_expired' });
    assert.equal(state.obtained, 1);
});

test('only explicit desktop approval can return an agent after verified card input', async (t) => {
    const { preview, confirm, assistance, input } = scenario(t);
    const { ticket } = await preview();
    assert.ok(assistance.isProtected(input.profileId));
    await confirm(ticket, { resumeAfterFill: true });
    const result = assistance.status(input.profileId, input.requestId);
    assert.equal(result.status, 'user_done');
    assert.equal(result.resumedAfterFill, true);
    assert.equal(assistance.isProtected(input.profileId), false);
    assert.equal(assistance.pending().length, 0);
    await assert.rejects(confirm(ticket, { resumeAfterFill: true }), { code: 'form_changed' });
});

test('resuming after fill fails closed outside the approved card request', async (t) => {
    for (const [options, overrides] of [
        [{ withRequest: false }, {}],
        [{ sandbox: true }, {}],
        [{ kind: 'identity' }, {}],
        [{}, { fields: ['expiry'] }],
        [{}, { resumeAfterFill: 1 }],
    ]) {
        const { preview, confirm, state } = scenario(t, options);
        const { ticket } = await preview();
        await assert.rejects(confirm(ticket, { resumeAfterFill: true, ...overrides }), {
            code: 'invalid_scope',
        });
        assert.equal(state.obtained, 0);
    }
    const { preview, confirm, state, assistance, input } = scenario(t);
    const { ticket } = await preview();
    state.uncertain = true;
    await assert.rejects(confirm(ticket, { resumeAfterFill: true }), { code: 'form_changed' });
    const result = assistance.status(input.profileId, input.requestId);
    assert.equal(result.status, 'pending');
    assert.equal(result.uncertain, true);
    assert.equal(result.resumedAfterFill, undefined);
    assert.ok(assistance.isProtected(input.profileId));
});

test('loss of desktop focus before verification keeps a successful fill paused', async (t) => {
    const { preview, confirm, state, assistance, input } = scenario(t);
    const { ticket } = await preview();
    state.blurAfterWrite = true;
    await confirm(ticket, { resumeAfterFill: true });
    const result = assistance.status(input.profileId, input.requestId);
    assert.equal(result.status, 'pending');
    assert.equal(result.filled, 1);
    assert.equal(result.resumedAfterFill, undefined);
    assert.ok(assistance.isProtected(input.profileId));
});

test('keyboard input is a desktop-only, per-confirmation card option', async (t) => {
    for (const [kind, keyboard, valid] of [
        ['card', undefined, true],
        ['card', true, true],
        ['card', 1, false],
        ['card', 'true', false],
        ['identity', true, false],
    ]) {
        const { preview, confirm, state } = scenario(t, { kind });
        const { ticket } = await preview({ keyboard: true });
        if (valid) {
            await confirm(ticket, { keyboard });
            assert.equal(state.keyboard, keyboard === true);
        } else {
            await assert.rejects(confirm(ticket, { keyboard }), { code: 'invalid_scope' });
            assert.equal(state.obtained, 0);
        }
    }
});

test('test cards cannot target outside the lab and the lab will only accept dummy codes', async (t) => {
    const { service, provider, input, preview, confirm, state } = scenario(t, { sandbox: true });
    assert.deepEqual(await service.sites(provider, input), [lab]);
    await assert.rejects(preview({ origin }), { code: 'invalid_scope' });
    for (const cvc of ['abc', '00', '00000', '111', 123]) {
        const { ticket } = await preview();
        await assert.rejects(confirm(ticket, { cvc }), { code: 'invalid_cvc' });
    }
    assert.equal(state.obtained, 0);
    const { ticket } = await preview();
    assert.deepEqual(await confirm(ticket, { cvc: '0000' }), { filled: 2 });
    assert.deepEqual(state.fields, ['cardNumber', 'cvc']);
});

test('desktop preview only exposes fixed structural refusal codes', async (t) => {
    const { preview, service, state } = scenario(t);
    for (const issue of [
        'multiple_tabs',
        'not_editable',
        'cross_origin_action',
        'untrusted text',
    ]) {
        service.prepare = async () => {
            throw Object.assign(new Error('private page data'), { issue });
        };
        await assert.rejects(preview(), {
            code: issue === 'untrusted text' ? 'form_unavailable' : issue,
        });
    }
    assert.equal(state.obtained, 0);
});

test('foreground approval cannot be replayed, redirected or extended to other fields', async (t) => {
    for (const change of [
        { fields: [] },
        { fields: ['cardNumber', 'cardNumber'] },
        { fields: ['other'] },
        { fields: ['expiry'], cvc: '000' },
        { useSavedCode: true, cvc: '000' },
        { useSavedCode: 1 },
    ]) {
        const { state, preview, confirm } = scenario(t);
        const { ticket } = await preview();
        await assert.rejects(confirm(ticket, change));
        await assert.rejects(confirm(ticket));
        assert.equal(state.obtained, 0);
    }
    const { state, preview, confirm } = scenario(t, { kind: 'identity' });
    const { ticket } = await preview();
    await assert.rejects(confirm(ticket, { cvc: '000' }), { code: 'invalid_cvc' });
    assert.equal(state.obtained, 0);
});

test('approval is bound to a live request, current document, connection, focus and time', async (t) => {
    for (const action of [
        'decline',
        'expired',
        'port',
        'stale',
        'focus',
        'offline',
        'replaced',
        'cancel',
    ]) {
        const { preview, confirm, state, input, advance, assistance, service } = scenario(t);
        const { ticket } = await preview();
        if (action === 'decline') assistance.resolve(input.profileId, input.requestId, 'declined');
        if (action === 'expired') advance(90_001);
        if (action === 'port') state.port++;
        if (action === 'stale') state.valid = false;
        if (action === 'focus') state.focused = false;
        if (action === 'offline') state.connected = false;
        if (action === 'replaced') await preview();
        if (action === 'cancel') service.cancel(ticket);
        await assert.rejects(confirm(ticket));
        assert.equal(state.obtained, 0);
        assert.equal(state.close, 1);
    }
    const { preview, confirm, state, service } = scenario(t);
    const { ticket } = await preview();
    let allow;
    state.delay = new Promise((resolve) => {
        allow = resolve;
    });
    const pending = confirm(ticket);
    await Promise.resolve();
    service.cancel();
    allow();
    await assert.rejects(pending, { code: 'form_changed' });
    assert.equal(state.obtained, 0);
});

test('desktop IPC refuses background and child frames and drops all untrusted page error text', async () => {
    const rendererUrl = 'file:///app/index.html';
    const senderFrame = { url: rendererUrl };
    const sender = { mainFrame: senderFrame };
    const event = { sender, senderFrame };
    let active = false,
        invoke;
    const win = { isFocused: () => active, isDestroyed: () => false, webContents: sender };
    registerVaultIpc({
        ipcMain: {
            handle: (_, cb) => {
                invoke = cb;
            },
        },
        rendererUrl,
        getMainWindow: () => win,
        registry: { get: () => ({}) },
        desktopFill: {
            preview: async () => {
                throw new Error('raw data');
            },
        },
    });
    for (const action of [
        'previewFill',
        'pickPosition',
        'fillSites',
        'confirmFill',
        'revealCode',
    ]) {
        assert.equal((await invoke(event, action, {})).code, 'forbidden');
        assert.equal(
            (await invoke({ ...event, senderFrame: { url: rendererUrl } }, action, {})).code,
            'forbidden',
        );
    }
    active = true;
    assert.equal((await invoke(event, 'previewFill', {})).code, 'form_unavailable');
});

test('extension only receives short-lived handles, labels and suffixes and never approves a fill', (t) => {
    const { input, assistance, advance } = scenario(t, { withRequest: false });
    let enabled = true,
        locked = false,
        clock = 0,
        focused = 0;
    const { handle, clear } = createInlineSuggestions({
        local: {
            status: () =>
                locked
                    ? { state: 'locked', items: [] }
                    : {
                          state: 'unlocked',
                          items: [
                              {
                                  id: input.itemId,
                                  title: 'Example',
                                  kind: 'card',
                                  last4: '0000',
                                  fields: { secret: 'not shared' },
                                  localCode: 'never',
                              },
                              { id: randomUUID(), kind: 'identity', title: 'Hidden' },
                              { id: randomUUID(), kind: 'card', sandbox: true, title: 'Lab' },
                          ],
                      },
        },
        assistance,
        enabled: () => enabled,
        focus: () => focused++,
        now: () => clock,
    });
    const data = { origin, documentId: randomUUID(), kind: 'card' };
    const msg = (action, extra = {}, profile = input.profileId) =>
        handle(profile, { action, ...data, ...extra });
    for (const extra of [
        { origin: 'https://bad.invalid/data' },
        { kind: 'login' },
        { documentId: '' },
    ])
        assert.equal(msg('list', extra), null);
    enabled = false;
    assert.equal(msg('list'), null);
    enabled = true;
    const list = msg('list');
    assert.equal(list.candidates.length, 1);
    const [entry] = list.candidates;
    assert.deepEqual(Object.keys(entry).sort(), ['handle', 'last4', 'title']);
    const select = { handle: entry.handle };
    assert.equal(msg('select', select, randomUUID()), null);
    assert.equal(msg('select', { ...select, documentId: randomUUID() }), null);
    assert.equal(msg('select', { ...select, origin: 'https://another.invalid' }), null);
    assert.equal(msg('select', { ...select, kind: 'identity' }), null);
    clock += 46_000;
    assert.equal(msg('select', select), null);
    const short = { handle: msg('list').candidates[0].handle };
    clear();
    assert.equal(msg('select', short), null);
    const chosen = { handle: msg('list').candidates[0].handle };
    assert.deepEqual(msg('select', chosen), { accepted: true });
    assert.equal(focused, 1);
    const [request] = assistance.pending();
    assert.equal(request.selectedItem, input.itemId);
    assert.equal(request.source, 'extension');
    assert.ok(
        !assistance.matchesFill(input.profileId, request.requestId, origin, 'card', randomUUID()),
    );
    assert.ok(
        assistance.matchesFill(input.profileId, request.requestId, origin, 'card', input.itemId),
    );
    assert.equal(assistance.status(input.profileId, request.requestId).status, 'pending');
    assistance.resolve(input.profileId, request.requestId, 'declined');
    assert.equal(msg('select', chosen), null);
    locked = true;
    const lockedList = msg('list');
    assert.equal(lockedList.locked, true);
    assert.deepEqual(Object.keys(lockedList.candidates[0]), ['handle']);
    advance(1000);
});

test('one focus reads only one consent flag and disabling clears existing candidate handles', () => {
    let reads = 0,
        enabled = true;
    const { handle } = createInlineSuggestions({
        local: {
            status: () => ({
                state: 'unlocked',
                items: Array.from({ length: 16 }, () => ({
                    kind: 'identity',
                    id: randomUUID(),
                    title: 'Sample',
                })),
            }),
        },
        assistance: {
            isPending: () => false,
            request: () => {
                throw new Error('stale selection');
            },
        },
        enabled: () => {
            reads++;
            return enabled;
        },
        focus: () => assert.fail('No focus allowed'),
    });
    const profile = randomUUID();
    const input = { action: 'list', documentId: randomUUID(), kind: 'identity', origin };
    const [first] = handle(profile, input).candidates;
    assert.equal(handle(profile, input).candidates.length, 12);
    assert.equal(reads, 2);
    enabled = false;
    assert.equal(handle(profile, input), null);
    enabled = true;
    assert.equal(handle(profile, { ...input, action: 'select', handle: first.handle }), null);
    assert.equal(reads, 4);
});

test('suggestion pipe accepts only the installed service worker in its own session', () => {
    const id = 'a'.repeat(32);
    const commands = [],
        calls = [];
    const send = (method, params, sessionId) => commands.push({ method, params, sessionId });
    const receiver = connectSuggestionWorker(id, send, (msg) => {
        calls.push(msg.id);
        return null;
    });
    const info = {
        type: 'service_worker',
        url: 'chrome-extension://' + id + '/worker.js',
        targetId: 'worker',
    };
    for (const bad of [
        { type: 'page' },
        { url: 'chrome-extension://' + 'b'.repeat(32) + '/worker.js' },
        { url: 'https://shop.example.invalid/worker.js' },
    ])
        receiver({ method: 'Target.targetCreated', params: { targetInfo: { ...info, ...bad } } });
    assert.equal(commands.length, 1);
    receiver({ method: 'Target.targetCreated', params: { targetInfo: info } });
    assert.equal(commands[1].method, 'Target.attachToTarget');
    receiver({ id: 2, result: { sessionId: 'installed' } });
    assert.equal(commands[2].method, 'Runtime.addBinding');
    const event = {
        method: 'Runtime.bindingCalled',
        params: { name: 'cabinSuggest', payload: '{"id":7}' },
    };
    receiver({ ...event, sessionId: 'other' });
    assert.equal(calls.length, 0);
    receiver({ ...event, sessionId: 'installed' });
    assert.deepEqual(calls, [7]);
    assert.equal(commands[3].sessionId, 'installed');
    receiver({ method: 'Target.detachedFromTarget', params: { sessionId: 'installed' } });
    receiver({ ...event, sessionId: 'installed' });
    assert.deepEqual(calls, [7]);
});

test('local position selection cannot override an agent request or bypass confirmation', async (t) => {
    const positions = { cardNumber: [0], expiry: [1] };
    const requested = scenario(t);
    await assert.rejects(requested.preview({ positions }), { code: 'invalid_scope' });
    await assert.rejects(requested.service.pickPosition(requested.provider, requested.input), {
        code: 'invalid_scope',
    });
    const { service, preview, confirm, state, input, assistance } = scenario(t, {
        withRequest: false,
    });
    const prepare = service.prepare;
    service.prepare = async (...args) => {
        assert.deepEqual(args[3], positions);
        const form = await prepare(...args);
        form.preview.positions = positions;
        return form;
    };
    await assert.rejects(preview({ positions: { cardNumber: [0] } }), { code: 'unverified_field' });
    await assert.rejects(confirm((await preview({ positions })).ticket), { code: 'invalid_scope' });
    assert.equal(state.obtained, 0);
    const approved = await preview({ positions });
    assert.deepEqual(approved.positions, positions);
    assert.deepEqual(await confirm(approved.ticket, { approvePositions: true }), { filled: 1 });
    assert.equal(state.obtained, 1);
    assert.ok(assistance.isProtected(input.profileId));
});

test('the desktop binds a separate one-shot approval to the embedded recipient', async (t) => {
    const { preview, confirm, state, input, assistance } = scenario(t);
    const site = 'https://payments.example.invalid';
    state.frameOrigins = ['https://merchant.example.invalid', site];
    const frame = await preview();
    assert.deepEqual(frame.frameOrigins, state.frameOrigins);
    await assert.rejects(confirm(frame.ticket), { code: 'invalid_scope' });
    assert.equal(state.obtained, 0);
    await assert.rejects(confirm(frame.ticket, { approveFrame: true }), { code: 'form_changed' });
    for (const invalid of [
        ['http://insecure.invalid'],
        [site + '/private'],
        [lab],
        ['https://localhost'],
        ['https://user@payments.example.invalid'],
    ]) {
        state.frameOrigins = invalid;
        await assert.rejects(preview(), { code: 'invalid_scope' });
    }
    state.frameOrigins = [site];
    assert.deepEqual(await confirm((await preview()).ticket, { approveFrame: true }), {
        filled: 1,
    });
    assert.equal(state.obtained, 1);
    assert.equal(assistance.isProtected(input.profileId), true);
    const identity = scenario(t, { kind: 'identity' });
    identity.state.frameOrigins = [site];
    await assert.rejects(identity.preview(), { code: 'invalid_scope' });
});

test('desktop-only and interrupted writes hold the original profile until reviewed', async (t) => {
    for (const uncertain of [true, false]) {
        const { preview, confirm, state, input, assistance } = scenario(t, { withRequest: false });
        state.uncertain = uncertain;
        const pending = confirm((await preview()).ticket);
        if (uncertain) await assert.rejects(pending, { code: 'form_changed' });
        else assert.deepEqual(await pending, { filled: 1 });
        assert.ok(assistance.isProtected(input.profileId));
        const [entry] = assistance.pending();
        assert.equal(entry.source, 'desktop');
        assert.equal(!!entry.uncertain, uncertain);
        assert.equal(entry.filled, uncertain ? undefined : 1);
        await assert.rejects(preview(), { code: 'request_busy' });
        assert.equal(state.obtained, 1);
        assert.ok(assistance.resolve(input.profileId, entry.requestId, 'user_done'));
        assert.equal(assistance.isProtected(input.profileId), false);
    }
});
