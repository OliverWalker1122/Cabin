import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { execute } from '../cli/cabin.mjs';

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
