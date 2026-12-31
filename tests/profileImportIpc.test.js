import assert from 'node:assert/strict';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { registerProfileImportIpc } from '../electron/ipc/profileImportIpc.js';

const rejected = (code) => ({ ok: false, code });
const expired = rejected('expired');
const unavailable = rejected('unavailable');

// Exercise the real file reader and handlers with a simulated native picker.
// Cloning the payloads models Electron's boundary between the two processes.
async function fixture(t, contents = 'name\nNorth\nSouth', extension = 'csv') {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'cabin-import-'));
    const file = path.join(dir, 'profiles.' + extension);
    await writeFile(file, contents);
    const rendererUrl = 'file:///fixture/index.html';
    const frame = { url: rendererUrl + '#profiles' };
    const sender = { mainFrame: frame };
    const win = {
        webContents: sender,
        isDestroyed: () => false,
        isFocused: () => true,
        isVisible: () => true,
    };
    const handlers = new Map();
    const ui = {
        now: 0,
        win,
        file,
        event: { sender, senderFrame: frame },
        dialogs: [],
        choice: { canceled: false, filePaths: [file] },
        existing: [],
        proxies: [],
        created: [],
    };
    const clear = registerProfileImportIpc({
        ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
        dialog: {
            async showOpenDialog(owner, options) {
                ui.dialogs.push({ owner, options });
                if (ui.chooseHook) await ui.chooseHook();
                return ui.choice;
            },
        },
        getMainWindow: () => win,
        rendererUrl,
        environmentService: {
            async getAllEnvironments() {
                if (ui.listHook) await ui.listHook();
                return [...ui.existing, ...ui.created];
            },
            async createEnvironment(name, groupName, notes, options) {
                if (ui.createHook) await ui.createHook(name);
                const profile = { name, groupName, notes, ...options };
                ui.created.push(profile);
                return profile;
            },
        },
        proxyService: { list: () => ui.proxies },
        now: () => ui.now,
    });
    t.after(async () => {
        clear();
        await unlink(file);
        await rmdir(dir);
    });
    const invoke = async (action, event, ...args) =>
        structuredClone(
            await handlers.get('profiles:' + action + '-import')(event, ...structuredClone(args)),
        );
    ui.choose = (event = ui.event, ...args) => invoke('choose', event, ...args);
    ui.apply = (ticket, args = [{ row: 2 }], event = ui.event) =>
        invoke('apply', event, ticket, args);
    ui.cancel = (ticket, event = ui.event) => invoke('cancel', event, ticket);
    ui.reload = () => {
        sender.mainFrame = { url: frame.url };
        ui.event = { sender, senderFrame: sender.mainFrame };
    };
    ui.clear = clear;
    return ui;
}

test('only the visible, focused Cabin top frame may choose or import', async (t) => {
    const ui = await fixture(t);
    const event = ui.event;
    const wrongFrame = { ...event, senderFrame: { ...event.senderFrame } };
    const wrongSender = { ...event, sender: {} };
    for (const wrong of [wrongFrame, wrongSender])
        assert.deepEqual(await ui.choose(wrong), unavailable);
    for (const method of ['isFocused', 'isVisible', 'isDestroyed']) {
        const real = ui.win[method];
        ui.win[method] = () => !real();
        assert.deepEqual(await ui.choose(), unavailable);
        ui.win[method] = real;
    }
    const original = event.senderFrame.url;
    event.senderFrame.url = 'https://outside.example.test/';
    assert.deepEqual(await ui.choose(), unavailable);
    event.senderFrame.url = original;
    assert.equal(ui.dialogs.length, 0);
    const preview = await ui.choose();
    assert.equal(preview.ok, true);
    assert.equal(ui.dialogs[0].owner, ui.win);
    assert.deepEqual(ui.dialogs[0].options.properties, ['openFile']);
    assert.deepEqual(ui.dialogs[0].options.filters[0].extensions, ['csv', 'tsv', 'json']);
    await ui.cancel(preview.ticket, wrongFrame);
    assert.deepEqual(await ui.apply(preview.ticket, [{ row: 2 }], wrongFrame), unavailable);
    ui.win.isFocused = () => false;
    assert.deepEqual(await ui.apply(preview.ticket), unavailable);
    ui.win.isFocused = () => true;
    assert.equal((await ui.apply(preview.ticket)).created, 1);
});

test('picker cancellation, unavailable paths, bad UTF-8, malformed and oversized files report fixed codes', async (t) => {
    const ui = await fixture(t);
    ui.choice = { canceled: true, filePaths: [] };
    assert.deepEqual(await ui.choose(), rejected('cancelled'));
    ui.choice = { canceled: false, filePaths: [ui.file, ui.file] };
    assert.deepEqual(await ui.choose(), rejected('cancelled'));
    for (const file of ['relative.csv', ui.file + '.xlsx', ui.file + '.missing.json']) {
        ui.choice.filePaths = [file];
        assert.deepEqual(await ui.choose(), rejected('invalid_file'));
    }
    ui.choice.filePaths = [ui.file];
    for (const [file, code] of [
        [Buffer.from([0xc3, 0x28]), 'invalid_file'],
        ['name,notes\nA,"unterminated', 'invalid_file'],
        ['groupName\nOffice', 'missing_columns'],
        [Buffer.alloc(4 * 1024 * 1024 + 1), 'too_many'],
        ['name\n' + 'A\n'.repeat(501), 'too_many'],
    ]) {
        await writeFile(ui.file, file);
        assert.deepEqual(await ui.choose(), rejected(code));
    }
    assert.deepEqual(ui.created, []);
});

test('one-use preview expires in ten minutes and belongs to its original desktop document', async (t) => {
    const ui = await fixture(t);
    const first = await ui.choose();
    assert.deepEqual(await ui.apply('another'), expired);
    ui.now += 10 * 60_000;
    assert.deepEqual(await ui.apply(first.ticket), expired);
    const cancelled = await ui.choose();
    await ui.cancel(cancelled.ticket);
    assert.deepEqual(await ui.apply(cancelled.ticket), expired);
    const replaced = await ui.choose();
    const reloaded = await ui.choose();
    assert.deepEqual(await ui.apply(replaced.ticket), expired);
    ui.reload();
    assert.deepEqual(await ui.apply(reloaded.ticket), expired);
    const cleared = await ui.choose();
    ui.clear();
    assert.deepEqual(await ui.apply(cleared.ticket), expired);
    assert.deepEqual(ui.created, []);
    const live = await ui.choose();
    ui.now += 10 * 60_000 - 1;
    assert.equal((await ui.apply(live.ticket)).created, 1);
    assert.deepEqual(await ui.apply(live.ticket), expired);
});

test('a replaced document cannot receive results from an open picker or pending profile lookup', async (t) => {
    const ui = await fixture(t);
    ui.chooseHook = () => ui.reload();
    assert.deepEqual(await ui.choose(), unavailable);
    ui.chooseHook = null;
    ui.listHook = () => ui.reload();
    assert.deepEqual(await ui.choose(), unavailable);
    assert.deepEqual(ui.created, []);
});

test('overlapping choose and apply requests cannot create a second ticket or duplicate writes', async (t) => {
    const ui = await fixture(t);
    let release;
    ui.chooseHook = () =>
        new Promise((resolve) => {
            release = resolve;
        });
    const choosing = ui.choose();
    assert.deepEqual(await ui.choose(), unavailable);
    assert.deepEqual(await ui.apply('busy'), unavailable);
    release();
    const { ticket } = await choosing;
    ui.chooseHook = null;
    let entered;
    const started = new Promise((resolve) => {
        entered = resolve;
    });
    ui.createHook = () =>
        new Promise((resolve) => {
            release = resolve;
            entered();
        });
    const applying = ui.apply(ticket);
    await started;
    assert.deepEqual(await ui.choose(), unavailable);
    assert.deepEqual(await ui.apply(ticket), unavailable);
    release();
    assert.equal((await applying).created, 1);
    assert.equal(ui.dialogs.length, 1);
    assert.equal(ui.created.length, 1);
});

test('JSON preview omits source paths and sensitive columns. Applying uses the main-process snapshot', async (t) => {
    const source = {
        data: {
            list: [
                {
                    name: 'Studio',
                    profile_no: '2',
                    group_name: 'Work',
                    tags: ['QA'],
                    remark: 'Routine',
                    user_proxy_config: { proxy_soft: 'no_proxy' },
                    username: 'discard-a',
                    password: 'discard-b',
                    cookie: 'discard-c',
                    fingerprint_config: { display: 'discard-d' },
                    open_urls: ['https://discard.example.test'],
                },
            ],
        },
    };
    const ui = await fixture(t, JSON.stringify(source), 'json');
    const preview = await ui.choose(ui.event, { filePaths: ['ignored.csv'] });
    assert.equal(preview.source, 'adspower');
    assert.equal(preview.ignored, true);
    assert.doesNotMatch(JSON.stringify(preview), /discard|cabin-import-|profiles\.json/);
    preview.rows[0].name = 'Changed in preview';
    await writeFile(ui.file, '[]');
    const result = await ui.apply(preview.ticket, [
        { row: 1, name: 'Changed in selection', notes: 'ignored', fingerprintConfig: {} },
    ]);
    assert.equal(result.created, 1);
    assert.deepEqual(ui.created, [
        { name: 'Studio', groupName: 'Work', notes: 'Routine', tags: ['QA'], proxyId: undefined },
    ]);
});

test('invalid row selections are rejected before any writes and cannot replay the ticket', async (t) => {
    const ui = await fixture(t);
    for (const bad of [
        null,
        [],
        {},
        [null],
        [{ row: '2' }],
        [{ row: 1 }],
        [{ row: 2 }, { row: 2 }],
        [{ row: 2 }, { row: 77 }],
        [{ row: 2, proxyId: 123 }],
        [{ row: 2 }, { row: 3 }, { row: 4 }],
    ]) {
        const { ticket } = await ui.choose();
        assert.deepEqual(await ui.apply(ticket, bad), rejected('invalid_file'));
        assert.deepEqual(await ui.apply(ticket), expired);
    }
    assert.deepEqual(ui.created, []);
});

test('TSV import protects existing, repeated, invalid and concurrently created profiles', async (t) => {
    const ui = await fixture(
        t,
        '\ufeff环境名称\t分组\nNorth\tOne\nＳＯＵＴＨ\tTwo\nsouth\tThree\n\tFour\n=BAD()\tFive\nWest\tSix',
        'tsv',
    );
    ui.existing = [{ name: ' north ' }];
    const preview = await ui.choose();
    assert.deepEqual(
        preview.rows.map((r) => r.issue),
        ['existing', undefined, 'duplicate', 'missing_name', 'invalid_value', undefined],
    );
    ui.existing.push({ name: 'SOUTH' });
    const result = await ui.apply(
        preview.ticket,
        preview.rows.map(({ row }) => ({ row })),
    );
    assert.equal(result.created, 1);
    assert.deepEqual(
        result.skipped.map((s) => s.row),
        [2, 3, 4, 5, 6],
    );
    assert.deepEqual(
        ui.created.map((x) => x.name),
        ['West'],
    );
});

test('required proxy rows reject missing, direct, built-in, pending or removed bindings', async (t) => {
    const choices = [
        undefined,
        '',
        'unknown',
        'direct',
        'builtin',
        'pending',
        'missing',
        'simple',
        'json',
    ];
    const ui = await fixture(
        t,
        'name,proxyName\n' + choices.map((_, i) => 'Lab ' + i + ',My Proxy').join('\n'),
    );
    ui.proxies = [
        { id: 'direct', mode: 'direct' },
        { id: 'builtin', mode: 'simple', isBuiltin: true },
        { id: 'pending', mode: 'simple', subscriptionState: 'pending' },
        { id: 'missing', mode: 'json', subscriptionState: 'missing' },
        { id: 'simple', mode: 'simple', subscriptionState: 'current' },
        { id: 'json', mode: 'json' },
    ];
    const preview = await ui.choose();
    assert.equal(
        preview.rows.every((r) => r.requiresProxy),
        true,
    );
    const selection = choices.map((proxyId, i) => ({ row: i + 2, proxyId }));
    const result = await ui.apply(preview.ticket, selection);
    assert.deepEqual(
        ui.created.map((p) => p.proxyId),
        ['simple', 'json'],
    );
    assert.equal(result.created, 2);
    assert.deepEqual(
        result.skipped,
        selection.slice(0, -2).map(({ row }) => ({ row, reason: 'proxy' })),
    );
});

test('a proxy removed during a batch must not be bound on subsequent rows', async (t) => {
    const ui = await fixture(
        t,
        'name,proxyName\n' +
            Array.from({ length: 22 }, (_, i) => 'Lab ' + i + ',Shared').join('\n'),
    );
    ui.proxies = [{ id: 'shared', mode: 'simple', name: 'Shared' }];
    const preview = await ui.choose();
    ui.createHook = (name) => {
        if (name === 'Lab 19') ui.proxies = [];
    };
    const result = await ui.apply(
        preview.ticket,
        preview.rows.map(({ row }) => ({ row, proxyId: 'shared' })),
    );
    assert.equal(result.created, 20);
    assert.deepEqual(result.skipped, [
        { row: 22, reason: 'proxy' },
        { row: 23, reason: 'proxy' },
    ]);
    assert.equal(
        ui.created.every((row) => row.proxyId === 'shared'),
        true,
    );
});

test('a failed row can be selected again without overwriting successful rows', async (t) => {
    const ui = await fixture(t, 'name\nNorth\nSouth\nWest');
    const preview = await ui.choose();
    const selection = preview.rows.map(({ row }) => ({ row }));
    ui.createHook = (name) => {
        if (name === 'South') throw new Error('synthetic fault');
    };
    assert.deepEqual(await ui.apply(preview.ticket, selection), {
        ok: true,
        created: 2,
        skipped: [{ row: 3, reason: 'failed' }],
    });
    ui.createHook = null;
    const next = await ui.choose();
    assert.deepEqual(
        next.rows.map((x) => x.issue),
        ['existing', undefined, 'existing'],
    );
    assert.deepEqual(await ui.apply(next.ticket, [{ row: 3 }]), {
        ok: true,
        created: 1,
        skipped: [],
    });
    assert.deepEqual(
        ui.created.map((x) => x.name),
        ['North', 'West', 'South'],
    );
});

test('closing the original desktop document during creation stops all remaining writes', async (t) => {
    const ui = await fixture(t, 'name\nNorth\nSouth\nWest');
    const preview = await ui.choose();
    ui.createHook = () => ui.reload();
    const result = await ui.apply(
        preview.ticket,
        preview.rows.map(({ row }) => ({ row })),
    );
    assert.deepEqual(
        ui.created.map((x) => x.name),
        ['North'],
    );
    assert.deepEqual(result.skipped, [
        { row: 3, reason: 'failed' },
        { row: 4, reason: 'failed' },
    ]);
});
