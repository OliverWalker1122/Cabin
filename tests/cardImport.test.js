import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { upsertItem } from '../electron/domain/vaultPolicy.js';

const source = readFileSync(
    new URL('../src/components/vault/cardImport.ts', import.meta.url),
    'utf8',
);
const exports = {};
vm.runInNewContext(
    ts.transpileModule(source, {
        compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.CommonJS,
        },
    }).outputText,
    { exports },
);
const { readCardFile } = exports;
const fixture = '42'.repeat(8);
function fakeFile(data) {
    const text = typeof data === 'string' ? data : JSON.stringify(data);
    return {
        name: 'local-card.json',
        size: Buffer.byteLength(text),
        text: async () => text,
    };
}
const parse = async (data) => JSON.parse(JSON.stringify(await readCardFile(fakeFile(data))));

test('local card import recognizes one card and drops unrelated identity, codes and account fields', async () => {
    const result = await parse({
        profile: {
            identity: { name: 'Do not copy', email: 'ignored@example.invalid' },
            credit_card: {
                number: fixture.match(/.{4}/g).join(' '),
                name_on_card: 'Test Person',
                first_name: 'Test',
                lastName: 'Person',
                exp_month: 12,
                exp_year: 2099,
                cvv: '000',
                securityCode: '000',
                saveCode: true,
                login: 'ignore',
            },
        },
    });
    assert.deepEqual(result, {
        ok: true,
        number: fixture,
        fields: {
            expiry: '12/99',
            cardholder: 'Test Person',
            givenName: 'Test',
            familyName: 'Person',
        },
    });
    const [saved] = upsertItem([], {
        kind: 'card',
        title: 'Sample',
        fields: { ...result.fields, cardNumber: result.number },
        saveCode: false,
    });
    assert.equal(saved.localCode, undefined);
    assert.equal(saved.fields.expiry, '12/2099');
});

test('user-selected card importer normalizes common expiry formats, leaving unknown dates blank', async () => {
    for (const raw of ['12/99', '12 / 2099', '2099-12', '12-2099', '1299', '122099']) {
        const result = await parse({
            payment: { card: { number: fixture, expiration_date: raw } },
        });
        assert.equal(result.fields.expiry, '12/99');
    }
    const chinese = await parse(
        '\uFEFF' +
            JSON.stringify({
                信用卡: { 卡号: fixture, 持卡人姓名: '模拟持卡人', 有效期: '9/2099' },
            }),
    );
    assert.deepEqual(chinese.fields, {
        expiry: '09/99',
        cardholder: '模拟持卡人',
    });
    const incomplete = await parse({
        cardNumber: fixture,
        expiry: '19/99',
        fullName: 'Not a holder',
    });
    assert.deepEqual(incomplete.fields, {});
});

test('rejects ambiguous cards, unknown containers and accidental noncard identifiers', async () => {
    for (const input of [
        { cards: [{ number: fixture }, { number: fixture }] },
        { cardNumber: fixture, creditCard: { number: fixture } },
        { cardNumber: fixture, card_number: fixture },
    ])
        assert.deepEqual(await parse(input), { ok: false, reason: 'ambiguous' });
    for (const input of [
        { account: { number: fixture } },
        { number: fixture },
        { identity: { cardNumber: fixture } },
        { credentials: { creditCard: { number: fixture } } },
        { password: fixture },
        '{"__proto__":{"cardNumber":"' + fixture + '"}}',
    ])
        assert.deepEqual(await parse(input), { ok: false, reason: 'missing' });
});

test('rejects invalid file types and large inputs before reading, never echoing content on failure', async () => {
    let reads = 0;
    const bad = async () => {
        reads++;
        throw new Error('Private content must stay local');
    };
    for (const [name, size] of [
        ['local.csv', 80],
        ['.hidden.json', 80],
        ['test.json', 0],
        ['large.json', 262145],
    ]) {
        const result = await readCardFile({ name, size, text: bad });
        assert.equal(result.reason, 'file');
    }
    assert.equal(reads, 0);
    const unavailable = await readCardFile({
        name: 'unavailable.json',
        size: 30,
        text: bad,
    });
    assert.equal(reads, 1);
    assert.equal(JSON.stringify(unavailable), '{"ok":false,"reason":"file"}');
    for (const invalid of [
        '{"cardNumber":"' + fixture + '","other":',
        { cardNumber: 'short' },
        { cardNumber: fixture + 'xx' },
        '{"cardNumber":1e18}',
    ]) {
        assert.deepEqual(await parse(invalid), { ok: false, reason: 'file' });
    }
});

test('literal numeric card tokens preserve original digits or are rejected without rounding', async () => {
    const long = fixture + '123';
    const result = await parse('{"cardNumber":' + long + '}');
    if (result.ok) assert.equal(result.number, long);
    else assert.equal(result.reason, 'file');
    assert.equal((await parse({ cardNumber: long })).number, long);
});

test('ordinary vault validation remains authoritative for imported number and expiry', async () => {
    const input = await parse({
        cardNumber: fixture.slice(0, -1) + '3',
        cardholder: 'Test Person',
        expiry: '12/99',
    });
    assert.throws(
        () =>
            upsertItem([], {
                kind: 'card',
                title: 'Example',
                fields: { ...input.fields, cardNumber: input.number },
            }),
        (e) => e.code === 'invalid_entry' && e.field === 'cardNumber',
    );
    const expired = await parse({
        cardNumber: fixture,
        cardholder: 'Test Person',
        expiry: '01/01',
    });
    assert.throws(
        () =>
            upsertItem([], {
                kind: 'card',
                title: 'Example',
                fields: { ...expired.fields, cardNumber: expired.number },
            }),
        (e) => e.code === 'expired_card',
    );
});

test('local card keywords support common split expiration names and omit secret codes', async () => {
    for (const details of [
        { card_expiry_date: '12/2099' },
        { card_expiry_month: '12', card_expiry_year: '2099' },
        { cardExpiryDateMonth: 12, cardExpiryDateYear: 2099 },
        { cardExpirationMonth: '12', cardExpirationYear: '99' },
    ]) {
        const result = await parse({
            card_number: fixture,
            name_on_card: 'Test Person',
            card_cvn: '000',
            ...details,
        });
        assert.deepEqual(result, {
            ok: true,
            number: fixture,
            fields: { cardholder: 'Test Person', expiry: '12/99' },
        });
    }
});
