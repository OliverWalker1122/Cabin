const SILENT_TRAY_FLAGS = new Set([
    '--tray',
    '--minimized',
    '--hidden',
    '--daemon',
]);

/**
 * Determine whether a running profile is currently idle and ready for an AI session.
 * Concurrency is coordinated automatically via live CDP session tracking, shared
 * in-flight lifecycle operations, and bound proxy health.
 *
 * @param {{ isRunning?: boolean, activeCdpSessions?: number, inFlightLifecycleOps?: number, proxyHealthy?: boolean }} state
 * @returns {boolean}
 */
export function isProfileIdleForAutomation({
    isRunning = false,
    activeCdpSessions = 0,
    inFlightLifecycleOps = 0,
    proxyHealthy = true,
} = {}) {
    return (
        Boolean(isRunning) &&
        Number(activeCdpSessions) <= 0 &&
        Number(inFlightLifecycleOps) <= 0 &&
        proxyHealthy !== false
    );
}

/**
 * Determine whether the host process was started in silent background tray-daemon mode
 * via CLI arguments (`--tray`, `--minimized`, `--hidden`, `--daemon`) or OS hidden login item.
 *
 * @param {string[]} [argv]
 * @param {Record<string, any> | null} [loginItemSettings]
 */
export function isSilentTrayLaunchRequested(
    argv = [],
    loginItemSettings = null,
) {
    if (loginItemSettings && loginItemSettings.wasOpenedAsHidden === true) {
        return true;
    }
    if (!Array.isArray(argv)) return false;
    for (const rawArg of argv) {
        if (typeof rawArg !== 'string') continue;
        const normalized = rawArg.trim().toLowerCase();
        if (SILENT_TRAY_FLAGS.has(normalized)) {
            return true;
        }
    }
    return false;
}
