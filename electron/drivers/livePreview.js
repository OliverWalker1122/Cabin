import { openPreviewChannel } from './previewCdp.js';
import { recentPage, samePage, webPage } from './previewTargets.js';
import { normalizeCdpConnectionInfo } from '../domain/automationPolicy.js';
import { previewByteLimit, previewInterval, previewQuality } from '../domain/previewQuality.js';
import { previewCommands, readPreviewInput } from './livePreviewInput.js';
import { observeBackgroundPage } from './backgroundPreview.js';

const DISCOVERY_INTERVAL = 900;

function decodeJpeg(data, limit) {
    if (typeof data !== 'string' || data.length > Math.ceil(limit / 3) * 4) return null;
    const bytes = Buffer.from(data, 'base64');
    if (
        bytes.length < 4 ||
        bytes.length > limit ||
        bytes.readUInt16BE(0) !== 0xffd8 ||
        bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
    ) {
        return null;
    }
    return bytes;
}

// Private, single-target CDP session. Nothing here registers an automation
// client, focuses a tab, changes browser emulation or executes page scripts.
function watchPage(page, port, { interactive, enlarged, capture }, onFrame, onLost, onTransition) {
    const maxBytes = previewByteLimit(enlarged);
    const abort = new AbortController();
    const channel = openPreviewChannel(
        port,
        'page',
        page.id,
        Math.ceil(maxBytes / 3) * 4 + 64 * 1024,
        handleMessage,
        lost,
    );
    const { request } = channel;
    let interval = previewInterval(0, enlarged, interactive);
    let closed = false;
    let visible;
    let background;
    let visibilityEpoch = 0;
    let casting = false;
    let loaderId;
    let firstTimer;
    let flushTimer;
    let lastFrame = 0;
    let lastAck = 0;
    let queuedFrame;
    const acks = [];

    function lost() {
        if (!closed) onLost();
    }

    function close() {
        if (closed) return;
        closed = true;
        abort.abort();
        background?.close();
        clearTimeout(firstTimer);
        clearTimeout(flushTimer);
        queuedFrame = undefined;
        acks.length = 0;
        channel.close(casting);
    }

    async function currentLoader() {
        const { frameTree } = await request('Page.getFrameTree');
        const root = frameTree?.frame;
        if (
            !samePage(page, webPage(root)) ||
            root.parentId ||
            root.unreachableUrl ||
            typeof root.loaderId !== 'string' ||
            !root.loaderId
        )
            return null;
        return root.loaderId;
    }

    function publish(data, inBackground = false) {
        if (closed || !casting || (inBackground ? !background : !visible)) return;
        const jpeg = decodeJpeg(data, maxBytes);
        if (!jpeg) return lost();
        clearTimeout(firstTimer);
        interval = previewInterval(jpeg.length, enlarged, interactive);
        lastFrame = Date.now();
        try {
            if (inBackground) onFrame(jpeg, 'background');
            else onFrame(jpeg);
        } catch {
            lost();
        }
    }

    function updateVisibility(next) {
        // A minimized screenshot temporarily toggles the compositor to visible
        // and back. Only a verified change of window bounds may leave this mode.
        if (closed) return;
        if (typeof next !== 'boolean' || (!next && interactive)) return lost();
        if (background) return background.visibility(next);
        if (next === visible) return;
        ++visibilityEpoch;
        visible = next;
        clearTimeout(firstTimer);
        clearTimeout(flushTimer);
        flushTimer = undefined;
        // Don't carry a queued image or an input lease across a change of tab.
        queuedFrame = undefined;
        if (acks.length) flush();
        if (lastFrame) onTransition();
        lastFrame = 0;
        if (casting && !closed) startFrames();
    }

    function startFrames() {
        if (visible === false) {
            background = observeBackgroundPage({
                request,
                capture,
                enlarged,
                lost,
                verifyPage: async () => {
                    const [current, document] = await Promise.all([
                        recentPage(port, abort.signal, request, true),
                        currentLoader(),
                    ]);
                    return samePage(page, current) && document === loaderId ? current : null;
                },
                publish: (data) => publish(data, true),
                restored: () => {
                    background.close();
                    background = undefined;
                    updateVisibility(true);
                },
            });
        } else firstTimer = setTimeout(firstFrame, 250).unref();
    }

    // Bound both the renderer IPC frame rate and Chrome's JPEG encoding work.
    // One frame in flight with sendLastFrame retains the final static update,
    // which would be lost by blindly requesting every Nth compositor frame.
    function flush() {
        flushTimer = undefined;
        if (closed) return;
        for (const sessionId of acks) request('Page.screencastFrameAck', { sessionId }).catch(lost);
        acks.length = 0;
        lastAck = Date.now();
        const data = queuedFrame;
        queuedFrame = undefined;
        if (data !== undefined && !background) publish(data);
    }

    function receive({ sessionId, data }) {
        if (
            visible === undefined ||
            !loaderId ||
            !Number.isSafeInteger(sessionId) ||
            sessionId < 0 ||
            acks.length >= 8
        )
            return lost();
        acks.push(sessionId);
        if (background) background.frame(data);
        else queuedFrame = data;
        // ws may deliver the reply and first image in the same read, before
        // the continuation of start() can mark the screencast as active.
        if (!casting || flushTimer) return;
        const wait = Math.min(interval, interval - (Date.now() - Math.max(lastAck, lastFrame)));
        if (wait > 0) flushTimer = setTimeout(flush, wait).unref();
        else flush();
    }

    async function firstFrame() {
        if (closed || lastFrame) return;
        if (!visible) return lost();
        const epoch = visibilityEpoch;
        // Static tabs sometimes do not produce a compositor frame at attach.
        // No clip, resize, or captureBeyondViewport, even for the first frame.
        try {
            const shot = await request('Page.captureScreenshot', {
                format: 'jpeg',
                quality: capture.quality,
            });
            if (epoch === visibilityEpoch && !lastFrame) publish(shot.data);
        } catch {
            if (epoch === visibilityEpoch && !lastFrame) lost();
        }
    }

    async function start() {
        await request('Page.enable');
        loaderId = await currentLoader();
        if (!loaderId) return lost();
        await request('Page.startScreencast', {
            format: 'jpeg',
            ...capture,
            maxFramesInFlight: 1,
            sendLastFrame: true,
        });
        if (closed) return;
        casting = true;
        startFrames();
        if (acks.length) flush();
    }

    function handleMessage({ method, params = {} }) {
        if (method === 'Page.screencastVisibilityChanged') {
            updateVisibility(params.visible);
        } else if (method === 'Page.screencastFrame') {
            receive(params);
        } else if (
            method === 'Inspector.detached' ||
            method === 'Inspector.targetCrashed' ||
            method === 'Page.interstitialShown' ||
            (method === 'Page.frameNavigated' && !params.frame?.parentId) ||
            (params.frameId === page.id &&
                [
                    'Page.frameDetached',
                    'Page.frameStartedNavigating',
                    'Page.navigatedWithinDocument',
                ].includes(method))
        )
            lost();
    }

    channel.ready.then(start).catch(lost);

    const canInput = () => interactive && !closed && visible && casting && !!lastFrame;
    let queued = 0;
    let chain = Promise.resolve();

    async function dispatch(action) {
        if (!canInput()) return false;
        const pointer = action.kind === 'click' || action.kind === 'wheel';
        const [current, document, metrics] = await Promise.all([
            recentPage(port, abort.signal, request),
            currentLoader(),
            pointer ? request('Page.getLayoutMetrics') : null,
        ]);
        if (!canInput() || !samePage(page, current) || document !== loaderId) {
            lost();
            return false;
        }
        const commands = previewCommands(action, metrics);
        if (!commands.length) return false;
        // Send both halves of a click/key pair in order without yielding.
        await Promise.all(commands.map(([method, params]) => request(method, params)));
        return true;
    }

    function input(value) {
        if (!canInput() || queued >= 16) return Promise.resolve(false);
        const action = readPreviewInput(value);
        if (!action) return Promise.resolve(false);
        queued++;
        chain = chain
            .then(() => dispatch(action))
            .catch(() => {
                lost();
                return false;
            })
            .finally(() => {
                queued--;
            });
        return chain;
    }

    const showing = (target, loader, foreground = false) =>
        !closed &&
        !!lastFrame &&
        page.id === target &&
        !!loaderId &&
        loaderId === loader &&
        (!foreground || (casting && visible === true && !background));
    return { page, capture, close, input, request, showing };
}

/**
 * Only for the local desktop. The owner must close on loss of permission,
 * private review, process replacement, or when the view is no longer visible.
 * @param {{debugPort: number, onFrame: (jpeg: Buffer, mode?: 'background') => void,
 *   onUnavailable?: () => void, onTransition?: () => void, interactive?: boolean, enlarged?: boolean,
 *   getDisplay?: () => { bounds: { width: number, height: number }, scaleFactor: number }}} options
 */
export function openLivePreview({
    debugPort,
    onFrame,
    onUnavailable,
    onTransition,
    interactive = false,
    enlarged = false,
    getDisplay,
}) {
    const connection = normalizeCdpConnectionInfo({ debugPort });
    const fullSize = enlarged === true || interactive === true;
    const abort = new AbortController();
    let current;
    let timer;
    let unavailable = false;

    function drop() {
        current?.close();
        current = undefined;
        if (unavailable || abort.signal.aborted) return;
        unavailable = true;
        onUnavailable?.();
    }

    async function refresh() {
        if (!connection || connection.debugPort > 65535) return drop();
        const previous = current;
        try {
            const page = await recentPage(debugPort, abort.signal, previous?.request);
            if (abort.signal.aborted || previous !== current) return;
            // The user can move Cabin to a different monitor while watching.
            // Reuse normal discovery so no extra polling or window listeners are needed.
            const capture = previewQuality(fullSize, fullSize ? getDisplay?.() : undefined);
            if (
                samePage(current?.page, page) &&
                current.capture.maxWidth === capture.maxWidth &&
                current.capture.maxHeight === capture.maxHeight
            )
                return;
            if (current || !page) drop();
            if (!page || abort.signal.aborted) return;
            current = watchPage(
                page,
                debugPort,
                { interactive: interactive === true, enlarged: fullSize, capture },
                (jpeg, mode) => {
                    unavailable = false;
                    if (mode) onFrame(jpeg, mode);
                    else onFrame(jpeg);
                },
                drop,
                () => onTransition?.(),
            );
        } catch {
            drop();
        } finally {
            if (!abort.signal.aborted) timer = setTimeout(refresh, DISCOVERY_INTERVAL).unref();
        }
    }

    queueMicrotask(() => {
        if (!abort.signal.aborted) void refresh();
    });
    return {
        showing: (target, loader, foreground) =>
            !unavailable && !!current?.showing(target, loader, foreground),
        input: (value) => current?.input(value) ?? Promise.resolve(false),
        close() {
            abort.abort();
            clearTimeout(timer);
            current?.close();
            current = undefined;
        },
    };
}
