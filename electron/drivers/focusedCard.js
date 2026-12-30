import { openFormPage } from './consentedForm.js';
import { cardFrameSelector } from './checkoutFrames.js';
import { formIssueError } from '../domain/formIssues.js';

// The agent focuses a control through its normal page client. Do not accept
// client-provided selectors, coordinates, frame IDs or executable text.
function activePosition() {
    const el = document.activeElement;
    if (!el?.matches('input,select') || document.hidden) return -1;
    const controls = document.querySelectorAll('input,select,textarea');
    if (controls.length > 1000) return -1;
    return Array.prototype.indexOf.call(controls, el);
}

function sameRecipient(first, next) {
    if (first.length !== next.length || first.at(-1).origin !== next.at(-1).origin) return false;
    // The last frame may be a sibling hosted field, but never another
    // merchant, parent document, or a reload in the same frame.
    return first.every((frame, i) => {
        const other = next[i];
        if (i > 0 && i === first.length - 1 && frame.id !== other.id) return true;
        return (
            frame.id === other.id &&
            frame.loader === other.loader &&
            frame.session === other.session &&
            frame.slot === other.slot
        );
    });
}

export async function prepareFocusedCard(connection, origin, item, inspectDocument) {
    const page = await openFormPage(connection, origin);
    const select = cardFrameSelector(page, origin, false, true);
    async function locate(role) {
        await page.assertSelected();
        const matches = await select(async (frame, site, embedded) => {
            if (!(await frame.keyboardFocus())) return null;
            const { result } = await frame.send('Runtime.callFunctionOn', {
                objectId: frame.objectId,
                functionDeclaration: activePosition.toString(),
                silent: true,
                returnByValue: true,
            });
            const index = result?.value;
            if (!Number.isInteger(index) || index < 0) return null;
            const call = await inspectDocument(
                frame,
                site,
                item,
                embedded,
                { [index]: role },
                true,
            );
            if (!call || (await call('function(){return this.focused()}')) !== true)
                throw formIssueError('unverified_field');
            return { frame, call };
        });
        if (matches.length !== 1) throw formIssueError('unverified_field');
        return matches[0];
    }
    async function recheck({ chain, handle: { frame, call } }, requireFocus) {
        await page.assertSelected();
        await select(
            async (_frame, _site, _embedded, path) =>
                path.length === chain.length - 1 &&
                path.every((slot, i) => chain[i + 1].slot === slot)
                    ? true
                    : null,
            [chain],
        );
        if (
            requireFocus &&
            (!(await frame.keyboardFocus()) ||
                (await call('function(){return this.focused(true)}')) !== true)
        )
            throw formIssueError('focus_changed');
        if ((await call('function(){return this.current()}')) !== true)
            throw formIssueError('form_changed');
    }
    try {
        const first = await locate('cardNumber');
        const initial = await first.handle.call('function(){return this.preview}');
        const preview = {
            // Expiry and CVC are limits on future requests. Their controls
            // are checked only when the agent actually focuses each one.
            fields: [
                'cardNumber',
                ...(!item.present || item.present.includes('expiry') ? ['expiry'] : []),
            ],
            cvc: true,
            expiryFormat: '',
            ...(initial.cardType ? { cardType: true } : {}),
            frameOrigins: first.chain.slice(1).map((frame) => frame.origin),
        };
        const write = async (record, obtain, authorized, keyboard) => {
            const { call } = record.handle;
            await recheck(record, true);
            if (!authorized()) throw formIssueError('form_changed');
            const values = obtain();
            if (record === first && preview.cardType) {
                await call.selectType(values.cardNumber, authorized);
                await recheck(record, false);
            }
            if (!authorized()) throw formIssueError('form_changed');
            const ok = keyboard
                ? await call.typeCard(values, authorized)
                : await call('function(data){return this.fill(data)}', [values]);
            if (ok !== true) throw formIssueError('input_rejected');
            await recheck(record, false);
            if (
                !authorized() ||
                (await call("function(data){return this.fill(data,'verify')}", [values])) !== true
            )
                throw formIssueError('form_changed');
            return true;
        };
        return {
            preview,
            close: page.close,
            apply: (obtain, authorized, keyboard) => write(first, obtain, authorized, keyboard),
            async writeFocused(role, obtain, authorized, keyboard) {
                const record = await locate(role);
                if (!sameRecipient(first.chain, record.chain))
                    throw formIssueError('recipient_mismatch');
                // Pin the original document even when the next field is
                // inside a different sibling frame. This also catches SPA
                // history changes that keep a top-level loader ID intact.
                for (const frame of first.chain) {
                    if (!(await frame.current())) throw formIssueError('frame_changed');
                }
                return write(record, obtain, authorized, keyboard);
            },
        };
    } catch (error) {
        page.close();
        throw error;
    }
}
