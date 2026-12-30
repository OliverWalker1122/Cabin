import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { isPathInsideOrSame, isSameDirectory } from '../domain/storagePathPolicy.js';

export async function computeFileSha256(filename) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(filename, { highWaterMark: 1024 * 1024 })) {
        hash.update(chunk);
    }
    return hash.digest('hex');
}

// The trusted digest lives in the application, never in the user-writable
// installation record. Include names and links as well as file contents so
// that an added library is just as visible as a replaced one.
export async function inspectKernelTree(root, entry) {
    const base = await fs.realpath(root);
    if ((await fs.lstat(root)).isSymbolicLink() || !isSameDirectory(base, root)) {
        throw new Error('内核目录不能重定向到其他位置');
    }
    const rows = [];
    let sizeBytes = 0;
    let executableSha256;
    async function visit(directory, prefix) {
        const entries = await fs.readdir(directory, { withFileTypes: true });
        for (const item of entries) {
            const name = item.name;
            if (/^(?:\.env|credentials|auth\.json$|id_(?:rsa|dsa|ecdsa|ed25519)$)|\.(?:key|pem)$/i.test(name) ||
                /[\\:\p{Cc}]/u.test(name)) {
                throw new Error('内核目录含不支持的文件');
            }
            const fullPath = path.join(directory, name);
            const relative = prefix + name;
            if (item.isDirectory()) {
                await visit(fullPath, relative + '/');
            } else if (item.isSymbolicLink()) {
                const target = await fs.readlink(fullPath);
                if (path.isAbsolute(target) ||
                    !isPathInsideOrSame(base, path.resolve(directory, target)) ||
                    !isPathInsideOrSame(base, await fs.realpath(fullPath))) {
                    throw new Error('内核文件链接超出安装目录');
                }
                rows.push([relative, 'link', target]);
            } else if (item.isFile()) {
                const stat = await fs.stat(fullPath);
                const digest = await computeFileSha256(fullPath);
                if (relative === entry) executableSha256 = digest;
                sizeBytes += stat.size;
                rows.push([relative, 'file', stat.size, digest]);
            } else {
                throw new Error('内核目录含非常规文件');
            }
        }
    }
    await visit(base, '');
    if (!executableSha256) throw new Error('内核缺少预期的可执行文件');
    rows.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    const treeSha256 = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    return { treeSha256, executableSha256, sizeBytes, files: rows.length };
}

export function getKernelRoot(executablePath, entry) {
    if (!path.isAbsolute(executablePath) || !entry ||
        entry.split('/').some((part) => !part || part === '.' || part === '..' || /[\\:]/.test(part))) {
        throw new Error('内核入口路径无效');
    }
    const root = entry.split('/').reduce((dir) => path.dirname(dir), executablePath);
    if (!isSameDirectory(path.join(root, entry), executablePath)) {
        throw new Error('内核入口与受控清单不符');
    }
    return root;
}

export async function verifyKernelTree(executablePath, release) {
    const root = getKernelRoot(executablePath, release.entry);
    // Reject unrecognized binaries before scanning any surrounding directory.
    if (!release.treeSha256 || !release.executableSha256 ||
        !(await fs.lstat(executablePath)).isFile() ||
        await computeFileSha256(executablePath) !== release.executableSha256) {
        throw new Error('内核主程序校验失败，请恢复原版本');
    }
    const evidence = await inspectKernelTree(root, release.entry);
    if (evidence.executableSha256 !== release.executableSha256 ||
        evidence.treeSha256 !== release.treeSha256) {
        throw new Error('内核文件清单校验失败，请恢复原版本');
    }
    return evidence;
}
