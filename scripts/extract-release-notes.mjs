import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function normalizeVersion(tagOrVersion) {
    const cleaned = String(tagOrVersion ?? '').trim().replace(/^refs\/tags\//i, '').replace(/^v/i, '');
    if (!cleaned) {
        throw new Error('Release version is empty.');
    }
    return cleaned;
}

export function extractChangelogSection(markdown, tagOrVersion) {
    const version = normalizeVersion(tagOrVersion);
    const normalized = String(markdown ?? '').replace(/\r\n/g, '\n');
    const headingRegex = /^##\s+\[?v?([^\]\s]+)\]?(?:\s*-\s*([^\n]+))?\s*$/gm;

    const headings = [];
    let match;
    while ((match = headingRegex.exec(normalized)) !== null) {
        headings.push({
            version: match[1].trim(),
            date: match[2] ? match[2].trim() : '',
            start: match.index,
            bodyStart: headingRegex.lastIndex,
        });
    }

    const index = headings.findIndex((item) => item.version === version);
    if (index === -1) {
        return null;
    }

    const current = headings[index];
    const next = headings[index + 1];
    const rawSlice = normalized.slice(current.bodyStart, next ? next.start : normalized.length);
    const cleanedBody = rawSlice
        .replace(/^\s+/, '')
        .replace(/\n---\s*$/, '')
        .trim();

    if (!cleanedBody) {
        return null;
    }

    return {
        version: current.version,
        date: current.date,
        body: cleanedBody,
    };
}

export function formatGitHubReleaseNotes(section, options = {}) {
    if (!section || !section.body) {
        throw new Error('Cannot format release notes from an empty changelog section.');
    }
    const { includeChecksumsSection = true, repoUrl = '' } = options;
    const parts = [section.body.trim()];

    if (includeChecksumsSection) {
        const cleanRepoUrl = String(repoUrl || '').replace(/\/+$/, '');
        const changelogLink = cleanRepoUrl
            ? `[CHANGELOG.md](${cleanRepoUrl}/blob/v${section.version}/CHANGELOG.md)`
            : '`CHANGELOG.md`';
        parts.push(
            [
                '### Verification',
                '',
                '- Verify downloaded installers against `SHA256SUMS.txt` attached to this release.',
                `- Full history is available in ${changelogLink}.`,
            ].join('\n'),
        );
    }

    return `${parts.join('\n\n')}\n`;
}

function parseArgs(argv) {
    const args = {
        version: '',
        changelog: 'CHANGELOG.md',
        output: '',
        checkOnly: false,
        noVerificationFooter: false,
    };

    for (let i = 0; i < argv.length; i += 1) {
        const token = argv[i];
        if (token === '--version' && argv[i + 1]) {
            args.version = argv[++i];
        } else if (token.startsWith('--version=')) {
            args.version = token.slice('--version='.length);
        } else if (token === '--changelog' && argv[i + 1]) {
            args.changelog = argv[++i];
        } else if (token.startsWith('--changelog=')) {
            args.changelog = token.slice('--changelog='.length);
        } else if (token === '--output' && argv[i + 1]) {
            args.output = argv[++i];
        } else if (token.startsWith('--output=')) {
            args.output = token.slice('--output='.length);
        } else if (token === '--check-only') {
            args.checkOnly = true;
        } else if (token === '--no-verification-footer') {
            args.noVerificationFooter = true;
        } else {
            throw new Error(`Unknown argument: ${token}`);
        }
    }

    return args;
}

function main() {
    const args = parseArgs(process.argv.slice(2));
    const version = normalizeVersion(args.version || process.env.GITHUB_REF_NAME || '');
    const changelogPath = path.resolve(args.changelog);
    const markdown = fs.readFileSync(changelogPath, 'utf8');
    const section = extractChangelogSection(markdown, version);

    if (!section) {
        console.error(
            `::error::Missing or empty CHANGELOG.md section for version ${version} (expected "## [${version}] - YYYY-MM-DD").`,
        );
        process.exit(1);
    }

    if (args.checkOnly) {
        console.log(`Verified CHANGELOG.md release notes for v${section.version} (${section.body.length} chars).`);
        return;
    }

    const repoUrl =
        process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY
            ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}`
            : '';
    const notes = formatGitHubReleaseNotes(section, {
        includeChecksumsSection: !args.noVerificationFooter,
        repoUrl,
    });

    if (args.output) {
        const outPath = path.resolve(args.output);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, notes, 'utf8');
        console.log(`Wrote release notes for v${section.version} to ${outPath}`);
    } else {
        process.stdout.write(notes);
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    try {
        main();
    } catch (error) {
        console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
        process.exit(1);
    }
}
