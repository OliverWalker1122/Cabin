import { EventEmitter } from 'node:events';

// Fake only the native window and Electron's IPC registration. The actual
// permission handler, prompt lifetime and CLI service still run in the tests.
export function approvalFixture(registerCliIpc) {
    const rendererUrl = 'file:///fixture/index.html';
    const mainFrame = { url: rendererUrl + '#access' };
    const sender = Object.assign(new EventEmitter(), { mainFrame, isDestroyed: () => false });
    const win = Object.assign(new EventEmitter(), {
        webContents: sender,
        isDestroyed: () => false,
        isFocused: () => true,
    });
    const events = new EventEmitter();
    const windows = {
        getWindow: () => win,
        showOrRestore() {},
        send: (channel) => events.emit(channel),
    };
    const handlers = new Map();
    const ipcMain = { handle: (channel, fn) => handlers.set(channel, fn) };
    const event = { sender, senderFrame: mainFrame };
    return {
        windows,
        events,
        win,
        event,
        bind: (desktop) => registerCliIpc({ ipcMain, windows, rendererUrl, ...desktop }),
        read: (from = event) => handlers.get('automation:cli-approval')(from),
        answer: (id, scope, remember, from = event) =>
            handlers.get('automation:decide-cli')(from, id, scope, remember),
    };
}
