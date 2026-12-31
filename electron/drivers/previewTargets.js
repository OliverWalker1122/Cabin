import http from 'node:http';
import { openPreviewChannel, PREVIEW_TIMEOUT } from './previewCdp.js';

const MAX_DISCOVERY_BYTES = 2 * 1024 * 1024;
export function webPage(target) {
    if (typeof target?.id !== 'string' || !/^[a-z0-9-]{1,128}$/i.test(target.id)) return null;
    try {
        const url = new URL(target.url);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
            return null;
        // Page.getFrameTree reports the fragment separately.
        url.hash = '';
        return { id: target.id, href: url.href };
    } catch {
        return null;
    }
}

export function samePage(a, b) {
    return !!a && !!b && a.id === b.id && a.href === b.href;
}

function readLocalJson(port, signal, path) {
    // Only contact the loopback port supplied by the main process. Do not follow
    // HTTP redirects, use a proxy, or trust a discovered webSocketDebuggerUrl.
    return new Promise((resolve) => {
        const req = http.get(
            {
                hostname: '127.0.0.1',
                port,
                path,
                agent: false,
                signal: AbortSignal.any([signal, AbortSignal.timeout(PREVIEW_TIMEOUT)]),
            },
            (res) => {
                if (res.statusCode !== 200) {
                    res.destroy();
                    return resolve(null);
                }
                const chunks = [];
                let bytes = 0;
                res.on('error', () => resolve(null));
                res.on('data', (chunk) => {
                    bytes += chunk.length;
                    if (bytes > MAX_DISCOVERY_BYTES) {
                        res.destroy();
                        return resolve(null);
                    }
                    chunks.push(chunk);
                });
                res.on('end', () => {
                    try {
                        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
                    } catch {
                        resolve(null);
                    }
                });
            },
        );
        req.once('error', () => resolve(null));
    });
}

// A new background tab can sort ahead of the selected tab in /json/list.
// Resolve selection from Chrome metadata without attaching to another page.
async function resolvePage(pages, request, background) {
    const first = pages[0];
    const fallback = background ? null : webPage(first);
    const { targetInfos } = await request('Target.getTargets', {
        filter: [{ type: 'tab' }, { type: 'page' }],
    });
    if (!Array.isArray(targetInfos)) return fallback;
    const anchor = targetInfos.find((t) => t.type === 'page' && t.targetId === first.id);
    if (!anchor?.browserContextId || anchor.subtype || anchor.url !== first.url) return null;
    const context = targetInfos.filter((t) => t.browserContextId === anchor.browserContextId);
    const tabs = context.filter((t) => t.type === 'tab');
    const documents = context.filter((t) => t.type === 'page');
    const pair = (url) => {
        const hosts = tabs.filter((t) => t.url === url);
        const matches = documents.filter((t) => t.url === url);
        if (hosts.length !== 1 || matches.length !== 1) return null;
        const [tab] = hosts;
        const [page] = matches;
        if (!tab.targetId || page.subtype || (page.parentId && page.parentId !== tab.targetId))
            return null;
        return { tab, page };
    };
    let chosen = pair(anchor.url);
    if (!chosen) return fallback;
    // Never skip a selected internal page to show the most recent web page.
    // Only an explicitly *inactive* first tab permits selecting another one.
    if (chosen.tab.embedderData?.tabActive === false) {
        const active = tabs.filter((t) => t.embedderData?.tabActive === true);
        if (active.length !== 1) return null;
        chosen = pair(active[0].url);
        if (!chosen) return null;
    }
    const { tab, page } = chosen;
    const target = pages.find((p) => p.id === page.targetId && p.url === page.url);
    const web = webPage(target);
    if (!web) return null;
    if (!background && page === anchor) return web;

    // Validate the page, the selected tab, and the discovery anchor against
    // the same native window, even with several windows in one profile.
    const ids = [...new Set([page.targetId, tab.targetId, anchor.targetId])];
    const windows = await Promise.all(
        ids.map((targetId) => request('Browser.getWindowForTarget', { targetId })),
    );
    const { windowId, bounds } = windows[0];
    const state = bounds?.windowState;
    if (
        !Number.isInteger(windowId) ||
        !['minimized', 'normal', 'maximized', 'fullscreen'].includes(state) ||
        windows.some((w) => w.windowId !== windowId || w.bounds?.windowState !== state)
    )
        return null;
    const selected = tab.embedderData?.tabActive;
    // Some older builds don't report tab selection. One tab in a minimized
    // window is unambiguous if there is exactly one page in that context.
    const single =
        selected === undefined &&
        tabs.length === 1 &&
        documents.length === 1 &&
        state === 'minimized';
    if (selected !== true && !single) return null;
    return { ...web, windowId, tabId: tab.targetId, contextId: page.browserContextId, state };
}

export async function recentPage(port, signal, request, background = false) {
    const list = await readLocalJson(port, signal, '/json/list');
    if (!Array.isArray(list) || signal.aborted) return null;
    const pages = list.filter((t) => t?.type === 'page');
    if (typeof pages[0]?.id !== 'string' || !/^[a-z0-9-]{1,128}$/i.test(pages[0].id)) return null;
    if (pages.length === 1 && !background) return webPage(pages[0]);
    if (request) return resolvePage(pages, request, background);

    // Cold start only. Once a page has been selected, all checks reuse its
    // existing private socket. Never execute commands in an unselected tab.
    const version = await readLocalJson(port, signal, '/json/version');
    if (signal.aborted) return null;
    const prefix = 'ws://127.0.0.1:' + port + '/devtools/browser/';
    const endpoint = version?.webSocketDebuggerUrl;
    if (typeof endpoint !== 'string' || !endpoint.startsWith(prefix)) return webPage(pages[0]);
    const channel = openPreviewChannel(
        port,
        'browser',
        endpoint.slice(prefix.length),
        MAX_DISCOVERY_BYTES,
    );
    const close = () => channel.close();
    signal.addEventListener('abort', close, { once: true });
    try {
        await channel.ready;
        return await resolvePage(pages, channel.request, false);
    } finally {
        signal.removeEventListener('abort', close);
        close();
    }
}
