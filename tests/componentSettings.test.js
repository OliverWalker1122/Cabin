import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateSystemChromePath } from '../electron/drivers/systemChromePath.js';
import { validateOfficialProjectUrl } from '../electron/domain/officialProjectUrl.js';
import { getKernelCatalog } from '../electron/domain/kernelPolicy.js';

test('official project links allow component releases and reject lookalike repositories and URL schemes', () => {
    for (const page of [
        'https://github.com/CamouBrowser/camouwolf/releases/tag/v158.0.8127.36-2',
        'https://github.com/daijro/camoucat/releases/tag/v159.0-beta.54',
    ]) assert.equal(validateOfficialProjectUrl(page), page);
    for (const repo of [
        'OliverWalker1122/Cabin',
        'SagerNet/sing-box',
        'adryfish/fingerprint-chromium',
    ]) {
        const url = `https://github.com/${repo}/releases/tag/v1.0`;
        assert.equal(validateOfficialProjectUrl(url), url);
    }
    for (const url of [
        undefined,
        'file:///tmp/chrome.exe',
        'javascript:alert(1)',
        'http://github.com/SagerNet/sing-box',
        'https://github.com.example.com/SagerNet/sing-box',
        'https://github.com@evil.example/SagerNet/sing-box',
        'https://user@github.com/SagerNet/sing-box',
        'https://github.com/SagerNet/sing-box-unofficial/releases',
        'https://github.com/adryfish/fingerprint-chromium/../../other/project',
        'https://github.com/CamouBrowser/camouwolf/releases/latest',
        'https://github.com/daijro/camoucat/releases/download/v159.0-beta.54/untested.zip',
    ])
        assert.throws(() => validateOfficialProjectUrl(url));
});

test('review links point to pinned patch directories and verified attestations only', () => {
    for (const release of getKernelCatalog('win32', 'x64')) {
        const repo = 'https://github.com/' + release.repository;
        assert.equal(validateOfficialProjectUrl(release.patchesUrl),
            repo + '/tree/' + release.sourceCommit + '/' + release.patches);
        if (release.review === 'legacy') {
            assert.equal(release.attestationUrl, undefined);
            continue;
        }
        assert.equal(validateOfficialProjectUrl(release.attestationUrl),
            repo + '/attestations/' + release.provenance.attestation);
        for (const other of [
            release.patchesUrl.replace(release.sourceCommit, 'main'),
            release.attestationUrl + '0', release.attestationUrl + '?redirect=other',
            release.patchesUrl + '/other',
        ]) assert.throws(() => validateOfficialProjectUrl(other));
    }
});

test('custom Chrome path accepts spaces and quoted paths but rejects missing files, directories and shell commands', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cabin-chrome-path-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const executable = path.join(root, 'Custom Chrome.exe');
    fs.writeFileSync(executable, 'synthetic test fixture', { mode: 0o755 });
    assert.equal(validateSystemChromePath(` "${executable}" `), executable);
    for (const value of [
        null,
        '',
        'chrome',
        root,
        `${executable} --version`,
        `${executable}\0`,
        path.join(root, 'missing.exe'),
    ]) {
        assert.throws(() => validateSystemChromePath(value));
    }
    assert.throws(
        () => validateSystemChromePath('relative/chrome', { locale: 'zh-CN' }),
        /绝对路径/,
    );
    if (process.platform === 'win32') {
        const script = path.join(root, 'chrome.cmd');
        fs.writeFileSync(script, 'synthetic test fixture');
        assert.throws(() => validateSystemChromePath(script), /\.exe/);
    } else {
        fs.chmodSync(executable, 0o644);
        assert.throws(
            () => validateSystemChromePath(executable),
            /not executable/,
        );
    }
});
