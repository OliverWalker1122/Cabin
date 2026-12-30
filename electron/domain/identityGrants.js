import { randomUUID } from 'node:crypto';
import { VaultError } from './vaultError.js';

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function normalizeOrigin(input) {
    if (
        typeof input !== 'string' ||
        input.length > 2048 ||
        /[\s?#\\]/.test(input) ||
        !/^https?:\/\/[^/]+\/?$/i.test(input)
    )
        throw new VaultError('invalid_scope');
    try {
        const url = new URL(input);
        const local = url.hostname === '127.0.0.1' || url.hostname === '[::1]';
        if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error();
        if (url.username || url.password || url.pathname !== '/' || url.search || url.hash)
            throw new Error();
        return url.origin;
    } catch {
        throw new VaultError('invalid_scope');
    }
}

export function grantScope(input) {
    if (
        typeof input?.clientId !== 'string' ||
        !/^[a-zA-Z0-9_.-]{1,48}$/.test(input.clientId) ||
        typeof input.profileId !== 'string' ||
        !UUID.test(input.profileId)
    ) {
        throw new VaultError('invalid_scope');
    }
    return {
        profileId: input.profileId,
        origin: normalizeOrigin(input.origin),
        clientId: input.clientId,
    };
}

export function matchesScope(grant, scope) {
    return (
        grant.profileId === scope.profileId &&
        grant.clientId === scope.clientId &&
        grant.origin === scope.origin
    );
}

export function createGrant(input, item, now, restoring = false) {
    const scope = grantScope(input);
    if (
        item.kind !== 'identity' ||
        !Array.isArray(input.fields) ||
        !input.fields.length ||
        input.fields.length > 24 ||
        !input.fields.every((key) => typeof key === 'string' && Object.hasOwn(item.fields, key))
    ) {
        throw new VaultError('invalid_scope');
    }
    const alias = typeof input.alias === 'string' ? input.alias.trim() : '';
    if (!/^[\p{L}\p{N} ._-]{1,40}$/u.test(alias) || /\d{8}/.test(alias)) {
        throw new VaultError('invalid_scope');
    }
    const id = restoring ? input.id : randomUUID();
    if (
        typeof id !== 'string' ||
        !UUID.test(id) ||
        (restoring && !Number.isSafeInteger(input.createdAt))
    )
        throw new VaultError('invalid_scope');
    return {
        id,
        ...scope,
        alias,
        fields: [...new Set(input.fields)],
        remember: input.remember === true,
        createdAt: restoring ? Number(input.createdAt) : now,
    };
}
