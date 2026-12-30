import { buildCdpCommandsForTypingStep } from '../domain/cdpGuardPolicy.js';
import { resolveUsKeyboardKeySpec } from '../domain/humanTypingPolicy.js';
import { formIssueError, sanitizeWriteIssue } from '../domain/formIssues.js';

// Only the private, reviewed document can receive these commands. The CDP
// relay, client queues, diagnostics and clipboard never carry a typing plan.
function approvedText({ role, pattern }, values) {
    if (role === 'cardNumber' || role === 'cvc') {
        const value = values[role];
        return typeof value === 'string' && /^\d{3,19}$/.test(value) ? value : null;
    }
    if (!['month', 'year', 'expiry'].includes(role) || !/^\d{2}\/\d{4}$/.test(values.expiry))
        return null;
    const mask = pattern.replace(/ /g, '');
    const valid =
        role === 'month'
            ? mask === 'MM'
            : role === 'year'
              ? /^YY(?:YY)?$/.test(mask)
              : /^MM[/-]?YY(?:YY)?$/.test(mask);
    if (!valid) return null;
    const [month, year] = values.expiry.split('/');
    return mask.replace('YYYY', year).replace('YY', year.slice(2)).replace('MM', month);
}

// CDP key events address focus, not a DOM node. Even keyUp includes the key.
// Check the parent chain, exact control and expected prefix before each event.
// A mismatch ends the entire operation. Never replay or fall back mid-write.
export async function typeApprovedCard(doc, call, values, authorized) {
    const plan = await call("function(data){return this.fill(data,'keyboard')}", [values]);
    if (!Array.isArray(plan) || plan.length > 4) throw formIssueError('field_validation');
    for (const entry of plan) {
        const text = approvedText(entry, values);
        if (!text || !authorized()) return false;
        const state = async (phase, prefix) => {
            const result = await call(
                'function(...args){return this.keyState(...args)}',
                [entry.role, phase, prefix],
                true,
            );
            if (typeof result === 'string' && result !== '/' && result !== '-')
                throw formIssueError(sanitizeWriteIssue(result));
            return result;
        };
        if ((await state('focus', '')) !== true) return false;
        let prefix = '';
        for (const key of text) {
            const spec = resolveUsKeyboardKeySpec(key);
            if (spec.kind !== 'key' || spec.shift) return false;
            const { beforeDwell, afterDwell } = buildCdpCommandsForTypingStep(
                { spec, delayBeforeMs: 0, dwellMs: 0 },
                false,
            );
            for (const { method, params } of [...beforeDwell, ...afterDwell]) {
                if (!authorized()) return false;
                if (!(await doc.keyboardFocus())) throw formIssueError('frame_changed');
                const status = await state('check', prefix);
                if (!authorized() || method !== 'Input.dispatchKeyEvent') return false;
                if (
                    status === key &&
                    params.type === 'rawKeyDown' &&
                    (key === '/' || key === '-')
                ) {
                    // The widget supplied the expected expiry separator.
                    prefix += key;
                    break;
                }
                if (
                    status !== true &&
                    !(
                        params.type === 'keyUp' &&
                        (status === '/' || status === '-') &&
                        status === text[prefix.length]
                    )
                )
                    return false;
                await doc.send(method, params);
                if (params.type === 'char') prefix += key;
            }
        }
        if (!authorized() || !(await doc.keyboardFocus()) || (await state('finish', text)) !== true)
            return false;
    }
    return (
        authorized() &&
        (await call("function(data){return this.fill(data,'remaining')}", [values])) === true
    );
}
