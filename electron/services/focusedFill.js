import { createValidationError } from '../domain/automationPolicy.js';
import { nextPlaceholders, placeholderRole } from '../domain/cardPlaceholders.js';
import { sanitizeFormIssue } from '../domain/formIssues.js';

// Only the desktop installs a short-lived continuation after approving the
// number. Hold a vault revision handle, never the decrypted card or raw CVV.
export class FocusedFill {
    #sessions = new Map();
    constructor(assistance, getConnection) {
        this.assistance = assistance;
        this.getConnection = getConnection;
        assistance.onEndFocused = (profileId, requestId) => {
            const entry = this.#sessions.get(profileId);
            if (entry?.requestId !== requestId) return;
            this.#sessions.delete(profileId);
            entry.form.close();
        };
    }

    revokeAll() {
        for (const [profileId, { requestId }] of this.#sessions)
            this.assistance.stopFocused(profileId, requestId);
    }

    start({ profileId, requestId, form, item, port }, fields, keyboard, wrapped, useSavedCode) {
        const roles = fields.includes('expiry') ? ['expiry', 'month', 'year'] : [];
        if (wrapped || useSavedCode) roles.push('cvc');
        if (!roles.length) return false;
        const remaining = nextPlaceholders(roles);
        this.#sessions.set(profileId, {
            requestId,
            form,
            item,
            port,
            keyboard,
            wrapped,
            busy: false,
        });
        this.assistance.markFilled(profileId, requestId, 1, true, remaining);
        if (!this.assistance.status(profileId, requestId).remaining?.length) {
            this.#sessions.delete(profileId);
            return false;
        }
        return true;
    }

    async run({ profileId, requestId, action, placeholder }) {
        const session = this.#sessions.get(profileId);
        const status = () => this.assistance.status(profileId, requestId);
        const receipt = status();
        if (!session || session.requestId !== requestId || !receipt.remaining?.length)
            throw createValidationError(
                'No active focused fill for this request.',
                'FOCUSED_FILL_INACTIVE',
                409,
            );
        if (action === 'cancel_fill') {
            this.assistance.stopFocused(profileId, requestId);
            return status();
        }
        const role = placeholderRole(placeholder);
        if (
            session.busy ||
            action !== 'fill_field' ||
            !role ||
            !receipt.remaining.includes(placeholder)
        )
            throw createValidationError(
                'Field unavailable or in progress. Do not retry.',
                'FOCUSED_FIELD_UNAVAILABLE',
                409,
            );
        session.busy = true;
        const authorized = () =>
            this.#sessions.get(profileId) === session &&
            status().remaining?.includes(placeholder) === true;
        try {
            const connection = await this.getConnection(profileId);
            if (!authorized() || connection?.debugPort !== session.port) throw new Error('changed');
            const obtain = () => {
                if (!authorized()) throw new Error('changed');
                return role === 'cvc'
                    ? session.item.obtainCode(session.wrapped)
                    : session.item.obtain(['expiry']);
            };
            if (
                !(await session.form.writeFocused(role, obtain, authorized, session.keyboard)) ||
                !authorized()
            )
                throw new Error('changed');
            // One combined expiry OR two single-use components, in either order.
            const roles = receipt.remaining
                .map(placeholderRole)
                .filter((other) =>
                    role === 'cvc'
                        ? other !== 'cvc'
                        : other === 'cvc' ||
                          (role !== 'expiry' && other !== 'expiry' && other !== role),
                );
            if (role === 'cvc') session.wrapped = undefined;
            const half = role !== 'cvc' && roles.some((r) => r === 'month' || r === 'year');
            if (
                !this.assistance.advanceFocused(
                    profileId,
                    requestId,
                    nextPlaceholders(roles),
                    half ? 0 : 1,
                )
            )
                throw new Error('changed');
            return status();
        } catch (error) {
            const issue = sanitizeFormIssue(error?.issue) || 'form_changed';
            this.assistance.stopFocused(profileId, requestId, issue);
            throw createValidationError(
                'Focused fill stopped. Check the original page manually. Do not retry.',
                'FOCUSED_FILL_STOPPED',
                409,
                { issue },
            );
        } finally {
            session.busy = false;
        }
    }
}
