import path from 'node:path';

const LOCATION_FILE = 'settings-location.json';
const CABIN_MARKER_FILES = new Set([
    'app-settings.json',
    'identity-vault.json',
    'chrome-environments.db',
]);
const EPHEMERAL_CHROMIUM_LOCK_NAMES = new Set([
    'SingletonLock',
    'SingletonSocket',
    'SingletonCookie',
    'lockfile',
    'DevToolsActivePort',
]);

function getPathModule(platform = process.platform) {
    return platform === 'win32' ? path.win32 : path.posix;
}

export function normalizePathForCompare(value, platform = process.platform) {
    if (typeof value !== 'string' || !value.trim()) return '';
    const pathMod = getPathModule(platform);
    const resolved = pathMod.resolve(value);
    const root = pathMod.parse(resolved).root;
    let normalized = resolved;
    while (
        normalized.length > root.length &&
        (normalized.endsWith('/') || normalized.endsWith('\\'))
    ) {
        normalized = normalized.slice(0, -1);
    }
    return platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function isSameDirectory(a, b, platform = process.platform) {
    if (typeof a !== 'string' || typeof b !== 'string' || !a.trim() || !b.trim()) {
        return false;
    }
    return (
        normalizePathForCompare(a, platform) ===
        normalizePathForCompare(b, platform)
    );
}

export function isPathInsideOrSame(parent, child, platform = process.platform) {
    if (
        typeof parent !== 'string' ||
        typeof child !== 'string' ||
        !parent.trim() ||
        !child.trim()
    ) {
        return false;
    }
    const pathMod = getPathModule(platform);
    const normParent = normalizePathForCompare(parent, platform);
    const normChild = normalizePathForCompare(child, platform);
    if (!normParent || !normChild) return false;
    const relative = pathMod.relative(normParent, normChild);
    return (
        relative === '' ||
        (!relative.startsWith(`..${pathMod.sep}`) &&
            relative !== '..' &&
            !pathMod.isAbsolute(relative))
    );
}

export function isFilesystemRoot(targetPath, platform = process.platform) {
    if (typeof targetPath !== 'string' || !targetPath.trim()) return false;
    const pathMod = getPathModule(platform);
    const resolved = pathMod.resolve(targetPath);
    const root = pathMod.parse(resolved).root;
    if (!root) return false;
    return (
        normalizePathForCompare(resolved, platform) ===
        normalizePathForCompare(root, platform)
    );
}

function sanitizeRelativeSegments(rawSegments) {
    const cleaned = [];
    for (const seg of rawSegments) {
        if (!seg) continue;
        if (seg === '.' || seg === '..' || seg.includes(':')) {
            return null;
        }
        cleaned.push(seg);
    }
    return cleaned.length > 0 ? cleaned : null;
}

function extractManagedSubpath(storedPath, markerSegment, platform = process.platform) {
    if (typeof storedPath !== 'string' || !storedPath.trim()) return null;
    const rawSegments = storedPath.split(/[/\\]+/).filter(Boolean);
    let markerIndex = -1;
    for (let i = 0; i < rawSegments.length; i++) {
        const current =
            platform === 'win32'
                ? rawSegments[i].toLowerCase()
                : rawSegments[i];
        if (current === markerSegment) {
            markerIndex = i;
        }
    }
    if (markerIndex < 0 || markerIndex >= rawSegments.length - 1) return null;
    const tail = sanitizeRelativeSegments(rawSegments.slice(markerIndex + 1));
    if (!tail) return null;
    return tail.join(getPathModule(platform).sep);
}

export function extractManagedProfileSubpath(
    storedDataDir,
    platform = process.platform,
) {
    if (typeof storedDataDir !== 'string' || !storedDataDir.trim()) return null;
    const pathMod = getPathModule(platform);
    const looksAbsolute =
        pathMod.isAbsolute(storedDataDir) ||
        /^[A-Za-z]:[/\\]/.test(storedDataDir) ||
        storedDataDir.startsWith('/');
    if (!looksAbsolute) {
        const segments = sanitizeRelativeSegments(storedDataDir.split(/[/\\]+/));
        if (!segments) return null;
        const first =
            platform === 'win32' ? segments[0].toLowerCase() : segments[0];
        const rest = first === 'environments' ? segments.slice(1) : segments;
        return rest.length > 0 ? rest.join(pathMod.sep) : null;
    }
    return extractManagedSubpath(storedDataDir, 'environments', platform);
}

export function resolveProfileDataDir({
    storedDataDir,
    currentAppDataPath,
    currentTargetExists,
    storedTargetExists,
    platform = process.platform,
}) {
    if (
        typeof storedDataDir !== 'string' ||
        !storedDataDir.trim() ||
        typeof currentAppDataPath !== 'string' ||
        !currentAppDataPath.trim()
    ) {
        return { dataDir: storedDataDir, relocated: false };
    }
    const pathMod = getPathModule(platform);
    const environmentsRoot = pathMod.join(currentAppDataPath, 'environments');
    const looksAbsolute =
        pathMod.isAbsolute(storedDataDir) ||
        /^[A-Za-z]:[/\\]/.test(storedDataDir) ||
        storedDataDir.startsWith('/');

    if (!looksAbsolute) {
        const subpath = extractManagedProfileSubpath(storedDataDir, platform);
        if (!subpath) return { dataDir: storedDataDir, relocated: false };
        const candidate = pathMod.join(environmentsRoot, subpath);
        if (
            isPathInsideOrSame(environmentsRoot, candidate, platform) &&
            !isSameDirectory(environmentsRoot, candidate, platform)
        ) {
            return { dataDir: candidate, relocated: true };
        }
        return { dataDir: storedDataDir, relocated: false };
    }

    if (
        isPathInsideOrSame(environmentsRoot, storedDataDir, platform) &&
        !isSameDirectory(environmentsRoot, storedDataDir, platform)
    ) {
        return { dataDir: storedDataDir, relocated: false };
    }

    const subpath = extractManagedProfileSubpath(storedDataDir, platform);
    if (!subpath) return { dataDir: storedDataDir, relocated: false };
    const candidate = pathMod.join(environmentsRoot, subpath);
    if (
        !isPathInsideOrSame(environmentsRoot, candidate, platform) ||
        isSameDirectory(environmentsRoot, candidate, platform)
    ) {
        return { dataDir: storedDataDir, relocated: false };
    }

    if (currentTargetExists(candidate) || !storedTargetExists(storedDataDir)) {
        return { dataDir: candidate, relocated: true };
    }
    return { dataDir: storedDataDir, relocated: false };
}

export function extractManagedKernelSubpath(
    storedPath,
    platform = process.platform,
) {
    return extractManagedSubpath(storedPath, 'kernels', platform);
}

export function toRelativeKernelSubpath(
    targetPath,
    kernelsDir,
    platform = process.platform,
) {
    if (
        typeof targetPath !== 'string' ||
        typeof kernelsDir !== 'string' ||
        !targetPath.trim() ||
        !kernelsDir.trim()
    ) {
        return null;
    }
    if (
        !isPathInsideOrSame(kernelsDir, targetPath, platform) ||
        isSameDirectory(kernelsDir, targetPath, platform)
    ) {
        return null;
    }
    const pathMod = getPathModule(platform);
    const rel = pathMod.relative(
        pathMod.resolve(kernelsDir),
        pathMod.resolve(targetPath),
    );
    const segments = sanitizeRelativeSegments(rel.split(/[/\\]+/));
    return segments ? segments.join('/') : null;
}

function resolveSafePathUnder(baseDir, relPath, platform = process.platform) {
    if (typeof relPath !== 'string' || !relPath.trim()) return null;
    const segments = sanitizeRelativeSegments(relPath.split(/[/\\]+/));
    if (!segments) return null;
    const pathMod = getPathModule(platform);
    const candidate = pathMod.join(baseDir, ...segments);
    if (
        !isPathInsideOrSame(baseDir, candidate, platform) ||
        isSameDirectory(baseDir, candidate, platform)
    ) {
        return null;
    }
    return candidate;
}

export function resolveKernelEntryPaths(
    item,
    currentKernelsDir,
    pathExists,
    platform = process.platform,
) {
    if (
        !item ||
        typeof item !== 'object' ||
        typeof item.id !== 'string' ||
        typeof item.executablePath !== 'string' ||
        typeof currentKernelsDir !== 'string' ||
        !currentKernelsDir.trim()
    ) {
        return null;
    }
    const pathMod = getPathModule(platform);

    let candidateExe = resolveSafePathUnder(
        currentKernelsDir,
        item.relativeExecutablePath,
        platform,
    );
    if (
        !candidateExe &&
        !isPathInsideOrSame(currentKernelsDir, item.executablePath, platform)
    ) {
        const extractedExe = extractManagedKernelSubpath(
            item.executablePath,
            platform,
        );
        if (extractedExe) {
            candidateExe = resolveSafePathUnder(
                currentKernelsDir,
                extractedExe,
                platform,
            );
        }
    }

    if (candidateExe && pathExists(candidateExe)) {
        const candidateInstallDir =
            resolveSafePathUnder(
                currentKernelsDir,
                item.relativeInstallDir,
                platform,
            ) ||
            resolveSafePathUnder(
                currentKernelsDir,
                extractManagedKernelSubpath(item.installDir, platform),
                platform,
            ) ||
            pathMod.dirname(candidateExe);
        const relativeExecutablePath = toRelativeKernelSubpath(
            candidateExe,
            currentKernelsDir,
            platform,
        );
        const relativeInstallDir = toRelativeKernelSubpath(
            candidateInstallDir,
            currentKernelsDir,
            platform,
        );
        return {
            ...item,
            installDir: candidateInstallDir,
            executablePath: candidateExe,
            ...(relativeInstallDir ? { relativeInstallDir } : {}),
            ...(relativeExecutablePath ? { relativeExecutablePath } : {}),
        };
    }

    if (pathExists(item.executablePath)) {
        const relativeExecutablePath = toRelativeKernelSubpath(
            item.executablePath,
            currentKernelsDir,
            platform,
        );
        const relativeInstallDir = toRelativeKernelSubpath(
            item.installDir,
            currentKernelsDir,
            platform,
        );
        const normalized = { ...item };
        if (relativeInstallDir) {
            normalized.relativeInstallDir = relativeInstallDir;
        } else {
            delete normalized.relativeInstallDir;
        }
        if (relativeExecutablePath) {
            normalized.relativeExecutablePath = relativeExecutablePath;
        } else {
            delete normalized.relativeExecutablePath;
        }
        return normalized;
    }

    return null;
}

function getWindowsDriveLetter(filePath) {
    if (typeof filePath !== 'string') return '';
    const match = filePath.trim().match(/^([A-Za-z]):[/\\]/);
    return match ? match[1].toUpperCase() : '';
}

export function suggestUnifiedDataDirectory({
    execPath,
    appDataPath,
    currentDirectory,
    isPackaged = false,
    platform = process.platform,
}) {
    if (platform !== 'win32' || !isPackaged) return null;
    const execDrive = getWindowsDriveLetter(execPath);
    const appDataDrive = getWindowsDriveLetter(appDataPath);
    const currentDrive = getWindowsDriveLetter(currentDirectory);
    if (!execDrive || !appDataDrive || !currentDrive) return null;
    if (execDrive === appDataDrive || currentDrive !== appDataDrive) {
        return null;
    }
    const candidate = `${execDrive}:\\CabinData`;
    const installDir = path.win32.dirname(execPath);
    if (
        isPathInsideOrSame(installDir, candidate, 'win32') ||
        isPathInsideOrSame(candidate, installDir, 'win32') ||
        isPathInsideOrSame(currentDirectory, candidate, 'win32') ||
        isPathInsideOrSame(candidate, currentDirectory, 'win32')
    ) {
        return null;
    }
    return candidate;
}

export function detectStorageDirectoryMode({ entries, isAnchorDir = false }) {
    const filtered = (Array.isArray(entries) ? entries : []).filter(
        (name) => !(isAnchorDir && name === LOCATION_FILE),
    );
    if (filtered.length === 0) return 'migrate';
    if (filtered.some((name) => CABIN_MARKER_FILES.has(name))) {
        return 'switch';
    }
    return 'non-empty';
}

export function isEphemeralChromiumLockName(name) {
    return typeof name === 'string' && EPHEMERAL_CHROMIUM_LOCK_NAMES.has(name);
}
