import { randomUUID } from 'node:crypto';
import { createValidationError } from '../domain/automationPolicy.js';
import { VaultError } from '../domain/vaultError.js';
import { sanitizeWriteIssue } from '../domain/formIssues.js';

const HANDOFF_MS = 10 * 60_000;
const FOCUSED_MS = 2 * 60_000;

// One in-memory interaction per running profile. No browser access, vault
// reference, page content or credentials. Numeric hints stay in this process.
export class ProfileAssistance {
    #entries = new Map();

    /**
     * @param {{onChange: (notify: boolean) => void, onAudit?: (event: Record<string, unknown>) => void, now?: () => number, modeStore?: {get: (key: string) => unknown, set: (key: string, value: string) => unknown}}} options
     */
    constructor({ onChange, onAudit, now = Date.now, modeStore = new Map() }) {
        this.modeStore = modeStore;
        this.onChange = onChange;
        this.onAudit = onAudit;
        this.now = now;
    }

    // A desktop-wide preference, never a card, vault entry or approval.
    // Only read this during initialization or a user interaction (not each poll).
    cardMode() {
        const value = this.modeStore.get('agentCardMode');
        if (value === undefined) return 'form';
        if (value === 'form' || value === 'focused') return value;
        throw new VaultError('storage_error');
    }

    setCardMode(mode) {
        if (mode !== 'form' && mode !== 'focused') throw new VaultError('invalid_entry');
        if (this.pending().some((entry) => entry.source === 'agent' && entry.reason === 'card'))
            throw new VaultError('card_mode_busy');
        this.modeStore.set('agentCardMode', mode);
        return this.cardMode();
    }

    requireCardMode(mode = 'form') {
        const required = this.cardMode();
        if (mode !== required) {
            throw createValidationError(
                required === 'focused'
                    ? 'Cabin requires focused filling. Stop and review the selected mode with the owner.'
                    : 'Cabin requires whole-form filling. Stop and review the selected mode with the owner.',
                required === 'focused' ? 'CARD_MODE_FOCUSED_REQUIRED' : 'CARD_MODE_FORM_REQUIRED',
                409,
                { fillMode: required },
            );
        }
    }

    // Only fixed event names, profile IDs and categories enter the audit trail.
    // A request ID, origin, item reference or page content must never be logged.
    #event(profileId, entry, stage) {
        if (!this.onAudit) return;
        try {
            this.onAudit({
                category: 'automation',
                actor: 'system',
                level: 'info',
                action: 'assistance.' + stage,
                profileId,
                message:
                    'Cabin · ' +
                    entry.reason +
                    ' · ' +
                    stage +
                    (stage === 'unconfirmed' ? ' · ' + entry.issue : ''),
                details: {
                    reason: entry.reason,
                    source: entry.source || 'agent',
                    ...(stage === 'unconfirmed' ? { issue: entry.issue } : {}),
                    ...(entry.filled ? { filled: entry.filled } : {}),
                },
            });
        } catch {
            // An unavailable log must not expose or replay a fill.
        }
    }

    #drop(profileId) {
        const entry = this.#entries.get(profileId);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.#entries.delete(profileId);
        if (entry.remaining?.length) this.onEndFocused?.(profileId, entry.requestId);
        if (entry.status === 'pending' || entry.remaining?.length) this.onChange(false);
    }

    #expire(profileId) {
        const entry = this.#entries.get(profileId);
        if (!entry || entry.expired) return;
        if (entry.status === 'pending') {
            this.#event(profileId, entry, 'expired');
            // A timeout is not proof that the browser no longer contains a
            // card. Expire the agent ticket, but retain a desktop-only hold.
            if (
                entry.protected &&
                (entry.writing || entry.uncertain || entry.filled || !entry.origin)
            ) {
                entry.expired = true;
                clearTimeout(entry.timer);
                this.onChange(false);
                return;
            }
        }
        this.#drop(profileId);
    }

    #current(profileId) {
        const entry = this.#entries.get(profileId);
        if (entry && this.now() >= entry.expiresAt) this.#expire(profileId);
        return this.#entries.get(profileId);
    }

    isProtected(profileId) {
        const entry = this.#current(profileId);
        return entry?.status === 'pending' && entry.protected;
    }

    busy(profileId) {
        const entry = this.#current(profileId);
        if (entry?.status !== 'pending' && !entry?.remaining?.length) return null;
        return { status: 'busy', reason: entry.reason, expiresAt: entry.expiresAt };
    }

    #arm(profileId, entry, duration = HANDOFF_MS) {
        clearTimeout(entry.timer);
        entry.expiresAt = this.now() + duration;
        entry.timer = setTimeout(() => this.#expire(profileId), duration);
        entry.timer.unref();
    }

    #record(profileId, data) {
        this.#drop(profileId);
        // Only the fixed loopback demo card can be sent to the HTTP lab.
        const protect = data.reason === 'card' && !data.origin?.startsWith('http://127.0.0.1:');
        const entry = { ...data, protected: protect };
        this.#arm(profileId, entry);
        this.#entries.set(profileId, entry);
        if (protect) this.onProtect?.(profileId);
        this.#event(profileId, entry, 'requested');
        this.onChange(!['extension', 'desktop'].includes(data.source));
        return entry;
    }

    request(profileId, reason, details = {}) {
        const { origin, source, selectedItem, clientId, cardHints, fillMode } = details;
        const current = this.#current(profileId);
        if (current?.status === 'pending' || current?.remaining?.length) {
            if (
                current.remaining?.length ||
                current.fillMode !== fillMode ||
                current.expired ||
                current.clientId !== clientId ||
                current.reason !== reason ||
                current.origin !== origin ||
                current.source !== source ||
                JSON.stringify(current.cardHints) !== JSON.stringify(cardHints) ||
                current.selectedItem !== selectedItem
            ) {
                throw createValidationError(
                    'A handoff is already pending. Keep this profile and ask the user to resolve it in Cabin. Do not switch fill type.',
                    'ASSISTANCE_PENDING',
                    409,
                    this.busy(profileId),
                );
            }
            return this.status(profileId, current.requestId);
        }

        // Preflight is asynchronous. Recheck before publishing the request.
        if (source === 'agent' && reason === 'card' && origin) this.requireCardMode(fillMode);
        const requestId = randomUUID();
        this.#record(profileId, {
            requestId,
            status: 'pending',
            reason,
            ...(origin ? { origin, source, selectedItem, clientId } : {}),
            ...(cardHints ? { cardHints } : {}),
            ...(fillMode === 'focused' ? { fillMode } : {}),
        });
        return this.status(profileId, requestId);
    }

    status(profileId, requestId) {
        const entry = this.#current(profileId);
        if (!requestId || entry?.requestId !== requestId || entry.expired)
            return {
                status: 'expired',
                ...(entry?.status === 'pending' || entry?.remaining?.length
                    ? { profileBusy: true }
                    : {}),
            };
        return {
            requestId,
            status: entry.status,
            expiresAt: entry.expiresAt,
            ...(entry.writing ? { writing: true } : {}),
            ...(entry.uncertain ? { uncertain: true, issue: entry.issue } : {}),
            ...(entry.filled ? { filled: entry.filled } : {}),
            ...(entry.resumedAfterFill ? { resumedAfterFill: true } : {}),
            ...(entry.fillMode ? { fillMode: entry.fillMode } : {}),
            ...(entry.remaining ? { remaining: [...entry.remaining] } : {}),
        };
    }

    fillModeFor(profileId, requestId) {
        const entry = this.#current(profileId);
        return requestId && entry?.requestId === requestId && entry.status === 'pending'
            ? entry.fillMode
            : undefined;
    }

    matchesFill(profileId, requestId, origin, kind, itemId) {
        const entry = this.#current(profileId);
        return (
            entry?.status === 'pending' &&
            entry.requestId === requestId &&
            entry.origin === origin &&
            entry.reason === kind &&
            !entry.filled &&
            !entry.expired &&
            !entry.writing &&
            !entry.uncertain &&
            (!entry.selectedItem || entry.selectedItem === itemId)
        );
    }

    cardHintsFor(profileId, requestId) {
        const entry = this.#current(profileId);
        if (
            entry?.status === 'pending' &&
            entry.requestId === requestId &&
            entry.reason === 'card' &&
            entry.source === 'agent' &&
            !entry.expired
        )
            return entry.cardHints;
    }

    // Called synchronously just before vault access. Manual
    // desktop fills also reserve this profile until the user moves past payment.
    beginCard(profileId, requestId, origin) {
        let entry = this.#current(profileId);
        if (!requestId && entry?.status !== 'pending' && !entry?.remaining?.length) {
            entry = this.#record(profileId, {
                requestId: randomUUID(),
                status: 'pending',
                reason: 'card',
                origin,
                source: 'desktop',
                writing: true,
            });
        } else {
            if (
                !requestId ||
                entry?.requestId !== requestId ||
                entry.status !== 'pending' ||
                entry.reason !== 'card' ||
                entry.origin !== origin ||
                entry.expired ||
                entry.filled ||
                entry.writing ||
                entry.uncertain
            )
                throw new Error('request_expired');
            entry.writing = true;
        }
        this.#event(profileId, entry, 'approved');
        return entry.requestId;
    }

    uncertain(profileId, requestId, issue) {
        const entry = this.#current(profileId);
        if (!entry?.writing || entry.requestId !== requestId) return;
        entry.writing = false;
        entry.uncertain = true;
        entry.issue = sanitizeWriteIssue(issue);
        this.#event(profileId, entry, 'unconfirmed');
        this.onChange(false);
    }

    canResumeAfterFill(profileId, requestId) {
        const entry = this.#current(profileId);
        return (
            !!requestId &&
            entry?.requestId === requestId &&
            entry.status === 'pending' &&
            entry.reason === 'card' &&
            entry.protected &&
            entry.source === 'agent' &&
            !entry.expired &&
            !entry.uncertain &&
            !entry.filled
        );
    }

    markFilled(profileId, requestId, count, resumeAfterFill = false, remaining = []) {
        const entry = this.#current(profileId);
        if (
            entry?.status !== 'pending' ||
            entry.requestId !== requestId ||
            !entry.origin ||
            entry.uncertain ||
            entry.filled
        )
            return false;
        // A one-shot desktop decision can return this profile only after a
        // confirmed write. Never release on a late or interrupted result.
        const resume =
            resumeAfterFill === true &&
            entry.writing &&
            Number.isInteger(count) &&
            count > 0 &&
            this.canResumeAfterFill(profileId, requestId);
        entry.writing = false;
        entry.filled = count;
        this.#event(profileId, entry, 'filled');
        if (resume) {
            entry.resumedAfterFill = true;
            entry.status = 'user_done';
            if (entry.fillMode === 'focused') entry.remaining = [...remaining];
            this.#arm(profileId, entry, entry.remaining?.length ? FOCUSED_MS : HANDOFF_MS);
            this.#event(profileId, entry, 'resumed_after_fill');
        } else if (entry.source === 'extension' && !entry.protected) entry.status = 'user_done';
        this.onChange(false);
        return true;
    }

    isPending(profileId) {
        return !!this.busy(profileId);
    }

    // The desktop allowed agent access while locating the remaining fields.
    // Never extend the time limit when the agent polls or writes a field.
    advanceFocused(profileId, requestId, remaining, increment) {
        const entry = this.#current(profileId);
        if (!entry?.remaining?.length || entry.requestId !== requestId) return false;
        entry.remaining = [...remaining];
        entry.filled += increment;
        this.#event(profileId, entry, 'field_filled');
        if (!remaining.length) {
            this.onEndFocused?.(profileId, requestId);
            this.#arm(profileId, entry);
        }
        this.onChange(false);
        return true;
    }

    stopFocused(profileId, requestId, issue) {
        const entry = this.#current(profileId);
        if (!entry?.remaining?.length || entry.requestId !== requestId) return false;
        this.onEndFocused?.(profileId, requestId);
        delete entry.remaining;
        delete entry.resumedAfterFill;
        if (issue) {
            entry.status = 'pending';
            entry.uncertain = true;
            entry.issue = sanitizeWriteIssue(issue);
            this.onProtect?.(profileId);
        } else {
            entry.status = 'declined';
        }
        this.#event(profileId, entry, issue ? 'unconfirmed' : 'field_cancelled');
        this.#arm(profileId, entry);
        this.onChange(false);
        return true;
    }

    // Only the desktop can acknowledge an interaction. Acknowledgement is
    // neither site success nor authorization to submit a form or payment.
    resolve(profileId, requestId, decision) {
        const entry = this.#current(profileId);
        if (entry?.remaining?.length && decision === 'declined')
            return this.stopFocused(profileId, requestId);
        if (
            entry?.status !== 'pending' ||
            entry.requestId !== requestId ||
            entry.writing ||
            (entry.protected &&
                (entry.uncertain || entry.filled || entry.expired) &&
                decision !== 'user_done') ||
            !['user_done', 'declined'].includes(decision)
        )
            return false;
        entry.status = decision;
        this.#event(profileId, entry, entry.expired ? 'released' : decision);
        if (entry.expired) this.#drop(profileId);
        // A user may respond just before the deadline. Keep a short-lived
        // terminal receipt for the next poll without extending the approval.
        else this.#arm(profileId, entry);
        this.onChange(false);
        return true;
    }

    pending() {
        const result = [];
        for (const profileId of this.#entries.keys()) {
            const entry = this.#current(profileId);
            if (entry?.status === 'pending' || entry?.remaining?.length) {
                const { requestId, reason, expiresAt } = entry;
                result.push({
                    profileId,
                    requestId,
                    reason,
                    expiresAt,
                    ...(entry.origin ? { origin: entry.origin, source: entry.source } : {}),
                    ...(entry.remaining?.length
                        ? { focusActive: true }
                        : entry.protected
                          ? { protected: true }
                          : {}),
                    ...(entry.fillMode ? { fillMode: entry.fillMode } : {}),
                    ...(entry.clientId ? { clientId: entry.clientId } : {}),
                    ...(entry.writing ? { writing: true } : {}),
                    ...(entry.uncertain ? { uncertain: true, issue: entry.issue } : {}),
                    ...(entry.expired ? { expired: true } : {}),
                    ...(entry.selectedItem ? { selectedItem: entry.selectedItem } : {}),
                    ...(entry.filled ? { filled: entry.filled } : {}),
                });
            }
        }
        return result;
    }

    prune(getRunningIds) {
        if (!this.#entries.size) return;
        const running = new Set(getRunningIds());
        for (const id of this.#entries.keys()) {
            if (!running.has(id)) this.#drop(id);
        }
    }
}
