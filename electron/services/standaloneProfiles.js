import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import net from 'node:net';
import { createValidationError } from '../domain/automationPolicy.js';
import { isProfileId } from '../drivers/projectBinding.js';
import { startHeadlessChromium } from '../drivers/headlessChromium.js';

function deny() {
    throw createValidationError(
        'Only standalone, unbound system Chrome profiles are supported',
        'UNSUPPORTED_OPERATION',
        501,
    );
}

function validateProfile(row) {
    if (
        !row ||
        !isProfileId(row.id) ||
        row.proxyId ||
        row.proxy ||
        row.browserEngine !== 'system-chrome'
    )
        deny();
    if (
        typeof row.name !== 'string' ||
        !row.name.trim() ||
        row.name.length > 120 ||
        typeof row.groupName !== 'string' ||
        row.groupName.length > 120 ||
        !Array.isArray(row.tags) ||
        !row.tags.every((tag) => typeof tag === 'string' && tag.length <= 40) ||
        Object.keys(row).some(
            (k) =>
                ![
                    'id',
                    'name',
                    'groupName',
                    'tags',
                    'browserEngine',
                    'createdAt',
                    'lastUsed',
                    'notes',
                ].includes(k),
        )
    )
        deny();
    return row;
}

// Linux abstract sockets provide a per-directory, process-lifetime lock.
// A crash cannot leave a stale lock file behind.
export async function claimDirectory(directory) {
    const key = createHash('sha256').update(fs.realpathSync(directory)).digest('hex');
    const lock = net.createServer((socket) => socket.destroy());
    const name =
        process.platform === 'linux'
            ? '\0cabin-' + key
            : process.platform === 'win32'
              ? '\\\\.\\pipe\\cabin-' + key
              : path.join(directory, '.service.sock');
    await new Promise((resolve, reject) => {
        lock.once('error', () => reject(new Error('Service data directory already in use')));
        lock.listen(name, resolve);
    });
    return () => new Promise((resolve) => lock.close(resolve));
}

function ensurePrivate(directory) {
    if (!path.isAbsolute(directory)) throw new Error('Expected absolute data directory');
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const info = fs.lstatSync(directory);
    if (
        !info.isDirectory() ||
        (process.platform === 'linux' &&
            (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))
    )
        throw new Error('Expected private directory');
}

export class StandaloneProfiles {
    constructor({ directory, browser, launch = startHeadlessChromium, maxRunning = 8 }) {
        this.directory = directory;
        this.browser = browser;
        this.launch = launch;
        this.maxRunning = maxRunning;
        this.runningProcesses = new Map();
        this.profiles = [];
        this.closed = false;
        this.filename = path.join(directory, 'cabin-profiles.json');
    }
    async open() {
        ensurePrivate(this.directory);
        this.release = await claimDirectory(this.directory);
        try {
            if (!fs.existsSync(this.filename)) {
                const other = fs
                    .readdirSync(this.directory)
                    .filter((name) => name !== '.service.sock');
                if (other.length) throw new Error('Use a new, dedicated service directory');
                this.save([]);
            }
            const stat = fs.lstatSync(this.filename);
            if (!stat.isFile() || stat.size > 4 * 1024 * 1024)
                throw new Error('Invalid service registry');
            const state = JSON.parse(fs.readFileSync(this.filename, 'utf8'));
            if (
                state.version !== 1 ||
                !Array.isArray(state.profiles) ||
                state.profiles.length > 500
            )
                throw new Error('Invalid service registry');
            const profiles = state.profiles.map(validateProfile);
            if (new Set(profiles.map((p) => p.id)).size !== profiles.length)
                throw new Error('Invalid profile ids');
            this.profiles = profiles;
            return this;
        } catch (error) {
            await this.release();
            throw error;
        }
    }
    save(profiles) {
        if (this.closed) throw new Error('Service closed');
        const temp = this.filename + '.' + randomUUID() + '.tmp';
        fs.writeFileSync(temp, JSON.stringify({ version: 1, profiles }), {
            flag: 'wx',
            mode: 0o600,
            flush: true,
        });
        try {
            fs.renameSync(temp, this.filename);
        } catch (err) {
            fs.unlinkSync(temp);
            throw err;
        }
        this.profiles = profiles;
    }
    snapshot(profile) {
        return {
            ...structuredClone(profile),
            isRunning: !!this.runningProcesses.get(profile.id)?.process,
        };
    }
    getAllEnvironments() {
        return this.profiles.map((row) => this.snapshot(row));
    }
    getActiveEnvironment(id) {
        const row = this.profiles.find((item) => item.id === id);
        return row ? this.snapshot(row) : null;
    }
    getRunningEnvironmentSummary() {
        const running = this.getAllEnvironments().filter((row) => row.isRunning);
        return {
            count: running.length,
            ids: running.map((r) => r.id),
            names: running.map((r) => r.name),
        };
    }
    getProxyBindings() {
        return [];
    }
    createEnvironment(name, groupName, notes = '', options = {}) {
        if (
            this.closed ||
            this.profiles.length >= 500 ||
            options.proxyId ||
            options.proxy ||
            (options.browserEngine && options.browserEngine !== 'system-chrome')
        )
            deny();
        const now = new Date().toISOString();
        const row = validateProfile({
            id: randomUUID(),
            name,
            groupName,
            notes,
            tags: options.tags || [],
            createdAt: now,
            lastUsed: now,
            browserEngine: 'system-chrome',
        });
        this.save([...this.profiles, row]);
        return this.snapshot(row);
    }
    getAutomationConnectionInfo(id) {
        return this.runningProcesses.get(id)?.process?.endpoint || null;
    }

    async launchEnvironmentForAutomation(id) {
        if (this.closed) throw new Error('Service closed');
        const profile = this.profiles.find((p) => p.id === id);
        validateProfile(profile);
        const existing = this.runningProcesses.get(id);
        if (existing) return existing.ready;
        if (this.runningProcesses.size >= this.maxRunning)
            throw createValidationError('Service browser limit reached', 'CAPACITY', 409);
        const directory = path.join(this.directory, id);
        ensurePrivate(directory);
        const entry = { abort: new AbortController(), process: null };
        const onExit = () => {
            if (this.runningProcesses.get(id) !== entry) return;
            this.runningProcesses.delete(id);
            this.onExit?.(id);
        };
        this.runningProcesses.set(id, entry);
        entry.ready = (async () => {
            try {
                const proc = await this.launch({
                    browser: this.browser,
                    directory,
                    onExit,
                    signal: entry.abort.signal,
                });
                if (
                    entry.abort.signal.aborted ||
                    this.closed ||
                    this.runningProcesses.get(id) !== entry
                ) {
                    await proc.close();
                    throw new Error();
                }
                entry.process = proc;
                this.save(
                    this.profiles.map((p) =>
                        p.id === id ? { ...p, lastUsed: new Date().toISOString() } : p,
                    ),
                );
                return proc.endpoint;
            } catch {
                if (entry.process) await entry.process.close().catch(() => {});
                onExit();
                throw createValidationError(
                    'Headless launch failed. Check the browser path, native sandbox and service ownership.',
                    'LAUNCH_FAILED',
                    500,
                );
            }
        })();
        return entry.ready;
    }

    async closeEnvironment(id) {
        const entry = this.runningProcesses.get(id);
        if (!entry) return false;
        entry.abort.abort();
        await entry.ready.catch(() => {});
        if (entry.process) await entry.process.close();
        if (this.runningProcesses.get(id) === entry) {
            this.runningProcesses.delete(id);
            this.onExit?.(id);
        }
        return true;
    }
    async shutdown() {
        if (this.closed) return;
        this.closed = true;
        const results = await Promise.allSettled(
            [...this.runningProcesses.keys()].map((id) => this.closeEnvironment(id)),
        );
        await this.release?.();
        if (results.some((r) => r.status === 'rejected'))
            throw new Error('Unable to stop a managed browser');
    }
}
