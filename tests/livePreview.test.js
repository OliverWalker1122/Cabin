import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket, { WebSocketServer } from 'ws';
import { openLivePreview } from '../electron/drivers/livePreview.js';
import {
    previewByteLimit,
    previewInterval,
    previewQuality,
} from '../electron/domain/previewQuality.js';

const tab = (id = 'A', url = 'https://shop.example.test/') => ({
    id,
    type: 'page',
    url,
    title: 'Synthetic page',
    webSocketDebuggerUrl: 'ws://do-not-follow.invalid/devtools/page/other',
});
// No real screen content: just JPEG markers and a sequence byte.
const jpeg = (n) => Buffer.from([0xff, 0xd8, n, 0xff, 0xd9]);
const context = { browserContextId: 'context-a', url: tab().url };
const selected = () => [
    { ...context, type: 'page', targetId: 'A' },
    { ...context, type: 'tab', targetId: 'tab-a', embedderData: { tabActive: true } },
];
const waitFor = async (condition) => {
    const until = Date.now() + 4000;
    while (!condition()) {
        if (Date.now() > until) assert.fail('Timed out waiting for preview state');
        await delay(10);
    }
};

async function fixture(t, overrides = {}) {
    const state = {
        targets: [tab()],
        loaderId: 'loader-a',
        visible: true,
        commands: [],
        sessions: [],
        frames: [],
        dropped: [],
        changes: 0,
        paths: [],
        ...overrides,
    };
    const server = http.createServer((req, res) => {
        state.paths.push(req.url);
        if (state.route) return state.route(res);
        if (req.url === '/json/version' && state.browser) {
            return res.end(
                JSON.stringify({
                    webSocketDebuggerUrl:
                        'ws://127.0.0.1:' + server.address().port + '/devtools/browser/fixture',
                }),
            );
        }
        res.end(JSON.stringify(state.targets));
    });
    const wsServer = new WebSocketServer({ server });
    wsServer.on('connection', (ws, req) => {
        const target = state.targets.find((page) => req.url === '/devtools/page/' + page.id);
        const send = (payload) => {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
        };
        const event = (method, params) => send({ method, params });
        const session = {
            ws,
            path: req.url,
            methods: [],
            event,
            send,
            frame(n) {
                event('Page.screencastFrame', { sessionId: 2, data: jpeg(n).toString('base64') });
            },
        };
        state.sessions.push(session);
        ws.on('message', (msg) => {
            const { id, method, params } = JSON.parse(msg.toString());
            state.commands.push({ method, params });
            session.methods.push(method);
            const reply = (result = {}) => send({ id, result });
            if (method === state.error)
                return send({ id, error: { message: 'Synthetic failure' } });
            if (method === 'Target.getTargets') return reply({ targetInfos: state.tabInfo });
            if (method === 'Browser.getWindowForTarget') {
                return reply({
                    windowId: params.targetId === 'A' ? 7 : (state.host ?? 7),
                    bounds: { windowState: state.windowState ?? 'minimized' },
                });
            }
            if (method === 'Page.getFrameTree') {
                const frame = {
                    id: target.id,
                    url: target.url,
                    loaderId: state.loaderId,
                    ...state.root,
                };
                return reply({ frameTree: { frame } });
            }
            if (method === 'Page.getLayoutMetrics') {
                const metrics = { cssVisualViewport: { clientWidth: 800, clientHeight: 600 } };
                if (state.waitMetrics) state.finishMetrics = () => reply(metrics);
                else reply(metrics);
                return;
            }
            if (method === 'Page.startScreencast') {
                if (state.visible !== null)
                    event('Page.screencastVisibilityChanged', { visible: state.visible });
                reply();
                if (!state.staticPage) session.frame(1);
                return;
            }
            if (method === 'Page.captureScreenshot') {
                const snapshot = { data: jpeg(state.picture ?? 9).toString('base64') };
                if (state.waitScreenshot) state.finishScreenshot = () => reply(snapshot);
                else reply(snapshot);
                return;
            }
            reply();
        });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    state.calls = (method) => state.commands.filter((call) => call.method === method);
    state.inputs = () => state.commands.filter((call) => call.method.startsWith('Input.'));
    state.handle = openLivePreview({
        debugPort: server.address().port,
        interactive: state.interactive,
        enlarged: state.enlarged,
        getDisplay: () => state.display,
        onFrame: (...args) => state.frames.push(args),
        onUnavailable: (...args) => state.dropped.push(args),
        onTransition: () => ++state.changes,
    });
    t.after(async () => {
        state.handle.close();
        for (const ws of wsServer.clients) ws.terminate();
        wsServer.close();
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    });
    return state;
}

test('private observer streams only JPEG bytes, coalesces bursts and acknowledges every frame', async (t) => {
    const s = await fixture(t, { targets: [{ type: 'service_worker' }, tab(), tab('B')] });
    await waitFor(() => s.frames.length);
    assert.deepEqual(s.frames, [[jpeg(1)]]);
    assert.deepEqual(s.paths, ['/json/list', '/json/version']);
    assert.equal(s.sessions[0].path, '/devtools/page/A');
    assert.equal(await s.handle.input({ kind: 'click', x: 0, y: 0 }), false);
    const [{ params }] = s.calls('Page.startScreencast');
    assert.equal(params.format, 'jpeg');
    assert.equal(params.maxFramesInFlight, 1);
    assert.equal(params.sendLastFrame, true);
    assert.deepEqual([params.maxWidth, params.maxHeight, params.quality], [1280, 720, 82]);
    const session = s.sessions[0];
    for (const id of [2, 3, 4]) session.frame(id);
    await waitFor(() => s.calls('Page.screencastFrameAck').length === 4);
    assert.deepEqual(s.frames.at(-1), [jpeg(4)]);
    assert.ok(s.frames.length < 4);
    for (const ack of s.calls('Page.screencastFrameAck'))
        assert.deepEqual(ack.params, { sessionId: 2 });
    s.handle.close();
    s.handle.close();
    await waitFor(() => session.ws.readyState === WebSocket.CLOSED);
    assert.equal(s.calls('Page.stopScreencast').length, 1);
    assert.deepEqual(s.dropped, []);
    assert.deepEqual(
        [...new Set(s.commands.map((x) => x.method))],
        [
            'Page.enable',
            'Page.getFrameTree',
            'Page.startScreencast',
            'Page.screencastFrameAck',
            'Page.stopScreencast',
        ],
    );
});

test('static page gets a single screenshot without altering the viewport', async (t) => {
    const s = await fixture(t, { staticPage: true });
    await waitFor(() => s.frames.length);
    assert.deepEqual(s.frames, [[jpeg(9)]]);
    assert.deepEqual(
        s.calls('Page.captureScreenshot').map((x) => x.params),
        [{ format: 'jpeg', quality: 82 }],
    );
    s.sessions[0].frame(2);
    await waitFor(() => s.frames.length > 1);
    assert.deepEqual(s.frames[1], [jpeg(2)]);
});

test('enlarged read-only streams use physical display pixels and follow monitor changes', async (t) => {
    const s = await fixture(t, {
        enlarged: true,
        display: { bounds: { width: 2752, height: 1152 }, scaleFactor: 1.25 },
    });
    await waitFor(() => s.frames.length);
    const limits = () => {
        const { maxWidth, maxHeight, quality } = s.calls('Page.startScreencast').at(-1).params;
        return [maxWidth, maxHeight, quality];
    };
    assert.deepEqual(limits(), [3440, 1440, 90]);
    assert.equal(await s.handle.input({ kind: 'click', x: 0.5, y: 0.5 }), false);
    const data = Buffer.alloc(3 * 1024 * 1024);
    data.writeUInt16BE(0xffd8);
    data.writeUInt16BE(0xffd9, data.length - 2);
    s.sessions[0].event('Page.screencastFrame', { sessionId: 2, data: data.toString('base64') });
    await waitFor(() => s.frames.length === 2);
    assert.equal(s.frames[1][0].length, data.length);
    s.display = { bounds: { width: 1920, height: 1080 }, scaleFactor: 2 };
    await waitFor(() => s.frames.length === 3);
    assert.deepEqual(limits(), [3840, 2160, 90]);
    assert.equal(s.dropped.length, 1);
    assert.equal(s.inputs().length, 0);
    assert.equal(
        s.commands.some((c) => /^(Emulation|Browser|Runtime)\./.test(c.method)),
        false,
    );
});

test('control and static viewer fallback retain desktop quality', async (t) => {
    const s = await fixture(t, {
        interactive: true,
        staticPage: true,
        display: { bounds: { width: 1440, height: 2560 }, scaleFactor: 1 },
    });
    await waitFor(() => s.frames.length);
    const [{ params }] = s.calls('Page.startScreencast');
    assert.deepEqual([params.maxWidth, params.maxHeight, params.quality], [1440, 2560, 90]);
    assert.deepEqual(s.calls('Page.captureScreenshot')[0].params, { format: 'jpeg', quality: 90 });
});

test('large frames slow down the cadence without reducing target resolution', () => {
    assert.equal(previewQuality(true, { bounds: { width: 99999 }, scaleFactor: 1 }).maxWidth, 8192);
    assert.equal(previewQuality(true).maxHeight, 8192);
    assert.ok(previewInterval(0, true, true) < previewInterval(0, true, false));
    assert.ok(previewInterval(0, true, false) < previewInterval(0, false, false));
    assert.ok(previewInterval(3 * 1024 * 1024, true, true) > previewInterval(0, true, true));
    assert.equal(previewInterval(previewByteLimit(true), true, true), 250);
});

test('an in-flight first screenshot cannot replace a newer frame or survive close', async (t) => {
    const s = await fixture(t, { staticPage: true, waitScreenshot: true });
    await waitFor(() => s.finishScreenshot);
    s.sessions[0].frame(4);
    await waitFor(() => s.frames.length);
    s.finishScreenshot();
    s.sessions[0].frame(5);
    s.handle.close();
    await delay(180);
    assert.deepEqual(s.frames, [[jpeg(4)]]);
    assert.deepEqual(s.dropped, []);
});

test('local discovery rejects redirects and never follows other hosts or a stale tab', async (t) => {
    const s = await fixture(t, {
        route(res) {
            res.writeHead(302, { Location: '/elsewhere' });
            res.end();
        },
    });
    await waitFor(() => s.dropped.length);
    assert.deepEqual(s.paths, ['/json/list']);
    assert.deepEqual(s.sessions, []);
    assert.deepEqual(s.dropped, [[]]);
});

test('new tab, internal URL and malformed target do not expose a previous web page', async (t) => {
    for (const page of [
        tab('A', 'chrome://newtab/'),
        tab('A', 'about:blank'),
        tab('A', 'file:///private'),
        tab('A', 'https://demo@example.test/'),
        tab('../B'),
    ]) {
        const s = await fixture(t, { targets: [page, tab('B')] });
        await waitFor(() => s.dropped.length);
        s.handle.close();
        assert.deepEqual(s.sessions, []);
        assert.deepEqual(s.frames, []);
        assert.deepEqual(s.dropped, [[]]);
    }
});

test('a hidden or unverified top-level document cannot produce a preview', async (t) => {
    for (const overrides of [
        { visible: false },
        { visible: null },
        { root: { url: 'https://other.example.test/' } },
        { root: { id: 'B' } },
        { root: { parentId: 'other' } },
        { loaderId: '' },
        { error: 'Page.startScreencast' },
    ]) {
        const s = await fixture(t, { ...overrides, interactive: true });
        await waitFor(() => s.dropped.length);
        s.handle.close();
        assert.deepEqual(s.frames, []);
        assert.deepEqual(s.dropped, [[]]);
        assert.deepEqual(s.inputs(), []);
        assert.deepEqual(s.calls('Page.captureScreenshot'), []);
    }
});

test('a newly created background tab may sort first but only the selected tab is previewed', async (t) => {
    const blank = tab('B', 'about:blank');
    const tabInfo = [
        ...selected(),
        { ...context, type: 'page', targetId: 'B', url: blank.url },
        {
            ...context,
            type: 'tab',
            targetId: 'tab-b',
            url: blank.url,
            embedderData: { tabActive: false },
        },
    ];
    const s = await fixture(t, {
        visible: false,
        browser: true,
        tabInfo,
        targets: [blank, tab()],
    });
    await waitFor(() => s.frames.length);
    assert.deepEqual(
        s.sessions.map((session) => session.path),
        ['/devtools/browser/fixture', '/devtools/page/A'],
    );
    assert.ok(
        s.sessions[0].methods.every((m) =>
            ['Target.getTargets', 'Browser.getWindowForTarget'].includes(m),
        ),
    );
    assert.equal(s.frames[0][1], 'background');
    await waitFor(() => s.sessions[0].ws.readyState === WebSocket.CLOSED);
    tabInfo[1].embedderData.tabActive = false;
    tabInfo[3].embedderData.tabActive = true;
    await waitFor(() => s.dropped.length);
    assert.equal(
        s.sessions.some((session) => session.path === '/devtools/page/B'),
        false,
    );
    assert.equal(s.calls('Page.captureScreenshot').length, 1);
});

test('an active blank page, ambiguous window or mismatched context never falls back to another tab', async (t) => {
    const blank = tab('B', 'about:blank');
    for (const problem of ['active', 'window', 'context', 'multiple']) {
        const tabInfo = [
            ...selected(),
            { ...context, type: 'page', targetId: 'B', url: blank.url },
            {
                ...context,
                type: 'tab',
                targetId: 'tab-b',
                url: blank.url,
                embedderData: { tabActive: problem === 'active' },
            },
        ];
        if (problem === 'context') tabInfo[0].browserContextId = 'other';
        if (problem === 'multiple')
            tabInfo.push({ ...tabInfo[1], targetId: 'tab-c', url: 'https://third.example.test/' });
        const s = await fixture(t, {
            visible: false,
            browser: true,
            tabInfo,
            targets: [blank, tab()],
            host: problem === 'window' ? 8 : 7,
        });
        await waitFor(() => s.dropped.length);
        s.handle.close();
        assert.equal(s.calls('Page.enable').length, 0);
        assert.equal(s.frames.length, 0);
    }
});

test('an already minimized selected page keeps updating without changing window, focus or input', async (t) => {
    const s = await fixture(t, { visible: false, staticPage: true, tabInfo: selected() });
    await waitFor(() => s.frames.length);
    assert.equal(s.handle.showing('A', 'loader-a'), true);
    assert.equal(s.handle.showing('A', 'loader-a', true), false);
    assert.deepEqual(s.frames[0], [jpeg(9), 'background']);
    assert.equal(await s.handle.input({ kind: 'key', key: 'Enter' }), false);
    s.picture = 7;
    await waitFor(() => s.frames.length >= 2);
    assert.deepEqual(s.frames[1], [jpeg(7), 'background']);
    assert.equal(s.sessions.length, 1);
    assert.deepEqual(s.dropped, []);
    assert.deepEqual(
        s.calls('Page.captureScreenshot').map((x) => x.params),
        Array(2).fill({ format: 'jpeg', quality: 82 }),
    );
    assert.deepEqual(s.inputs(), []);
    assert.equal(
        s.commands.some((c) =>
            /^(Browser\.set|Target\.attach|Emulation\.|Runtime\.|Page\.bring)/.test(c.method),
        ),
        false,
    );
});

test('a screenshot visibility pulse never promotes a hidden window to live, even when covered', async (t) => {
    const s = await fixture(t, { tabInfo: selected(), enlarged: true });
    await waitFor(() => s.frames.length);
    const session = s.sessions[0];
    const signal = (visible) => session.event('Page.screencastVisibilityChanged', { visible });
    s.waitScreenshot = true;
    signal(false);
    await waitFor(() => s.finishScreenshot);
    assert.equal(s.changes, 1);
    signal(true);
    session.frame(8);
    s.finishScreenshot();
    signal(false);
    await waitFor(() => s.frames.length > 1);
    assert.deepEqual(s.frames[1], [jpeg(9), 'background']);
    assert.equal(s.calls('Page.captureScreenshot')[0].params.quality, 90);
    s.waitScreenshot = false;
    s.windowState = 'normal';
    await waitFor(() => s.frames.length >= 3);
    assert.equal(s.frames[2][1], 'background');
    assert.equal(s.changes, 1);
    signal(true);
    await waitFor(() => s.changes === 2);
    session.frame(3);
    await waitFor(() => s.frames.at(-1)?.length === 1);
    assert.deepEqual(s.frames.at(-1), [jpeg(3)]);
    assert.equal(s.sessions.length, 1);
    assert.deepEqual(s.dropped, []);
});

test('fresh compositor pushes displace periodic captures while the active window stays hidden', async (t) => {
    const s = await fixture(t, { visible: false, staticPage: true, tabInfo: selected() });
    await waitFor(() => s.frames.length);
    for (const n of [3, 4, 5]) {
        s.sessions[0].frame(n);
        await waitFor(() => s.frames.at(-1)[0][2] === n);
        assert.equal(s.frames.at(-1)[1], 'background');
        assert.equal(s.calls('Page.captureScreenshot').length, 1);
    }
    await waitFor(() => s.calls('Page.captureScreenshot').length === 2);
    assert.equal(s.calls('Page.screencastFrameAck').length, 3);
});

test('an inactive, ambiguous, unpaired or unverified tab never authorizes a capture', async (t) => {
    const [page, active] = selected();
    const legacy = { ...active, embedderData: undefined };
    for (const overrides of [
        { tabInfo: undefined },
        { tabInfo: [page, { ...active, embedderData: { tabActive: false } }] },
        { tabInfo: [page, active, { ...page, targetId: 'B' }] },
        { tabInfo: [page, active, { ...active, targetId: 'tab-b' }] },
        { tabInfo: [page, { ...active, browserContextId: 'other' }] },
        { tabInfo: [{ ...page, parentId: 'another-tab' }, active] },
        { tabInfo: [{ ...page, subtype: 'prerender' }, active] },
        {
            tabInfo: [
                page,
                legacy,
                { ...legacy, url: 'https://other.example.test/', targetId: 'tab-b' },
            ],
        },
        { tabInfo: [page, legacy], windowState: 'normal' },
        { host: 8 },
        { windowState: 'unknown' },
        { error: 'Browser.getWindowForTarget' },
    ]) {
        const s = await fixture(t, { visible: false, tabInfo: selected(), ...overrides });
        await waitFor(() => s.dropped.length);
        s.handle.close();
        assert.deepEqual(s.calls('Page.captureScreenshot'), []);
        assert.deepEqual(s.frames, []);
    }
    const older = await fixture(t, { visible: false, tabInfo: [page, legacy] });
    await waitFor(() => older.frames.length);
    assert.equal(older.frames[0][1], 'background');
});

test('a delayed minimized capture cannot survive a changed document, tab, window or watch', async (t) => {
    for (const change of [
        (s) => {
            s.tabInfo[1].embedderData.tabActive = false;
        },
        (s) => {
            s.tabInfo[1].targetId = 'different';
        },
        (s) => {
            s.targets = [tab('B'), tab()];
        },
        (s) => {
            s.loaderId = 'next';
        },
        (s) => {
            s.host = 9;
        },
    ]) {
        const s = await fixture(t, {
            visible: false,
            waitScreenshot: true,
            tabInfo: selected(),
            enlarged: true,
        });
        await waitFor(() => s.finishScreenshot);
        change(s);
        s.finishScreenshot();
        await waitFor(() => s.dropped.length);
        s.handle.close();
        assert.deepEqual(s.frames, []);
    }
    const s = await fixture(t, {
        visible: false,
        waitScreenshot: true,
        tabInfo: selected(),
        enlarged: true,
    });
    await waitFor(() => s.finishScreenshot);
    await delay(320);
    assert.equal(s.calls('Page.captureScreenshot').length, 1);
    s.handle.close();
    s.finishScreenshot();
    await delay(310);
    assert.deepEqual(s.frames, []);
    assert.deepEqual(s.dropped, []);
    assert.equal(s.calls('Page.captureScreenshot').length, 1);
});

test('visibility loss invalidates immediately and reselects only the new visible web page', async (t) => {
    const s = await fixture(t);
    await waitFor(() => s.frames.length);
    assert.equal(s.handle.showing('A', 'loader-a', true), true);
    assert.equal(s.handle.showing('A', 'other-loader', true), false);
    const original = s.sessions[0];
    s.targets = [tab('B', 'https://next.example.test/'), tab()];
    original.event('Page.screencastVisibilityChanged', { visible: false });
    original.frame(8);
    await waitFor(() => s.dropped.length);
    assert.equal(s.handle.showing('A', 'loader-a', true), false);
    assert.deepEqual(s.frames, [[jpeg(1)]]);
    await waitFor(() => s.frames.length === 2);
    assert.equal(s.handle.showing('B', 'loader-a', true), true);
    assert.equal(s.sessions[1].path, '/devtools/page/B');
    assert.deepEqual(s.dropped, [[]]);
    s.targets = [tab('C', 'chrome://newtab/'), ...s.targets];
    await waitFor(() => s.dropped.length === 2);
    assert.equal(s.sessions.length, 2);
});

test('a root navigation clears stale frames, while a subframe change preserves the current page', async (t) => {
    const s = await fixture(t, { interactive: true });
    await waitFor(() => s.frames.length);
    const session = s.sessions[0];
    session.event('Page.frameNavigated', { frame: { id: 'B', parentId: 'A' } });
    session.frame(2);
    await waitFor(() => s.frames.length === 2);
    session.event('Page.frameNavigated', { frame: { id: 'A', loaderId: 'new-document' } });
    session.frame(3);
    await waitFor(() => s.dropped.length);
    assert.equal(await s.handle.input({ kind: 'key', key: 'Enter' }), false);
    assert.deepEqual(s.frames, [[jpeg(1)], [jpeg(2)]]);
    assert.deepEqual(s.inputs(), []);
});

test('malformed, foreign-session and oversized frame data fail closed without leaking error details', async (t) => {
    for (const bad of [
        { params: { sessionId: 1, data: 'bm90LWEtanBlZw==' } },
        { sessionId: 'foreign', params: { sessionId: 2, data: jpeg(3).toString('base64') } },
        {
            params: {
                sessionId: 3,
                data: 'a'.repeat(Math.ceil(previewByteLimit(false) / 3) * 4 + 4),
            },
        },
    ]) {
        const s = await fixture(t);
        await waitFor(() => s.frames.length);
        s.sessions[0].send({ method: 'Page.screencastFrame', ...bad });
        await waitFor(() => s.dropped.length);
        s.handle.close();
        assert.deepEqual(s.frames, [[jpeg(1)]]);
        assert.deepEqual(s.dropped, [[]]);
    }
});

test('explicit local takeover serializes normalized clicks, scrolling, IME text and keys', async (t) => {
    const s = await fixture(t, { interactive: true });
    assert.equal(await s.handle.input({ kind: 'key', key: 'Enter' }), false);
    await waitFor(() => s.frames.length);
    const events = [
        { kind: 'click', x: 0.5, y: 1 },
        { kind: 'wheel', x: 0.25, y: 0.25, deltaX: 0, deltaY: -75 },
        { kind: 'text', text: '中文输入' },
        { kind: 'key', key: 'Enter' },
        { kind: 'key', key: 'ArrowDown' },
    ];
    assert.deepEqual(
        await Promise.all(events.map((e) => s.handle.input(e))),
        events.map(() => true),
    );
    const sent = s.inputs();
    assert.deepEqual(
        sent.map((x) => x.params.type || x.method),
        [
            'mousePressed',
            'mouseReleased',
            'mouseWheel',
            'Input.insertText',
            'keyDown',
            'keyUp',
            'rawKeyDown',
            'keyUp',
        ],
    );
    assert.deepEqual(
        sent.slice(0, 3).map((x) => [x.params.x, x.params.y]),
        [
            [400, 599],
            [400, 599],
            [200, 150],
        ],
    );
    assert.deepEqual(sent[3].params, { text: '中文输入' });
    assert.equal(sent[4].params.text, '\r');
    assert.equal(sent[6].params.windowsVirtualKeyCode, 40);
    assert.equal(s.calls('Page.getLayoutMetrics').length, 2);
    s.handle.close();
    assert.equal(await s.handle.input(events[0]), false);
});

test('takeover rejects malformed messages, control characters and non-whitelisted keys', async (t) => {
    const s = await fixture(t, { interactive: true });
    await waitFor(() => s.frames.length);
    for (const bad of [
        null,
        [],
        {},
        { kind: 'text', text: 'a\nb' },
        { kind: 'text', text: 'x'.repeat(1025) },
        { kind: 'key', key: 'F12' },
        { kind: 'key', key: 'Enter', modifiers: 2 },
        { kind: 'click', x: -1, y: 0 },
        { kind: 'click', x: 0, y: NaN },
        { kind: 'click', x: 1.1, y: 0 },
        { kind: 'wheel', x: 1, y: 1, deltaX: 0, deltaY: Infinity },
        { method: 'Page.reload', params: {} },
    ])
        assert.equal(await s.handle.input(bad), false);
    assert.deepEqual(s.inputs(), []);
});

test('takeover rechecks the active target and document before writing any input', async (t) => {
    for (const mutate of [
        (s) => {
            s.loaderId = 'new-document';
        },
        (s) => {
            s.targets = [tab('B'), tab()];
        },
        (s) => {
            s.root = { url: 'chrome://newtab/' };
        },
    ]) {
        const s = await fixture(t, { interactive: true });
        await waitFor(() => s.frames.length);
        mutate(s);
        assert.equal(await s.handle.input({ kind: 'text', text: 'hello' }), false);
        assert.deepEqual(s.inputs(), []);
        assert.deepEqual(s.dropped, [[]]);
        s.handle.close();
    }
});

test('losing the session while validating input cancels both in-flight and queued operations', async (t) => {
    const s = await fixture(t, { interactive: true, waitMetrics: true });
    await waitFor(() => s.frames.length);
    const first = s.handle.input({ kind: 'click', x: 0, y: 0 });
    const second = s.handle.input({ kind: 'text', text: 'hello' });
    await waitFor(() => s.finishMetrics);
    s.sessions[0].ws.terminate();
    assert.deepEqual(await Promise.all([first, second]), [false, false]);
    assert.deepEqual(s.inputs(), []);
    assert.deepEqual(s.dropped, [[]]);
});

test('bad ports are rejected locally and immediate close suppresses all callbacks', async () => {
    const callbacks = [];
    const options = {
        onUnavailable: () => callbacks.push('unavailable'),
        onFrame: () => callbacks.push('frame'),
    };
    for (const debugPort of [null, '1234', -1, 0, 65536]) {
        const h = openLivePreview({ debugPort, ...options });
        assert.equal(await h.input({ kind: 'text', text: 'hello' }), false);
        h.close();
    }
    openLivePreview({ debugPort: 0, ...options }).close();
    await delay(10);
    assert.deepEqual(callbacks, Array(5).fill('unavailable'));
});
