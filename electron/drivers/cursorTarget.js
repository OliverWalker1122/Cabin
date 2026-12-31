import { openPreviewChannel } from './previewCdp.js';
import { webPage } from './previewTargets.js';

// Native overlays need proof that a page, as opposed to another tab in
// that window, is selected. A visible preview has its own document check.
export function selectedTab(targets, targetId, visible = () => false) {
    const page = targets.find((t) => t.type === 'page' && t.targetId === targetId);
    if (!page?.browserContextId || page.subtype) return;
    const context = targets.filter((t) => t.browserContextId === page.browserContextId);
    const tabs = context.filter((t) => t.type === 'tab');
    const pages = context.filter((t) => t.type === 'page');
    const match = page.parentId
        ? tabs.find((t) => t.targetId === page.parentId)
        : pages.filter((t) => t.url === page.url).length === 1 &&
          tabs.filter((t) => t.url === page.url).length === 1 &&
          tabs.find((t) => t.url === page.url);
    if (!match || match.url !== page.url) return;
    if (match.embedderData?.tabActive === true) return { id: match.targetId };
    // A reported inactive tab always wins. Chromium 148 has no tabActive.
    if (tabs.some((t) => t.embedderData?.tabActive !== undefined)) return;
    if (pages.length === 1 && tabs.length === 1) return { id: match.targetId, single: true };
    if (pages.length !== tabs.length) return;
    // Never cache either legacy proof. A tab change can leave the window's
    // geometry and even the page's URL unchanged.
    if (visible()) return { id: match.targetId, legacy: true };
    const title = page.title;
    if (
        typeof title !== 'string' ||
        !title.trim() ||
        title.length > 1024 ||
        (match.title && match.title !== title) ||
        pages.some((p) => p !== page && p.title === title) ||
        tabs.some((t) => t !== match && t.title === title)
    )
        return;
    return { id: match.targetId, legacy: true, matchesCaption: captionMatcher(title) };
}

// This short-lived predicate never leaves the main process. Require the
// entire title, including its boundary with the browser's own suffix.
function captionMatcher(title) {
    return (caption) => caption === title + ' - Chromium' || caption === title + ' - Google Chrome';
}

// A short-lived, read-only connection to the exact page named by Chromium.
// No page script, DOM access, focus emulation, screenshots or new input.
export function openCursorTarget({ debugPort, targetId, onLost, native, visible }) {
    let stopped = false;
    let tab;
    let loaderId;
    function lost() {
        if (stopped) return;
        close();
        onLost();
    }
    function event({ method, params }) {
        if (
            method === 'Inspector.detached' ||
            method === 'Inspector.targetCrashed' ||
            method === 'Page.interstitialShown' ||
            method === 'Page.frameResized' ||
            (method === 'Page.frameNavigated' && !params?.frame?.parentId) ||
            (params?.frameId === targetId &&
                [
                    'Page.frameDetached',
                    'Page.frameStartedNavigating',
                    'Page.navigatedWithinDocument',
                ].includes(method))
        )
            lost();
    }
    const channel = openPreviewChannel(debugPort, 'page', targetId, 2 * 1024 * 1024, event, lost);
    const { request } = channel;
    const ready = channel.ready.then(async () => {
        await request('Page.enable');
        const { frameTree } = await request('Page.getFrameTree');
        const root = frameTree?.frame;
        if (
            !webPage(root) ||
            root.id !== targetId ||
            root.parentId ||
            root.unreachableUrl ||
            !root.loaderId
        ) {
            throw new Error('No active web document');
        }
        loaderId = root.loaderId;
    });
    async function windowInfo() {
        if (!native) return;
        if (!tab || tab.single || tab.legacy) {
            const { targetInfos } = await request('Target.getTargets', {
                filter: [{ type: 'page' }, { type: 'tab' }],
            });
            tab = selectedTab(targetInfos, targetId, () => visible?.(loaderId));
            if (!tab) return;
        } else {
            const { targetInfo } = await request('Target.getTargetInfo', { targetId: tab.id });
            if (
                targetInfo?.type !== 'tab' ||
                targetInfo.targetId !== tab.id ||
                targetInfo.embedderData?.tabActive !== true
            )
                return;
        }
        const { bounds } = await request('Browser.getWindowForTarget', { targetId });
        if (['normal', 'maximized', 'fullscreen'].includes(bounds?.windowState))
            return { bounds, matchesCaption: tab.matchesCaption };
    }
    function close() {
        stopped = true;
        channel.close();
    }
    return {
        close,
        async measure() {
            await ready;
            const [layout, host] = await Promise.all([
                request('Page.getLayoutMetrics'),
                windowInfo().catch(() => undefined),
            ]);
            const viewport = layout.cssVisualViewport || layout.cssLayoutViewport;
            const width = viewport?.clientWidth;
            const height = viewport?.clientHeight;
            if (stopped || ![width, height].every((v) => Number.isFinite(v) && v > 0 && v <= 65536))
                return;
            const zoom = (viewport.zoom || 1) * (viewport.scale || 1);
            return { width, height, zoom, loaderId, ...host };
        },
    };
}
