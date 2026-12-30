import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { reviewBrowserCommand } from '../scripts/guard-browser-command.mjs';

const shell = command => ({ tool_name: 'Bash', tool_input: { command } });
const denied = (command, platform = 'win32') =>
    reviewBrowserCommand(shell(command), platform).hookSpecificOutput?.permissionDecision === 'deny';

test('direct Windows browser starts are rejected, including inline diagnostics and WSL interop', () => {
    for (const command of [
        'Start-Process "C:\\Apps\\Chrome.exe"',
        '& "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --headless=new',
        'node -e "require(\'playwright\').chromium.launch({headless:true})"',
        'npm run test:probe; npx playwright test',
        'python -c "webdriver.Chrome()"',
        "@'\nconst child = spawn(exe, ['--user-data-dir=' + folder, '--headless=new']);\n'@ | node -",
    ]) assert.equal(denied(command), true, command);
    assert.ok(denied('/mnt/c/Apps/chrome.exe --user-data-dir=example', 'linux'));
    assert.ok(!denied('node -e "chromium.launch()"', 'linux'));
    assert.equal(reviewBrowserCommand({
        tool_name: 'mcp__node_repl__js', tool_input: { code: 'await puppeteer.launch()' },
    }, 'win32').hookSpecificOutput.permissionDecision, 'deny');
});

test('supervised commands, read-only inspection and unrelated work remain available', () => {
    for (const command of [
        'npm run test:probe -- --slot=1 --repeat=2', 'npm run test:e2e', 'npm run test:frames',
        'node scripts/run-browser-suite.mjs ui', 'npm run ci', 'git status --short',
        'rg "chromium.launch(" scripts', 'Get-CimInstance Win32_Process -Filter "Name=\'chrome.exe\'"',
        'Get-Content -LiteralPath scripts/guarded-test-browser.mjs',
    ]) assert.equal(denied(command), false, command);
});

test('the hook inspects a directly invoked project script without running it', t => {
    const directory = fs.mkdtempSync(path.resolve('.browser-guard-test-'));
    const file = path.join(directory, 'local check.mjs');
    t.after(() => {
        fs.unlinkSync(file);
        fs.rmdirSync(directory);
    });
    fs.writeFileSync(file, "throw new Error('must never execute'); chromium.launch({})");
    assert.ok(denied('node "' + file + '"'));
});

test('Codex pre-tool handler emits a synchronous denial and never repeats command text', () => {
    const { hooks } = JSON.parse(fs.readFileSync('.codex/hooks.json', 'utf8'));
    const [{ matcher, hooks: [handler] }] = hooks.PreToolUse;
    assert.ok(new RegExp(matcher).test('Bash'));
    assert.equal(handler.async, undefined);
    const launch = shell('chrome.exe --user-data-dir=test-sentinel');
    for (const input of [JSON.stringify(launch), 'invalid json']) {
        const result = spawnSync(process.execPath, ['scripts/guard-browser-command.mjs'], {
            input, encoding: 'utf8', windowsHide: true,
        });
        assert.equal(result.status, 0);
        const output = JSON.parse(result.stdout).hookSpecificOutput;
        assert.equal(output.hookEventName, 'PreToolUse');
        assert.equal(output.permissionDecision, 'deny');
        assert.ok(!result.stdout.includes('test-sentinel'));
    }
});
