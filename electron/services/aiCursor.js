import { openCursorTarget } from '../drivers/cursorTarget.js';

const labels = new Map([
    ['Pi', 'Pi'],
    ['Codex', 'Codex'],
    ['Claude Code', 'Claude'],
    ['Playwright', 'Playwright'],
    ['Puppeteer', 'Puppeteer'],
    ['Selenium', 'Selenium'],
    ['Chrome DevTools', 'DevTools'],
]);
const IDLE = 2250;
const VERIFY_INTERVAL = 200;
const MAX_PENDING = 32;

// A cursor is scoped to one relay, one launch and one document. All I/O runs
// outside the input path. Only a short, bounded burst waits for initial layout.
export class AiCursor {
    #active = new Map();
    #enabled = true;
    #locked = false;

    constructor({ workbench, getProcess, overlay, open = openCursorTarget }) {
        this.workbench = workbench;
        this.getProcess = getProcess;
        this.overlay = overlay;
        this.open = open;
    }

    setEnabled(value) {
        this.#enabled = value;
        if (!value) this.clear();
    }

    lock(value) {
        this.#locked = value;
        if (value) this.clear();
    }

    #valid(item) {
        return (
            this.#enabled &&
            !this.#locked &&
            this.#active.get(item.id) === item &&
            (!!this.overlay || this.workbench.watching(item.id)) &&
            this.workbench.cursorAllowed(item.id, item.process)
        );
    }

    observe({ profileId: id, debugPort, targetId, source, point, client }) {
        if (!this.#enabled || this.#locked) return;
        let item = this.#active.get(id);
        if (!point) {
            if (item && item.source === source && item.targetId === targetId) this.hide(id);
            return;
        }
        if (!this.overlay && !this.workbench.watching(id)) {
            this.hide(id);
            return;
        }
        const process = this.getProcess(id);
        if (
            !process ||
            process.debugPort !== debugPort ||
            !this.workbench.cursorAllowed(id, process)
        ) {
            this.hide(id);
            return;
        }
        if (
            item &&
            (item.source !== source || item.targetId !== targetId || item.process !== process)
        ) {
            this.hide(id);
            item = undefined;
        }
        if (!item) {
            item = {
                id,
                process,
                targetId,
                source,
                label: labels.get(client) || 'AI',
                pending: [],
            };
            this.#active.set(id, item);
        }
        item.last = performance.now();
        if (item.pending.length === MAX_PENDING) item.pending.shift();
        item.pending.push(point);
        if (item.flush || (item.channel && !item.view)) return;
        item.flush = setImmediate(() => {
            item.flush = undefined;
            try {
                if (!this.#valid(item)) return this.#stop(item);
                if (!item.channel) void this.#measure(item);
                else this.#deliver(item);
            } catch {
                this.#stop(item);
            }
        });
    }

    async #measure(item) {
        try {
            if (!this.#valid(item) || performance.now() - item.last >= IDLE)
                return this.#stop(item);
            item.channel ??= this.open({
                debugPort: item.process.debugPort,
                targetId: item.targetId,
                native: !!this.overlay,
                visible: (loader) =>
                    this.workbench.showingForeground(item.id, item.targetId, loader),
                onLost: () => this.#stop(item),
            });
            const view = await item.channel.measure();
            if (
                !view ||
                !this.#valid(item) ||
                performance.now() - item.last >= IDLE ||
                (item.view && item.view.loaderId !== view.loaderId)
            )
                return this.#stop(item);
            item.view = view;
            if (view.bounds) this.overlay?.place(item.id, item.process.pid, view);
            else this.overlay?.hide(item.id);
            this.#deliver(item);
            item.timer = setTimeout(() => this.#measure(item), VERIFY_INTERVAL).unref();
        } catch {
            this.#stop(item);
        }
    }

    #deliver(item) {
        if (!item.pending.length || !item.view) return;
        const { width, height, loaderId, bounds } = item.view;
        const points = [];
        for (const { kind, x, y, direction, time } of item.pending) {
            if (x > width || y > height) {
                points.length = 0;
                continue;
            }
            points.push({
                kind,
                x: x / width,
                y: y / height,
                time,
                label: item.label,
                ...(direction ? { direction } : {}),
            });
        }
        item.pending.length = 0;
        this.workbench.pointer(item.id, item.targetId, loaderId, points);
        if (bounds) this.overlay?.send(item.id, points);
    }

    #stop(item) {
        if (this.#active.get(item.id) !== item) return;
        this.#active.delete(item.id);
        clearImmediate(item.flush);
        clearTimeout(item.timer);
        item.channel?.close();
        this.overlay?.hide(item.id);
        if (item.view) this.workbench.pointer(item.id, item.targetId, item.view.loaderId, []);
        item.pending.length = 0;
    }

    hide(id) {
        const item = this.#active.get(id);
        if (item) this.#stop(item);
    }

    refresh() {
        for (const item of this.#active.values()) {
            if (!this.#valid(item)) this.#stop(item);
        }
    }

    clear() {
        for (const item of this.#active.values()) this.#stop(item);
        this.overlay?.clear();
    }
}
