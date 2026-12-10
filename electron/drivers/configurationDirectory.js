import fs from 'node:fs';
import path from 'node:path';

const LOCATION_FILE = 'settings-location.json';
const CONFIG_ENTRIES = [
    'app-settings.json',
    'managed-proxies.json',
    'automation-settings.json',
    'Local State',
    'Preferences',
    'Local Storage',
    'Session Storage',
];

function samePath(a, b) {
    const normalize = (value) =>
        process.platform === 'win32' ? value.toLowerCase() : value;
    return normalize(path.resolve(a)) === normalize(path.resolve(b));
}

function contains(parent, child) {
    const relative = path.relative(parent, child);
    return (
        !relative ||
        (!relative.startsWith(`..${path.sep}`) &&
            relative !== '..' &&
            !path.isAbsolute(relative))
    );
}

function copyConfigurationEntry(source, target) {
    const stat = fs.lstatSync(source);
    if (stat.isSymbolicLink()) throw new Error('linked-configuration');
    if (stat.isDirectory()) {
        fs.mkdirSync(target);
        for (const name of fs.readdirSync(source)) {
            copyConfigurationEntry(
                path.join(source, name),
                path.join(target, name),
            );
        }
    } else if (stat.isFile()) {
        fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    } else {
        throw new Error('unsupported-configuration-entry');
    }
}

/** The locator contains only a directory path. Configuration payloads are never logged. */
export function createConfigurationDirectoryManager({
    appData,
    explicitDirectory = '',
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
        const temporary = `${locator}.${process.pid}.tmp`;
        fs.writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 });
        fs.renameSync(temporary, locator);
    };

    const validateTarget = (rawTarget) => {
        if (typeof rawTarget !== 'string' || !path.isAbsolute(rawTarget))
            throw new Error('invalid-directory');
        const target = fs.realpathSync(rawTarget);
        const source = fs.realpathSync(currentDirectory);
        if (
            !fs.statSync(target).isDirectory() ||
            contains(source, target) ||
            contains(target, source)
        )
            throw new Error('overlapping-directory');
        const entries = fs
            .readdirSync(target)
            .filter(
                (name) =>
                    !(
                        samePath(target, anchorDirectory) &&
                        name === LOCATION_FILE
                    ),
            );
        if (entries.length) throw new Error('directory-not-empty');
        fs.accessSync(target, fs.constants.W_OK);
        return target;
    };

    const migrate = (rawTarget) => {
        const target = validateTarget(rawTarget);
        const staging = fs.mkdtempSync(
            path.join(path.dirname(target), '.cabin-config-'),
        );
        try {
            for (const name of CONFIG_ENTRIES) {
                const source = path.join(currentDirectory, name);
                if (!fs.existsSync(source)) continue;
                copyConfigurationEntry(source, path.join(staging, name));
            }
            // Browser profiles, SQLite databases, and kernels stay at the original data path.
            const settingsFile = path.join(staging, 'app-settings.json');
            const settings = fs.existsSync(settingsFile)
                ? JSON.parse(fs.readFileSync(settingsFile, 'utf8'))
                : {};
            if (!settings.dataPath) settings.dataPath = currentDirectory;
            fs.writeFileSync(settingsFile, JSON.stringify(settings), {
                mode: 0o600,
            });
            validateTarget(target);
            for (const name of fs.readdirSync(staging)) {
                copyConfigurationEntry(
                    path.join(staging, name),
                    path.join(target, name),
                );
            }
            writeLocation({ directory: target });
            currentDirectory = target;
        } finally {
            // Only the unique staging directory created above is removed.
            fs.rmSync(staging, { recursive: true, force: true });
        }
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
                )
                    throw new Error('configuration-directory-unavailable');
                currentDirectory = state.directory;
                if (state.pendingDirectory) {
                    try {
                        migrate(state.pendingDirectory);
                    } catch (error) {
                        migrationFailed = true;
                        migrationFailureCode =
                            typeof error?.code === 'string'
                                ? error.code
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
        validateTarget,
        scheduleChange(target) {
            writeLocation({
                directory: currentDirectory,
                pendingDirectory: validateTarget(target),
            });
        },
        cancelChange() {
            writeLocation({ directory: currentDirectory });
        },
    };
}
