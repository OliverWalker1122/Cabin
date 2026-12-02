import { randomUUID } from 'node:crypto';
import { formatLogData } from '../domain/auditLogPolicy.js';

const MAX_ENTRIES = 1000;

/**
 * Keep only sanitized logs from this application session; optionally mirror into AuditLogService.
 *
 * @param {{
 *   limit?: number,
 *   onEntry?: ((entry: { id: string, time: string, level: string, message: string }) => void) | null,
 * }} [options]
 */
export function createApplicationLogBuffer({
    limit = MAX_ENTRIES,
    onEntry = null,
} = {}) {
    const capacity = Number.isFinite(limit)
        ? Math.max(1, Math.min(MAX_ENTRIES, Math.floor(limit)))
        : MAX_ENTRIES;
    let entries = [];
    const attachments = new WeakMap();

    function attach(logger) {
        const existing = attachments.get(logger);
        if (existing) return existing;
        if (!logger || !logger.transports)
            throw new Error('后台日志记录器不可用');
        const transportName = `applicationLogBuffer-${randomUUID()}`;
        const transport = (message) => {
            try {
                const messageTime = message.date;
                const entry = {
                    id: randomUUID(),
                    time:
                        messageTime instanceof Date &&
                        Number.isFinite(messageTime.getTime())
                            ? messageTime.toISOString()
                            : new Date().toISOString(),
                    level: ['error', 'warn', 'info'].includes(message.level)
                        ? message.level
                        : 'debug',
                    message: formatLogData(message.data),
                };
                entries.push(entry);
                if (entries.length > capacity)
                    entries.splice(0, entries.length - capacity);
                if (typeof onEntry === 'function') {
                    try {
                        onEntry(entry);
                    } catch {
                        // never allow audit mirror errors to disrupt logging
                    }
                }
            } catch {
                // The log viewer must never cause or recursively log a failure
                // in the existing application/file/console logging pipeline.
            }
        };
        transport.level = 'silly';
        transport.transforms = [];
        logger.transports[transportName] = transport;
        const detach = () => {
            if (logger.transports[transportName] === transport)
                delete logger.transports[transportName];
            attachments.delete(logger);
        };
        attachments.set(logger, detach);
        return detach;
    }

    return {
        attach,
        getLogs: () => entries.map((entry) => ({ ...entry })),
        clearLogs: () => {
            entries = [];
        },
    };
}
