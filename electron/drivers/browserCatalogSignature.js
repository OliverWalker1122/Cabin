import { createRequire } from 'node:module';
import {
    CATALOG_MAX_BYTES, CATALOG_REPOSITORY, CATALOG_SUBJECT, catalogDigest, catalogTime, parseBrowserCatalog,
} from '../domain/browserCatalog.js';

const require = createRequire(import.meta.url);
const repository = 'https://github.com/' + CATALOG_REPOSITORY;
const ref = 'refs/heads/main';
const path = '.github/workflows/publish-browser-catalog.yml';
const issuer = 'https://token.actions.githubusercontent.com';

// Fulcio v2 extensions bind the signer AND the invoking workflow to Cabin.
// Numeric IDs prevent another owner or a recreated repository inheriting trust.
const cabinIdentity = {
    repository, ref, path,
    constraints: [[15, '1479822608'], [17, '359836905'], [20, 'workflow_dispatch']],
};

let pinned;

// No live key discovery. The bundled public roots are obtained through
// Sigstore's TUF repository and reviewed as part of the application release.
function pinnedVerifier() {
    if (!pinned) {
        const { TrustedRoot } = require('@sigstore/protobuf-specs');
        const { toTrustMaterial, Verifier } = require('@sigstore/verify');
        pinned = new Verifier(toTrustMaterial(TrustedRoot.fromJSON(require('./sigstoreRoot.json'))), {
            ctlogThreshold: 1, tlogThreshold: 1, timestampThreshold: 1,
        });
    }
    return pinned;
}

export function verifyGitHubBuild(bundle, expected, verifier = pinnedVerifier()) {
    const signerUri = expected.repository + '/' + expected.path + '@' + expected.ref;
    const constraints = [
        [8, issuer], [9, signerUri], [11, 'github-hosted'], [12, expected.repository],
        [14, expected.ref], [18, signerUri], [22, 'public'], ...expected.constraints,
    ];
    const policy = {
        extensions: { issuer },
        oids: constraints.map(([id, value]) => ({
            oid: { id: [1, 3, 6, 1, 4, 1, 57264, 1, id] }, value: Buffer.from(value),
        })),
    };
    const { bundleFromJSON } = require('@sigstore/bundle');
    const { toSignedEntity } = require('@sigstore/verify');
    const parsed = bundleFromJSON(bundle);
    const envelope = parsed.content.dsseEnvelope;
    if (envelope?.payloadType !== 'application/vnd.in-toto+json' || envelope.signatures.length !== 1 ||
        !parsed.verificationMaterial.content.certificate) return false;
    const entity = toSignedEntity(parsed);
    const signer = verifier.verify(entity, policy);
    if (signer.identity?.subjectAlternativeName !== signerUri) return false;
    // Read precisely the DSSE bytes the verifier checked, not an outer statement.
    const statement = JSON.parse(Buffer.from(envelope.payload).toString('utf8'));
    const build = statement?.predicate?.buildDefinition?.externalParameters?.workflow;
    if (statement?._type !== 'https://in-toto.io/Statement/v1' ||
        statement.predicateType !== 'https://slsa.dev/provenance/v1' ||
        build?.repository !== expected.repository || build.ref !== expected.ref || build.path !== expected.path ||
        !Array.isArray(statement.subject)) return false;
    return { subjects: statement.subject, validFrom: entity.key.certificate.notBefore.getTime() };
}

function verifyEnvelope(bundle, payload, verifier) {
    const verified = verifyGitHubBuild(bundle, cabinIdentity, verifier);
    return verified && Math.abs(verified.validFrom - catalogTime(payload.issuedAt)) <= 3600000 &&
        verified.subjects.length === 1 && verified.subjects[0].name === CATALOG_SUBJECT &&
        verified.subjects[0].digest?.sha256 === catalogDigest(payload);
}

export function verifyBrowserCatalog(text, verifier = undefined) {
    try {
        if (typeof text === 'string' && Buffer.byteLength(text) <= CATALOG_MAX_BYTES) {
            const { bundle, catalog } = JSON.parse(text);
            if (verifyEnvelope(bundle, catalog, verifier)) return parseBrowserCatalog(catalog);
        }
    } catch {
        // Never expose URL parameters, local paths, certificates or network data.
    }
    throw new Error('浏览器版本清单签名、发布身份或准入校验失败');
}
