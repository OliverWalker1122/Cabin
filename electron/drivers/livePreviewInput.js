// This is the complete vocabulary for a local takeover. Never forward a CDP
// method, arbitrary parameters, modifier flags, or a target ID from the renderer.
const keys = new Map([
    ['Backspace', 8],
    ['Tab', 9],
    ['Enter', 13],
    ['Escape', 27],
    ['End', 35],
    ['Home', 36],
    ['ArrowLeft', 37],
    ['ArrowUp', 38],
    ['ArrowRight', 39],
    ['ArrowDown', 40],
    ['Delete', 46],
]);

const normalized = (v) => Number.isFinite(v) && v >= 0 && v <= 1;
const validDelta = (v) => Number.isFinite(v) && Math.abs(v) <= 4096;

// Copy scalar fields before any await. Never retain the original IPC object.
export function readPreviewInput(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const { kind, x, y, deltaX, deltaY, key, text } = input;
    const size = Object.keys(input).length;
    if (kind === 'key' && size === 2 && keys.has(key)) return { kind, key };
    if (
        kind === 'text' &&
        size === 2 &&
        typeof text === 'string' &&
        text.length > 0 &&
        text.length <= 1024 &&
        ![...text].some((ch) => ch.charCodeAt(0) < 32 || ch === '\x7f')
    ) {
        return { kind, text };
    }
    if (!normalized(x) || !normalized(y)) return null;
    if (kind === 'click' && size === 3) return { kind, x, y };
    if (
        kind === 'wheel' &&
        size === 5 &&
        validDelta(deltaX) &&
        validDelta(deltaY) &&
        (deltaX !== 0 || deltaY !== 0)
    ) {
        return { kind, x, y, deltaX, deltaY };
    }
    return null;
}

export function previewCommands(action, metrics) {
    if (action.kind === 'text') return [['Input.insertText', { text: action.text }]];
    if (action.kind === 'key') {
        const { key } = action;
        const params = { key, code: key, windowsVirtualKeyCode: keys.get(key) };
        const down = key === 'Enter' ? { type: 'keyDown', text: '\r' } : { type: 'rawKeyDown' };
        return [
            ['Input.dispatchKeyEvent', { ...params, ...down }],
            ['Input.dispatchKeyEvent', { ...params, type: 'keyUp' }],
        ];
    }

    // The image can be downsampled or HiDPI. CDP pointer input uses CSS pixels.
    const viewport = metrics?.cssVisualViewport || metrics?.cssLayoutViewport;
    const width = viewport?.clientWidth;
    const height = viewport?.clientHeight;
    if (![width, height].every((v) => Number.isFinite(v) && v >= 1 && v <= 32768)) return [];
    const x = Math.floor(Math.min(width - 1, action.x * width));
    const y = Math.floor(Math.min(height - 1, action.y * height));
    if (action.kind === 'wheel') {
        const { deltaX, deltaY } = action;
        return [['Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY }]];
    }
    if (action.kind !== 'click') return [];
    const mouse = { x, y, button: 'left', clickCount: 1 };
    return [
        ['Input.dispatchMouseEvent', { ...mouse, type: 'mousePressed', buttons: 1 }],
        ['Input.dispatchMouseEvent', { ...mouse, type: 'mouseReleased', buttons: 0 }],
    ];
}
