// Private desktop requests may only be reviewed in Cabin's own top-level document.
export function isMainFrame(event, win, rendererUrl) {
    if (
        !win ||
        win.isDestroyed() ||
        win.webContents !== event.sender ||
        !event.senderFrame ||
        event.senderFrame !== win.webContents.mainFrame
    )
        return false;
    try {
        const url = new URL(event.senderFrame.url);
        url.hash = '';
        return url.href === rendererUrl;
    } catch {
        return false;
    }
}
