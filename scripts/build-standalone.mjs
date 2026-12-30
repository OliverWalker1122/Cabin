import { build } from 'esbuild';
import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { CABIN_SKILL_FILES } from '../electron/drivers/installSkill.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const dest = path.join(root, 'dist', 'standalone');
const target = path.join(dest, 'cli', 'cabin.mjs');
const { version, license } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
await build({
    entryPoints: [path.join(root, 'cli', 'cabin.mjs')],
    outfile: target,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    bundle: true,
    banner: {
        js: "import { createRequire as createNodeRequire } from 'node:module'; const require = createNodeRequire(import.meta.url);",
    },
    legalComments: 'eof',
    charset: 'utf8',
    logLevel: 'error',
});
await chmod(target, 0o755);
const files = [
    'LICENSE',
    ...CABIN_SKILL_FILES.map((name) => 'skills/cabin/' + name),
    'scripts/cabin-lab.mjs',
];
for (const name of files) {
    await mkdir(path.join(dest, path.dirname(name)), { recursive: true });
    await copyFile(path.join(root, name), path.join(dest, name));
}
await copyFile(path.join(root, 'node_modules', 'ws', 'LICENSE'), path.join(dest, 'LICENSE-ws'));
await copyFile(path.join(root, 'docs', 'standalone.md'), path.join(dest, 'README.md'));
await writeFile(
    path.join(dest, 'package.json'),
    JSON.stringify(
        {
            name: 'cabin-local-cli',
            version,
            license,
            type: 'module',
            private: true,
            bin: { cabin: 'cli/cabin.mjs' },
            scripts: { 'demo:lab': 'node scripts/cabin-lab.mjs' },
            engines: { node: '>=22.16' },
        },
        null,
        2,
    ) + '\n',
);
console.log('Built standalone Cabin CLI and Linux service in dist/standalone');
