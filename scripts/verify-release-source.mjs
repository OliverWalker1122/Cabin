import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function verifyReleaseSource({ repo, tag, sha, run, jobs }) {
    if (run.repository?.full_name !== repo || run.path !== '.github/workflows/release.yml' ||
        run.event !== 'push' || run.head_branch !== tag || run.head_sha !== sha || run.status !== 'completed') {
        throw new Error('Source must be a completed tag-push Release run for this repository and tag commit');
    }
    const passed = (name, requiredSteps = []) => jobs.some(job => job.name === name && job.conclusion === 'success' &&
        requiredSteps.every(step => job.steps?.some(result => result.name === step && result.conclusion === 'success')));
    if (!passed('Pre-Release Verification', ['Verify tag matches package.json version and CHANGELOG.md'])) {
        throw new Error('Source release did not pass pre-release verification');
    }
    const platforms = {
        windows: passed('Build Windows (x64)', ['Test the installed Windows GUI', 'Upload Windows artifacts']),
        linux: passed('Build Linux (x64)', ['Test the installed Linux GUI', 'Upload Linux artifacts']),
        macos: [
            'Build macOS (arm64 · cross on macos-15-intel)',
            'Build macOS (arm64 · macos-15 fallback)',
        ].some(name => passed(name, [
            'Package macOS arm64 installers',
            'Verify packaged Mach-O binaries are native arm64',
            'Verify macOS signatures and distributable integrity',
            'Upload macOS artifacts',
        ])),
    };
    if (!Object.values(platforms).some(Boolean)) throw new Error('No platform passed its required release checks');
    return platforms;
}

function api(endpoint, paginate = false) {
    try {
        return JSON.parse(execFileSync('gh', ['api', endpoint, ...(paginate ? ['--paginate', '--slurp'] : [])], {
            encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024,
        }));
    } catch {
        throw new Error('Could not read release source metadata from GitHub');
    }
}

async function main() {
    const [repo, tag, runId, ...extra] = process.argv.slice(2);
    if (extra.length || !/^[\w.-]+\/[\w.-]+$/.test(repo || '') || !/^v\d+\.\d+\.\d+$/.test(tag || '') ||
        !/^[1-9]\d*$/.test(runId || '')) throw new Error('Invalid repository, release tag or source run ID');
    let object = api(`repos/${repo}/git/ref/tags/${tag}`).object;
    for (let depth = 0; object?.type === 'tag' && depth < 5; depth++) {
        if (!/^[a-f0-9]{40}$/.test(object.sha)) throw new Error('Invalid tag object');
        object = api(`repos/${repo}/git/tags/${object.sha}`).object;
    }
    if (object?.type !== 'commit' || !/^[a-f0-9]{40}$/.test(object.sha)) throw new Error('Tag does not resolve to a commit');
    const run = api(`repos/${repo}/actions/runs/${runId}`);
    const jobs = api(`repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=10`, true).flatMap(page => page.jobs);
    const platforms = verifyReleaseSource({ repo, tag, sha: object.sha, run, jobs });
    const output = Object.entries(platforms).map(([name, available]) => `${name}=${available}`).join('\n') + '\n';
    if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, output);
    if (process.env.GITHUB_STEP_SUMMARY) {
        await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,
            `Resuming verified artifacts from [Release run ${runId}](https://github.com/${repo}/actions/runs/${runId}).\n\n` +
            `Tag: \`${tag}\`; source commit: \`${object.sha}\`.\n\n\`\`\`text\n${output}\`\`\`\n`);
    }
    console.log(output.trim());
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main().catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
