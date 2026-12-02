/**
 * Unified Audit & Diagnostics Log Service (Layer 2: Zero Electron Dependency).
 *
 * Coordinates Cabin's single chronological daily audit timeline (`cabin-YYYY-MM-DD.jsonl`),
 * keeps a live in-memory ring buffer for instant UI polling, and automatically merges
 * a profile's bound managed proxy events when inspecting a single profile timeline.
 */
import {
    DEFAULT_LOG_RETENTION_DAYS,
    filterAuditLogEntries,
    formatLocalDateKey,
    normalizeAuditLogEntry,
} from '../domain/auditLogPolicy.js';

const DEFAULT_MEMORY_LIMIT = 2000;

export class AuditLogService {
    /**
     * @param {{
     *   repository?: any,
     *   memoryLimit?: number,
     *   resolveProfileRelatedProxyId?: ((profileId: string) => string | undefined) | null,
     *   now?: () => Date,
     * }} [options]
     */
    constructor({
        repository = null,
        memoryLimit = DEFAULT_MEMORY_LIMIT,
        resolveProfileRelatedProxyId = null,
        now = () => new Date(),
    } = {}) {
        this.repository = repository || null;
        this.memoryLimit = Math.max(
            50,
            Math.floor(Number(memoryLimit) || DEFAULT_MEMORY_LIMIT),
        );
        this.resolveProfileRelatedProxyId =
            typeof resolveProfileRelatedProxyId === 'function'
                ? resolveProfileRelatedProxyId
                : null;
        this.now = typeof now === 'function' ? now : () => new Date();
        /** @type {Array<Record<string, any>>} */
        this.sessionEntries = [];
    }

    /**
     * Wire a runtime resolver that returns a profile's bound managed proxy ID so
     * querying a profile timeline automatically includes its bound proxy events.
     *
     * @param {((profileId: string) => string | undefined) | null} resolver
     */
    setProfileProxyResolver(resolver) {
        this.resolveProfileRelatedProxyId =
            typeof resolver === 'function' ? resolver : null;
    }

    /**
     * Record a structured, sanitized audit log entry into both live memory and
     * persistent 7-day rolling daily JSONL storage. Never throws.
     *
     * @param {Record<string, any>} input
     */
    record(input) {
        try {
            const entry = normalizeAuditLogEntry(input);
            this.sessionEntries.push(entry);
            if (this.sessionEntries.length > this.memoryLimit) {
                this.sessionEntries.splice(
                    0,
                    this.sessionEntries.length - this.memoryLimit,
                );
            }
            if (this.repository && typeof this.repository.append === 'function') {
                this.repository.append(entry);
            }
            return entry;
        } catch {
            return null;
        }
    }

    recordApp(level, action, message, meta = {}) {
        return this.record({
            ...meta,
            level,
            category: 'app',
            actor: meta.actor || 'system',
            action,
            message,
        });
    }

    recordProfile(level, action, message, meta = {}) {
        return this.record({
            ...meta,
            level,
            category: 'profile',
            actor: meta.actor || 'manual',
            action,
            message,
        });
    }

    recordAutomation(level, action, message, meta = {}) {
        return this.record({
            ...meta,
            level,
            category: 'automation',
            actor: meta.actor || 'cdp',
            action,
            message,
        });
    }

    recordProxy(level, action, message, meta = {}) {
        return this.record({
            ...meta,
            level,
            category: 'proxy',
            actor: meta.actor || 'system',
            action,
            message,
        });
    }

    resolveEnrichedFilters(query = {}) {
        const enriched = { ...query };
        if (
            typeof enriched.profileId === 'string' &&
            enriched.profileId.trim() &&
            enriched.profileId !== 'all' &&
            !enriched.relatedProxyId &&
            enriched.includeBoundProxy !== false &&
            this.resolveProfileRelatedProxyId
        ) {
            try {
                const boundProxyId = this.resolveProfileRelatedProxyId(
                    enriched.profileId.trim(),
                );
                if (typeof boundProxyId === 'string' && boundProxyId.trim()) {
                    enriched.relatedProxyId = boundProxyId.trim();
                }
            } catch {
                // ignore resolver error
            }
        }
        return enriched;
    }

    /**
     * Return in-memory entries from this application session (optionally filtered).
     *
     * @param {Record<string, any>} [filters]
     */
    getSessionEntries(filters = {}) {
        const filtered = filterAuditLogEntries(
            this.sessionEntries,
            this.resolveEnrichedFilters(filters),
        );
        return filtered.map((entry) => ({ ...entry }));
    }

    /**
     * Clear in-memory session view without deleting persisted 7-day audit files.
     */
    clearSessionEntries() {
        this.sessionEntries = [];
    }

    getRetentionDays() {
        return typeof this.repository?.getRetentionDays === 'function'
            ? this.repository.getRetentionDays()
            : DEFAULT_LOG_RETENTION_DAYS;
    }

    getAuditDir() {
        return typeof this.repository?.getAuditDir === 'function'
            ? this.repository.getAuditDir()
            : '';
    }

    getStreamsDir() {
        return this.getAuditDir();
    }

    async listDates() {
        if (
            this.repository &&
            typeof this.repository.listAvailableDates === 'function'
        ) {
            return this.repository.listAvailableDates();
        }
        const today = formatLocalDateKey(this.now());
        return [
            {
                date: today,
                totalBytes: 0,
                files: 0,
            },
        ];
    }

    /**
     * Query either live session buffer (`date === 'session'`) or persisted rolling history.
     *
     * @param {{
     *   date?: string,
     *   category?: string,
     *   profileId?: string,
     *   relatedProxyId?: string,
     *   includeBoundProxy?: boolean,
     *   proxyId?: string,
     *   actor?: string,
     *   level?: string,
     *   search?: string,
     *   limit?: number,
     * }} [query]
     */
    async queryLogs(query = {}) {
        const todayKey = formatLocalDateKey(this.now());
        const requestedDate =
            typeof query.date === 'string' && query.date.trim()
                ? query.date.trim()
                : 'session';
        const enriched = this.resolveEnrichedFilters(query);

        if (requestedDate === 'session' || !this.repository) {
            const limit = Math.max(
                1,
                Math.min(5000, Math.floor(Number(enriched.limit) || 1000)),
            );
            const filtered = filterAuditLogEntries(
                this.sessionEntries,
                enriched,
            );
            const totalMatched = filtered.length;
            const truncated = totalMatched > limit;
            const entries = (
                truncated ? filtered.slice(totalMatched - limit) : filtered
            ).map((entry) => ({ ...entry }));
            return {
                entries,
                totalMatched,
                truncated,
                date: 'session',
                today: todayKey,
                retentionDays: this.getRetentionDays(),
            };
        }

        return this.repository.queryLogs({
            ...enriched,
            date: requestedDate,
        });
    }

    async pruneExpiredAsync(nowDate = this.now()) {
        if (
            this.repository &&
            typeof this.repository.pruneExpiredAsync === 'function'
        ) {
            return this.repository.pruneExpiredAsync(nowDate);
        }
        return { deletedFiles: [], retentionDays: this.getRetentionDays() };
    }

    async flush() {
        if (this.repository && typeof this.repository.flush === 'function') {
            await this.repository.flush();
        }
    }

    flushSync() {
        if (this.repository && typeof this.repository.flushSync === 'function') {
            this.repository.flushSync();
        }
    }
}
