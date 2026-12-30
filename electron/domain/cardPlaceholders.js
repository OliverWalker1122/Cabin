// These fixed labels are routing instructions, never values to type into a page.
export const CARD_PLACEHOLDERS = Object.freeze({
    '{{CABIN:CARD_NUM}}': 'cardNumber',
    '{{CABIN:CARD_EXP}}': 'expiry',
    '{{CABIN:CARD_EXP_M}}': 'month',
    '{{CABIN:CARD_EXP_Y}}': 'year',
    '{{CABIN:CARD_CVC}}': 'cvc',
});

export function placeholderRole(label) {
    return typeof label === 'string' && Object.hasOwn(CARD_PLACEHOLDERS, label)
        ? CARD_PLACEHOLDERS[label]
        : null;
}

export function nextPlaceholders(roles) {
    return Object.keys(CARD_PLACEHOLDERS).filter((label) =>
        roles.includes(CARD_PLACEHOLDERS[label]),
    );
}
