import { randomUUID } from 'node:crypto';
import { createGrant } from './identityGrants.js';
import { VaultError } from './vaultError.js';
export { VaultError };

export const VAULT_IDLE_MS = 15 * 60_000;
export const MAX_VAULT_BYTES = 4 * 1024 * 1024;
const MAX_ITEMS = 500;

// Only identities may contain named, non-sensitive custom fields.
const CUSTOM = /^custom\.[\p{L}\p{N}_-]{1,24}$/u;
const SENSITIVE = /password|secret|token|cvv|cvc|pin$|otp|cardnumber|密码|密钥|安全码|卡号|验证码/i;
const ADDRESS = ['address', 'address2', 'city', 'region', 'postalCode', 'country'];
const FIELDS = {
    identity: ['fullName', 'givenName', 'familyName', 'email', 'phone', 'company', ...ADDRESS],
    login: ['website', 'username', 'password'],
    card: [
        'cardholder',
        'givenName',
        'familyName',
        'cardNumber',
        'expiry',
        ...ADDRESS,
        'email',
        'phone',
    ],
};
const REQUIRED = {
    identity: ['fullName'],
    login: ['username', 'password'],
    card: ['cardholder', 'cardNumber', 'expiry'],
};

function check(condition, field) {
    if (!condition) throw new VaultError('invalid_entry', field);
}

function record(value) {
    return value && typeof value === 'object' && !Array.isArray(value);
}

function text(value, field, limit = 256) {
    check(typeof value === 'string' && value.length <= limit, field);
    if (field === 'password') return value;
    check(!/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value), field);
    return value.trim();
}

function normalizeCardNumber(value) {
    const digits = value.replace(/[ -]/g, '');
    check(/^\d{12,19}$/.test(digits) && !/^(\d)\1+$/.test(digits), 'cardNumber');
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
        let digit = Number(digits[digits.length - 1 - i]);
        if (i % 2) digit *= 2;
        sum += digit > 9 ? digit - 9 : digit;
    }
    check(sum % 10 === 0, 'cardNumber');
    return digits;
}

export function normalizeExpiry(value, now) {
    // Keep the existing MM/YYYY storage representation. Input and display are
    // independent of the format requested by a particular checkout.
    const canonical = value
        .replace(/^20(\d{2})-(\d{2})$/, '$2/$1')
        .replace(/^(\d{2})((?:20)?\d{2})$/, '$1/$2');
    const parts = /^(\d{1,2})\s*\/\s*(?:20)?(\d{2})$/.exec(canonical);
    check(parts, 'expiry');
    const month = Number(parts[1]);
    const year = 2000 + Number(parts[2]);
    check(month >= 1 && month <= 12, 'expiry');
    // Expired records remain readable and removable.
    if (now && new Date(year, month, 1) <= now) {
        throw new VaultError('expired_card', 'expiry');
    }
    return String(month).padStart(2, '0') + '/' + year;
}

function validateFields(kind, fields, now) {
    for (const key of REQUIRED[kind]) check(fields[key], key);
    if (fields.email) check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email), 'email');
    if (fields.phone) {
        check(
            /^\+?[\d ().-]+$/.test(fields.phone) &&
                /^\d{5,18}$/.test(fields.phone.replace(/\D/g, '')),
            'phone',
        );
    }
    if (fields.website) {
        try {
            const url = new URL(fields.website);
            check(
                ['https:', 'http:'].includes(url.protocol) &&
                    !url.username &&
                    !url.password &&
                    !url.search &&
                    !url.hash,
                'website',
            );
            fields.website = url.origin;
        } catch {
            throw new VaultError('invalid_entry', 'website');
        }
    }
    if (kind === 'card') {
        fields.cardNumber = normalizeCardNumber(fields.cardNumber);
        fields.expiry = normalizeExpiry(fields.expiry, now);
    }
}

// Updates are sparse. Omitted fields retain their previous value and an
// explicit empty string removes an optional field. Never spread caller input.
function normalize(input, previous, now) {
    check(
        record(input) &&
            record(input.fields) &&
            typeof input.kind === 'string' &&
            Object.hasOwn(FIELDS, input.kind),
    );
    check(
        Object.keys(input).every(
            (k) =>
                ['id', 'kind', 'title', 'fields'].includes(k) ||
                (now === null && k === 'grants') ||
                (input.kind === 'card' &&
                    (now === null ? k === 'localCode' : ['saveCode', 'securityCode'].includes(k))),
        ),
    );
    const { kind } = input;
    check(!previous || previous.kind === kind);
    const title = text(input.title, 'title', 64);
    check(title && !/(?:\d[ -]*){12}/.test(title), 'title');
    const fields = { ...previous?.fields };
    for (const [key, value] of Object.entries(input.fields)) {
        check(
            FIELDS[kind].includes(key) ||
                (kind === 'identity' &&
                    CUSTOM.test(key) &&
                    !SENSITIVE.test(key.replace(/[_-]/g, ''))),
        );
        const clean = text(value, key, key === 'password' ? 1024 : 256);
        if (clean) fields[key] = clean;
        else delete fields[key];
    }
    validateFields(kind, fields, previous && !Object.hasOwn(input.fields, 'expiry') ? null : now);
    check(Object.keys(fields).filter((k) => k.startsWith('custom.')).length <= 12);
    const item = { id: previous?.id ?? input.id ?? randomUUID(), kind, title, fields };
    // Never expose this device-only property as a normal field. Portable
    // archives, grants and the generic reveal API only have access to fields.
    if (kind === 'card') {
        const changed = previous && previous.fields.cardNumber !== fields.cardNumber;
        const retained = changed ? undefined : previous?.localCode;
        let code = retained;
        if (now === null) code = input.localCode;
        else {
            check(input.saveCode === undefined || typeof input.saveCode === 'boolean');
            check(input.securityCode === undefined || input.saveCode === true);
            if (input.saveCode === false) code = undefined;
            if (input.saveCode === true) {
                code = input.securityCode === undefined ? retained : input.securityCode;
                if (!code) throw new VaultError('invalid_cvc');
            }
        }
        if (code !== undefined) {
            if (
                typeof code !== 'string' ||
                !/^\d{3,4}$/.test(code) ||
                (isSandboxCard(item) && !/^0{3,4}$/.test(code))
            )
                throw new VaultError('invalid_cvc');
            item.localCode = code;
        }
    }
    if (now === null && input.grants !== undefined) {
        check(Array.isArray(input.grants) && input.grants.length <= 50);
        item.grants = input.grants.map((grant) => createGrant(grant, item, 0, true));
    } else if (previous?.grants?.length) {
        // Editing a previously authorized value invalidates its grants.
        item.grants = previous.grants.filter((grant) =>
            grant.fields.every((field) => fields[field] === previous.fields[field]),
        );
    }
    return item;
}

export function upsertItem(items, input, now = new Date()) {
    const previous = items.find((item) => item.id === input?.id);
    if (input?.id !== undefined && !previous) throw new VaultError('not_found');
    if (!previous && items.length >= MAX_ITEMS) throw new VaultError('vault_full');
    const item = normalize(input, previous, now);
    return previous ? items.map((old) => (old === previous ? item : old)) : [...items, item];
}

export function validateVaultContents(value) {
    check(Array.isArray(value) && value.length <= MAX_ITEMS);
    const ids = new Set();
    return value.map((entry) => {
        check(
            typeof entry?.id === 'string' && /^[a-f0-9-]{36}$/.test(entry.id) && !ids.has(entry.id),
        );
        ids.add(entry.id);
        return normalize(entry, undefined, null);
    });
}

// Only the documented synthetic fixture can participate in the local lab.
export function isSandboxCard({ kind, fields }) {
    return (
        kind === 'card' &&
        fields.cardNumber === '42'.repeat(8) &&
        fields.expiry === '12/2099' &&
        fields.cardholder === 'Test Person'
    );
}

export function summarizeItem({ id, kind, title, fields, grants, localCode }) {
    return {
        id,
        kind,
        title,
        present: [
            ...FIELDS[kind].filter((key) => Object.hasOwn(fields, key)),
            ...Object.keys(fields).filter((key) => key.startsWith('custom.')),
        ],
        ...(grants?.length ? { grants } : {}),
        ...(isSandboxCard({ kind, fields }) ? { sandbox: true } : {}),
        ...(kind === 'card' ? { last4: fields.cardNumber.slice(-4) } : {}),
        ...(kind === 'card' && localCode ? { hasCode: true } : {}),
    };
}

export function findItem(items, id) {
    const item = items.find((entry) => entry.id === id);
    if (!item) throw new VaultError('not_found');
    return item;
}
