import fs from 'node:fs/promises';
import path from 'node:path';

const roots = new Map([
    ['codex', '.agents'],
    ['claude', '.claude'],
    ['other', ''],
]);

// Share an explicit allowlist with the standalone build and package checks.
// Publish SKILL.md last so clients only discover a complete installation.
export const CABIN_SKILL_FILES = Object.freeze([
    'agents/openai.yaml',
    'scripts/cabin.mjs',
    'references/vault.md',
    'references/mcp.md',
    'references/troubleshooting.md',
    'references/lab.md',
    'SKILL.md',
]);

export async function installProjectSkill(project, client, skillsRoot) {
    if (!roots.has(client))
        throw Object.assign(new Error('INVALID_CLIENT'), { code: 'INVALID_CLIENT' });
    let root = await fs.realpath(project);
    for (const segment of [roots.get(client), 'skills'].filter(Boolean)) {
        root = path.join(root, segment);
        try {
            await fs.mkdir(root, { mode: 0o700 });
        } catch (err) {
            if (err.code !== 'EEXIST') throw err;
        }
        if (!(await fs.lstat(root)).isDirectory()) throw new Error('Unsafe install directory');
    }
    const dest = path.join(root, 'cabin');
    const files = await Promise.all(
        CABIN_SKILL_FILES.map(async (name) => ({
            name,
            content: await fs.readFile(path.join(skillsRoot, 'cabin', name)),
        })),
    );
    // A pre-existing skill might be locally edited. Never merge or overwrite it.
    try {
        await fs.mkdir(dest, { mode: 0o700 });
    } catch (err) {
        if (err.code === 'EEXIST')
            throw Object.assign(new Error('SKILL_EXISTS'), { code: 'SKILL_EXISTS' });
        throw err;
    }
    for (const dir of new Set(CABIN_SKILL_FILES.map((name) => path.dirname(name)))) {
        if (dir !== '.') await fs.mkdir(path.join(dest, dir), { mode: 0o700 });
    }
    for (const { name, content } of files) {
        await fs.writeFile(path.join(dest, name), content, {
            flag: 'wx',
            mode: name === 'scripts/cabin.mjs' ? 0o700 : 0o600,
        });
    }
    return { client, installed: true, path: path.relative(await fs.realpath(project), dest) };
}
