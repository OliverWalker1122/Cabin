import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, realpath, rename, rm, rmdir, statfs } from 'node:fs/promises';
import path from 'node:path';
import { privateProfileFolders } from '../domain/browserControl.js';
import { isEphemeralChromiumLockName, isSameDirectory } from '../domain/storagePathPolicy.js';
import { browserProfilePath, prepareBrowserProfile } from './browserAdapter.js';
import { isProfileId } from './profileDirectory.js';

const store = '.cabin-kernel-snapshots';
const excluded = new Set([store, ...privateProfileFolders.map(item => item.name)]);
const invalid = () => new Error('升级快照不完整或目录不安全，已停止操作并保留现场');
const modes = { mode: 0o700 };

async function exists(file) {
    try { return await lstat(file); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function directory(dir, create = false) {
    if (create) {
        try { await mkdir(dir, modes); }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    if (!(await lstat(dir)).isDirectory() || !isSameDirectory(dir, await realpath(dir))) throw invalid();
}

// Derive every path from the managed environment. Neither an IPC argument nor
// a restored configuration may designate a source or a deletion destination.
async function location(profile, token, create = false) {
    if (!isProfileId(token) || !isProfileId(profile.id)) throw invalid();
    const root = profile.dataDir;
    await directory(root);
    const parent = path.join(root, store);
    if (!create && !await exists(parent)) return null;
    await directory(parent, create);
    const slot = path.join(parent, token);
    if (!create && !await exists(slot)) return null;
    if (create) await mkdir(slot, modes);
    await directory(slot);
    const owner = path.join(slot, '.owner-' + profile.id);
    if (create) await mkdir(owner, modes);
    else if ((await readdir(slot)).length) await directory(owner);
    return { parent, slot, owner, data: path.join(slot, 'data'), discard: path.join(slot, 'discard') };
}

async function topEntries(dir, root, provider) {
    const items = [];
    for (const name of (await readdir(dir)).sort()) {
        // Legacy Chromium stores its user data at the environment root.
        // A rollback must not overwrite other providers or the snapshot store.
        if (dir === root && excluded.has(name.toLowerCase())) continue;
        if (provider === 'camoucat' ? ['lock', '.parentlock', 'parent.lock'].includes(name)
            : isEphemeralChromiumLockName(name)) continue;
        items.push(name);
    }
    return items;
}

async function walk(base, relative, visit) {
    const file = path.join(base, relative);
    const info = await lstat(file);
    const name = path.basename(relative);
    if ((!info.isDirectory() && !info.isFile()) || (info.isFile() && info.nlink !== 1) ||
        /^(?:\.env|credentials|auth\.json$|id_(rsa|dsa|ed25519|ecdsa)$)|\.(pem|key)$/i.test(name)) throw invalid();
    await visit(file, relative, info);
    if (info.isDirectory()) {
        for (const child of (await readdir(file)).sort()) {
            await walk(base, path.join(relative, child), visit);
        }
    }
}

// Tree digest is bound to the private SQLite transaction. A partially restored
// tree can be rechecked as the disjoint union of the two directories.
async function digest(data, active, profile, operation) {
    await directory(data);
    const { token, from, to, provider } = operation;
    const hash = createHash('sha256');
    hash.update(JSON.stringify([profile.id, provider, token, from, to]) + '\n');
    const entries = new Map((await readdir(data)).map(name => [name, data]));
    if (active) {
        for (const name of await topEntries(active, profile.dataDir, provider)) {
            if (entries.has(name)) throw invalid();
            entries.set(name, active);
        }
    }
    for (const name of [...entries.keys()].sort()) {
        await walk(entries.get(name), name, async (file, relative, info) => {
            hash.update(JSON.stringify([relative, info.isDirectory() ? 'dir' : info.size]) + '\n');
            if (info.isFile()) for await (const chunk of createReadStream(file)) hash.update(chunk);
        });
    }
    return hash.digest('hex');
}

export function assertSnapshotSpace(bytes, stats) {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || !(stats.bavail * stats.bsize >= bytes + 256 * 1024 ** 2)) {
        throw new Error('环境所在磁盘空间不足，无法安全创建升级快照');
    }
}

export async function createKernelSnapshot(profile, operation) {
    const { token, provider } = operation;
    const { data } = await location(profile, token, true);
    const active = await prepareBrowserProfile(profile.dataDir, provider);
    await directory(active);
    const names = await topEntries(active, profile.dataDir, provider);
    let bytes = 0;
    for (const name of names) {
        await walk(active, name, (_file, _relative, info) => { bytes += Math.max(info.size, 4096); });
    }
    assertSnapshotSpace(bytes, await statfs(active));
    await mkdir(data, modes);
    for (const name of names) {
        await walk(active, name, async (file, relative, info) => {
            const to = path.join(data, relative);
            if (info.isDirectory()) await mkdir(to, modes);
            else {
                await copyFile(file, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
                const after = await lstat(file);
                if (!after.isFile() || after.dev !== info.dev || after.ino !== info.ino ||
                    after.size !== info.size || after.mtimeMs !== info.mtimeMs) throw invalid();
            }
        });
    }
    return { digest: await digest(data, null, profile, operation), bytes };
}

export async function restoreKernelSnapshot(profile, operation, checkpoint, assertIdle) {
    const { token, provider, phase } = operation;
    const paths = await location(profile, token);
    if (!paths || !operation.digest) throw invalid();
    const { data, discard } = paths;
    const active = browserProfilePath(profile.dataDir, provider);
    await directory(active);
    const restoring = phase === 'restoring';
    if (operation.digest !== await digest(data, restoring && active, profile, operation)) throw invalid();
    await assertIdle();
    if (!restoring) {
        await directory(discard, true);
        if (phase !== 'moving') checkpoint('moving');
        for (const name of await topEntries(active, profile.dataDir, provider)) {
            const to = path.join(discard, name);
            if (await exists(to)) throw invalid();
            await rename(path.join(active, name), to);
        }
        checkpoint('restoring');
    }
    for (const name of await readdir(data)) {
        const to = path.join(active, name);
        if (await exists(to)) throw invalid();
        await rename(path.join(data, name), to);
    }
    if (operation.digest !== await digest(data, active, profile, operation)) throw invalid();
}

export async function removeKernelSnapshot(profile, token) {
    const paths = await location(profile, token);
    if (!paths) return;
    const { slot, data, discard, parent, owner } = paths;
    for (const dir of [data, discard]) {
        if (!await exists(dir)) continue;
        await directory(dir);
        await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
    if (await exists(owner)) await rmdir(owner);
    await rmdir(slot);
    // Other snapshots may still be referenced.
    try { await rmdir(parent); } catch (error) {
        if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes(error.code)) throw error;
    }
}
