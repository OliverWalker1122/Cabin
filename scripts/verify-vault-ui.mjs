import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { verifyBusinessFlow } from './verify-business-flow.mjs';

const passphrase = randomUUID();

export const verifyLabUi = (options) => verifyBusinessFlow({ ...options, passphrase });

async function verifySmallVaultLayout(page, capture) {
    const session = await page.context().newCDPSession(page);
    const startsDark = await page.evaluate(() => document.documentElement.dataset.theme === 'dark');
    const switchTheme = () =>
        page.locator('header[aria-label="应用顶栏"] button[aria-label*="色"]').click();
    const dialog = page.getByRole('dialog');
    try {
        if (!startsDark) await switchTheme();
        await page.locator('html[data-theme="dark"]').waitFor();
        await session.send('Emulation.setDeviceMetricsOverride', {
            width: 740,
            height: 640,
            deviceScaleFactor: 1,
            mobile: false,
        });
        const row = page.getByRole('button', { name: /^备用卡/ });
        await row.focus();
        await page.keyboard.press('Enter');
        await dialog.getByRole('button', { name: '显示卡号' }).waitFor();
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        await page.getByRole('button', { name: '编辑 备用卡' }).click();
        await dialog.locator('input[name="country"]').focus();
        await capture('vault-card-compact-dark');
        assert.ok(
            await dialog.evaluate((node) => {
                const country = node.querySelector('input[name="country"]').getBoundingClientRect();
                const save = node.querySelector('button[type="submit"]').getBoundingClientRect();
                return (
                    node.scrollWidth <= node.clientWidth + 1 &&
                    country.left >= 0 &&
                    country.right <= innerWidth &&
                    country.top >= 0 &&
                    country.bottom <= save.top &&
                    save.bottom <= innerHeight
                );
            }),
            'The last billing field and Save button must be usable together in a compact window',
        );
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
    } finally {
        await session.send('Emulation.clearDeviceMetricsOverride');
        await session.detach();
        if (!startsDark && !(await dialog.isVisible())) await switchTheme();
    }
}

// Only invoked by the supervised desktop suite against an empty, temporary
// Cabin data directory. Never photograph a filled form or a revealed value.
export async function verifyVaultUi(page, capture) {
    const button = (name, container = page) => container.getByRole('button', { name, exact: true });
    const input = (name) => page.locator('input[name="' + name + '"]');
    const gate = async () => button('保险库').click();
    const dialog = page.getByRole('dialog');
    const check = async () =>
        page.evaluate(async () => {
            const result = await window.electronAPI.vault.status();
            return result.ok ? result.data.state : result.code;
        });
    const original = await check();
    await gate();
    if (original === 'keychain_unavailable' && process.platform === 'linux') {
        await page.getByText(/无法使用系统密钥库/).waitFor();
        assert.equal(await input('passphrase').count(), 0);
        await page.reload();
        return 'System keyring unavailable, secure refusal verified only';
    }
    assert.equal(original, 'empty');
    await button('创建保险库').waitFor();
    await capture('vault-create');
    await input('passphrase').fill(passphrase);
    await input('confirm').fill(randomUUID());
    await button('创建保险库').click();
    await page.getByText('两次输入的主密码不一致。').waitFor();
    await input('confirm').fill(passphrase);
    await button('创建保险库').click();
    await button('锁定').waitFor();

    const add = async (kind, data) => {
        await button('新建').click();
        await page.getByRole('menuitem', { name: kind, exact: true }).click();
        await dialog.waitFor();
        for (const [key, value] of Object.entries(data)) await input(key).fill(value);
        await button('保存', dialog).click();
        await dialog.waitFor({ state: 'hidden' });
        await page.getByText(data.title, { exact: true }).waitFor();
    };
    await add('身份资料', {
        title: '个人资料',
        fullName: 'Test Person',
        email: 'fixture@example.invalid',
        phone: '+1 202 555 0101',
    });
    await add('登录信息', {
        title: '开发者控制台',
        username: 'fixture@example.invalid',
        password: randomUUID(),
        website: 'https://example.invalid',
    });
    await button('新建').click();
    await page.getByRole('menuitem', { name: '信用卡', exact: true }).click();
    await dialog.waitFor();
    assert.equal(await input('saveCode').isChecked(), false);
    assert.equal(await input('securityCode').count(), 0);
    await capture('vault-card-editor');
    const importCard = (data) =>
        dialog.locator('input[type="file"]').setInputFiles({
            name: 'card.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(data)),
        });
    const synthetic = {
        cardNumber: '42'.repeat(8),
        cardholder: 'Test Person',
        expiry: '2099-12',
    };
    await importCard({ cards: [synthetic, synthetic] });
    await dialog.getByText(/发现多条卡号/).waitFor();
    assert.equal(await input('title').inputValue(), '');
    assert.equal(await input('cardNumber').inputValue(), '');
    await input('title').fill('取消的卡片');
    await importCard(synthetic);
    await dialog.getByText(/尚未保存/).waitFor();
    assert.equal(await input('title').inputValue(), '取消的卡片');
    await button('取消', dialog).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.getByText('取消的卡片', { exact: true }).count(), 0);
    await button('新建').click();
    await page.getByRole('menuitem', { name: '信用卡', exact: true }).click();
    await dialog.waitFor();
    assert.equal(await input('cardNumber').inputValue(), '');
    await input('cardholder').fill('Manual');
    await importCard(synthetic);
    await dialog.getByText(/请在空白卡片中导入/).waitFor();
    assert.equal(await input('cardholder').inputValue(), 'Manual');
    await input('title').fill('备用卡');
    assert.equal(await dialog.getByRole('alert').count(), 0);
    await input('cardholder').fill('Test Person');
    await input('cardNumber').fill('123');
    await input('expiry').fill('1299');
    assert.equal(await input('expiry').inputValue(), '12/99');
    await button('保存', dialog).click();
    await dialog.getByRole('alert').waitFor();
    const testNumber = '42'.repeat(8);
    await input('cardNumber').fill(testNumber);
    await input('city').fill('Example City');
    await input('saveCode').check();
    await input('securityCode').fill('000');
    await button('保存', dialog).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByText('备用卡', { exact: true }).waitFor();
    const masked = () =>
        page.evaluate(() => {
            const text = document.body.textContent || '';
            return !['42'.repeat(8), 'Test Person', 'fixture@example.invalid', 'Example City'].some(
                (value) => text.includes(value),
            );
        });
    assert.ok(await masked());
    const mode = page.getByRole('combobox', { name: 'AI 填卡方式' });
    await page.getByText(/AI 可先标出空白字段/).waitFor();
    assert.equal(await mode.inputValue(), 'form');
    await capture('vault-items');
    await page.bringToFront();
    await mode.selectOption('focused');
    await page.getByText(/AI 可能读到已填内容/).waitFor();
    assert.equal(await mode.inputValue(), 'focused');
    await capture('vault-mode');
    await verifySmallVaultLayout(page, capture);

    await button('编辑 备用卡').click();
    assert.equal(await input('cardNumber').inputValue(), '');
    assert.equal(await input('securityCode').inputValue(), '');
    assert.ok(await input('saveCode').isChecked());
    await input('title').fill('日常用卡');
    await button('清除城市').click();
    await button('保存', dialog).click();
    await dialog.waitFor({ state: 'hidden' });
    await button('锁定').click();
    await button('解锁').waitFor();
    assert.equal(await page.getByText('日常用卡', { exact: true }).count(), 0);
    await input('passphrase').fill(randomUUID());
    await button('解锁').click();
    await page.getByText(/主密码不正确/).waitFor();
    await input('passphrase').fill(passphrase);
    await button('解锁').click();
    await page.getByText(/AI 可能读到已填内容/).waitFor();
    assert.equal(await mode.inputValue(), 'focused');
    await page.bringToFront();
    await mode.selectOption('form');
    await page.getByText(/AI 可先标出空白字段/).waitFor();
    await page.getByText('日常用卡', { exact: true }).click();
    assert.equal(await button('显示城市').count(), 0);
    assert.ok(await masked());
    await page.bringToFront();
    const focused = await page.evaluate(() => document.hasFocus());
    await button('显示卡号').click();
    if (focused) {
        await button('隐藏卡号').waitFor();
        assert.ok(await dialog.evaluate((node) => node.textContent.includes('42'.repeat(8))));
        await button('隐藏卡号').click();
        assert.ok(await masked());
        await button('显示有效期（MM/YY）').click();
        await dialog.getByText('12/99', { exact: true }).waitFor();
        await button('显示安全码').click();
        await input('proof').fill(randomUUID());
        await button('验证并显示').click();
        await dialog.getByRole('alert').waitFor();
        assert.equal(await dialog.getByText('000', { exact: true }).count(), 0);
        await input('proof').fill(passphrase);
        await button('验证并显示').click();
        await dialog.getByText('000', { exact: true }).waitFor();
        await button('隐藏安全码').click();
        assert.equal(await dialog.getByText('000', { exact: true }).count(), 0);
    } else {
        assert.ok(await masked());
    }
    await button('关闭', dialog).click();
    await button('删除 日常用卡').click();
    await button('删除', page.getByRole('alertdialog')).click();
    await page.getByText('日常用卡', { exact: true }).waitFor({ state: 'hidden' });
    await page.reload();
    await gate();
    await button('解锁').waitFor();
    assert.equal(await check(), 'locked');
    await page.reload();
    return focused
        ? 'Created, masked, revealed, edited, locked, deleted and reloaded'
        : 'Background window, masked CRUD and reload only';
}

export async function verifyAssistanceUi(page, callMcpTool, profileId, focusDesktop, restStatus) {
    const ask = async (reason) => {
        const response = await callMcpTool('manage_profile', {
            action: 'request_assistance',
            profileId,
            reason,
        });
        return response.data;
    };
    const poll = async (requestId) => {
        const response = await callMcpTool('manage_profile', {
            action: 'assistance_status',
            profileId,
            requestId,
        });
        assert.equal(await restStatus(requestId), response.data.status);
        return response.data.status;
    };
    const idle = async () => {
        const response = await callMcpTool('list_profiles', { status: 'idle' });
        return response.data.profiles.some((item) => item.id === profileId);
    };
    const banner = page.locator('aside[aria-label="本人处理"]');
    await page.bringToFront();
    assert.ok(await idle());
    assert.equal(await banner.count(), 0);
    const first = await ask('blocked');
    assert.equal(first.status, 'pending');
    await banner.getByText(/Agent 需要你接手/).waitFor();
    assert.equal(await banner.getByRole('button', { name: '打开保险库' }).count(), 0);
    assert.equal(await idle(), false);
    assert.equal(await poll(first.requestId), 'pending');
    await focusDesktop();
    await banner.getByRole('button', { name: '已处理，继续' }).click();
    await banner.waitFor({ state: 'hidden' });
    assert.equal(await poll(first.requestId), 'user_done');
    assert.ok(await idle());
    const second = await ask('card');
    await banner.getByText(/请手动处理付款信息/).waitFor();
    await banner.getByText(/本次不会自动填卡/).waitFor();
    assert.equal(await banner.getByRole('button', { name: '核对填写' }).count(), 0);
    assert.deepEqual(Object.keys(second).sort(), [
        'action',
        'expiresAt',
        'profileId',
        'requestId',
        'status',
    ]);
    await banner.getByRole('button', { name: '打开保险库' }).click();
    const vault = page.getByRole('region', { name: '本地保险库' });
    await vault.waitFor();
    const keychainUnavailable = await page.evaluate(async () => {
        const result = await window.electronAPI.vault.status();
        return !result.ok && result.code === 'keychain_unavailable';
    });
    if (!keychainUnavailable) {
        await vault.locator('input[name="passphrase"]').fill(passphrase);
        await vault.getByRole('button', { name: '解锁', exact: true }).click();
        await vault.getByRole('tab', { name: '信用卡', selected: true }).waitFor();
        assert.equal(await vault.getByText('个人资料', { exact: true }).count(), 0);
        await vault.getByRole('button', { name: '锁定', exact: true }).click();
        await vault.getByRole('button', { name: '解锁', exact: true }).waitFor();
    }
    assert.equal(await poll(second.requestId), 'pending');
    await focusDesktop();
    await banner.getByRole('button', { name: '拒绝' }).click();
    await banner.waitFor({ state: 'hidden' });
    assert.equal(await poll(second.requestId), 'declined');
    assert.ok(await idle());
    await page.getByRole('button', { name: '后退', exact: true }).click();
    await page.getByTestId('automation-settings-panel').waitFor();
}
