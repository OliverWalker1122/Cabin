import type { ProfileImportApi } from '../types/profileImport';
import { getElectronApi } from './ipcGateway';

const unavailable = () => ({ ok: false, code: 'unavailable' }) as const;

export const profileImportApi: ProfileImportApi = {
    choose: async () =>
        getElectronApi()?.profileImport?.choose().catch(unavailable) ?? unavailable(),
    apply: async (ticket, selection) =>
        getElectronApi()?.profileImport?.apply(ticket, selection).catch(unavailable) ??
        unavailable(),
    cancel: async (ticket) =>
        getElectronApi()
            ?.profileImport?.cancel(ticket)
            .catch(() => undefined),
};
