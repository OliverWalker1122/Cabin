import { previewByteLimit } from '../domain/previewQuality.js';

// Each preview belongs to one visible desktop document, never to an agent.
// The process record is the identity of this particular browser launch. A later
// browser on the same port must not inherit a stream or a control lease.
const MAX_TILES = 4;

export class LiveWorkbench {
    #tiles = new Map();
    #private = new Map();
    #watch;
    #serial = 0;
    #control;

    constructor({ getProcess, proxyRunning, open, disconnect, pending, hideCursor }) {
        this.getProcess = getProcess;
        this.proxyRunning = proxyRunning;
        this.open = open;
        this.disconnect = disconnect;
        this.pending = pending;
        this.hideCursor = hideCursor;
    }

    controlling(id) {
        return !!id && this.#control?.id === id;
    }

    cursorAllowed(id, process) {
        return !this.controlling(id) && this.#eligible({ id, process }) === 'ready';
    }

    watching(id) {
        return this.#tiles.has(id) && !!this.#watch?.sendPointer;
    }

    // A minimized snapshot may depict the right page but cannot establish
    // which tab is currently visible in a restored native window.
    showingForeground(id, target, loader) {
        const tile = this.#tiles.get(id);
        return (
            tile?.state === 'live' &&
            !!this.#watch?.visible() &&
            this.cursorAllowed(id, tile.process) &&
            !!tile.driver?.showing?.(target, loader, true)
        );
    }

    // Pointer updates are independent of the JPEG decoder and its ACK budget.
    // No browser target identifiers leave the main process.
    pointer(id, target, loader, points) {
        const tile = this.#tiles.get(id);
        if (
            !tile ||
            !this.#watch?.sendPointer ||
            !['live', 'background'].includes(tile.state) ||
            !this.cursorAllowed(id, tile.process) ||
            !tile.driver?.showing?.(target, loader)
        )
            return;
        try {
            if (!this.#watch.visible()) return;
            this.#watch.sendPointer({
                watchId: this.#watch.id,
                profileId: id,
                generation: tile.generation,
                inputEpoch: tile.inputEpoch,
                points,
            });
        } catch {
            // Renderer was detached between the document check and the send.
        }
    }

    // Invalidating the session before touching the driver makes even an
    // already queued frame, input or ACK harmless.
    #stop(tile) {
        if (this.#control === tile) this.#control = undefined;
        ++tile.generation;
        tile.inFlight = null;
        tile.queued = null;
        tile.live = false;
        const driver = tile.driver;
        tile.driver = null;
        driver?.close();
    }

    close(watchId) {
        if (watchId !== undefined && this.#watch?.id !== watchId) return false;
        this.#watch = undefined;
        for (const tile of this.#tiles.values()) this.#stop(tile);
        this.#tiles.clear();
        return true;
    }

    #eligible(tile) {
        const proc = this.getProcess(tile.id);
        if (
            !proc ||
            proc !== tile.process ||
            !Number.isInteger(proc.debugPort) ||
            proc.debugPort < 1 ||
            proc.debugPort > 65535 ||
            (proc.startupGate && !proc.startupGate.isReleased()) ||
            (proc.proxyId && !this.proxyRunning(proc.proxyId))
        )
            return 'offline';
        if (this.#private.has(tile.id)) return 'private';
        return 'ready';
    }

    #emit(tile, state, bytes, capturedAt) {
        if (!this.#watch || this.#tiles.get(tile.id) !== tile) return;
        const seq = ++this.#serial;
        tile.state = state;
        tile.live = state === 'live';
        tile.inFlight = bytes ? seq : null;
        tile.queued = null;
        try {
            this.#watch.send({
                watchId: this.#watch.id,
                profileId: tile.id,
                generation: tile.generation,
                state,
                seq,
                inputEpoch: tile.inputEpoch,
                controlled: this.#control === tile,
                ...(bytes ? { jpeg: bytes } : {}),
                ...(state === 'background' ? { capturedAt } : {}),
            });
        } catch {
            this.close();
        }
    }

    #start(tile) {
        this.#stop(tile);
        const state = this.#eligible(tile);
        if (state !== 'ready') return this.#emit(tile, state);
        const interactive = tile.takeover === true;
        const enlarged = this.#watch.enlarged || interactive;
        tile.takeover = false;
        if (interactive) {
            this.hideCursor?.(tile.id);
            this.#control = tile;
            // Reserve before dropping clients. Also catch connections still in the handshake.
            try {
                this.disconnect(tile.id);
            } catch {
                this.#stop(tile);
                return this.#emit(tile, 'offline');
            }
        }
        this.#emit(tile, 'connecting');
        const generation = tile.generation;
        const valid = () => {
            if (generation !== tile.generation || this.#tiles.get(tile.id) !== tile) return false;
            if (!this.#watch?.visible()) {
                this.close();
                return false;
            }
            const next = this.#eligible(tile);
            if (next === 'ready') return true;
            this.#stop(tile);
            this.#emit(tile, next);
            return false;
        };
        if (!valid()) return;
        try {
            const driver = this.open({
                debugPort: tile.process.debugPort,
                interactive,
                enlarged,
                getDisplay: this.#watch.getDisplay,
                onFrame: (jpeg, mode = 'live') => {
                    if (
                        !valid() ||
                        (mode !== 'live' && (mode !== 'background' || interactive)) ||
                        !Buffer.isBuffer(jpeg) ||
                        !jpeg.length ||
                        jpeg.length > previewByteLimit(enlarged)
                    )
                        return;
                    // Keep the timestamp and read-only state with the image even if
                    // the renderer is still decoding the preceding IPC message.
                    const capturedAt = mode === 'background' ? Date.now() : undefined;
                    if (tile.inFlight) tile.queued = { mode, jpeg, capturedAt };
                    else this.#emit(tile, mode, jpeg, capturedAt);
                },
                onTransition: () => {
                    if (!valid()) return;
                    ++tile.inputEpoch;
                    this.#emit(tile, 'connecting');
                },
                onUnavailable: () => {
                    if (!valid()) return;
                    if (tile.state !== 'unavailable') {
                        // Commands referring to the previous document must not cross a navigation.
                        ++tile.inputEpoch;
                        this.#emit(tile, 'unavailable');
                    }
                },
            });
            if (valid()) tile.driver = driver;
            else driver.close();
        } catch {
            this.#stop(tile);
            this.#emit(tile, 'offline');
        }
    }

    watch({ id, profiles, visible, send, sendPointer, enlarged = false, getDisplay }) {
        if (
            typeof id !== 'string' ||
            !/^[\w-]{1,80}$/.test(id) ||
            !Array.isArray(profiles) ||
            typeof enlarged !== 'boolean' ||
            (enlarged && profiles.length !== 1) ||
            profiles.length < 1 ||
            profiles.length > MAX_TILES ||
            new Set(profiles).size !== profiles.length ||
            profiles.some((p) => typeof p !== 'string' || !/^[\w-]{1,80}$/.test(p)) ||
            !visible()
        )
            return false;
        this.close();
        this.#watch = { id, visible, send, sendPointer, enlarged, getDisplay };
        for (const profileId of profiles) {
            if (!this.#watch) return false;
            const tile = {
                id: profileId,
                process: this.getProcess(profileId),
                generation: ++this.#serial,
                inputEpoch: 0,
            };
            this.#tiles.set(profileId, tile);
            this.#start(tile);
        }
        return this.#watch?.id === id;
    }

    #scope(request) {
        if (!this.#watch || request?.watchId !== this.#watch.id) return;
        if (!this.#watch.visible()) {
            this.close();
            return;
        }
        const tile = this.#tiles.get(request.profileId);
        if (!tile || tile.generation !== request.generation) return;
        return tile;
    }

    acknowledge(request) {
        const tile = this.#scope(request);
        if (!tile || !tile.inFlight || tile.inFlight !== request.seq) return;
        tile.inFlight = null;
        if (tile.queued && this.#eligible(tile) === 'ready') {
            const { mode, jpeg, capturedAt } = tile.queued;
            this.#emit(tile, mode, jpeg, capturedAt);
        }
    }

    action(request) {
        const tile = this.#scope(request);
        if (!tile) return false;
        if (request.action === 'release' && this.#control === tile) {
            this.#start(tile);
            return true;
        }
        if (request.action === 'resume' && tile.state === 'private') {
            const hold = this.#private.get(tile.id);
            if (!hold || hold.writing || this.pending(tile.id)) return false;
            this.#private.delete(tile.id);
            this.#start(tile);
            return true;
        }
        if (request.action === 'retry' && tile.state === 'offline' && !this.#control) {
            tile.process = this.getProcess(tile.id);
            this.#start(tile);
            return true;
        }
        if (
            !tile.live ||
            !tile.driver ||
            this.#eligible(tile) !== 'ready' ||
            request.inputEpoch !== tile.inputEpoch
        )
            return false;
        if (request.action === 'claim' && !this.#control && !this.pending(tile.id)) {
            tile.takeover = true;
            this.#start(tile);
            return this.#control === tile;
        }
        if (request.action === 'input' && this.#control === tile) {
            return tile.driver.input(request.input);
        }
        return false;
    }

    // A completed fill or a closed dialog does not prove the page is clean.
    // Keep it concealed across dock closes, renderer reloads and agent handbacks.
    protect(id) {
        this.hideCursor?.(id);
        const process = this.getProcess(id);
        if (!process) return;
        let hold = this.#private.get(id);
        if (hold?.process !== process) {
            hold = { process, writing: 0 };
            this.#private.set(id, hold);
        }
        const tile = this.#tiles.get(id);
        if (tile && tile.state !== 'private') {
            this.#stop(tile);
            this.#emit(tile, 'private');
        }
        return hold;
    }

    beginWrite(id) {
        const hold = this.protect(id);
        if (hold) ++hold.writing;
        return () => {
            if (hold) --hold.writing;
        };
    }

    refresh() {
        for (const [id, hold] of this.#private) {
            if (this.getProcess(id) !== hold.process) this.#private.delete(id);
        }
        for (const tile of this.#tiles.values()) {
            const state = this.#eligible(tile);
            if (state !== 'ready' && tile.state !== state) {
                this.#stop(tile);
                this.#emit(tile, state);
            } else if (state === 'ready' && tile.state === 'offline') this.#start(tile);
        }
    }
}
