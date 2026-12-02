/**
 * Unified Audit Log Repository (Layer 1: Filesystem Persistence & 7-Day Daily Single-File Rotation).
 *
 * Persists all sanitized structured events in a single daily chronological JSONL file:
 *   <logsDir>/audit/cabin-YYYY-MM-DD.jsonl
 *   <logsDir>/audit/cabin-YYYY-MM-DD.p1.jsonl (only if daily file exceeds maxFileBytes)
 *
 * Keeps at most 7 calendar days by default, rolling old files away automatically so
 * every profile's full timeline lives in one chronological stream without splitting across files.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
    DEFAULT_LOG_RETENTION_DAYS,
    DEFAULT_MAX_LOG_FILE_BYTES,
    DEFAULT_MAX_PARTS_PER_DAY,
    buildDailyLogFileName,
    filterAuditLogEntries,
    formatLocalDateKey,
    normalizeAuditLogEntry,
    normalizeDateKey,
    parseLogFileName,
    selectExpiredLogFiles,
} from '../domain/auditLogPolicy.js';

const DEFAULT_FLUSH_INTERVAL_MS = 250;
const DEFAULT_FLUSH_BATCH_SIZE = 32;
const DEFAULT_QUERY_LIMIT = 1000;
const MAX_QUERY_LIMIT = 5000;

export class AuditLogRepository {
    /**
     * @param {{
     *   logsDir: string,
     *   retentionDays?: number,
     *   maxFileBytes?: number,
     *   maxPartsPerDay?: number,
     *   flushIntervalMs?: number,
     *   flushBatchSize?: number,
     *   now?: () => Date,
     * }} options
     */
    constructor({
        logsDir,
        retentionDays = DEFAULT_LOG_RETENTION_DAYS,
        maxFileBytes = DEFAULT_MAX_LOG_FILE_BYTES,
        maxPartsPerDay = DEFAULT_MAX_PARTS_PER_DAY,
        flushIntervalMs = DEFAULT_FLUSH_INTERVAL_MS,
        flushBatchSize = DEFAULT_FLUSH_BATCH_SIZE,
        now = () => new Date(),
    }) {
        if (typeof logsDir !== 'string' || !logsDir.trim()) {
            throw new Error('AuditLogRepository requires a valid logsDir');
        }
        this.logsDir = logsDir;
        this.auditDir = path.join(logsDir, 'audit');
        this.retentionDays = Math.max(
            1,
            Math.floor(Number(retentionDays) || DEFAULT_LOG_RETENTION_DAYS),
        );
        this.maxFileBytes = Math.max(
            4096,
            Math.floor(Number(maxFileBytes) || DEFAULT_MAX_LOG_FILE_BYTES),
        );
        this.maxPartsPerDay = Math.max(
            1,
            Math.floor(Number(maxPartsPerDay) || DEFAULT_MAX_PARTS_PER_DAY),
        );
        this.flushIntervalMs = Math.max(10, Math.floor(flushIntervalMs));
        this.flushBatchSize = Math.max(1, Math.floor(flushBatchSize));
        this.now = typeof now === 'function' ? now : () => new Date();

        /** @type {Array<{ dateKey: string, entry: Record<string, any>, line: string }>} */
        this.pendingQueue = [];
        /** @type {Map<string, { part: number, size: number, capped: boolean }>} */
        this.activeParts = new Map();
        this.flushTimer = null;
        this.flushPromise = null;
        this.lastPrunedDateKey = '';
        this.dirEnsured = false;
    }

    getAuditDir() {
        return this.auditDir;
    }

    getStreamsDir() {
        return this.auditDir;
    }

    getRetentionDays() {
        return this.retentionDays;
    }

    /**
     * Queue a normalized audit log entry for async append. Never throws.
     *
     * @param {Record<string, any>} rawEntry
     */
    append(rawEntry) {
        try {
            const entry = normalizeAuditLogEntry(rawEntry);
            const dateKey = formatLocalDateKey(entry.time);
            const line = `${JSON.stringify(entry)}\n`;
            this.pendingQueue.push({
                dateKey,
                entry,
                line,
            });
            if (this.pendingQueue.length >= this.flushBatchSize) {
                void this.flush();
            } else if (!this.flushTimer) {
                this.flushTimer = setTimeout(() => {
                    this.flushTimer = null;
                    void this.flush();
                }, this.flushIntervalMs);
                this.flushTimer.unref?.();
            }
            return entry;
        } catch {
            return null;
        }
    }

    async ensureDir() {
        if (this.dirEnsured) return;
        await fsp.mkdir(this.auditDir, { recursive: true });
        this.dirEnsured = true;
    }

    ensureDirSync() {
        if (this.dirEnsured) return;
        fs.mkdirSync(this.auditDir, { recursive: true });
        this.dirEnsured = true;
    }

    async resolvePartState(dateKey) {
        let state = this.activeParts.get(dateKey);
        if (state) return state;

        let part = 0;
        let size = 0;
        let capped = false;
        try {
            const names = await fsp.readdir(this.auditDir);
            let maxExistingPart = -1;
            for (const name of names) {
                const parsed = parseLogFileName(name);
                if (
                    parsed &&
                    parsed.prefix === 'cabin' &&
                    parsed.dateKey === dateKey &&
                    parsed.part > maxExistingPart
                ) {
                    maxExistingPart = parsed.part;
                }
            }
            if (maxExistingPart >= 0) {
                part = maxExistingPart;
                const fullPath = path.join(
                    this.auditDir,
                    buildDailyLogFileName(dateKey, part),
                );
                const st = await fsp.stat(fullPath).catch(() => null);
                size = st ? st.size : 0;
                if (size >= this.maxFileBytes) {
                    if (part + 1 < this.maxPartsPerDay) {
                        part += 1;
                        size = 0;
                    } else {
                        capped = true;
                    }
                }
            }
        } catch {
            // directory empty or unreadable; start at part 0
        }

        state = { part, size, capped };
        this.activeParts.set(dateKey, state);
        return state;
    }

    resolvePartStateSync(dateKey) {
        let state = this.activeParts.get(dateKey);
        if (state) return state;

        let part = 0;
        let size = 0;
        let capped = false;
        try {
            const names = fs.readdirSync(this.auditDir);
            let maxExistingPart = -1;
            for (const name of names) {
                const parsed = parseLogFileName(name);
                if (
                    parsed &&
                    parsed.prefix === 'cabin' &&
                    parsed.dateKey === dateKey &&
                    parsed.part > maxExistingPart
                ) {
                    maxExistingPart = parsed.part;
                }
            }
            if (maxExistingPart >= 0) {
                part = maxExistingPart;
                const fullPath = path.join(
                    this.auditDir,
                    buildDailyLogFileName(dateKey, part),
                );
                try {
                    size = fs.statSync(fullPath).size;
                } catch {
                    size = 0;
                }
                if (size >= this.maxFileBytes) {
                    if (part + 1 < this.maxPartsPerDay) {
                        part += 1;
                        size = 0;
                    } else {
                        capped = true;
                    }
                }
            }
        } catch {
            // start at part 0
        }

        state = { part, size, capped };
        this.activeParts.set(dateKey, state);
        return state;
    }

    async flush() {
        if (this.flushTimer) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
        }
        if (this.flushPromise) {
            await this.flushPromise;
            if (this.pendingQueue.length === 0) return;
        }

        const run = async () => {
            while (this.pendingQueue.length > 0) {
                const batch = this.pendingQueue.splice(
                    0,
                    this.pendingQueue.length,
                );
                try {
                    await this.ensureDir();
                    /** @type {Map<string, string[]>} */
                    const byDate = new Map();
                    for (const item of batch) {
                        let lines = byDate.get(item.dateKey);
                        if (!lines) {
                            lines = [];
                            byDate.set(item.dateKey, lines);
                        }
                        lines.push(item.line);
                    }

                    for (const [dateKey, lines] of byDate.entries()) {
                        const state = await this.resolvePartState(dateKey);
                        if (state.capped) continue;

                        let chunk = '';
                        let chunkBytes = 0;
                        const writeChunk = async () => {
                            if (!chunk) return;
                            const filePath = path.join(
                                this.auditDir,
                                buildDailyLogFileName(dateKey, state.part),
                            );
                            await fsp.appendFile(filePath, chunk, 'utf8');
                            state.size += chunkBytes;
                            chunk = '';
                            chunkBytes = 0;
                        };

                        for (const line of lines) {
                            const lineBytes = Buffer.byteLength(line, 'utf8');
                            if (
                                state.size + chunkBytes + lineBytes >
                                    this.maxFileBytes &&
                                state.size + chunkBytes > 0
                            ) {
                                await writeChunk();
                                if (state.part + 1 < this.maxPartsPerDay) {
                                    state.part += 1;
                                    state.size = 0;
                                } else {
                                    state.capped = true;
                                    break;
                                }
                            }
                            chunk += line;
                            chunkBytes += lineBytes;
                        }
                        if (!state.capped) {
                            await writeChunk();
                        }
                    }

                    const todayKey = formatLocalDateKey(this.now());
                    if (this.lastPrunedDateKey !== todayKey) {
                        this.lastPrunedDateKey = todayKey;
                        await this.pruneExpiredAsync(this.now());
                    }
                } catch {
                    // Never allow logging persistence failures to disrupt main runtime
                }
            }
        };

        this.flushPromise = run().finally(() => {
            this.flushPromise = null;
        });
        await this.flushPromise;
    }

    /**
     * Synchronously flush any queued entries (used during graceful app shutdown).
     */
    flushSync() {
        if (this.flushTimer) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
        }
        if (this.pendingQueue.length === 0) return;
        const batch = this.pendingQueue.splice(0, this.pendingQueue.length);
        try {
            this.ensureDirSync();
            /** @type {Map<string, string[]>} */
            const byDate = new Map();
            for (const item of batch) {
                let lines = byDate.get(item.dateKey);
                if (!lines) {
                    lines = [];
                    byDate.set(item.dateKey, lines);
                }
                lines.push(item.line);
            }

            for (const [dateKey, lines] of byDate.entries()) {
                const state = this.resolvePartStateSync(dateKey);
                if (state.capped) continue;
                for (const line of lines) {
                    const lineBytes = Buffer.byteLength(line, 'utf8');
                    if (
                        state.size + lineBytes > this.maxFileBytes &&
                        state.size > 0
                    ) {
                        if (state.part + 1 < this.maxPartsPerDay) {
                            state.part += 1;
                            state.size = 0;
                        } else {
                            state.capped = true;
                            break;
                        }
                    }
                    const filePath = path.join(
                        this.auditDir,
                        buildDailyLogFileName(dateKey, state.part),
                    );
                    fs.appendFileSync(filePath, line, 'utf8');
                    state.size += lineBytes;
                }
            }
        } catch {
            // ignore shutdown persistence errors
        }
    }

    /**
     * Delete daily audit log files older than `retentionDays` (default 7 local calendar days).
     *
     * @param {Date | string | number} [nowDate]
     * @returns {Promise<{ deletedFiles: string[], retentionDays: number }>}
     */
    async pruneExpiredAsync(nowDate = this.now()) {
        const deletedFiles = [];
        try {
            const names = await fsp.readdir(this.auditDir).catch(() => []);
            const expired = selectExpiredLogFiles(
                names,
                nowDate,
                this.retentionDays,
            );
            for (const fileName of expired) {
                try {
                    await fsp.unlink(path.join(this.auditDir, fileName));
                    deletedFiles.push(fileName);
                    const parsed = parseLogFileName(fileName);
                    if (parsed) {
                        this.activeParts.delete(parsed.dateKey);
                    }
                } catch {
                    // ignore file race
                }
            }
        } catch {
            // ignore missing directory
        }
        return { deletedFiles, retentionDays: this.retentionDays };
    }

    /**
     * List available log dates on disk (plus today's pending queue), newest first.
     */
    async listAvailableDates() {
        /** @type {Map<string, { date: string, totalBytes: number, files: number }>} */
        const byDate = new Map();

        const ensureSummary = (dateKey) => {
            let summary = byDate.get(dateKey);
            if (!summary) {
                summary = {
                    date: dateKey,
                    totalBytes: 0,
                    files: 0,
                };
                byDate.set(dateKey, summary);
            }
            return summary;
        };

        const names = await fsp.readdir(this.auditDir).catch(() => []);
        await Promise.all(
            names.map(async (name) => {
                const parsed = parseLogFileName(name);
                if (!parsed) return;
                const st = await fsp
                    .stat(path.join(this.auditDir, name))
                    .catch(() => null);
                if (!st || !st.isFile()) return;
                const summary = ensureSummary(parsed.dateKey);
                summary.totalBytes += st.size;
                summary.files += 1;
            }),
        );

        for (const item of this.pendingQueue) {
            const summary = ensureSummary(item.dateKey);
            summary.totalBytes += Buffer.byteLength(item.line, 'utf8');
        }

        const todayKey = formatLocalDateKey(this.now());
        ensureSummary(todayKey);

        return Array.from(byDate.values()).sort((a, b) =>
            b.date.localeCompare(a.date),
        );
    }

    /**
     * Query persisted and queued logs across a specific local date or recent 7-day rolling window.
     *
     * @param {{
     *   date?: string,
     *   category?: string,
     *   profileId?: string,
     *   relatedProxyId?: string,
     *   proxyId?: string,
     *   actor?: string,
     *   level?: string,
     *   search?: string,
     *   limit?: number,
     * }} [query]
     */
    async queryLogs(query = {}) {
        const todayKey = formatLocalDateKey(this.now());
        const rawDate =
            typeof query.date === 'string' ? query.date.trim() : 'today';
        const isRecentWindow = rawDate === 'recent' || rawDate === 'all';
        const resolvedDate =
            rawDate === 'today' || !rawDate
                ? todayKey
                : isRecentWindow
                  ? 'recent'
                  : normalizeDateKey(rawDate) || todayKey;

        const limit = Math.max(
            1,
            Math.min(
                MAX_QUERY_LIMIT,
                Math.floor(Number(query.limit) || DEFAULT_QUERY_LIMIT),
            ),
        );

        const names = await fsp.readdir(this.auditDir).catch(() => []);
        const matchedFiles = [];
        for (const name of names) {
            const parsed = parseLogFileName(name);
            if (!parsed) continue;
            if (!isRecentWindow && parsed.dateKey !== resolvedDate) continue;
            matchedFiles.push({ name, ...parsed });
        }

        matchedFiles.sort((a, b) => {
            if (a.dateKey !== b.dateKey) {
                return a.dateKey.localeCompare(b.dateKey);
            }
            if (a.part !== b.part) {
                return a.part - b.part;
            }
            return a.prefix.localeCompare(b.prefix);
        });

        /** @type {Array<Record<string, any>>} */
        const loaded = [];
        /** @type {Set<string>} */
        const seenIds = new Set();

        for (const fileMeta of matchedFiles) {
            const fullPath = path.join(this.auditDir, fileMeta.name);
            const raw = await fsp.readFile(fullPath, 'utf8').catch(() => '');
            if (!raw) continue;
            const lines = raw.split(/\r?\n/);
            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                try {
                    const parsed = JSON.parse(trimmed);
                    if (
                        parsed &&
                        typeof parsed === 'object' &&
                        typeof parsed.id === 'string' &&
                        !seenIds.has(parsed.id)
                    ) {
                        seenIds.add(parsed.id);
                        loaded.push(parsed);
                    }
                } catch {
                    // skip partial or corrupted line safely
                }
            }
        }

        for (const item of this.pendingQueue) {
            if (!isRecentWindow && item.dateKey !== resolvedDate) continue;
            if (!seenIds.has(item.entry.id)) {
                seenIds.add(item.entry.id);
                loaded.push(item.entry);
            }
        }

        const filtered = filterAuditLogEntries(loaded, {
            category: query.category,
            profileId: query.profileId,
            relatedProxyId: query.relatedProxyId,
            proxyId: query.proxyId,
            actor: query.actor,
            level: query.level,
            search: query.search,
        });

        filtered.sort((a, b) => {
            const ta = String(a.time || '');
            const tb = String(b.time || '');
            return ta.localeCompare(tb);
        });

        const totalMatched = filtered.length;
        const truncated = totalMatched > limit;
        const entries = truncated
            ? filtered.slice(totalMatched - limit)
            : filtered;

        return {
            entries,
            totalMatched,
            truncated,
            date: resolvedDate,
            today: todayKey,
            retentionDays: this.retentionDays,
        };
    }
}
