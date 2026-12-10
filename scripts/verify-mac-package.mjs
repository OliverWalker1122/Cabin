import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

const exec = promisify(execFile);
const run = (file, args) => exec(file, args, { timeout: 120_000, maxBuffer: 2 * 1024 * 1024 });

export function validateMacSignature(metadata, entitlements) {
    assert.match(metadata, /^Signature=adhoc$/m, 'Expected an explicit ad-hoc signature');
    assert.match(metadata, /^CodeDirectory .*flags=.*\bruntime\b/m, 'Hardened Runtime must remain enabled');
    for (const key of ['allow-jit', 'disable-library-validation']) {
        const pattern = new RegExp(`<key>com\\.apple\\.security\\.cs\\.${key}</key>\\s*<true\\s*/>`);
        assert.match(entitlements, pattern, `Missing required entitlement: ${key}`);
    }
    const hash = /^CDHash=([a-f0-9]{40})$/m.exec(metadata)?.[1];
    assert.ok(hash, 'Missing signed CodeDirectory hash');
    return hash;
}

async function verifyApp(app, version) {
    await run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
    await run('codesign', ['--verify', '--strict', path.join(app,
        'Contents/Resources/app.asar.unpacked/node_modules/better-sqlite3/prebuilds/darwin-arm64.node')]);
    const metadata = await run('codesign', ['--display', '--verbose=4', app]);
    const entitlements = await run('codesign', ['--display', '--entitlements', '-', '--xml', app]);
    const actualVersion = await run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', path.join(app, 'Contents/Info.plist')]);
    assert.equal(actualVersion.stdout.trim(), version);
    return validateMacSignature(metadata.stderr + metadata.stdout, entitlements.stdout);
}

async function main() {
    assert.equal(process.platform, 'darwin', 'macOS package verification requires a macOS build host');
    const { version } = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'));
    const directory = await fs.realpath(process.argv[2] || 'release');
    const names = await fs.readdir(directory);
    const select = extension => {
        const matches = names.filter(name => name.startsWith(`Cabin-${version}-arm64`) && name.endsWith(extension));
        assert.equal(matches.length, 1, `Expected one ${extension} for ${version}`);
        return path.join(directory, matches[0]);
    };
    const dmg = select('.dmg');
    const zip = select('.zip');
    const originalHash = await verifyApp(path.join(directory, 'mac-arm64/Cabin.app'), version);
    const parent = await fs.realpath(os.tmpdir());
    const temporary = await fs.mkdtemp(path.join(parent, 'cabin-mac-package-'));
    const mount = path.join(temporary, 'mount');
    let mounted = false;
    try {
        const extracted = path.join(temporary, 'zip');
        await fs.mkdir(extracted);
        await run('ditto', ['-x', '-k', zip, extracted]);
        assert.equal(await verifyApp(path.join(extracted, 'Cabin.app'), version), originalHash,
            'ZIP must contain the same signed application');
        await run('hdiutil', ['verify', dmg]);
        await fs.mkdir(mount);
        mounted = true;
        await run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, dmg]);
        assert.equal(await verifyApp(path.join(mount, 'Cabin.app'), version), originalHash,
            'DMG must contain the same signed application');
        console.log(`[PASS] macOS ${version}: app, ZIP and DMG signatures, entitlements and version verified; no GUI launch or Apple notarization claimed.`);
    } finally {
        // Never recursively remove a directory while a disk image might still be mounted there.
        if (mounted) await run('hdiutil', ['detach', mount]);
        assert.equal(path.dirname(temporary), parent);
        assert.ok(path.basename(temporary).startsWith('cabin-mac-package-'));
        await fs.rm(temporary, { recursive: true, force: true });
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main().catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
