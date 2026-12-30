import assert from 'node:assert/strict';

export async function verifyWorkspaceUi(page, capture) {
    await page.bringToFront();
    const dialog = page.getByTestId('workspace-commands');
    const open = async () => {
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
        await dialog.waitFor({ timeout: 4000 });
    };
    const search = dialog.getByRole('combobox');
    await open();
    await search.fill('Chrome');
    await page.keyboard.press('Enter');
    await dialog.getByRole('button', { name: '选择 Chrome 个人资料文件夹' }).waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: '搜索与命令', exact: true }).click();
    await search.fill('测试环境Alpha');
    await search.press('Enter');
    await dialog.getByRole('option', { name: /创建桌面快捷方式/ }).waitFor();
    await capture('workspace-commands');
    await dialog.getByRole('button', { name: '返回搜索' }).click();
    await search.fill('磁盘');
    await search.press('Enter');
    await dialog.getByRole('table').getByText('测试环境Alpha', { exact: true }).waitFor();
    await capture('workspace-resources');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: '代理', exact: true }).click();
    await page.getByRole('button', { name: '订阅', exact: true }).click();
    const sub = page.getByRole('dialog');
    await sub.locator('input[name="name"]').fill('Lab');
    await sub.locator('input[name="url"]').fill('http://invalid.example.invalid');
    await sub.getByRole('button', { name: '添加并刷新' }).click();
    await sub.getByRole('alert').filter({ hasText: 'HTTPS' }).waitFor();
    assert.equal(await sub.locator('select[name="hours"]').inputValue(), '0');
    await sub.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByRole('button', { name: '后退', exact: true }).click();
    await page.getByRole('button', { name: '新建环境', exact: true }).first().waitFor();
}
