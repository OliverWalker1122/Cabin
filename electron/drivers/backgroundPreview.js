function sameTab(a, b) {
    return (
        a && b && a.tabId === b.tabId && a.contextId === b.contextId && a.windowId === b.windowId
    );
}

// Only one capture can be pending. The original CDP page connection stays
// subscribed, so restoring the window can cancel this loop immediately.
export function observeBackgroundPage({
    request,
    verifyPage,
    capture,
    enlarged,
    publish,
    restored,
    lost,
}) {
    let closed = false;
    let timer;
    let owner;
    let latest;
    let visibleSince;
    let lastSent = 0;
    // Do not poll when the compositor is already pushing fresh frames.
    const fallbackInterval = enlarged ? 250 : 700;
    const streamInterval = enlarged ? 90 : 200;

    async function verify() {
        if (closed) return false;
        const tab = await verifyPage();
        if (closed) return false;
        if (!tab || (owner && !sameTab(owner, tab))) {
            lost();
            return false;
        }
        owner = tab;
        return true;
    }

    function schedule(delay) {
        clearTimeout(timer);
        timer = setTimeout(sample, delay).unref();
    }

    async function sample() {
        timer = undefined;
        try {
            if (!(await verify()) || closed) return;
            // Only inspect visibility between samples. A screenshot itself
            // briefly makes the compositor visible even in a minimized window.
            if (visibleSince && Date.now() - visibleSince >= 80 && owner.state !== 'minimized')
                return restored();
            let data = latest;
            latest = undefined;
            if (!data) {
                const shot = await request('Page.captureScreenshot', {
                    format: 'jpeg',
                    quality: capture.quality,
                });
                if (!(await verify()) || closed) return;
                data = shot.data;
            }
            publish(data);
            lastSent = Date.now();
            if (!closed) schedule(fallbackInterval);
        } catch {
            if (!closed) lost();
        }
    }

    schedule(0);
    return {
        frame(data) {
            // Chrome may generate a second copy of our own screenshot. Only
            // accept pushes between fully validated samples, never during one.
            if (closed || !owner || !timer) return;
            if (!latest) schedule(Math.max(0, streamInterval - (Date.now() - lastSent)));
            latest = data;
        },
        visibility(next) {
            visibleSince = next ? (visibleSince ?? Date.now()) : undefined;
        },
        close() {
            closed = true;
            clearTimeout(timer);
            latest = undefined;
        },
    };
}
