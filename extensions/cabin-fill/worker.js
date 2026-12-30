/* global chrome */
'use strict';

// Bound only inside this worker through the existing profile launch pipe.
// No storage, bearer tokens, localhost HTTP requests or page values.
const pending = new Map();
let sequence = 0;
globalThis.cabinResult = (id, data) => {
    const finish = pending.get(id);
    if (finish) finish(data);
};
chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (
        sender.id !== chrome.runtime.id ||
        sender.frameId !== 0 ||
        !sender.tab?.active ||
        !sender.documentId ||
        !['list', 'select'].includes(message?.action) ||
        !['identity', 'card'].includes(message.kind) ||
        pending.size >= 16
    )
        return false;
    const origin = new URL(sender.url).origin;
    if (sender.origin !== origin) return false;
    const id = ++sequence;
    const request = JSON.stringify({
        id,
        origin,
        documentId: sender.documentId,
        kind: message.kind,
        action: message.action,
        ...(message.action === 'select' ? { handle: message.handle } : {}),
    });
    let timer;
    const end = Date.now() + 3000;
    const finish = (data) => {
        clearTimeout(timer);
        pending.delete(id);
        reply(data);
    };
    pending.set(id, finish);
    const send = () => {
        if (Date.now() >= end) return finish(null);
        if (typeof globalThis.cabinSuggest !== 'function') {
            timer = setTimeout(send, 100);
            return;
        }
        timer = setTimeout(() => finish(null), 2500);
        globalThis.cabinSuggest(request);
    };
    send();
    return true;
});
