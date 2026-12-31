import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import { createCursorObserver } from '../electron/transport/cursorObserver.js';
import { AiCursor } from '../electron/services/aiCursor.js';
import { LiveWorkbench } from '../electron/services/liveWorkbench.js';
import { selectedTab } from '../electron/drivers/cursorTarget.js';
import { matchesViewport, sameRect } from '../electron/drivers/cursorWindow.js';

const page = 'page-1';
const id = 'first';
const entry = { profileId: id, targetId: page, targetType: 'page', client: 'Pi' };
const down = { type: 'mousePressed', x: 45.5, y: 29 };
const mouse = (params, sessionId) =>
    JSON.stringify({
        method: 'Input.dispatchMouseEvent',
        params,
        sessionId,
    });
const attached = (type, sessionId, targetId) =>
    Buffer.from(
        JSON.stringify({
            method: 'Target.attachedToTarget',
            params: { targetInfo: { targetId, type, title: 'ignored' }, sessionId },
        }),
    );

test('cursor sees browser-dispatched pointer scalars only, never input text or page metadata', () => {
    const sent = [];
    const observer = createCursorObserver(entry, 8123, (sample) => sent.push(sample));
    observer.sent(JSON.stringify({ method: 'Input.insertText', params: { text: 'ignore-me' } }));
    observer.sent(mouse({ type: 'mouseMoved', x: 0, y: '1' }));
    observer.sent(mouse(down, 'unknown'));
    observer.sent('bad');
    observer.sent(' '.repeat(5000) + mouse(down));
    observer.mouse({ type: 'mouseWheel', x: 1, y: 1, deltaX: 0, deltaY: 0 });
    observer.sent(Buffer.from(mouse({ ...down, arbitrary: 'ignored' })));
    observer.mouse({ ...down, type: 'mouseReleased' });
    observer.mouse({ type: 'mouseWheel', x: 15, y: 20, deltaX: -4, deltaY: 3 });
    observer.close();
    observer.sent(mouse(down));
    assert.deepEqual(
        sent.map(({ point }) => point?.kind),
        ['down', 'up', 'wheel', undefined],
    );
    assert.deepEqual(Object.keys(sent[0].point).sort(), ['kind', 'time', 'x', 'y']);
    assert.equal(sent[0].point.x, 45.5);
    assert.equal(sent[2].point.direction, 'left');
    assert.ok(sent.every((s) => s.source === sent[0].source && s.targetId === page));
    assert.equal(JSON.stringify(sent).includes('ignore'), false);
    assert.equal(createCursorObserver(entry, 1234), null);
});

test('the browser relay correlates flattened page sessions and forgets detached targets', () => {
    const seen = [];
    const observer = createCursorObserver({ ...entry, targetType: 'browser' }, 8123, (s) =>
        seen.push(s),
    );
    observer.mouse(down);
    observer.received(attached('iframe', 'a', page));
    observer.received(attached('worker', 'b', page));
    observer.received(attached('page', 'c', page));
    observer.received(attached('page', 'd', '../bad'));
    for (const session of ['a', 'b', 'c', 'd']) observer.mouse(down, session);
    observer.received(
        JSON.stringify({ method: 'Target.detachedFromTarget', params: { sessionId: 'c' } }),
    );
    observer.mouse(down, 'c');
    observer.received(attached('page', 'c', 'next'));
    observer.mouse(down, 'c');
    observer.received(
        JSON.stringify({ method: 'Target.targetDestroyed', params: { targetId: 'next' } }),
    );
    observer.mouse(down, 'c');
    assert.deepEqual(
        seen.map((s) => [s.targetId, !!s.point]),
        [
            [page, true],
            [page, false],
            ['next', true],
            ['next', false],
        ],
    );
    const broken = createCursorObserver(entry, 1234, () => {
        throw new Error('no renderer');
    });
    assert.doesNotThrow(() => broken.mouse(down));
    assert.doesNotThrow(() => broken.close());
});

test('native selection requires a unique matching tab in the same browser context', () => {
    const doc = {
        type: 'page',
        targetId: page,
        browserContextId: 'A',
        url: 'https://example.test/',
    };
    const tab = { ...doc, type: 'tab', targetId: 't' };
    const active = { ...tab, embedderData: { tabActive: true } };
    assert.deepEqual(selectedTab([doc, active], page), { id: 't' });
    assert.deepEqual(selectedTab([doc, tab], page), { id: 't', single: true });
    for (const t of [
        [doc],
        [doc, { ...tab, embedderData: { tabActive: false } }],
        [doc, { ...active, browserContextId: 'B' }],
        [doc, { ...active, url: 'https://other.example.test/' }],
        [doc, active, { ...doc, targetId: 'other' }],
        [doc, active, { ...tab, targetId: 'other' }],
        [{ ...doc, subtype: 'prerender' }, active],
    ])
        assert.equal(selectedTab(t, page), undefined);
    assert.deepEqual(
        selectedTab([{ ...doc, parentId: 't' }, active, { ...doc, targetId: 'other' }], page),
        { id: 't' },
    );
});

test('legacy multi-tab selection requires a live document or an exact, unique window caption', () => {
    const pair = (slug, title) => {
        const shared = { browserContextId: 'context', url: 'https://fixture.test/' + slug, title };
        return [
            { ...shared, type: 'page', targetId: slug },
            { ...shared, type: 'tab', targetId: 'tab-' + slug },
        ];
    };
    const main = pair(page, '本地示例');
    const other = pair('other', 'Other');
    const targets = [...main, ...other];
    const guard = selectedTab(targets, page);
    assert.ok(guard.legacy);
    assert.ok(guard.matchesCaption('本地示例 - Chromium'));
    assert.ok(guard.matchesCaption('本地示例 - Google Chrome'));
    for (const caption of [
        'Other - Chromium',
        '本地示例 2 - Chromium',
        '本地示例',
        '本地示例 - Chromium 2',
    ])
        assert.equal(guard.matchesCaption(caption), false);
    assert.equal(JSON.stringify(guard).includes('本地示例'), false);
    const duplicate = [...main, ...pair('other', '本地示例')];
    assert.equal(selectedTab(duplicate, page), undefined);
    assert.equal(selectedTab([...pair(page, ''), ...other], page), undefined);
    assert.equal(
        selectedTab([...main, other[0]], page, () => true),
        undefined,
    );
    assert.deepEqual(
        selectedTab(duplicate, page, () => true),
        { id: 'tab-' + page, legacy: true },
    );
    for (const tab of [main[1], other[1]]) {
        const reported = targets.map((t) =>
            t === tab ? { ...t, embedderData: { tabActive: t !== main[1] } } : t,
        );
        assert.equal(
            selectedTab(reported, page, () => true),
            undefined,
        );
    }
});

test('native geometry allows DPI rounding and scroll bars but rejects unrelated child windows', () => {
    const outer = { x: -1500, y: 20, width: 1000, height: 800 };
    const content = { x: -1492, y: 110, width: 984, height: 702 };
    const view = { width: 775.2, height: 562, zoom: 1.25 };
    assert.ok(matchesViewport(outer, content, view));
    assert.equal(matchesViewport(outer, { ...content, x: -1400 }, view), false);
    assert.equal(matchesViewport(outer, { ...content, width: 800 }, view), false);
    assert.equal(matchesViewport(outer, { ...content, height: 850 }, view), false);
    assert.ok(sameRect(content, { ...content, x: content.x + 1 }, 1));
    assert.equal(sameRect(content, { ...content, y: 20 }, 1), false);
});

const view = { width: 400, height: 200, loaderId: 'doc', bounds: {} };
function fixture(t, measure = async () => view) {
    const state = {
        process: { debugPort: 9222, pid: 20, proxyId: 'p' },
        proxy: true,
        visible: true,
        showing: page,
    };
    const sent = [];
    const desktop = [];
    const channels = [];
    const source = Symbol();
    const workbench = new LiveWorkbench({
        getProcess: () => state.process,
        proxyRunning: () => state.proxy,
        pending: () => false,
        disconnect() {},
        hideCursor: (id) => cursor.hide(id),
        open(stream) {
            state.stream = stream;
            return {
                showing: (target, loader) => state.showing === target && loader === 'doc',
                close() {},
            };
        },
    });
    const cursor = new AiCursor({
        workbench,
        getProcess: () => state.process,
        overlay: {
            place() {},
            hide() {
                desktop.push(null);
            },
            send(_, points) {
                desktop.push(points);
            },
            clear() {},
        },
        open(options) {
            const handle = {
                ...options,
                measure,
                close() {
                    handle.closed = true;
                },
            };
            channels.push(handle);
            return handle;
        },
    });
    const watch = () => {
        workbench.watch({
            id: 'watch',
            profiles: [id],
            visible: () => state.visible,
            send: (frame) => {
                state.frame = frame;
            },
            sendPointer: (v) => sent.push(v),
        });
        state.stream.onFrame(Buffer.from([1]), 'background');
    };
    const send = (override = {}) =>
        cursor.observe({
            profileId: id,
            debugPort: 9222,
            client: 'Pi',
            source,
            targetId: page,
            point: { kind: 'move', time: 12, x: 100, y: 150 },
            ...override,
        });
    t.after(() => {
        cursor.clear();
        workbench.close();
    });
    return { workbench, cursor, state, watch, send, sent, desktop, channels, source };
}

test('native cursor works with the dock closed; preview delivery is independent of image ACKs', async (t) => {
    const { watch, send, sent, desktop, channels, state } = fixture(t);
    send();
    await tick();
    assert.equal(sent.length, 0);
    assert.deepEqual(desktop[0], [{ kind: 'move', label: 'Pi', x: 0.25, y: 0.75, time: 12 }]);
    watch();
    send();
    send();
    await tick();
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].points, [...desktop[0], ...desktop[0]]);
    assert.equal(sent[0].generation, state.frame.generation);
    assert.deepEqual(Object.keys(sent[0]).sort(), [
        'generation',
        'inputEpoch',
        'points',
        'profileId',
        'watchId',
    ]);
    state.showing = 'different';
    send();
    await tick();
    state.showing = page;
    state.visible = false;
    send();
    await tick();
    assert.equal(sent.length, 1);
    assert.equal(channels.length, 1);
});

test('a cursor can reuse only its own live preview with the same target and document', async (t) => {
    const { watch, send, channels, state, workbench } = fixture(t);
    watch();
    send();
    await tick();
    const { visible } = channels[0];
    assert.equal(visible('doc'), false);
    workbench.acknowledge(state.frame);
    state.stream.onFrame(Buffer.from([2]));
    assert.equal(visible('doc'), true);
    assert.equal(visible('other'), false);
    state.visible = false;
    assert.equal(visible('doc'), false);
    state.visible = true;
    state.showing = 'other';
    assert.equal(visible('doc'), false);
    state.showing = page;
    state.proxy = false;
    assert.equal(visible('doc'), false);
    state.proxy = true;
    workbench.close();
    assert.equal(visible('doc'), false);
});

test('privacy, takeover, disconnect, proxy loss and launch replacement invalidate in-flight geometry', async (t) => {
    for (const transition of [
        'privacy',
        'manual',
        'disconnect',
        'proxy',
        'restart',
        'lock',
        'disabled',
    ]) {
        let release;
        const f = fixture(
            t,
            () =>
                new Promise((resolve) => {
                    release = resolve;
                }),
        );
        f.watch();
        f.send();
        await tick();
        assert.equal(f.channels.length, 1);
        if (transition === 'privacy') f.workbench.protect(id);
        if (transition === 'manual') {
            f.workbench.acknowledge(f.state.frame);
            f.state.stream.onFrame(Buffer.from([2]));
            assert.ok(f.workbench.action({ ...f.state.frame, action: 'claim' }));
        }
        if (transition === 'disconnect') f.send({ point: null });
        if (transition === 'proxy') f.state.proxy = false;
        if (transition === 'restart') f.state.process = { ...f.state.process };
        if (transition === 'lock') f.cursor.lock(true);
        if (transition === 'disabled') f.cursor.setEnabled(false);
        f.cursor.refresh();
        release(view);
        await tick();
        assert.ok(f.channels[0].closed, transition);
        assert.equal(f.sent.length, 0, transition);
        assert.ok(!f.desktop.some(Boolean), transition);
        if (['lock', 'disabled', 'privacy', 'manual', 'proxy'].includes(transition)) {
            f.send();
            await tick();
            assert.equal(f.channels.length, 1, transition);
        }
    }
});

test('a stale relay cannot clear a replacement cursor, and a pending burst has a bounded history', async (t) => {
    const { send, sent, watch, channels, cursor } = fixture(t);
    watch();
    send({ debugPort: 9111 });
    await tick();
    assert.equal(channels.length, 0);
    for (let i = 0; i < 2000; i++) send();
    await tick();
    assert.equal(sent[0].points.length, 32);
    const source = Symbol();
    send({ source, client: 'unknown label' });
    await tick();
    assert.deepEqual(sent[1].points, []);
    assert.equal(sent[2].points[0].label, 'AI');
    assert.equal(channels[0].closed, true);
    send({ point: null });
    channels[0].onLost();
    assert.ok(!channels[1].closed);
    cursor.setEnabled(false);
    assert.equal(channels[1].closed, true);
    assert.deepEqual(sent.at(-1).points, []);
});
