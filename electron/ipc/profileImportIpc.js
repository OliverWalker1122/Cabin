import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { lstat, open } from 'node:fs/promises';
import { setImmediate as yieldToDesktop } from 'node:timers/promises';
import { isMainFrame } from './mainFrame.js';
import { normalizeImportName, parseProfileImport } from '../domain/profileImport.js';

const LIMIT = 4 * 1024 * 1024;
const MAX_AGE = 10 * 60_000;

async function readTable(file) {
    const name = path.basename(file);
    if (
        !/\.(csv|tsv|json)$/i.test(name) ||
        /^(?:\.env|auth\.json$|credentials|.*\.(?:key|pem)\.)/i.test(name) ||
        !path.isAbsolute(file) ||
        /^[/\\]{2}/.test(file)
    )
        throw new Error('invalid_file');
    const stat = await lstat(file);
    if (!stat.isFile()) throw new Error('invalid_file');
    if (stat.size > LIMIT) throw new Error('too_many');
    const handle = await open(file, 'r');
    try {
        const data = Buffer.alloc(stat.size + 1);
        let offset = 0;
        while (offset < data.length) {
            const { bytesRead } = await handle.read(data, offset, data.length - offset);
            if (!bytesRead) break;
            offset += bytesRead;
        }
        if (offset !== stat.size) throw new Error('invalid_file');
        return new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, offset));
    } finally {
        await handle.close();
    }
}

function usableProxy(proxy) {
    return (
        !proxy.isBuiltin &&
        proxy.mode !== 'direct' &&
        proxy.subscriptionState !== 'pending' &&
        proxy.subscriptionState !== 'missing'
    );
}

const failure = (code) => ({ ok: false, code });

// Only local file selection can create a one-use, document-bound ticket.
// Applying a preview can select rows and existing proxies, never supply file
// paths, profile metadata, fingerprints, URLs or arbitrary proxy configuration.
export function registerProfileImportIpc({
    ipcMain,
    dialog,
    getMainWindow,
    rendererUrl,
    environmentService,
    proxyService,
    now = Date.now,
}) {
    let preview;
    let busy = false;
    let timer;
    function clear() {
        clearTimeout(timer);
        preview = undefined;
    }
    function allowed(event) {
        const win = getMainWindow();
        return isMainFrame(event, win, rendererUrl) && win.isVisible() && win.isFocused();
    }
    async function existingNames() {
        const profiles = await environmentService.getAllEnvironments();
        return new Set(profiles.map((p) => normalizeImportName(p.name)));
    }

    ipcMain.handle('profiles:choose-import', async (event) => {
        if (busy || !allowed(event)) return failure('unavailable');
        busy = true;
        clear();
        try {
            const owner = event.senderFrame;
            const choice = await dialog.showOpenDialog(getMainWindow(), {
                properties: ['openFile'],
                filters: [{ name: 'CSV, TSV, JSON', extensions: ['csv', 'tsv', 'json'] }],
            });
            if (choice.canceled || choice.filePaths.length !== 1) return failure('cancelled');
            if (!isMainFrame(event, getMainWindow(), rendererUrl)) return failure('unavailable');
            const table = parseProfileImport(await readTable(choice.filePaths[0]));
            const existing = await existingNames();
            if (!isMainFrame(event, getMainWindow(), rendererUrl) || event.senderFrame !== owner)
                return failure('unavailable');
            for (const row of table.rows) {
                if (!row.issue && existing.has(normalizeImportName(row.name)))
                    row.issue = 'existing';
            }
            const ticket = randomUUID();
            preview = {
                owner,
                ticket,
                expires: now() + MAX_AGE,
                byRow: new Map(table.rows.map((item) => [item.row, item])),
            };
            timer = setTimeout(clear, MAX_AGE);
            timer.unref();
            return { ok: true, ticket, ...table };
        } catch (err) {
            return failure(
                ['too_many', 'missing_columns'].includes(err?.message)
                    ? err.message
                    : 'invalid_file',
            );
        } finally {
            busy = false;
        }
    });
    ipcMain.handle('profiles:cancel-import', (event, ticket) => {
        if (
            isMainFrame(event, getMainWindow(), rendererUrl) &&
            preview &&
            preview.owner === event.senderFrame &&
            preview.ticket === ticket
        )
            clear();
    });
    ipcMain.handle('profiles:apply-import', async (event, ticket, selection) => {
        if (busy || !allowed(event)) return failure('unavailable');
        if (
            !preview ||
            preview.ticket !== ticket ||
            preview.owner !== event.senderFrame ||
            preview.expires <= now()
        )
            return failure('expired');
        const { byRow } = preview;
        clear();
        if (
            !Array.isArray(selection) ||
            !selection.length ||
            selection.length > byRow.size ||
            selection.some(
                (item) =>
                    !Number.isSafeInteger(item?.row) ||
                    !byRow.has(item.row) ||
                    (item.proxyId != null && typeof item.proxyId !== 'string'),
            ) ||
            new Set(selection.map((item) => item.row)).size !== selection.length
        )
            return failure('invalid_file');
        busy = true;
        try {
            const existing = await existingNames();
            const liveProxies = () =>
                new Set(
                    proxyService
                        .list()
                        .filter(usableProxy)
                        .map((p) => p.id),
                );
            let proxies = liveProxies();
            const result = { ok: true, created: 0, skipped: [] };
            for (const [index, { row, proxyId }] of selection.entries()) {
                // SQLite inserts are synchronous. Give the desktop a turn and
                // recheck any changes made by the user or subscription service.
                if (index > 0 && index % 20 === 0) {
                    await yieldToDesktop();
                    try {
                        for (const name of await existingNames()) existing.add(name);
                        proxies = liveProxies();
                    } catch {
                        for (const rest of selection.slice(index)) {
                            result.skipped.push({ row: rest.row, reason: 'failed' });
                        }
                        break;
                    }
                }
                const item = byRow.get(row);
                const normalized = normalizeImportName(item.name);
                const skip = (reason) => result.skipped.push({ row, reason });
                if (!isMainFrame(event, getMainWindow(), rendererUrl)) skip('failed');
                else if (item.issue === 'existing' || existing.has(normalized)) skip('existing');
                else if (item.issue || !normalized) skip('invalid');
                else if (proxyId ? !proxies.has(proxyId) : item.requiresProxy) skip('proxy');
                else {
                    try {
                        await environmentService.createEnvironment(
                            item.name,
                            item.groupName,
                            item.notes,
                            {
                                tags: item.tags,
                                proxyId: proxyId || undefined,
                            },
                        );
                        existing.add(normalized);
                        result.created++;
                    } catch {
                        skip('failed');
                    }
                }
            }
            return result;
        } catch {
            return failure('unavailable');
        } finally {
            busy = false;
        }
    });
    return clear;
}
