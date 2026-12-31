import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { openCursorTarget } from '../electron/drivers/cursorTarget.js';
import { cursorWindowState, findCursorWindow, sameRect } from '../electron/drivers/cursorWindow.js';

// Limit the optional visible-window check to the single synthetic window with
// both the expected bounds and the supervised child's PID. There is also a
// blank launch window in this process. Do not activate either one.
async function revealFixture(pid, { left: x, top: y, width, height }) {
    const user = (await import('koffi')).default.load('user32.dll');
    const find = user.func('uintptr_t __stdcall FindWindowExW(uintptr_t,uintptr_t,str16,str16)');
    const owner = user.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t, void*)');
    const rect = user.func('int __stdcall GetWindowRect(uintptr_t,void*)');
    const position = user.func(
        'int __stdcall SetWindowPos(uintptr_t,intptr_t,int,int,int,int,uint32_t)',
    );
    const candidates = [];
    let host = 0;
    for (let i = 0; i < 512 && (host = find(0, host, 'Chrome_WidgetWin_1', null)); i++) {
        const current = new Uint32Array(1);
        const r = new Int32Array(4);
        if (!owner(host, current) || current[0] !== pid || !rect(host, r)) continue;
        if (
            sameRect(
                { x, y, width, height },
                { x: r[0], y: r[1], width: r[2] - r[0], height: r[3] - r[1] },
                2,
            )
        )
            candidates.push(host);
    }
    assert.equal(candidates.length, 1);
    const move = (z) => position(candidates[0], z, 0, 0, 0, 0, 0x213); // NOACTIVATE, NOMOVE, NOSIZE, NOOWNERZORDER
    assert.ok(move(-1)); // HWND_TOPMOST on the disposable fixture only
    return () => move(-2); // HWND_NOTOPMOST
}

export async function verifyCursorWindow({
    session,
    windowId,
    debugPort,
    targetId,
    pid,
    manager,
    otherTab,
    desktop,
}) {
    const change = (bounds) => session.send('Browser.setWindowBounds', { windowId, bounds });
    const check = async (state) => {
        // The window can report its new outer bounds before the child HWND
        // and its web contents have caught up. Wait for all three to agree.
        await delay(200);
        const timeout = performance.now() + 1800;
        let last;
        do {
            await delay(75);
            const stage = await sample(state);
            if (stage.host) return stage.host;
            last = stage;
        } while (performance.now() < timeout);
        assert.fail('No matching ' + state + ' Chrome renderer: ' + JSON.stringify(last));
    };
    const sample = async (state) => {
        const target = openCursorTarget({ debugPort, targetId, native: true, onLost() {} });
        try {
            const view = await target.measure();
            if (view?.bounds?.windowState !== state) return { selected: !!view?.bounds };
            const host = findCursorWindow(pid, view, (rect) => rect);
            if (!host)
                return { width: view.width, height: view.height, caption: !!view.matchesCaption };
            assert.notEqual(cursorWindowState(host), 'hidden');
            assert.ok((await target.measure()).bounds);
            console.log(
                '[preview] Windows renderer matched',
                state,
                host.rect.width,
                host.rect.height,
            );
            return { host };
        } finally {
            target.close();
        }
    };
    // Use a non-default size to exclude stale geometry from minimized capture.
    await change({ width: 936, height: 662 });
    const { bounds } = await session.send('Browser.getWindowForTarget', { targetId });
    const lower = await revealFixture(pid, bounds);
    try {
        const host = await check('normal');
        await manager.send('Target.activateTarget', otherTab);
        await delay(250);
        const hidden = openCursorTarget({ debugPort, targetId, native: true, onLost() {} });
        try {
            const view = await hidden.measure();
            assert.ok(view);
            assert.equal(
                findCursorWindow(pid, view, (rect) => rect),
                undefined,
                'Cursor would cover the wrong tab',
            );
            assert.equal(cursorWindowState(host), 'hidden');
        } finally {
            hidden.close();
            await manager.send('Target.activateTarget', { targetId });
        }
        console.log('[preview] background tab rejected');
        await check('normal');
        await change({ windowState: 'maximized' });
        await check('maximized');
        assert.equal(cursorWindowState(host), 'hidden');
    } finally {
        lower();
        await change({ windowState: 'normal' });
        await delay(250);
    }
    if (desktop) await verifyChromeCursor({ debugPort, pid, targetId });
}

// Exercise the built Windows desktop and the supervised browser together.
// Only inspect pixels in Cabin's own transparent renderer, never the screen.
async function verifyChromeCursor({ debugPort, pid, targetId }) {
    const { createDesktopFixture } = await import('./desktop-test-fixture.mjs');
    const project = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
    const fixture = await createDesktopFixture(project);
    let app;
    try {
        app = await fixture.launch();
        const main = await app.firstWindow();
        await main.getByTestId('initial-setup-dialog').waitFor({ timeout: 15000 });
        const results = await app.evaluate(
            async ({ BrowserWindow }, { debugPort, pid, targetId, root }) => {
                const load = process
                    .getBuiltinModule('node:module')
                    .createRequire(root + '/main.js');
                const { CursorOverlay } = load('./app/cursorOverlay.js');
                const { LiveWorkbench } = load('./services/liveWorkbench.js');
                const { AiCursor } = load('./services/aiCursor.js');
                const { openLivePreview } = load('./drivers/livePreview.js');
                const native = load('koffi').load('user32.dll');
                const getWindow = native.func('uintptr_t __stdcall GetWindow(uintptr_t, uint32_t)');
                const getOwner = native.func(
                    'uint32_t __stdcall GetWindowThreadProcessId(uintptr_t, void*)',
                );
                const [main] = BrowserWindow.getAllWindows();
                main.hide();
                const record = { debugPort, pid };
                const getProcess = () => record;
                const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
                const workbench = new LiveWorkbench({
                    getProcess,
                    open: openLivePreview,
                    proxyRunning: () => true,
                    pending: () => false,
                    disconnect() {},
                });
                const cursor = new AiCursor({
                    workbench,
                    getProcess,
                    overlay: new CursorOverlay(root),
                });
                const profileId = 'fixture';
                const source = Symbol();
                let pointers = 0;
                let live = false;
                const results = [];
                try {
                    for (const preview of [false, true]) {
                        if (preview) {
                            workbench.watch({
                                id: 'watch',
                                visible: () => true,
                                profiles: [profileId],
                                enlarged: true,
                                sendPointer: ({ points }) => {
                                    pointers += points.length;
                                },
                                send: (frame) => {
                                    live = frame.state === 'live';
                                    if (frame.jpeg) workbench.acknowledge(frame);
                                },
                            });
                            for (let i = 0; i < 80 && !live; i++) await wait(50);
                        }
                        cursor.observe({
                            profileId,
                            debugPort,
                            targetId,
                            source,
                            client: 'Puppeteer',
                            point: { kind: 'move', x: 240, y: 180, time: performance.now() },
                        });
                        let overlay;
                        for (let i = 0; i < 60; i++) {
                            overlay = BrowserWindow.getAllWindows().find(
                                (w) => w !== main && w.isVisible(),
                            );
                            if (overlay) break;
                            await wait(25);
                        }
                        if (!overlay) throw new Error('Cursor overlay did not appear over Chrome');
                        await wait(160);
                        const below = getWindow(overlay.getNativeWindowHandle().readUInt32LE(), 2);
                        const owner = new Uint32Array(1);
                        getOwner(below, owner);
                        const image = await overlay.webContents.capturePage({
                            x: 234,
                            y: 174,
                            width: 38,
                            height: 44,
                        });
                        const rgba = image.toBitmap();
                        let purple = 0;
                        for (let i = 0; i < rgba.length; i += 4) {
                            if (
                                rgba[i] > 170 &&
                                rgba[i + 1] < 145 &&
                                rgba[i + 2] < 190 &&
                                rgba[i + 3] > 190
                            )
                                purple++;
                        }
                        results.push({
                            preview,
                            live,
                            pointers,
                            aboveBrowser: owner[0] === pid,
                            purple,
                        });
                        cursor.hide(profileId);
                        await wait(100);
                        if (overlay.isVisible())
                            throw new Error('Cursor overlay survived disconnect');
                    }
                    return results;
                } finally {
                    cursor.clear();
                    workbench.close();
                }
            },
            { debugPort, pid, targetId, root: path.join(project, 'dist', 'electron') },
        );
        console.log('[preview] cursor on original window', JSON.stringify(results));
        for (const result of results) {
            assert.equal(result.live, result.preview);
            assert.equal(result.pointers > 0, result.preview);
            assert.ok(result.aboveBrowser);
            assert.ok(result.purple > 25);
        }
    } finally {
        await fixture.close(app);
        await fixture.dispose();
    }
}

// Use the existing supervised settings fixture as a native Chromium host.
// No extra browser launch, desktop capture, live profiles or real inputs.
export async function verifyCursorOverlay(application, project) {
    const root = path.join(project, 'dist', 'electron');
    const module = path.join(root, 'app', 'cursorOverlay.js');
    const result = await application.evaluate(
        async ({ BrowserWindow, screen }, { root, module }) => {
            const { CursorOverlay } = process.getBuiltinModule('node:module').createRequire(module)(
                module,
            );
            const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
            const [host] = BrowserWindow.getAllWindows();
            // Electron excludes invisible resize borders from getBounds(). Chrome's
            // Browser.getWindowForTarget includes them, just like GetWindowRect.
            const api = process
                .getBuiltinModule('node:module')
                .createRequire(module)('koffi')
                .load('user32.dll');
            const rect = api.func('int __stdcall GetWindowRect(uintptr_t, void *)');
            const coords = new Int32Array(4);
            rect(host.getNativeWindowHandle().readUInt32LE(), coords);
            const original = screen.screenToDipRect(null, {
                x: coords[0],
                y: coords[1],
                width: coords[2] - coords[0],
                height: coords[3] - coords[1],
            });
            const sandbox = new CursorOverlay(root);
            try {
                const profile = 'fixture';
                const { width, height } = host.getContentBounds();
                const view = {
                    width,
                    height,
                    zoom: 1,
                    bounds: {
                        left: original.x,
                        top: original.y,
                        width: original.width,
                        height: original.height,
                        windowState: 'normal',
                    },
                };
                const push = (kind, x) =>
                    sandbox.send(profile, [
                        {
                            kind,
                            x,
                            y: 0.5,
                            time: performance.now(),
                            label: 'Pi',
                        },
                    ]);
                sandbox.place(profile, process.pid, view);
                push('move', 0.25);
                const cursor = BrowserWindow.getAllWindows().find((w) => w !== host);
                if (!cursor) return { error: 'No native overlay for the test window' };
                for (let i = 0; i < 50 && !cursor.isVisible(); i++) await wait(35);
                if (!cursor.isVisible())
                    return { error: 'Transparent surface did not become visible' };
                const query = (script) => cursor.webContents.executeJavaScript(script);
                const hwnd = cursor.getNativeWindowHandle().readUInt32LE();
                const getPrevious = api.func('uintptr_t __stdcall GetWindow(uintptr_t, uint32_t)');
                const getStyle = api.func('int32_t __stdcall GetWindowLongW(uintptr_t, int)');
                const nativeClickThrough = Boolean(getStyle(hwnd, -20) & 0x20);
                const above = () =>
                    getPrevious(host.getNativeWindowHandle().readUInt32LE(), 3) === hwnd;
                const focused =
                    cursor.isFocused() || cursor.isFocusable() || cursor.isAlwaysOnTop();
                const ready = await query(
                    "typeof window.cabinCursor?.subscribe === 'function' && !window.electronAPI",
                );
                await wait(100);
                const measure = query(`new Promise(resolve => {
                    const times = [];
                    const xs = [];
                    const arrow = document.querySelector('.cb-pointer-position');
                    function tick(at) {
                        times.push(at);
                        xs.push(arrow.getBoundingClientRect().x);
                        if (at - times[0] < 2000) return requestAnimationFrame(tick);
                        const intervals = times.slice(1).map((v, i) => v - times[i]).sort((a, b) => a - b);
                        resolve({ frames: times.length, animated: new Set(xs).size,
                            median: intervals[Math.floor(intervals.length / 2)],
                            p95: intervals[Math.floor(intervals.length * 0.95)],
                            duration: times.at(-1) - times[0] });
                    }
                    requestAnimationFrame(tick);
                })`);
                const start = performance.now();
                while (performance.now() - start < 2150) {
                    const now = performance.now() - start;
                    push('move', 0.25 + now / 4300);
                    await wait(10);
                }
                push('down', 0.75);
                push('up', 0.75);
                const motion = await measure;
                await wait(75);
                const displayed = await query(`(() => {
                    const p = document.querySelector('.cb-pointer-position');
                    const box = p.getBoundingClientRect();
                    return { x: box.x / innerWidth, y: box.y / innerHeight, label: p.textContent.trim(),
                        through: getComputedStyle(p).pointerEvents === 'none' };
                })()`);
                const frequency = screen.getDisplayMatching(original).displayFrequency;
                const inOrder = above();
                let corners = 0;
                for (const [x, y] of [
                    [0, 0],
                    [1, 0],
                    [1, 1],
                    [0, 1],
                ]) {
                    sandbox.send(profile, [
                        {
                            kind: 'wheel',
                            x,
                            y,
                            label: 'Playwright',
                            direction: 'up',
                            time: performance.now(),
                        },
                    ]);
                    await wait(90);
                    if (
                        await query(`['.cb-pointer-label','.cb-pointer-wheel','.cb-pointer-arrow'].every((s) => {
                        const r = document.querySelector(s).getBoundingClientRect();
                        return r.width > 10 && r.height > 10 && r.x >= -6 && r.y >= -7 &&
                            r.right <= innerWidth + 6 && r.bottom <= innerHeight + 7;
                    })`)
                    )
                        corners++;
                }
                await wait(2150);
                const faded = await query("!document.querySelector('.cb-cursor-lit')");
                host.minimize();
                await wait(450);
                return {
                    displayed,
                    focused,
                    ready,
                    inOrder,
                    nativeClickThrough,
                    motion,
                    frequency,
                    corners,
                    faded,
                    hidden: !cursor.isVisible(),
                };
            } finally {
                sandbox.clear();
                if (host.isMinimized()) host.restore();
            }
        },
        { root, module },
    );
    console.log('[cursor-test]', JSON.stringify(result));
    assert.equal(result.error, undefined);
    assert.equal(result.focused, false);
    assert.equal(result.ready, true);
    assert.ok(result.nativeClickThrough);
    assert.ok(result.inOrder);
    assert.ok(result.faded);
    assert.equal(result.corners, 4);
    assert.ok(result.displayed.through);
    assert.equal(result.displayed.label, 'Pi');
    assert.ok(Math.abs(result.displayed.x - 0.75) < 0.005);
    assert.ok(Math.abs(result.displayed.y - 0.5) < 0.005);
    assert.ok(result.motion.animated > 3);
    assert.equal(result.hidden, true);
    console.log(
        '[cursor] native overlay, click-through, client label, motion and minimize',
        result.motion,
        result.frequency,
    );
}
