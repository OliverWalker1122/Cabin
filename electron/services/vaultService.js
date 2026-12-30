import { randomBytes, timingSafeEqual } from 'node:crypto';
import { archiveVault, restoreArchive } from '../domain/vaultArchive.js';

import { createGrant, grantScope, matchesScope } from '../domain/identityGrants.js';
import { deriveVaultKey, parseEnvelope, sealItems, unsealItems } from '../domain/vaultCrypto.js';
import {
    findItem,
    isSandboxCard,
    normalizeExpiry,
    summarizeItem,
    upsertItem,
    VAULT_IDLE_MS,
    VaultError,
} from '../domain/vaultPolicy.js';

const PROVIDERS = ['local', 'bitwarden', '1password'];

// Providers implement status, unlock, lock, save, remove and reveal. Do not
// discover external tools or load anything until an adapter is registered.
export function createVaultRegistry(adapters) {
    const installed = new Map();
    for (const id of PROVIDERS) {
        const provider = adapters[id];
        if (!provider) continue;
        for (const method of ['status', 'unlock', 'lock', 'save', 'remove', 'reveal']) {
            if (typeof provider[method] !== 'function') {
                throw new VaultError('provider_unavailable');
            }
        }
        installed.set(id, provider);
    }
    return {
        list: () => PROVIDERS.map((id) => ({ id, implemented: installed.has(id) })),
        get(id) {
            if (!installed.has(id)) throw new VaultError('provider_unavailable');
            return installed.get(id);
        },
        lockAll() {
            for (const provider of installed.values()) provider.lock();
        },
    };
}

export class LocalVaultProvider {
    #session = null;
    #opening = null;
    #timer = null;

    constructor({ repository, keyStore, onLock, now = Date.now }) {
        this.repository = repository;
        this.keyStore = keyStore;
        this.onLock = onLock;
        this.now = now;
    }

    #checkExpiry() {
        if (this.#session && this.now() >= this.#session.deadline) this.lock();
    }

    #touch() {
        clearTimeout(this.#timer);
        this.#session.deadline = this.now() + VAULT_IDLE_MS;
        this.#timer = setTimeout(() => this.lock(), VAULT_IDLE_MS);
        this.#timer.unref();
    }

    lock() {
        clearTimeout(this.#timer);
        this.#timer = null;
        const changed = this.#session || this.#opening;
        this.#session?.key.fill(0);
        this.#session = null;
        this.#opening = null;
        if (changed) this.onLock?.();
    }

    status() {
        this.#checkExpiry();
        if (!this.keyStore.available()) {
            this.lock();
            throw new VaultError('keychain_unavailable');
        }
        if (this.#session) return this.#summary(this.#items());
        const raw = this.repository.read();
        if (raw !== null) parseEnvelope(raw);
        return { state: raw === null ? 'empty' : 'locked', items: [] };
    }

    async unlock(passphrase, create = false) {
        if (this.#opening || this.#session) throw new VaultError('vault_busy');
        const attempt = Symbol();
        this.#opening = attempt;
        let key;
        try {
            const raw = this.repository.read();
            if ((raw === null) !== create) throw new VaultError('vault_changed');
            let header;
            let deviceSecret;
            if (create) {
                deviceSecret = randomBytes(32).toString('base64');
                header = {
                    salt: randomBytes(16).toString('base64'),
                    deviceKey: this.keyStore.wrap(deviceSecret),
                };
            } else {
                header = parseEnvelope(raw);
                deviceSecret = this.keyStore.unwrap(header.deviceKey);
            }
            key = await deriveVaultKey(passphrase, deviceSecret, header.salt);
            if (attempt !== this.#opening) throw new VaultError('locked');
            if (!this.keyStore.available()) throw new VaultError('keychain_unavailable');
            const items = create ? [] : unsealItems(header, key);
            const next = create ? sealItems(items, key, header) : raw;
            if (create) this.repository.save(null, next);
            else if (this.repository.read() !== raw) throw new VaultError('vault_changed');
            this.#session = { key, raw: next };
            key = null;
            this.#touch();
            return this.#summary(items);
        } finally {
            key?.fill(0);
            if (attempt === this.#opening) this.#opening = null;
        }
    }

    #items() {
        this.#checkExpiry();
        if (!this.#session) throw new VaultError('locked');
        try {
            if (!this.keyStore.available()) throw new VaultError('keychain_unavailable');
            const { raw, key } = this.#session;
            if (this.repository.read() !== raw) throw new VaultError('vault_changed');
            return unsealItems(parseEnvelope(raw), key);
        } catch (error) {
            this.lock();
            throw error;
        }
    }

    #summary(items) {
        return { state: 'unlocked', items: items.map(summarizeItem) };
    }

    #commit(items) {
        const { raw, key } = this.#session;
        const next = sealItems(items, key, parseEnvelope(raw));
        this.repository.save(raw, next);
        this.#session.raw = next;
        this.#touch();
        return this.#summary(items);
    }

    save(input) {
        return this.#commit(upsertItem(this.#items(), input, new Date(this.now())));
    }

    async backup(password) {
        const items = this.#items();
        const snapshot = this.#session;
        const result = await archiveVault(items, password);
        this.#checkExpiry();
        if (this.#session !== snapshot) throw new VaultError('locked');
        return result;
    }

    async restore(raw, password) {
        this.#items();
        const snapshot = this.#session;
        const incoming = await restoreArchive(raw, password);
        const current = this.#items();
        if (this.#session !== snapshot) throw new VaultError('locked');
        const ids = new Set(current.map((entry) => entry.id));
        const fresh = incoming.filter((entry) => !ids.has(entry.id));
        if (current.length + fresh.length > 500) throw new VaultError('vault_full');
        const result = fresh.length ? this.#commit([...current, ...fresh]) : this.#summary(current);
        return { ...result, imported: fresh.length, skipped: incoming.length - fresh.length };
    }

    authorize(input) {
        const items = this.#items();
        const item = findItem(items, input?.itemId);
        const grant = createGrant(input, item, this.now());
        item.grants = [...(item.grants || []), grant];
        if (item.grants.length > 50) throw new VaultError('vault_full');
        return this.#commit(items);
    }

    revoke(id) {
        const items = this.#items();
        const item = items.find((entry) => entry.grants?.some((grant) => grant.id === id));
        if (!item) throw new VaultError('not_found');
        item.grants = item.grants.filter((grant) => grant.id !== id);
        return this.#commit(items);
    }

    catalog(input) {
        const scope = grantScope(input);
        return this.#items().flatMap((item) =>
            (item.grants || [])
                .filter((grant) => matchesScope(grant, scope))
                .map((grant) => ({
                    grantId: grant.id,
                    alias: grant.alias,
                    fields: grant.fields,
                    remember: grant.remember,
                })),
        );
    }

    // Private main-process callback only. The automation layer only receives
    // the number of filled fields. Never return the payload or page exceptions.
    async useIdentity(input, deliver) {
        const scope = grantScope(input);
        const items = this.#items();
        const item = items.find((entry) =>
            entry.grants?.some((grant) => grant.id === input.grantId),
        );
        const grant = item?.grants.find((value) => value.id === input.grantId);
        const fields = input.fields;
        if (
            !grant ||
            !matchesScope(grant, scope) ||
            !Array.isArray(fields) ||
            !fields.length ||
            new Set(fields).size !== fields.length ||
            !fields.every((key) => grant.fields.includes(key))
        ) {
            throw new VaultError('forbidden');
        }
        if (!grant.remember) this.revoke(grant.id);
        const snapshot = this.#session;
        const revision = snapshot.raw;
        const obtain = () => {
            this.#checkExpiry();
            if (this.#session !== snapshot || snapshot.raw !== revision)
                throw new VaultError('locked');
            // Recheck external changes and OS keychain availability after connecting.
            this.#items();
            return Object.fromEntries(fields.map((field) => [field, item.fields[field]]));
        };
        await deliver(scope, obtain);
        return { filled: fields.length };
    }

    remove(id) {
        const items = this.#items();
        const item = findItem(items, id);
        return this.#commit(items.filter((entry) => entry !== item));
    }

    // Only a fresh proof of the master passphrase may reveal a saved code.
    async revealCode(id, passphrase) {
        this.#items();
        const snapshot = this.#session;
        const revision = snapshot.raw;
        const header = parseEnvelope(revision);
        const key = await deriveVaultKey(
            passphrase,
            this.keyStore.unwrap(header.deviceKey),
            header.salt,
        );
        try {
            this.#checkExpiry();
            if (this.#session !== snapshot || snapshot.raw !== revision)
                throw new VaultError('vault_changed');
            if (!timingSafeEqual(key, snapshot.key)) throw new VaultError('unlock_failed');
            const item = findItem(this.#items(), id);
            if (item.kind !== 'card' || !item.localCode) throw new VaultError('not_found');
            this.#touch();
            return item.localCode;
        } finally {
            key.fill(0);
        }
    }

    // Desktop-only. The preview keeps field names, never a decrypted item.
    // Obtain selected values only after a fresh check of the same unlocked vault.
    beginDesktopFill(itemId) {
        const item = summarizeItem(findItem(this.#items(), itemId));
        if (item.kind !== 'identity' && item.kind !== 'card') throw new VaultError('forbidden');
        const snapshot = this.#session;
        const revision = snapshot.raw;
        const present = item.present.filter((key) => !key.startsWith('custom.'));
        const check = () => {
            this.#checkExpiry();
            if (this.#session !== snapshot || snapshot.raw !== revision)
                throw new VaultError('vault_changed');
        };
        this.#touch();
        return {
            kind: item.kind,
            sandbox: item.sandbox === true,
            hasCode: item.hasCode === true,
            present,
            // A focused sequence can outlive the dialog. Retain only the
            // OS-wrapped one-time code, bound to this unlock and revision.
            sealCode: (value) => {
                check();
                if (item.kind !== 'card' || !/^\d{3,4}$/.test(value))
                    throw new VaultError('invalid_cvc');
                return this.keyStore.wrap(value);
            },
            obtainCode: (wrapped) => {
                check();
                if (item.kind !== 'card') throw new VaultError('forbidden');
                const current = findItem(this.#items(), itemId);
                normalizeExpiry(current.fields.expiry, new Date(this.now()));
                const cvc = wrapped ? this.keyStore.unwrap(wrapped) : current.localCode;
                if (!cvc || !/^\d{3,4}$/.test(cvc)) throw new VaultError('invalid_cvc');
                return { cvc };
            },
            obtain: (keys, useSavedCode = false) => {
                check();
                if (
                    !Array.isArray(keys) ||
                    !keys.length ||
                    keys.some((key) => !present.includes(key))
                ) {
                    throw new VaultError('forbidden');
                }
                const { fields, localCode } = findItem(this.#items(), itemId);
                if (item.kind === 'card') normalizeExpiry(fields.expiry, new Date(this.now()));
                const values = Object.fromEntries(keys.map((key) => [key, fields[key]]));
                if (useSavedCode) {
                    if (item.kind !== 'card' || !localCode || !keys.includes('cardNumber')) {
                        throw new VaultError('forbidden');
                    }
                    values.cvc = localCode;
                }
                this.#touch();
                return values;
            },
        };
    }

    async fillTestCard(input, deliver) {
        const scope = grantScope({ ...input, clientId: 'desktop' });
        const url = new URL(scope.origin);
        if (url.hostname !== '127.0.0.1' || url.protocol !== 'http:' || !url.port)
            throw new VaultError('invalid_scope');
        const obtain = () => {
            const item = findItem(this.#items(), input.itemId);
            if (!isSandboxCard(item)) throw new VaultError('forbidden');
            const { cardholder, cardNumber, expiry } = item.fields;
            return { cardholder, cardNumber, expiry };
        };
        obtain();
        await deliver(scope, obtain);
        return { ...this.status(), sandboxFilled: true };
    }

    // Only the explicitly selected field can reach the foreground desktop view.
    reveal(id, field) {
        const { fields } = findItem(this.#items(), id);
        if (typeof field !== 'string' || !Object.hasOwn(fields, field)) {
            throw new VaultError('not_found');
        }
        this.#touch();
        return fields[field];
    }
}
