import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ProxyRepository } from '../electron/repositories/proxyRepository.js';
import { ProxySubscriptions } from '../electron/services/proxySubscriptions.js';
import { downloadSubscription } from '../electron/drivers/subscriptionSource.js';
import { ProxyCoordinator } from '../electron/services/proxyCoordinator.js';

const source = 'https://provider.example.invalid/nodes?access=' + randomUUID();
const first = 'http://fixture:example@node.example.invalid:8080';
const other = 'socks5://second.example.invalid:1080';
function setup() {
    const state = {};
    const store = {
        get: (key, empty) => structuredClone(state[key] ?? empty),
        set: (key, value) =>
            Object.assign(state, structuredClone(typeof key === 'string' ? { [key]: value } : key)),
    };
    const secretStorage = {
        isEncryptionAvailable: () => true,
        encryptString: (s) => Buffer.from(s).reverse(),
        decryptString: (b) => b.reverse().toString(),
    };
    const repository = new ProxyRepository({ store, secretStorage });
    const running = new Set();
    const bindings = [];
    const proxyManager = {
        repository,
        core: { check: async () => {} },
        isRunning: (id) => running.has(id),
        notifyChange: () => {},
    };
    const coordinator = new ProxyCoordinator({
        proxyManager,
        chromeManager: { getProxyBindings: async () => bindings },
    });
    let text = first + '\n' + first + '\n' + other;
    let time = 500;
    const service = new ProxySubscriptions({
        coordinator,
        download: async () => text,
        now: () => time,
    });
    return {
        repository,
        state,
        service,
        bindings,
        running,
        proxyManager,
        secretStorage,
        replace: (value) => {
            text = value;
        },
        advance: () => {
            time += 3600001;
        },
    };
}
async function add(h, hours = 0) {
    const result = await h.service.command('add', { name: 'Fixture', hours, url: source });
    assert.equal(result.ok, true);
    assert.equal(result.items[0].error, null);
    return result.items[0];
}
test('subscription fetch is bounded and rejects insecure URLs, redirects and arbitrary error bodies', async () => {
    const fetchImpl = async (url, opts) => {
        assert.equal(url, source);
        assert.equal(opts.redirect, 'error');
        assert.equal(opts.credentials, 'omit');
        return new Response(Buffer.from(first).toString('base64'));
    };
    assert.equal(await downloadSubscription(source, { fetchImpl }), first);
    for (const raw of ['http://example.invalid', 'https://u:p@invalid', 'file:///tmp/a'])
        await assert.rejects(
            downloadSubscription(raw, { fetchImpl: assert.fail }),
            /invalid_address/,
        );
    for (const response of [
        new Response('bad', { status: 302 }),
        new Response('a'.repeat(2 * 1024 * 1024 + 1)),
        new Response(source, { status: 500 }),
    ]) {
        await assert.rejects(downloadSubscription(source, { fetchImpl: async () => response }), {
            message: 'download_failed',
        });
    }
});
test('native subscriptions encrypt addresses and nodes, dedup, preserve bindings and flag missing nodes', async () => {
    const h = setup();
    const { id, count, skipped } = await add(h);
    assert.equal(count, 2);
    assert.equal(skipped, 1);
    assert.ok(!JSON.stringify(h.state).includes(source));
    assert.ok(!JSON.stringify(h.state).includes('node.example.invalid'));
    const [a, b] = h.repository.getRecords();
    h.bindings.push({ proxyId: a.id, isRunning: true });
    h.replace(first.replace('example@', 'changed@'));
    const refresh = () => h.service.command('refresh', { id });
    const r = await refresh();
    assert.equal(r.items[0].pending, 1);
    assert.equal(r.items[0].stale, 1);
    assert.equal(h.repository.find(a.id).payload, a.payload);
    h.bindings[0].isRunning = false;
    h.running.add(a.id);
    assert.equal((await refresh()).items[0].pending, 1);
    h.running.clear();
    await refresh();
    assert.equal(h.repository.find(b.id).subscriptionState, 'missing');
    assert.equal(h.repository.find(a.id).subscriptionState, 'current');
    assert.notEqual(h.repository.find(a.id).payload, a.payload);
    assert.equal(h.repository.decodePayload(h.repository.find(a.id)).simple.password, 'changed');
    const result = await h.service.command('forget', { id });
    assert.equal(result.items.length, 0);
    assert.equal(h.repository.getRecords().length, 2);
    assert.equal(h.repository.find(a.id).subscriptionId, undefined);
    assert.equal(h.repository.find(b.id).subscriptionState, undefined);
});
test('refresh preserves encrypted data even when unchanged nodes are in use or reordered', async () => {
    const h = setup();
    const { id } = await add(h);
    const original = h.repository.getRecords();
    h.running.add(original[0].id);
    h.bindings.push({ proxyId: original[1].id, isRunning: true });
    h.replace([other, first].join('\n'));
    const result = await h.service.command('refresh', { id });
    assert.equal(result.ok, true);
    assert.equal(result.items[0].pending, 0);
    assert.deepEqual(h.repository.getRecords(), original);
});
test('a new endpoint inserted ahead of an existing one has a distinct display name', async () => {
    const h = setup();
    const { id } = await add(h);
    const [original] = h.repository.getRecords();
    h.replace(['http://added.example.invalid:80', first, other].join('\n'));
    const result = await h.service.command('refresh', { id });
    assert.equal(result.ok, true);
    const records = h.repository.getRecords();
    assert.equal(records.length, 3);
    assert.equal(h.repository.find(original.id).name, original.name);
    assert.equal(new Set(records.map((r) => r.name)).size, 3);
});
test('periodic updates are opt-in and an invalid or incomplete refresh keeps the last validated nodes', async () => {
    const h = setup();
    const { id } = await add(h);
    const original = h.repository.getRecords();
    h.replace('not a subscription');
    h.advance();
    await h.service.tick();
    assert.equal(h.service.list()[0].error, null);
    await h.service.command('update', { id, hours: 1 });
    await h.service.tick();
    assert.equal(h.service.list()[0].error, 'invalid_nodes');
    assert.deepEqual(h.repository.getRecords(), original);
    h.replace(first + '\nhttp://third.example.invalid:8081');
    h.proxyManager.core.check = async () => {
        throw new Error(source);
    };
    h.advance();
    await h.service.tick();
    assert.equal(h.service.list()[0].error, 'invalid_nodes');
    assert.deepEqual(h.repository.getRecords(), original);
    assert.ok(!JSON.stringify(h.service.list()).includes(source));
    h.service.close();
    assert.equal((await h.service.command('refresh', { id })).ok, false);
});
test('manual nodes are never claimed by subscriptions and missing encryption fails closed', async () => {
    const h = setup();
    const { id } = await add(h);
    await h.service.command('forget', { id });
    assert.equal((await add(h)).count, 0);
    assert.equal(h.repository.getRecords().length, 2);
    h.secretStorage.isEncryptionAvailable = () => false;
    const result = await h.service.command('add', { name: 'Another', url: source });
    assert.deepEqual(result, { ok: false, code: 'keychain' });
});
