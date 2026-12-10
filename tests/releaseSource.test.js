import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyReleaseSource } from '../scripts/verify-release-source.mjs';

function source() {
    const job = (name, steps) => ({ name, conclusion: 'success', steps: steps.map(name => ({ name, conclusion: 'success' })) });
    return {
        repo: 'example/cabin', tag: 'v1.2.3', sha: 'a'.repeat(40),
        run: {
            repository: { full_name: 'example/cabin' }, path: '.github/workflows/release.yml',
            event: 'push', head_branch: 'v1.2.3', head_sha: 'a'.repeat(40), status: 'completed', conclusion: 'failure',
        },
        jobs: [
            job('Pre-Release Verification', ['Verify tag matches package.json version and CHANGELOG.md']),
            job('Build Windows (x64)', ['Test the installed Windows GUI', 'Upload Windows artifacts']),
            job('Build Linux (x64)', ['Test the installed Linux GUI', 'Upload Linux artifacts']),
            job('Build macOS (arm64 · cross on macos-15-intel)', [
                'Package macOS arm64 installers',
                'Verify packaged Mach-O binaries are native arm64',
                'Verify macOS signatures and distributable integrity',
                'Upload macOS artifacts',
            ]),
            { name: 'Test the candidate DMG on Apple Silicon', conclusion: 'cancelled', steps: [] },
        ],
    };
}

test('recovery accepts macOS build and architecture checks even when its former GUI job was cancelled', () => {
    const input = source();
    assert.deepEqual(verifyReleaseSource(input), { windows: true, linux: true, macos: true });
    input.jobs.pop();
    assert.deepEqual(verifyReleaseSource(input), { windows: true, linux: true, macos: true });
});

test('macOS recovery rejects missing or failed package, architecture and upload steps in either build job', () => {
    for (const name of ['Build macOS (arm64 · cross on macos-15-intel)', 'Build macOS (arm64 · macos-15 fallback)']) {
        const input = source();
        const build = input.jobs[3];
        build.name = name;
        assert.equal(verifyReleaseSource(input).macos, true);
        for (const step of build.steps) {
            step.conclusion = 'failure';
            assert.equal(verifyReleaseSource(input).macos, false);
            step.conclusion = 'success';
        }
        build.steps = build.steps.filter(step => step.name !== 'Verify packaged Mach-O binaries are native arm64');
        assert.equal(verifyReleaseSource(input).macos, false);
        build.steps = [];
        build.conclusion = 'cancelled';
        assert.equal(verifyReleaseSource(input).macos, false);
    }
});

test('recovery rejects artifacts from the wrong repository, workflow, event, tag or commit', () => {
    for (const patch of [
        { repository: { full_name: 'another/cabin' } }, { path: '.github/workflows/ci.yml' },
        { event: 'pull_request' }, { head_branch: 'main' }, { head_sha: 'b'.repeat(40) }, { status: 'in_progress' },
    ]) {
        const input = source();
        Object.assign(input.run, patch);
        assert.throws(() => verifyReleaseSource(input), /completed tag-push Release/);
    }
});

test('recovery retains pre-release checks and installed GUI requirements for Windows and Linux', () => {
    const input = source();
    input.jobs[0].conclusion = 'failure';
    assert.throws(() => verifyReleaseSource(input), /pre-release verification/);
    input.jobs[0].conclusion = 'success';
    input.jobs[1].steps[0].conclusion = 'failure';
    assert.deepEqual(verifyReleaseSource(input), { windows: false, linux: true, macos: true });
    input.jobs[2].steps = [];
    assert.deepEqual(verifyReleaseSource(input), { windows: false, linux: false, macos: true });
    input.jobs[3].steps = [];
    assert.throws(() => verifyReleaseSource(input), /No platform/);
});
