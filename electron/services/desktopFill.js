import { randomUUID } from 'node:crypto';
import { validateUuid } from '../domain/automationPolicy.js';
import { grantScope, normalizeOrigin } from '../domain/identityGrants.js';
import { VaultError } from '../domain/vaultError.js';
import { sanitizeFormIssue, sanitizeWriteIssue } from '../domain/formIssues.js';
import { normalizeCardHints } from '../domain/cardHints.js';
import { listFormOrigins } from '../drivers/consentedForm.js';
import { allowedCardOrigin } from '../drivers/checkoutFrames.js';
import { prepareStandardForm } from '../drivers/standardForm.js';
import { focusedCardPosition } from '../drivers/mappedCard.js';
import { FocusedFill } from './focusedFill.js';

const PREVIEW_MS = 90_000;

// Only foreground desktop IPC can create or redeem a preview. Agents can
// suggest field ordinals, never a target, a selector, or a card value.
export class DesktopFill {
    #active;
    #version = 0;

    constructor({
        getConnection,
        assistance,
        beginPrivateWrite = /** @type {null | ((profileId: string) => () => void)} */ (null),
        list = listFormOrigins,
        prepare = prepareStandardForm,
        now = Date.now,
    }) {
        this.getConnection = getConnection;
        this.assistance = assistance;
        this.beginPrivateWrite = beginPrivateWrite;
        this.focusedFill = assistance && new FocusedFill(assistance, getConnection);
        this.list = list;
        this.prepare = prepare;
        this.now = now;
    }

    cancel(ticket) {
        if (ticket !== undefined && ticket !== this.#active?.ticket) return;
        ++this.#version;
        const active = this.#active;
        this.#active = undefined;
        if (active) {
            clearTimeout(active.timer);
            active.form.close();
        }
    }

    async sites(provider, { profileId, itemId }) {
        validateUuid(profileId, 'profileId');
        const item = provider.beginDesktopFill(itemId);
        const connection = await this.getConnection(profileId);
        if (!connection) throw new VaultError('profile_unavailable');
        const origins = await this.list(connection);
        return origins.filter((origin) => {
            try {
                if (normalizeOrigin(origin) !== origin) return false;
                return this.#allowed(item, origin);
            } catch {
                return false;
            }
        });
    }

    #allowed(item, origin) {
        return item.kind !== 'card' || allowedCardOrigin(origin, item.sandbox);
    }

    async pickPosition(provider, input) {
        const { origin, profileId } = grantScope({ ...input, clientId: 'desktop' });
        const item = provider.beginDesktopFill(input.itemId);
        if (item.kind !== 'card' || !this.#allowed(item, origin) || input.requestId)
            throw new VaultError('invalid_scope');
        if (this.assistance?.isPending(profileId)) throw new VaultError('request_busy');
        const connection = await this.getConnection(profileId);
        if (!connection) throw new VaultError('profile_unavailable');
        try {
            const path = await focusedCardPosition(connection, origin, !!item.sandbox);
            if (this.assistance?.isPending(profileId)) throw new VaultError('request_busy');
            return path;
        } catch (error) {
            if (error instanceof VaultError) throw error;
            throw new VaultError(sanitizeFormIssue(error?.issue) || 'unverified_field');
        }
    }

    async preview(provider, input, focused) {
        this.cancel();
        const version = this.#version;
        const { origin, profileId } = grantScope({ ...input, clientId: 'desktop' });
        const item = provider.beginDesktopFill(input.itemId);
        if (!this.#allowed(item, origin)) throw new VaultError('invalid_scope');
        const { requestId, itemId } = input;
        const checkRequest = () => {
            if (!requestId && this.assistance?.isPending(profileId))
                throw new VaultError('request_busy');
            if (
                requestId !== undefined &&
                !this.assistance?.matchesFill(profileId, requestId, origin, item.kind, itemId)
            )
                throw new VaultError('request_expired');
        };
        checkRequest();
        const connection = await this.getConnection(profileId);
        if (!connection) throw new VaultError('profile_unavailable');
        let form;
        const fillMode = this.assistance?.fillModeFor?.(profileId, requestId);
        try {
            let hints = requestId && this.assistance?.cardHintsFor(profileId, requestId);
            if (input.positions !== undefined) {
                if (requestId || item.kind !== 'card') throw new VaultError('invalid_scope');
                hints = normalizeCardHints(input.positions);
            }
            form = await this.prepare(connection, origin, item, hints, fillMode);
        } catch (error) {
            if (error instanceof VaultError) throw error;
            if (error?.message === 'invalid_card_hints') throw new VaultError('unverified_field');
            const code = ['site_not_found', 'ambiguous_form', 'no_form', 'unsafe_form'].includes(
                error?.message,
            )
                ? error.message
                : 'form_unavailable';
            throw new VaultError(sanitizeFormIssue(error?.issue) || code);
        }
        try {
            if (!focused() || version !== this.#version) throw new VaultError('form_changed');
            checkRequest();
            const { fields, cvc, expiryFormat, frameOrigins = [], positions } = form.preview;
            if (positions && item.kind !== 'card') throw new VaultError('invalid_scope');
            if (
                !Array.isArray(frameOrigins) ||
                frameOrigins.length > 7 ||
                frameOrigins.some(
                    (site) => item.kind !== 'card' || !allowedCardOrigin(site, item.sandbox),
                )
            )
                throw new VaultError('invalid_scope');
            const embedded = frameOrigins.length > 0;
            if (
                !Array.isArray(fields) ||
                !fields.length ||
                fields.some((key) => !item.present.includes(key)) ||
                (cvc && item.kind !== 'card') ||
                typeof expiryFormat !== 'string' ||
                !/^[MY /+-]{0,16}$/.test(expiryFormat)
            )
                throw new VaultError('form_unavailable');
            const ticket = randomUUID();
            const expiresAt = this.now() + PREVIEW_MS;
            const timer = setTimeout(() => this.cancel(ticket), PREVIEW_MS);
            timer.unref();
            this.#active = {
                ticket,
                form,
                timer,
                expiresAt,
                profileId,
                port: connection.debugPort,
                item,
                fields,
                cvc,
                requestId,
                checkRequest,
                origin,
                embedded,
                mapped: !!positions,
                fillMode,
            };
            return {
                ticket,
                expiresAt,
                origin,
                fields: [...fields],
                ...(fillMode ? { fillMode } : {}),
                cvc,
                ...(form.preview.cardType === true && fields.includes('cardNumber')
                    ? { cardType: true }
                    : {}),
                expiryFormat,
                ...(positions ? { positions: normalizeCardHints(positions) } : {}),
                ...(embedded ? { frameOrigins: [...frameOrigins] } : {}),
            };
        } catch (error) {
            form.close();
            throw error;
        }
    }

    async confirm(
        {
            ticket,
            fields,
            cvc = '',
            useSavedCode = false,
            approveFrame = false,
            approvePositions = false,
            keyboard = false,
            resumeAfterFill = false,
        },
        focused,
    ) {
        const active = this.#active;
        if (!active || !ticket || ticket !== active.ticket) throw new VaultError('form_changed');
        this.#active = undefined;
        clearTimeout(active.timer);
        const version = ++this.#version;
        let protectedRequest;
        let endPrivateWrite;
        let retained = false;
        let wrapped;
        const sequential = active.fillMode === 'focused';
        try {
            if (
                approveFrame !== active.embedded ||
                approvePositions !== active.mapped ||
                typeof keyboard !== 'boolean' ||
                typeof resumeAfterFill !== 'boolean' ||
                (sequential && !resumeAfterFill) ||
                (keyboard && active.item.kind !== 'card') ||
                !Array.isArray(fields) ||
                !fields.length ||
                new Set(fields).size !== fields.length ||
                fields.some((key) => !active.fields.includes(key))
            )
                throw new VaultError('invalid_scope');
            if (
                resumeAfterFill &&
                (active.item.kind !== 'card' ||
                    active.item.sandbox ||
                    !fields.includes('cardNumber') ||
                    !this.assistance?.canResumeAfterFill(active.profileId, active.requestId))
            )
                throw new VaultError('invalid_scope');
            if (
                typeof useSavedCode !== 'boolean' ||
                typeof cvc !== 'string' ||
                (useSavedCode && (cvc || !active.item.hasCode)) ||
                ((useSavedCode || cvc) && (!active.cvc || !fields.includes('cardNumber'))) ||
                (cvc && (!/^\d{3,4}$/.test(cvc) || (active.item.sandbox && !/^0{3,4}$/.test(cvc))))
            ) {
                throw new VaultError('invalid_cvc');
            }
            endPrivateWrite = this.beginPrivateWrite?.(active.profileId);
            const connection = await this.getConnection(active.profileId);
            if (!connection || connection.debugPort !== active.port)
                throw new VaultError('profile_unavailable');
            const authorized = () =>
                focused() &&
                version === this.#version &&
                this.now() < active.expiresAt &&
                (!protectedRequest || this.assistance.isProtected(active.profileId));
            const ok = await active.form.apply(
                () => {
                    if (!authorized()) throw new VaultError('form_changed');
                    active.checkRequest();
                    if (active.item.kind === 'card' && !active.item.sandbox) {
                        if (!this.assistance) throw new VaultError('forbidden');
                        protectedRequest = this.assistance.beginCard(
                            active.profileId,
                            active.requestId,
                            active.origin,
                        );
                    }
                    if (sequential) {
                        if (cvc) wrapped = active.item.sealCode(cvc);
                        return active.item.obtain(['cardNumber']);
                    }
                    const values = active.item.obtain(fields, useSavedCode);
                    if (cvc) values.cvc = cvc;
                    return values;
                },
                authorized,
                keyboard,
            );
            if (!ok) throw new VaultError('form_changed');
            const filled = sequential ? 1 : fields.length + (cvc || useSavedCode ? 1 : 0);
            const requestId = protectedRequest || active.requestId;
            if (sequential) {
                if (!protectedRequest || !authorized()) throw new VaultError('form_changed');
                retained = this.focusedFill.start(active, fields, keyboard, wrapped, useSavedCode);
                if (retained) return { filled };
            }
            if (requestId)
                this.assistance.markFilled(
                    active.profileId,
                    requestId,
                    filled,
                    resumeAfterFill && !!protectedRequest && authorized(),
                );
            return { filled };
        } catch (error) {
            const issue = sanitizeWriteIssue(error?.issue);
            if (protectedRequest)
                this.assistance.uncertain(active.profileId, protectedRequest, issue);
            if (error instanceof VaultError) throw error;
            throw new VaultError(issue);
        } finally {
            endPrivateWrite?.();
            if (!retained) active.form.close();
        }
    }
}
