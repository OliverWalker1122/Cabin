import { execFile } from 'node:child_process';
import { lstat, mkdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { browserControl, requireGuardedControl } from '../domain/browserControl.js';
import { camouVariables, camouWindowArgs } from '../domain/camouConfig.js';
import { buildFingerprintChromiumArgs } from '../domain/fingerprintProfile.js';
import { isPathInsideOrSame, isSameDirectory } from '../domain/storagePathPolicy.js';
import { validateSystemChromePath } from './systemChromePath.js';

const execute = promisify(execFile);

// An ordinary desktop user must not be able to substitute a local executable
// for a machine-installed Linux browser. This checks ownership, not provenance.
async function systemLinuxPath(selected, executable) {
    const snap = selected === '/snap/bin/chromium' && executable === '/usr/bin/snap';
    if (!snap && !/^(?:chrome|google-chrome(?:-stable|-beta|-unstable)?|chromium(?:-browser)?)$/.test(path.basename(executable))) {
        throw new Error();
    }
    for (const start of snap ? [executable, path.dirname(selected)] : [executable]) {
        for (let current = start; current; current = path.dirname(current)) {
            const info = await stat(current);
            if (info.uid !== 0 || (info.mode & 0o022) !== 0) throw new Error();
            if (path.dirname(current) === current) break;
        }
    }
    return snap ? selected : executable;
}

// The system browser is an independent trust path. On Windows check both the
// launcher and the versioned browser DLL, including for a manually chosen path.
export async function verifySystemChrome(filename, kernelsDir) {
    const selected = validateSystemChromePath(filename);
    const executable = await realpath(selected);
    const managed = await realpath(kernelsDir).catch(() => kernelsDir);
    if (isPathInsideOrSame(managed, executable) || isPathInsideOrSame(kernelsDir, selected)) {
        throw new Error('受管内核不能作为系统 Chrome 启动');
    }
    try {
        const options = { timeout: 15000, windowsHide: true };
        if (process.platform === 'win32') {
            if (path.basename(executable).toLowerCase() !== 'chrome.exe') throw new Error();
            const encoded = Buffer.from(executable, 'utf16le').toString('base64');
            const check = [
                "$ErrorActionPreference='Stop'",
                "Import-Module ($PSHOME + '\\Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1')",
                "$file=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('" + encoded + "'))",
                '$version=[Diagnostics.FileVersionInfo]::GetVersionInfo($file).FileVersion',
                "if ($version -notmatch '^\\d+(\\.\\d+){3}$') {exit 1}",
                "$dll=[IO.Path]::Combine([IO.Path]::GetDirectoryName($file),$version,'chrome.dll')",
                'foreach ($target in @($file,$dll)) {',
                '    $sig=Get-AuthenticodeSignature -LiteralPath $target',
                "    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '(^|, )O=Google LLC(,|$)') {exit 1}",
                '}',
            ].join('\n');
            await execute(path.win32.join(process.env.SystemRoot || 'C:\\Windows',
                'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
            ['-NoProfile', '-NonInteractive', '-Command', check], options);
        } else if (process.platform === 'darwin') {
            const bundle = path.resolve(path.dirname(executable), '..', '..');
            if (!bundle.endsWith('.app') ||
                path.join(bundle, 'Contents/MacOS/Google Chrome') !== executable) throw new Error();
            await execute('/usr/bin/codesign', [
                '--verify', '--strict', '--deep',
                '-R=anchor apple generic and identifier "com.google.Chrome" and certificate leaf[subject.OU] = "EQHXZ8M8AV"',
                bundle,
            ], options);
        } else if (process.platform === 'linux') {
            return await systemLinuxPath(selected, executable);
        } else throw new Error();
    } catch {
        if (process.platform === 'linux') throw new Error('请选择由系统管理员安装并保护的 Chrome 或 Chromium');
        throw new Error('无法确认系统 Chrome 的发布者或签名，请检查官方安装');
    }
    return executable;
}

export async function resolveBrowserTarget(profile, kernels, systemPath) {
    const engine = profile.browserEngine || 'system-chrome';
    if (engine === 'system-chrome' && !profile.kernelId) {
        const executablePath = await verifySystemChrome(systemPath(), kernels.getKernelsDir());
        return { executablePath, control: requireGuardedControl('system-chrome', 'cdp') };
    }
    if (engine !== 'fingerprint-chromium' || !profile.kernelId) {
        throw new Error('未绑定可用的浏览器内核，请在环境设置中选择');
    }
    const installed = await kernels.verifyForLaunch(profile.kernelId);
    if (installed.provider === 'system-chrome') throw new Error('受管内核不能作为系统 Chrome 启动');
    const control = browserControl(installed.provider, installed);
    if (control.provider !== 'camoucat') requireGuardedControl(control.provider, 'cdp');
    return {
        executablePath: installed.executablePath,
        control,
    };
}

export function browserProfilePath(root, provider) {
    const control = browserControl(provider);
    return control.separateProfile ? path.join(root, '.cabin-' + control.provider) : root;
}

// Never point an existing Chromium or Firefox installation at the other
// provider's user data. Reject a redirected private directory before writing.
export async function prepareBrowserProfile(root, provider) {
    const dir = browserProfilePath(root, provider);
    if (dir === root) return dir;
    const parent = await realpath(root);
    try {
        await mkdir(dir, { mode: 0o700 });
    } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
    }
    if (!(await lstat(dir)).isDirectory() ||
        !isSameDirectory(await realpath(dir), path.join(parent, path.basename(dir)))) {
        throw new Error('内核目录不能重定向到其他位置');
    }
    return dir;
}

// A third-party browser only receives the native desktop runtime settings it
// needs. Never pass inherited launcher overrides or application credentials.
export function camouLaunchEnvironment(provider, fingerprint, options, runtime = process.env) {
    /** @type {Record<string, string>} */
    const output = {};
    for (const name of [
        'SystemRoot', 'WINDIR', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'ProgramFiles', 'ProgramFiles(x86)',
        'ProgramData', 'LOCALAPPDATA', 'APPDATA', 'PATH', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'LANG',
        'LC_ALL', 'LC_CTYPE', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS',
        'XDG_SESSION_TYPE', 'XDG_RUNTIME_DIR', 'XDG_CURRENT_DESKTOP', 'XDG_DATA_DIRS', 'XDG_CONFIG_DIRS',
    ]) {
        if (runtime[name]) output[name] = runtime[name];
    }
    return Object.assign(output, camouVariables(provider, fingerprint, options));
}

// In a fresh Camouwolf profile a URL supplied alongside session restoration
// can remain pending on about:blank. Navigate through the existing CDP
// connection once the profile is ready, just as for a restored session.
export function chromiumStartupPlan(control, startupUrl, hadSavedSession) {
    requireGuardedControl(control.provider, 'cdp');
    const initialWolf = control.provider === 'camouwolf' && !hadSavedSession;
    const args = initialWolf ? [] : ['--restore-last-session'];
    if (startupUrl && !hadSavedSession) args.push(initialWolf ? 'about:blank' : startupUrl);
    const openAfterConnect = hadSavedSession || (initialWolf && startupUrl !== 'about:blank');
    return { args, openAfterConnect: Boolean(startupUrl && openAfterConnect) };
}

export function nativeBrowserArgs(control, fingerprint, options) {
    if (control.provider === 'adryfish') return buildFingerprintChromiumArgs(fingerprint, options);
    if (control.provider === 'camouwolf') {
        return [...camouWindowArgs(control.provider, fingerprint),
            '--disable-background-networking', '--disable-component-update', '--disable-non-proxied-udp'];
    }
    if (control.provider === 'system-chrome') return [];
    throw new Error('当前内核尚未完成原生参数适配');
}

// Expose only the guarded endpoint to desktop clients. Browser protocols and
// the Playwright transport are distinct even when both use a WebSocket.
export function connectGuardedBrowser({ provider, playwright, port, profileId, headers }) {
    requireGuardedControl(provider, 'cdp');
    if (!Number.isInteger(port) || port < 1 || port > 65535 ||
        typeof profileId !== 'string' || !/^[\w-]+$/.test(profileId)) throw new Error('无效的浏览器控制地址');
    return playwright.chromium.connectOverCDP(
        'ws://127.0.0.1:' + port + '/devtools/browser/' + profileId,
        { headers, noDefaults: true, timeout: 10000 },
    );
}
