// Only call with the result of a successful "gh attestation verify" process.
// Parsing a downloaded bundle by itself does not validate a signature.
export function matchesVerifiedBuild(result, release) {
    const proof = release.provenance;
    const source = 'https://github.com/' + release.repository;
    const signature = result?.signature?.certificate;
    const statement = result?.statement;
    const workflow = statement?.predicate?.buildDefinition?.externalParameters?.workflow;
    return Boolean(proof && release.provenanceVerified &&
        signature?.sourceRepositoryURI === source &&
        signature.sourceRepositoryDigest === release.sourceCommit &&
        signature.sourceRepositoryRef === proof.ref &&
        signature.buildSignerURI === source + '/' + proof.workflow + '@' + proof.ref &&
        signature.buildSignerDigest === release.sourceCommit &&
        signature.runnerEnvironment === 'github-hosted' &&
        statement?._type === 'https://in-toto.io/Statement/v1' &&
        statement.predicateType === 'https://slsa.dev/provenance/v1' &&
        workflow?.path === proof.workflow && workflow.repository === source &&
        workflow.ref === proof.ref && Array.isArray(statement.subject) &&
        statement.subject.some(subject => subject.name === release.assetName &&
            subject.digest?.sha256 === release.sha256));
}
