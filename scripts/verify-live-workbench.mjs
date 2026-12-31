import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { openLivePreview } from '../electron/drivers/livePreview.js';
import { verifyCursorWindow } from './verify-cursor-overlay.mjs';
import { AiCursor } from '../electron/services/aiCursor.js';
import { LiveWorkbench } from '../electron/services/liveWorkbench.js';
import { createAutomationBackend } from '../electron/services/automationService.js';
import { AutomationServer } from '../electron/transport/automationServer.js';

async function waitFor(check, message) {
    for (let i = 0; i < 120; i++) {
        if (check()) return;
        await delay(50);
    }
    assert.fail(message);
}

// Read only the JPEG frame header. No image is written or sent to a renderer.
function jpegSize(bytes) {
    for (let pos = 2; pos + 9 < bytes.length && bytes[pos] === 0xff;) {
        const marker = bytes[pos + 1];
        if (marker === 0xc0 || marker === 0xc2) {
            return [bytes.readUInt16BE(pos + 7), bytes.readUInt16BE(pos + 5)];
        }
        const length = bytes.readUInt16BE(pos + 2);
        if (length < 2) break;
        pos += length + 2;
    }
    throw new Error('Missing JPEG frame dimensions');
}

async function verifyDesktopQuality(page, workbench, watch) {
    const viewport = page.viewportSize();
    const desktop = { width: 3440, height: 1440 };
    const display = { bounds: { width: 2752, height: 1152 }, scaleFactor: 1.25 };
    const samples = [];
    const changeView = (enlarged) => {
        samples.length = 0;
        assert.ok(
            workbench.watch({
                ...watch,
                id: enlarged ? 'full' : 'tiles',
                enlarged,
                getDisplay: () => display,
                send({ jpeg, ...frame }) {
                    if (!jpeg) return;
                    samples.push({
                        size: jpegSize(jpeg),
                        at: performance.now(),
                        bytes: jpeg.length,
                    });
                    workbench.acknowledge(frame);
                },
            }),
        );
    };
    // Change only this supervised synthetic page, never the user's browser.
    await page.setViewportSize(desktop);
    const motion = await page.addStyleTag({
        content: `
        @keyframes slide { to { transform: translateX(85vw) } }
        body::after { content: 'Cabin · 123456789'; position:fixed; inset:0 auto 0 0; width:15vw;
            background:repeating-linear-gradient(30deg,#b5e6cd 0 22px,#6ba8aa 22px 36px);
            animation:slide 1.5s infinite alternate linear; font:32px sans-serif; }
    `,
    });
    try {
        changeView(false);
        await waitFor(() => samples.length >= 2, 'No animated tile frames');
        const [w, h] = samples.at(-1).size;
        assert.ok(
            w >= 1278 && w <= 1280 && Math.abs(h - (1280 * desktop.height) / desktop.width) < 3,
            'Unexpected tile size ' + w + 'x' + h,
        );
        changeView(true);
        await waitFor(() => samples.length >= 2, 'No animated desktop frames');
        await delay(1600);
        const [first] = samples;
        const last = samples.at(-1);
        assert.deepEqual(last.size, [desktop.width, desktop.height]);
        assert.deepEqual(page.viewportSize(), desktop);
        assert.ok(samples.length >= 4 && last.at - first.at > 800, 'Preview stopped during motion');
        const fps = (((samples.length - 1) * 1000) / (last.at - first.at)).toFixed(1);
        const kib = Math.round(
            samples.reduce((sum, s) => sum + s.bytes, 0) / samples.length / 1024,
        );
        console.log(
            `[preview] tile=${w}x${h} viewer=${last.size.join('x')} ${fps} fps ${kib} KiB/frame (synthetic motion)`,
        );
    } finally {
        workbench.close();
        await motion.evaluate((style) => style.remove());
        if (viewport) await page.setViewportSize(viewport);
    }
}

// A normal Playwright context emulates focus and can keep delivering a visible
// screencast even after minimization. Create a disposable native context through
// the same supervised browser and verify the exact target before using it.
export async function verifyMinimizedPreview({
    browser,
    debugPort,
    pid,
    foreground,
    foregroundOnly,
    desktop,
}) {
    const manager = await browser.newBrowserCDPSession();
    const { browserContextId } = await manager.send('Target.createBrowserContext', {
        disposeOnDetach: true,
    });
    const record = { debugPort };
    const pointers = [];
    const source = Symbol();
    let latest;
    let image;
    let frames = 0;
    let disconnects = 0;
    let cleared = 0;
    const workbench = new LiveWorkbench({
        getProcess: () => record,
        pending: () => false,
        proxyRunning: () => true,
        disconnect: () => ++disconnects,
        open: openLivePreview,
    });
    const watch = (enlarged) =>
        workbench.watch({
            id: 'minimized',
            sendPointer: ({ points }) => pointers.push(...points),
            profiles: ['fixture'],
            visible: () => true,
            enlarged,
            send({ jpeg, ...frame }) {
                latest = frame;
                image = jpeg;
                if (frame.state === 'unavailable') ++cleared;
                if (jpeg) {
                    ++frames;
                    workbench.acknowledge(frame);
                }
            },
        });
    try {
        const next = browser.contexts()[0].waitForEvent('page', { timeout: 5000 });
        const { targetId } = await manager.send('Target.createTarget', {
            browserContextId,
            url: 'about:blank',
        });
        const page = await next;
        const session = await page.context().newCDPSession(page);
        const { targetInfo } = await session.send('Target.getTargetInfo');
        assert.ok(
            targetInfo.browserContextId === browserContextId && targetInfo.targetId === targetId,
        );
        await page.route('https://preview.example.test/**', (route) =>
            route.fulfill({
                contentType: 'text/html',
                body: '<!doctype html><title>Cursor fixture</title><style>body{background:#185b52}</style>Stage 1',
            }),
        );
        await page.goto('https://preview.example.test/background', {
            waitUntil: 'commit',
            timeout: 6000,
        });
        const { targetInfos } = await session.send('Target.getTargets', {
            filter: [{ type: 'tab' }],
        });
        const canSelect = targetInfos.some(
            (item) => item.browserContextId === browserContextId && item.embedderData?.tabActive,
        );
        let otherTab;
        if (canSelect) {
            // Exercise a real unselected tab in the same isolated browser window.
            otherTab = await manager.send('Target.createTarget', {
                browserContextId,
                url: 'about:blank',
                background: true,
            });
        }
        const bounds = () => session.send('Browser.getWindowForTarget', { targetId });
        const { windowId } = await bounds();
        const setWindow = (windowState) =>
            session.send('Browser.setWindowBounds', { windowId, bounds: { windowState } });
        const checkTabs = async () => {
            otherTab ??= await manager.send('Target.createTarget', {
                browserContextId,
                url: 'about:blank',
                background: true,
            });
            assert.equal(
                (await manager.send('Browser.getWindowForTarget', otherTab)).windowId,
                windowId,
            );
            console.log('[preview] two tabs in one window, tabActive supported:', canSelect);
            try {
                await verifyCursorWindow({
                    session,
                    windowId,
                    debugPort,
                    targetId,
                    pid,
                    manager,
                    otherTab,
                    desktop,
                });
            } finally {
                await manager.send('Target.closeTarget', otherTab);
            }
        };
        if (foregroundOnly) {
            await setWindow('normal');
            await delay(400);
            return await checkTabs();
        }
        const stillMinimized = async () => {
            assert.equal((await bounds()).bounds.windowState, 'minimized');
            assert.equal(await page.evaluate(() => document.visibilityState), 'hidden');
        };
        // Two encoders can produce different JPEG bytes for identical pixels.
        // Decode only this synthetic fixture's frames offscreen and check the
        // center pixel so a re-encoded stale frame cannot count as progress.
        const waitForColor = async (hex) => {
            let tested;
            const expected = hex.match(/[0-9a-f]{2}/gi).map((part) => parseInt(part, 16));
            for (let i = 0; i < 120; i++) {
                if (image && image !== tested) {
                    tested = image;
                    const rgb = await page.evaluate(async (encoded) => {
                        const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
                        const bitmap = await createImageBitmap(
                            new Blob([bytes], { type: 'image/jpeg' }),
                        );
                        const ctx = new OffscreenCanvas(1, 1).getContext('2d');
                        ctx.drawImage(
                            bitmap,
                            Math.floor(bitmap.width / 2),
                            Math.floor(bitmap.height / 2),
                            1,
                            1,
                            0,
                            0,
                            1,
                            1,
                        );
                        bitmap.close();
                        return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
                    }, tested.toString('base64'));
                    if (rgb.every((value, index) => Math.abs(value - expected[index]) <= 8)) return;
                }
                await delay(50);
            }
            assert.fail('Preview did not show the expected synthetic page color');
        };
        await setWindow('minimized');
        await delay(450);
        await stillMinimized();
        for (const enlarged of [false, true]) {
            const prior = frames;
            assert.ok(watch(enlarged));
            await waitFor(
                () => frames > prior && latest.state === 'background',
                'No minimized preview',
            );
            assert.ok(latest.capturedAt > 0);
            assert.equal(workbench.action({ ...latest, action: 'claim' }), false);
            assert.equal(disconnects, 0);
            await waitForColor(enlarged ? '#324bb7' : '#185b52');
            const start = performance.now();
            const color = enlarged ? '#b14f21' : '#324bb7';
            await page.addStyleTag({ content: 'body { background: ' + color + ' }' });
            await waitForColor(color);
            assert.equal(latest.state, 'background');
            const elapsed = Math.round(performance.now() - start);
            await stillMinimized();
            console.log(
                '[preview] minimized ' +
                    (enlarged ? 'viewer' : 'tile') +
                    ' ' +
                    jpegSize(image).join('x') +
                    ', changed in ' +
                    elapsed +
                    ' ms, still hidden',
            );
        }
        const beforeNavigation = cleared;
        await page.goto('https://preview.example.test/next-step');
        await waitFor(
            () => cleared > beforeNavigation && latest.state === 'background' && !!image,
            'Minimized preview did not clear the previous document and follow navigation',
        );
        await waitForColor('#185b52');
        await stillMinimized();
        console.log('[preview] minimized navigation passed, extra background tab=' + canSelect);
        const cursor = new AiCursor({ workbench, getProcess: () => record });
        try {
            cursor.observe({
                profileId: 'fixture',
                debugPort,
                targetId,
                client: 'Pi',
                source,
                point: { kind: 'move', x: 100, y: 80, time: performance.now() },
            });
            await waitFor(() => pointers.length > 0, 'No cursor over minimized page');
            assert.equal(pointers[0].label, 'Pi');
            await stillMinimized();
        } finally {
            cursor.clear();
        }
        const beforeRestore = frames;
        await setWindow('normal');
        await delay(400);
        assert.equal((await bounds()).bounds.windowState, 'normal');
        // Windows can leave a restored test window covered. It must still
        // receive updates, with the streaming path used once actually visible.
        const visibility = await page.evaluate(() => document.visibilityState);
        await waitFor(
            () =>
                frames > beforeRestore &&
                latest.state === (visibility === 'visible' ? 'live' : 'background'),
            'Preview stopped after restore',
        );
        console.log(
            '[preview] restored window, document=' + visibility + ', preview=' + latest.state,
        );
        if (foreground && process.platform === 'win32') {
            await checkTabs();
        }
        const beforeMinimize = frames;
        await setWindow('minimized');
        await waitFor(
            () => frames > beforeMinimize && latest.state === 'background',
            'Open preview lost on minimize',
        );
        await stillMinimized();
        const release = workbench.beginWrite('fixture');
        const count = frames;
        await delay(850);
        assert.equal(latest.state, 'private');
        assert.equal(image, undefined);
        assert.equal(frames, count);
        release();
        console.log(
            '[preview] minimized startup, changes, restore, re-minimize and concealment passed',
        );
    } finally {
        workbench.close();
        await manager.send('Target.disposeBrowserContext', { browserContextId });
        await manager.detach();
    }
}

async function checkGuardedCursor(page, socket, pointers) {
    const session = await page.context().newCDPSession(page);
    const { targetInfo } = await session.send('Target.getTargetInfo');
    const {
        cssVisualViewport: { clientWidth, clientHeight },
    } = await session.send('Page.getLayoutMetrics');
    await session.detach();
    let sequence = 2;
    function call(method, params, sessionId) {
        return new Promise((resolve, reject) => {
            const id = ++sequence;
            const timeout = setTimeout(() => {
                socket.off('message', receive);
                reject(new Error('Cursor relay timed out'));
            }, 6000);
            function receive(data) {
                const value = JSON.parse(data.toString());
                if (value.id !== id) return;
                clearTimeout(timeout);
                socket.off('message', receive);
                if (value.error) reject(new Error('Fixture relay rejected ' + method));
                else resolve(value.result);
            }
            socket.on('message', receive);
            socket.send(JSON.stringify({ id, method, params, sessionId }));
        });
    }
    const { sessionId } = await call('Target.attachToTarget', {
        targetId: targetInfo.targetId,
        flatten: true,
    });
    const final = { x: Math.floor(clientWidth * 0.6), y: Math.floor(clientHeight * 0.75) };
    const move = (params) => call('Input.dispatchMouseEvent', params, sessionId);
    await move({ type: 'mouseMoved', x: 40, y: 40 });
    await move({ type: 'mouseMoved', ...final });
    await move({ type: 'mousePressed', ...final, button: 'left', clickCount: 1 });
    await move({ type: 'mouseReleased', ...final, button: 'left', clickCount: 1 });
    await move({ type: 'mouseWheel', ...final, deltaX: 0, deltaY: -100 });
    await waitFor(() => pointers.some((p) => p.direction === 'up'), 'No wheel on cursor relay');
    const down = pointers.find((p) => p.kind === 'down');
    assert.ok(down && Math.abs(down.x - 0.6) < 0.03 && Math.abs(down.y - 0.75) < 0.03);
    assert.ok(pointers.some((p) => p.kind === 'up'));
    assert.ok(pointers.filter((p) => p.kind === 'move').length > 2);
    assert.ok(pointers.every((p) => p.label === 'Codex'));
    console.log(
        '[preview] guarded cursor, shaped steps, click and wheel passed, samples=' +
            pointers.length,
    );
}

// Called only from browser-probe, inside its existing guarded diagnostic slot.
// The page, interactions and all frame bytes stay local and synthetic.
export async function verifyLiveWorkbench({ page, context, debugPort }) {
    await context.route('https://preview.example.test/**', (route) =>
        route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><style>html,body{margin:0}button,input{display:block;box-sizing:border-box;width:100vw;height:50vh;font-size:32px}body{height:180vh}</style>
            <button onclick="this.textContent=Number(this.textContent)+1">0</button><input>`,
        }),
    );
    await page.goto('https://preview.example.test/');
    await page.bringToFront();
    const record = { debugPort, proxyId: 'fixture' };
    const profile = { id: randomUUID(), name: 'Preview fixture', isRunning: true };
    const pointers = [];
    let online = true;
    let latest;
    let frames = 0;
    let disconnects = 0;
    const workbench = new LiveWorkbench({
        getProcess: (id) => (id === profile.id ? record : null),
        proxyRunning: () => online,
        pending: (id) => backend.profileOperationPending(id),
        open: openLivePreview,
        disconnect: (id) => {
            ++disconnects;
            server.cdpGuard.disconnectProfileSessions(id, 'Manual control active', {
                closeCode: 1001,
                status: 409,
                code: 'PROFILE_BUSY',
            });
        },
    });
    const backend = createAutomationBackend({
        underDesktopControl: (id) => workbench.controlling(id),
        chromeManager: {
            getAllEnvironments: () => [profile],
            getRunningEnvironmentSummary: () => ({
                count: 1,
                ids: [profile.id],
                names: [profile.name],
            }),
            getActiveEnvironment: () => profile,
            getAutomationConnectionInfo: () => ({ debugPort }),
        },
    });
    const localKey = randomUUID();
    const cursor = new AiCursor({ workbench, getProcess: () => record });
    const server = new AutomationServer({
        backend,
        logger: {},
        getRequiredToken: () => localKey,
        cdpGuardOptions: { onPointer: (sample) => cursor.observe(sample) },
    });
    const clients = new Set();
    function connect(port, direct = false) {
        return new Promise((resolve, reject) => {
            const path = '/devtools/browser' + (direct ? '/' + profile.id : '');
            const socket = new WebSocket('ws://127.0.0.1:' + port + path, {
                headers: { Authorization: 'Bearer ' + localKey, 'x-cabin-client': 'codex' },
                handshakeTimeout: 5000,
            });
            clients.add(socket);
            socket.once('open', () => resolve(socket));
            socket.once('unexpected-response', (_request, reply) => {
                reply.resume();
                resolve(reply.statusCode);
                socket.terminate();
            });
            socket.on('error', () => reject(new Error('Preview client connection failed')));
        });
    }
    async function verifyClient(socket) {
        assert.ok(socket instanceof WebSocket, 'Guarded CDP status ' + Number(socket));
        const reply = once(socket, 'message', { signal: AbortSignal.timeout(4000) });
        socket.send(JSON.stringify({ id: 1, method: 'Browser.getVersion' }));
        const [message] = await reply;
        assert.ok(JSON.parse(message.toString()).result?.protocolVersion);
    }
    const watch = {
        id: 'probe',
        sendPointer: ({ points }) => pointers.push(...points),
        profiles: [profile.id],
        visible: () => true,
        send({ jpeg, ...frame }) {
            latest = frame;
            if (jpeg) {
                assert.equal(jpeg.readUInt16BE(), 0xffd8);
                frames++;
                workbench.acknowledge(frame);
            }
        },
    };
    const act = (action, input) => workbench.action({ ...latest, action, input });
    try {
        await verifyDesktopQuality(page, workbench, watch);
        const { port } = await server.start({ port: 0 });
        const client = await connect(port);
        assert.ok(workbench.watch(watch));
        await waitFor(() => frames > 0, 'No first JPEG');
        assert.equal(disconnects, 0);
        await verifyClient(client);
        await checkGuardedCursor(page, client, pointers);
        const before = frames;
        await page.getByRole('button').click({ timeout: 3000 });
        await waitFor(() => frames > before, 'No change after external click');
        assert.equal(await act('input', { kind: 'click', x: 0.5, y: 0.25 }), false);
        assert.equal(await page.textContent('button'), '1');
        const previous = latest;
        const disconnected = once(client, 'close', { signal: AbortSignal.timeout(5000) });
        assert.ok(act('claim'));
        assert.equal(disconnects, 1);
        assert.equal((await disconnected)[0], 1001);
        for (const direct of [true, false]) {
            assert.ok(
                (await connect(port, direct)) === 409,
                'Manual control must block new agents',
            );
        }
        await waitFor(() => latest.controlled && latest.state === 'live', 'No interactive preview');
        assert.equal(workbench.action({ ...previous, action: 'claim' }), false);
        assert.ok(await act('input', { kind: 'click', x: 0.5, y: 0.25 }));
        assert.equal(await page.textContent('button'), '2');
        assert.ok(await act('input', { kind: 'click', x: 0.5, y: 0.75 }));
        assert.ok(await act('input', { kind: 'text', text: '测试ABC' }));
        assert.ok(await act('input', { kind: 'key', key: 'Backspace' }));
        assert.equal(await page.inputValue('input'), '测试AB');
        assert.ok(await act('input', { kind: 'wheel', x: 0.5, y: 0.25, deltaX: 0, deltaY: 128 }));
        await page.waitForFunction(() => window.scrollY > 0, undefined, { timeout: 3000 });
        const stale = latest;
        const blank = await context.newPage();
        await blank.bringToFront();
        await waitFor(() => latest.state === 'unavailable', 'Old tab was not cleared');
        await blank.close();
        await page.bringToFront();
        await waitFor(() => latest.state === 'live', 'No reconnect after tab switch');
        assert.equal(
            await workbench.action({
                ...stale,
                action: 'input',
                input: { kind: 'key', key: 'Enter' },
            }),
            false,
        );
        assert.ok(act('release'));
        await waitFor(() => !latest.controlled && latest.state === 'live', 'Release failed');
        const resumed = await connect(port, true);
        await verifyClient(resumed);
        const closeAgain = once(resumed, 'close', { signal: AbortSignal.timeout(5000) });
        assert.ok(act('claim'));
        assert.equal((await closeAgain)[0], 1001);
        await waitFor(() => latest.controlled && latest.state === 'live', 'Second claim failed');
        const release = workbench.beginWrite(profile.id);
        assert.equal(latest.state, 'private');
        assert.equal(workbench.controlling(profile.id), false);
        const blocked = frames;
        await page.reload();
        await delay(350);
        assert.equal(frames, blocked);
        assert.equal(act('resume'), false);
        release();
        assert.ok(act('resume'));
        await waitFor(() => latest.state === 'live', 'Manual resume did not restart preview');
        online = false;
        workbench.refresh();
        assert.equal(latest.state, 'offline');
        assert.equal(workbench.close('probe'), true);
        console.log(
            '[preview] live, Guarded CDP handoff, manual input, tab isolation, concealment and proxy loss passed',
        );
    } finally {
        workbench.close();
        for (const client of clients) client.terminate();
        cursor.clear();
        await server.stop();
    }
}
