import { cardFrameSelector } from './checkoutFrames.js';
import { formIssueError } from '../domain/formIssues.js';
import { openFormPage } from './consentedForm.js';

const fieldFor = (role) => (role === 'month' || role === 'year' ? 'expiry' : role);

// Desktop-only picker. Report the active control's position, never its value,
// caption, element handle or origin. Ignore stale focus in other frames.
function focusedOrdinal() {
    const el = document.activeElement;
    if (!el || !el.isConnected || document.hidden) return null;
    const frame = el instanceof HTMLIFrameElement;
    if (!frame && !el.matches('input,select')) return null;
    const list = document.querySelectorAll(frame ? 'iframe' : 'input,select,textarea');
    const index = Array.prototype.indexOf.call(list, el);
    if (index < 0 || index >= (frame ? 48 : 1000)) return null;
    return { frame, index };
}

export async function focusedCardPosition(connection, merchant, sandbox) {
    const page = await openFormPage(connection, merchant);
    try {
        const select = cardFrameSelector(page, merchant, sandbox, true);
        const path = [];
        const parts = await select(async ({ objectId, send }, _origin, _embedded, slots) => {
            if (slots.length !== path.length || slots.some((n, i) => n !== path[i])) return null;
            const { result } = await send('Runtime.callFunctionOn', {
                objectId,
                functionDeclaration: focusedOrdinal.toString(),
                returnByValue: true,
                silent: true,
            });
            if (!result.value) return null;
            const { frame, index } = result.value;
            if (frame) {
                path.push(index);
                return null;
            }
            return [...path, index];
        });
        await page.assertSelected();
        if (parts.length !== 1) throw formIssueError('unverified_field');
        return parts[0].handle;
    } finally {
        page.close();
    }
}

// Group only locally verified controls. Multi-document plans must be siblings
// under one parent document and share one exact recipient origin. No partial
// plan, best-match fallback, or second attempt is allowed.
export async function prepareMappedCard(doc, merchant, item, hints, inspectDocument) {
    const groups = new Map();
    for (const [role, path] of Object.entries(hints)) {
        const key = path.slice(0, -1).join('.');
        if (!groups.has(key)) groups.set(key, {});
        groups.get(key)[path.at(-1)] = role;
    }
    const select = cardFrameSelector(doc, merchant, !!item.sandbox, true);
    const inspect = async (frame, origin, embedded, path) => {
        const picks = groups.get(path.join('.'));
        const call = await inspectDocument(frame, origin, item, embedded, picks || {});
        if (!picks) return null;
        if (!call) throw formIssueError('unverified_field');
        return { call, roles: Object.values(picks) };
    };
    const parts = await select(inspect);
    if (parts.length !== groups.size) throw formIssueError('unverified_field');
    const chains = parts.map((part) => part.chain);
    const [first] = chains;
    for (const chain of chains.slice(1)) {
        if (
            chain.length < 2 ||
            chain.length !== first.length ||
            chain.at(-2).id !== first.at(-2).id ||
            chain.at(-1).origin !== first.at(-1).origin
        )
            throw formIssueError('recipient_mismatch');
    }
    // CDP auto-attach notifications can arrive out of DOM order. Use the
    // canonical role order, not the order in which renderers attached.
    const order = Object.keys(hints);
    const rank = (part) => Math.min(...part.handle.roles.map((role) => order.indexOf(role)));
    const ordered = [...parts].sort((a, b) => rank(a) - rank(b));
    const formats = {};
    let typeControl;
    for (const {
        handle: { call, roles },
    } of parts) {
        const summary = await call('function(){return this.preview}');
        if (summary.cardType && roles.includes('cardNumber')) typeControl = call;
        const expiry = roles.filter((role) => fieldFor(role) === 'expiry');
        if (expiry.length) formats[expiry[0]] = summary.expiryFormat;
    }
    const fields = [
        ...new Set(
            Object.keys(hints)
                .filter((role) => role !== 'cvc')
                .map(fieldFor),
        ),
    ];
    const preview = {
        fields,
        cvc: !!hints.cvc,
        expiryFormat: ['expiry', 'month', 'year']
            .map((role) => formats[role])
            .filter(Boolean)
            .join(' + '),
        frameOrigins: first.slice(1).map((frame) => frame.origin),
        positions: hints,
        ...(typeControl ? { cardType: true } : {}),
    };
    async function recheck() {
        await doc.assertSelected();
        await select(inspect, chains);
        for (const {
            handle: { call },
        } of parts) {
            if ((await call('function(){return this.current()}')) !== true)
                throw new Error('changed');
        }
    }
    return {
        preview,
        close: doc.close,
        async apply(obtain, authorized = () => true, keyboard = false) {
            await recheck();
            const values = obtain();
            if (
                !Object.keys(values).length ||
                Object.keys(values).some((key) =>
                    key === 'cvc' ? !preview.cvc : !fields.includes(key),
                )
            )
                return false;
            // Each isolated document gets only its reviewed fields. Validate
            // all edits before any write. A later failure is not rollbackable.
            const edits = [];
            for (const {
                handle: { call, roles },
            } of ordered) {
                const keys = roles.map(fieldFor);
                const subset = Object.fromEntries(
                    Object.entries(values).filter(([key]) => keys.includes(key)),
                );
                if (!Object.keys(subset).length) continue;
                const run = async (stage) => {
                    if (!authorized()) return false;
                    if (stage === 'write' && keyboard) return call.typeCard(subset, authorized);
                    return (
                        (await call('function(data,stage){return this.fill(data,stage)}', [
                            subset,
                            stage,
                        ])) === true
                    );
                };
                if (!(await run('check'))) return false;
                edits.push(run);
            }
            if (typeControl && values.cardNumber) {
                await recheck();
                await typeControl.selectType(values.cardNumber, authorized);
            }
            for (const run of edits) {
                await recheck();
                if (!(await run('write'))) return false;
            }
            await recheck();
            for (const run of edits) if (!(await run('verify'))) return false;
            return true;
        },
    };
}
