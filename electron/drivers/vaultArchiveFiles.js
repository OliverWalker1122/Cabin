import fs from 'node:fs/promises';
import { MAX_ARCHIVE_SIZE } from '../domain/vaultArchive.js';
import { VaultError } from '../domain/vaultPolicy.js';

export function createArchiveFiles(dialog) {
    const filters = [{ name: 'Cabin vault', extensions: ['cav'] }];
    return {
        async write(window, encrypted) {
            const { canceled, filePath } = await dialog.showSaveDialog(window, {
                filters,
                defaultPath: 'Cabin-' + new Date().toISOString().slice(0, 10) + '.cav',
            });
            if (canceled || !filePath) return false;
            if (!filePath.toLowerCase().endsWith('.cav')) throw new VaultError('invalid_archive');
            try {
                await fs.writeFile(filePath, encrypted, { mode: 0o600, flag: 'wx', flush: true });
            } catch (err) {
                throw new VaultError(err.code === 'EEXIST' ? 'file_exists' : 'storage_error');
            }
            return true;
        },
        async read(window) {
            const { canceled, filePaths } = await dialog.showOpenDialog(window, {
                filters,
                properties: ['openFile'],
            });
            if (canceled || filePaths.length !== 1) return null;
            const stat = await fs.lstat(filePaths[0]);
            if (
                !stat.isFile() ||
                stat.size > MAX_ARCHIVE_SIZE ||
                !filePaths[0].toLowerCase().endsWith('.cav')
            ) {
                throw new VaultError('invalid_archive');
            }
            return fs.readFile(filePaths[0], 'utf8');
        },
    };
}
