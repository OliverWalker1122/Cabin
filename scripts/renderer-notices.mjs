import fs from 'node:fs';
import path from 'node:path';

// Vite has already included these dependencies in the renderer. Keep attribution
// with the assets without shipping another copy of every React component and icon.
export function rendererNotices() {
    return {
        name: 'cabin-renderer-notices',
        apply: 'build',
        generateBundle(_options, bundle) {
            const roots = new Set();
            for (const chunk of Object.values(bundle)) {
                if (chunk.type !== 'chunk') continue;
                for (const id of Object.keys(chunk.modules)) {
                    const normalized = id.replaceAll('\\', '/');
                    const match = normalized.match(
                        /^([^\0]*\/node_modules\/(?:@[\w.-]+\/)?[\w.-]+)\//,
                    );
                    if (match && path.isAbsolute(match[1])) roots.add(match[1]);
                }
            }
            const groups = new Map();
            for (const root of [...roots].sort()) {
                const manifest = JSON.parse(
                    fs.readFileSync(path.join(root, 'package.json'), 'utf8'),
                );
                const license = fs
                    .readdirSync(root)
                    .find((name) => /^licen[sc]e(\.(txt|md))?$/i.test(name));
                const notice = license
                    ? fs.readFileSync(path.join(root, license), 'utf8').replaceAll('\r', '').trim()
                    : 'License: ' + (manifest.license || 'See package metadata');
                const names = groups.get(notice) ?? [];
                names.push(manifest.name + ' ' + manifest.version);
                groups.set(notice, names);
            }
            const source = [...groups]
                .map(([notice, names]) => names.join('\n') + '\n\n' + notice)
                .join('\n\n----------------------------------------\n\n');
            this.emitFile({
                type: 'asset',
                fileName: 'renderer-notices.txt',
                source: source + '\n',
            });
        },
    };
}
