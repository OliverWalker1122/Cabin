// Observe the final browser-bound stream. This object has no access to either
// socket, and never forwards a command body, URL or arbitrary client label.
const kinds = new Map([
    ['mouseMoved', 'move'],
    ['mousePressed', 'down'],
    ['mouseReleased', 'up'],
    ['mouseWheel', 'wheel'],
]);
const validId = (value) => typeof value === 'string' && /^[a-z0-9-]{1,128}$/i.test(value);

export function createCursorObserver(
    { profileId, client, targetType, targetId },
    debugPort,
    notify,
) {
    if (typeof notify !== 'function') return null;
    const pages = new Map();
    const root = targetType === 'page' && validId(targetId) ? targetId : null;
    const source = Symbol();
    let last;
    let closed = false;

    function emit(page, point) {
        try {
            notify({ profileId, debugPort, targetId: page, client, source, point });
        } catch {
            // A failed display must never change the CDP command or its response.
        }
    }

    function forget(page) {
        if (page && last === page) {
            last = undefined;
            emit(page, null);
        }
    }

    function received(data) {
        if (closed || !data?.length || data.length > 65536) return;
        // Don't decode screenshots, streams or routine CDP replies.
        const prefix =
            typeof data === 'string'
                ? data.slice(0, 160)
                : Buffer.isBuffer(data)
                  ? data.toString('utf8', 0, 160)
                  : '';
        if (!prefix.includes('"Target.')) return;
        try {
            const { method, params } = JSON.parse(data.toString());
            const id = params?.sessionId;
            if (method === 'Target.attachedToTarget' && validId(id)) {
                forget(pages.get(id));
                pages.delete(id);
                const info = params.targetInfo;
                if (
                    info?.type === 'page' &&
                    !info.subtype &&
                    validId(info.targetId) &&
                    pages.size < 256
                ) {
                    pages.set(id, info.targetId);
                }
            } else if (method === 'Target.detachedFromTarget' && validId(id)) {
                forget(pages.get(id));
                pages.delete(id);
            } else if (method === 'Target.targetDestroyed') {
                forget(params.targetId);
                for (const [key, page] of pages) {
                    if (page === params.targetId) pages.delete(key);
                }
            }
        } catch {
            // Unknown targets stay unmapped.
        }
    }

    function mouse(params, sessionId) {
        if (closed) return;
        const page = sessionId === undefined ? root : pages.get(sessionId);
        const kind = kinds.get(params?.type);
        if (!page || !kind) return;
        const { x, y, deltaX, deltaY } = params;
        if (![x, y].every((v) => Number.isFinite(v) && v >= 0 && v <= 65536)) {
            forget(page);
            return;
        }
        const point = { x, y, kind, time: performance.now() };
        if (kind === 'wheel') {
            if (![deltaX, deltaY].every(Number.isFinite) || (!deltaX && !deltaY)) return;
            point.direction =
                Math.abs(deltaX) > Math.abs(deltaY)
                    ? deltaX < 0
                        ? 'left'
                        : 'right'
                    : deltaY < 0
                      ? 'up'
                      : 'down';
        }
        last = page;
        emit(page, point);
    }

    return {
        received,
        mouse,
        sent(data) {
            if (!data?.length || data.length > 4096) return;
            try {
                const frame = JSON.parse(data.toString());
                if (frame.method === 'Input.dispatchMouseEvent')
                    mouse(frame.params, frame.sessionId);
            } catch {
                // Display is optional. Relay behavior is unchanged.
            }
        },
        close() {
            closed = true;
            forget(last);
            pages.clear();
        },
    };
}
