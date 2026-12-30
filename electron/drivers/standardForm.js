import { openFormDocument, openFormPage } from './consentedForm.js';
import { allowedCardOrigin, cardFrameSelector } from './checkoutFrames.js';
import { formIssueError, sanitizeFormIssue } from '../domain/formIssues.js';
import { normalizeCardHints } from '../domain/cardHints.js';
import { prepareMappedCard } from './mappedCard.js';
import { typeApprovedCard } from './cardKeyboard.js';
import { bindCardType, selectApprovedType } from './cardType.js';
import { prepareFocusedCard } from './focusedCard.js';

// Preflight and desktop previews share the isolated-world detector. It reads
// structure only. Values are accessed exclusively in fill(), after approval.
export function inspectForm(
    origin,
    kind,
    available,
    embedded = false,
    report = false,
    picks = null,
    focusOnly = false,
    bindType = bindCardType,
) {
    const address = {
        'address-line1': 'address',
        'street-address': 'address',
        'address-line2': 'address2',
        'address-level2': 'city',
        'address-level1': 'region',
        'postal-code': 'postalCode',
        country: 'country',
        'country-name': 'country',
        email: 'email',
        tel: 'phone',
    };
    const card = kind === 'card';
    const roles = card
        ? {
              ...address,
              'cc-name': 'cardholder',
              'cc-given-name': 'givenName',
              'cc-family-name': 'familyName',
              'cc-number': 'cardNumber',
              'cc-exp': 'expiry',
              'cc-exp-month': 'month',
              'cc-exp-year': 'year',
              'cc-csc': 'cvc',
          }
        : {
              ...address,
              name: 'fullName',
              'given-name': 'givenName',
              'family-name': 'familyName',
              organization: 'company',
          };
    // Some processors disable autocomplete. Standard mode uses exact names/IDs.
    const aliases = {
        cardnumber: 'cardNumber',
        creditcardnumber: 'cardNumber',
        ccnumber: 'cardNumber',
        ccnum: 'cardNumber',
        cardno: 'cardNumber',
        cardholder: 'cardholder',
        cardholdername: 'cardholder',
        nameoncard: 'cardholder',
        ccname: 'cardholder',
        cardexpiry: 'expiry',
        cardexpirydate: 'expiry',
        expirationdate: 'expiry',
        expirydate: 'expiry',
        ccexp: 'expiry',
        cardexpirationdate: 'expiry',
        expdate: 'expiry',
        cardexpirymonth: 'month',
        cardexpirydatemonth: 'month',
        expmonth: 'month',
        expirymonth: 'month',
        expirationmonth: 'month',
        cardexpirationmonth: 'month',
        ccexpmonth: 'month',
        cardexpmonth: 'month',
        cardexpiryyear: 'year',
        cardexpirydateyear: 'year',
        expyear: 'year',
        expiryyear: 'year',
        expirationyear: 'year',
        cardexpirationyear: 'year',
        ccexpyear: 'year',
        cardexpyear: 'year',
        cvv: 'cvc',
        cvv2: 'cvc',
        cvc: 'cvc',
        cvc2: 'cvc',
        cvn: 'cvc',
        cccsc: 'cvc',
        cardcvn: 'cvc',
        cardcvc: 'cvc',
        cardcvv: 'cvc',
        cardcvv2: 'cvc',
        cccvv: 'cvc',
        cccvc: 'cvc',
        cardsecuritycode: 'cvc',
        cardverificationnumber: 'cvc',
        cardverificationvalue: 'cvc',
    };
    function fallback(el) {
        if (!card) return [];
        const keys = [el.name, el.id].map((s) => (s || '').toLowerCase().replace(/[-_.\s]/g, ''));
        return [
            ...new Set(
                keys.filter((key) => Object.hasOwn(aliases, key)).map((key) => aliases[key]),
            ),
        ];
    }
    // Only when the user/agent has suggested positions. Never return page
    // text. A suggestion alone, or a generic numeric input, is insufficient.
    const labels = picks && {
        ...aliases,
        卡号: 'cardNumber',
        信用卡号: 'cardNumber',
        银行卡号: 'cardNumber',
        持卡人: 'cardholder',
        持卡人姓名: 'cardholder',
        有效期: 'expiry',
        到期日: 'expiry',
        expiry: 'expiry',
        expiration: 'expiry',
        mmyy: 'expiry',
        mmyyyy: 'expiry',
        expirydatemmyy: 'expiry',
        expirationdatemmyy: 'expiry',
        有效期月: 'month',
        有效期年: 'year',
        expirationmonthmm: 'month',
        expirationyearyyyy: 'year',
        安全码: 'cvc',
        securitycode: 'cvc',
        securitycodecvv: 'cvc',
        cvvcvc: 'cvc',
        securitycodecvc: 'cvc',
        cardverificationcode: 'cvc',
        cvccvv: 'cvc',
    };
    function labelRoles(el) {
        const hints = [el.getAttribute('aria-label'), el.getAttribute('placeholder')];
        const ids = (el.getAttribute('aria-labelledby') || '').trim().split(/\s+/);
        const references = ids
            .slice(0, 4)
            .filter(Boolean)
            .map((id) => document.getElementById(id));
        for (const label of [...(el.labels || []), ...references]) {
            if (!label || label.matches('input,select,textarea,script,style')) continue;
            // Avoid option text, nested inputs or other page content.
            for (const node of label.childNodes) {
                if (node.nodeType === Node.TEXT_NODE) hints.push(node.data);
            }
        }
        return hints
            .filter((hint) => hint && hint.length <= 96)
            .map((hint) => hint.toLowerCase().replace(/[-_.*:/()\s：]/g, ''))
            .filter((key) => Object.hasOwn(labels, key))
            .map((key) => labels[key]);
    }
    const href = location.href;
    const supported = (el, role) => {
        if (el instanceof HTMLSelectElement)
            return !el.multiple && ['month', 'year', 'country', 'region'].includes(role);
        if (el instanceof HTMLTextAreaElement) return role === 'address';
        if (!(el instanceof HTMLInputElement)) return false;
        if (role === 'cvc') return ['text', 'tel', 'password'].includes(el.type);
        if (role === 'expiry') return ['text', 'tel', 'month'].includes(el.type);
        if (role === 'month' || role === 'year') return ['text', 'tel', 'number'].includes(el.type);
        if (role === 'email') return ['text', 'email'].includes(el.type);
        return ['text', 'tel'].includes(el.type);
    };
    const editable = (el) =>
        el.isConnected &&
        !el.readOnly &&
        !el.matches(':disabled') &&
        !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
        el.getClientRects().length > 0 &&
        el.getBoundingClientRect().width > 0 &&
        el.getBoundingClientRect().height > 0 &&
        (!picks || inViewport(el)) &&
        getComputedStyle(el).visibility === 'visible' &&
        (!el.checkVisibility ||
            el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
    function inViewport(el) {
        const box = el.getBoundingClientRect();
        return box.bottom > 0 && box.right > 0 && box.left < innerWidth && box.top < innerHeight;
    }
    let issue = null;
    function reject(reason) {
        issue = reason;
        return null;
    }
    function scan() {
        if (
            (window.top !== window) !== embedded ||
            (embedded && !card) ||
            location.origin !== origin ||
            location.href !== href ||
            document.hidden
        )
            return null;
        const candidates = new Map();
        const controls = document.querySelectorAll(
            card
                ? 'input,select,textarea'
                : 'input[autocomplete],select[autocomplete],textarea[autocomplete]',
        );
        if (controls.length > 1000) return reject('too_many_controls');
        for (const [index, el] of controls.entries()) {
            const suggested = picks?.[index];
            // A focused authorization covers one independently verified role.
            // The other fields may not even exist yet.
            if (focusOnly && !suggested) continue;
            const tokens = (el.getAttribute('autocomplete') || '')
                .trim()
                .toLowerCase()
                .split(/\s+/);
            const last = tokens.pop();
            if (card && tokens.includes('shipping')) {
                if (suggested) return reject('unverified_field');
                continue;
            }
            const guesses = fallback(el);
            if (picks && (suggested || el.type !== 'hidden')) guesses.push(...labelRoles(el));
            const explicit = Object.hasOwn(roles, last);
            const role = explicit
                ? roles[last]
                : ['', 'on', 'off'].includes(last)
                  ? guesses[0]
                  : null;
            if (suggested && role !== suggested) return reject('unverified_field');
            if (!role) continue;
            if (guesses.some((guess) => guess !== role)) return reject('field_conflict');
            if (picks && !suggested) {
                if (role === 'cardNumber') return reject('multiple_forms');
                if (
                    Object.keys(picks).length &&
                    ['expiry', 'month', 'year', 'cvc'].includes(role)
                ) {
                    if (
                        role === 'expiry' &&
                        !explicit &&
                        el.type === 'hidden' &&
                        Object.values(picks).includes('month') &&
                        Object.values(picks).includes('year')
                    )
                        continue;
                    if (role === 'cvc' && !Object.values(picks).includes('cvc')) continue;
                    return reject('duplicate_field');
                }
                continue;
            }
            const field = role === 'year' || role === 'month' ? 'expiry' : role;
            if (role !== 'cvc' && available && !available.includes(field)) continue;
            const form = el.form;
            if (
                form ? !form.contains(el) : !picks || el.hasAttribute('form') || el.closest('form')
            ) {
                if (suggested) return reject('unverified_field');
                continue;
            }
            if (!candidates.has(form)) candidates.set(form, []);
            candidates.get(form).push({ role, field, el, explicit });
        }
        const matches = picks
            ? [...candidates]
            : [...candidates].filter(([, entries]) =>
                  card ? entries.some(({ role }) => role === 'cardNumber') : entries.length > 0,
              );
        if (picks && Object.keys(picks).length && !matches.length)
            return reject('unverified_field');
        if (!matches.length) return null;
        if (matches.length !== 1) return reject('multiple_forms');
        const [form, controlsForForm] = matches[0];
        const destination = form?.getAttribute('action');
        if (destination && new URL(destination, document.baseURI).origin !== origin)
            return reject('cross_origin_action');
        for (const control of document.querySelectorAll('button[formaction],input[formaction]')) {
            if (
                form &&
                control.form === form &&
                new URL(control.formAction, location.href).origin !== origin
            )
                return reject('cross_origin_action');
        }
        const entries = [];
        const seen = new Set();
        // Hosted checkouts may mirror two visible selects into a hidden submission
        // field. Never read or write the mirror. Both visible controls must pass
        // the normal checks, including on every revalidation before a write.
        const split =
            card &&
            controlsForForm.some((e) => e.role === 'month') &&
            controlsForForm.some((e) => e.role === 'year');
        const combined = split ? controlsForForm.filter((e) => e.role === 'expiry') : [];
        if (combined.length > 1) return reject('duplicate_field');
        for (const entry of controlsForForm) {
            const { el, role, field, explicit } = entry;
            if (split && role === 'expiry' && el.type === 'hidden' && !explicit) continue;
            if (seen.has(role)) return reject('duplicate_field');
            seen.add(role);
            const writable = editable(el);
            if (!writable || !supported(el, role)) {
                // Optional contacts and security codes can be fixed by the merchant.
                // Exclude them from both the preview and the write set. Never drop
                // a bad card number, expiry control or an identity-form field.
                if (!picks && card && field !== 'cardNumber' && field !== 'expiry') continue;
                return reject(writable ? 'unsupported_control' : 'not_editable');
            }
            entries.push(entry);
        }
        if (picks) {
            if (entries.length !== Object.keys(picks).length) return reject('unverified_field');
            // The complete expiry may span two sibling payment documents.
            return { form, entries };
        }
        if (seen.has('month') !== seen.has('year') || (seen.has('month') && seen.has('expiry')))
            return reject('expiry_layout');
        // A bare keyword alone is insufficient evidence of a payment form.
        if (
            entries.some((entry) => entry.role === 'cardNumber' && !entry.explicit) &&
            !seen.has('expiry') &&
            !seen.has('month')
        )
            return reject('missing_expiry');
        return { form, entries };
    }
    function formatFor(el, role) {
        const placeholder = (el.placeholder || '').trim().toUpperCase();
        const hint = placeholder.replace(/\s/g, '');
        if (role === 'month') return 'MM';
        if (role === 'year') {
            if (el instanceof HTMLSelectElement) {
                return [...el.options].some((o) => /^\d{4}$/.test(o.value)) ? 'YYYY' : 'YY';
            }
            return el.maxLength === 2 || hint === 'YY' ? 'YY' : 'YYYY';
        }
        if (el.type === 'month') return 'YYYY-MM';
        if (
            /^MM \/ YY(?:YY)?$/.test(placeholder) &&
            (el.maxLength < 0 || placeholder.length <= el.maxLength)
        )
            return placeholder;
        if (['MM/YY', 'MM/YYYY', 'MMYY', 'MMYYYY', 'MM-YY', 'MM-YYYY'].includes(hint)) return hint;
        return { 4: 'MMYY', 5: 'MM/YY', 6: 'MMYYYY', 7: 'MM/YYYY' }[el.maxLength] ?? 'MM/YY';
    }
    const initial = scan();
    if (!initial) return report ? issue : null;
    const shape = ({ role, field, el }) =>
        [
            role,
            el.type,
            el.getAttribute('autocomplete'),
            field === 'expiry' ? formatFor(el, role) : '',
            el.maxLength,
        ].join('|');
    const shapes = initial.entries.map(shape);
    const formats = initial.entries
        .filter((entry) => entry.field === 'expiry')
        .map(({ el, role }) => formatFor(el, role));
    const preview = {
        fields: [
            ...new Set(initial.entries.map(({ field }) => field).filter((key) => key !== 'cvc')),
        ],
        cvc: initial.entries.some(({ role }) => role === 'cvc'),
        expiryFormat: formats.join(' + '),
    };
    const current = () => {
        const next = scan();
        return (
            next &&
            next.form === initial.form &&
            (!cardType || cardType.stable()) &&
            next.entries.length === initial.entries.length &&
            next.entries.every(
                (entry, index) =>
                    entry.el === initial.entries[index].el && shape(entry) === shapes[index],
            )
        );
    };
    const cardType =
        card && initial.form && preview.fields.includes('cardNumber')
            ? bindType(initial.form, editable, reveal, current)
            : null;
    if (cardType?.present) preview.cardType = true;
    function format(entry, raw) {
        const { field, role, el } = entry;
        let value = raw;
        if (field === 'expiry') {
            const [month, year] = raw.split('/');
            value = formatFor(el, role)
                .replace('YYYY', year)
                .replace('YY', year.slice(2))
                .replace('MM', month);
        }
        if (el instanceof HTMLSelectElement) {
            const match = (candidate) =>
                candidate.trim().toLowerCase() === value.toLowerCase() ||
                (role === 'month' &&
                    /^\d{1,2}$/.test(candidate) &&
                    Number(candidate) === Number(value));
            const valid = [...el.options].filter(
                (o) => !o.matches(':disabled') && o.value && (match(o.value) || match(o.label)),
            );
            if (valid.length !== 1) return null;
            return valid[0].value;
        }
        return value;
    }
    function matches(el, field, value) {
        if (el.value === value) return true;
        // Allow presentation changes only. Never accept masked/truncated data.
        if (field === 'cardNumber') return el.value.replace(/[ -]/g, '') === value;
        if (field === 'expiry' && el instanceof HTMLInputElement)
            return el.value.replace(/ /g, '') === value.replace(/ /g, '');
        return false;
    }
    const keyboardInput = ({ el, field }) =>
        card &&
        ['cardNumber', 'expiry', 'cvc'].includes(field) &&
        el instanceof HTMLInputElement &&
        ['text', 'tel', 'password'].includes(el.type);

    // Return only status, never a control value. The main process derives
    // all actual keystrokes from the selected vault fields.
    function exposed(el) {
        if (!inViewport(el)) return false;
        const box = el.getBoundingClientRect();
        return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === el;
    }
    async function reveal(el) {
        if (exposed(el)) return true;
        el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return exposed(el);
    }
    async function keyState(role, phase, prefix) {
        const entry = initial.entries.find((item) => item.role === role);
        if (!entry || !keyboardInput(entry) || !current()) return false;
        const { el, field } = entry;
        if (phase === 'focus') {
            if (el.value) return false;
            // Long hosted checkouts often start at the billing address. Only
            // after approval, reveal the exact reviewed control. Let scroll
            // handlers run, then reject changed, clipped or covered controls.
            if (!exposed(el)) {
                const visible = await reveal(el);
                if (!current() || el.value) return false;
                if (!visible) return 'field_not_visible';
            }
            el.focus({ preventScroll: true });
        }
        if (!current()) return false;
        if (!exposed(el)) return 'field_not_visible';
        if (
            document.activeElement !== el ||
            el.selectionStart !== el.value.length ||
            el.selectionEnd !== el.value.length
        )
            return 'focus_changed';
        if (!matches(el, field, prefix)) {
            if (role === 'expiry' && phase === 'check' && /^\d{2}$/.test(prefix)) {
                for (const sep of ['/', '-']) if (matches(el, field, prefix + sep)) return sep;
            }
            return 'input_rejected';
        }
        if (phase === 'finish') {
            el.blur();
            return current() && matches(el, field, prefix) && el.validity.valid;
        }
        return true;
    }
    function fill(values, stage = 'write') {
        if (!current()) return false;
        const edits = [];
        for (const entry of initial.entries) {
            const { el, field } = entry;
            if (!Object.hasOwn(values, field)) continue;
            const value = format(entry, values[field]);
            if (
                !value ||
                (el.value && !matches(el, field, value)) ||
                (el.maxLength >= 0 && value.length > el.maxLength)
            )
                return false;
            // Validate the complete selection before changing any real control.
            if (!(el instanceof HTMLSelectElement)) {
                const probe = el.cloneNode(false);
                probe.removeAttribute('form');
                probe.value = value;
                if (probe.value !== value || !probe.validity.valid) return false;
            }
            edits.push({ el, field, role: entry.role, value });
        }
        if (
            !edits.length ||
            new Set(edits.map((edit) => edit.field)).size !== Object.keys(values).length
        )
            return false;
        const verified = () =>
            edits.every(
                ({ el, field, value }) =>
                    el.isConnected && matches(el, field, value) && (!card || el.validity.valid),
            );
        if (stage === 'verify') return verified();
        if (stage === 'check') return true;
        if (stage === 'keyboard') {
            return edits
                .filter((edit) => keyboardInput(edit) && !edit.el.value)
                .map(({ el, role, field }) => ({
                    role,
                    pattern: field === 'expiry' ? formatFor(el, role) : '',
                }));
        }
        if (!card) {
            for (const { el, value } of edits) el.value = value;
            for (const { el } of edits) {
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }
            return verified();
        }
        for (const { el, field, value } of edits) {
            if (!current()) return false;
            if (matches(el, field, value)) continue;
            if (stage === 'remaining' && keyboardInput({ el, field })) return false;
            if (el.value) return false;
            if (
                el instanceof HTMLInputElement &&
                ['text', 'tel', 'password', 'email'].includes(el.type)
            ) {
                // Keep focus, validation and Chromium's editing operation in the
                // same renderer task. A separate Input.insertText CDP message
                // has no target and can hit a different, newly focused field.
                el.focus({ preventScroll: true });
                if (!current() || document.activeElement !== el || el.value) return false;
                if (!document.execCommand('insertText', false, value)) return false;
                if (document.activeElement === el) el.blur();
            } else {
                el.value = value;
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }
            if (!el.isConnected || !matches(el, field, value)) return false;
        }
        return current() && verified();
    }
    const typeFocused = () => cardType.focused() && exposed(document.activeElement);
    const focused = (requireEmpty = false) => {
        const el = initial.entries[0]?.el;
        return (
            focusOnly &&
            initial.entries.length === 1 &&
            !!el &&
            current() &&
            document.activeElement === el &&
            exposed(el) &&
            (!requireEmpty || el.value === '')
        );
    };
    return { preview, current, fill, keyState, cardType, typeFocused, focused };
}

async function inspectDocument(
    doc,
    origin,
    item,
    embedded = false,
    picks = null,
    focusOnly = false,
) {
    const result = await doc.send('Runtime.callFunctionOn', {
        objectId: doc.objectId,
        functionDeclaration: `function(...args){return (${inspectForm.toString()})(...args, ${bindCardType.toString()})}`,
        arguments: [origin, item.kind, item.present, embedded, true, picks, focusOnly].map(
            (value) => ({
                value,
            }),
        ),
        silent: true,
    });
    const objectId = result?.result?.objectId;
    if (!objectId) {
        if (typeof result?.result?.value === 'string') throw formIssueError(result.result.value);
        return null;
    }
    const call = async (functionDeclaration, values = [], awaitPromise = false) => {
        const response = await doc.send('Runtime.callFunctionOn', {
            objectId,
            functionDeclaration,
            arguments: values.map((value) => ({ value })),
            awaitPromise,
            returnByValue: true,
            silent: true,
        });
        return response.result?.value;
    };
    call.typeCard = (values, authorized) => typeApprovedCard(doc, call, values, authorized);
    call.selectType = (number, authorized) => selectApprovedType(doc, call, number, authorized);
    return call;
}

export async function prepareStandardForm(connection, origin, item, cardHints, fillMode = 'form') {
    const card = item.kind === 'card';
    if (fillMode === 'focused') {
        if (!card || cardHints || item.sandbox || !allowedCardOrigin(origin, false))
            throw formIssueError('unverified_field');
        return prepareFocusedCard(connection, origin, item, inspectDocument);
    }
    if (cardHints && !card) throw formIssueError('unverified_field');
    const hints = cardHints && normalizeCardHints(cardHints);
    const doc = card
        ? await openFormPage(connection, origin)
        : await openFormDocument(connection, origin, true);
    try {
        if (hints) return await prepareMappedCard(doc, origin, item, hints, inspectDocument);
        const select = card && cardFrameSelector(doc, origin, !!item.sandbox);
        const inspect = (frame, site, embedded) => inspectDocument(frame, site, item, embedded);
        const { handle: call, chain } = card
            ? await select(inspect)
            : { handle: await inspectDocument(doc, origin, item) };
        if (!call) throw new Error('no_form');
        const preview = await call('function(){return this.preview}');
        if (chain?.length > 1) preview.frameOrigins = chain.slice(1).map((frame) => frame.origin);
        return {
            preview,
            close: doc.close,
            async apply(obtain, authorized = () => true, keyboard = false) {
                if (card) {
                    await doc.assertSelected();
                    await select(inspect, chain);
                }
                if ((await call('function(){return this.current()}')) !== true)
                    throw new Error('changed');
                const values = obtain();
                if (preview.cardType && values.cardNumber) {
                    await call.selectType(values.cardNumber, authorized);
                    await doc.assertSelected();
                    await select(inspect, chain);
                    if (!authorized() || (await call('function(){return this.current()}')) !== true)
                        throw formIssueError('form_changed');
                }
                const wrote =
                    card && keyboard
                        ? await call.typeCard(values, authorized)
                        : await call('function(data){return this.fill(data)}', [values]);
                if (wrote !== true) return false;
                if (!card) return true;
                await doc.assertSelected();
                await select(inspect, chain);
                return (
                    (await call("function(data){return this.fill(data,'verify')}", [values])) ===
                    true
                );
            },
        };
    } catch (error) {
        doc.close();
        throw error;
    }
}

// A structural probe for the automation backend. The vault is never consulted.
// Only fixed states, structural issues and the presence of an embed leave this boundary.
export async function checkStandardForm(connection, origin, kind, cardHints, fillMode = 'form') {
    const sandbox = origin.startsWith('http://127.0.0.1:');
    if (kind === 'card' && !allowedCardOrigin(origin, sandbox))
        return { status: 'unsupported', issue: 'insecure_origin' };
    let form;
    try {
        form = await prepareStandardForm(
            connection,
            origin,
            { kind, sandbox, present: null },
            cardHints,
            fillMode,
        );
        return { status: 'ready', embedded: !!form.preview.frameOrigins?.length };
    } catch (error) {
        const issue = sanitizeFormIssue(error?.issue);
        switch (error?.message) {
            case 'site_not_found':
                return { status: 'site_not_found' };
            case 'ambiguous_form':
                return { status: 'ambiguous', ...(issue ? { issue } : {}) };
            case 'no_form':
                return { status: 'no_form' };
            case 'unsafe_form':
                return { status: 'unsupported', ...(issue ? { issue } : {}) };
            default:
                return { status: 'unavailable' };
        }
    } finally {
        form?.close();
    }
}
