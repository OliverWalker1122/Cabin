import type { PreviewAction, PreviewInput, PreviewScope } from '../types/workbench';
import { getElectronApi } from './ipcGateway';

export const previewApi = {
    desktop: () => getElectronApi()?.preview,
    async send(frame: PreviewScope, action: PreviewAction, input?: PreviewInput) {
        const { profileId, watchId, generation, inputEpoch } = frame;
        return (
            getElectronApi()
                ?.preview?.action({
                    profileId,
                    watchId,
                    generation,
                    inputEpoch,
                    action,
                    input,
                })
                .catch(() => false) ?? false
        );
    },
};
