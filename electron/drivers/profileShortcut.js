import path from 'node:path';
import fs from 'node:fs/promises';
import { isProfileId } from './profileDirectory.js';

export function shortcutProfile(argv) {
    const ids = argv.filter((arg) => typeof arg === 'string' && arg.startsWith('--cabin-profile='));
    const id = ids[0]?.slice('--cabin-profile='.length);
    return ids.length === 1 && isProfileId(id) ? id : null;
}

function shellWord(text) {
    return "'" + text.replaceAll("'", "'\\''") + "'";
}
function desktopWord(text) {
    return '"' + text.replaceAll('%', '%%').replace(/["\x60$\\]/g, (c) => '\\\\' + c) + '"';
}
export async function createProfileShortcut({
    desktop,
    platform,
    executable,
    project,
    profile,
    writeShortcut,
}) {
    if (!isProfileId(profile?.id) || [executable, project].some((v) => v && /[\r\n"]/.test(v)))
        throw new Error('Invalid target');
    const label = String(profile.name || 'Profile')
        .replace(/[^\p{L}\p{N} _.-]/gu, '_')
        .slice(0, 44)
        .trim();
    const stem = 'Cabin - ' + label + ' - ' + profile.id.slice(0, 8);
    const extensions = { win32: '.lnk', darwin: '.command', linux: '.desktop' };
    if (!Object.hasOwn(extensions, platform)) throw new Error('Unsupported platform');
    const filename = path.join(desktop, stem + extensions[platform]);
    const flag = '--cabin-profile=' + profile.id;
    const command = project ? [executable, project, flag] : [executable, flag];
    if (platform === 'win32') {
        // Reserve the file name exclusively. Electron's "create" overwrites.
        const reserved = await fs.open(filename, 'wx', 0o600);
        await reserved.close();
        try {
            if (
                !writeShortcut(filename, 'create', {
                    target: executable,
                    args: (project ? '"' + project + '" ' : '') + flag,
                    description: stem,
                    icon: executable,
                    iconIndex: 0,
                })
            )
                throw new Error('Shortcut failed');
        } catch (error) {
            if ((await fs.lstat(filename)).size === 0) await fs.unlink(filename);
            throw error;
        }
    } else {
        const source =
            platform === 'linux'
                ? [
                      '[Desktop Entry]',
                      'Type=Application',
                      'Name=' + stem,
                      'Terminal=false',
                      'Exec=' + command.map(desktopWord).join(' '),
                      '',
                  ].join('\n')
                : '#!/bin/sh\nexec ' + command.map(shellWord).join(' ') + '\n';
        await fs.writeFile(filename, source, { mode: 0o700, flag: 'wx' });
    }
}
