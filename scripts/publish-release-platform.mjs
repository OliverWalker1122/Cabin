import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { extractChangelogSection, formatGitHubReleaseNotes } from './extract-release-notes.mjs';

const extensions = { windows: ['exe'], linux: ['AppImage', 'deb'], macos: ['dmg', 'zip'] };
const statusStart = '<!-- cabin-platform-status:start -->';
const statusEnd = '<!-- cabin-platform-status:end -->';
const normalizeName = name => name.replace(/\s+/g, '.');
const isInstaller = name => /^cabin[._-].*\.(exe|AppImage|deb|dmg|zip)$/i.test(name);

export function validateArtifactNames(names, version, platform) {
    if (!/^\d+\.\d+\.\d+$/.test(version) || !Object.hasOwn(extensions, platform)) {
        throw new Error('Invalid release version or platform');
    }
    const expected = extensions[platform];
    const escapedVersion = version.replace(/\./g, '\\.');
    const pattern = new RegExp(`^cabin[._-](?:setup[._-])?${escapedVersion}(?:[._-][a-z0-9_-]+)?\\.(${expected.join('|')})$`, 'i');
    const normalized = names.map(name => {
        if (/[\\/\r\n#]/.test(name) || !pattern.test(normalizeName(name))) {
            throw new Error('Unexpected file in platform artifact');
        }
        return normalizeName(name);
    });
    if (normalized.length !== expected.length || new Set(normalized).size !== normalized.length ||
        expected.some(ext => normalized.filter(name => name.toLowerCase().endsWith(`.${ext.toLowerCase()}`)).length !== 1)) {
        throw new Error('Platform artifact is incomplete or contains duplicate installers');
    }
    return normalized;
}

export function mergeReleaseChecksums(existingAssets, existingSums, currentEntries) {
    const known = new Map();
    for (const line of existingSums.split(/\r?\n/).filter(Boolean)) {
        const match = line.match(/^([a-f0-9]{64}) {2}([^\r\n\\/]+)$/i);
        if (!match || known.has(match[2])) throw new Error('Invalid existing release checksum manifest');
        known.set(match[2], match[1].toLowerCase());
    }
    const merged = new Map();
    for (const asset of existingAssets.filter(asset => isInstaller(asset.name))) {
        const apiDigest = /^sha256:([a-f0-9]{64})$/i.exec(asset.digest || '')?.[1]?.toLowerCase();
        const previous = known.get(asset.name);
        if (apiDigest && previous && apiDigest !== previous) throw new Error('Existing asset checksum mismatch');
        const digest = apiDigest || previous;
        if (!digest) throw new Error('Existing installer has no verifiable checksum');
        merged.set(asset.name, digest);
    }
    for (const { name, digest } of currentEntries) {
        if (!isInstaller(name) || /[\r\n\\/]/.test(name) || !/^[a-f0-9]{64}$/.test(digest)) {
            throw new Error('Invalid installer checksum entry');
        }
        if (merged.has(name) && merged.get(name) !== digest) {
            throw new Error('Refusing to replace an already published installer with different bytes');
        }
        merged.set(name, digest);
    }
    return [...merged].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([name, digest]) => `${digest}  ${name}`).join('\n') + '\n';
}

export function updatePlatformNotes(body, names) {
    const rows = Object.entries(extensions).map(([platform, suffixes]) => {
        const available = suffixes.every(ext => names.some(name => name.toLowerCase().endsWith(`.${ext.toLowerCase()}`)));
        const label = { windows: 'Windows x64', linux: 'Linux x64', macos: 'macOS Apple Silicon' }[platform];
        if (platform === 'macos') {
            const status = available
                ? '已发布，仅构建与架构校验，未做实机运行验收 / Published with build and architecture checks only; no native GUI acceptance'
                : '待构建与架构校验通过后补发 / Awaiting build and architecture checks';
            return `| ${label} | ${status} |`;
        }
        return `| ${label} | ${available ? '已发布 / Published' : '待构建与原生 GUI 验收通过后补发 / Awaiting build and native GUI verification'} |`;
    });
    const start = body.indexOf(statusStart);
    const end = body.indexOf(statusEnd);
    if ((start === -1) !== (end === -1) || (start !== -1 && end < start)) {
        throw new Error('Invalid platform status section');
    }
    const rest = start === -1 ? body : body.slice(0, start) + body.slice(end + statusEnd.length);
    return [statusStart, '### 平台发布状态 / Platform availability', '', '| 平台 / Platform | 状态 / Status |', '| --- | --- |', ...rows,
        '', '各平台独立发布；暂缺的平台不会阻止其他平台下载。 / Platforms publish independently; unavailable platforms do not block other downloads.',
        statusEnd, '', rest.trim(), ''].join('\n');
}

function gh(args) {
    try {
        return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024 });
    } catch (error) {
        // Do not forward command lines, headers, or raw authenticated tool output.
        const operation = args[0] === 'release' ? `release ${args[1]}` : args[0];
        const failure = new Error(`GitHub ${operation} command failed (exit ${error.status ?? 'unknown'})`);
        failure.notFound = /HTTP 404|^release not found\s*$/m.test(String(error.stderr || ''));
        throw failure;
    }
}

function getRelease(repo, tag, runGh) {
    // The tag endpoint omits drafts. Let gh locate the draft, then fetch its
    // REST representation by numeric ID to retain asset SHA-256 digests.
    const { databaseId } = JSON.parse(runGh(['release', 'view', tag, '--repo', repo, '--json', 'databaseId']));
    if (!Number.isSafeInteger(databaseId) || databaseId <= 0) throw new Error('Invalid release ID');
    try {
        return JSON.parse(runGh(['api', `repos/${repo}/releases/${databaseId}`]));
    } catch (error) {
        // Once a release was located, a metadata failure must not create a
        // second draft with the same tag.
        error.notFound = false;
        throw error;
    }
}

async function sha256(file) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
}

export async function publishPlatform({ repo, tag, platform, directory }, runGh = gh) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error('Invalid repository or release tag');
    const version = tag.slice(1);
    const files = await fs.readdir(directory, { withFileTypes: true });
    if (files.some(file => !file.isFile())) throw new Error('Platform artifact must contain only regular files');
    const names = validateArtifactNames(files.map(file => file.name), version, platform);
    const entries = await Promise.all(files.map(async (file, index) => ({ name: names[index], digest: await sha256(path.join(directory, file.name)) })));
    const parent = await fs.realpath(os.tmpdir());
    const temporary = await fs.mkdtemp(path.join(parent, 'cabin-release-'));
    try {
        let release;
        try {
            release = getRelease(repo, tag, runGh);
        } catch (error) {
            if (!error.notFound) throw error;
            const changelog = await fs.readFile('CHANGELOG.md', 'utf8');
            const section = extractChangelogSection(changelog, version);
            if (!section) throw new Error('Release notes are missing');
            release = { assets: [], body: formatGitHubReleaseNotes(section, { repoUrl: `https://github.com/${repo}` }) };
        }
        let existingSums = '';
        if (release.assets.some(asset => asset.name === 'SHA256SUMS.txt')) {
            runGh(['release', 'download', tag, '--repo', repo, '--pattern', 'SHA256SUMS.txt', '--dir', temporary]);
            existingSums = await fs.readFile(path.join(temporary, 'SHA256SUMS.txt'), 'utf8');
        }
        const sums = mergeReleaseChecksums(release.assets, existingSums, entries);
        const allNames = [...new Set([...release.assets.filter(asset => isInstaller(asset.name)).map(asset => asset.name), ...names])];
        const notes = updatePlatformNotes(release.body || '', allNames);
        const notesPath = path.join(temporary, 'notes.md');
        await fs.writeFile(notesPath, notes);
        if (!release.id) {
            runGh(['release', 'create', tag, '--repo', repo, '--verify-tag', '--draft', '--title', `Cabin ${tag}`, '--notes-file', notesPath]);
        }
        for (let index = 0; index < files.length; index++) {
            if (release.assets.some(asset => asset.name === names[index])) continue;
            const destination = path.join(temporary, names[index]);
            await fs.copyFile(path.join(directory, files[index].name), destination);
            runGh(['release', 'upload', tag, destination, '--repo', repo]);
        }
        const sumsPath = path.join(temporary, 'SHA256SUMS.txt');
        await fs.writeFile(sumsPath, sums);
        runGh(['release', 'upload', tag, sumsPath, '--repo', repo, '--clobber']);
        const uploaded = getRelease(repo, tag, runGh);
        for (const entry of entries) {
            const asset = uploaded.assets.find(asset => asset.name === entry.name);
            if (!asset || asset.size <= 0 || (asset.digest && asset.digest !== `sha256:${entry.digest}`)) {
                throw new Error('Uploaded installer verification failed');
            }
        }
        const verification = path.join(temporary, 'verification');
        await fs.mkdir(verification);
        runGh(['release', 'download', tag, '--repo', repo, '--pattern', 'SHA256SUMS.txt', '--dir', verification]);
        if (await fs.readFile(path.join(verification, 'SHA256SUMS.txt'), 'utf8') !== sums) throw new Error('Uploaded manifest verification failed');
        runGh(['release', 'edit', tag, '--repo', repo, '--draft=false', '--notes-file', notesPath]);
        console.log(`Published ${platform} for ${tag}: ${names.join(', ')}`);
    } finally {
        if (path.dirname(temporary) === parent && path.basename(temporary).startsWith('cabin-release-')) {
            await fs.rm(temporary, { recursive: true, force: true });
        }
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('Release uploads must run in GitHub Actions');
    const [repo, tag, platform, directory, ...extra] = process.argv.slice(2);
    if (extra.length || !directory) throw new Error('Usage: node scripts/publish-release-platform.mjs <owner/repo> <tag> <platform> <artifact-directory>');
    publishPlatform({ repo, tag, platform, directory }).catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
