import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { startLab } from './cabin-lab.mjs';
import { execute } from '../cli/cabin.mjs';

// Invoked only by the supervised UI test with its own temporary profile,
// vault, CDP relay and synthetic opening passphrase. Never log page text.
export async function verifyBusinessFlow({
    page,
    profileId,
    port,
    token,
    callMcpTool,
    passphrase,
    focusDesktop,
    checkInline,
    capture,
    cwd,
}) {
    const available = await page.evaluate(async () => {
        const status = await window.electronAPI.vault.status();
        return status.ok || status.code !== 'keychain_unavailable';
    });
    if (!available && process.platform === 'linux') return 'Keyring unavailable. Lab skipped.';
    const lab = await startLab({ embedded: true });
    const origin = lab.origin;
    const scope = { profileId, origin, clientId: 'codex' };
    const button = (name, root = page) => root.getByRole('button', { name, exact: true });
    const dialog = page.getByRole('dialog');
    const input = (name) => dialog.locator('input[name="' + name + '"]');
    const closed = async (step) => {
        try {
            await dialog.waitFor({ state: 'hidden', timeout: 7000 });
        } catch {
            console.log('[E2E-UI] Lab dialog stayed open at ' + step);
            throw new Error('Lab dialog did not close at ' + step);
        }
    };
    const configure = async (title) => {
        await button('授权 ' + title).click();
        await dialog.locator('select[name="profileId"]').selectOption(profileId);
        await input('origin').fill(origin);
    };
    const responses = [];
    const action = async (args) => {
        const reply = await callMcpTool('manage_profile', args);
        responses.push(reply);
        return reply.data;
    };
    const catalog = () => action({ ...scope, action: 'identity_catalog' });
    let browser, tab;
    try {
        await focusDesktop();
        await button('保险库').click();
        const vault = page.getByRole('region', { name: '本地保险库' });
        await vault.locator('input[name="passphrase"]').fill(passphrase);
        await button('解锁', vault).click();
        await button('编辑 个人资料').click();
        const enterNames = async () => {
            await button('补充分开的姓和名', dialog).click();
            await input('givenName').fill('Test');
            await input('familyName').fill('Person');
        };
        await enterNames();
        await input('address').fill('1 Example Lane');
        await button('添加自定义字段', dialog).click();
        await input('key-0').fill('department');
        await input('value-0').fill('Research');
        await button('保存', dialog).click();
        await closed('edit');
        await configure('个人资料');
        await input('alias').fill('Lab');
        const names = ['fullName', 'email', 'phone', 'address', 'custom.department'];
        for (const name of names)
            await dialog.locator('input[name="field"][value="' + name + '"]').check();
        await dialog.locator('input[name="remember"]').check();
        await button('允许填写', dialog).click();
        await closed('grant');
        const [grant] = (await catalog()).identities;
        assert.equal(grant?.alias, 'Lab');
        assert.deepEqual(grant.fields.slice().sort(), names.slice().sort());
        assert.deepEqual(
            (
                await action({
                    ...scope,
                    clientId: 'other',
                    action: 'identity_catalog',
                })
            ).identities,
            [],
        );
        await button('新建').click();
        await page.getByRole('menuitem', { name: '信用卡', exact: true }).click();
        // Use only this in-memory synthetic file. The same card is then selected
        // for a desktop-approved MCP request on the loopback checkout.
        await dialog.locator('input[type="file"]').setInputFiles({
            name: 'sample-card.json',
            mimeType: 'application/json',
            buffer: Buffer.from(
                JSON.stringify({
                    payment: {
                        credit_card: {
                            number: '42'.repeat(8),
                            name_on_card: 'Test Person',
                            given_name: 'Test',
                            family_name: 'Person',
                            exp_month: 12,
                            exp_year: 2099,
                            cvv: '000',
                        },
                    },
                }),
            ),
        });
        await dialog.getByRole('status').filter({ hasText: '尚未保存' }).waitFor();
        assert.equal(await input('cardNumber').inputValue(), '•••• 4242');
        assert.equal(await input('cardNumber').isEditable(), false);
        assert.equal(await input('saveCode').isChecked(), false);
        assert.equal(await input('securityCode').count(), 0);
        assert.equal(await input('expiry').inputValue(), '12/99');
        assert.equal(await input('title').inputValue(), '信用卡 4242');
        assert.ok(await dialog.evaluate((node) => !node.outerHTML.includes('42'.repeat(8))));
        await input('title').fill('模拟卡');
        await input('postalCode').fill('00000');
        await input('saveCode').check();
        await input('securityCode').fill('000');
        await button('保存', dialog).click();
        await closed('card');

        const address =
            'ws://127.0.0.1:' +
            port +
            '/t/' +
            encodeURIComponent(token) +
            '/devtools/browser/' +
            profileId;
        browser = await chromium.connectOverCDP(address).catch(() => {
            throw new Error('Lab relay unavailable');
        });
        tab = await browser.contexts()[0].newPage();
        tab.setDefaultTimeout(8000);
        await tab.goto(origin + '/enroll');
        await tab.bringToFront();
        const requestFill = () =>
            action({
                ...scope,
                action: 'use_identity',
                grantId: grant.grantId,
                fields: names,
            });
        // One invalid field must prevent every edit. Use only this lab page
        // and retain no exception text or DOM content in the report.
        for (const issue of ['hidden', 'conflict', 'duplicate', 'destination']) {
            await tab.evaluate((reason) => {
                const last = document.querySelector('input[data-cabin-field="custom.department"]');
                if (reason === 'hidden') last.style.display = 'none';
                if (reason === 'conflict') last.value = 'Already set';
                if (reason === 'duplicate') last.after(last.cloneNode());
                if (reason === 'destination')
                    document.querySelector('button').formAction = 'https://other.example.invalid/';
            }, issue);
            const refused = await requestFill().then(
                () => false,
                (err) => err.message.includes('IDENTITY_UNAVAILABLE'),
            );
            assert.ok(refused, 'Expected form refusal for ' + issue);
            assert.ok(
                await tab.evaluate(
                    (reason) =>
                        [...document.querySelectorAll('input')].every(
                            (el) =>
                                el.value ===
                                (reason === 'conflict' &&
                                el.dataset.cabinField === 'custom.department'
                                    ? 'Already set'
                                    : ''),
                        ),
                    issue,
                ),
                'Unexpected partial edit for ' + issue,
            );
            await tab.goto(origin + '/enroll');
        }
        const fill = await requestFill();
        assert.equal(fill.filled, 5);
        assert.equal(tab.url(), origin + '/enroll');
        assert.ok(
            await tab.evaluate(() =>
                [...document.querySelectorAll('input')].every(
                    (el) =>
                        el.value ===
                        {
                            fullName: 'Test Person',
                            email: 'fixture@example.invalid',
                            phone: '+1 202 555 0101',
                            address: '1 Example Lane',
                            'custom.department': 'Research',
                        }[el.dataset.cabinField],
                ),
            ),
        );
        await button('Continue', tab).click();
        await tab.waitForURL(origin + '/verify');
        await tab.locator('output').filter({ hasText: 'passed' }).waitFor();
        // A normal page transition needs no Cabin progress reports or user intervention.
        assert.equal(await page.locator('aside[aria-label="本人处理"]').count(), 0);
        await button('Continue', tab).click();
        await tab.waitForURL(origin + '/payment');
        const state = () => tab.locator('output').innerText();
        assert.equal(await state(), 'awaiting_verification');
        await focusDesktop();
        await configure('模拟卡');
        await button('填写测试卡', dialog).click();
        await closed('sandbox');
        await vault.getByText('已填写测试卡，未提交').waitFor();
        assert.equal(lab.submissions(), 0);
        assert.equal(lab.attempts(), 0);
        assert.ok(
            await tab.evaluate(() =>
                [...document.querySelectorAll('input')].every(
                    (el) =>
                        el.value ===
                        {
                            cardholder: 'Test Person',
                            cardNumber: '42'.repeat(8),
                            expiry: '12/2099',
                        }[el.dataset.cabinField],
                ),
            ),
        );
        await button('Confirm simulation', tab).click();
        await tab.locator('output').filter({ hasText: 'unknown' }).waitFor();
        assert.equal(lab.submissions(), 1);
        await tab.getByRole('link', { name: 'Check status' }).click();
        await tab.waitForURL(origin + '/receipt');
        assert.equal(await state(), 'success');
        await tab.reload();
        assert.equal(await state(), 'success');
        assert.equal(lab.submissions(), 1);
        assert.equal(lab.attempts(), 1, 'Expected one network submission');
        await tab.goto(origin + '/failed');
        assert.equal(await state(), 'failure');
        // The ordinary-site path does not depend on the optional extension or
        // data-cabin markup. Only synthetic fields are examined by this verifier.
        const navigate = async (route) => {
            await tab.goto(origin + route);
            await tab.bringToFront();
            await focusDesktop();
        };
        const banner = page.locator('aside[aria-label="本人处理"]');
        const cli = async (args) => {
            const data = await execute([...args, '--id', profileId], {
                cwd,
                token,
                base: 'http://127.0.0.1:' + port,
            });
            responses.push(data);
            return data;
        };
        const ask = async (reason, viaCli = false) => {
            const result = viaCli
                ? await cli(['fill', '--kind', reason, '--origin', origin])
                : await action({
                      action: 'request_fill',
                      reason,
                      profileId,
                      origin,
                      clientId: 'pi',
                  });
            assert.equal(result.status, 'pending');
            const poll = () =>
                viaCli
                    ? cli(['fill-status', '--request', result.requestId])
                    : action({
                          action: 'assistance_status',
                          profileId,
                          requestId: result.requestId,
                      });
            await dialog.waitFor({ timeout: 8000 });
            await dialog.getByText(origin, { exact: true }).waitFor();
            return poll;
        };
        const review = async (reason, viaCli = false) => {
            const poll = await ask(reason, viaCli);
            await button('确认填写', dialog).waitFor({ timeout: 8000 });
            return poll;
        };
        const complete = async (poll, n) => {
            await closed('standard fill');
            await banner.getByText(new RegExp('已填写 ' + n + ' 项')).waitFor();
            const progress = await poll();
            assert.equal(progress.status, 'pending');
            assert.equal(progress.filled, n);
            assert.equal(await state(), 'ready');
            await tab.goto(origin + '/failed');
            await focusDesktop();
            await button('已处理，继续', banner).click();
            await banner.waitFor({ state: 'hidden' });
            assert.equal((await poll()).status, 'user_done');
        };
        console.log('[E2E-UI] Checking standard site and preview replacement');
        await navigate('/standard');
        await button('填入网页 个人资料').click();
        await dialog.locator('select[name="profileId"]').selectOption(profileId);
        await dialog.locator('select[name="origin"]').selectOption(origin);
        await button('确认填写', dialog).waitFor();
        await tab.evaluate(() => {
            const el = document.querySelector('input');
            el.replaceWith(el.cloneNode());
        });
        await button('确认填写', dialog).click();
        await dialog.getByRole('alert').waitFor();
        assert.ok(
            await tab.evaluate(() =>
                [...document.querySelectorAll('input')].every((el) => !el.value),
            ),
        );
        await button('重新预览', dialog).click();
        await dialog.locator('input[value="email"]').uncheck();
        await button('确认填写', dialog).click();
        await closed('desktop contact');
        assert.ok(
            await tab.evaluate(() => {
                const [name, email, tel] = document.querySelectorAll('input');
                return (
                    name.value === 'Test Person' && !email.value && tel.value === '+1 202 555 0101'
                );
            }),
        );
        await navigate('/standard');
        const decline = await review('identity');
        await button('拒绝', dialog).click();
        await closed('decline');
        assert.equal((await decline()).status, 'declined');
        assert.ok(
            await tab.evaluate(() =>
                [...document.querySelectorAll('input')].every((el) => !el.value),
            ),
        );
        await navigate('/contact-split');
        const contact = await review('identity');
        await button('确认填写', dialog).click();
        await closed('separate names');
        assert.ok(
            await tab.evaluate(
                () =>
                    document.querySelector('[autocomplete="given-name"]').value === 'Test' &&
                    document.querySelector('[autocomplete="family-name"]').value === 'Person',
            ),
        );
        await complete(contact, 2);
        await button('锁定', vault).click();
        await button('解锁', vault).waitFor();
        await navigate('/checkout');
        console.log('[E2E-UI] Checking locked-vault agent request');
        const structure = await action({ action: 'fill_check', reason: 'card', profileId, origin });
        assert.equal(structure.status, 'ready');
        assert.equal(structure.embedded, false);
        assert.deepEqual(Object.keys(structure).sort(), [
            'action',
            'embedded',
            'profileId',
            'status',
        ]);
        const first = await ask('card');
        await input('passphrase').fill(passphrase);
        await button('解锁', dialog).click();
        assert.equal(await input('useSavedCode').isChecked(), false);
        assert.equal(await input('oneTimeCode').inputValue(), '');
        assert.equal(await dialog.locator('input[value="postalCode"]').isChecked(), false);
        await dialog.getByText('有效期 · MM/YY', { exact: true }).waitFor();
        await capture?.('vault-review-card');
        await input('useSavedCode').check();
        await button('确认填写', dialog).click();
        await closed('saved code');
        assert.ok(
            await tab.evaluate(() => {
                const [name, number, date, code, postal] = document.querySelectorAll('input');
                return (
                    name.value === 'Test Person' &&
                    number.value === '42'.repeat(8) &&
                    date.value === '12/99' &&
                    code.value === '000' &&
                    !postal.value
                );
            }),
        );
        await complete(first, 4);
        for (const route of ['/checkout-long', '/checkout-split', '/checkout-month']) {
            console.log('[E2E-UI] Checking alternate expiry ' + route);
            await navigate(route);
            const poll = await review('card', route === '/checkout-long');
            await input('oneTimeCode').fill('0000');
            await dialog.locator('input[value="postalCode"]').check();
            await button('确认填写', dialog).click();
            await closed('alternate expiry');
            assert.ok(
                await tab.evaluate((path) => {
                    const field = (key) =>
                        document.querySelector('[autocomplete="' + key + '"]')?.value;
                    return (
                        field('cc-csc') === '0000' &&
                        field('billing postal-code') === '00000' &&
                        (path === '/checkout-split'
                            ? field('cc-exp-month') === '12' && field('cc-exp-year') === '2099'
                            : field('cc-exp') ===
                              (path === '/checkout-month' ? '2099-12' : '12/2099'))
                    );
                }, route),
            );
            await complete(poll, 5);
        }
        await navigate('/checkout-spaced');
        const spaced = await review('card');
        await dialog.getByText('有效期 · MM / YY', { exact: true }).waitFor();
        await button('确认填写', dialog).click();
        await closed('separate cardholder names and spaced expiry');
        assert.ok(
            await tab.evaluate(
                () =>
                    document.querySelector('[autocomplete="cc-given-name"]').value === 'Test' &&
                    document.querySelector('[autocomplete="cc-family-name"]').value === 'Person' &&
                    document.querySelector('[autocomplete="cc-exp"]').value === '12 / 99' &&
                    !document.querySelector('[autocomplete="cc-csc"]').value,
            ),
        );
        await complete(spaced, 4);
        console.log('[E2E-UI] Checking merchant and embedded recipient approval');
        await navigate('/checkout-frame');
        const frameCheck = await cli(['fill-check', '--kind', 'card', '--origin', origin]);
        assert.deepEqual(frameCheck, { profileId, status: 'ready', embedded: true });
        const hosted = await review('card');
        await dialog.getByText(lab.processorOrigin, { exact: true }).waitFor();
        await dialog.getByText(/客户端标记 Pi/).waitFor();
        assert.ok(await button('确认填写', dialog).isDisabled());
        assert.equal(await input('approveFrame').isChecked(), false);
        await capture?.('vault-review-embedded');
        await input('approveFrame').check();
        await input('useSavedCode').check();
        await button('确认填写', dialog).click();
        await closed('embedded confirmation');
        const inside = tab.frame({ url: lab.processorOrigin + '/hosted' });
        assert.ok(inside);
        assert.ok(
            await inside.evaluate(() => {
                const [number, month, year, code] = document.querySelectorAll('input,select');
                return (
                    number.value === '42'.repeat(8) &&
                    month.value === '12' &&
                    year.value === '2099' &&
                    code.value === '000' &&
                    document.querySelector('output').value === 'ready'
                );
            }),
        );
        assert.ok(!JSON.stringify(responses).includes(lab.processorOrigin));
        await complete(hosted, 3);
        if (checkInline) {
            console.log('[E2E-UI] Checking optional standard Chrome extension');
            await tab.goto(origin + '/checkout');
            await tab.bringToFront();
            await tab.locator('input[autocomplete="cc-number"]').click();
            const panel = tab.locator('[data-cabin-suggestions]');
            try {
                await panel.waitFor({ timeout: 7500 });
            } catch {
                const worker = browser
                    .contexts()[0]
                    .serviceWorkers()
                    .some((w) => w.url().endsWith('/worker.js'));
                console.log('[E2E-UI] Inline worker visible to verifier=' + worker);
                throw new Error('Cabin suggestion panel did not appear');
            }
            assert.ok(await panel.evaluate((el) => el.shadowRoot === null && !el.textContent));
            assert.ok(
                await tab.evaluate(() =>
                    [...document.querySelectorAll('input')].every((el) => !el.value),
                ),
            );
            const box = await panel.boundingBox();
            await tab.mouse.click(box.x + 48, box.y + box.height - 22);
            await focusDesktop();
            await dialog.getByText(origin, { exact: true }).waitFor({ timeout: 6000 });
            await button('确认填写', dialog).waitFor();
            assert.ok(await dialog.locator('select[name="fillItem"]').isDisabled());
            assert.equal(await input('useSavedCode').isChecked(), false);
            await button('确认填写', dialog).click();
            await closed('extension selection');
            await banner.waitFor({ state: 'hidden' });
            assert.ok(
                await tab.evaluate(() => {
                    const [name, number, date, code, postal] = document.querySelectorAll('input');
                    return (
                        name.value === 'Test Person' &&
                        number.value === '42'.repeat(8) &&
                        date.value === '12/99' &&
                        !code.value &&
                        !postal.value
                    );
                }),
            );
            await navigate('/failed');
            console.log(
                '[E2E-UI] Inline candidate selected and confirmed without code or billing fields',
            );
        }
        assert.equal(lab.attempts(), 1);
        await button('锁定', vault).waitFor();
        const clean = await page.evaluate(async () => {
            const logs = JSON.stringify(await window.electronAPI.appLogs.getLogs());
            return ![
                '42'.repeat(8),
                'fixture@example.invalid',
                '1 Example Lane',
                'Test Person',
                '+1 202 555 0101',
            ].some((s) => logs.includes(s));
        });
        assert.ok(clean);
        assert.ok(
            ![
                '42'.repeat(8),
                'fixture@example.invalid',
                '1 Example Lane',
                'Test Person',
                '+1 202 555 0101',
            ].some((s) => JSON.stringify(responses).includes(s)),
        );
        await focusDesktop();
        await button('授权 个人资料').click();
        await button('撤销', dialog).click();
        await button('撤销', dialog).waitFor({ state: 'hidden' });
        await button('关闭', dialog).click();
        await closed('revoke');
        assert.deepEqual((await catalog()).identities, []);
        await button('锁定', vault).click();
        await button('解锁', vault).waitFor();
        await button('后退').click();
        await page.getByTestId('automation-settings-panel').waitFor();
        return 'Scoped fields, user-approved checkout and cross-origin frame, five expiry formats, separate names, protected codes, one simulation and four outcomes';
    } finally {
        await tab?.close().catch(() => {});
        await browser?.close().catch(() => {});
        await lab.close();
    }
}
