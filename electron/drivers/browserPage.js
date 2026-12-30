// These operations receive a page/session owned by the caller. They do not
// discover a browser, listen on a port or grant access to other profiles.
export function playwrightPage(page) {
    return {
        navigate: url => page.goto(url, { waitUntil: 'load', timeout: 20000 }),
        title: () => page.title(),
        capture: () => page.screenshot({ type: 'png', timeout: 20000 }),
        clickAt: (x, y) => page.mouse.click(x, y),
    };
}

// A direct BiDi session is currently confined to the isolated acceptance
// runner. Do not expose it to clients until it has equivalent guard coverage.
export async function openBidiPage(socket, { signal, timeoutMs = 20000, localProxyPort } = {}) {
    if (socket.readyState !== 1 || signal?.aborted) throw new Error('BiDi unavailable');
    if (localProxyPort !== undefined &&
        (!Number.isInteger(localProxyPort) || localProxyPort < 1 || localProxyPort > 65535)) {
        throw new Error('Invalid loopback proxy');
    }
    const pending = new Map();
    let sequence = 0;
    let closed = false;
    function stop() {
        if (closed) return;
        closed = true;
        socket.removeEventListener('message', onMessage);
        socket.removeEventListener('error', stop);
        socket.removeEventListener('close', stop);
        signal?.removeEventListener('abort', stop);
        for (const { reject, timer } of pending.values()) {
            clearTimeout(timer);
            reject(new Error('BiDi session ended'));
        }
        pending.clear();
        socket.close();
    }
    function onMessage(event) {
        let message;
        try {
            message = JSON.parse(event.data);
        } catch {
            stop();
            return;
        }
        if (message?.type === 'event') return;
        const command = pending.get(message?.id);
        if (!command) return;
        pending.delete(message.id);
        clearTimeout(command.timer);
        if (message.type === 'success') command.resolve(message.result);
        else command.reject(new Error('BiDi command failed'));
    }
    function send(method, params = {}) {
        return new Promise((resolve, reject) => {
            if (closed) return reject(new Error('BiDi session ended'));
            const id = ++sequence;
            pending.set(id, { resolve, reject, timer: setTimeout(stop, timeoutMs) });
            try {
                socket.send(JSON.stringify({ id, method, params }));
            } catch {
                stop();
            }
        });
    }
    socket.addEventListener('message', onMessage);
    socket.addEventListener('error', stop);
    socket.addEventListener('close', stop);
    signal?.addEventListener('abort', stop, { once: true });
    try {
        const endpoint = '127.0.0.1:' + localProxyPort;
        const requested = localProxyPort ? { alwaysMatch: {
            proxy: { proxyType: 'manual', httpProxy: endpoint, sslProxy: endpoint },
        } } : {};
        const { capabilities } = await send('session.new', { capabilities: requested });
        const { context } = await send('browsingContext.create', { type: 'tab' });
        if (!context || typeof context !== 'string') throw new Error('Missing BiDi context');
        return {
            version: capabilities.browserVersion,
            navigate: url => send('browsingContext.navigate', { context, url, wait: 'complete' }),
            async title() {
                const value = await send('script.evaluate', {
                    expression: 'document.title', target: { context }, awaitPromise: false,
                });
                if (value.type !== 'success' || value.result?.type !== 'string') {
                    throw new Error('BiDi title unavailable');
                }
                return value.result.value;
            },
            async capture() {
                const { data } = await send('browsingContext.captureScreenshot', { context });
                return Buffer.from(data, 'base64');
            },
            clickAt: (x, y) => send('input.performActions', {
                context,
                actions: [{
                    type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' },
                    actions: [
                        { type: 'pointerMove', origin: 'viewport', duration: 0, x, y },
                        { type: 'pointerDown', button: 0 },
                        { type: 'pointerUp', button: 0 },
                    ],
                }],
            }),
            async close() {
                if (closed) return;
                try {
                    await send('browsingContext.close', { context });
                    await send('session.end');
                } finally {
                    stop();
                }
            },
        };
    } catch (error) {
        stop();
        throw error;
    }
}
