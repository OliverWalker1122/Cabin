import path from 'node:path';
import { BrowserWindow, screen } from 'electron';
import { cursorWindowState, findCursorWindow, sameRect } from '../drivers/cursorWindow.js';

// A small, bounded pool of transparent renderers. The compositor moves only
// the pointer layer, never a native window for each mouse sample.
const MAX_VISIBLE = 4;
const RETIRE_MS = 8000;

export class CursorOverlay {
    #windows = new Map();

    constructor(root, development = false) {
        this.root = root;
        this.development = development;
    }

    #create(id, rect) {
        if (this.#windows.size >= MAX_VISIBLE) {
            const idle = [...this.#windows.values()].find((w) => !w.target);
            if (!idle) return;
            this.#destroy(idle);
        }
        const win = new BrowserWindow({
            ...rect,
            frame: false,
            transparent: true,
            backgroundColor: '#00000000',
            hasShadow: false,
            focusable: false,
            skipTaskbar: true,
            resizable: false,
            movable: false,
            minimizable: false,
            maximizable: false,
            show: false,
            webPreferences: {
                sandbox: true,
                contextIsolation: true,
                nodeIntegration: false,
                preload: path.join(this.root, 'cursor-preload.cjs'),
            },
        });
        const handle = win.getNativeWindowHandle();
        const slot = { id, win, handle: handle.readUInt32LE(), pending: [] };
        this.#windows.set(id, slot);
        win.setIgnoreMouseEvents(true);
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        win.webContents.on('will-navigate', (event) => event.preventDefault());
        win.webContents.once('render-process-gone', () => this.#destroy(slot));
        win.once('closed', () => this.#destroy(slot));
        const loading = this.development
            ? win.loadURL('http://localhost:5173/cursor.html')
            : win.loadFile(path.join(this.root, '../renderer/cursor.html'));
        loading
            .then(() => {
                if (win.isDestroyed()) return;
                slot.ready = true;
                this.#sync(slot);
            })
            .catch(() => this.#destroy(slot));
        return slot;
    }

    #sync(slot) {
        const { win, target, handle } = slot;
        if (!target || !slot.ready || win.isDestroyed()) return;
        try {
            const state = cursorWindowState(target, handle);
            if (state === 'hidden') return this.hide(slot.id);
            if (!sameRect(win.getBounds(), target.rect, 1)) win.setBounds(target.rect, false);
            if (!win.isVisible()) {
                win.showInactive();
                win.moveAbove('window:' + target.host + ':0');
            } else if (state === 'position') {
                win.moveAbove('window:' + target.host + ':0');
            }
            if (slot.pending.length) win.webContents.send('cursor:points', slot.pending.splice(0));
        } catch {
            this.#destroy(slot);
        }
    }

    place(id, pid, view) {
        try {
            const target = findCursorWindow(pid, view, (r) => screen.screenToDipRect(null, r));
            if (!target) return this.hide(id);
            const slot = this.#windows.get(id) ?? this.#create(id, target.rect);
            if (!slot) return;
            clearTimeout(slot.retire);
            slot.target = target;
            slot.xScale = (view.width * view.zoom) / target.rect.width;
            slot.yScale = (view.height * view.zoom) / target.rect.height;
            // This checks only window ownership, bounds and z-order. Motion is
            // rendered by requestAnimationFrame on the destination display.
            slot.check ??= setInterval(() => this.#sync(slot), 40).unref();
            this.#sync(slot);
        } catch {
            this.hide(id);
        }
    }

    send(id, points) {
        const slot = this.#windows.get(id);
        if (!slot?.target) return;
        const scaled = points.map((p) => ({ ...p, x: p.x * slot.xScale, y: p.y * slot.yScale }));
        if (!slot.ready) {
            slot.pending = points.length ? slot.pending.concat(scaled).slice(-32) : [];
            return;
        }
        try {
            slot.win.webContents.send('cursor:points', scaled);
        } catch {
            this.#destroy(slot);
        }
    }

    hide(id) {
        const slot = this.#windows.get(id);
        if (!slot?.target) return;
        slot.target = undefined;
        clearInterval(slot.check);
        slot.check = undefined;
        slot.pending.length = 0;
        try {
            slot.win.hide();
            if (slot.ready) slot.win.webContents.send('cursor:points', []);
            slot.retire = setTimeout(() => this.#destroy(slot), RETIRE_MS).unref();
        } catch {
            this.#destroy(slot);
        }
    }

    #destroy(slot) {
        if (this.#windows.get(slot.id) !== slot) return;
        this.#windows.delete(slot.id);
        clearInterval(slot.check);
        clearTimeout(slot.retire);
        if (!slot.win.isDestroyed()) slot.win.destroy();
    }

    clear() {
        for (const slot of this.#windows.values()) this.#destroy(slot);
    }
}
