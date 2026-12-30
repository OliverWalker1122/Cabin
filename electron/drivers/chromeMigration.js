import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
    createEmptyBookmarksDocument,
    toChromiumTimestamp,
} from '../domain/profileTemplatePolicy.js';

const MAX_SIZE = 12 * 1024 * 1024;

async function readJson(directory, name) {
    const filename = path.join(directory, name);
    let info;
    try {
        info = await fs.lstat(filename);
    } catch (err) {
        if (err.code === 'ENOENT') return {};
        throw err;
    }
    if (!info.isFile() || info.size > MAX_SIZE) throw new Error('Invalid Chrome file');
    return JSON.parse(await fs.readFile(filename, 'utf8'));
}

// Import only selected display preferences. Never enumerate the source folder
// or carry over arbitrary preferences, extension state, account or sync data.
export async function previewChrome(directory) {
    if (!(await fs.lstat(directory)).isDirectory()) throw new Error('Expected a profile directory');
    const raw = await readJson(directory, 'Bookmarks');
    const prefs = await readJson(directory, 'Preferences');
    const preferences = {};
    const summary = { bookmarks: 0, skipped: 0, preferences: 0 };
    for (const [group, key] of [
        ['bookmark_bar', 'show_on_all_tabs'],
        ['browser', 'show_home_button'],
        ['browser', 'show_forward_button'],
    ]) {
        if (typeof prefs?.[group]?.[key] === 'boolean') {
            preferences[group] ??= {};
            preferences[group][key] = prefs[group][key];
            summary.preferences++;
        }
    }
    const stamp = toChromiumTimestamp();
    const bookmarks = createEmptyBookmarksDocument(stamp);
    let sequence = 3;
    function children(items, depth) {
        if (!Array.isArray(items)) return [];
        if (depth > 32) throw new Error('Profile too deep');
        const out = [];
        for (const item of items) {
            if (++sequence > 20003) throw new Error('Profile too large');
            const clean = {
                name:
                    typeof item?.name === 'string'
                        ? item.name.replace(/\p{Cc}/gu, '').slice(0, 512)
                        : '',
                id: String(sequence),
                guid: randomUUID(),
                date_added: stamp,
                date_last_used: '0',
            };
            if (item?.type === 'folder') {
                const inner = children(item.children, depth + 1);
                if (inner.length)
                    out.push({ ...clean, type: 'folder', children: inner, date_modified: stamp });
                continue;
            }
            try {
                if (item?.type !== 'url' || typeof item.url !== 'string' || item.url.length > 4096)
                    throw new Error();
                const url = new URL(item.url);
                if (
                    !['https:', 'http:'].includes(url.protocol) ||
                    url.username ||
                    url.password ||
                    url.search ||
                    url.hash
                )
                    throw new Error();
                out.push({ ...clean, type: 'url', url: url.href });
                summary.bookmarks++;
            } catch {
                summary.skipped++;
            }
        }
        return out;
    }
    for (const root of Object.keys(bookmarks.roots))
        bookmarks.roots[root].children = children(raw?.roots?.[root]?.children, 0);
    if (!summary.bookmarks && !summary.preferences) throw new Error('Nothing eligible');
    return {
        summary,
        async initialize(newDirectory) {
            const dest = path.join(newDirectory, 'Default');
            // A destination must be new. Do not touch an existing profile.
            await fs.mkdir(dest, { mode: 0o700 });
            const options = { flag: 'wx', mode: 0o600, flush: true };
            if (summary.bookmarks)
                await fs.writeFile(
                    path.join(dest, 'Bookmarks'),
                    JSON.stringify(bookmarks),
                    options,
                );
            if (summary.preferences)
                await fs.writeFile(
                    path.join(dest, 'Preferences'),
                    JSON.stringify(preferences),
                    options,
                );
        },
    };
}
