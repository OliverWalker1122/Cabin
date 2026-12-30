import { randomBytes } from 'node:crypto';
import { deriveVaultKey, parseEnvelope, sealItems, unsealItems } from './vaultCrypto.js';
import { MAX_VAULT_BYTES, VaultError } from './vaultPolicy.js';

// A portable backup has separate password-derived encryption. Both salts
// are public. The OS-protected device secret never leaves the current vault.
const PREFIX = 'CABIN-PORTABLE-VAULT-1\n';
export const MAX_ARCHIVE_SIZE = MAX_VAULT_BYTES + PREFIX.length;

export async function archiveVault(items, password) {
    const header = {
        salt: randomBytes(16).toString('base64'),
        deviceKey: randomBytes(32).toString('base64'),
    };
    const portable = items.map(({ id, title, kind, fields }) => ({ id, title, kind, fields }));
    const key = await deriveVaultKey(password, header.deviceKey, header.salt);
    try {
        return PREFIX + sealItems(portable, key, header);
    } finally {
        key.fill(0);
    }
}

export async function restoreArchive(raw, password) {
    if (typeof raw !== 'string' || raw.length > MAX_ARCHIVE_SIZE || !raw.startsWith(PREFIX)) {
        throw new VaultError('invalid_archive');
    }
    let header;
    try {
        header = parseEnvelope(raw.slice(PREFIX.length));
    } catch {
        throw new VaultError('invalid_archive');
    }
    const key = await deriveVaultKey(password, header.deviceKey, header.salt);
    try {
        return unsealItems(header, key).map(({ id, title, kind, fields }) => ({
            id,
            title,
            kind,
            fields,
        }));
    } catch {
        throw new VaultError('invalid_archive');
    } finally {
        key.fill(0);
    }
}
