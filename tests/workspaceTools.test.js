import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
    initializeReservedProfile,
    reserveProfileDirectory,
} from '../electron/drivers/profileDirectory.js';
import { previewChrome } from '../electron/drivers/chromeMigration.js';
import { createProfileShortcut, shortcutProfile } from '../electron/drivers/profileShortcut.js';
import { createShortcutQueue, registerWorkspaceIpc } from '../electron/ipc/workspaceIpc.js';

async function fresh(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cabin-workspace-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    return dir;
}
async function sample(t) {
    const folder = await fresh(t);
    const urls = [
        'https://example.invalid/path',
        'javascript:alert(1)',
        'file:///x',
        'https://name@invalid',
        'https://example.invalid/?fixture=x',
        'https://example.invalid/#state',
    ];
    const children = urls.map((url) => ({
        type: 'url',
        name: 'Demo',
        url,
        meta_info: { note: 'excluded' },
    }));
    await fs.writeFile(
        path.join(folder, 'Bookmarks'),
        JSON.stringify({
            roots: { bookmark_bar: { children: [{ type: 'folder', name: 'Folder', children }] } },
        }),
    );
    await fs.writeFile(
        path.join(folder, 'Preferences'),
        JSON.stringify({
            browser: { show_home_button: true, other: 'excluded' },
            bookmark_bar: { show_on_all_tabs: false },
            extensions: { fixture: 'excluded' },
        }),
    );
    await fs.writeFile(path.join(folder, 'Unrelated'), 'untouched');
    return folder;
}
test('Chrome migration only writes allowlisted display preferences and bookmarks to a new directory', async (t) => {
    const source = await sample(t);
    const plan = await previewChrome(source);
    assert.deepEqual(plan.summary, { bookmarks: 1, preferences: 2, skipped: 5 });
    const target = await fresh(t);
    await plan.initialize(target);
    const contents = path.join(target, 'Default');
    assert.deepEqual((await fs.readdir(contents)).sort(), ['Bookmarks', 'Preferences']);
    const json = JSON.parse(await fs.readFile(path.join(contents, 'Bookmarks'), 'utf8'));
    assert.equal(
        json.roots.bookmark_bar.children[0].children[0].url,
        'https://example.invalid/path',
    );
    const prefs = JSON.parse(await fs.readFile(path.join(contents, 'Preferences'), 'utf8'));
    assert.deepEqual(prefs, {
        browser: { show_home_button: true },
        bookmark_bar: { show_on_all_tabs: false },
    });
    assert.ok(!JSON.stringify(json).includes('excluded'));
    await assert.rejects(plan.initialize(target), { code: 'EEXIST' });
    await assert.rejects(previewChrome(await fresh(t)));
});
test('an interrupted import rolls back its reservation and preserves other profiles', async (t) => {
    const root = await fresh(t);
    const source = await sample(t);
    const plan = await previewChrome(source);
    const reserve = () => reserveProfileDirectory(root, () => false);
    const repo = {
        hasDataDir: () => false,
        insert: () => {
            throw new Error('insert failed');
        },
    };
    const missing = reserve();
    await assert.rejects(
        initializeReservedProfile(root, missing, plan.initialize, repo),
        /insert failed/,
    );
    await assert.rejects(fs.stat(missing.dataDir), { code: 'ENOENT' });
    const partial = reserve();
    await assert.rejects(
        initializeReservedProfile(
            root,
            partial,
            async (dir) => {
                await fs.mkdir(path.join(dir, 'Default'));
                throw new Error('interrupted');
            },
            repo,
        ),
        /interrupted/,
    );
    await assert.rejects(fs.stat(partial.dataDir), { code: 'ENOENT' });
    const existing = reserve();
    await fs.writeFile(path.join(existing.dataDir, 'keep'), 'untouched');
    await assert.rejects(initializeReservedProfile(root, existing, plan.initialize, repo), /empty/);
    assert.equal(await fs.readFile(path.join(existing.dataDir, 'keep'), 'utf8'), 'untouched');
    await assert.rejects(
        initializeReservedProfile(root, { ...reserve(), dataDir: source }, plan.initialize, repo),
        /Invalid/,
    );
    assert.equal((await previewChrome(source)).summary.bookmarks, 1);
    const committed = reserve();
    let owned = false;
    await assert.rejects(
        initializeReservedProfile(root, committed, plan.initialize, {
            hasDataDir: () => owned,
            insert() {
                owned = true;
                throw new Error('after commit');
            },
        }),
        /after commit/,
    );
    assert.ok((await fs.stat(path.join(committed.dataDir, 'Default', 'Bookmarks'))).isFile());
});
test('migration IPC preview discloses counts only and tickets are single-use and sender-bound', async (t) => {
    const folder = await sample(t);
    const dest = await fresh(t);
    const senderFrame = {};
    const sender = { mainFrame: senderFrame };
    const win = { webContents: sender, isDestroyed: () => false, isFocused: () => true };
    const event = { sender, senderFrame };
    let invoke;
    const id = randomUUID();
    registerWorkspaceIpc({
        ipcMain: {
            handle: (_, handler) => {
                invoke = handler;
            },
        },
        getMainWindow: () => win,
        dialog: { showOpenDialog: async () => ({ filePaths: [folder] }) },
        environmentService: {
            createEnvironment: async (name, group, _, opts, init) => {
                assert.equal(name, 'Demo');
                assert.equal(group, 'Chrome');
                assert.equal(opts.browserEngine, 'system-chrome');
                await init(dest);
                return { id };
            },
        },
    });
    const result = await invoke(event, 'preview');
    assert.ok(result.ok && result.ticket);
    assert.ok(!JSON.stringify(result).includes('example.invalid'));
    const payload = { ticket: result.ticket, name: 'Demo' };
    assert.equal((await invoke({ ...event, sender: {} }, 'import', payload)).ok, false);
    assert.equal((await invoke(event, 'import', payload)).id, id);
    assert.equal((await invoke(event, 'import', payload)).ok, false);
});
test('shortcuts use validated UUIDs only, never overwrite and never pass user labels as arguments', async (t) => {
    const desktop = await fresh(t);
    const id = randomUUID();
    const profile = { id, name: 'Work ../ "name" % shortcut' };
    const input = {
        desktop,
        profile,
        executable: 'C:\\Local App\\Cabin.exe',
        project: 'C:\\Local Project',
    };
    const writeShortcut = (filename, mode, options) => {
        assert.equal(path.dirname(filename), desktop);
        assert.ok(!options.args.includes('Work'));
        assert.equal(options.args, '"C:\\Local Project" --cabin-profile=' + id);
        return true;
    };
    await createProfileShortcut({ ...input, platform: 'win32', writeShortcut });
    await assert.rejects(
        createProfileShortcut({ ...input, platform: 'win32', writeShortcut: assert.fail }),
        { code: 'EEXIST' },
    );
    for (const platform of ['darwin', 'linux']) {
        await createProfileShortcut({
            ...input,
            platform,
            executable: "/opt/Cabin's app",
            project: '',
        });
    }
    const files = await fs.readdir(desktop);
    assert.equal(files.length, 3);
    const flag = '--cabin-profile=' + id;
    assert.equal(shortcutProfile([flag, flag]), null);
    assert.equal(shortcutProfile(['--cabin-profile=foo']), null);
    let changes = 0;
    const queue = createShortcutQueue([flag], () => changes++);
    assert.equal(queue.take(), id);
    assert.equal(queue.take(), null);
    queue.receive([flag]);
    assert.equal(changes, 1);
    assert.equal(queue.take(), id);
});
