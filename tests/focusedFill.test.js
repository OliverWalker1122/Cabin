import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { validateManageProfileArgs } from '../electron/domain/automationPolicy.js';
import { ProfileAssistance } from '../electron/services/profileAssistance.js';
import { DesktopFill } from '../electron/services/desktopFill.js';

const origin = 'https://merchant.example.invalid';
const number = '{{CABIN:CARD_NUM}}';
const expiry = '{{CABIN:CARD_EXP}}';
const month = '{{CABIN:CARD_EXP_M}}';
const year = '{{CABIN:CARD_EXP_Y}}';
const code = '{{CABIN:CARD_CVC}}';

test('form remains the default and focused accepts only exact placeholders', () => {
    const profileId = randomUUID();
    const ask = { action: 'request_fill', profileId, origin, reason: 'card' };
    assert.deepEqual(validateManageProfileArgs({ ...ask, fillMode: 'form' }), ask);
    const start = { ...ask, fillMode: 'focused', placeholder: number };
    assert.deepEqual(validateManageProfileArgs(start), start);
    const step = { action: 'fill_field', profileId, requestId: randomUUID(), placeholder: expiry };
    assert.deepEqual(validateManageProfileArgs(step), step);
    for (const bad of [
        { ...ask, placeholder: number },
        { ...ask, fillMode: 'unknown' },
        { ...start, reason: 'identity' },
        { ...start, origin: 'http://127.0.0.1:8080' },
        { ...start, cardHints: {} },
        { ...start, placeholder: code },
        { ...start, resumeAfterFill: true },
        { ...step, origin },
        { ...step, placeholder: number },
        { ...step, placeholder: '__proto__' },
        { ...step, placeholder: expiry + ' ' },
        { ...step, selector: 'input' },
        { ...step, value: 'synthetic' },
        { ...step, action: 'cancel_fill' },
        { ...step, action: 'assistance_status' },
    ])
        assert.throws(() => validateManageProfileArgs(bad), { code: 'INVALID_INPUT' });
});

async function fixture(
    t,
    { fields = ['cardNumber', 'expiry'], withCode = true, approve = true } = {},
) {
    const profileId = randomUUID();
    let time = 0;
    const now = () => time;
    const events = [];
    const assistance = new ProfileAssistance({
        now,
        onChange: () => {},
        onAudit: (event) => events.push(event),
    });
    assistance.setCardMode('focused');
    const info = { origin, source: 'agent', clientId: 'pi', fillMode: 'focused' };
    const { requestId } = assistance.request(profileId, 'card', info);
    const state = { closed: 0, port: 1234, reads: [], writes: [] };
    const getConnection = async () => ({ debugPort: state.port });
    const item = {
        kind: 'card',
        present: ['cardNumber', 'expiry'],
        obtain(keys) {
            state.reads.push(...keys);
            return { [keys[0]]: 'synthetic' };
        },
        sealCode: (value) => (value === '000' ? 'wrapped' : null),
        obtainCode(wrapped) {
            assert.equal(wrapped, 'wrapped');
            state.reads.push('cvc');
            return { cvc: '000' };
        },
    };
    const form = {
        preview: { fields: item.present, cvc: true, expiryFormat: '' },
        apply: async (obtain) => {
            assert.deepEqual(Object.keys(obtain()), ['cardNumber']);
            return true;
        },
        writeFocused: async (role, obtain, authorized) => {
            if (state.delay) await state.delay;
            if (!authorized()) return false;
            if (state.fail) throw new Error('untrusted detail');
            const values = obtain();
            assert.deepEqual(Object.keys(values), [role === 'cvc' ? 'cvc' : 'expiry']);
            state.writes.push(role);
            return true;
        },
        close: () => state.closed++,
    };
    const desktop = new DesktopFill({
        assistance,
        getConnection,
        now,
        prepare: async (...args) => {
            assert.equal(args[4], 'focused');
            return form;
        },
    });
    t.after(() => assistance.prune(() => []));
    const preview = await desktop.preview(
        { beginDesktopFill: () => item },
        { profileId, requestId, itemId: randomUUID(), origin },
        () => true,
    );
    assert.equal(preview.fillMode, 'focused');
    assert.equal(state.reads.length, 0);
    const confirm = () =>
        desktop.confirm(
            {
                ticket: preview.ticket,
                fields,
                resumeAfterFill: approve,
                cvc: withCode ? '000' : '',
            },
            () => true,
        );
    if (approve) assert.deepEqual(await confirm(), { filled: 1 });
    else await assert.rejects(confirm(), { code: 'invalid_scope' });
    const run = (placeholder, overrides) =>
        desktop.focusedFill.run({
            action: 'fill_field',
            profileId,
            requestId,
            placeholder,
            ...overrides,
        });
    return {
        profileId,
        requestId,
        desktop,
        state,
        run,
        events,
        assistance,
        status: () => assistance.status(profileId, requestId),
        advance: (ms) => (time += ms),
    };
}

test('desktop can withhold step access or authorize only the number', async (t) => {
    const denied = await fixture(t, { approve: false });
    assert.deepEqual(denied.state.reads, []);
    assert.ok(denied.assistance.isProtected(denied.profileId));
    const first = await fixture(t, { fields: ['cardNumber'], withCode: false });
    assert.equal(first.status().status, 'user_done');
    assert.deepEqual(first.status().remaining, []);
    assert.equal(first.state.closed, 1);
    await assert.rejects(first.run(expiry), { code: 'FOCUSED_FILL_INACTIVE' });
});

test('focused fields are scope-bound, individually consumed and share one expiry choice', async (t) => {
    const { status, run, state, profileId, assistance, events } = await fixture(t);
    assert.deepEqual(state.reads, ['cardNumber']);
    assert.equal(status().status, 'user_done');
    assert.ok(assistance.isPending(profileId));
    assert.equal(assistance.isProtected(profileId), false);
    assert.throws(() => assistance.setCardMode('form'), { code: 'card_mode_busy' });
    assert.throws(() => assistance.request(profileId, 'card', { origin, source: 'agent' }), {
        code: 'ASSISTANCE_PENDING',
    });
    await assert.rejects(run(code, { profileId: randomUUID() }), { code: 'FOCUSED_FILL_INACTIVE' });
    await assert.rejects(run(code, { requestId: randomUUID() }), { code: 'FOCUSED_FILL_INACTIVE' });
    assert.deepEqual((await run(year)).remaining, [month, code]);
    await assert.rejects(run(expiry), { code: 'FOCUSED_FIELD_UNAVAILABLE' });
    await assert.rejects(run(year), { code: 'FOCUSED_FIELD_UNAVAILABLE' });
    assert.equal((await run(code)).filled, 2);
    assert.equal((await run(month)).filled, 3);
    assert.deepEqual(status().remaining, []);
    assert.deepEqual(state.writes, ['year', 'cvc', 'month']);
    assert.equal(state.closed, 1);
    assert.equal(assistance.isPending(profileId), false);
    assert.doesNotMatch(JSON.stringify([events, status()]), /wrapped|synthetic|"000"/);
});

test('cancellation, timeout, vault lock, profile close and desktop stop revoke the private session', async (t) => {
    for (const why of ['cancel', 'expire', 'lock', 'prune', 'stop']) {
        const { run, status, advance, profileId, requestId, desktop, assistance, state } =
            await fixture(t);
        if (why === 'expire') {
            advance(119999);
            assert.equal((await run(month)).expiresAt, 120000);
            advance(1);
            assert.equal(status().status, 'expired');
        }
        if (why === 'cancel') await run(undefined, { action: 'cancel_fill' });
        if (why === 'lock') desktop.focusedFill.revokeAll();
        if (why === 'prune') assistance.prune(() => []);
        if (why === 'stop') assert.ok(assistance.resolve(profileId, requestId, 'declined'));
        await assert.rejects(run(code), { code: 'FOCUSED_FILL_INACTIVE' });
        assert.equal(state.closed, 1);
        assert.ok(!state.reads.includes('cvc'));
    }
});

test('concurrent or cancelled work cannot redeem another field', async (t) => {
    const { run, state } = await fixture(t);
    let release;
    state.delay = new Promise((resolve) => (release = resolve));
    const first = run(expiry);
    await assert.rejects(run(code), { code: 'FOCUSED_FIELD_UNAVAILABLE' });
    await run(undefined, { action: 'cancel_fill' });
    release();
    await assert.rejects(first, { code: 'FOCUSED_FILL_STOPPED' });
    assert.deepEqual(state.reads, ['cardNumber']);
});

test('changed connection and interrupted writes restore the hold with a fixed error', async (t) => {
    for (const mutation of [{ fail: true }, { port: 4567 }]) {
        const { run, status, profileId, assistance, state, events } = await fixture(t);
        Object.assign(state, mutation);
        await assert.rejects(run(expiry), { code: 'FOCUSED_FILL_STOPPED' });
        assert.deepEqual(state.reads, ['cardNumber']);
        assert.equal(status().uncertain, true);
        assert.equal(status().remaining, undefined);
        assert.equal(status().resumedAfterFill, undefined);
        assert.ok(assistance.isProtected(profileId));
        assert.doesNotMatch(JSON.stringify([status(), events]), /untrusted detail/);
        assert.equal(state.closed, 1);
    }
});
