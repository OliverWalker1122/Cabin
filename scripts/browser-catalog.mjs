import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
    CATALOG_LIFETIME, CATALOG_SUBJECT, assertCatalogSuccessor, catalogDigest, parseBrowserCatalog,
} from '../electron/domain/browserCatalog.js';
import { getKernelCatalog } from '../electron/domain/kernelPolicy.js';
import { verifyBrowserCatalog } from '../electron/drivers/browserCatalogSignature.js';
import { assertRuntimeReview, checkUpstream, discoverCandidates } from './browser-catalog-review.mjs';

const output = '.tmp/browser-catalog/';
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));
const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
        bootstrap: { type: 'boolean' }, bundled: { type: 'boolean' },
        approved: { type: 'string' }, bundle: { type: 'string' },
    },
});

function releases(manifest) {
    const targets = new Set(manifest.browsers.flatMap(build => Object.keys(build.assets)));
    return [...targets].flatMap(target => getKernelCatalog(...target.split('-'), manifest))
        .filter(item => item.review !== 'legacy' && !item.revoked);
}

async function run() {
    const [action] = positionals;
    if (positionals.length !== 1 || !['discover', 'check', 'test-manifest', 'audit', 'prepare', 'seal', 'verify'].includes(action)) {
        throw new Error('Choose discover, check, test-manifest, audit, prepare, seal or verify');
    }
    if (action === 'verify' || action === 'seal') {
        const file = output + 'v1.json';
        let text;
        if (action === 'seal') {
            if (!values.bundle || !/\.json$/i.test(values.bundle) ||
                /^(\.env|credentials|auth\.json)/i.test(path.basename(values.bundle))) {
                throw new Error('Supply the public GitHub Actions attestation JSON');
            }
            text = JSON.stringify({ catalog: await readJson(output + CATALOG_SUBJECT), bundle: await readJson(values.bundle) });
        } else {
            text = await readFile(file, 'utf8');
        }
        const verified = verifyBrowserCatalog(text);
        assertCatalogSuccessor(verified, null);
        if (action === 'seal') await writeFile(file, text);
        console.log('Verified catalog #' + verified.sequence + ' ' + verified.digest);
        return;
    }
    const plan = await readJson('catalog/browser-releases.json');
    if (Object.keys(plan).sort().join() !== 'browsers,revokedSha256') throw new Error('Unexpected approval fields');
    const approval = catalogDigest(plan);
    const previous = action === 'prepare' && !values.bootstrap
        ? verifyBrowserCatalog(await readFile(output + 'previous.json', 'utf8')) : null;
    const now = Date.now();
    const payload = {
        schemaVersion: 1, sequence: (previous?.sequence || 0) + 1,
        issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + CATALOG_LIFETIME).toISOString(),
        ...plan,
    };
    const next = parseBrowserCatalog(payload);
    assertCatalogSuccessor(next, previous, now);
    if (action === 'discover') {
        console.log(JSON.stringify(await discoverCandidates(next.manifest), null, 2));
        return;
    }
    if (action === 'test-manifest') {
        // stdout only. Use in an isolated test checkout, never an installed app.
        console.log(JSON.stringify(next.manifest, null, 4));
        return;
    }
    if (action === 'prepare' && values.approved !== approval) throw new Error('The plan differs from the approved digest');
    const before = previous ? releases(previous.manifest) : [];
    const selected = releases(next.manifest).filter(item =>
        next.identities.has(item.id) || (action === 'audit' && values.bundled));
    for (const release of selected) {
        if (next.identities.has(release.id)) {
            const evidence = await readJson('catalog/reviews/' + release.sha256 + '.json');
            assertRuntimeReview(release, evidence);
        }
        // An emergency withdrawal or renewal must work during an upstream outage.
        const unchanged = before.some(old => old.id === release.id && old.sha256 === release.sha256 &&
            old.review === release.review && old.recommended === release.recommended &&
            old.supportsProxy === release.supportsProxy && old.supportsCdp === release.supportsCdp);
        if (action === 'audit' || (action === 'prepare' && !unchanged)) {
            await checkUpstream(release);
            console.log('Verified upstream ' + release.id);
        }
    }
    if (action === 'prepare') {
        await mkdir(output, { recursive: true });
        await writeFile(output + CATALOG_SUBJECT, JSON.stringify(payload));
    }
    console.log('Reviewed builds ' + selected.length + ', revoked digests ' + plan.revokedSha256.length);
    console.log('Approval SHA-256 ' + approval);
}

run().catch(error => {
    console.error('Catalog operation failed', error.code || error.message);
    process.exitCode = 1;
});
