import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { MAX_VAULT_BYTES, validateVaultContents, VaultError } from './vaultPolicy.js';

const derive = promisify(scrypt);
const AAD = Buffer.from('cabin/local-vault/v1', 'utf8');

function decode(text, length) {
    if (typeof text !== 'string' || !text || text.length > MAX_VAULT_BYTES) {
        throw new VaultError('invalid_vault');
    }
    const bytes = Buffer.from(text, 'base64');
    if (bytes.toString('base64') !== text || (length && bytes.length !== length)) {
        throw new VaultError('invalid_vault');
    }
    return bytes;
}

export function parseEnvelope(raw) {
    try {
        const envelope = JSON.parse(raw);
        if (envelope.version !== 1) throw new VaultError('invalid_vault');
        decode(envelope.salt, 16);
        decode(envelope.deviceKey);
        decode(envelope.iv, 12);
        decode(envelope.tag, 16);
        decode(envelope.content);
        return envelope;
    } catch {
        throw new VaultError('invalid_vault');
    }
}

// v1 requires both the OS-wrapped secret and the user's passphrase.
// KDF parameters are fixed, never selected by data read from disk.
export async function deriveVaultKey(passphrase, deviceSecret, salt) {
    if (
        typeof passphrase !== 'string' ||
        passphrase.length > 1024 ||
        passphrase.trim().length < 10
    ) {
        throw new VaultError('weak_passphrase');
    }
    const secret = decode(deviceSecret, 32);
    const material = Buffer.concat([decode(salt, 16), secret]);
    secret.fill(0);
    try {
        return await derive(passphrase, material, 32, {
            N: 131072,
            r: 8,
            p: 1,
            maxmem: 192 * 1024 * 1024,
        });
    } finally {
        material.fill(0);
    }
}

export function sealItems(items, key, { salt, deviceKey }) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(AAD);
    const payload = Buffer.from(JSON.stringify(items));
    try {
        const content = Buffer.concat([cipher.update(payload), cipher.final()]);
        const envelope = JSON.stringify({
            version: 1,
            salt,
            deviceKey,
            iv: iv.toString('base64'),
            tag: cipher.getAuthTag().toString('base64'),
            content: content.toString('base64'),
        });
        if (envelope.length > MAX_VAULT_BYTES) throw new VaultError('vault_full');
        return envelope;
    } finally {
        payload.fill(0);
    }
}

export function unsealItems(envelope, key) {
    let payload;
    try {
        const cipher = createDecipheriv('aes-256-gcm', key, decode(envelope.iv, 12));
        cipher.setAAD(AAD);
        cipher.setAuthTag(decode(envelope.tag, 16));
        payload = cipher.update(decode(envelope.content));
        cipher.final();
        return validateVaultContents(JSON.parse(payload.toString('utf8')));
    } catch {
        // A wrong password and failed authentication are deliberately indistinguishable.
        throw new VaultError('unlock_failed');
    } finally {
        payload?.fill(0);
    }
}
