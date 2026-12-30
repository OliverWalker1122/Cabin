// An untrusted locator is only a suggestion. It cannot name a CDP target,
// supply executable text or authorize reading/writing a value.
export const CARD_ROLES = Object.freeze([
    'cardNumber',
    'expiry',
    'month',
    'year',
    'cvc',
    'cardholder',
]);

export function normalizeCardHints(input) {
    const invalid = () => {
        throw new Error('invalid_card_hints');
    };
    if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Object.keys(input).some((key) => !CARD_ROLES.includes(key))
    )
        invalid();
    const result = {};
    const seen = new Set();
    for (const role of CARD_ROLES) {
        if (!Object.hasOwn(input, role)) continue;
        const path = input[role];
        if (!Array.isArray(path) || path.length < 1 || path.length > 8) invalid();
        for (const [i, n] of path.entries()) {
            // Zero-based iframe ordinals, followed by one control ordinal.
            if (!Number.isInteger(n) || n < 0 || n >= (i === path.length - 1 ? 1000 : 48))
                invalid();
        }
        const key = path.join('.');
        if (seen.has(key)) invalid();
        seen.add(key);
        result[role] = Object.freeze([...path]);
    }
    if (
        !result.cardNumber ||
        !!result.month !== !!result.year ||
        !!result.expiry === !!result.month
    )
        invalid();
    return Object.freeze(result);
}
