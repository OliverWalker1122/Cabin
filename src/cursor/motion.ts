export type CursorPoint = {
    kind: 'move' | 'down' | 'up' | 'wheel';
    x: number;
    y: number;
    time: number;
    label: string;
    direction?: 'up' | 'down' | 'left' | 'right';
};

type Sample = CursorPoint & { due: number; received: number };

// Keep a small interpolation buffer, in milliseconds, not in render frames.
// Sender and renderer use independent monotonic clocks. No extrapolation past
// the last observed sample and no clock assumptions about the display.
const BUFFER_MS = 24;
const HISTORY_MS = 100;

export class CursorMotion {
    private queue: Sample[] = [];
    private last?: Sample;
    private offset?: number;

    reset() {
        this.queue = [];
        this.last = undefined;
        this.offset = undefined;
    }

    push(points: CursorPoint[], now: number, reduced: boolean) {
        const newest = points[points.length - 1];
        if (!newest) return this.reset();
        const previous = this.queue[this.queue.length - 1] || this.last;
        if (
            previous &&
            (previous.label !== newest.label ||
                newest.time - previous.time > 180 ||
                newest.time < previous.time)
        )
            this.reset();
        const origin = now - newest.time;
        // Discard accumulated IPC jitter rather than replaying stale history.
        this.offset = Math.min(this.offset ?? origin, origin);
        for (const p of points) {
            if (newest.time - p.time > HISTORY_MS) continue;
            const prior = this.queue[this.queue.length - 1] || this.last;
            const due = reduced ? now : Math.max(prior?.due ?? 0, p.time + this.offset + BUFFER_MS);
            this.queue.push({ ...p, due, received: now });
        }
        if (this.queue.length > 64) this.queue.splice(0, this.queue.length - 64);
    }

    frame(now: number) {
        const events: CursorPoint[] = [];
        while (this.queue.length && this.queue[0].due <= now) {
            this.last = this.queue.shift()!;
            if (this.last.kind !== 'move') events.push(this.last);
        }
        const a = this.last;
        const b = this.queue[0];
        let position: CursorPoint | undefined = a;
        if (a && b && b.kind === 'move' && b.due > a.due) {
            const start = Math.max(a.due, b.received);
            const fraction = start < b.due ? Math.max(0, (now - start) / (b.due - start)) : 0;
            position = { ...a, x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
        }
        return { position, events, pending: this.queue.length > 0 };
    }
}

// Inverse of object-fit in the workbench. Thumbnails are cropped at center top.
// The enlarged/1:1 viewer centers the whole image, including any letterboxing.
export function imageBox(width: number, height: number, iw: number, ih: number, tile: boolean) {
    if (!width || !height || !iw || !ih) return;
    const scale = (tile ? Math.max : Math.min)(width / iw, height / ih);
    const w = iw * scale;
    const h = ih * scale;
    return { x: (width - w) / 2, y: tile ? 0 : (height - h) / 2, w, h, width, height };
}
