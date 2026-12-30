import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { upsertItem, summarizeItem, VAULT_IDLE_MS } from '../electron/domain/vaultPolicy.js';
import { VaultRepository, createDeviceKeyStore } from '../electron/repositories/vaultRepository.js';
import { createVaultRegistry, LocalVaultProvider } from '../electron/services/vaultService.js';
import { registerVaultIpc } from '../electron/ipc/vaultIpc.js';
import { createIdentityBroker } from '../electron/services/identityBroker.js';
import { createArchiveFiles } from '../electron/drivers/vaultArchiveFiles.js';

// Deliberately synthetic. Use the published payment test pattern, never a real account.
const passphrase = randomUUID();
const number = '42'.repeat(8);
const card = {
    kind: 'card',
    title: 'Fixture card',
    fields: { cardholder: 'Test Person', cardNumber: number, expiry: '12/99', city: 'Sample city' },
};
const login = {
    kind: 'login',
    title: 'Test login',
    fields: {
        username: 'user@example.invalid',
        password: randomUUID(),
        website: 'https://example.invalid',
    },
};
const identity = {
    kind: 'identity',
    title: 'Example identity',
    fields: { fullName: 'Test Person', email: 'user@example.invalid', phone: '+1 202 555 0101' },
};

function harness(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cabin-vault-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const repository = new VaultRepository(dir);
    const safeStorage = {
        isEncryptionAvailable: () => true,
        getSelectedStorageBackend: () => 'gnome_libsecret',
        encryptString: (str) => Buffer.from(str).reverse(),
        decryptString: (buf) => buf.reverse().toString('utf8'),
    };
    const keyStore = createDeviceKeyStore(safeStorage, 'linux');
    let time = Date.now();
    let locks = 0;
    const create = () =>
        new LocalVaultProvider({
            repository,
            keyStore,
            now: () => time,
            onLock: () => locks++,
        });
    const local = create();
    t.after(() => local.lock());
    return {
        local,
        repository,
        safeStorage,
        create,
        advance: (ms) => {
            time += ms;
        },
        lockCount: () => locks,
    };
}

test('focused one-time code stays wrapped, off disk and bound to the unlocked revision', async (t) => {
    const { local, repository } = harness(t);
    await local.unlock(passphrase, true);
    const id = local.save(card).items[0].id;
    const item = local.beginDesktopFill(id);
    const before = repository.read();
    const wrapped = item.sealCode('000');
    assert.notEqual(wrapped,'000');
    assert.deepEqual(item.obtainCode(wrapped), {cvc:'000'});
    assert.deepEqual(repository.read(),before);
    assert.throws(()=>item.obtainCode(),{code:'invalid_cvc'});
    assert.throws(()=>item.sealCode('invalid'),{code:'invalid_cvc'});
    local.save({id,kind:'card',title:'Edited',fields:{}});
    assert.throws(()=>item.obtainCode(wrapped),{code:'vault_changed'});
    const next = local.beginDesktopFill(id);
    local.lock();
    assert.throws(()=>next.obtainCode(wrapped),{code:'vault_changed'});
});

test('vault accepts only known fields and validates card numbers and expiry', () => {
    const date = new Date(2030, 5, 30);
    const make = (fields) =>
        upsertItem([], { ...card, fields: { ...card.fields, ...fields } }, date);
    assert.equal(make({ expiry: '6/30' })[0].fields.expiry, '06/2030');
    for (const expiry of ['5/30', '01/2029', '0/31', '13/31', '12-31']) {
        assert.throws(() => make({ expiry }));
    }
    for (const cardNumber of ['0'.repeat(16), '123', number.slice(1), number.slice(0, -1) + '5']) {
        assert.throws(() => make({ cardNumber }));
    }
    for (const key of ['cvv', 'cvc', 'securityCode', 'pin', '__proto__', 'notes']) {
        assert.throws(() => make({ [key]: 'dummy' }), { code: 'invalid_entry' });
    }
    assert.throws(() => upsertItem([], { ...card, title: number }), { field: 'title' });
    assert.throws(() =>
        upsertItem([], { ...identity, fields: { fullName: 'Test', email: 'bad' } }),
    );
    assert.throws(() =>
        upsertItem([], { ...login, fields: { ...login.fields, website: 'file:///x' } }),
    );
    const [item] = make({ cardNumber: number.match(/.{4}/g).join(' ') });
    assert.equal(summarizeItem(item).last4, number.slice(-4));
    assert.throws(() => upsertItem([item], { ...login, id: item.id }));
    assert.throws(() => upsertItem([], { ...card, id: item.id }));
});

test('vault stores only ciphertext, masks entries and preserves unchanged fields after restart', async (t) => {
    const { local, repository, create, advance, lockCount } = harness(t);
    assert.deepEqual(local.status(), { state: 'empty', items: [] });
    await assert.rejects(local.unlock('short', true), { code: 'weak_passphrase' });
    assert.equal(repository.read(), null);
    await local.unlock(passphrase, true);
    const start = repository.read();
    local.save(identity);
    local.save(login);
    const { items } = local.save(card);
    assert.equal(items.length, 3);
    for (const value of [
        passphrase,
        number,
        login.fields.password,
        ...Object.values(identity.fields),
    ]) {
        assert.equal(repository.read().includes(value), false);
        assert.equal(JSON.stringify(items).includes(value), false);
    }
    assert.notEqual(JSON.parse(repository.read()).iv, JSON.parse(start).iv);
    const id = items[2].id;
    local.save({ id, kind: 'card', title: 'Renamed', fields: { city: '', region: 'Test region' } });
    assert.equal(local.reveal(id, 'cardNumber'), number);
    assert.throws(() => local.reveal(id, 'city'), { code: 'not_found' });
    assert.throws(() => local.reveal(id, 'constructor'), { code: 'not_found' });
    advance(VAULT_IDLE_MS + 1);
    assert.throws(() => local.reveal(id, 'cardNumber'), { code: 'locked' });
    assert.equal(lockCount(), 1);
    assert.deepEqual(local.status(), { state: 'locked', items: [] });
    const next = create();
    t.after(() => next.lock());
    const raw = repository.read();
    await assert.rejects(next.unlock(passphrase, true), { code: 'vault_changed' });
    await assert.rejects(next.unlock(randomUUID()), { code: 'unlock_failed' });
    assert.equal(repository.read(), raw);
    assert.equal((await next.unlock(passphrase)).items[2].title, 'Renamed');
    assert.equal(next.reveal(items[1].id, 'password'), login.fields.password);
    assert.equal(next.remove(id).items.length, 2);
    assert.throws(() => next.reveal(id, 'cardNumber'), { code: 'not_found' });
});

test('a nonfunctional keychain cannot create an unrecoverable vault', async (t) => {
    const { local, repository, safeStorage } = harness(t);
    safeStorage.decryptString = () => randomUUID();
    await assert.rejects(local.unlock(passphrase, true), { code: 'keychain_unavailable' });
    assert.equal(repository.read(), null);
    safeStorage.encryptString = () => Buffer.alloc(0);
    await assert.rejects(local.unlock(passphrase, true), { code: 'keychain_unavailable' });
    assert.equal(repository.read(), null);
});

test('keychain downgrade, overwritten disk data and tampering fail closed', async (t) => {
    const { local, repository, safeStorage } = harness(t);
    safeStorage.getSelectedStorageBackend = () => 'basic_text';
    assert.throws(() => local.status(), { code: 'keychain_unavailable' });
    await assert.rejects(local.unlock(passphrase, true), { code: 'keychain_unavailable' });
    safeStorage.getSelectedStorageBackend = () => 'kwallet6';
    await local.unlock(passphrase, true);
    local.save(identity);
    const raw = repository.read();
    const envelope = JSON.parse(raw);
    envelope.tag = Buffer.alloc(16).toString('base64');
    const bad = JSON.stringify(envelope);
    repository.save(raw, bad);
    assert.throws(() => local.save(card), { code: 'vault_changed' });
    await assert.rejects(local.unlock(passphrase), { code: 'unlock_failed' });
    assert.equal(repository.read(), bad);
    repository.save(bad, '{}');
    assert.throws(() => local.status(), { code: 'invalid_vault' });
    await assert.rejects(local.unlock(passphrase, true), { code: 'vault_changed' });
    assert.equal(repository.read(), '{}');
});

test('lock cancels pending key derivation and failed saves keep the last good snapshot', async (t) => {
    const { local, repository } = harness(t);
    const creating = local.unlock(passphrase, true);
    await assert.rejects(local.unlock(passphrase, true), { code: 'vault_busy' });
    local.lock();
    await assert.rejects(creating, { code: 'locked' });
    assert.equal(repository.read(), null);
    await local.unlock(passphrase, true);
    const raw = repository.read();
    repository.save = () => {
        throw new Error('simulated write failure');
    };
    assert.throws(() => local.save(card));
    assert.equal(repository.read(), raw);
    assert.equal(local.status().items.length, 0);
});

test('vault IPC accepts only the trusted desktop main frame and never echoes unexpected errors', async (t) => {
    const { local } = harness(t);
    const registry = createVaultRegistry({ local });
    assert.deepEqual(
        registry
            .list()
            .filter((p) => p.implemented)
            .map((p) => p.id),
        ['local'],
    );
    for (const id of ['bitwarden', '1password', 'constructor']) {
        assert.throws(() => registry.get(id), { code: 'provider_unavailable' });
    }
    const rendererUrl = 'file:///app/renderer/index.html';
    const senderFrame = { url: rendererUrl };
    const sender = { mainFrame: senderFrame };
    const win = { webContents: sender, isDestroyed: () => false, isFocused: () => true };
    const event = { sender, senderFrame };
    let invoke;
    registerVaultIpc({
        ipcMain: {
            handle: (_, handler) => {
                invoke = handler;
            },
        },
        getMainWindow: () => win,
        rendererUrl,
        registry,
    });
    for (const other of [
        { ...event, sender: {} },
        { ...event, senderFrame: { url: rendererUrl } },
    ]) {
        assert.equal((await invoke(other, 'status')).code, 'forbidden');
    }
    senderFrame.url = 'https://untrusted.invalid';
    assert.equal((await invoke(event, 'status')).code, 'forbidden');
    senderFrame.url = rendererUrl;
    assert.equal((await invoke(event, 'create', passphrase)).ok, true);
    const reply = await invoke(event, 'save', card);
    const request = { id: reply.data.items[0].id, field: 'cardNumber' };
    win.isFocused = () => false;
    assert.equal((await invoke(event, 'reveal', request)).code, 'forbidden');
    win.isFocused = () => true;
    assert.equal((await invoke(event, 'reveal', request)).data, number);
    const pending = invoke(event, 'reveal', request);
    win.isFocused = () => false;
    assert.equal((await pending).code, 'forbidden');
    win.isFocused = () => true;
    local.save = () => {
        throw new Error(login.fields.password);
    };
    assert.deepEqual(await invoke(event, 'save', login), { ok: false, code: 'storage_error' });
    await invoke(event, 'lock');
    assert.equal((await invoke(event, 'reveal', request)).code, 'locked');
});

const scope = {
    origin: 'https://portal.example.invalid',
    profileId: randomUUID(),
    clientId: 'codex',
};
async function fixtureGrant(local, remember = false) {
    await local.unlock(passphrase, true);
    const item = local.save({
        ...identity,
        fields: { ...identity.fields, 'custom.department': 'Engineering' },
    }).items[0];
    const fields = ['fullName', 'custom.department'];
    local.authorize({ ...scope, itemId: item.id, alias: 'Demo', fields, remember });
    const [grant] = local.catalog(scope);
    return { item, request: { ...scope, grantId: grant.grantId, fields, action: 'use_identity' } };
}

test('vault grants never include other profiles, origins, clients, secrets or unselected fields', async (t) => {
    const { local } = harness(t);
    const { item, request } = await fixtureGrant(local);
    const [entry] = local.catalog(scope);
    assert.deepEqual(entry, {
        grantId: request.grantId,
        alias: 'Demo',
        fields: request.fields,
        remember: false,
    });
    for (const change of [
        { profileId: randomUUID() },
        { origin: scope.origin + ':444' },
        { clientId: 'claude' },
    ]) {
        assert.deepEqual(local.catalog({ ...scope, ...change }), []);
        await assert.rejects(local.useIdentity({ ...request, ...change }, assert.fail), {
            code: 'forbidden',
        });
    }
    for (const origin of [
        'https://foo.invalid/signin',
        'http://example.invalid',
        'file:///',
        'https://user@host.invalid',
        'https://test.invalid/?q=1',
    ]) {
        assert.throws(() => local.catalog({ ...scope, origin }), { code: 'invalid_scope' });
    }
    for (const fields of [[], ['phone'], ['fullName', 'fullName'], ['cardNumber'], ['password']]) {
        await assert.rejects(local.useIdentity({ ...request, fields }, assert.fail), {
            code: 'forbidden',
        });
    }
    for (const obj of [card, login]) {
        const secret = local.save(obj).items.at(-1);
        assert.throws(
            () =>
                local.authorize({
                    ...scope,
                    itemId: secret.id,
                    fields: secret.present,
                    alias: 'Example',
                }),
            { code: 'invalid_scope' },
        );
    }
    for (const key of ['custom.cvv', 'custom.pass_word', 'custom.card-number', 'custom.x.y']) {
        assert.throws(
            () => local.save({ ...identity, id: item.id, fields: { [key]: 'not allowed' } }),
            { code: 'invalid_entry' },
        );
    }
    const broker = createIdentityBroker({
        local,
        getConnection: (id) => ({ id }),
        deliver: async (info, origin, obtain) => {
            assert.equal(info.id, scope.profileId);
            assert.equal(origin, scope.origin);
            assert.deepEqual(obtain(), {
                fullName: identity.fields.fullName,
                'custom.department': 'Engineering',
            });
            assert.deepEqual(local.catalog(scope), []);
        },
    });
    assert.deepEqual(await broker(request), { filled: 2 });
    await assert.rejects(broker(request), { code: 'IDENTITY_UNAVAILABLE' });
});

test('persistent grants survive restart, expire on edit and cannot deliver after revocation or lock', async (t) => {
    const { local } = harness(t);
    const { item, request } = await fixtureGrant(local, true);
    local.lock();
    await local.unlock(passphrase);
    assert.equal(local.catalog(scope).length, 1);
    await local.useIdentity(request, async (_, obtain) => {
        local.revoke(request.grantId);
        assert.throws(obtain, { code: 'locked' });
    });
    local.authorize({ ...request, itemId: item.id, remember: true, alias: 'Another' });
    local.save({ ...identity, id: item.id, fields: { company: 'Example' } });
    assert.equal(local.catalog(scope).length, 1);
    local.save({ ...identity, id: item.id, fields: { fullName: 'Alternative' } });
    assert.equal(local.catalog(scope).length, 0);
    const broker = createIdentityBroker({ local });
    local.lock();
    await assert.rejects(broker(request), { code: 'VAULT_LOCKED' });
});

test('a failed one-shot delivery consumes the grant and strips arbitrary page errors', async (t) => {
    const { local } = harness(t);
    const { request } = await fixtureGrant(local);
    const broker = createIdentityBroker({
        local,
        getConnection: () => ({}),
        deliver: async () => {
            throw new Error(identity.fields.email);
        },
    });
    await assert.rejects(
        broker(request),
        (err) =>
            err.code === 'IDENTITY_UNAVAILABLE' && !err.message.includes(identity.fields.email),
    );
    assert.deepEqual(local.catalog(scope), []);
});

test('a portable backup restores to a second device without grants or overwriting local edits', async (t) => {
    const { local } = harness(t);
    const { item } = await fixtureGrant(local, true);
    local.save(card);
    local.save(login);
    const password = randomUUID();
    const raw = await local.backup(password);
    for (const value of [
        password,
        number,
        identity.fields.email,
        item.title,
        scope.origin,
        login.fields.password,
    ])
        assert.ok(!raw.includes(value));
    const target = harness(t).local;
    await target.unlock(randomUUID(), true);
    await assert.rejects(target.restore(raw, randomUUID()), { code: 'invalid_archive' });
    assert.equal(target.status().items.length, 0);
    const state = await target.restore(raw, password);
    assert.equal(state.imported, 3);
    assert.deepEqual(target.catalog(scope), []);
    assert.equal(target.reveal(item.id, 'custom.department'), 'Engineering');
    assert.equal(target.reveal(state.items[1].id, 'cardNumber'), number);
    target.save({ ...identity, id: item.id, fields: { fullName: 'Keep' } });
    assert.equal((await target.restore(raw, password)).skipped, 3);
    assert.equal(target.reveal(item.id, 'fullName'), 'Keep');
});

test('test-card delivery requires the exact fixture and an explicit loopback port', async (t) => {
    const { local } = harness(t);
    await local.unlock(passphrase, true);
    const item = local.save(card).items[0];
    const target = { itemId: item.id, profileId: randomUUID(), origin: 'http://127.0.0.1:55107' };
    for (const origin of [
        'http://localhost:55107',
        'http://127.0.0.1',
        'https://example.invalid',
        'http://127.0.0.1:55107/anything',
        'http://127.0.0.1:55107?data',
    ]) {
        await assert.rejects(local.fillTestCard({ ...target, origin }, assert.fail), {
            code: 'invalid_scope',
        });
    }
    const result = await local.fillTestCard(target, async (scope, obtain) => {
        assert.equal(scope.clientId, 'desktop');
        assert.deepEqual(obtain(), {
            cardholder: 'Test Person',
            cardNumber: number,
            expiry: '12/2099',
        });
    });
    assert.ok(result.sandboxFilled);
    assert.equal(JSON.stringify(result).includes(number), false);
    const input = { kind: 'card', id: item.id, title: item.title };
    for (const fields of [{ cvv: '000' }, { securityCode: '000' }, { cvc: '000' }]) {
        assert.throws(() => local.save({ ...input, fields }), { code: 'invalid_entry' });
    }
    for (const fields of [
        { cardholder: 'Someone Else' },
        { expiry: '01/98' },
        { cardNumber: '4' + '1'.repeat(15) },
    ]) {
        const changed = local.save({ ...input, fields: { ...card.fields, ...fields } }).items[0];
        assert.equal(changed.sandbox, undefined);
        await assert.rejects(local.fillTestCard(target, assert.fail), { code: 'forbidden' });
    }
});

test('a delayed delivery stops if the OS keystore or disk snapshot changes', async (t) => {
    for (const condition of ['keychain_unavailable', 'vault_changed']) {
        const { local, repository, safeStorage } = harness(t);
        const { request } = await fixtureGrant(local, true);
        await local.useIdentity(request, async (scope, obtain) => {
            if (condition === 'keychain_unavailable')
                safeStorage.isEncryptionAvailable = () => false;
            else repository.read = () => null;
            assert.throws(obtain, { code: condition });
        });
    }
});

test('malformed scope, client and unsafe origin never create grants', async (t) => {
    const { local } = harness(t);
    const { item } = await fixtureGrant(local);
    const start = { ...scope, itemId: item.id, alias: 'Lab', fields: ['fullName'] };
    for (const change of [
        { profileId: '-'.repeat(36) },
        { origin: 'http://example.invalid' },
        { origin: 'https://test.invalid/path/..' },
        { origin: 'https://test.invalid/#' },
        { origin: 'https://test.invalid?x' },
        { origin: ['https://test.invalid'] },
        { clientId: 'name with spaces' },
        { origin: 'https://name@example.invalid' },
    ])
        assert.throws(() => local.authorize({ ...start, ...change }), { code: 'invalid_scope' });
    assert.equal(local.catalog(scope).length, 1);
});

test('archive dialogs never overwrite a backup or import a malformed file', async (t) => {
    const { local } = harness(t);
    await local.unlock(passphrase, true);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cabin-archive-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const filePath = path.join(dir, 'sample.cav');
    const files = createArchiveFiles({
        showSaveDialog: async () => ({ filePath }),
        showOpenDialog: async () => ({ filePaths: [filePath] }),
    });
    const password = randomUUID();
    const archive = await local.backup(password);
    assert.equal(await files.write({}, archive), true);
    await assert.rejects(files.write({}, archive), { code: 'file_exists' });
    assert.equal(await files.read({}), archive);
    for (const invalid of ['not an archive', 'CABIN-PORTABLE-VAULT-1\n{']) {
        await assert.rejects(local.restore(invalid, password), { code: 'invalid_archive' });
        assert.equal(local.status().state, 'unlocked');
    }
});

test('card display inputs are normalized without breaking the existing storage format', () => {
    for (const expiry of ['0930', '09/30', '092030', '09/2030', '2030-09', '9/30']) {
        const [saved] = upsertItem(
            [],
            { ...card, fields: { ...card.fields, expiry } },
            new Date(2030, 8, 30),
        );
        assert.equal(saved.fields.expiry, '09/2030');
        assert.throws(
            () =>
                upsertItem(
                    [],
                    { ...card, fields: { ...card.fields, expiry } },
                    new Date(2030, 9, 1),
                ),
            { code: 'expired_card' },
        );
    }
});

test('saved security code is opt-in, local only and protected separately from ordinary fields', async (t) => {
    const { local, repository } = harness(t);
    await local.unlock(passphrase, true);
    for (const value of [undefined, '', '0', '00', '00000', 'abcd', 123]) {
        assert.throws(() => local.save({ ...card, saveCode: true, securityCode: value }), {
            code: 'invalid_cvc',
        });
    }
    for (const invalid of [
        { ...card, securityCode: '000' },
        { ...card, saveCode: false, securityCode: '000' },
        { ...card, localCode: '000' },
        { ...identity, saveCode: true, securityCode: '000' },
        { ...login, saveCode: true, securityCode: '000' },
    ])
        assert.throws(() => local.save(invalid), { code: 'invalid_entry' });
    const [{ id, hasCode }] = local.save(card).items;
    assert.equal(hasCode, undefined);
    const saved = local.save({ ...card, id, saveCode: true, securityCode: '0000' }).items[0];
    assert.ok(saved.hasCode);
    assert.equal(saved.present.includes('localCode'), false);
    assert.ok(!JSON.stringify(saved).includes('securityCode'));
    assert.equal(repository.read().includes('"localCode"'), false);
    assert.throws(() => local.reveal(id, 'localCode'), { code: 'not_found' });
    assert.throws(() => local.beginDesktopFill(id).obtain(['securityCode']), { code: 'forbidden' });
    assert.throws(() => local.beginDesktopFill(id).obtain(['cardholder'], true), {
        code: 'forbidden',
    });
    const input = { id, kind: 'card', title: 'new name', fields: {} };
    local.save(input);
    local.lock();
    await local.unlock(passphrase);
    await assert.rejects(local.revealCode(id, randomUUID()), { code: 'unlock_failed' });
    assert.ok((await local.revealCode(id, passphrase)) === '0000');
    const plan = local.beginDesktopFill(id);
    assert.deepEqual(Object.keys(plan.obtain(['cardNumber'])), ['cardNumber']);
    assert.ok(plan.obtain(['cardNumber'], true).cvc === '0000');
    const password = randomUUID();
    const portable = await local.backup(password);
    const { local: other } = harness(t);
    await other.unlock(randomUUID(), true);
    await other.restore(portable, password);
    assert.ok(!other.status().items[0].hasCode);
    const changed = local.save({ ...input, fields: { cardNumber: '4' + '0'.repeat(14) + '2' } });
    assert.ok(!changed.items[0].hasCode);
    assert.throws(() => plan.obtain(['cardNumber'], true), { code: 'vault_changed' });
    local.save({ ...card, id, saveCode: true, securityCode: '000' });
    assert.ok(!local.save({ ...input, saveCode: false }).items[0].hasCode);
    await assert.rejects(local.revealCode(id, passphrase), { code: 'not_found' });
    const locked = local.beginDesktopFill(id);
    local.lock();
    assert.throws(() => locked.obtain(['expiry']), { code: 'vault_changed' });
});
