// Isolated, synthetic HTTPS sites intercepted in memory. No remote checkout,
// user profiles, user card, real tokens, files, screenshots or submission.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { build } from 'esbuild';
import { openTestBrowser } from './guarded-test-browser.mjs';
import { verifyCardReview } from './verify-card-review.mjs';
import { verifyCliBrowser } from './verify-cli-browser.mjs';
import WebSocket from 'ws';
const root = process.argv.includes('--built') ? '../dist/electron/' : '../electron/';
const { createAutomationBackend } = await import(root + 'services/automationService.js');
const { ProfileAssistance } = await import(root + 'services/profileAssistance.js');
const { DesktopFill } = await import(root + 'services/desktopFill.js');
const { AutomationServer } = await import(root + 'transport/automationServer.js');
const { prepareStandardForm, checkStandardForm } = await import(root + 'drivers/standardForm.js');
console.log('Checkout tests · ' + root + ' · fixed slot 1');

const shop = 'https://shop.example.test';
const bridge = 'https://merchant.invalid';
const card = 'https://payments.example.org';
const controls =
    '<form autocomplete="off"><input name="card_number"><input id="card_expiry_date" placeholder="MM / YY"><input type="password" name="card_cvn"></form>';
const hosted = `<form autocomplete="off">
    <input name="card_number">
    <input type="hidden" name="card_expiry_date" value="processor-managed">
    <select name="card_expiry_date_month"><option value="">MM</option><option>12</option></select>
    <select name="card_expiry_date_year"><option value="">YYYY</option><option>2099</option></select>
    <input type="password" name="card_cvn">
    <input readonly autocomplete="email" value="locked@example.invalid">
    <input disabled autocomplete="billing address-line1" value="locked address">
</form>`;
const direct =
    '<form><input autocomplete="cc-number"><input autocomplete="cc-exp"><input autocomplete="cc-csc"></form>';
const embed = (url, attrs = '', height = 420) =>
    '<iframe width="520" height="' + height + '" ' + attrs + ' src="' + url + '"></iframe>';
const fieldFrame = (url) => embed(url, '', 72);
const routes = new Map([
    [shop + '/cli','<h1>Demo</h1><label>City<input></label><input type="password" value="never-output"><select><option>Choose</option><option>East</option></select><button onclick="this.textContent=\'Saved\'">Save</button>'],
    [shop + '/checkout', embed(bridge + '/checkout')],
    [bridge + '/checkout', embed(card + '/form')],
    [card + '/form', controls],
    [shop + '/hosted', embed(bridge + '/hosted')],
    [bridge + '/hosted', embed(card + '/hosted')],
    [card + '/hosted', hosted],
    [shop + '/long', embed(bridge + '/long')],
    [bridge + '/long', embed(card + '/long')],
    [
        card + '/long',
        hosted.replace(
            '<input name="card_number">',
            '<section style="height:900px">Billing address</section>' +
                '<input type="radio" required name="card_type" value="001" id="t1"><label for="t1"><img alt="Visa"><span> Visa </span></label>' +
                '<label><input type="radio" name="card_type" value="002">Mastercard</label>' +
                '<label><input type="radio" name="card_type" value="003">Amex</label>' +
                '<br><input name="card_number">',
        ),
    ],
    [shop + '/same', embed(shop + '/direct')],
    [shop + '/direct', direct],
    [shop + '/twice', embed(card + '/form') + embed(card + '/form')],
    [shop + '/mixed', direct + embed(card + '/form')],
    [shop + '/hidden', embed(card + '/form', 'style="opacity:0"')],
    [shop + '/sandbox', embed(card + '/form', 'sandbox')],
    [shop + '/unknown', '<form><input name="myNumber"><input name="code"></form>'],
    [shop + '/lone', '<form><input name="card_number"></form>'],
    [shop + '/locked', direct.replace('cc-number"', 'cc-number" readonly')],
    [
        shop + '/hidden-number',
        hosted.replace('name="card_number"', 'name="card_number" type="hidden"'),
    ],
    [shop + '/masked-expiry', hosted.replace('type="hidden"', 'style="display:none"')],
    [
        shop + '/hidden-year',
        hosted.replace(
            '<select name="card_expiry_date_year"',
            '<select hidden name="card_expiry_date_year"',
        ),
    ],
    [shop + '/missing-year', '<form><input name="card_number"><input name="exp_month"></form>'],
    [shop + '/visible-combined', hosted.replace('type="hidden"', 'type="text"')],
    [shop + '/duplicate', hosted.replace('</form>', '<input name="card_number"></form>')],
    [shop + '/invalid-type', direct.replace('cc-number"', 'cc-number" type="date"')],
    [shop + '/optional-code', direct.replace('cc-csc"', 'cc-csc" disabled')],
    [shop + '/locked-identity', '<form><input autocomplete="name" readonly></form>'],
    [
        shop + '/conflict',
        '<form><input autocomplete="cc-number" id="card_cvn"><input autocomplete="cc-exp"></form>',
    ],
    [shop + '/cross', direct.replace('<form>', '<form action="' + card + '/form">')],
    [
        shop + '/offsite',
        direct.replace('</form>', '<button formaction="' + card + '/form"></button></form>'),
    ],
    [shop + '/identity', embed(card + '/identity')],
    [card + '/identity', '<form><input autocomplete="name"></form>'],
]);
const selected = { kind: 'card', present: ['cardNumber', 'expiry'] };
const split = { cardNumber: [0, 0, 0], expiry: [0, 1, 0], cvc: [0, 2, 0] };
const local = { cardNumber: [0], expiry: [1] };
const labeled = '<label>Card number<input></label><input aria-label="Expiration date">';
routes.set(shop + '/labeled', labeled);
routes.set(shop + '/wrong-label', labeled.replace('Card number', 'Order number'));
routes.set(shop + '/invisible', labeled.replace('<input>', '<input hidden>'));
routes.set(
    shop + '/moved',
    labeled.replace('<input>', '<input onfocus="document.querySelectorAll(\'input\')[1].focus()">'),
);
routes.set(shop + '/other-action', '<form action="' + card + '/receive">' + labeled + '</form>');
routes.set(shop + '/split', embed(bridge + '/parts'));
routes.set(
    bridge + '/parts',
    ['number', 'date', 'code'].map((name) => fieldFrame(card + '/' + name)).join(''),
);
routes.set(card + '/number', '<input autocomplete="cc-number" type="tel">');
routes.set(card + '/date', '<input aria-label="有效期" placeholder="MM/YY">');
routes.set(card + '/code', '<input type="password" aria-label="Security code">');
routes.set(shop + '/different', embed(card + '/number') + embed(bridge + '/date'));
routes.set(bridge + '/date', '<input autocomplete="cc-exp">');
routes.set(
    shop + '/separate',
    ['number', 'month', 'year'].map((name) => fieldFrame(card + '/' + name)).join(''),
);
routes.set(
    card + '/month',
    '<select autocomplete="cc-exp-month"><option value="">MM</option><option>12</option></select>',
);
routes.set(card + '/year', '<input autocomplete="cc-exp-year" maxlength="2">');
// Use the project's React locally. No CDN, profile, screenshots, or real data.
const fixture = await build({
    stdin: {
        resolveDir: process.cwd(),
        contents: `
            import React, {useState} from 'react';
            import {createRoot} from 'react-dom/client';
            function Checkout() {
                const [pan, setPan] = useState('');
                const [date, setDate] = useState('');
                return React.createElement('form', {'data-ok': pan === '4242 4242 4242 4242' && date === '12 / 99'},
                    React.createElement('input', {autoComplete:'cc-number', value:pan,
                        onChange:e => setPan(e.target.value.split(' ').join('').match(/.{1,4}/g)?.join(' ') || '')}),
                    React.createElement('input', {autoComplete:'cc-exp', value:date,
                        onChange:e => setDate(e.target.value.replaceAll(' ', '').replace('/', ' / '))}));
            }
            createRoot(document.getElementById('root')).render(React.createElement(Checkout));
        `,
    },
    define: { 'process.env.NODE_ENV': '"production"' },
    bundle: true,
    write: false,
});
routes.set(
    shop + '/controlled',
    '<div id="root"></div><script>' + fixture.outputFiles[0].text + '</script>',
);
const { browser, debugPort, close } = await openTestBrowser(1);
let server, desktop;
const clients = new Set();
try {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    let unexpected = 0;
    await ctx.route('**/*', (route) => {
        const body = routes.get(route.request().url());
        if (!body || route.request().method() !== 'GET') {
            unexpected++;
            return route.abort();
        }
        return route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: '<!doctype html><html><body>' + body + '</body></html>',
        });
    });
    const page = await ctx.newPage();
    const probe = (kind = 'card', origin = shop) => checkStandardForm({ debugPort }, origin, kind);
    const open = () => prepareStandardForm({ debugPort }, shop, selected);
    const checks = [
        ['direct', 'ready', false],
        ['same', 'ready', true],
        ['checkout', 'ready', true],
        ['hosted', 'ready', true],
        ['hidden', 'no_form'],
        ['sandbox', 'no_form'],
        ['twice', 'ambiguous', 'multiple_forms'],
        ['mixed', 'ambiguous', 'multiple_forms'],
        ['unknown', 'no_form'],
        ['conflict', 'ambiguous', 'field_conflict'],
        ['cross', 'unsupported', 'cross_origin_action'],
        ['offsite', 'unsupported', 'cross_origin_action'],
        ['lone', 'unsupported', 'missing_expiry'],
        ['locked', 'unsupported', 'not_editable'],
        ['hidden-number', 'unsupported', 'not_editable'],
        ['masked-expiry', 'unsupported', 'not_editable'],
        ['hidden-year', 'unsupported', 'not_editable'],
        ['missing-year', 'unsupported', 'expiry_layout'],
        ['visible-combined', 'unsupported', 'expiry_layout'],
        ['duplicate', 'ambiguous', 'duplicate_field'],
        ['invalid-type', 'unsupported', 'unsupported_control'],
        ['optional-code', 'ready', false],
        ['locked-identity', 'unsupported', 'not_editable', 'identity'],
        ['identity', 'no_form', null, 'identity'],
    ];
    for (const [route, expected, detail, kind] of checks) {
        await page.goto(shop + '/' + route);
        const state = await probe(kind);
        assert.equal(
            state.status,
            expected,
            'Unexpected preflight for ' + route + ': ' + state.status,
        );
        if (expected === 'ready') assert.deepEqual(state, { status: 'ready', embedded: detail });
        else if (detail) assert.deepEqual(state, { status: expected, issue: detail }, route);
    }
    await page.goto(shop + '/optional-code');
    const optional = await open();
    try {
        assert.equal(optional.preview.cvc, false);
        assert.deepEqual(optional.preview.fields, selected.present);
    } finally {
        optional.close();
    }
    await page.goto(shop + '/hosted');
    const hostedPreview = await open();
    try {
        await page
            .frame({ url: card + '/hosted' })
            .locator('select')
            .last()
            .evaluate((el) => {
                el.disabled = true;
            });
        let obtained = false;
        await assert.rejects(
            hostedPreview.apply(() => {
                obtained = true;
                return {};
            }),
        );
        assert.equal(
            obtained,
            false,
            'Revalidate the visible expiry pair before opening the vault',
        );
    } finally {
        hostedPreview.close();
    }
    console.log(
        'PASS · ' + checks.length + ' structural preflights, same-process and cross-process frames',
    );
    const changes = [
        'hidden',
        'navigate',
        'replace',
        'extra',
        'destination',
        'tab',
        'merchantSPA',
        'bridgeSPA',
    ];
    for (const mutation of changes) {
        await page.goto(shop + '/checkout');
        const handle = await open();
        let obtained = 0,
            extra;
        try {
            const child = page.frame({ url: card + '/form' });
            if (mutation === 'hidden')
                await page.locator('iframe').evaluate((el) => (el.hidden = true));
            if (mutation === 'navigate') await child.goto(card + '/form');
            if (mutation === 'merchantSPA')
                await page.evaluate(() => history.pushState({}, '', '/different'));
            if (mutation === 'bridgeSPA')
                await page
                    .frame({ url: bridge + '/checkout' })
                    .evaluate(() => history.replaceState({}, '', '/different'));
            if (mutation === 'replace')
                await child
                    .locator('input')
                    .first()
                    .evaluate((el) => el.replaceWith(el.cloneNode()));
            if (mutation === 'extra')
                await page.locator('iframe').evaluate(
                    (el) =>
                        new Promise((r) => {
                            const n = el.cloneNode();
                            n.onload = () => r();
                            el.after(n);
                        }),
                );
            if (mutation === 'destination')
                await child
                    .locator('form')
                    .evaluate((el) => (el.action = 'https://other.example.invalid'));
            if (mutation === 'tab') {
                extra = await ctx.newPage();
                await extra.goto(shop + '/direct');
                await page.bringToFront();
            }
            await assert.rejects(
                handle.apply(() => {
                    obtained++;
                    return {};
                }),
            );
            assert.equal(obtained, 0, 'Obtained data after ' + mutation);
        } finally {
            handle.close();
            await extra?.close();
        }
    }
    console.log(
        'PASS · ' +
            changes.length +
            ' changes between preview and approval rejected before any vault read',
    );
    await page.goto(shop + '/checkout');
    await page.bringToFront();
    const session = await ctx.newCDPSession(page);
    const { targetInfos } = await session.send('Target.getTargets');
    assert.ok(
        targetInfos.filter((target) => target.type === 'iframe').length >= 2,
        'Expected nested out-of-process frames',
    );
    await session.detach();
    assert.deepEqual(await probe('card', card), { status: 'site_not_found' });
    const combined = await open();
    try {
        assert.equal(combined.preview.expiryFormat, 'MM / YY');
        assert.ok(
            await combined.apply(() => ({
                cardNumber: '42'.repeat(8),
                expiry: '12/2099',
                cvc: '000',
            })),
        );
        assert.ok(
            await page.frame({ url: card + '/form' }).evaluate(() => {
                const [number, date, code] = document.querySelectorAll('input');
                return (
                    number.value === '42'.repeat(8) &&
                    date.value === '12 / 99' &&
                    code.value === '000'
                );
            }),
        );
    } finally {
        combined.close();
    }
    const synthetic = () => ({ cardNumber: '42'.repeat(8), expiry: '12/2099' });
    const mapped = async (hints, run) => {
        const handle = await prepareStandardForm({ debugPort }, shop, selected, hints);
        try {
            await run(handle);
        } finally {
            handle.close();
        }
    };
    await page.goto(shop + '/long');
    const long = page.frame({ url: card + '/long' });
    await long.evaluate(() => {
        window.keys = 0;
        window.types = 0;
        document.addEventListener('keydown', (event) => {
            if (event.code !== 'Space') window.keys++;
        });
        document.addEventListener('change', (event) => {
            if (event.target.type === 'radio' && event.isTrusted && !window.keys) window.types++;
        });
    });
    const position = () =>
        long.evaluate(() => {
            const el = document.querySelector('input[name="card_number"]');
            return {
                belowFold: el.getBoundingClientRect().top >= innerHeight,
                focused: document.activeElement === el,
                empty: !el.value,
                noKeys: window.keys === 0,
            };
        });
    await mapped(undefined, async (handle) => {
        assert.equal(handle.preview.cardType, true);
        assert.deepEqual(await position(), {
            belowFold: true,
            focused: false,
            empty: true,
            noKeys: true,
        });
        const ok = await handle.apply(
            () => ({ ...synthetic(), cvc: '000' }),
            () => true,
            true,
        );
        if (!ok) console.log('Long checkout stopped', await position());
        assert.ok(
            ok,
            'Approved keyboard fill should reveal the card section below the billing address',
        );
        assert.ok(
            await long.evaluate(() => {
                const form = document.forms[0].elements;
                return (
                    form.card_number.value === '42'.repeat(8) &&
                    form.card_expiry_date_month.value === '12' &&
                    form.card_expiry_date_year.value === '2099' &&
                    form.card_cvn.value === '000' &&
                    window.keys === 19 &&
                    window.types === 1 &&
                    document.getElementById('t1').checked
                );
            }),
        );
    });
    console.log('PASS · offscreen card type selected before digits in nested payment frame');
    const networks =
        '<label><input type="radio" name="card_type" value="1">Visa</label>' +
        '<label><input type="radio" name="card_type" value="2">MasterCard</label>' +
        '<label><input type="radio" name="card_type" value="3">American Express</label>';
    const dropdown =
        '<select autocomplete="cc-type"><option value="">Choose</option>' +
        '<option value="1">Visa</option><option value="2">MasterCard</option>' +
        '<option value="3">Amex</option></select>';
    const withTypes = async (html) => {
        await page.goto(shop + '/direct');
        await page.evaluate((options) => {
            const f = document.forms[0];
            f.insertAdjacentHTML('afterbegin', options);
            f.insertAdjacentHTML('beforeend', '<button>Finish</button>');
            window.submitted = 0;
            f.onsubmit = (e) => {
                e.preventDefault();
                window.submitted++;
            };
        }, html);
    };
    for (const [html, digits, expected, hints] of [
        [networks, '51'.repeat(8), '2'],
        [dropdown, '37' + '0'.repeat(13), '3'],
        [networks, '42'.repeat(8), '1', { cardNumber: [3], expiry: [4] }],
    ]) {
        await withTypes(html);
        await mapped(hints, async (handle) => {
            assert.equal(handle.preview.cardType, true);
            assert.ok(await handle.apply(() => ({ ...synthetic(), cardNumber: digits })));
            assert.ok(
                await page.evaluate(
                    (value) =>
                        !window.submitted && document.querySelector(':checked')?.value === value,
                    expected,
                ),
            );
        });
    }
    for (const html of [
        networks.replace('value="2"', 'checked value="2"'),
        networks.replace('value="1"', 'disabled value="1"'),
        networks.replace('value="1"', 'value="amex"'),
        networks.replace('MasterCard', 'Visa'),
        dropdown.replace('Visa', 'Other'),
    ]) {
        await withTypes(html);
        await mapped(undefined, async (handle) => {
            await assert.rejects(handle.apply(synthetic), { issue: 'card_type_unverified' });
            assert.ok(
                await page.evaluate(
                    () =>
                        !window.submitted &&
                        !document.querySelector('[autocomplete=cc-number]').value,
                ),
            );
        });
    }
    await withTypes(networks);
    await mapped(undefined, async (handle) => {
        await page
            .locator('input[type=radio]')
            .first()
            .evaluate((el) => el.replaceWith(el.cloneNode()));
        let obtained = false;
        await assert.rejects(
            handle.apply(() => {
                obtained = true;
                return synthetic();
            }),
        );
        assert.equal(obtained, false);
    });
    await withTypes(networks);
    await mapped(undefined, async (handle) => {
        await page.evaluate(() =>
            document.addEventListener(
                'change',
                () => {
                    const el = document.querySelector('[autocomplete=cc-number]');
                    el.replaceWith(el.cloneNode());
                },
                { once: true },
            ),
        );
        await assert.rejects(handle.apply(synthetic), { issue: 'card_type_unverified' });
        assert.ok(
            await page.evaluate(
                () =>
                    !window.submitted && !document.querySelector('[autocomplete=cc-number]').value,
            ),
        );
    });
    console.log(
        'PASS · typed and mapped card forms, native radios and select, conflicting, stale and replaced controls, no submission',
    );
    for (const change of ['covered', 'replaced']) {
        await page.goto(shop + '/long');
        const checkout = page.frame({ url: card + '/long' });
        await checkout.evaluate((kind) => {
            window.keys = 0;
            document.addEventListener('keydown', () => window.keys++);
            if (kind === 'covered') {
                const cover = document.createElement('div');
                cover.style.cssText = 'position:fixed;inset:0;z-index:1000;background:white';
                document.body.append(cover);
            } else {
                addEventListener(
                    'scroll',
                    () => {
                        const number = document.querySelector('[name=card_number]');
                        number.replaceWith(number.cloneNode());
                    },
                    { once: true },
                );
            }
        }, change);
        await mapped(undefined, async (handle) => {
            const result = handle.apply(synthetic, () => true, true);
            if (change === 'covered') await assert.rejects(result, { issue: 'field_not_visible' });
            else await assert.rejects(result, { issue: 'form_changed' });
        });
        assert.ok(
            await checkout.evaluate(
                () => window.keys === 0 && !document.querySelector('[name=card_number]').value,
            ),
        );
    }
    console.log('PASS · blocked occlusion and replacement on scroll before any key');
    for (const [route, hints, issue] of [
        ['wrong-label', local, 'unverified_field'],
        ['labeled', { cardNumber: [1], expiry: [0] }, 'unverified_field'],
        ['invisible', local, 'not_editable'],
        ['other-action', local, 'cross_origin_action'],
        ['different', { cardNumber: [0, 0], expiry: [1, 0] }, 'recipient_mismatch'],
        ['split', { ...split, cvc: [0, 3, 0] }, 'unverified_field'],
    ]) {
        await page.goto(shop + '/' + route);
        assert.deepEqual(
            await checkStandardForm({ debugPort }, shop, 'card', hints),
            { status: 'unsupported', issue },
            route,
        );
    }
    await page.goto(shop + '/labeled');
    assert.equal((await probe()).status, 'no_form');
    await mapped(local, async (handle) => assert.ok(await handle.apply(synthetic)));
    await page.goto(shop + '/moved');
    await mapped(local, async (handle) => assert.equal(await handle.apply(synthetic), false));
    assert.ok(
        await page.evaluate(() => [...document.querySelectorAll('input')].every((el) => !el.value)),
    );
    await page.goto(shop + '/controlled');
    await page.locator('form').waitFor({ timeout: 5000 });
    await mapped(undefined, async (handle) => assert.ok(await handle.apply(synthetic)));
    assert.equal(await page.locator('form').getAttribute('data-ok'), 'true');
    console.log(
        'PASS · local role checks, focus change stopped, React state and card/expiry masks',
    );
    // Count event types only; never record individual keys or input values.
    const observeKeys = (frame) =>
        frame.evaluate(() => {
            window.keyCounts = [0, 0, 0];
            ['keydown', 'keypress', 'keyup'].forEach((name, i) => {
                document.addEventListener(name, (event) => {
                    if (event.isTrusted) window.keyCounts[i]++;
                });
            });
        });
    await page.goto(shop + '/controlled');
    await page.locator('form').waitFor({ timeout: 5000 });
    await observeKeys(page);
    await mapped(undefined, async (handle) =>
        assert.ok(await handle.apply(synthetic, () => true, true)),
    );
    assert.equal(await page.locator('form').getAttribute('data-ok'), 'true');
    assert.deepEqual(await page.evaluate(() => window.keyCounts), [21, 21, 21]);
    await page.goto(shop + '/direct');
    await observeKeys(page);
    await page.evaluate(() => {
        const date = document.querySelector('input[autocomplete="cc-exp"]');
        date.oninput = () => {
            if (date.value.length === 2) date.value += '/';
        };
    });
    await mapped(undefined, async (handle) =>
        assert.ok(await handle.apply(synthetic, () => true, true)),
    );
    assert.deepEqual(await page.evaluate(() => window.keyCounts), [20, 20, 20]);
    for (const event of ['keydown', 'input']) {
        await page.goto(shop + '/direct');
        await page.evaluate((name) => {
            const [number, date] = document.querySelectorAll('input');
            number.addEventListener(name, () => date.focus(), { once: true });
        }, event);
        await mapped(undefined, async (handle) =>
            assert.rejects(
                handle.apply(synthetic, () => true, true),
                { issue: 'focus_changed' },
            ),
        );
        assert.ok(
            await page.evaluate((name) => {
                const [number, date, code] = document.querySelectorAll('input');
                return (
                    number.value.length === (name === 'input' ? 1 : 0) && !date.value && !code.value
                );
            }, event),
        );
    }
    console.log(
        'PASS · private CDP keyboard events, React, expiry separator and mid-key focus loss',
    );
    await page.goto(shop + '/separate');
    await mapped({ cardNumber: [0, 0], month: [1, 0], year: [2, 0] }, async (handle) => {
        assert.equal(handle.preview.expiryFormat, 'MM + YY');
        assert.ok(await handle.apply(synthetic));
        assert.ok(
            await page
                .frame({ url: card + '/month' })
                .evaluate(() => document.querySelector('select').value === '12'),
        );
        assert.ok(
            await page
                .frame({ url: card + '/year' })
                .evaluate(() => document.querySelector('input').value === '99'),
        );
    });
    for (const change of ['replace', 'frame', 'occupied']) {
        await page.goto(shop + '/split');
        await mapped(split, async (handle) => {
            const date = page.frame({ url: card + '/date' }).locator('input');
            if (change === 'replace') await date.evaluate((el) => el.replaceWith(el.cloneNode()));
            if (change === 'frame')
                await page
                    .frame({ url: bridge + '/parts' })
                    .locator('iframe')
                    .last()
                    .evaluate((el) => (el.hidden = true));
            if (change === 'occupied') await date.evaluate((el) => (el.value = 'occupied'));
            let reads = 0;
            const result = handle.apply(() => {
                reads++;
                return synthetic();
            });
            if (change === 'occupied') assert.equal(await result, false);
            else await assert.rejects(result);
            assert.equal(reads, change === 'occupied' ? 1 : 0);
            assert.ok(
                await page
                    .frame({ url: card + '/number' })
                    .evaluate(() => !document.querySelector('input').value),
            );
        });
    }
    console.log('PASS · split month/year, stale controls, hidden frames and occupied fields');
    await page.goto(shop + '/cross');

    const profileId = randomUUID(),
        itemId = randomUUID();
    const profile = { id: profileId, name: 'Hosted checkout lab', isRunning: true };
    const getConnection = async () => ({ debugPort });
    const events = [];
    const assistance = new ProfileAssistance({
        onChange: () => {},
        onAudit: (e) => events.push(e),
    });
    desktop = new DesktopFill({ assistance, getConnection });
    const backend = createAutomationBackend({
        profileAssistance: assistance,
        focusedFill: desktop.focusedFill,
        chromeManager: {
            getAllEnvironments: () => [profile],
            getRunningEnvironmentSummary: () => ({
                count: 1,
                ids: [profileId],
                names: [profile.name],
            }),
            getActiveEnvironment: () => profile,
            launchEnvironmentForAutomation: getConnection,
            getAutomationConnectionInfo: getConnection,
        },
    });
    const testKey = randomUUID();
    const headers = { Authorization: 'Bearer ' + testKey };
    server = new AutomationServer({
        backend,
        logger: {},
        getRequiredToken: () => testKey,
        onAuditEvent: (event) => events.push(event),
    });
    const { port } = await server.start({ port: 0 });
    const host = '127.0.0.1:' + port;
    const replies = [];
    const manage = async (args, expectedCode, expectedIssue) => {
        const response = await fetch('http://' + host + '/mcp', {
            method: 'POST',
            headers: {
                ...headers,
                'Content-Type': 'application/json',
                Accept: 'application/json, text/event-stream',
                'MCP-Protocol-Version': '2025-11-25',
            },
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: replies.length + 1,
                method: 'tools/call',
                params: { name: 'manage_profile', arguments: args },
            }),
            signal: AbortSignal.timeout(7000),
        });
        assert.equal(response.status, 200);
        const reply = await response.json();
        replies.push(reply);
        assert.ok(!reply.error && !!reply.result, 'Unexpected MCP envelope');
        if (expectedCode) {
            assert.ok(reply.result.isError);
            const { error } = reply.result.structuredContent;
            assert.equal(error.code, expectedCode);
            if (expectedIssue) assert.deepEqual(error.details, { issue: expectedIssue });
            return;
        }
        assert.ok(!reply.result.isError, 'Unexpected MCP error');
        return reply.result.structuredContent;
    };
    const verifyClient = async (socket) => {
        const reply = once(socket, 'message', { signal: AbortSignal.timeout(3500) });
        socket.send(JSON.stringify({ id: 1, method: 'Browser.getVersion' }));
        const [raw] = await reply;
        const packet = JSON.parse(raw.toString());
        assert.ok(packet.id === 1 && packet.result?.protocolVersion, 'Unexpected browser response');
    };
    const guarded = (path) =>
        new Promise((resolve, reject) => {
            const ws = new WebSocket('ws://' + host + path, { headers, handshakeTimeout: 5000 });
            clients.add(ws);
            ws.once('open', () => resolve(ws));
            ws.once('unexpected-response', (_req, res) => {
                res.resume();
                ws.terminate();
                resolve(res.statusCode);
            });
            ws.on('error', () => reject(new Error('Guarded lab socket failed')));
        });
    const existing = await guarded('/devtools/browser');
    assert.ok(
        existing instanceof WebSocket,
        'Unexpected initial CDP response ' +
            (Number.isInteger(existing) ? existing : 'unavailable'),
    );
    await verifyClient(existing);
    const scope = { profileId, origin: shop, reason: 'card' };
    const ask = { ...scope, action: 'request_fill', clientId: 'pi' };
    const check = { ...scope, action: 'fill_check' };
    await manage({ ...ask, origin: card }, 'FILL_SITE_NOT_FOUND');
    const rejectForm = async (status, code, issue) => {
        assert.deepEqual(await manage(check), { action: 'fill_check', profileId, status, issue });
        await manage(ask, code, issue);
        assert.equal(assistance.isPending(profileId), false);
    };
    await rejectForm('unsupported', 'FILL_UNSUPPORTED', 'cross_origin_action');
    await page.goto(shop + '/hosted');
    const duplicate = await ctx.newPage();
    try {
        await duplicate.goto(shop + '/direct');
        await page.bringToFront();
        await rejectForm('ambiguous', 'FILL_AMBIGUOUS', 'multiple_tabs');
    } finally {
        await duplicate.close();
    }
    const ready = await manage(check);
    assert.deepEqual(ready, { action: 'fill_check', profileId, status: 'ready', embedded: true });
    assert.equal(assistance.isPending(profileId), false);
    console.log('PASS · MCP rejects cross-origin actions and duplicate tabs with safe issue codes');
    const disconnected = once(existing, 'close', { signal: AbortSignal.timeout(7000) });
    const request = await manage(ask);
    assert.equal(request.status, 'pending');
    const [closeCode] = await disconnected;
    assert.equal(closeCode, 1001);
    const blocked = async () => {
        for (const path of ['/devtools/browser', '/devtools/browser/' + profileId]) {
            const rejection = await guarded(path);
            assert.ok(rejection === 409, 'Unexpected CDP response during review');
        }
        const denied = await fetch('http://' + host + '/json/list', { headers });
        assert.equal(denied.status, 409);
        assert.equal((await denied.json()).error.code, 'CARD_REVIEW_ACTIVE');
    };
    await blocked();
    const { requestId } = request;
    const input = { itemId, profileId, requestId, origin: shop };
    const focused = () => true;
    let obtained = 0;
    const provider = {
        beginDesktopFill: () => ({
            ...selected,
            present: [...selected.present, 'email', 'address'],
            hasCode: true,
            obtain: (fields, code) => {
                obtained++;
                assert.deepEqual(fields, selected.present);
                assert.equal(code, true);
                assert.equal(assistance.isProtected(profileId), true);
                return { cardNumber: '42'.repeat(8), expiry: '12/2099', cvc: '000' };
            },
        }),
    };
    const first = await desktop.preview(provider, input, focused);
    assert.deepEqual(first.frameOrigins, [bridge, card]);
    assert.deepEqual(first.fields, selected.present);
    assert.equal(first.cvc, true);
    assert.equal(first.expiryFormat, 'MM + YYYY');
    await assert.rejects(
        desktop.confirm({ ticket: first.ticket, fields: selected.present }, focused),
        { code: 'invalid_scope' },
    );
    assert.equal(obtained, 0);
    const review = await desktop.preview(provider, input, focused);
    const receipt = await desktop.confirm(
        { ticket: review.ticket, approveFrame: true, fields: selected.present, useSavedCode: true },
        focused,
    );
    assert.deepEqual(receipt, { filled: 3 });
    assert.equal(obtained, 1);
    await blocked();
    const status = () => manage({ action: 'assistance_status', profileId, requestId });
    const wait = await status();
    assert.equal(wait.status, 'pending');
    assert.equal(wait.filled, 3);
    assert.equal(wait.requestId, requestId);
    assert.equal(Object.hasOwn(wait, 'nextStep'), false);
    // The Playwright owner is the independent lab supervisor, not the blocked
    // agent. Verify only a boolean against the in-memory fixture.
    assert.ok(
        await page.frame({ url: card + '/hosted' }).evaluate(() => {
            const [number, mirror, month, year, code, email, address] = document.forms[0].elements;
            return (
                number.value === '42'.repeat(8) &&
                month.value === '12' &&
                year.value === '2099' &&
                code.value === '000' &&
                mirror.value === 'processor-managed' &&
                email.value === 'locked@example.invalid' &&
                address.value === 'locked address'
            );
        }),
    );
    await page.goto('about:blank');
    assert.ok(assistance.resolve(profileId, requestId, 'user_done'));
    const done = await status();
    assert.equal(done.status, 'user_done');
    const resumed = await guarded('/devtools/browser/' + profileId);
    assert.ok(resumed instanceof WebSocket);
    await verifyClient(resumed);
    await page.goto(shop + '/split');
    assert.equal((await manage({ ...check, cardHints: split })).status, 'ready');
    const stopped = once(resumed, 'close', { signal: AbortSignal.timeout(7000) });
    const ticket = await manage({ ...ask, cardHints: split });
    assert.equal((await stopped)[0], 1001);
    await blocked();
    const plan = { ...input, requestId: ticket.requestId };
    const denied = await desktop.preview(provider, plan, focused);
    assert.deepEqual(denied.positions, split);
    await assert.rejects(
        desktop.confirm(
            { ticket: denied.ticket, approveFrame: true, fields: selected.present },
            focused,
        ),
        { code: 'invalid_scope' },
    );
    assert.equal(obtained, 1);
    const approved = await desktop.preview(provider, plan, focused);
    assert.deepEqual(approved.frameOrigins, [bridge, card]);
    for (const name of ['number', 'date', 'code'])
        await observeKeys(page.frame({ url: card + '/' + name }));
    assert.deepEqual(
        await desktop.confirm(
            {
                ticket: approved.ticket,
                approveFrame: true,
                approvePositions: true,
                keyboard: true,
                fields: selected.present,
                useSavedCode: true,
            },
            focused,
        ),
        { filled: 3 },
    );
    assert.equal(obtained, 2);
    await blocked();
    for (const name of ['number', 'date', 'code']) {
        const count = { number: 16, date: 5, code: 3 }[name];
        assert.deepEqual(
            await page.frame({ url: card + '/' + name }).evaluate(() => window.keyCounts),
            [count, count, count],
        );
        assert.ok(
            await page
                .frame({ url: card + '/' + name })
                .evaluate(
                    (key) =>
                        document.querySelector('input').value ===
                        { number: '42'.repeat(8), date: '12/99', code: '000' }[key],
                    name,
                ),
        );
    }
    await page.goto('about:blank');
    assert.ok(assistance.resolve(profileId, ticket.requestId, 'user_done'));
    console.log(
        'PASS · MCP position plan, three sibling frames with private key events, desktop consent and protected handoff',
    );
    await page.goto(shop + '/split');
    const manual = { profileId, itemId, origin: shop };
    const positions = {};
    for (const [role, name] of [
        ['cardNumber', 'number'],
        ['expiry', 'date'],
        ['cvc', 'code'],
    ]) {
        await page
            .frame({ url: card + '/' + name })
            .locator('input')
            .focus();
        positions[role] = await desktop.pickPosition(provider, manual);
    }
    assert.deepEqual(positions, split);
    const manualReview = await desktop.preview(provider, { ...manual, positions }, focused);
    assert.equal(obtained, 2);
    // The first recipient changes a later frame after the first edit. Stop,
    // keep the profile held, and never retry or report a completed fill.
    await page.frame({ url: bridge + '/parts' }).evaluate(() => {
        addEventListener(
            'message',
            () => {
                document.querySelectorAll('iframe')[1].hidden = true;
            },
            { once: true },
        );
    });
    await page.frame({ url: card + '/number' }).evaluate(() => {
        document.querySelector('input').oninput = () => window.parent.postMessage('changed', '*');
    });
    await assert.rejects(
        desktop.confirm(
            {
                ticket: manualReview.ticket,
                approveFrame: true,
                approvePositions: true,
                fields: selected.present,
                useSavedCode: true,
            },
            focused,
        ),
        { code: 'form_changed' },
    );
    const [interrupted] = assistance.pending();
    assert.ok(interrupted.uncertain && !interrupted.filled);
    const reported = await manage({
        action: 'assistance_status',
        profileId,
        requestId: interrupted.requestId,
    });
    assert.ok(
        reported.status === 'pending' && reported.uncertain && reported.issue === 'form_changed',
    );
    assert.ok(
        await page
            .frame({ url: card + '/code' })
            .evaluate(() => !document.querySelector('input').value),
    );
    await blocked();
    await page.goto('about:blank');
    assert.ok(assistance.resolve(profileId, interrupted.requestId, 'user_done'));
    console.log(
        'PASS · manual focus capture, interrupted payment holds CDP and skips later fields',
    );
    await page.goto(shop + '/long');
    const auto = await manage(ask);
    await blocked();
    const withType = await desktop.preview(
        provider,
        { ...input, requestId: auto.requestId },
        focused,
    );
    assert.equal(withType.cardType, true);
    const completed = await desktop.confirm(
        {
            ticket: withType.ticket,
            approveFrame: true,
            fields: selected.present,
            useSavedCode: true,
            keyboard: true,
            resumeAfterFill: true,
        },
        focused,
    );
    assert.deepEqual(completed, { filled: 3 });
    const released = await manage({
        action: 'assistance_status',
        profileId,
        requestId: auto.requestId,
    });
    assert.equal(released.status, 'user_done');
    assert.equal(released.resumedAfterFill, true);
    assert.equal(released.requestId, auto.requestId);
    assert.equal(Object.hasOwn(released, 'nextStep'), false);
    assert.ok(events.some((e) => e.action === 'assistance.resumed_after_fill'));
    const returned = await guarded('/devtools/browser/' + profileId);
    assert.ok(returned instanceof WebSocket);
    await page.goto('about:blank');
    console.log(
        'PASS · desktop-only handback after verified network and fields, same profile reconnects',
    );
    const modeQuery = { action:'card_mode', profileId };
    assert.equal((await manage(modeQuery)).fillMode,'form');
    const firstLabel = '{{CABIN:CARD_NUM}}';
    const expLabel = '{{CABIN:CARD_EXP}}';
    const monthLabel = '{{CABIN:CARD_EXP_M}}';
    const yearLabel = '{{CABIN:CARD_EXP_Y}}';
    const cvcLabel = '{{CABIN:CARD_CVC}}';
    const scoped = { ...ask, fillMode: 'focused', placeholder: firstLabel };
    await manage(scoped, 'CARD_MODE_FORM_REQUIRED');
    assistance.setCardMode('focused');
    assert.equal((await manage(modeQuery)).fillMode,'focused');
    await manage(ask, 'CARD_MODE_FOCUSED_REQUIRED');
    assert.equal(assistance.isPending(profileId),false);
    const field = (requestId, placeholder) => ({
        action: 'fill_field',
        profileId,
        requestId,
        placeholder,
    });
    const focusField = async (name, site = card) =>
        page
            .frame({ url: site + '/' + name })
            .locator('input,select')
            .focus();
    const startSequence = async (route, code = false) => {
        await page.goto(shop + '/' + route);
        if (route === 'direct') {
            await page.evaluate(() => {
                document.querySelector('[autocomplete=cc-exp]').remove();
                document.querySelector('[autocomplete=cc-csc]').remove();
            });
            await page.locator('input').focus();
        } else await focusField('number');
        const ready = await manage({ ...check, fillMode: 'focused', placeholder: firstLabel });
        assert.equal(ready.status, 'ready');
        const ticket = await manage(scoped);
        const requestId = ticket.requestId;
        assert.equal(ticket.fillMode, 'focused');
        await blocked();
        await manage(field(requestId, expLabel), 'FOCUSED_FILL_INACTIVE');
        const one = {
            beginDesktopFill: () => ({
                ...selected,
                hasCode: true,
                obtain: ([key]) => ({ [key]: synthetic()[key] }),
                obtainCode: () => ({ cvc: '000' }),
            }),
        };
        const review = await desktop.preview(one, { ...input, requestId }, focused);
        assert.equal(review.fillMode, 'focused');
        assert.deepEqual(
            await desktop.confirm(
                {
                    ticket: review.ticket,
                    approveFrame: !!review.frameOrigins?.length,
                    keyboard: true,
                    resumeAfterFill: true,
                    fields: selected.present,
                    useSavedCode: code,
                },
                focused,
            ),
            { filled: 1 },
        );
        const receipt = await manage({ action: 'assistance_status', profileId, requestId });
        assert.equal(receipt.status, 'user_done');
        assert.equal(receipt.filled, 1);
        assert.equal(receipt.remaining.includes(cvcLabel), code);
        assert.equal(receipt.fillMode, 'focused');
        assert.equal(Object.hasOwn(receipt, 'nextStep'), false);
        assert.ok(assistance.pending()[0].focusActive);
        const agent = await guarded('/devtools/browser/' + profileId);
        assert.ok(agent instanceof WebSocket);
        await verifyClient(agent);
        agent.terminate();
        return requestId;
    };
    const dynamic = await startSequence('direct');
    const lateExpiry = () =>
        page.evaluate(() => {
            const el = document.createElement('input');
            el.setAttribute('autocomplete', 'cc-exp');
            document.forms[0].append(el);
            el.focus();
        });
    await lateExpiry();
    assert.equal((await manage(field(dynamic, expLabel))).filled, 2);
    const changedPage = await startSequence('direct');
    await page.evaluate(() => history.pushState({}, '', '/other-checkout'));
    await lateExpiry();
    await manage(field(changedPage, expLabel), 'FOCUSED_FILL_STOPPED', 'frame_changed');
    await blocked();
    assert.ok(await page.evaluate(() => !document.querySelector('[autocomplete=cc-exp]').value));
    await page.goto('about:blank');
    assert.ok(assistance.resolve(profileId, changedPage, 'user_done'));
    const wrongFocus = await startSequence('split', true);
    await focusField('code');
    await manage(field(wrongFocus, expLabel), 'FOCUSED_FILL_STOPPED', 'unverified_field');
    await blocked();
    assert.ok(
        await page
            .frame({ url: card + '/code' })
            .evaluate(() => !document.querySelector('input').value),
    );
    await page.goto('about:blank');
    assert.ok(assistance.resolve(profileId, wrongFocus, 'user_done'));
    console.log('PASS · late fields on the original page, wrong focus and SPA navigation stopped');
    const sequential = await startSequence('split', true);
    await manage({ ...field(sequential, expLabel), value: 'forbidden' }, 'INVALID_INPUT');
    await manage(field(randomUUID(), expLabel), 'FOCUSED_FILL_INACTIVE');
    await focusField('date');
    const combinedReceipt = await manage(field(sequential, expLabel));
    assert.deepEqual(combinedReceipt.remaining, [cvcLabel]);
    await manage(field(sequential, monthLabel), 'FOCUSED_FIELD_UNAVAILABLE');
    await focusField('code');
    const last = await manage(field(sequential, cvcLabel));
    assert.deepEqual(last.remaining, []);
    assert.equal(last.filled, 3);
    assert.equal(assistance.pending().length, 0);
    await manage(field(sequential, cvcLabel), 'FOCUSED_FILL_INACTIVE');
    for (const [name, expected] of [
        ['number', '42'.repeat(8)],
        ['date', '12/99'],
        ['code', '000'],
    ])
        assert.ok(
            await page
                .frame({ url: card + '/' + name })
                .evaluate((value) => document.querySelector('input').value === value, expected),
        );
    const separate = await startSequence('separate');
    await focusField('month');
    const restStep = await fetch('http://' + host + '/api/v1/profiles/manage', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(field(separate, monthLabel)),
    });
    assert.equal(restStep.status, 200);
    const fromRest = (await restStep.json()).data;
    replies.push(fromRest);
    assert.deepEqual(fromRest.remaining, [yearLabel]);
    await focusField('year');
    assert.equal((await manage(field(separate, yearLabel))).filled, 2);
    const mismatched = await startSequence('different');
    await focusField('date', bridge);
    await manage(field(mismatched, expLabel), 'FOCUSED_FILL_STOPPED', 'recipient_mismatch');
    await blocked();
    assert.ok(
        await page
            .frame({ url: bridge + '/date' })
            .evaluate(() => !document.querySelector('input').value),
    );
    await page.goto('about:blank');
    assert.ok(assistance.resolve(profileId, mismatched, 'user_done'));
    console.log(
        'PASS · focused MCP and REST placeholders, one approval, sibling frames, split expiry, replay and recipient restrictions',
    );
    assert.ok(events.some((e) => e.action === 'mcp.manage_profile:request_fill'));
    assert.ok(events.some((e) => e.action === 'assistance.filled'));
    const exposed = JSON.stringify([replies, receipt, events]);
    for (const forbidden of [
        shop,
        bridge,
        card,
        itemId,
        testKey,
        '42'.repeat(8),
        '12/2099',
        '"000"',
        'cardNumber',
        'cardHints',
        'card_cvn',
        'card_expiry_date',
        'processor-managed',
        'locked@example.invalid',
        'locked address',
    ])
        assert.ok(!exposed.includes(forbidden), 'Unexpected private metadata');
    assert.equal(unexpected, 0);
    console.log(
        'PASS · two nested cross-site payment frames, explicit consent, local fill, no submission, metadata-only receipts',
    );
    console.log(
        'PASS · authenticated MCP + Guarded CDP, active client closed through fill, both routes and discovery held until user_done, clean audit',
    );
    await verifyCliBrowser({ root, server, testKey, profile, page, shop, assistance, desktop, itemId, selected, synthetic });
    await verifyCardReview(browser);
} finally {
    desktop?.cancel();
    for (const client of clients) client.terminate();
    await server?.stop();
    await close();
}
