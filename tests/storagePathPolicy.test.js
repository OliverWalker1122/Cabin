import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    detectStorageDirectoryMode,
    extractManagedKernelSubpath,
    extractManagedProfileSubpath,
    isEphemeralChromiumLockName,
    isFilesystemRoot,
    isPathInsideOrSame,
    isSameDirectory,
    resolveKernelEntryPaths,
    resolveProfileDataDir,
    suggestUnifiedDataDirectory,
    toRelativeKernelSubpath,
} from '../electron/domain/storagePathPolicy.js';
import { KernelManager } from '../electron/services/kernelService.js';

test('storagePathPolicy handles Windows and POSIX path containment and roots', () => {
    assert.equal(isSameDirectory('D:\\CabinData\\', 'd:\\cabindata', 'win32'), true);
    assert.equal(isSameDirectory('/opt/Cabin', '/opt/cabin', 'linux'), false);

    assert.equal(
        isPathInsideOrSame('D:\\Apps\\Cabin', 'd:\\apps\\cabin\\data', 'win32'),
        true,
    );
    assert.equal(
        isPathInsideOrSame('D:\\Apps\\Cabin', 'D:\\CabinData', 'win32'),
        false,
    );
    assert.equal(
        isPathInsideOrSame('C:\\Users\\demo\\Cabin', 'D:\\CabinData', 'win32'),
        false,
    );
    assert.equal(isPathInsideOrSame('/opt/cabin', '/opt/cabin/sub', 'linux'), true);
    assert.equal(isPathInsideOrSame('/opt/cabin', '/opt/cabin-data', 'linux'), false);

    assert.equal(isFilesystemRoot('D:\\', 'win32'), true);
    assert.equal(isFilesystemRoot('C:/', 'win32'), true);
    assert.equal(isFilesystemRoot('D:\\CabinData', 'win32'), false);
    assert.equal(isFilesystemRoot('/', 'linux'), true);
    assert.equal(isFilesystemRoot('/home/demo/Cabin', 'linux'), false);
});

test('resolveProfileDataDir relocates copied or moved profiles even when backup remains', () => {
    const oldPath = 'C:\\Users\\demo\\AppData\\Roaming\\Cabin\\environments\\a1b2c3d4';
    const currentAppData = 'D:\\CabinData';
    const relocatedPath = 'D:\\CabinData\\environments\\a1b2c3d4';

    assert.equal(
        extractManagedProfileSubpath(oldPath, 'win32'),
        'a1b2c3d4',
    );
    assert.equal(
        extractManagedProfileSubpath('environments/a1b2c3d4', 'win32'),
        'a1b2c3d4',
    );
    assert.equal(
        extractManagedProfileSubpath('C:\\Cabin\\environments\\..\\escape', 'win32'),
        null,
    );

    const copied = resolveProfileDataDir({
        storedDataDir: oldPath,
        currentAppDataPath: currentAppData,
        currentTargetExists: (candidate) => candidate === relocatedPath,
        storedTargetExists: () => true,
        platform: 'win32',
    });
    assert.deepEqual(copied, { dataDir: relocatedPath, relocated: true });

    const moved = resolveProfileDataDir({
        storedDataDir: oldPath,
        currentAppDataPath: currentAppData,
        currentTargetExists: () => false,
        storedTargetExists: () => false,
        platform: 'win32',
    });
    assert.deepEqual(moved, { dataDir: relocatedPath, relocated: true });

    const relative = resolveProfileDataDir({
        storedDataDir: 'environments/a1b2c3d4',
        currentAppDataPath: currentAppData,
        currentTargetExists: () => false,
        storedTargetExists: () => false,
        platform: 'win32',
    });
    assert.deepEqual(relative, { dataDir: relocatedPath, relocated: true });

    const externalCustom = resolveProfileDataDir({
        storedDataDir: 'F:\\ExternalProfile',
        currentAppDataPath: currentAppData,
        currentTargetExists: () => false,
        storedTargetExists: () => true,
        platform: 'win32',
    });
    assert.deepEqual(externalCustom, {
        dataDir: 'F:\\ExternalProfile',
        relocated: false,
    });
});

test('resolveKernelEntryPaths relocates managed kernels and keeps external imports intact', () => {
    const currentKernelsDir = 'D:\\CabinData\\kernels';
    const relocatedExe =
        'D:\\CabinData\\kernels\\fingerprint-chromium-142\\chrome.exe';
    const relocatedDir =
        'D:\\CabinData\\kernels\\fingerprint-chromium-142';

    assert.equal(
        extractManagedKernelSubpath(
            'C:\\Users\\demo\\Cabin\\kernels\\sing-box\\sing-box-1.14.4\\sing-box.exe',
            'win32',
        ),
        'sing-box\\sing-box-1.14.4\\sing-box.exe',
    );
    assert.equal(
        toRelativeKernelSubpath(relocatedExe, currentKernelsDir, 'win32'),
        'fingerprint-chromium-142/chrome.exe',
    );

    // Legacy manifest without relative fields, while old C: backup still exists
    const relocated = resolveKernelEntryPaths(
        {
            id: 'fp-142',
            installDir:
                'C:\\Users\\demo\\Cabin\\kernels\\fingerprint-chromium-142',
            executablePath:
                'C:\\Users\\demo\\Cabin\\kernels\\fingerprint-chromium-142\\chrome.exe',
        },
        currentKernelsDir,
        () => true,
        'win32',
    );
    assert.equal(relocated.executablePath, relocatedExe);
    assert.equal(relocated.installDir, relocatedDir);
    assert.equal(
        relocated.relativeExecutablePath,
        'fingerprint-chromium-142/chrome.exe',
    );

    // Malicious traversal in relativeExecutablePath is ignored
    const rejectedTraversal = resolveKernelEntryPaths(
        {
            id: 'bad',
            installDir: 'F:\\External',
            executablePath: 'F:\\External\\chrome.exe',
            relativeExecutablePath: '..\\..\\Windows\\System32\\cmd.exe',
        },
        currentKernelsDir,
        (target) => target === 'F:\\External\\chrome.exe',
        'win32',
    );
    assert.equal(rejectedTraversal.executablePath, 'F:\\External\\chrome.exe');
    assert.equal(rejectedTraversal.relativeExecutablePath, undefined);
});

test('suggestUnifiedDataDirectory recommends sibling data folder on non-system Windows install drive', () => {
    assert.equal(
        suggestUnifiedDataDirectory({
            execPath: 'D:\\Apps\\Cabin\\Cabin.exe',
            appDataPath: 'C:\\Users\\demo\\AppData\\Roaming',
            currentDirectory: 'C:\\Users\\demo\\AppData\\Roaming\\Cabin',
            isPackaged: true,
            platform: 'win32',
        }),
        'D:\\CabinData',
    );
    // Already moved to D: -> no recommendation needed
    assert.equal(
        suggestUnifiedDataDirectory({
            execPath: 'D:\\Apps\\Cabin\\Cabin.exe',
            appDataPath: 'C:\\Users\\demo\\AppData\\Roaming',
            currentDirectory: 'D:\\MyCabin',
            isPackaged: true,
            platform: 'win32',
        }),
        null,
    );
    // Installed on C: -> no recommendation
    assert.equal(
        suggestUnifiedDataDirectory({
            execPath: 'C:\\Program Files\\Cabin\\Cabin.exe',
            appDataPath: 'C:\\Users\\demo\\AppData\\Roaming',
            currentDirectory: 'C:\\Users\\demo\\AppData\\Roaming\\Cabin',
            isPackaged: true,
            platform: 'win32',
        }),
        null,
    );
    // Non-Windows or unpackaged -> null
    assert.equal(
        suggestUnifiedDataDirectory({
            execPath: 'D:\\Apps\\Cabin\\Cabin.exe',
            appDataPath: 'C:\\Users\\demo\\AppData\\Roaming',
            currentDirectory: 'C:\\Users\\demo\\AppData\\Roaming\\Cabin',
            isPackaged: false,
            platform: 'win32',
        }),
        null,
    );
    assert.equal(
        suggestUnifiedDataDirectory({
            execPath: '/opt/cabin/cabin',
            appDataPath: '/home/demo/.config',
            currentDirectory: '/home/demo/.config/Cabin',
            isPackaged: true,
            platform: 'linux',
        }),
        null,
    );
});

test('detectStorageDirectoryMode distinguishes empty, existing Cabin, and unrelated non-empty folders', () => {
    assert.equal(
        detectStorageDirectoryMode({ entries: [], isAnchorDir: false }),
        'migrate',
    );
    assert.equal(
        detectStorageDirectoryMode({
            entries: ['settings-location.json'],
            isAnchorDir: true,
        }),
        'migrate',
    );
    assert.equal(
        detectStorageDirectoryMode({
            entries: ['app-settings.json', 'environments'],
            isAnchorDir: false,
        }),
        'switch',
    );
    assert.equal(
        detectStorageDirectoryMode({
            entries: ['chrome-environments.db'],
            isAnchorDir: false,
        }),
        'switch',
    );
    assert.equal(
        detectStorageDirectoryMode({
            entries: ['notes.txt'],
            isAnchorDir: false,
        }),
        'non-empty',
    );
    assert.equal(isEphemeralChromiumLockName('SingletonLock'), true);
    assert.equal(isEphemeralChromiumLockName('lockfile'), true);
    assert.equal(isEphemeralChromiumLockName('Preferences'), false);
});

test('KernelManager relocates copied kernels manifest to active data directory even while source exists', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cabin-kernel-reloc-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));

    const sourceData = path.join(root, 'source-data');
    const copiedData = path.join(root, 'copied-data');
    const sourceExe = path.join(
        sourceData,
        'kernels',
        'fingerprint-chromium-142.0.0.1',
        'chrome.exe',
    );
    const sourceSb = path.join(
        sourceData,
        'kernels',
        'sing-box',
        'sing-box-1.14.4',
        'sing-box.exe',
    );
    fs.mkdirSync(path.dirname(sourceExe), { recursive: true });
    fs.mkdirSync(path.dirname(sourceSb), { recursive: true });
    fs.writeFileSync(sourceExe, 'synthetic-fp');
    fs.writeFileSync(sourceSb, 'synthetic-sb');

    const sourceManager = new KernelManager({ getDataPath: () => sourceData });
    sourceManager.writeManifest({
        activeKernelId: 'fp-1',
        kernels: [
            {
                id: 'fp-1',
                name: 'Synthetic FP',
                version: '142.0.0.1',
                installDir: path.dirname(sourceExe),
                executablePath: sourceExe,
                source: 'github-release',
            },
        ],
        activeSingboxId: 'sb-1',
        singboxKernels: [
            {
                id: 'sb-1',
                name: 'Synthetic SB',
                version: '1.14.4',
                installDir: path.dirname(sourceSb),
                executablePath: sourceSb,
                source: 'github-release',
            },
        ],
    });

    // Copy entire kernels folder to a new location while keeping sourceData intact
    fs.cpSync(path.join(sourceData, 'kernels'), path.join(copiedData, 'kernels'), {
        recursive: true,
    });

    const copiedManager = new KernelManager({ getDataPath: () => copiedData });
    const activeKernel = copiedManager.getActiveKernel();
    const activeSingbox = copiedManager.getActiveSingbox();

    assert.equal(
        activeKernel?.executablePath,
        path.join(
            copiedData,
            'kernels',
            'fingerprint-chromium-142.0.0.1',
            'chrome.exe',
        ),
    );
    assert.equal(
        activeSingbox?.executablePath,
        path.join(
            copiedData,
            'kernels',
            'sing-box',
            'sing-box-1.14.4',
            'sing-box.exe',
        ),
    );
});
