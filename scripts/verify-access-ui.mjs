import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { execute } from '../cli/cabin.mjs';

// Verify the rendered previews without requesting a key or touching the system clipboard.
export async function verifyClientConfiguration(page) {
    const card = page.getByTestId('automation-snippets-card');
    const toggle = card.getByTestId('automation-snippets-toggle');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await toggle.click();
    assert.equal(await card.getByRole('tab').count(), 3);
    assert.equal(await card.locator('button[data-testid^="automation-copy-"]').count(), 1);
    assert.equal(await page.getByTestId('automation-page-addon-row').count(), 0);
    await page.getByTestId('automation-login-tray-switch').waitFor({ state: 'attached' });
    const masked = '••••••••••••';
    const token = page.getByTestId('automation-token-display');
    assert.ok(await token.evaluate((el, mask) => el.textContent.trim() === mask, masked));
    const copy = card.getByTestId('automation-copy-snippet');
    const preview = card.getByTestId('automation-snippet-code');
    assert.equal((await copy.innerText()).trim(), '复制脚本');
    assert.ok(
        await preview.evaluate((el, mask) => {
            const code = el.textContent;
            return (
                code.startsWith("import { chromium } from 'playwright';") &&
                code.includes("const token = '" + mask + "';") &&
                code.includes('chromium.connectOverCDP') &&
                !code.includes('Cabin AI-First') &&
                !code.includes('mc_live_')
            );
        }, masked),
    );
    for (const [tab, server, pkg] of [
        ['devtools-mcp', 'chrome-devtools', 'chrome-devtools-mcp@1.14.0'],
        ['playwright-mcp', 'playwright', '@playwright/mcp@0.0.86'],
    ]) {
        await card.getByTestId('automation-snippet-tab-' + tab).click();
        assert.equal((await copy.innerText()).trim(), '复制配置');
        assert.ok(
            await preview.evaluate(
                (el, { server, pkg, masked }) => {
                    const code = el.textContent;
                    if (code.includes('mc_live_') || code.includes('claude mcp add')) return false;
                    const { mcpServers } = JSON.parse(code);
                    const args = mcpServers[server].args;
                    return (
                        mcpServers.cabin.url.endsWith(masked + '/mcp') &&
                        args.includes(pkg) &&
                        args.some((arg) => arg.endsWith(masked + '/devtools/browser')) &&
                        (server !== 'chrome-devtools' ||
                            args.some((arg) => arg.startsWith('--wsEndpoint=ws://127.0.0.1:')))
                    );
                },
                { server, pkg, masked },
            ),
        );
    }
    await toggle.click();
}

export async function verifySkillEntry(page) {
    await page.getByRole('button', { name: 'AI 接入', exact: true }).click();
    const section = page.getByRole('region', { name: 'AI 接入' });
    await section.getByTestId('cli-access-panel').waitFor();
    const command = section.getByTestId('cli-install-command');
    await command.filter({ hasText: /^npx skills add / }).waitFor({ timeout: 6000 });
    assert.ok(
        await command.evaluate((el) => !/mc_live_|127\.0\.0\.1|--token/.test(el.textContent)),
    );
    assert.equal(await section.getByTestId('automation-settings-panel').count(), 0);
    await section.getByRole('tab', { name: '高级设置' }).click();
    await verifyClientConfiguration(page);
}

export async function verifyAccessUi({ page, port, token, profileId, cwd, capture }) {
    const options = { base: 'http://127.0.0.1:' + port, token, cwd };
    assert.equal((await execute(['doctor'], options)).status, 'ok');
    await execute(['bind', '--id', profileId], options);
    assert.equal((await execute(['status'], options)).projectProfileId, profileId);
    const wsEndpoint = 'ws://127.0.0.1:' + port + '/devtools/browser/' + profileId;
    const browser = await chromium
        .connectOverCDP(wsEndpoint, {
            headers: { Authorization: 'Bearer ' + token, 'X-Cabin-Client': 'codex' },
        })
        .catch(() => {
            throw new Error('Access page relay connection failed');
        });
    try {
        await page.bringToFront();
        await page.getByRole('button', { name: 'AI 接入', exact: true }).click();
        const section = page.getByRole('region', { name: 'AI 接入' });
        await section.getByTestId('cli-access-panel').waitFor();
        assert.match(await section.getByTestId('cli-install-command').innerText(), /^npx skills add /);
        await section.getByRole('tab', { name: '项目设置' }).click();
        await section.getByText('.agents/skills/cabin/SKILL.md').waitFor();
        await section.getByRole('combobox', { name: '客户端' }).selectOption('claude');
        await section.getByText('.claude/skills/cabin/SKILL.md').waitFor();
        await capture('access-projects');
        await section.getByRole('tab', { name: /会话/ }).click();
        await section.getByText('Codex', { exact: true }).waitFor({ timeout: 6000 });
        const clients = await execute(['sessions'], options);
        assert.ok(clients.sessions.some((s) => s.profileId === profileId && s.client === 'Codex'));
        await capture('access-sessions');
        await section.getByRole('button', { name: '断开', exact: true }).click();
        await page
            .getByRole('alertdialog')
            .getByRole('button', { name: '断开', exact: true })
            .click();
        await section.getByText('当前无浏览器连接。').waitFor({ timeout: 6000 });
        const rows = await execute(['list'], options);
        const row = rows.profiles.find((p) => p.id === profileId);
        assert.ok(row.running && !row.connected);
        assert.equal((await execute(['sessions'], options)).sessions.length, 0);
        await page.getByRole('button', { name: '后退', exact: true }).click();
        await page.getByTestId('automation-settings-panel').waitFor();
    } finally {
        await browser.close().catch(() => {});
    }
}
