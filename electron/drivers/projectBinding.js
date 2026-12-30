import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { isProfileId } from './profileDirectory.js';

export const PROFILE_FILE = '.cabin-profile.json';
export { isProfileId };

function fail(code) {
    throw Object.assign(new Error(code), { code });
}

export async function readBinding(directory) {
    const filename = path.join(directory, PROFILE_FILE);
    let stat;
    try {
        stat = await fs.lstat(filename);
    } catch (err) {
        if (err.code === 'ENOENT') return null;
        return fail('INVALID_BINDING');
    }
    if (!stat.isFile() || stat.size > 512) fail('INVALID_BINDING');
    let value;
    try {
        value = JSON.parse(await fs.readFile(filename, 'utf8'));
    } catch {
        return fail('INVALID_BINDING');
    }
    if (value?.version !== 1 || !isProfileId(value.profileId) || Object.keys(value).length !== 2)
        fail('INVALID_BINDING');
    return value.profileId.toLowerCase();
}

// Resolve real project paths so a nested checkout, a worktree or a linked
// directory cannot accidentally inherit another repository's identity.
export async function findProjectBinding(directory) {
    let current = await fs.realpath(directory);
    for (;;) {
        const id = await readBinding(current);
        if (id) return id;
        const parent = path.dirname(current);
        if (current === os.homedir() || current === parent) return null;
        try {
            await fs.lstat(path.join(current, '.git'));
            return null;
        } catch (err) {
            if (err.code !== 'ENOENT') fail('INVALID_BINDING');
        }
        current = parent;
    }
}

export async function unbindProject(directory, expected) {
    if (!isProfileId(expected)) fail('PROFILE_REQUIRED');
    // Never remove an inherited binding. A user must target the exact folder.
    const current = await readBinding(directory);
    if (!current || current !== expected.toLowerCase()) fail('PROFILE_MISMATCH');
    try {
        await fs.unlink(path.join(directory, PROFILE_FILE));
    } catch {
        fail('BIND_FAILED');
    }
    return { profileId: current, removed: true };
}

export async function bindProject(directory, profileId) {
    if (!isProfileId(profileId)) fail('PROFILE_REQUIRED');
    const id = profileId.toLowerCase();
    const current = await findProjectBinding(directory);
    if (current === id) return { profileId: id, created: false };
    if (current) fail('PROFILE_MISMATCH');
    const filename = path.join(directory, PROFILE_FILE);
    try {
        await fs.writeFile(
            filename,
            JSON.stringify({ version: 1, profileId: id }, null, 2) + '\n',
            { flag: 'wx', mode: 0o600, flush: true },
        );
    } catch {
        fail('BIND_FAILED');
    }
    return { profileId: id, created: true };
}

export function resolveSelection(bound, requested, pool) {
    if (requested !== undefined && !isProfileId(requested)) fail('PROFILE_REQUIRED');
    if (
        bound &&
        (pool !== undefined || (requested !== undefined && requested.toLowerCase() !== bound))
    )
        fail('PROFILE_MISMATCH');
    if (pool !== undefined) {
        if (
            requested !== undefined ||
            typeof pool !== 'string' ||
            !pool.trim() ||
            pool.length > 100
        )
            fail('POOL_INVALID');
        return { pool: pool.trim() };
    }
    const profileId = bound || requested?.toLowerCase();
    if (!profileId) fail('PROFILE_REQUIRED');
    return { profileId };
}

// Listing is intentionally global. Mutating tools in a pinned project require
// its exact profile. This prevents accidental substitution by name or pool.
export function scopeProjectMessage(message, profileId) {
    if (!profileId) return message;
    if (!isProfileId(profileId) || Array.isArray(message)) fail('PROFILE_MISMATCH');
    if (message?.method !== 'tools/call' || message.params?.name === 'list_profiles')
        return message;
    const params = message.params;
    const args = params?.arguments ?? {};
    if (
        !['start_profile', 'stop_profile', 'manage_profile', 'switch_active_profile'].includes(
            params?.name,
        ) ||
        typeof args !== 'object' ||
        Array.isArray(args) ||
        args.name !== undefined ||
        (args.profileId !== undefined && args.profileId !== profileId) ||
        (params.name === 'manage_profile' &&
            (typeof args.action !== 'string' || ['create', 'clone'].includes(args.action.trim())))
    )
        fail('PROFILE_MISMATCH');
    return { ...message, params: { ...params, arguments: { ...args, profileId } } };
}
