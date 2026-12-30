import fs from 'node:fs';
import path from 'node:path';
import {
    detectStorageDirectoryMode,
    isEphemeralChromiumLockName,
    isFilesystemRoot,
    isPathInsideOrSame,
    isSameDirectory,
} from '../domain/storagePathPolicy.js';

const LOCATION_FILE = 'settings-location.json';
const CONFIG_ENTRIES = [
    'app-settings.json',
    'managed-proxies.json',
    'automation-settings.json',
    'fill-preferences.json',
    'identity-vault.json',
    'Local State',
    'Preferences',
    'Local Storage',
    'Session Storage',
];
const DATA_FILES = [
    'chrome-environments.db',
    'chrome-environments.db-wal',
    'chrome-environments.db-shm',
    'config.json',
];

function copyStrictEntry(source, target) {
    const stat = fs.lstatSync(source);
    if (stat.isSymbolicLink()) throw new Error('linked-configuration');
    if (stat.isDirectory()) {
        fs.mkdirSync(target, { recursive: true });
        for (const name of fs.readdirSync(source)) {
            copyStrictEntry(path.join(source, name), path.join(target, name));
        }
    } else if (stat.isFile()) {
        fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    } else {
        throw new Error('unsupported-configuration-entry');
    }
}

function copyLogsDir(source, target) {
    const stat = fs.lstatSync(source);
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) {
        fs.mkdirSync(target, { recursive: true });
        for (const name of fs.readdirSync(source)) {
            copyLogsDir(path.join(source, name), path.join(target, name));
        }
    } else if (stat.isFile()) {
        fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    }
}

function copyDataTree(
    source,
    target,
    { rootRealPath, skipEphemeralLocks = false, preserveInternalSymlinks = false },
) {
    const baseName = path.basename(source);
    if (skipEphemeralLocks && isEphemeralChromiumLockName(baseName)) {
        return;
    }
    const stat = fs.lstatSync(source);
    if (stat.isSymbolicLink()) {
        if (!preserveInternalSymlinks) {
            throw new Error('linked-data');
        }
        const linkTarget = fs.readlinkSync(source);
        const resolvedLink = path.resolve(path.dirname(source), linkTarget);
        const realLinkTarget = fs.existsSync(resolvedLink)
            ? fs.realpathSync(resolvedLink)
            : resolvedLink;
        if (!isPathInsideOrSame(rootRealPath, realLinkTarget)) {
            throw new Error('linked-data');
        }
        fs.symlinkSync(linkTarget, target);
        return;
    }
    if (stat.isDirectory()) {
        fs.mkdirSync(target, { recursive: true });
        for (const name of fs.readdirSync(source)) {
            copyDataTree(path.join(source, name), path.join(target, name), {
                rootRealPath,
                skipEphemeralLocks,
                preserveInternalSymlinks,
            });
        }
    } else if (stat.isFile()) {
        fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    } else if (!skipEphemeralLocks) {
        throw new Error('unsupported-configuration-entry');
    }
}

function writeJsonAtomic(filePath, payload) {
    const temporary = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(payload), { mode: 0o600 });
    fs.renameSync(temporary, filePath);
}

/** The locator contains only a directory path. Configuration payloads are never logged. */
export function createConfigurationDirectoryManager({
    appData,
    explicitDirectory = '',
    installDirectory = '',
}) {
    const anchorDirectory = path.resolve(
        explicitDirectory || path.join(appData, 'Cabin'),
    );
    const legacyDirectory = explicitDirectory
        ? ''
        : ['multichrome', 'MultiChrome']
              .map((name) => path.join(appData, name))
              .find((directory) =>
                  fs.existsSync(path.join(directory, 'app-settings.json')),
              );
    const locator = path.join(anchorDirectory, LOCATION_FILE);
    fs.mkdirSync(anchorDirectory, { recursive: true });
    let currentDirectory = anchorDirectory;
    let migrationFailed = false;
    let migrationFailureCode = '';

    const writeLocation = (state) => {
        writeJsonAtomic(locator, state);
    };

    const resolveSourceDataDirectory = () => {
        const settingsFile = path.join(currentDirectory, 'app-settings.json');
        if (!fs.existsSync(settingsFile)) return currentDirectory;
        try {
            const parsed = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
            if (
                typeof parsed?.dataPath === 'string' &&
                path.isAbsolute(parsed.dataPath) &&
                fs.existsSync(parsed.dataPath) &&
                fs.statSync(parsed.dataPath).isDirectory()
            ) {
                return fs.realpathSync(parsed.dataPath);
            }
        } catch {
            // Fall back to currentDirectory if settings file is unreadable.
        }
        return currentDirectory;
    };

    const resolveTargetCandidate = (rawTarget, { allowCreate = false } = {}) => {
        if (typeof rawTarget !== 'string' || !path.isAbsolute(rawTarget)) {
            throw new Error('invalid-directory');
        }
        if (isFilesystemRoot(rawTarget)) {
            throw new Error('root-directory');
        }
        if (fs.existsSync(rawTarget)) {
            const stat = fs.statSync(rawTarget);
            if (!stat.isDirectory()) throw new Error('invalid-directory');
            const target = fs.realpathSync(rawTarget);
            if (isFilesystemRoot(target)) throw new Error('root-directory');
            fs.accessSync(target, fs.constants.W_OK);
            return { target, exists: true };
        }
        if (!allowCreate) {
            throw new Error('invalid-directory');
        }
        let cursor = path.resolve(rawTarget);
        const missing = [];
        while (!fs.existsSync(cursor)) {
            const parent = path.dirname(cursor);
            if (parent === cursor) throw new Error('invalid-directory');
            missing.push(path.basename(cursor));
            cursor = parent;
        }
        if (!fs.statSync(cursor).isDirectory()) {
            throw new Error('invalid-directory');
        }
        fs.accessSync(cursor, fs.constants.W_OK);
        const resolved = path.join(
            fs.realpathSync(cursor),
            ...missing.reverse(),
        );
        if (isFilesystemRoot(resolved)) throw new Error('root-directory');
        return { target: resolved, exists: false };
    };

    const inspectTarget = (
        rawTarget,
        { allowCreate = false, sourceDataDirectory = '' } = {},
    ) => {
        const { target, exists } = resolveTargetCandidate(rawTarget, {
            allowCreate,
        });
        if (installDirectory && fs.existsSync(installDirectory)) {
            const installReal = fs.realpathSync(installDirectory);
            if (
                isPathInsideOrSame(installReal, target) ||
                isPathInsideOrSame(target, installReal)
            ) {
                throw new Error('install-directory');
            }
        }
        const source = fs.realpathSync(currentDirectory);
        if (
            isPathInsideOrSame(source, target) ||
            isPathInsideOrSame(target, source)
        ) {
            throw new Error('overlapping-directory');
        }
        const effectiveSourceData =
            sourceDataDirectory || resolveSourceDataDirectory();
        if (effectiveSourceData && fs.existsSync(effectiveSourceData)) {
            const sourceDataReal = fs.realpathSync(effectiveSourceData);
            if (!isSameDirectory(source, sourceDataReal)) {
                if (isSameDirectory(target, sourceDataReal)) {
                    const hasConfig = fs.existsSync(
                        path.join(target, 'app-settings.json'),
                    );
                    return {
                        target,
                        mode: hasConfig ? 'switch' : 'merge-config',
                        exists: true,
                    };
                }
                if (
                    isPathInsideOrSame(sourceDataReal, target) ||
                    isPathInsideOrSame(target, sourceDataReal)
                ) {
                    throw new Error('overlapping-directory');
                }
            }
        }
        if (!exists) {
            return { target, mode: 'migrate', exists: false };
        }
        const mode = detectStorageDirectoryMode({
            entries: fs.readdirSync(target),
            isAnchorDir: isSameDirectory(target, anchorDirectory),
        });
        if (mode === 'non-empty') {
            throw new Error('directory-not-empty');
        }
        return { target, mode, exists: true };
    };

    const validateTarget = (rawTarget, options = {}) =>
        inspectTarget(rawTarget, options).target;

    const migrate = (rawTarget, { allowCreate = false } = {}) => {
        const sourceDataDir = resolveSourceDataDirectory();
        const inspection = inspectTarget(rawTarget, {
            allowCreate,
            sourceDataDirectory: sourceDataDir,
        });
        if (inspection.mode !== 'migrate') {
            throw new Error('directory-not-empty');
        }
        const { target, exists } = inspection;
        let createdTarget = false;
        if (!exists) {
            fs.mkdirSync(target, { recursive: true });
            createdTarget = true;
        }
        const staging = fs.mkdtempSync(path.join(target, '.cabin-staging-'));
        const stagingName = path.basename(staging);
        let committed = false;
        try {
            for (const name of CONFIG_ENTRIES) {
                const source = path.join(currentDirectory, name);
                if (!fs.existsSync(source)) continue;
                copyStrictEntry(source, path.join(staging, name));
            }
            const sourceLogs = path.join(currentDirectory, 'logs');
            if (fs.existsSync(sourceLogs)) {
                copyLogsDir(sourceLogs, path.join(staging, 'logs'));
            }
            for (const name of DATA_FILES) {
                const source = path.join(sourceDataDir, name);
                const dest = path.join(staging, name);
                if (!fs.existsSync(source) || fs.existsSync(dest)) continue;
                copyStrictEntry(source, dest);
            }
            const sourceEnvironments = path.join(sourceDataDir, 'environments');
            if (fs.existsSync(sourceEnvironments)) {
                copyDataTree(
                    sourceEnvironments,
                    path.join(staging, 'environments'),
                    {
                        rootRealPath: fs.realpathSync(sourceEnvironments),
                        skipEphemeralLocks: true,
                        preserveInternalSymlinks: true,
                    },
                );
            }
            const sourceKernels = path.join(sourceDataDir, 'kernels');
            if (fs.existsSync(sourceKernels)) {
                copyDataTree(sourceKernels, path.join(staging, 'kernels'), {
                    rootRealPath: fs.realpathSync(sourceKernels),
                    skipEphemeralLocks: false,
                    preserveInternalSymlinks: true,
                });
            }

            const sourceSettingsFile = path.join(
                currentDirectory,
                'app-settings.json',
            );
            const hadSourceSettings = fs.existsSync(sourceSettingsFile);
            const stagedSettingsFile = path.join(staging, 'app-settings.json');
            const settings = fs.existsSync(stagedSettingsFile)
                ? JSON.parse(fs.readFileSync(stagedSettingsFile, 'utf8'))
                : {};
            settings.dataPath = target;
            if (!hadSourceSettings) {
                settings.initialSetupCompleted = false;
            } else if (settings.initialSetupCompleted === undefined) {
                settings.initialSetupCompleted = true;
            }
            fs.writeFileSync(stagedSettingsFile, JSON.stringify(settings), {
                mode: 0o600,
            });

            const concurrentEntries = fs
                .readdirSync(target)
                .filter(
                    (name) =>
                        name !== stagingName &&
                        !(
                            isSameDirectory(target, anchorDirectory) &&
                            name === LOCATION_FILE
                        ),
                );
            if (concurrentEntries.length > 0) {
                throw new Error('directory-not-empty');
            }

            for (const name of fs.readdirSync(staging)) {
                fs.renameSync(
                    path.join(staging, name),
                    path.join(target, name),
                );
            }
            writeLocation({ directory: target });
            currentDirectory = target;
            committed = true;
        } finally {
            fs.rmSync(staging, { recursive: true, force: true });
            if (!committed && createdTarget) {
                try {
                    fs.rmdirSync(target);
                } catch {
                    // Keep target if anything else wrote into it concurrently.
                }
            }
        }
    };

    const pointToEmpty = (rawTarget, { allowCreate = false } = {}) => {
        const sourceDataDir = resolveSourceDataDirectory();
        const inspection = inspectTarget(rawTarget, {
            allowCreate,
            sourceDataDirectory: sourceDataDir,
        });
        if (inspection.mode !== 'migrate') {
            throw new Error('directory-not-empty');
        }
        const { target, exists } = inspection;
        let createdTarget = false;
        let committed = false;
        try {
            if (!exists) {
                fs.mkdirSync(target, { recursive: true });
                createdTarget = true;
            }
            const concurrentEntries = fs
                .readdirSync(target)
                .filter(
                    (name) =>
                        !(
                            isSameDirectory(target, anchorDirectory) &&
                            name === LOCATION_FILE
                        ),
                );
            if (concurrentEntries.length > 0) {
                throw new Error('directory-not-empty');
            }
            const sourceSettingsFile = path.join(
                currentDirectory,
                'app-settings.json',
            );
            const hadSourceSettings = fs.existsSync(sourceSettingsFile);
            let sourceSettings = {};
            if (hadSourceSettings) {
                try {
                    sourceSettings = JSON.parse(
                        fs.readFileSync(sourceSettingsFile, 'utf8'),
                    );
                } catch {
                    sourceSettings = {};
                }
            }
            const nextSettings = {
                dataPath: target,
                initialSetupCompleted:
                    !hadSourceSettings ||
                    sourceSettings?.initialSetupCompleted === false
                        ? false
                        : true,
            };
            if (
                sourceSettings?.locale === 'zh-CN' ||
                sourceSettings?.locale === 'en-US'
            ) {
                nextSettings.locale = sourceSettings.locale;
            }
            writeJsonAtomic(path.join(target, 'app-settings.json'), nextSettings);
            writeLocation({ directory: target });
            currentDirectory = target;
            committed = true;
        } finally {
            if (!committed && createdTarget) {
                try {
                    fs.rmdirSync(target);
                } catch {
                    // Keep target if anything else wrote into it concurrently.
                }
            }
        }
    };

    const mergeConfigIntoDataDir = (rawTarget) => {
        const sourceDataDir = resolveSourceDataDirectory();
        const inspection = inspectTarget(rawTarget, {
            allowCreate: false,
            sourceDataDirectory: sourceDataDir,
        });
        if (inspection.mode !== 'merge-config') {
            throw new Error('directory-not-empty');
        }
        const { target } = inspection;
        const staging = fs.mkdtempSync(path.join(target, '.cabin-staging-'));
        try {
            for (const name of CONFIG_ENTRIES) {
                const source = path.join(currentDirectory, name);
                if (!fs.existsSync(source)) continue;
                copyStrictEntry(source, path.join(staging, name));
            }
            const sourceLogs = path.join(currentDirectory, 'logs');
            if (
                fs.existsSync(sourceLogs) &&
                !fs.existsSync(path.join(target, 'logs'))
            ) {
                copyLogsDir(sourceLogs, path.join(staging, 'logs'));
            }
            const sourceSettingsFile = path.join(
                currentDirectory,
                'app-settings.json',
            );
            const hadSourceSettings = fs.existsSync(sourceSettingsFile);
            const stagedSettingsFile = path.join(staging, 'app-settings.json');
            const settings = fs.existsSync(stagedSettingsFile)
                ? JSON.parse(fs.readFileSync(stagedSettingsFile, 'utf8'))
                : {};
            settings.dataPath = target;
            if (!hadSourceSettings) {
                settings.initialSetupCompleted = false;
            } else if (settings.initialSetupCompleted === undefined) {
                settings.initialSetupCompleted = true;
            }
            fs.writeFileSync(stagedSettingsFile, JSON.stringify(settings), {
                mode: 0o600,
            });

            const stagedNames = fs.readdirSync(staging);
            for (const name of stagedNames) {
                if (fs.existsSync(path.join(target, name))) {
                    throw new Error('directory-not-empty');
                }
            }
            for (const name of stagedNames) {
                fs.renameSync(
                    path.join(staging, name),
                    path.join(target, name),
                );
            }
            writeLocation({ directory: target });
            currentDirectory = target;
        } finally {
            fs.rmSync(staging, { recursive: true, force: true });
        }
    };

    const switchToExisting = (rawTarget) => {
        const sourceDataDir = resolveSourceDataDirectory();
        const inspection = inspectTarget(rawTarget, {
            allowCreate: false,
            sourceDataDirectory: sourceDataDir,
        });
        if (inspection.mode !== 'switch') {
            throw new Error('invalid-directory');
        }
        const { target } = inspection;
        const isSelfContained =
            fs.existsSync(path.join(target, 'chrome-environments.db')) ||
            fs.existsSync(path.join(target, 'environments')) ||
            fs.existsSync(path.join(target, 'kernels'));
        const settingsFile = path.join(target, 'app-settings.json');
        if (
            isSelfContained &&
            fs.existsSync(settingsFile) &&
            !fs.lstatSync(settingsFile).isSymbolicLink()
        ) {
            try {
                const settings = JSON.parse(
                    fs.readFileSync(settingsFile, 'utf8'),
                );
                const rawDataPath =
                    typeof settings?.dataPath === 'string'
                        ? settings.dataPath.trim()
                        : '';
                const existingExternalDataOnly =
                    rawDataPath &&
                    path.isAbsolute(rawDataPath) &&
                    fs.existsSync(rawDataPath) &&
                    !fs.existsSync(path.join(rawDataPath, 'app-settings.json'));
                if (
                    settings &&
                    typeof settings === 'object' &&
                    !existingExternalDataOnly &&
                    (!rawDataPath || !isSameDirectory(rawDataPath, target))
                ) {
                    settings.dataPath = target;
                    writeJsonAtomic(settingsFile, settings);
                }
            } catch {
                // Never fail or overwrite a corrupt settings file during switch.
            }
        }
        writeLocation({ directory: target });
        currentDirectory = target;
    };

    return {
        anchorDirectory,
        lockDirectory: legacyDirectory || anchorDirectory,
        get migrationFailed() {
            return migrationFailed;
        },
        get migrationFailureCode() {
            return migrationFailureCode;
        },
        resolve() {
            if (fs.existsSync(locator)) {
                const state = JSON.parse(fs.readFileSync(locator, 'utf8'));
                if (
                    typeof state.directory !== 'string' ||
                    !path.isAbsolute(state.directory) ||
                    !fs.existsSync(state.directory)
                ) {
                    throw new Error('configuration-directory-unavailable');
                }
                currentDirectory = state.directory;
                if (state.pendingDirectory) {
                    try {
                        if (state.pendingMode === 'switch') {
                            switchToExisting(state.pendingDirectory);
                        } else if (state.pendingMode === 'merge-config') {
                            mergeConfigIntoDataDir(state.pendingDirectory);
                        } else if (state.pendingMode === 'point') {
                            pointToEmpty(state.pendingDirectory, {
                                allowCreate: Boolean(state.pendingAllowCreate),
                            });
                        } else {
                            migrate(state.pendingDirectory, {
                                allowCreate: Boolean(state.pendingAllowCreate),
                            });
                        }
                    } catch (error) {
                        migrationFailed = true;
                        migrationFailureCode =
                            typeof error?.code === 'string' && error.code
                                ? error.code
                                : typeof error?.message === 'string' &&
                                    error.message
                                  ? error.message
                                  : 'copy-failed';
                        writeLocation({ directory: currentDirectory });
                    }
                }
            } else if (
                !explicitDirectory &&
                legacyDirectory &&
                !fs.existsSync(path.join(anchorDirectory, 'app-settings.json'))
            ) {
                currentDirectory = legacyDirectory;
            }
            fs.mkdirSync(currentDirectory, { recursive: true });
            return currentDirectory;
        },
        inspectTarget,
        validateTarget,
        scheduleChange(target, options = {}) {
            const inspected = inspectTarget(target, options);
            const copyData = options?.copyData === true;
            const pendingMode =
                inspected.mode === 'switch'
                    ? 'switch'
                    : inspected.mode === 'merge-config'
                      ? 'merge-config'
                      : copyData
                        ? 'migrate'
                        : 'point';
            writeLocation({
                directory: currentDirectory,
                pendingDirectory: inspected.target,
                pendingMode,
                pendingAllowCreate: Boolean(options?.allowCreate),
            });
            return { ...inspected, pendingMode };
        },
        cancelChange() {
            writeLocation({ directory: currentDirectory });
        },
    };
}
