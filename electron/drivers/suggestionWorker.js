// Re-use the launch pipe. Do not open a TCP listener, pass the automation
// token to the extension, or inject a binding in a website's JS context.
export function connectSuggestionWorker(extensionId, send, dispatch) {
    if (!/^[a-p]{32}$/.test(extensionId)) return () => {};
    const workerUrl = 'chrome-extension://' + extensionId + '/worker.js';
    const sessions = new Map();
    const targets = new Set();
    const attaching = new Map();
    const discover = send('Target.setDiscoverTargets', {
        discover: true,
        filter: [{ type: 'service_worker' }, { exclude: true }],
    });
    const attach = (info) => {
        if (
            info?.type !== 'service_worker' ||
            info.url !== workerUrl ||
            !info.targetId ||
            targets.has(info.targetId)
        )
            return;
        targets.add(info.targetId);
        const id = send('Target.attachToTarget', { targetId: info.targetId, flatten: true });
        attaching.set(id, info.targetId);
    };
    return (message) => {
        const { id, method, params, sessionId } = message;
        if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
            attach(params.targetInfo);
        } else if (method === 'Target.targetDestroyed') {
            targets.delete(params.targetId);
            for (const [sid, target] of sessions)
                if (target === params.targetId) sessions.delete(sid);
        } else if (method === 'Target.detachedFromTarget' && sessions.has(params.sessionId)) {
            targets.delete(sessions.get(params.sessionId));
            sessions.delete(params.sessionId);
        } else if (id === discover && message.error) {
            // No compatibility fallback into a different debugging target.
            return;
        } else if (attaching.has(id)) {
            const target = attaching.get(id);
            attaching.delete(id);
            const sid = message.result?.sessionId;
            if (!sid || !targets.has(target)) {
                targets.delete(target);
                return;
            }
            sessions.set(sid, target);
            send('Runtime.addBinding', { name: 'cabinSuggest' }, sid);
        } else if (
            sessions.has(sessionId) &&
            method === 'Runtime.bindingCalled' &&
            params.name === 'cabinSuggest' &&
            typeof params.payload === 'string' &&
            params.payload.length <= 2600
        ) {
            try {
                const data = JSON.parse(params.payload);
                if (!Number.isSafeInteger(data.id) || data.id < 1) return;
                const result = dispatch(data);
                // Never evaluate message content as source. Both arguments are
                // serialized JSON and the method always targets our worker.
                send(
                    'Runtime.evaluate',
                    {
                        expression:
                            'globalThis.cabinResult?.(' +
                            JSON.stringify(data.id) +
                            ',' +
                            JSON.stringify(result) +
                            ')',
                        silent: true,
                        returnByValue: true,
                    },
                    sessionId,
                );
            } catch {
                // Invalid messages are discarded without logging page details.
            }
        }
    };
}
