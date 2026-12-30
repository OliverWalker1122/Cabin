import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MAX_VAULT_BYTES, VaultError } from '../domain/vaultPolicy.js';

export class VaultRepository {
    constructor(directory) {
        this.file = path.join(directory, 'identity-vault.json');
    }

    read() {
        try {
            const stat = fs.lstatSync(this.file, { throwIfNoEntry: false });
            if (!stat) return null;
            if (!stat.isFile() || !stat.size || stat.size > MAX_VAULT_BYTES) {
                throw new VaultError('invalid_vault');
            }
            return fs.readFileSync(this.file, 'utf8');
        } catch (error) {
            if (error instanceof VaultError) throw error;
            throw new VaultError('storage_error');
        }
    }

    // Cabin owns a single-instance lock. Reject stale writes and stage only
    // authenticated ciphertext in the same directory before replacement.
    save(previous, next) {
        if (this.read() !== previous) throw new VaultError('vault_changed');
        const staged = this.file + '.' + randomUUID() + '.tmp';
        try {
            fs.writeFileSync(staged, next, { flag: 'wx', mode: 0o600, flush: true });
            fs.renameSync(staged, this.file);
        } catch {
            try {
                fs.unlinkSync(staged);
            } catch {
                // No file or still locked. The temporary file contains ciphertext only.
            }
            throw new VaultError('storage_error');
        }
    }
}

export function createDeviceKeyStore(safeStorage, platform = process.platform) {
    function available() {
        try {
            if (!safeStorage.isEncryptionAvailable()) return false;
            if (platform !== 'linux') return true;
            const backend = safeStorage.getSelectedStorageBackend?.();
            return ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(backend);
        } catch {
            return false;
        }
    }

    return {
        available,
        wrap(secret) {
            if (!available()) throw new VaultError('keychain_unavailable');
            try {
                const wrapped = safeStorage.encryptString(secret);
                if (
                    !wrapped?.length ||
                    safeStorage.decryptString(Buffer.from(wrapped)) !== secret
                ) {
                    throw new VaultError('keychain_unavailable');
                }
                return wrapped.toString('base64');
            } catch {
                throw new VaultError('keychain_unavailable');
            }
        },
        unwrap(wrapped) {
            if (!available()) throw new VaultError('keychain_unavailable');
            try {
                return safeStorage.decryptString(Buffer.from(wrapped, 'base64'));
            } catch {
                throw new VaultError('keychain_unavailable');
            }
        },
    };
}
