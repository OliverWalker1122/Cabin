// Codex PreToolUse. Inspect command text only, never execute it or echo it back.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const reason = 'Windows 浏览器测试必须通过项目监督器。使用 npm run test:probe、test:e2e 或 test:ui。临时复现请复用 openTestBrowser，禁止直接创建浏览器进程。';
const windowsBrowser = /\b(?:chrome|chromium|chrome[-_]headless[-_]shell|msedge)\.exe\b/i;
const directLaunch = /(?:\b(?:chromium|puppeteer|playwright|browserType)\s*\.\s*launch(?:PersistentContext|_persistent_context|Server)?\s*\(|\bwebdriver\.(?:Chrome|Edge)\s*\(|\bplaywright(?:\.cmd)?\s+(?:test|codegen|open|screenshot|pdf)\b)/i;
const launchFlags = /--(?:user-data-dir|remote-debugging-(?:port|pipe)|headless)(?:\b|=)/i;
const spawnCall = /\b(?:spawn(?:Sync)?|execFile(?:Sync)?|Popen|subprocess\.run|Start-Process|Invoke-Item)\b/i;

function launchesBrowser(source, windows) {
    if (/^\s*(?:rg|git\s+(?:grep|diff)|Get-Content|Select-String|Get-CimInstance|Get-Process)\s+[^;&|\r\n$]+$/i.test(source)) return false;
    if (windowsBrowser.test(source)) {
        if (launchFlags.test(source) || spawnCall.test(source)) return true;
        if (/(?:^|[;&|\n])\s*(?:(?:start|call|wsl(?:\.exe)?)(?:\s+-\S+)*\s+)?["']?(?:[^"'\r\n;|]*[\\/])?(?:chrome|chromium|chrome[-_]headless[-_]shell|msedge)\.exe\b/im.test(source)) return true;
    }
    if (!windows) return false;
    if (directLaunch.test(source)) return true;
    if (launchFlags.test(source) && (spawnCall.test(source) || /\b(?:node|python\d*|chrome|chromium|msedge|playwright|puppeteer)\b/i.test(source))) return true;
    return /(?:^|[;&|\n])\s*(?:start(?:-process)?\s+)?(?:chrome|chromium|msedge)(?:\s|$)/im.test(source);
}

// Check directly invoked project scripts too, including throwaway .tmp scripts.
// No directory walks, dependency traversal, configuration or credential files.
function* localScripts(command, cwd) {
    const pattern = /(?:^|[\s;&|])(?:node|python\d*|py|pwsh|powershell)(?:\.exe)?\s+(?:-File\s+)?(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/gi;
    for (const match of command.matchAll(pattern)) {
        const file = match[1] || match[2] || match[3];
        if (!/\.(?:[cm]?js|tsx?|py|ps1)$/i.test(file) || file.startsWith('-')) continue;
        const absolute = path.resolve(cwd, file);
        const relative = path.relative(project, absolute);
        if (relative.startsWith('..') || path.isAbsolute(relative) ||
            relative.split(path.sep).some(part => /^(?:\.env|\.git|node_modules|credentials|auth\.|secret|\.ssh)/i.test(part))) continue;
        if (!fs.existsSync(absolute) || path.relative(absolute, fs.realpathSync.native(absolute))) continue;
        const stat = fs.statSync(absolute);
        if (!stat.isFile() || stat.size > 1024 * 1024) continue;
        yield fs.readFileSync(absolute, 'utf8');
    }
}

function deny() {
    return { hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
    } };
}

export function reviewBrowserCommand(event, platform = process.platform) {
    const shell = event.tool_name === 'Bash';
    if (!shell && event.tool_name !== 'mcp__node_repl__js') return {};
    const command = shell ? event.tool_input?.command : event.tool_input?.code;
    if (typeof command !== 'string') return deny();
    const windows = platform === 'win32';
    if (launchesBrowser(command, windows)) return deny();
    if (windows && shell) {
        for (const source of localScripts(command, event.cwd || process.cwd())) {
            if (launchesBrowser(source, true)) return deny();
        }
    }
    return {};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    let decision;
    try {
        decision = reviewBrowserCommand(JSON.parse(fs.readFileSync(0, 'utf8')));
    } catch {
        decision = deny();
    }
    process.stdout.write(JSON.stringify(decision));
}
