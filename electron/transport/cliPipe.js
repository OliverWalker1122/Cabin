import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { isProfileId } from '../drivers/profileDirectory.js';

async function privateDirectory(dir) {
    await fs.mkdir(dir, { mode: 0o700 }).catch((e) => {
        if (e.code !== 'EEXIST') throw e;
    });
    const stat = await fs.lstat(dir);
    if (
        !stat.isDirectory() ||
        (process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077))
    )
        throw new Error('Unsafe CLI directory');
}

// The pipe accepts one bounded command. A caller needs access to the same
// OS account's directory as well as the pipe. A client label alone proves nothing.
export async function listenCli({ home = os.homedir(), command }) {
    const base = path.join(home, '.cabin');
    const root = path.join(base, 'bridge-v1');
    await privateDirectory(base);
    await privateDirectory(root);
    const address = randomBytes(16).toString('hex');
    const endpoint =
        process.platform === 'win32' ? '\\\\.\\pipe\\cabin-' + address : path.join(root, address);
    const marker = path.join(root, 'address');
    const sockets = new Set();
    let closed = false;
    const server = net.createServer((socket) => {
        sockets.add(socket);
        socket.on('error', () => socket.destroy());
        socket.on('close', () => sockets.delete(socket));
        socket.setTimeout(155000, () => socket.destroy());
        socket.setEncoding('utf8');
        let data = '';
        const receive = async (chunk) => {
            data += chunk;
            if (data.length > 32769) return socket.destroy();
            if (!data.includes('\n')) return;
            socket.off('data', receive);
            socket.once('data', () => socket.destroy());
            try {
                if (!data.endsWith('\n')) throw new Error();
                const raw = data.slice(0, -1);
                const request = JSON.parse(raw);
                if (!isProfileId(request.id) || !isProfileId(request.nonce)) throw new Error();
                const file = path.join(root, request.id);
                const stat = await fs.lstat(file);
                if (
                    !stat.isFile() ||
                    stat.size !== 64 ||
                    Date.now() - stat.mtimeMs > 15000 ||
                    (process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077))
                )
                    throw new Error();
                if (
                    (await fs.readFile(file, 'utf8')) !==
                    createHash('sha256').update(raw).digest('hex')
                )
                    throw new Error();
                await fs.unlink(file);
                if (closed || socket.destroyed) return;
                const result = await command(request, () => !closed && !socket.destroyed);
                if (!closed) socket.end(JSON.stringify(result) + '\n');
            } catch {
                socket.destroy();
            }
        };
        socket.on('data', receive);
    });
    server.maxConnections = 24;
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(endpoint, resolve);
    });
    const close = () => {
        if (closed) return;
        closed = true;
        for (const socket of sockets) socket.destroy();
        server.close();
    };
    server.on('error', close);
    try {
        const temp = path.join(root, address + '.tmp');
        await fs.writeFile(temp, address, { flag: 'wx', mode: 0o600 });
        await fs.rename(temp, marker);
    } catch (err) {
        close();
        throw err;
    }
    return close;
}
