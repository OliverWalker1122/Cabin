import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeIpcEvent, vaultApi } from '../services';
import type { VaultApi, VaultFailure, VaultReply, VaultStatus } from '../types/vault';

type Operation = (api: VaultApi) => VaultReply<VaultStatus>;

export function useVault() {
    const [status, setStatus] = useState<VaultStatus | null>(null);
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<VaultFailure | null>(null);
    const generation = useRef(0);

    const run = useCallback(async (operation: Operation) => {
        const version = ++generation.current;
        const api = vaultApi.desktop();
        setBusy(true);
        setFailure(null);
        const result = api ? await operation(api).catch(() => null) : null;
        if (version !== generation.current) return false;
        setBusy(false);
        if (!result?.ok) {
            setFailure(result || { ok: false, code: 'unavailable' });
            if (
                result &&
                ['locked', 'vault_changed', 'keychain_unavailable', 'invalid_vault'].includes(
                    result.code,
                )
            ) {
                setStatus(null);
            }
            return false;
        }
        setStatus(result.data);
        return true;
    }, []);

    const refresh = useCallback(() => run((api) => api.status()), [run]);

    const lock = useCallback(async () => {
        ++generation.current;
        setStatus(null);
        setBusy(true);
        await vaultApi
            .desktop()
            ?.lock()
            .catch(() => null);
        await refresh();
    }, [refresh]);

    useEffect(() => {
        const pending = generation;
        const unwatch = subscribeIpcEvent('vault-changed', () => void refresh());
        const unsubscribe = vaultApi.onLock(() => {
            setStatus(null);
            void refresh();
        });
        void refresh();
        return () => {
            ++pending.current;
            unsubscribe();
            unwatch();
        };
    }, [refresh]);

    return { status, busy, failure, setFailure, run, refresh, lock };
}
