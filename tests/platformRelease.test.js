import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    mergeReleaseChecksums,
    publishPlatform,
    updatePlatformNotes,
    validateArtifactNames,
} from '../scripts/publish-release-platform.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');

test('release artifacts require a complete platform and reject unrelated files and versions', () => {
    assert.deepEqual(validateArtifactNames(['Cabin Setup 1.2.3.exe'], '1.2.3', 'windows'), ['Cabin.Setup.1.2.3.exe']);
    assert.throws(() => validateArtifactNames(['Cabin-1.2.3.AppImage'], '1.2.3', 'linux'), /incomplete/);
    assert.throws(() => validateArtifactNames(['Cabin-1.2.2.exe'], '1.2.3', 'windows'), /Unexpected/);
    assert.throws(() => validateArtifactNames(['Cabin-11.2.3.exe'], '1.2.3', 'windows'), /Unexpected/);
    assert.throws(() => validateArtifactNames(['Cabin-1.2.3.exe', 'local.log'], '1.2.3', 'windows'), /Unexpected/);
    assert.throws(() => validateArtifactNames(['../Cabin-1.2.3.exe'], '1.2.3', 'windows'), /Unexpected/);
    assert.throws(() => validateArtifactNames(['Cabin-1.2.3.exe'], '1.2.3', '__proto__'), /Invalid/);
});

test('late platform publication preserves existing checksums and rejects changed installer bytes', () => {
    const name = 'Cabin.Setup.1.2.3.exe';
    const hash = digest('windows');
    const assets = [{ name, digest: `sha256:${hash}` }];
    const current = { name: 'Cabin-1.2.3-arm64.dmg', digest: digest('macos') };
    const sums = mergeReleaseChecksums(assets, `${hash}  ${name}\n`, [current]);
    assert.ok(sums.includes(`${hash}  ${name}`));
    assert.ok(sums.includes(`${current.digest}  ${current.name}`));
    assert.throws(() => mergeReleaseChecksums(assets, '', [{ name, digest: digest('different') }]), /different bytes/);
    assert.throws(() => mergeReleaseChecksums(assets, `${digest('incorrect')}  ${name}\n`, []), /mismatch/);
    assert.throws(() => mergeReleaseChecksums([{ name }], '', []), /no verifiable checksum/);
    assert.equal(mergeReleaseChecksums(assets, '', []), `${hash}  ${name}\n`);
});

test('platform availability distinguishes unpublished macOS and preserves existing release notes', () => {
    const body = '### Validation\n\nExisting limitations must stay visible.\n';
    const partial = updatePlatformNotes(body, ['Cabin.Setup.1.2.3.exe']);
    assert.match(partial, /Windows x64 \| 已发布/);
    assert.match(partial, /macOS Apple Silicon \| 待构建/);
    assert.match(partial, /Awaiting build, architecture and signature checks/);
    const complete = updatePlatformNotes(partial, ['Cabin.Setup.1.2.3.exe', 'Cabin-1.2.3-arm64.dmg', 'Cabin-1.2.3-arm64.zip']);
    assert.match(complete, /macOS Apple Silicon \| 已发布/);
    assert.match(complete, /no native GUI acceptance/);
    assert.match(complete, /未做实机运行验收/);
    assert.ok(complete.includes(body.trim()));
    assert.equal(complete.match(/cabin-platform-status:start/g).length, 1);
});

test('Windows and Linux publish while macOS is unavailable, then macOS appends without losing assets', async () => {
    const parent = fs.realpathSync(os.tmpdir());
    const temporary = fs.mkdtempSync(path.join(parent, 'cabin-release-test-'));
    const remote = new Map();
    const release = { id: 1, draft: true, body: 'Existing audited release notes', assets: [] };
    const edits = [];
    const runGh = args => {
        if (args[0] === 'api') {
            assert.equal(args[1], 'repos/example/cabin/releases/1', 'drafts must be fetched by ID');
            return JSON.stringify(release);
        }
        if (args[0] !== 'release') throw new Error('Unexpected command');
        if (args[1] === 'view') return JSON.stringify({ databaseId: release.id });
        if (args[1] === 'upload') {
            const file = args[3];
            const name = path.basename(file);
            const bytes = fs.readFileSync(file);
            const previous = remote.get(name);
            if (previous && !args.includes('--clobber')) throw new Error('Duplicate upload');
            remote.set(name, bytes);
            release.assets = [...remote].map(([name, bytes]) => ({ name, size: bytes.length, digest: `sha256:${digest(bytes)}` }));
        } else if (args[1] === 'download') {
            const file = args[args.indexOf('--pattern') + 1];
            const directory = args[args.indexOf('--dir') + 1];
            fs.writeFileSync(path.join(directory, file), remote.get(file));
        } else if (args[1] === 'edit') {
            release.body = fs.readFileSync(args[args.indexOf('--notes-file') + 1], 'utf8');
            release.draft = false;
            edits.push([...remote.keys()]);
        } else throw new Error('Unexpected release mutation');
        return '';
    };
    const publish = async (platform, names) => {
        const directory = path.join(temporary, platform);
        fs.mkdirSync(directory, { recursive: true });
        for (const name of names) fs.writeFileSync(path.join(directory, name), `synthetic ${name}`);
        await publishPlatform({ repo: 'example/cabin', tag: 'v1.2.3', platform, directory }, runGh);
        return directory;
    };
    try {
        const windows = await publish('windows', ['Cabin Setup 1.2.3.exe']);
        assert.equal(release.draft, false);
        assert.match(release.body, /macOS Apple Silicon \| 待构建/);
        await publish('linux', ['Cabin-1.2.3.AppImage', 'cabin_1.2.3_amd64.deb']);
        assert.equal(remote.size, 4);
        const beforeMac = remote.get('SHA256SUMS.txt').toString();
        await publish('macos', ['Cabin-1.2.3-arm64.dmg', 'Cabin-1.2.3-arm64.zip']);
        assert.equal(remote.size, 6);
        const afterMac = remote.get('SHA256SUMS.txt').toString();
        for (const line of beforeMac.trim().split('\n')) assert.ok(afterMac.includes(line));
        assert.match(release.body, /macOS Apple Silicon \| 已发布/);
        assert.match(release.body, /no native GUI acceptance/);
        assert.match(release.body, /Existing audited release notes/);
        await publishPlatform({ repo: 'example/cabin', tag: 'v1.2.3', platform: 'windows', directory: windows }, runGh);
        assert.equal(remote.get('SHA256SUMS.txt').toString(), afterMac);
        assert.match(release.body, /macOS Apple Silicon \| 已发布/);
        assert.match(release.body, /no native GUI acceptance/);
        fs.writeFileSync(path.join(windows, 'Cabin Setup 1.2.3.exe'), 'changed installer');
        await assert.rejects(publishPlatform({ repo: 'example/cabin', tag: 'v1.2.3', platform: 'windows', directory: windows }, runGh), /different bytes/);
        assert.equal(edits.length, 4);
    } finally {
        assert.equal(path.dirname(temporary), parent);
        fs.rmSync(temporary, { recursive: true, force: true });
    }
});

test('a draft metadata failure never creates a second release for the same tag', async () => {
    const parent = fs.realpathSync(os.tmpdir());
    const directory = fs.mkdtempSync(path.join(parent, 'cabin-release-test-'));
    fs.writeFileSync(path.join(directory, 'Cabin.Setup.1.2.3.exe'), 'synthetic installer');
    const calls = [];
    const runGh = args => {
        calls.push(args);
        if (args[0] === 'release' && args[1] === 'view') return JSON.stringify({ databaseId: 1 });
        const error = new Error('metadata unavailable');
        error.notFound = true;
        throw error;
    };
    try {
        await assert.rejects(publishPlatform({ repo: 'example/cabin', tag: 'v1.2.3', platform: 'windows', directory }, runGh), /metadata unavailable/);
        assert.equal(calls.length, 2);
        assert.deepEqual(calls[1], ['api', 'repos/example/cabin/releases/1']);
    } finally {
        assert.equal(path.dirname(directory), parent);
        fs.rmSync(directory, { recursive: true, force: true });
    }
});
