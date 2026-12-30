import { formIssueError, sanitizeWriteIssue } from '../domain/formIssues.js';

// Only called on normalized digits returned by an approved vault operation.
// Never make a remote BIN lookup or include a network in the agent receipt.
export function cardNetwork(number) {
    if (typeof number !== 'string' || !/^\d+$/.test(number)) return null;
    if (number.length === 15 && /^3[47]/.test(number)) return 'amex';
    const prefix = Number(number.slice(0, 4));
    if (number.length === 16 && (/^5[1-5]/.test(number) || (prefix >= 2221 && prefix <= 2720)))
        return 'mastercard';
    // Exclude overlapping Elo and Maestro ranges from the Visa fallback.
    if (
        [16, 18, 19].includes(number.length) &&
        number.startsWith('4') &&
        !/^(40117[89]|43(?:8935|1274)|45(?:1416|7393|763[12])|493698)/.test(number)
    )
        return 'visa';
    return null;
}

// Serialized into the same isolated world as inspectForm. Only static choices
// in the reviewed card number's own form qualify. Never infer by order or by
// provider-specific numeric values, and never inspect an editable text value.
export function bindCardType(form, editable, reveal, current) {
    function named(el) {
        if (!el.matches('input[type=radio],select') || !form.contains(el)) return false;
        const tokens = (el.getAttribute('autocomplete') || '').toLowerCase().trim().split(/\s+/);
        if (tokens.includes('shipping')) return false;
        if (tokens.at(-1) === 'cc-type') return true;
        if (!['', 'on', 'off'].includes(tokens.at(-1))) return false;
        return [el.name, el.id].some((key) =>
            /^(?:creditcard|card|cc)(?:type|brand|network)$/.test(
                key.toLowerCase().replace(/[-_.\s]/g, ''),
            ),
        );
    }
    const controls = () => Array.from(form.elements).filter(named);
    const group = controls();
    const select = group.length === 1 && group[0] instanceof HTMLSelectElement ? group[0] : null;
    const choices = () => (select ? Array.from(select.options) : group);
    function network(el) {
        const names = [el.getAttribute('aria-label'), el.getAttribute('value'), el.title];
        if (select) names.push(el.label);
        else {
            const labels = Array.from(el.labels || []);
            const ref = el.getAttribute('aria-labelledby');
            if (ref) {
                for (const id of ref.trim().split(/\s+/).slice(0, 4)) {
                    const label = document.getElementById(id);
                    if (label?.matches('label,span,div')) labels.push(label);
                }
            }
            for (const label of labels) {
                names.push(label.textContent);
                for (const img of label.querySelectorAll('img[alt]')) names.push(img.alt);
            }
        }
        const brands = new Set();
        for (const raw of names) {
            if (!raw || raw.length > 64) continue;
            const key = raw.toLowerCase().replace(/[-_.®™\s]/g, '');
            if (key === 'visa') brands.add('visa');
            if (key === 'mastercard' || key === 'mc') brands.add('mastercard');
            if (key === 'amex' || key === 'americanexpress') brands.add('amex');
        }
        return brands.size === 1 ? [...brands][0] : brands.size ? 'conflict' : null;
    }
    const snapshot = choices().map((el) => ({
        el,
        name: el.name,
        value: el.getAttribute('value'),
        brand: network(el),
    }));
    const selected = (el) => (select ? el.selected : el.checked);
    let target;
    let confirmed = false;
    function stable() {
        const next = controls();
        if (next.length !== group.length || next.some((el, i) => el !== group[i])) return false;
        if (!group.length) return true;
        const list = choices();
        return (
            list.length === snapshot.length &&
            snapshot.every(
                ({ el, name, value, brand }, i) =>
                    el === list[i] &&
                    el.name === name &&
                    el.getAttribute('value') === value &&
                    network(el) === brand,
            ) &&
            (!confirmed || (selected(target) && !target.matches(':disabled')))
        );
    }
    const control = () => select || target;
    const available = () =>
        current() &&
        editable(control()) &&
        !target.matches(':disabled') &&
        !target.closest('[hidden],[inert],[aria-hidden="true"]') &&
        !snapshot.some(({ el }) => selected(el) && el !== target && (!select || el.value !== ''));
    async function prepare(brand) {
        if (!current() || !brand || target || snapshot.some((c) => c.brand === 'conflict'))
            return 'card_type_unverified';
        if (
            select
                ? select.multiple
                : !group[0]?.name ||
                  group.some((el) => el.type !== 'radio' || el.name !== group[0].name) ||
                  Array.from(form.elements).some(
                      (el) =>
                          el.type === 'radio' && el.name === group[0].name && !group.includes(el),
                  )
        )
            return 'card_type_unverified';
        const matches = snapshot.filter((c) => c.brand === brand);
        if (matches.length !== 1) return 'card_type_unverified';
        target = matches[0].el;
        if (!available() || (select && !target.value)) return 'card_type_unverified';
        if (selected(target)) return 'selected';
        const visible = await reveal(control());
        if (!current()) return 'form_changed';
        if (!visible) return 'field_not_visible';
        if (!available() || selected(target)) return 'card_type_unverified';
        if (!select) {
            target.focus({ preventScroll: true });
            return 'radio';
        }
        select.selectedIndex = target.index;
        select.dispatchEvent(new Event('input', { bubbles: true }));
        if (!available() || !selected(target)) return 'card_type_unverified';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return 'selected';
    }
    return {
        present: !!group.length,
        stable,
        prepare,
        focused: () => !!target && !select && available() && document.activeElement === target,
        finish() {
            if (!target || !available() || !selected(target) || !control().validity.valid)
                return false;
            confirmed = true;
            return true;
        },
    };
}

// Native space activates a focused radio without a coordinate click. No PAN
// or other field is sent until the selection and the original form revalidate.
export async function selectApprovedType(doc, call, number, authorized) {
    const brand = cardNetwork(number);
    if (!brand || !authorized()) throw formIssueError('card_type_unverified');
    const result = await call(
        'function(brand){return this.cardType.prepare(brand)}',
        [brand],
        true,
    );
    if (result === 'radio') {
        for (const type of ['rawKeyDown', 'keyUp']) {
            if (
                !authorized() ||
                !(await doc.keyboardFocus()) ||
                (await call('function(){return this.typeFocused()}')) !== true ||
                !authorized()
            )
                throw formIssueError('focus_changed');
            await doc.send('Input.dispatchKeyEvent', {
                type,
                key: ' ',
                code: 'Space',
                windowsVirtualKeyCode: 32,
            });
        }
    } else if (result !== 'selected') throw formIssueError(sanitizeWriteIssue(result));
    if (!authorized() || (await call('function(){return this.cardType.finish()}')) !== true)
        throw formIssueError('card_type_unverified');
}
