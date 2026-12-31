import { createValidationError } from '../domain/automationPolicy.js';
import { VaultError } from '../domain/vaultError.js';
import { deliverForm } from '../drivers/consentedForm.js';

export function createIdentityBroker({
    local, getConnection, changed, deliver = deliverForm,
    beginPrivateWrite = /** @type {null | ((profileId: string) => () => void)} */ (null),
}) {
    return async (input) => {
        try {
            if (input.action === 'identity_catalog') return { identities: local.catalog(input) };
            if (input.action !== 'use_identity') throw new VaultError('forbidden');
            return await local.useIdentity(input, async (scope, obtain) => {
                changed?.();
                const endWrite = beginPrivateWrite?.(scope.profileId);
                try {
                    const info = await getConnection(scope.profileId);
                    await deliver(info, scope.origin, obtain);
                } finally {
                    endWrite?.();
                }
            });
        } catch (error) {
            if (error instanceof VaultError && error.code === 'locked') {
                throw createValidationError('Unlock the local vault in Cabin', 'VAULT_LOCKED', 423);
            }
            throw createValidationError(
                'Check the grant, original profile, site and opted-in form. Do not retry automatically.',
                'IDENTITY_UNAVAILABLE',
                409,
            );
        }
    };
}
