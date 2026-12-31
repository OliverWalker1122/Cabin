import type { CursorPoint } from '../cursor/motion';

export type PreviewInput =
    | { kind: 'click'; x: number; y: number }
    | { kind: 'wheel'; x: number; y: number; deltaX: number; deltaY: number }
    | { kind: 'text'; text: string }
    | { kind: 'key'; key: string };

export interface PreviewScope {
    watchId: string;
    profileId: string;
    generation: number;
    inputEpoch: number;
}

export interface PreviewFrame extends PreviewScope {
    seq: number;
    state: 'connecting' | 'unavailable' | 'offline' | 'private' | 'live' | 'background';
    capturedAt?: number;
    controlled: boolean;
    jpeg?: Uint8Array<ArrayBuffer>;
}

export type PreviewAction = 'claim' | 'release' | 'resume' | 'retry' | 'input';
export interface PreviewApi {
    watch(id: string, profiles: string[], enlarged?: boolean): Promise<boolean>;
    stop(id: string): Promise<boolean>;
    action(
        request: PreviewScope & { action: PreviewAction; input?: PreviewInput },
    ): Promise<boolean>;
    onFrame(callback: (frame: PreviewFrame) => void): () => void;
    onPointer(callback: (value: PreviewScope & { points: CursorPoint[] }) => void): () => void;
}
