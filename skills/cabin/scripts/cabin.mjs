#!/usr/bin/env node
// Standalone Skill entry point. The desktop owns all browser/API credentials.
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const offline = {
    ok: false,
    error: {
        code: 'OFFLINE',
        hint: 'Open Cabin on this computer and enable AI access. Use the same OS account.',
    },
};

const interrupted = {
    ok: false,
    error: {
        code: 'ACCESS_CANCELLED',
        hint: 'The connection ended without a receipt. Check Cabin. Never repeat an uncertain action.',
    },
};

export async function desktopCommand(args, { cwd = process.cwd(), home = os.homedir() } = {}) {
    const root = path.join(home, '.cabin', 'bridge-v1');
    const id = randomUUID();
    const ticket = path.join(root, id);
    let socket,
        created = false;
    try {
        const dir = await fs.lstat(root);
        if (
            !dir.isDirectory() ||
            (process.getuid && (dir.uid !== process.getuid() || dir.mode & 0o077))
        )
            return offline;
        const address = await fs.readFile(path.join(root, 'address'), 'utf8');
        if (!/^[a-f0-9]{32}$/.test(address)) return offline;
        const endpoint =
            process.platform === 'win32'
                ? '\\\\.\\pipe\\cabin-' + address
                : path.join(root, address);
        const message = JSON.stringify({
            id,
            args,
            project: await fs.realpath(cwd),
            nonce: randomUUID(),
        });
        if (Buffer.byteLength(message) > 32768)
            return { ok: false, error: { code: 'INVALID_INPUT' } };
        // Prove write access to this login's private runtime directory. No bearer
        // token, command arguments or browser data are written to the ticket.
        await fs.writeFile(ticket, createHash('sha256').update(message).digest('hex'), {
            mode: 0o600,
            flag: 'wx',
        });
        created = true;
        return await new Promise((resolve) => {
            let failure = offline;
            socket = net.createConnection(endpoint, () => {
                failure = interrupted;
                socket.write(message + '\n');
            });
            let data = '';
            socket.setEncoding('utf8');
            socket.setTimeout(150000, () => socket.destroy());
            socket.on('data', (chunk) => {
                data += chunk;
                if (data.length > 1024 * 1024) socket.destroy();
                else if (data.includes('\n')) {
                    try {
                        resolve(JSON.parse(data));
                    } catch {
                        resolve(failure);
                    }
                }
            });
            socket.once('error', () => resolve(failure));
            socket.once('close', () => resolve(failure));
        });
    } catch {
        return offline;
    } finally {
        socket?.destroy();
        if (created) await fs.unlink(ticket).catch(() => {});
    }
}

if (
    import.meta.url.endsWith('/scripts/cabin.mjs') &&
    process.argv[1] &&
    pathToFileURL(await fs.realpath(process.argv[1])).href === import.meta.url
) {
    const result = await desktopCommand(process.argv.slice(2));
    console.log(JSON.stringify(result));
    process.exitCode = result.ok ? 0 : 1;
}
