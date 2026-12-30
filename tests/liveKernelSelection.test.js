import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLiveBuild, requireIdleFixture, requireLiveBuild } from '../scripts/live-kernel-selection.mjs';

const options = {
    viaMcp: true, envs: [], proxies: ['test'], autoProxiesCount: 0,
    engines: ['fingerprint-chromium', 'system-chrome'],
};
const build = { id: 'camouwolf-10-2-linux-x64', provider: 'camouwolf', supportsProxy: true, supportsCdp: true };
const flag = '--kernel-id=' + build.id;

test('exact L4 build selection excludes user profiles, ambiguous routes, raw CDP and other engines', () => {
    assert.equal(parseLiveBuild([], options), null);
    assert.equal(parseLiveBuild([flag], options), build.id);
    for (const args of [['--kernel-id'], ['--kernel-id=../file'], ['--kernel-id='], [flag, flag]]) {
        assert.throws(() => parseLiveBuild(args, options), /唯一/);
    }
    for (const change of [{ envs: ['profile'] }, { proxies: [] }, { proxies: ['p', 'q'] }, { autoProxiesCount: 1 },
        { engines: ['system-chrome'] }, { viaMcp: false }]) {
        assert.throws(() => parseLiveBuild([flag], { ...options, ...change }), /预览/);
    }
});

test('a live build must be installed and have guarded CDP and proxy support', () => {
    assert.equal(requireLiveBuild({ getBoundKernel: () => build }, build.id), build);
    for (const item of [null, { ...build, id: 'different' }, { ...build, supportsProxy: false },
        { ...build, supportsCdp: false }, { ...build, provider: 'camoucat' }]) {
        assert.throws(() => requireLiveBuild({ getBoundKernel: () => item }, build.id));
    }
});

test('L4 never chooses an unrelated profile or uses a version currently in transition', () => {
    const profile = { name: 'Preview fixture', groupName: 'E2E', browserEngine: 'fingerprint-chromium', kernelId: build.id };
    assert.equal(requireIdleFixture([profile], build), profile);
    assert.equal(requireIdleFixture([{ ...profile, rollbackKernelId: 'old' }], build).kernelId, build.id);
    for (const records of [[], [profile, profile], [{ ...profile, name: 'personal' }], [{ ...profile, isRunning: true }],
        [{ ...profile, pendingKernelId: 'later' }], [{ ...profile, cleanupPending: true }],
        [{ ...profile, kernelId: 'old' }], [{ ...profile, recoveryRequired: true }]]) {
        assert.throws(() => requireIdleFixture(records, build));
    }
});
