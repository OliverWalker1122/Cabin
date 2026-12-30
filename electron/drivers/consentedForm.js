import WebSocket from 'ws';
import { formIssueError } from '../domain/formIssues.js';

// This function runs in an explicitly participating first-party document.
// No selectors or script are accepted from the client. No submit or navigation.
export function applyConsentedForm(origin, values, sandbox = false) {
    if (location.origin !== origin || window.top !== window || document.hidden) return false;
    const forms = document.querySelectorAll('form[data-cabin-form]');
    if (forms.length !== 1) return false;
    const form = forms[0];
    if (form.action && new URL(form.action, location.href).origin !== origin) return false;
    // A submit button can override the form destination, even when
    // associated via the form attribute and placed outside the form.
    for (const control of document.querySelectorAll('button[formaction],input[formaction]')) {
        if (control.form === form && new URL(control.formAction, location.href).origin !== origin)
            return false;
    }
    if (
        sandbox &&
        (location.hostname !== '127.0.0.1' || form.dataset.cabinForm !== 'payment-sandbox')
    )
        return false;
    if (!sandbox && form.dataset.cabinForm !== 'identity') return false;
    const inputs = [...form.querySelectorAll('input[data-cabin-field]')];
    const edits = [];
    for (const [name, value] of Object.entries(values)) {
        const candidates = inputs.filter((el) => el.dataset.cabinField === name);
        const el = candidates[0];
        if (
            candidates.length !== 1 ||
            el.form !== form ||
            el.disabled ||
            el.readOnly ||
            el.getClientRects().length === 0 ||
            el.matches(':disabled') ||
            (el.checkVisibility &&
                !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) ||
            !['text', 'email', 'tel', 'url'].includes(el.type) ||
            getComputedStyle(el).visibility !== 'visible' ||
            (el.value && el.value !== value)
        )
            return false;
        edits.push([el, value]);
    }
    for (const [el, value] of edits) el.value = value;
    for (const [el] of edits) el.dispatchEvent(new Event('input', { bubbles: true }));
    return edits.every(([el, value]) => el.value === value);
}

async function pageTargets(connection) {
    const port = connection?.debugPort;
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('profile_not_ready');
    const host = '127.0.0.1:' + port;
    const targets = await fetch('http://' + host + '/json/list', {
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
    }).then((res) => res.json());
    const pages = [];
    for (const target of targets) {
        if (target.type !== 'page' || !/^[a-z0-9-]+$/i.test(target.id)) continue;
        try {
            const url = new URL(target.url);
            if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
                continue;
            pages.push({ id: target.id, origin: url.origin });
        } catch {
            // Ignore non-web targets. Never return a title, path or query.
        }
    }
    return { pages, host };
}

export async function listFormOrigins(connection) {
    const { pages } = await pageTargets(connection);
    return [...new Set(pages.map(({ origin }) => origin))];
}

// A private connection to one unique top-level tab. Do not return its endpoints to clients.
export async function openFormPage(connection, origin) {
    const { pages, host } = await pageTargets(connection);
    const selected = pages.filter((page) => page.origin === origin);
    if (!selected.length) throw new Error('site_not_found');
    if (selected.length !== 1) throw formIssueError('multiple_tabs');
    const socket = new WebSocket('ws://' + host + '/devtools/page/' + selected[0].id, {
        handshakeTimeout: 3500,
        maxPayload: 1024 * 1024,
        perMessageDeflate: false,
    });
    try {
        await new Promise((resolve, reject) => {
            const fail = () => reject(new Error('form_unavailable'));
            socket.once('open', resolve);
            socket.on('error', fail);
            socket.once('close', fail);
        });
        let id = 0;
        const pending = new Map();
        const sessions = new Map();
        socket.on('message', (data) => {
            let message;
            try {
                message = JSON.parse(data.toString());
            } catch {
                socket.terminate();
                return;
            }
            const { params, method } = message;
            if (method === 'Target.attachedToTarget' && params?.targetInfo?.type === 'iframe') {
                sessions.set(params.sessionId, params.targetInfo.targetId);
                return;
            }
            if (method === 'Target.detachedFromTarget') {
                sessions.delete(params?.sessionId);
                return;
            }
            const job = pending.get(message.id);
            if (!job) return;
            if (
                message.sessionId !== job.sessionId ||
                message.error ||
                message.result?.exceptionDetails
            ) {
                job.fail();
                return;
            }
            job.done(message.result);
        });
        socket.once('close', () => {
            for (const job of pending.values()) job.fail();
        });
        const send = (method, params = {}, sessionId) =>
            new Promise((resolve, reject) => {
                if (socket.readyState !== WebSocket.OPEN)
                    return reject(new Error('form_unavailable'));
                const requestId = ++id;
                const timer = setTimeout(fail, 4000);
                function clear() {
                    clearTimeout(timer);
                    pending.delete(requestId);
                }
                function fail() {
                    clear();
                    reject(new Error('form_unavailable'));
                }
                function done(data) {
                    clear();
                    resolve(data);
                }
                pending.set(requestId, { sessionId, fail, done });
                socket.send(JSON.stringify({ id: requestId, method, params, sessionId }), (err) => {
                    if (err) fail();
                });
            });
        return {
            send,
            sessions,
            close: () => socket.terminate(),
            async assertSelected() {
                const next = (await pageTargets(connection)).pages.filter(
                    (page) => page.origin === origin,
                );
                if (next.length !== 1 || next[0].id !== selected[0].id) throw new Error('changed');
            },
        };
    } catch (error) {
        socket.terminate();
        throw error;
    }
}

export async function openFormDocument(connection, origin, isolated = false) {
    const { send, close } = await openFormPage(connection, origin);
    try {
        // Desktop previews use a separate JS world so website scripts cannot
        // replace our DOM methods. The site can still read fields after a fill.
        let contextId;
        if (isolated) {
            const { frameTree } = await send('Page.getFrameTree', {});
            const world = await send('Page.createIsolatedWorld', {
                frameId: frameTree.frame.id,
                worldName: 'Cabin desktop fill',
            });
            contextId = world.executionContextId;
            if (!Number.isInteger(contextId)) throw new Error('form_unavailable');
        }
        // Bind to this specific document before retrieving any fields.
        const documentResult = await send('Runtime.evaluate', {
            contextId,
            expression:
                'location.origin === ' +
                JSON.stringify(origin) +
                ' && !document.hidden && document',
            objectGroup: 'cabin-form',
        });
        const objectId = documentResult?.result?.objectId;
        if (!objectId) throw new Error('form_unavailable');
        return { objectId, send, close };
    } catch (error) {
        close();
        throw error;
    }
}

export async function deliverForm(connection, origin, obtain, options = {}) {
    const { objectId, send, close } = await openFormDocument(connection, origin);
    try {
        const payload = obtain();
        const reply = await send('Runtime.callFunctionOn', {
            objectId,
            functionDeclaration: applyConsentedForm.toString(),
            arguments: [{ value: origin }, { value: payload }, { value: options.sandbox === true }],
            returnByValue: true,
            silent: true,
        });
        if (reply?.result?.value !== true) throw new Error('form_not_ready');
    } finally {
        close();
    }
}
