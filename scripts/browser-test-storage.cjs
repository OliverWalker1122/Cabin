'use strict';

// Local test storage is never derived from a Cabin data path or a CLI profile.
// A checkout can opt into one fixed Windows drive. A missing or redirected
// drive is an error, never a reason to fall back to the system temp folder.
const fs = require('node:fs');
const path = require('node:path');

const marker = '.cabin-browser-test-root';
const ownership = 'Cabin isolated browser tests v1\n';

function configuredDrive(value) {
    const drive = value.trim().toUpperCase();
    if (!/^[A-Z]:$/.test(drive)) throw new Error('Expected a Windows drive letter in .cabin-test-drive.local');
    return drive + '\\';
}

function checkedDir(directory) {
    if (!fs.lstatSync(directory).isDirectory() || path.relative(directory, fs.realpathSync.native(directory)) !== '') {
        throw new Error('Refusing redirected browser test storage');
    }
    return directory;
}

function ownedDir(directory) {
    const flag = path.join(directory, marker);
    if (!fs.lstatSync(directory, { throwIfNoEntry: false })) {
        fs.mkdirSync(directory, { mode: 0o700 });
        fs.writeFileSync(flag, ownership, { flag: 'wx', mode: 0o600 });
    }
    checkedDir(directory);
    if (!fs.lstatSync(flag, { throwIfNoEntry: false })?.isFile() ||
        fs.readFileSync(flag, 'utf8') !== ownership) {
        throw new Error('Refusing unmarked browser test storage');
    }
    return directory;
}

function configuredRoot() {
    if (process.platform !== 'win32') return undefined;
    const file = path.resolve(__dirname, '../.cabin-test-drive.local');
    const config = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!config) return undefined;
    if (!config.isFile() || config.size > 16) throw new Error('Invalid local browser test drive configuration');
    const drive = configuredDrive(fs.readFileSync(file, 'utf8'));
    checkedDir(drive);
    return ownedDir(path.join(drive, 'CabinBrowserTests'));
}

function previewRoot(root = configuredRoot()) {
    if (!root) {
        const base = path.join(fs.realpathSync.native(path.resolve(__dirname, '..')), '.tmp');
        fs.mkdirSync(base, { recursive: true, mode: 0o700 });
        root = ownedDir(path.join(checkedDir(base), 'browser-tests'));
    }
    return ownedDir(path.join(ownedDir(root), 'preview-' + process.platform + '-' + process.arch));
}

function requireSpace(directory, minimumGiB, storage = fs.statfsSync(directory)) {
    if (storage.bavail * storage.bsize < minimumGiB * (1024 ** 3)) {
        throw new Error('Insufficient free space on the browser test drive. Need at least ' + minimumGiB + ' GiB.');
    }
}

// Called under the existing Windows supervisor lock. Only the current run's
// scratch directory is ever removed. Interrupted cleanup blocks accumulation.
function beginSession(root, args) {
    ownedDir(root);
    const heavy = args.some(arg => /^--(?:browser|preview)-archive=/.test(arg));
    requireSpace(root, heavy ? 12 : 2);
    const scratch = path.join(root, 'session');
    if (fs.lstatSync(scratch, { throwIfNoEntry: false })) {
        throw new Error('Previous browser test session remains. Inspect ' + scratch + ' before starting again.');
    }
    fs.mkdirSync(scratch, { mode: 0o700 });
    const original = fs.statSync(scratch, { bigint: true });
    return {
        scratch,
        finish() {
            ownedDir(root);
            const current = fs.statSync(checkedDir(scratch), { bigint: true });
            if (original.dev !== current.dev || original.ino !== current.ino) {
                throw new Error('Browser test session directory changed during the test');
            }
            if (args.includes('--keep-temp')) {
                fs.renameSync(scratch, path.join(root, 'retained-' + Date.now()));
                return;
            }
            fs.rmSync(scratch, { recursive: true, maxRetries: 8, retryDelay: 200 });
        },
    };
}

module.exports = { beginSession, checkedDir, configuredDrive, configuredRoot, ownedDir, previewRoot, requireSpace };
