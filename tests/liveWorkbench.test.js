import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { LiveWorkbench } from '../electron/services/liveWorkbench.js';
import { registerLiveWorkbenchIpc } from '../electron/ipc/liveWorkbenchIpc.js';
import { createAutomationBackend } from '../electron/services/automationService.js';

const alpha = '00000000-0000-4000-8000-000000000001';
const beta = '00000000-0000-4000-8000-000000000002';
const jpg = (n = 1) => Buffer.from([255, 216, n, 255, 217]);

function setup() {
    const processes = new Map([
        [alpha, { debugPort: 9226, proxyId: 'node' }],
        [beta, { debugPort: 9227 }],
    ]);
    const streams = [];
    const messages = [];
    const state = { visible: true, proxy: true, pending: false, disconnected: [], input: [] };
    const service = new LiveWorkbench({
        getProcess: (id) => processes.get(id),
        pending: () => state.pending,
        proxyRunning: () => state.proxy,
        disconnect(id) {
            state.disconnected.push([id, service.controlling(id)]);
        },
        open(stream) {
            streams.push(stream);
            return {
                close() {
                    stream.closed = true;
                },
                input(event) {
                    state.input.push(event);
                    return true;
                },
            };
        },
    });
    const watch = (profiles = [alpha], id = 'dock', enlarged = false) =>
        service.watch({
            id,
            profiles,
            enlarged,
            visible: () => state.visible,
            send: (event) => messages.push(event),
        });
    const last = (id = alpha) => messages.findLast((m) => m.profileId === id);
    const act = (action, scope = last(), input) => service.action({ ...scope, action, input });
    return { service, watch, last, act, state, processes, streams, messages };
}

test('only one visible desktop owns at most four distinct windows', () => {
    const { service, watch, streams, state, last, act } = setup();
    assert.ok(watch([alpha, beta, 'absent', 'offline']));
    assert.equal(streams.length, 2);
    assert.equal(last('offline').state, 'offline');
    for (const ids of [[], [alpha, alpha], ['/'], null, [alpha, beta, 'a', 'b', 'c']]) {
        assert.equal(watch(ids), false);
    }
    assert.equal(watch([alpha], 'bad id'), false);
    assert.equal(service.close('old'), false);
    const stale = last();
    assert.ok(watch([alpha], 'another'));
    assert.ok(streams[0].closed && streams[1].closed);
    streams[0].onFrame(jpg());
    assert.equal(last().state, 'connecting');
    streams[2].onFrame(jpg());
    assert.equal(act('claim', stale), false);
    state.visible = false;
    assert.equal(act('claim'), false);
    assert.ok(streams[2].closed);
    assert.equal(watch(), false);
});

test('only an explicit single viewer requests desktop quality, independent of control', () => {
    const { watch, streams, act, last, state, service } = setup();
    assert.ok(watch());
    assert.equal(streams[0].enlarged, false);
    assert.equal(watch([alpha, beta], 'invalid', true), false);
    assert.equal(watch([alpha], 'invalid', { maxWidth: 99999 }), false);
    assert.equal(streams[0].closed, undefined);
    assert.ok(watch([alpha], 'viewer', true));
    assert.equal(streams[1].enlarged, true);
    assert.equal(streams[1].interactive, false);
    streams[1].onFrame(Buffer.alloc(3 * 1024 * 1024));
    assert.equal(last().state, 'live');
    assert.equal(service.controlling(alpha), false);
    assert.equal(act('input'), false);
    assert.deepEqual(state.disconnected, []);
    assert.ok(act('claim'));
    assert.ok(streams[2].interactive && streams[2].enlarged);
    assert.ok(act('release'));
    assert.equal(streams[3].interactive, false);
    assert.equal(streams[3].enlarged, true);
    assert.ok(watch());
    assert.equal(streams[4].enlarged, false);
    streams[3].onFrame(jpg());
    assert.equal(last().state, 'connecting');
});

test('four live tiles isolate privacy holds, takeover and page changes', () => {
    const { watch, service, state, act, last, streams, processes } = setup();
    const profiles = [alpha, beta, 'c', 'd'];
    processes.set('c', { debugPort: 9228 });
    processes.set('d', { debugPort: 9229 });
    assert.ok(watch(profiles));
    streams.forEach((stream, i) => stream.onFrame(jpg(i)));
    assert.deepEqual(
        profiles.map((id) => last(id).jpeg[2]),
        [0, 1, 2, 3],
    );
    service.protect('c');
    assert.equal(last('c').jpeg, undefined);
    assert.equal(act('claim', last('c')), false);
    assert.ok(act('claim', last('d')));
    assert.deepEqual(state.disconnected, [['d', true]]);
    streams[1].onUnavailable();
    assert.equal(last(beta).state, 'unavailable');
    assert.equal(last(alpha).state, 'live');
    assert.equal(last('c').state, 'private');
    assert.equal(service.controlling('d'), true);
    assert.ok(watch([alpha], 'next-page'));
    assert.equal(service.controlling('d'), false);
    assert.ok(streams.slice(0, 5).every((s) => s.closed));
    assert.equal(streams.at(-1).interactive, false);
});

test('one outstanding IPC image and one latest replacement per window; delayed ACKs ignored', () => {
    const { watch, service, messages, last, streams } = setup();
    watch([alpha, beta]);
    const stream = streams[0];
    for (const bad of [Buffer.alloc(0), 'image', Buffer.alloc(2 * 1024 * 1024 + 1)])
        stream.onFrame(bad);
    assert.equal(last().state, 'connecting');
    stream.onFrame(jpg(1));
    const first = last();
    stream.onFrame(jpg(2));
    stream.onFrame(jpg(3));
    streams[1].onFrame(jpg(4));
    assert.deepEqual(last(beta).jpeg, jpg(4));
    service.acknowledge({ ...first, seq: first.seq + 1 });
    assert.equal(last(), first);
    service.acknowledge(first);
    assert.deepEqual(last().jpeg, jpg(3));
    const total = messages.length;
    stream.onFrame(jpg(5));
    service.acknowledge(first);
    assert.equal(messages.length, total);
    const stale = last();
    stream.onUnavailable();
    service.acknowledge(stale);
    assert.equal(last().state, 'unavailable');
    assert.equal(last().jpeg, undefined);
});

test('background preview stays read-only across renderer backpressure, restoration and private holds', () => {
    const { watch, service, last, act, streams, state } = setup();
    assert.ok(watch());
    const [stream] = streams;
    stream.onFrame(jpg(1));
    const live = last();
    stream.onTransition();
    assert.equal(last().state, 'connecting');
    assert.equal(last().jpeg, undefined);
    assert.equal(act('claim', live), false);
    stream.onFrame(jpg(2), 'background');
    const first = last();
    assert.equal(first.state, 'background');
    assert.equal(first.controlled, false);
    assert.ok(first.capturedAt > 0);
    stream.onFrame(jpg(3), 'background');
    stream.onFrame(jpg(4), 'background');
    service.acknowledge(live);
    assert.equal(last(), first);
    service.acknowledge(first);
    assert.equal(last().state, 'background');
    assert.deepEqual(last().jpeg, jpg(4));
    assert.equal(act('claim'), false);
    assert.equal(act('input', last(), { kind: 'key', key: 'Enter' }), false);
    assert.deepEqual(state.disconnected, []);
    assert.deepEqual(state.input, []);
    const old = last();
    stream.onTransition();
    stream.onFrame(jpg(5));
    assert.equal(last().state, 'live');
    assert.equal(act('claim', old), false);
    const done = service.beginWrite(alpha);
    stream.onTransition();
    stream.onFrame(jpg(6), 'background');
    service.acknowledge(old);
    done();
    assert.equal(last().state, 'private');
    assert.equal(last().jpeg, undefined);
    assert.equal(stream.closed, true);
});

test('takeover reserves before disconnect, navigation revokes input and release needs no new frame', () => {
    const { watch, service, last, act, state, streams } = setup();
    watch([alpha, beta]);
    streams[0].onFrame(jpg());
    streams[1].onFrame(jpg());
    const passive = last();
    assert.equal(act('input'), false);
    assert.equal(act('claim', { ...passive, inputEpoch: 42 }), false);
    state.pending = true;
    assert.equal(act('claim'), false);
    state.pending = false;
    assert.ok(act('claim'));
    assert.deepEqual(state.disconnected, [[alpha, true]]);
    assert.equal(act('claim', last(beta)), false);
    const driver = streams.at(-1);
    assert.ok(driver.interactive);
    driver.onFrame(jpg());
    const controlled = last();
    const event = { kind: 'key', key: 'Tab' };
    assert.equal(act('input', passive, event), false);
    assert.ok(act('input', controlled, event));
    driver.onUnavailable();
    driver.onFrame(jpg());
    assert.equal(act('input', controlled, event), false);
    assert.deepEqual(state.input, [event]);
    driver.onUnavailable();
    assert.ok(act('release'));
    assert.equal(service.controlling(alpha), false);
    assert.ok(driver.closed);
    assert.equal(streams.at(-1).interactive, false);
});

test('private review conceals existing images and stays hidden through dock close and overlapping writes', () => {
    const { watch, service, last, act, state, streams, messages } = setup();
    watch();
    streams[0].onFrame(jpg());
    act('claim');
    const live = streams.at(-1);
    live.onFrame(jpg());
    const endOne = service.beginWrite(alpha);
    const endTwo = service.beginWrite(alpha);
    assert.ok(live.closed);
    assert.equal(service.controlling(alpha), false);
    assert.equal(last().state, 'private');
    assert.equal(last().jpeg, undefined);
    const count = messages.length;
    live.onFrame(jpg());
    assert.equal(messages.length, count);
    endOne();
    service.close();
    watch();
    assert.equal(last().state, 'private');
    assert.equal(act('resume'), false);
    endTwo();
    state.pending = true;
    assert.equal(act('resume'), false);
    state.pending = false;
    assert.ok(act('resume'));
    assert.equal(last().state, 'connecting');
    assert.equal(streams.length, 3);
});

test('startup gate, proxy failure and replacement at the same port do not inherit a lease', () => {
    const { watch, service, last, act, state, streams, processes } = setup();
    let released = false;
    const first = processes.get(alpha);
    first.startupGate = { isReleased: () => released };
    watch();
    assert.equal(streams.length, 0);
    released = true;
    service.refresh();
    streams[0].onFrame(jpg());
    act('claim');
    const live = streams.at(-1);
    live.onFrame(jpg());
    state.proxy = false;
    service.refresh();
    assert.equal(last().state, 'offline');
    assert.equal(service.controlling(alpha), false);
    assert.ok(live.closed);
    processes.set(alpha, { ...first });
    state.proxy = true;
    service.refresh();
    assert.equal(last().state, 'offline');
    assert.ok(act('retry'));
    assert.equal(streams.at(-1).interactive, false);
    assert.equal(last().state, 'connecting');
});

test('driver or renderer exceptions cannot retain a desktop lease', () => {
    const { watch, service, last, act, streams } = setup();
    watch();
    streams[0].onFrame(jpg());
    service.disconnect = () => {
        throw new Error('unavailable');
    };
    assert.equal(act('claim'), false);
    assert.equal(last().state, 'offline');
    assert.equal(service.controlling(alpha), false);
    service.watch({
        id: 'new',
        profiles: [alpha],
        visible: () => true,
        send: () => {
            throw new Error('gone');
        },
    });
    assert.equal(streams.length, 1);
});

test('desktop preload acknowledges both image modes without echoing pixels or private state', () => {
    const ipcRenderer = new EventEmitter();
    const replies = [];
    ipcRenderer.send = (channel, payload) => replies.push([channel, { ...payload }]);
    let preview;
    const contextBridge = {
        exposeInMainWorld(_name, api) {
            preview = api.preview;
        },
    };
    runInNewContext(readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8'), {
        process: { platform: 'win32' },
        require(name) {
            assert.equal(name, 'electron');
            return { ipcRenderer, contextBridge };
        },
    });
    const received = [];
    const unsubscribe = preview.onFrame((frame) => received.push(frame.state));
    const scope = { watchId: 'watch', profileId: alpha, generation: 2 };
    const emit = (state, seq) =>
        ipcRenderer.emit(
            'preview:frame',
            {},
            {
                ...scope,
                seq,
                state,
                jpeg: jpg(),
                capturedAt: 1,
            },
        );
    emit('live', 1);
    emit('background', 2);
    emit('background', 3);
    emit('private', 4);
    unsubscribe();
    emit('background', 5);
    assert.deepEqual(received, ['live', 'background', 'background', 'private']);
    assert.deepEqual(
        replies,
        [1, 2, 3].map((seq) => ['preview:ack', { ...scope, seq }]),
    );
});

test('desktop IPC requires the original visible top-level document and focus for input', async () => {
    const { service, streams, state } = setup();
    const api = {};
    const receive = [];
    const rendererUrl = 'file:///app/index.html';
    const senderFrame = {
        url: rendererUrl,
        send(channel, body) {
            receive.push({ channel, body });
        },
    };
    const sender = { mainFrame: senderFrame };
    const event = { senderFrame, sender };
    let focused = true;
    const win = {
        getBounds: () => ({ x: 1200, y: 20, width: 1100, height: 770 }),
        isDestroyed: () => false,
        isVisible: () => true,
        isMinimized: () => false,
        isFocused: () => focused,
        webContents: sender,
    };
    registerLiveWorkbenchIpc({
        ipcMain: {
            handle: (key, fn) => {
                api[key] = fn;
            },
            on: (key, fn) => {
                api[key] = fn;
            },
        },
        getMainWindow: () => win,
        screen: {
            getDisplayMatching(bounds) {
                assert.deepEqual(bounds, win.getBounds());
                return { bounds: { width: 2752, height: 1152 }, scaleFactor: 1.25 };
            },
        },
        rendererUrl,
        workbench: service,
    });
    assert.equal(
        api['preview:watch']({ ...event, senderFrame: { ...senderFrame } }, 'dock', [alpha]),
        false,
    );
    assert.equal(api['preview:watch'](event, 'dock', [alpha], { width: 4096 }), false);
    assert.ok(api['preview:watch'](event, 'dock', [alpha], true));
    assert.equal(streams[0].enlarged, true);
    assert.equal(streams[0].interactive, false);
    assert.equal(streams[0].getDisplay().scaleFactor, 1.25);
    streams[0].onFrame(jpg());
    assert.equal(receive.at(-1).channel, 'preview:frame');
    const req = { ...receive.at(-1).body, action: 'claim' };
    focused = false;
    assert.equal(await api['preview:action'](event, req), false);
    assert.equal(state.disconnected.length, 0);
    focused = true;
    assert.ok(await api['preview:action'](event, req));
    sender.mainFrame = { ...senderFrame };
    streams.at(-1).onFrame(jpg());
    assert.equal(service.controlling(alpha), false);
    assert.ok(streams.at(-1).closed);
});

test('manual control is scoped to one profile and blocks forced stop, slot selection, page and CDP access', async () => {
    const { service, watch, act, streams } = setup();
    const env = { id: alpha, name: 'A', isRunning: true };
    const backend = createAutomationBackend({
        chromeManager: {
            getAllEnvironments: async () => [env],
            getAutomationConnectionInfo: async () => ({
                debugPort: 9226,
                wsEndpoint: 'ws://127.0.0.1:9226/devtools/browser/fixture',
            }),
        },
        underDesktopControl: (id) => service.controlling(id),
    });
    watch();
    streams[0].onFrame(jpg());
    assert.ok(act('claim'));
    const busy = { code: 'PROFILE_BUSY', statusCode: 409 };
    assert.throws(() => backend.assertPageAccess(alpha), busy);
    assert.doesNotThrow(() => backend.assertPageAccess(beta));
    assert.equal((await backend.listProfiles({ status: 'idle' })).count, 0);
    for (const run of [
        () => backend.startProfile({ profileId: alpha }),
        () => backend.stopProfile({ profileId: alpha, force: true }),
        () => backend.switchActiveProfile({ profileId: alpha }),
        () => backend.resolveGuardedCdpTarget(),
        () => backend.resolveGuardedCdpTarget(alpha),
        () => backend.manageProfile({ action: 'rotate_ip', profileId: alpha }),
    ])
        await assert.rejects(run, busy);
    assert.ok(act('release'));
    assert.equal((await backend.listProfiles({ status: 'idle' })).count, 1);
    assert.equal((await backend.resolveGuardedCdpTarget(alpha)).profileId, alpha);
});

test('overlapping internal operations finish before takeover, also on rejection', async () => {
    const { service, watch, act, streams } = setup();
    const env = { id: alpha, name: 'A', isRunning: true };
    const pending = [];
    function hold() {
        return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    }
    const backend = createAutomationBackend({
        chromeManager: {
            getAllEnvironments: async () => [env],
            exportEnvironmentCookies: hold,
            importEnvironmentCookies: hold,
        },
        identityBroker: hold,
        underDesktopControl: (id) => service.controlling(id),
    });
    service.pending = backend.profileOperationPending;
    watch();
    streams[0].onFrame(jpg());
    const calls = ['use_identity', 'export_cookies', 'import_cookies'].map((action) =>
        backend.manageProfile({ action, profileId: alpha }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(pending.length, 3);
    assert.equal(backend.profileOperationPending(beta), false);
    for (const i of [0, 1]) {
        assert.equal(act('claim'), false);
        pending[i].resolve({});
        await calls[i];
    }
    assert.equal(act('claim'), false);
    pending[2].reject(new Error('offline'));
    await assert.rejects(calls[2], /offline/);
    assert.ok(act('claim'));
    assert.equal(backend.profileOperationPending(alpha), false);
    assert.ok(service.controlling(alpha));
});
