const MiB = 1024 * 1024;

// Allow room for detailed desktop frames without increasing the memory budget
// of four concurrent tiles. These limits are checked before and after decoding.
export function previewByteLimit(enlarged) {
    return (enlarged ? 16 : 2) * MiB;
}

export function previewQuality(enlarged, display) {
    if (!enlarged) return { maxWidth: 1280, maxHeight: 720, quality: 82 };

    // Electron bounds are in device-independent pixels. CDP takes physical
    // pixel limits and preserves the source aspect ratio without resizing it.
    const pixels = (dip) => {
        const size = Math.round(dip * display?.scaleFactor);
        return Number.isFinite(size) && size > 0 ? Math.min(size, 8192) : 8192;
    };
    return {
        maxWidth: pixels(display?.bounds?.width),
        maxHeight: pixels(display?.bounds?.height),
        quality: 90,
    };
}

// Pace large images by compressed size instead of switching resolution mid-page.
// This is a soft throughput target: retain at least four updates per second
// when the producer can keep up, and never poll a static page for more images.
export function previewInterval(bytes, enlarged, interactive) {
    const minInterval = interactive ? 25 : enlarged ? 33 : 140;
    const budget = (enlarged ? 24 : 4) * MiB;
    return Math.max(minInterval, Math.min(250, Math.ceil((bytes * 1000) / budget)));
}
