// This importer runs only in a new-card editor after a local file selection.
// Do not retain the source object, infer identities, import security codes or
// include parser exceptions in the UI. JSON errors may contain the input.
type DraftFields = Partial<Record<'cardholder' | 'expiry' | 'givenName' | 'familyName', string>>;
type Result =
    | { ok: true; number: string; fields: DraftFields }
    | { ok: false; reason: 'file' | 'missing' | 'ambiguous' };

const MAX_BYTES = 256 * 1024;
const normalized = (key: string) => key.toLowerCase().replace(/[ _.-]/g, '');
const containers = new Set([
    'card',
    'cards',
    'creditcard',
    'creditcards',
    'creditcardinfo',
    'cardinfo',
    'paymentcard',
    'payment',
    'paymentmethod',
    'paymentinfo',
    'billing',
    'cc',
    'profile',
    'data',
    'fields',
    '信用卡',
    '支付',
    '银行卡',
    '卡片',
    '付款信息',
]);
const numberNames = new Set([
    'cardnumber',
    'creditcardnumber',
    'ccnumber',
    'cardno',
    'ccnum',
    'pan',
    '卡号',
    '信用卡号',
    '银行卡号',
]);
const expiryNames = [
    'expiry',
    'expirydate',
    'expiration',
    'expirationdate',
    'expires',
    'expdate',
    'exp',
    'ccexp',
    'cardexpiry',
    'cardexpirydate',
    'cardexpirationdate',
    'cardexpiration',
    'validthru',
    '有效期',
    '到期时间',
];

function getText(entries: [string, unknown][], names: string[]) {
    for (const name of names) {
        const item = entries.find(([key]) => key === name);
        if (!item) continue;
        const value = item[1];
        if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
        if (
            typeof value === 'string' &&
            value.length <= 256 &&
            !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)
        )
            return value.trim();
    }
    return '';
}

function expiry(entries: [string, unknown][]) {
    const raw = getText(entries, expiryNames).replace(/\s/g, '');
    const month = getText(entries, [
        'expmonth',
        'cardexpmonth',
        'cardexpirymonth',
        'cardexpirydatemonth',
        'cardexpirationmonth',
        'expirymonth',
        'expirationmonth',
        'ccexpmonth',
        'month',
        '有效月',
    ]);
    const year = getText(entries, [
        'expyear',
        'cardexpyear',
        'cardexpiryyear',
        'cardexpirydateyear',
        'cardexpirationyear',
        'expiryyear',
        'expirationyear',
        'ccexpyear',
        'year',
        '有效年',
    ]);
    const date = (raw || month + '/' + year)
        .replace(/^20(\d{2})-(\d{1,2})$/, '$2/$1')
        .replace(/^(\d{2})((?:20)?\d{2})$/, '$1/$2');
    const match = /^(\d{1,2})[/-](?:20)?(\d{2})$/.exec(date);
    return match && Number(match[1]) >= 1 && Number(match[1]) <= 12
        ? match[1].padStart(2, '0') + '/' + match[2]
        : '';
}

function extract(input: unknown): Result {
    let result: Result = { ok: false, reason: 'missing' };
    function visit(node: unknown, depth: number, inCard: boolean) {
        if (!node || typeof node !== 'object') return;
        if (depth > 6) throw new Error('depth');
        if (Array.isArray(node)) {
            for (const entry of node) visit(entry, depth + 1, inCard);
            return;
        }
        const entries = Object.entries(node).map(([key, v]): [string, unknown] => [
            normalized(key),
            v,
        ]);
        const date = expiry(entries);
        for (const [key, value] of entries) {
            if (!numberNames.has(key) && !(key === 'number' && (inCard || date))) continue;
            if (result.ok) {
                result = { ok: false, reason: 'ambiguous' };
                return;
            }
            if (!result.ok && result.reason === 'ambiguous') return;
            if (typeof value !== 'string' || !/^[\d -]{12,40}$/.test(value))
                throw new Error('format');
            const number = value.replace(/[ -]/g, '');
            if (!/^\d{12,19}$/.test(number)) throw new Error('format');
            const fields: DraftFields = {};
            if (date) fields.expiry = date;
            const holder = getText(entries, [
                'cardholder',
                'cardholdername',
                'holder',
                'holdername',
                'nameoncard',
                'ccname',
                'cardname',
                '持卡人',
                '持卡人姓名',
                ...(inCard ? ['name', 'fullname'] : []),
            ]);
            const given = getText(entries, [
                'ccgivenname',
                'cardholderfirstname',
                ...(inCard ? ['givenname', 'firstname', '名'] : []),
            ]);
            const family = getText(entries, [
                'ccfamilyname',
                'cardholderlastname',
                ...(inCard ? ['familyname', 'lastname', '姓'] : []),
            ]);
            const isName = (s: string) => !!s && !/\d/.test(s);
            if (isName(holder)) fields.cardholder = holder;
            if (isName(given)) fields.givenName = given;
            if (isName(family)) fields.familyName = family;
            result = { ok: true, number, fields };
        }
        for (const [key, value] of entries) {
            if (containers.has(key)) {
                visit(value, depth + 1, inCard || /card|^cc$|信用卡|银行卡|卡片/.test(key));
            }
        }
    }
    visit(input, 0, false);
    return result;
}

export async function readCardFile(file: Pick<File, 'name' | 'size' | 'text'>): Promise<Result> {
    if (!/^[^.].*\.json$/i.test(file.name) || file.size < 2 || file.size > MAX_BYTES) {
        return { ok: false, reason: 'file' };
    }
    try {
        const text = await file.text();
        // Preserve literal digits when V8 supplies the original JSON token.
        // Do not reconstruct a rounded account number from an unsafe integer.
        const data: unknown = JSON.parse(
            text.replace(/^\uFEFF/, ''),
            (_key, value, ctx?: { source?: string }) => {
                if (typeof value === 'number' && ctx?.source && /^\d{12,19}$/.test(ctx.source))
                    return ctx.source;
                return value;
            },
        );
        return extract(data);
    } catch {
        return { ok: false, reason: 'file' };
    }
}
