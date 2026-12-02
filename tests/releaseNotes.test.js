import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    extractChangelogSection,
    formatGitHubReleaseNotes,
    normalizeVersion,
} from '../scripts/extract-release-notes.mjs';

test('normalizeVersion strips refs/tags/ and leading v', () => {
    assert.equal(normalizeVersion('v0.18.2'), '0.18.2');
    assert.equal(normalizeVersion('refs/tags/v0.18.2'), '0.18.2');
    assert.equal(normalizeVersion('0.18.2'), '0.18.2');
    assert.throws(() => normalizeVersion('   '));
});

test('extractChangelogSection parses target release section and stops before next release', () => {
    const sample = [
        '# Changelog',
        '',
        '## [0.18.2] - 2026-12-01',
        '',
        '### Added',
        '',
        '- Feature A',
        '',
        '### Fixed',
        '',
        '- Bug B',
        '',
        '---',
        '',
        '## [0.18.1] - 2026-11-30',
        '',
        '- Older entry',
    ].join('\n');

    const section = extractChangelogSection(sample, 'v0.18.2');
    assert.ok(section);
    assert.equal(section.version, '0.18.2');
    assert.equal(section.date, '2026-12-01');
    assert.match(section.body, /Feature A/);
    assert.match(section.body, /Bug B/);
    assert.doesNotMatch(section.body, /Older entry/);
    assert.doesNotMatch(section.body, /---$/);
    assert.equal(extractChangelogSection(sample, 'v9.9.9'), null);
});

test('repository CHANGELOG.md contains non-empty release notes for current package.json version', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const changelog = fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
    const section = extractChangelogSection(changelog, `v${pkg.version}`);

    assert.ok(section, `Expected CHANGELOG.md to contain section for ${pkg.version}`);
    assert.ok(section.body.length > 20);

    const formatted = formatGitHubReleaseNotes(section, {
        repoUrl: 'https://github.com/example/cabin',
    });
    assert.match(formatted, /### Verification/);
    assert.match(formatted, /SHA256SUMS\.txt/);
    assert.match(
        formatted,
        new RegExp(`https://github\\.com/example/cabin/blob/v${pkg.version.replace(/\./g, '\\.')}/CHANGELOG\\.md`),
    );
});
