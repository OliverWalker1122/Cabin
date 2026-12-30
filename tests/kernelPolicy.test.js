import test from 'node:test';
import assert from 'node:assert/strict';
import {
    assertAllowedFingerprintRelease,
    assertAllowedSingboxRelease,
    compareDotVersions,
    getAllowedFingerprintReleases,
    getKernelCatalog,
    getAllowedSingboxReleases,
    getKernelUpdateSummary,
    loadKernelManifest,
} from '../electron/domain/kernelPolicy.js';

test('kernelManifest.json uses explicit per-platform trust and permits no recommended browser', () => {
    const manifest = loadKernelManifest();
    assert.equal(manifest.schemaVersion, 2);

    const fpEntries = Object.entries(manifest.fingerprintChromium);
    assert.ok(fpEntries.length > 0);
    for (const [, info] of fpEntries) {
        assert.ok(Number.isInteger(info.chromeMajor));
        for (const asset of Object.values(info.assets)) {
            assert.match(asset.sha256, /^[a-f0-9]{64}$/);
            assert.ok(typeof asset.name === 'string' && asset.name.length > 0);
        }
    }

    const sbEntries = Object.entries(manifest.singBox);
    assert.ok(sbEntries.length > 0);
    for (const [, info] of sbEntries) {
        for (const asset of Object.values(info.assets)) {
            assert.match(asset.sha256, /^[a-f0-9]{64}$/);
            assert.ok(typeof asset.name === 'string' && asset.name.length > 0);
        }
    }

    const winFp = getAllowedFingerprintReleases('win32', manifest, 'zh-CN', 'x64');
    assert.ok(winFp.some(item => item.id === 'fingerprint-chromium-148.0.7778.215'));
    assert.ok(winFp.every(item => !item.recommended && ['legacy', 'preview'].includes(item.review)));
    assert.deepEqual(winFp.map(item => item.provider), ['adryfish', 'camouwolf', 'camoucat']);
    assert.ok(winFp.every(item => !/moltskin/i.test(item.repository)));
    assert.deepEqual(getKernelCatalog('win32', 'arm64'), []);
    assert.deepEqual(getKernelCatalog('darwin', 'x64'), []);
    assert.deepEqual(getKernelCatalog('freebsd', 'x64'), []);
    const previews = winFp.filter(item => item.review === 'preview');
    assert.deepEqual(previews.map(item => item.protocol), ['cdp', 'juggler']);
    for (const item of previews) {
        assert.equal(item.provenanceVerified, true);
        assert.equal(item.recommended, false);
        assert.equal(item.supportsCdp, item.provider === 'camouwolf');
        assert.equal(item.supportsProxy, item.provider === 'camouwolf');
        assert.equal(assertAllowedFingerprintRelease(item.id, 'win32', manifest, 'x64').id, item.id);
        assert.throws(() => assertAllowedFingerprintRelease(item.version, 'win32', manifest, 'x64'));
    }

    const winSb = getAllowedSingboxReleases('win32', 'x64', manifest);
    assert.equal(winSb.length, 1);
    assert.equal(winSb[0].recommended, true);
});

test('compareDotVersions handles multi-segment versions and optional v prefix', () => {
    assert.equal(compareDotVersions('148.0.7778.215', '144.0.7559.132'), 1);
    assert.equal(compareDotVersions('144.0.7559.132', '148.0.7778.215'), -1);
    assert.equal(compareDotVersions('v1.14.4', '1.14.4'), 0);
    assert.equal(compareDotVersions('1.14.4', '1.14.3'), 1);
    assert.equal(compareDotVersions('1.14.2', '1.14.4'), -1);
});

test('assertAllowedFingerprintRelease and assertAllowedSingboxRelease block unapproved versions', () => {
    const allowedFp = assertAllowedFingerprintRelease('148.0.7778.215', 'win32', undefined, 'x64');
    assert.equal(allowedFp.version, '148.0.7778.215');
    assert.match(allowedFp.sha256, /^[a-f0-9]{64}$/);

    assert.throws(
        () => assertAllowedFingerprintRelease('150.0.7871.186', 'win32'),
        /受控白名单清单/,
    );

    const allowedSb = assertAllowedSingboxRelease('1.14.4', 'win32', 'x64');
    assert.equal(allowedSb.version, '1.14.4');
    assert.match(allowedSb.sha256, /^[a-f0-9]{64}$/);

    assert.throws(
        () => assertAllowedSingboxRelease('1.14.3', 'win32', 'x64'),
        /受控白名单清单/,
    );
});

test('getKernelUpdateSummary suppresses badge when uninstalled and flags outdated active versions', () => {
    const empty = getKernelUpdateSummary({
        installedKernels: [],
        activeKernelId: null,
        installedSingbox: [],
        activeSingboxId: null,
        platform: 'win32',
        arch: 'x64',
    });
    assert.equal(empty.hasAnyUpdate, false);
    assert.equal(empty.updateCount, 0);
    assert.equal(empty.fingerprint.hasUpdate, false);
    assert.equal(empty.singbox.hasUpdate, false);

    const outdated = getKernelUpdateSummary({
        installedKernels: [
            { id: 'fp-144', version: '144.0.7559.132' },
        ],
        activeKernelId: 'fp-144',
        installedSingbox: [
            { id: 'sb-1142', version: '1.14.2' },
        ],
        activeSingboxId: 'sb-1142',
        platform: 'win32',
        arch: 'x64',
    });
    assert.equal(outdated.hasAnyUpdate, true);
    assert.equal(outdated.updateCount, 1);
    assert.equal(outdated.fingerprint.hasUpdate, false);
    assert.equal(outdated.fingerprint.currentVersion, '144.0.7559.132');
    assert.equal(outdated.fingerprint.recommendedVersion, null);
    assert.equal(outdated.singbox.hasUpdate, true);
    assert.equal(outdated.singbox.currentVersion, '1.14.2');
    assert.equal(outdated.singbox.recommendedVersion, '1.14.4');

    const upToDate = getKernelUpdateSummary({
        installedKernels: [
            { id: 'fp-148', version: '148.0.7778.215' },
        ],
        activeKernelId: 'fp-148',
        installedSingbox: [
            { id: 'sb-1144', version: '1.14.4' },
        ],
        activeSingboxId: 'sb-1144',
        platform: 'win32',
        arch: 'x64',
    });
    assert.equal(upToDate.hasAnyUpdate, false);
    assert.equal(upToDate.updateCount, 0);

    const newerThanRecommended = getKernelUpdateSummary({
        installedKernels: [
            { id: 'fp-150', version: '150.0.7871.186' },
        ],
        activeKernelId: 'fp-150',
        installedSingbox: [
            { id: 'sb-1144', version: '1.14.4' },
        ],
        activeSingboxId: 'sb-1144',
        platform: 'win32',
        arch: 'x64',
    });
    assert.equal(newerThanRecommended.fingerprint.hasUpdate, false);
    assert.equal(newerThanRecommended.hasAnyUpdate, false);
});

test('getAllowedFingerprintReleases, getAllowedSingboxReleases, and getKernelUpdateSummary localize release names for en-US while keeping zh-CN default', () => {
    const manifest = loadKernelManifest();

    // Default zh-CN backward compatibility
    const defaultFp = getAllowedFingerprintReleases('win32', manifest, 'zh-CN', 'x64');
    assert.match(defaultFp[0].name, /历史兼容/);
    const defaultSb = getAllowedSingboxReleases('win32', 'x64', manifest);
    assert.equal(defaultSb[0].name, 'sing-box v1.14.4 (官方稳定版 · 推荐)');

    // en-US formatting on real manifest
    const enFp = getAllowedFingerprintReleases('win32', manifest, 'en-US', 'x64');
    assert.match(enFp[0].name, /Legacy/);
    const enSb = getAllowedSingboxReleases('win32', 'x64', manifest, 'en-US');
    assert.equal(enSb[0].name, 'sing-box v1.14.4 (Official Stable · Recommended)');

    // Synthetic manifest covering non-recommended / delayed-source variants
    const syntheticManifest = {
        schemaVersion: 1,
        fingerprintChromium: {
            '150.0.0.1': {
                chromeMajor: 150,
                sourceAuditable: false,
                recommended: false,
                assets: { win32: { name: 'c150.zip', sha256: 'a'.repeat(64) } },
            },
            '149.0.0.1': {
                chromeMajor: 149,
                sourceAuditable: true,
                recommended: false,
                assets: { win32: { name: 'c149.zip', sha256: 'b'.repeat(64) } },
            },
            '148.0.0.1': {
                chromeMajor: 148,
                sourceAuditable: true,
                recommended: true,
                assets: { win32: { name: 'c148.zip', sha256: 'c'.repeat(64) } },
            },
        },
        singBox: {
            '1.14.4': {
                recommended: true,
                assets: { 'win32-x64': { name: 'sb144.zip', sha256: 'd'.repeat(64) } },
            },
            '1.14.3': {
                recommended: false,
                assets: { 'win32-x64': { name: 'sb143.zip', sha256: 'e'.repeat(64) } },
            },
        },
    };

    const syntheticFpEn = getAllowedFingerprintReleases(
        'win32',
        syntheticManifest,
        'en-US',
    );
    // A historical schema or sourceAuditable flag without evidence is insufficient.
    assert.deepEqual(syntheticFpEn, []);

    const syntheticSbEn = getAllowedSingboxReleases(
        'win32',
        'x64',
        syntheticManifest,
        'en-US',
    );
    assert.deepEqual(
        syntheticSbEn.map((item) => item.name),
        [
            'sing-box v1.14.4 (Official Stable · Recommended)',
            'sing-box v1.14.3 (Official Stable)',
        ],
    );

    const summaryZh = getKernelUpdateSummary({
        platform: 'win32',
        arch: 'x64',
        manifest,
    });
    assert.equal(
        summaryZh.fingerprint.recommendedName,
        null,
    );
    assert.equal(
        summaryZh.singbox.recommendedName,
        'sing-box v1.14.4 (官方稳定版 · 推荐)',
    );

    const summaryEn = getKernelUpdateSummary({
        platform: 'win32',
        arch: 'x64',
        manifest,
        locale: 'en-US',
    });
    assert.equal(
        summaryEn.fingerprint.recommendedName,
        null,
    );
    assert.equal(
        summaryEn.singbox.recommendedName,
        'sing-box v1.14.4 (Official Stable · Recommended)',
    );
});
