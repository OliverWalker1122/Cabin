import { approvalFixture } from './cli-approval-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

export async function verifyCliBrowser({
    root,
    server,
    testKey,
    profile,
    page,
    shop,
    assistance,
    desktop,
    itemId,
    selected,
    synthetic,
}) {
    const { listenCli } = await import(root + 'transport/cliPipe.js');
    const { createDesktopCli } = await import(root + 'services/desktopCli.js');
    const { desktopCommand } = await import(
        (root.startsWith('../dist') ? '../dist/standalone/' : '../') +
            'skills/cabin/scripts/cabin.mjs'
    );
    const home = await mkdtemp(path.join(os.tmpdir(), 'cb-'));
    let approved = 0;
    const { registerCliIpc } = await import(root + 'ipc/projectIpc.js');
    const ui = approvalFixture(registerCliIpc);
    const bridge = createDesktopCli({
        home,
        listenCli,
        app: {
            isPackaged: false,
            getAppPath: () =>
                root.startsWith('../dist') ? path.resolve('dist/standalone') : process.cwd(),
        },
        store: new Map(),
        transport: server,
        assistance,
        getRunningProvider: id => id === profile.id ? 'system-chrome' : undefined,
        getToken: () => testKey,
        windows: ui.windows,
    });
    ui.bind(bridge);
    ui.events.on('cli-approval-changed', () => {
        const request = ui.read();
        if (!request) return;
        approved++;
        assert.equal(request.target?.id, profile.id);
        assert.equal(request.client, 'pi');
        assert.ok(ui.answer(request.id, 'scope', false));
    });
    const { access } = bridge;
    const run = (...args) => desktopCommand([...args, '--client', 'pi'], { cwd: home, home });
    const call = async (...args) => {
        const result = await run(...args);
        assert.ok(result.ok, args[0] + ' failed: ' + result.error?.code);
        assert.ok(!JSON.stringify(result).includes(testKey));
        return result.data;
    };
    const selectTab = async () => {
        const { tabs } = await call('tabs');
        const match = tabs.filter((t) => t.origin === shop);
        assert.equal(match.length, 1, 'expected a single merchant tab');
        await call('tab', match[0].tab);
    };
    try {
        await page.goto(shop + '/cli');
        await access.sync();
        assert.equal((await call('start', profile.name)).profileId, profile.id);
        await selectTab();
        const snapshot = await call('snapshot');
        assert.ok(!JSON.stringify(snapshot).includes('never-output'));
        const [city, password, select, button] = snapshot.frames[0].elements;
        await call('fill', city.ref, 'Test');
        assert.equal((await run('fill', password.ref, 'Test')).error.code, 'SENSITIVE_FIELD');
        await call('select', select.ref, 'East');
        await call('click', button.ref);
        assert.equal(await page.locator('button').innerText(), 'Saved');
        assert.equal(await page.locator('select').inputValue(), 'East');
        assert.equal(await page.locator('input').first().inputValue(), 'Test');
        assert.equal((await run('click', button.ref)).error.code, 'STALE_REF');
        assert.equal(server.cdpGuard.getProfileSessionCount(profile.id), 1);
        assistance.setCardMode('focused');
        assert.equal((await call('card-mode')).fillMode, 'focused');
        assert.equal(
            (await run('card', '--mode', 'form', '--origin', shop)).error.code,
            'CARD_MODE_FOCUSED_REQUIRED',
        );
        await call('goto', shop + '/split');
        const split = await call('snapshot', '--structure');
        assert.ok(split.frames.every((frame) => !Object.hasOwn(frame, 'text')));
        const number = split.frames.flatMap((f) => f.elements).find((e) => e.type === 'tel');
        assert.ok(
            number,
            'Expected number in frame tree ' +
                JSON.stringify(split.frames.map((f) => f.elements.map((e) => e.type))),
        );
        await call('focus', number.ref);
        const request = await call('card', '--mode', 'focused', '--origin', shop);
        assert.equal(request.status, 'pending');
        assert.equal((await run('snapshot')).error.code, 'CARD_REVIEW_ACTIVE');
        const { requestId } = request;
        const status = () => call('fill-status', '--request', requestId);
        assert.equal((await status()).status, 'pending');
        const provider = {
            beginDesktopFill: () => ({
                ...selected,
                obtain: ([key]) => ({ [key]: synthetic()[key] }),
            }),
        };
        const review = await desktop.preview(
            provider,
            { profileId: profile.id, requestId, itemId, origin: shop },
            () => true,
        );
        await desktop.confirm(
            {
                ticket: review.ticket,
                approveFrame: true,
                keyboard: true,
                resumeAfterFill: true,
                fields: selected.present,
            },
            () => true,
        );
        const receipt = await status();
        assert.equal(receipt.status, 'user_done');
        assert.ok(receipt.remaining.includes('{{CABIN:CARD_EXP}}'));
        await selectTab();
        const remaining = await call('snapshot');
        assert.ok(!JSON.stringify(remaining).includes('42'.repeat(8)));
        const exp = remaining.frames.flatMap((f) => f.elements).find((e) => e.label === '有效期');
        assert.ok(
            exp,
            'Expected expiry in focused control tree ' +
                JSON.stringify(
                    remaining.frames.map((f) => f.elements.map((e) => [e.type, e.label.length])),
                ),
        );
        await call('focus', exp.ref);
        const done = await call(
            'fill-field',
            '--request',
            requestId,
            '--placeholder',
            '{{CABIN:CARD_EXP}}',
        );
        assert.equal(done.filled, 2);
        await call('disconnect');
        assert.equal(page.isClosed(), false);
        await selectTab();
        await call('goto', shop + '/direct');
        assistance.setCardMode('form');
        assert.equal((await call('card-mode')).fillMode, 'form');
        const form = await call('card', '--mode', 'form');
        assert.equal(form.status, 'pending');
        const manual = await desktop.preview(
            { beginDesktopFill: () => ({ ...selected, obtain: synthetic }) },
            { profileId: profile.id, requestId: form.requestId, itemId, origin: shop },
            () => true,
        );
        await desktop.confirm({ ticket: manual.ticket, fields: selected.present }, () => true);
        const filled = await call('fill-status', '--request', form.requestId);
        assert.equal(filled.filled, 2);
        assert.equal(filled.status, 'pending');
        assert.equal((await run('tabs')).error.code, 'CARD_REVIEW_ACTIVE');
        await page.goto(shop + '/cli');
        assert.ok(assistance.resolve(profile.id, form.requestId, 'user_done'));
        assert.equal((await call('fill-status', '--request', form.requestId)).status, 'user_done');
        await selectTab();
        assert.equal(approved, 1);
        assert.ok(access.revoke(access.list()[0].id));
        for (let i = 0; i < 40 && server.cdpGuard.getProfileSessionCount(profile.id); i++)
            await delay(50);
        assert.equal(server.cdpGuard.getProfileSessionCount(profile.id), 0);
        assert.equal(page.isClosed(), false);
        console.log(
            'PASS · Skill pipe, desktop pairing, guarded Playwright session, reference checks, both card modes, manual and automatic handback, disconnect and revoke',
        );
    } finally {
        access.stop();
        await rm(home, { recursive: true, force: true });
    }
}
