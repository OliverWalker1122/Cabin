import { getElectronApi, subscribeIpcEvent } from './ipcGateway';

export const vaultApi = {
    desktop: () => getElectronApi()?.vault,
    onLock: (handler: () => void) => subscribeIpcEvent('vault-locked', handler),
};

export const profileAssistanceApi = {
    desktop: () => getElectronApi()?.profileAssistance,
    onChange: (handler: () => void) => subscribeIpcEvent('profile-assistance-changed', handler),
};
