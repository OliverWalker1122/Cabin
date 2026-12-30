import { formIssueError } from '../domain/formIssues.js';

// One private, tab-scoped CDP connection. Cross-site frames can live in another
// renderer and have their own frame tree. Never accept a frame ID from the client.
const MAX_FRAMES = 48;
const MAX_DEPTH = 8;
const SCAN_MS = 8000;

export function allowedCardOrigin(origin, sandbox) {
    try {
        const url = new URL(origin);
        if (url.origin !== origin) return false;
        if (sandbox) return url.hostname === '127.0.0.1' && url.protocol === 'http:' && !!url.port;
        return (
            url.protocol === 'https:' &&
            !/^(?:127\.|\[::1\]$|(?:.*\.)?localhost\.?$)/i.test(url.hostname)
        );
    } catch {
        return false;
    }
}

function frameOrigin(frame, sandbox) {
    try {
        const url = new URL(frame.url);
        if (
            !['https:', 'http:'].includes(url.protocol) ||
            url.username ||
            url.password ||
            frame.unreachableUrl ||
            frame.securityOrigin !== url.origin ||
            !allowedCardOrigin(url.origin, sandbox)
        )
            return;
        return url.origin;
    } catch {
        return;
    }
}

// Evaluated only in the parent isolated world. A hidden frame can contain
// apparently visible inputs, so check the embedding element at every level.
function visibleOwner(mapped, focused) {
    if (
        !(this instanceof HTMLIFrameElement) ||
        !this.isConnected ||
        this.ownerDocument !== document ||
        (focused && document.activeElement !== this) ||
        document.hidden ||
        this.closest('[hidden],[inert],[aria-hidden="true"]') ||
        (this.hasAttribute('sandbox') && !this.sandbox.contains('allow-same-origin'))
    )
        return false;
    const box = this.getBoundingClientRect();
    const visible =
        box.width >= 40 &&
        box.height >= 20 &&
        box.bottom > 0 &&
        box.right > 0 &&
        (!mapped || (box.left < innerWidth && box.top < innerHeight)) &&
        getComputedStyle(this).visibility === 'visible' &&
        (!this.checkVisibility ||
            this.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
    if (!visible) return false;
    return Array.prototype.indexOf.call(document.querySelectorAll('iframe'), this);
}

async function ownerIndex(parent, id, mapped, focused = false) {
    const { backendNodeId } = await parent.send('DOM.getFrameOwner', { frameId: id });
    const { object } = await parent.send('DOM.resolveNode', {
        backendNodeId,
        executionContextId: parent.contextId,
        objectGroup: 'cabin-form',
    });
    if (!object?.objectId) return false;
    const { result } = await parent.send('Runtime.callFunctionOn', {
        objectId: object.objectId,
        functionDeclaration: visibleOwner.toString(),
        arguments: [{ value: mapped }, { value: focused }],
        returnByValue: true,
        silent: true,
    });
    return Number.isInteger(result?.value) ? result.value : false;
}

async function frameTree(page, attached) {
    const frames = new Map();
    // Auto-attach is not recursive. Only attach child frames of this page,
    // never unrelated tabs, workers or the browser target.
    const queue = new Set([undefined]);
    for (const session of queue) {
        if (queue.size > MAX_FRAMES) throw new Error('form_unavailable');
        const send = (method, params) => page.send(method, params, session);
        if (!attached.has(session)) {
            await send('Target.setAutoAttach', {
                autoAttach: true,
                waitForDebuggerOnStart: false,
                flatten: true,
                filter: [{ type: 'iframe' }, { exclude: true }],
            });
            attached.add(session);
        }
        const { frameTree: tree } = await send('Page.getFrameTree');
        if (session && tree.frame.id !== page.sessions.get(session)) throw new Error('changed');
        const add = ({ frame, childFrames = [] }) => {
            if (frames.size >= MAX_FRAMES || frames.has(frame.id))
                throw new Error('form_unavailable');
            frames.set(frame.id, { frame, send, session });
            for (const child of childFrames) add(child);
        };
        add(tree);
        for (const id of page.sessions.keys()) queue.add(id);
    }
    return frames;
}

// Keep location details in each isolated world. An SPA may change the order
// while retaining the same frame IDs and even the same payment document.
function checkpoint(origin) {
    if (location.origin !== origin || document.hidden || document.prerendering) return null;
    const initial = document;
    const href = location.href;
    return () => initial === document && href === location.href && !document.hidden;
}

export function cardFrameSelector(page, merchant, sandbox, mapped = false) {
    const attached = new Set();
    async function find(inspect) {
        const frames = await frameTree(page, attached);
        const root = frames.values().next().value;
        if (!root || root.frame.parentId || frameOrigin(root.frame, sandbox) !== merchant)
            throw new Error('changed');
        const visited = new Set();
        const matches = [];
        async function visit(node, parent, path) {
            const { frame, send, session } = node;
            if (path.length >= MAX_DEPTH || visited.has(frame.id))
                throw new Error('form_unavailable');
            visited.add(frame.id);
            const origin = frameOrigin(frame, sandbox);
            if (!origin) return;
            const slot = parent ? await ownerIndex(parent, frame.id, mapped) : null;
            if (slot === false || (mapped && slot < 0)) return;
            const { executionContextId: contextId } = await send('Page.createIsolatedWorld', {
                frameId: frame.id,
                worldName: 'Cabin desktop fill',
            });
            if (!Number.isInteger(contextId)) throw new Error('form_unavailable');
            const { result } = await send('Runtime.evaluate', {
                contextId,
                expression: '(' + checkpoint.toString() + ')(' + JSON.stringify(origin) + ')',
                objectGroup: 'cabin-form',
                silent: true,
            });
            if (!result?.objectId) throw new Error('form_unavailable');
            const current = async () => {
                const checked = await send('Runtime.callFunctionOn', {
                    objectId: result.objectId,
                    functionDeclaration: 'function(){return this()}',
                    silent: true,
                    returnByValue: true,
                });
                return checked?.result?.value === true;
            };
            const chain = [
                ...path,
                {
                    id: frame.id,
                    loader: frame.loaderId,
                    session,
                    origin,
                    current,
                    slot,
                    async keyboardFocus() {
                        if (!(await current())) return false;
                        return (
                            !parent ||
                            (slot >= 0 && (await ownerIndex(parent, frame.id, true, true)) === slot)
                        );
                    },
                },
            ];
            const handle = await inspect(
                {
                    objectId: result.objectId,
                    send,
                    async keyboardFocus() {
                        const checks = await Promise.all(chain.map((part) => part.keyboardFocus()));
                        return checks.every(Boolean);
                    },
                },
                origin,
                !!parent,
                chain.slice(1).map((part) => part.slot),
            );
            if (handle) {
                if (!mapped && matches.length) throw formIssueError('multiple_forms');
                matches.push({ handle, chain });
            }
            for (const child of frames.values()) {
                if (child.frame.parentId === frame.id)
                    await visit(child, { contextId, send }, chain);
            }
        }
        await visit(root, null, []);
        if (!matches.length) throw new Error('no_form');
        return matches;
    }
    return async (inspect, previous) => {
        // Bound the whole walk, in addition to per-command timeouts.
        const deadline = setTimeout(page.close, SCAN_MS);
        deadline.unref();
        try {
            const matches = await find(inspect);
            if (previous) {
                const chains = mapped ? previous : [previous];
                if (chains.length !== matches.length) throw new Error('changed');
                for (const [index, chain] of chains.entries()) {
                    const next = matches[index].chain;
                    if (chain.length !== next.length) throw new Error('changed');
                    for (const [i, frame] of chain.entries()) {
                        if (
                            ['id', 'loader', 'session', 'origin', 'slot'].some(
                                (key) => frame[key] !== next[i][key],
                            ) ||
                            !(await frame.current())
                        )
                            throw new Error('changed');
                    }
                }
            }
            return mapped ? matches : matches[0];
        } finally {
            clearTimeout(deadline);
        }
    };
}
