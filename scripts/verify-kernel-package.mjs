// Maintainer-side verification only. Never load a candidate into the desktop
// process. Clients compare against the bundled or verified signed catalog.
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { getKernelCatalog } from '../electron/domain/kernelPolicy.js';
import { matchesVerifiedBuild } from '../electron/domain/kernelProvenance.js';
import { computeFileSha256, verifyKernelTree } from '../electron/drivers/kernelIntegrity.js';

const { values } = parseArgs({
    options: {
        platform: { type: 'string', default: process.platform },
        arch: { type: 'string', default: process.arch },
        archive: { type: 'string' },
        executable: { type: 'string' },
    },
});

async function verify() {
    if (!values.archive || !values.executable) throw new Error('Specify --archive and --executable');
    const archive = path.resolve(values.archive);
    const release = getKernelCatalog(values.platform, values.arch).find(
        item => item.assetName === path.basename(archive),
    );
    if (!release || (await stat(archive)).size !== release.sizeBytes ||
        await computeFileSha256(archive) !== release.sha256) {
        throw new Error('Archive name, size or SHA-256 mismatch');
    }
    if (release.provenance) {
        const { stdout } = await promisify(execFile)('gh', [
            'attestation', 'verify', archive,
            '--repo', release.repository,
            '--signer-workflow', release.repository + '/' + release.provenance.workflow,
            '--source-digest', release.sourceCommit, '--signer-digest', release.sourceCommit,
            '--source-ref', release.provenance.ref, '--deny-self-hosted-runners',
            '--predicate-type', 'https://slsa.dev/provenance/v1', '--format', 'json',
        ], { timeout: 180000, maxBuffer: 8 * 1024 * 1024, windowsHide: true })
            .catch(() => { throw new Error('GitHub CLI verification failed'); });
        if (!JSON.parse(stdout).some(item => matchesVerifiedBuild(item.verificationResult, release))) {
            throw new Error('Unexpected build identity or artifact');
        }
    } else if (release.review !== 'legacy') {
        throw new Error('No build provenance');
    }
    const result = await verifyKernelTree(path.resolve(values.executable), release);
    console.log(JSON.stringify({
        id: release.id, platform: release.platform, arch: release.arch,
        archive: release.sha256, tree: result.treeSha256, executable: result.executableSha256, files: result.files,
        provenance: release.provenance ? 'verified' : 'unavailable',
        runtime: 'not tested',
    }));
}

verify().catch(error => {
    console.error('Kernel verification failed:', error.code || error.message);
    process.exitCode = 1;
});
