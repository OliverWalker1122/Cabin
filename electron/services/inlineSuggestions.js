import { randomUUID } from 'node:crypto';
import { normalizeOrigin } from '../domain/identityGrants.js';

// All selection handles are short-lived, single-use and bound to one
// document. No entry IDs or values leave the desktop vault.
export function createInlineSuggestions({ local, assistance, enabled, focus, now = Date.now }) {
    const choices = new Map();
    const clear = () => choices.clear();
    const handle = (profileId, input) => {
        const time = now();
        try {
            if (!enabled()) {
                clear();
                return null;
            }
            for (const [key, item] of choices) {
                if (time >= item.until) choices.delete(key);
            }
            if (
                !['card', 'identity'].includes(input?.kind) ||
                !/^[a-z0-9-]{8,80}$/i.test(input.documentId) ||
                normalizeOrigin(input.origin) !== input.origin ||
                assistance.isPending(profileId)
            )
                return null;
            const { origin, documentId, kind } = input;
            if (input.action === 'list') {
                const status = local.status();
                const locked = status.state !== 'unlocked';
                const test = origin.startsWith('http://127.0.0.1:');
                const items = locked
                    ? [null]
                    : status.items
                          .filter(
                              (item) =>
                                  item.kind === kind &&
                                  (kind !== 'card' || !!item.sandbox === test),
                          )
                          .slice(0, 12);
                const candidates = items.map((item) => {
                    if (choices.size >= 128) choices.delete(choices.keys().next().value);
                    const handle = randomUUID();
                    choices.set(handle, {
                        profileId,
                        documentId,
                        origin,
                        kind,
                        id: item?.id,
                        until: time + 45_000,
                    });
                    return item
                        ? {
                              handle,
                              title: item.title,
                              ...(item.last4 ? { last4: item.last4 } : {}),
                          }
                        : { handle };
                });
                return { locked, candidates };
            }
            if (input.action !== 'select') return null;
            const selected = choices.get(input.handle);
            if (
                !selected ||
                selected.profileId !== profileId ||
                selected.documentId !== documentId ||
                selected.origin !== origin ||
                selected.kind !== kind
            )
                return null;
            choices.delete(input.handle);
            if (
                selected.id &&
                !local.status().items.some((item) => item.id === selected.id && item.kind === kind)
            )
                return null;
            assistance.request(profileId, kind, {
                origin,
                source: 'extension',
                selectedItem: selected.id,
            });
            focus();
            return { accepted: true };
        } catch {
            return null;
        }
    };
    return { handle, clear };
}
