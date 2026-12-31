import WebSocket from 'ws';
import { once } from 'node:events';

export const PREVIEW_TIMEOUT = 2400;

// Only local page and browser target identifiers from Chromium are accepted.
// No WebSocket URL from discovery is used as a destination.
export function openPreviewChannel(port, type, targetId, maxPayload, onEvent, onLost) {
    if (
        !['page', 'browser'].includes(type) ||
        typeof targetId !== 'string' ||
        !/^[a-z0-9-]{1,128}$/i.test(targetId)
    )
        throw new Error('Invalid preview target');
    const socket = new WebSocket('ws://127.0.0.1:' + port + '/devtools/' + type + '/' + targetId, {
        agent: false,
        followRedirects: false,
        handshakeTimeout: PREVIEW_TIMEOUT,
        perMessageDeflate: false,
        maxPayload,
    });
    const pending = new Map();
    let sequence = 0;
    let closed = false;

    function lost() {
        if (closed) return;
        close();
        onLost?.();
    }

    function close(stopCast = false) {
        if (closed) return;
        closed = true;
        for (const done of pending.values()) done();
        if (socket.readyState === WebSocket.OPEN && stopCast && type === 'page') {
            const timer = setTimeout(() => socket.terminate(), 150).unref();
            socket.send(JSON.stringify({ id: ++sequence, method: 'Page.stopScreencast' }), () => {
                clearTimeout(timer);
                socket.terminate();
            });
        } else socket.terminate();
    }

    function request(method, params = {}) {
        return new Promise((resolve, reject) => {
            if (closed || socket.readyState !== WebSocket.OPEN) return reject();
            if (
                type === 'browser' &&
                !['Target.getTargets', 'Browser.getWindowForTarget'].includes(method)
            )
                return reject();
            const id = ++sequence;
            const timer = setTimeout(() => done(), PREVIEW_TIMEOUT).unref();
            function done(message) {
                pending.delete(id);
                clearTimeout(timer);
                if (message?.result && !message.error) resolve(message.result);
                else reject();
            }
            pending.set(id, done);
            socket.send(JSON.stringify({ id, method, params }), (err) => {
                if (err) done();
            });
        });
    }

    socket.on('error', lost);
    socket.once('close', lost);
    socket.on('message', (data) => {
        if (closed) return;
        try {
            const message = JSON.parse(data.toString());
            if (message.sessionId !== undefined) return lost();
            if (message.id !== undefined) return pending.get(message.id)?.(message);
            onEvent?.(message);
        } catch {
            lost();
        }
    });
    return { ready: once(socket, 'open'), request, close };
}
