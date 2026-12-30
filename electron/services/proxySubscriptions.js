import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { downloadSubscription, subscriptionUrl } from '../drivers/subscriptionSource.js';
import { parseBatchProxyText } from '../domain/proxyBatch.js';
import {
    normalizeProxyConfig,
    simpleProxyToConfig,
    buildSingboxConfig,
} from '../domain/singboxConfig.js';
import { extractSummaryMetadata } from '../repositories/proxyRepository.js';

const HOUR = 3600_000;
const intervals = new Set([0, 1, 6, 12, 24, 168]);
const errors = new Set([
    'not_found',
    'invalid_address',
    'invalid_input',
    'busy',
    'unavailable',
    'download_failed',
    'invalid_nodes',
    'changed',
    'keychain',
]);
function fail(message) {
    throw new Error(message);
}
function safeCode(err) {
    return errors.has(err?.message) ? err.message : 'unavailable';
}
function interval(value) {
    if (!intervals.has(value)) fail('invalid_input');
    return value;
}
function label(value) {
    if (typeof value !== 'string' || !/^[\p{L}\p{N} _.-]{1,40}$/u.test(value.trim()))
        fail('invalid_input');
    return value.trim();
}

export class ProxySubscriptions {
    constructor({ coordinator, download = downloadSubscription, now = Date.now }) {
        this.coordinator = coordinator;
        this.manager = coordinator.proxyManager;
        this.repo = this.manager.repository;
        this.download = download;
        this.now = now;
        this.inflight = new Map();
        this.closed = false;
    }
    records() {
        const items = this.repo.store.get('subscriptions', []);
        if (!Array.isArray(items)) fail('unavailable');
        return items;
    }
    list() {
        return this.records().map(
            ({ id, name, hours, lastChecked, lastSuccess, error, skipped }) => {
                const nodes = this.repo.getRecords().filter((r) => r.subscriptionId === id);
                return {
                    id,
                    name,
                    hours,
                    lastChecked,
                    lastSuccess,
                    error,
                    skipped,
                    count: nodes.length,
                    stale: nodes.filter((n) => n.subscriptionState === 'missing').length,
                    pending: nodes.filter((n) => n.subscriptionState === 'pending').length,
                    refreshing: this.inflight.has(id),
                };
            },
        );
    }
    async command(op, input = {}) {
        try {
            if (this.closed) fail('unavailable');
            if (op === 'list') return { ok: true, items: this.list() };
            let id = input.id;
            if (op === 'add') {
                const name = label(input.name);
                const url = subscriptionUrl(input.url);
                const hours = interval(input.hours ?? 0);
                if (!this.repo.encryptionAvailable()) fail('keychain');
                const encrypted = this.repo.encryptPayload({ url });
                id = randomUUID();
                await this.coordinator.run(() => {
                    const items = this.records();
                    if (items.length >= 50 || items.some((s) => s.name === name))
                        fail('invalid_input');
                    this.repo.store.set('subscriptions', [
                        ...items,
                        { name, id, hours, encrypted },
                    ]);
                });
                // Persist a recoverable failure state when initial sync fails.
                await this.refresh(id);
            } else if (op === 'refresh') await this.refresh(id);
            else if (op === 'forget' || op === 'update') {
                await this.coordinator.run(() => {
                    const items = this.records();
                    const source = items.find((s) => s.id === id);
                    if (!source) fail('not_found');
                    if (this.inflight.has(id)) fail('busy');
                    if (op === 'forget') {
                        const records = this.repo.getRecords().map((r) => {
                            if (r.subscriptionId !== id) return r;
                            const clone = { ...r };
                            delete clone.subscriptionId;
                            delete clone.subscriptionState;
                            return clone;
                        });
                        this.repo.persist(
                            records,
                            items.filter((s) => s.id !== id),
                        );
                    } else {
                        source.hours = interval(input.hours);
                        if (input.url)
                            source.encrypted = this.repo.encryptPayload({
                                url: subscriptionUrl(input.url),
                            });
                        this.repo.store.set('subscriptions', items);
                    }
                });
            } else fail('invalid_input');
            this.manager.notifyChange('state');
            return { ok: true, items: this.list() };
        } catch (err) {
            return { ok: false, code: safeCode(err) };
        }
    }
    async refresh(id) {
        if (this.inflight.has(id)) fail('busy');
        const source = this.records().find((item) => item.id === id);
        if (!source) fail('not_found');
        const controller = new AbortController();
        this.inflight.set(id, controller);
        try {
            if (!this.repo.encryptionAvailable()) fail('keychain');
            const { url } = this.repo.decrypt(source.encrypted);
            const text = await this.download(url, { signal: controller.signal });
            if (this.closed) return;
            const prepared = await this.prepare(text, source);
            await this.coordinator.run(() => this.apply(source, prepared));
        } catch (error) {
            if (!this.closed)
                await this.coordinator.run(() => {
                    const items = this.records();
                    const current = items.find((item) => item.id === id);
                    if (!current) return;
                    current.lastChecked = this.now();
                    current.error = safeCode(error);
                    this.repo.store.set('subscriptions', items);
                });
        } finally {
            this.inflight.delete(id);
            if (!this.closed) this.manager.notifyChange('state');
        }
    }

    async prepare(text, source) {
        const { items, errors: parseErrors } = parseBatchProxyText(text, {
            namePrefix: source.name,
        });
        if (!items.length || parseErrors.length || items.length > 500) fail('invalid_nodes');
        const original = this.repo.getRecords();
        const known = new Map();
        const usedNames = new Set(original.map((record) => record.name));
        for (const r of original) {
            const meta = this.repo.resolveSummaryMetadata(r).meta;
            if (!meta) fail('keychain');
            if (
                meta.endpointKey &&
                (!known.has(meta.endpointKey) || r.subscriptionId === source.id)
            )
                known.set(meta.endpointKey, r);
        }
        const keep = new Map();
        const updated = [];
        const seen = new Set();
        let skipped = 0;
        for (const item of items) {
            const data =
                item.mode === 'json'
                    ? { mode: 'json', config: normalizeProxyConfig(item.parsed.config) }
                    : {
                          mode: 'simple',
                          simple: item.simple,
                          config: simpleProxyToConfig(item.simple),
                      };
            const meta = extractSummaryMetadata(data);
            const key = meta.endpointKey;
            if (
                !key ||
                !meta.host ||
                !meta.port ||
                ['direct', 'block', 'dns'].includes(meta.protocol)
            )
                fail('invalid_nodes');
            const current = known.get(key);
            if (seen.has(key) || (current && current.subscriptionId !== source.id)) {
                skipped++;
                continue;
            }
            seen.add(key);
            if (current && isDeepStrictEqual(this.repo.decodePayload(current), data)) {
                keep.set(current.id, { ...current, subscriptionState: 'current' });
                continue;
            }
            let name = current?.name;
            if (!name) {
                // Source ordering may change. Never rename an existing node
                // or reuse its label for a different (even missing) endpoint.
                const prefix = source.name + ' · ' + meta.protocol.toUpperCase() + ' ';
                let number = item.lineNumber;
                while (usedNames.has(prefix + number)) number++;
                name = prefix + number;
                usedNames.add(name);
            }
            updated.push({ data, current, name });
        }
        // Validate outside the coordinator lock so slow subscriptions cannot
        // hold up stopping a browser or a proxy. Nothing changes on failure.
        let index = 0;
        const worker = async () => {
            while (index < updated.length) {
                if (this.closed) fail('unavailable');
                const change = updated[index++];
                try {
                    await this.manager.core.check(buildSingboxConfig(change.data.config, 0));
                } catch {
                    fail('invalid_nodes');
                }
                change.payload = this.repo.encryptPayload(change.data);
            }
        };
        const outcomes = await Promise.allSettled(
            Array.from({ length: Math.min(4, updated.length) }, worker),
        );
        const failed = outcomes.find((result) => result.status === 'rejected');
        if (failed) throw failed.reason;
        return { original, keep, updated, skipped };
    }
    async apply(source, { original, keep, updated, skipped }) {
        if (this.closed || this.repo.getRecords() !== original) fail('changed');
        const subscriptions = this.records();
        const fresh = subscriptions.find((item) => item.id === source.id);
        if (!fresh || fresh.encrypted !== source.encrypted) fail('changed');
        const extra = [];
        const running = new Set(
            (await this.coordinator.chromeManager.getProxyBindings())
                .filter((p) => p.isRunning)
                .map((p) => p.proxyId),
        );
        for (const { current, payload, name } of updated) {
            if (current && (this.manager.isRunning(current.id) || running.has(current.id))) {
                keep.set(current.id, { ...current, subscriptionState: 'pending' });
                continue;
            }
            const record = {
                id: current?.id || randomUUID(),
                version: 2,
                name: current?.name || name,
                payload,
                subscriptionId: source.id,
                subscriptionState: 'current',
            };
            if (current) keep.set(current.id, record);
            else extra.push(record);
        }
        const next = original.map((r) => {
            if (r.subscriptionId !== source.id) return r;
            return keep.get(r.id) || { ...r, subscriptionState: 'missing' };
        });
        if (this.closed || this.repo.getRecords() !== original) fail('changed');
        fresh.lastChecked = this.now();
        fresh.lastSuccess = fresh.lastChecked;
        fresh.error = null;
        fresh.skipped = skipped;
        this.repo.persist([...next, ...extra], subscriptions);
    }
    async tick() {
        for (const source of this.records()) {
            if (this.closed) return;
            if (!intervals.has(source.hours) || source.hours === 0 || this.inflight.has(source.id))
                continue;
            if (source.lastChecked && this.now() - source.lastChecked < source.hours * HOUR)
                continue;
            await this.refresh(source.id);
        }
    }
    start() {
        if (this.timer || this.closed) return;
        const run = () =>
            void this.tick().catch(() => {
                /* next scheduled check retries */
            });
        this.timer = setInterval(run, 60_000);
        this.timer.unref();
        run();
    }
    close() {
        this.closed = true;
        clearInterval(this.timer);
        for (const controller of this.inflight.values()) controller.abort();
    }
}
