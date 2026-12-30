const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');

const workspace = path.resolve(__dirname, '..');

async function packageWindows({ outputDirectory, expectedVersion } = {}) {
    // Use the builder API: its CLI implicitly loads electron-builder.env.
    // This local installer never signs, discovers credentials, or publishes.
    for (const variable of [
        'CSC_LINK',
        'WIN_CSC_LINK',
        'CSC_KEY_PASSWORD',
        'WIN_CSC_KEY_PASSWORD',
        'GH_TOKEN',
        'GITHUB_TOKEN',
    ])
        delete process.env[variable];
    process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
    process.env.SKIP_DOTENV = 'true';
    process.env.DOTENV_CONFIG_PATH = '/dev/null';

    const { build, Platform, Arch } = require('electron-builder');
    const asar = require('@electron/asar');
    const packageJson = JSON.parse(
        fs.readFileSync(path.join(workspace, 'package.json'), 'utf8'),
    );
    if (expectedVersion && packageJson.version !== expectedVersion) {
        throw new Error('Unexpected application version');
    }
    const output = path.resolve(
        workspace,
        outputDirectory || packageJson.build.directories.output,
    );

    await build({
        projectDir: workspace,
        targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
        publish: 'never',
        config: {
            directories: { output },
            win: {
                // Resource editing writes the icon and version into the application executable.
                // Signing remains disabled through this explicit no-op signer.
                signAndEditExecutable: true,
                forceCodeSigning: false,
                signtoolOptions: { sign: async () => {} },
            },
        },
    });

    const unpacked = path.join(output, 'win-unpacked');
    const executable = path.join(
        unpacked,
        `${packageJson.build.productName}.exe`,
    );
    if (!fs.existsSync(executable)) {
        throw new Error('Missing branded Windows executable');
    }
    const resources = path.join(unpacked, 'resources');
    // Third-party binaries (sing-box and fingerprint-chromium) are downloaded on demand
    // by the user inside Settings from official GitHub Releases with SHA-256 verification.
    if (fs.existsSync(path.join(resources, 'sing-box', 'sing-box.exe'))) {
        throw new Error('Installer should not bundle third-party sing-box binary');
    }

    for (const name of ['manifest.json', 'content.js', 'worker.js']) {
        const source = fs.readFileSync(path.join('extensions', 'cabin-fill', name));
        const bundled = fs.readFileSync(path.join(resources, 'cabin-fill', name));
        if (!source.equals(bundled)) throw new Error('Cabin fill helper mismatch');
    }
    const archive = path.join(resources, 'app.asar');
    const bundledPackage = JSON.parse(
        asar.extractFile(archive, 'package.json').toString(),
    );
    if (
        bundledPackage.name !== packageJson.name ||
        bundledPackage.version !== packageJson.version
    ) {
        throw new Error('Bundled application name or version mismatch');
    }
    for (const name of ['icon.ico', 'icon.png']) {
        const iconPath = path.join('assets', name);
        if (
            !asar
                .extractFile(archive, iconPath)
                .equals(fs.readFileSync(path.join(workspace, iconPath)))
        ) {
            throw new Error(
                'Bundled window icon does not match the source asset',
            );
        }
    }
    const files = asar
        .listPackage(archive)
        .map((file) => file.replaceAll('\\', '/'));
    for (const relPath of [
        'domain/fingerprintProfile.js',
        'domain/managedProxyArgs.js',
        'domain/singboxConfig.js',
        'domain/storagePathPolicy.js',
        'domain/kernelManifest.json',
        'domain/browserCatalog.js',
        'drivers/browserCatalogStore.js',
        'drivers/browserCatalogSignature.js',
        'drivers/sigstoreRoot.json',
        'repositories/environmentRepository.js',
        'repositories/proxyRepository.js',
        'drivers/singboxCore.js',
        'drivers/proxyExitProbe.js',
        'services/environmentService.js',
        'services/desktopCli.js',
        'services/cliAccess.js',
        'transport/cliPipe.js',
        'drivers/cliBrowser.js',
        'services/vaultService.js',
        'services/desktopFill.js',
        'services/inlineSuggestions.js',
        'drivers/suggestionWorker.js',
        'drivers/standardForm.js',
        'drivers/checkoutFrames.js',
        'services/identityBroker.js',
        'services/profileAssistance.js',
        'services/proxySubscriptions.js',
        'drivers/projectBinding.js',
        'drivers/profileDirectory.js',
        'drivers/chromeMigration.js',
        'drivers/consentedForm.js',
        'ipc/vaultIpc.js',
        'ipc/workspaceIpc.js',
        'ipc/projectIpc.js',
        'services/proxyService.js',
        'services/kernelService.js',
        'app/applicationLogs.js',
    ]) {
        if (!files.some((file) => file.endsWith(`/electron/${relPath}`))) {
            throw new Error(`Missing bundled application module: ${relPath}`);
        }
    }
    const runtime = path.join(resources, 'playwright-core', 'index.mjs');
    const { pathToFileURL } = require('node:url');
    if (typeof (await import(pathToFileURL(runtime).href)).chromium?.connectOverCDP !== 'function') {
        throw new Error('Missing browser client');
    }
    const { CABIN_SKILL_FILES } = await import('../electron/drivers/installSkill.js');
    for (const name of CABIN_SKILL_FILES) {
        const skill = path.join('skills', 'cabin', name);
        const original = fs.readFileSync(path.join(workspace, skill));
        if (
            !asar.extractFile(archive, skill).equals(original) ||
            !fs.readFileSync(path.join(resources, 'standalone', skill)).equals(original)
        ) {
            throw new Error('Packaged skill mismatch: ' + name);
        }
    }
    const { verifyPackagedBridge } = await import('./verify-mcp-clients.mjs');
    await verifyPackagedBridge(resources);
    console.log('WINDOWS_PACKAGE_VERIFIED');
    return output;
}

module.exports = { packageWindows };

if (require.main === module) {
    const { values } = parseArgs({ options: { output: { type: 'string' } } });
    packageWindows({ outputDirectory: values.output }).catch(() => {
        console.error('WINDOWS_PACKAGE_FAILED');
        process.exitCode = 1;
    });
}
