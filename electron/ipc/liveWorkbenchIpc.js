import { isMainFrame } from './mainFrame.js';

// Keep the watch bound to the original document. Never use a broadcast channel
// or the automation server for browser frames, even for same-machine clients.
export function registerLiveWorkbenchIpc({
    ipcMain,
    screen,
    getMainWindow,
    rendererUrl,
    workbench,
}) {
    const allowed = (event) => {
        const win = getMainWindow();
        return isMainFrame(event, win, rendererUrl) && win.isVisible() && !win.isMinimized();
    };
    ipcMain.handle('preview:watch', (event, watchId, profiles, enlarged = false) => {
        if (!allowed(event)) return false;
        const owner = { sender: event.sender, senderFrame: event.senderFrame };
        return workbench.watch({
            id: watchId,
            profiles,
            enlarged,
            // Only the desktop host supplies the display, never an IPC payload.
            getDisplay: () => screen.getDisplayMatching(getMainWindow().getBounds()),
            visible: () => allowed(owner),
            send: (frame) => owner.senderFrame.send('preview:frame', frame),
            sendPointer: (pointer) => owner.senderFrame.send('preview:pointer', pointer),
        });
    });
    ipcMain.handle(
        'preview:stop',
        (event, watchId) =>
            typeof watchId === 'string' &&
            isMainFrame(event, getMainWindow(), rendererUrl) &&
            workbench.close(watchId),
    );
    ipcMain.on('preview:ack', (event, frame) => {
        if (allowed(event)) workbench.acknowledge(frame);
    });
    ipcMain.handle('preview:action', async (event, request) => {
        if (!allowed(event) || !getMainWindow().isFocused()) return false;
        try {
            return await workbench.action(request);
        } catch {
            // A CDP failure may contain a URL or user input. Keep it in the main process.
            return false;
        }
    });
}
