import { createRequire } from 'node:module';

let binding;

// Read-only Win32 queries. A legacy caption check is restricted to the
// matching Chrome process and window. No pixels are captured here.
function native() {
    if (process.platform !== 'win32') return;
    if (binding !== undefined) return binding;
    try {
        const user = createRequire(import.meta.url)('koffi').load('user32.dll');
        binding = {
            find: user.func(
                'uintptr_t __stdcall FindWindowExW(uintptr_t, uintptr_t, str16, str16)',
            ),
            owner: user.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t, void *)'),
            rect: user.func('int __stdcall GetWindowRect(uintptr_t, void *)'),
            caption: user.func('int __stdcall GetWindowTextW(uintptr_t, void *, int)'),
            visible: user.func('int __stdcall IsWindowVisible(uintptr_t)'),
            minimized: user.func('int __stdcall IsIconic(uintptr_t)'),
            previous: user.func('uintptr_t __stdcall GetWindow(uintptr_t, uint32_t)'),
            child: user.func('int __stdcall IsChild(uintptr_t, uintptr_t)'),
        };
    } catch {
        binding = null;
    }
    return binding;
}

function rectangle(api, handle) {
    const data = new Int32Array(4);
    if (!api.rect(handle, data)) return;
    const [x, y, right, bottom] = data;
    if (right <= x || bottom <= y) return;
    return { x, y, width: right - x, height: bottom - y };
}

function belongs(api, handle, pid) {
    const owner = new Uint32Array(1);
    return !!api.owner(handle, owner) && owner[0] === pid;
}

function matchesCaption(api, host, check) {
    const buffer = Buffer.alloc(2304);
    const length = api.caption(host, buffer, buffer.length / 2);
    return (
        length > 0 &&
        length < buffer.length / 2 - 1 &&
        check(buffer.toString('utf16le', 0, length * 2))
    );
}

export function sameRect(a, b, tolerance = 0) {
    return (
        !!a &&
        !!b &&
        ['x', 'y', 'width', 'height'].every((key) => Math.abs(a[key] - b[key]) <= tolerance)
    );
}

export function matchesViewport(outer, rect, view) {
    // Chrome's CSS viewport can exclude a native scroll bar. Keep the real
    // child origin and scale CSS pixels by zoom instead of stretching them.
    const dw = rect.width - view.width * view.zoom;
    const dh = rect.height - view.height * view.zoom;
    return (
        rect.x >= outer.x - 2 &&
        rect.y >= outer.y - 2 &&
        rect.x + rect.width <= outer.x + outer.width + 2 &&
        rect.y + rect.height <= outer.y + outer.height + 2 &&
        dw >= -2 &&
        dw <= 24 &&
        dh >= -2 &&
        dh <= 24
    );
}

// A single Chrome process may own several windows and keep hidden renderer
// HWNDs for inactive tabs. Never guess the toolbar height or pick the first.
export function findCursorWindow(pid, view, toDip) {
    const api = native();
    if (!api || !view?.bounds || !Number.isInteger(pid) || pid < 1) return;
    const { left: x, top: y, width, height } = view.bounds;
    let found;
    let host = 0;
    for (let i = 0; i < 512; i++) {
        host = api.find(0, host, 'Chrome_WidgetWin_1', null);
        if (!host) return found;
        if (!belongs(api, host, pid) || !api.visible(host) || api.minimized(host)) continue;
        const windowRect = rectangle(api, host);
        if (!windowRect) continue;
        const outer = toDip(windowRect);
        if (!sameRect(outer, { x, y, width, height }, 2)) continue;
        if (view.matchesCaption && !matchesCaption(api, host, view.matchesCaption)) continue;
        let child = 0;
        for (let j = 0; j < 128; j++) {
            child = api.find(host, child, 'Chrome_RenderWidgetHostHWND', null);
            if (!child) break;
            if (!api.visible(child) || !belongs(api, child, pid)) continue;
            const childRect = rectangle(api, child);
            if (!childRect) continue;
            const rect = toDip(childRect);
            if (!matchesViewport(outer, rect, view)) continue;
            if (found) return;
            found = { host, child, rect, windowRect, childRect, pid };
        }
        if (child) return;
    }
}

// Between CDP layout samples, hide immediately on minimize, tab replacement,
// movement or resize. Never float over another application.
export function cursorWindowState(target, overlayHandle) {
    const api = native();
    if (!api || !target) return 'hidden';
    const { host, child, pid, windowRect, childRect } = target;
    if (
        !api.visible(host) ||
        api.minimized(host) ||
        !api.visible(child) ||
        !api.child(host, child) ||
        !belongs(api, host, pid) ||
        !sameRect(rectangle(api, host), windowRect) ||
        !sameRect(rectangle(api, child), childRect)
    )
        return 'hidden';
    return api.previous(host, 3 /* GW_HWNDPREV */) === overlayHandle ? 'placed' : 'position';
}
