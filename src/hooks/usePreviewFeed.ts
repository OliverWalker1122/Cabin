import { useLayoutEffect, useState } from 'react';
import { subscribeIpcEvent } from '../services';
import { previewApi } from '../services/previewApi';
import type { PreviewFrame } from '../types/workbench';

export interface DisplayFrame extends Omit<PreviewFrame, 'jpeg'> {
    src?: string;
}

// Nothing persists. A stream belongs to an explicitly opened workbench, not to
// a profile record. Close before the next paint on tab change or unmount.
export function usePreviewFeed(ids: string[], enlarged: boolean) {
    const [frames, setFrames] = useState<Map<string, DisplayFrame>>(new Map());
    const [paused, setPaused] = useState(false);
    const key = JSON.stringify(ids);
    // Leaving the viewer must revoke control even if it was the only tile.
    useLayoutEffect(() => {
        const api = previewApi.desktop();
        const profiles: string[] = JSON.parse(key);
        const active = new Map<string, DisplayFrame>();
        let watchId = '';
        function stop() {
            const previous = watchId;
            watchId = '';
            for (const item of active.values()) {
                if (item.src) URL.revokeObjectURL(item.src);
            }
            active.clear();
            if (previous) void api?.stop(previous).catch(() => false);
        }
        function start() {
            if (!api || !profiles.length || document.hidden || paused || watchId) return;
            watchId = crypto.randomUUID();
            const current = watchId;
            void api
                .watch(current, profiles, enlarged)
                .catch(() => false)
                .then((ok) => {
                    if (!ok && watchId === current) setPaused(true);
                });
        }
        function synchronize() {
            if (document.hidden) {
                stop();
                setFrames(new Map());
            } else start();
        }
        const remove = api?.onFrame(({ jpeg, ...item }) => {
            if (!watchId || watchId !== item.watchId || !profiles.includes(item.profileId)) return;
            const last = active.get(item.profileId);
            if (last && last.seq >= item.seq) return;
            if (last?.src) URL.revokeObjectURL(last.src);
            const src =
                jpeg && (item.state === 'live' || item.state === 'background')
                    ? URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' }))
                    : undefined;
            active.set(item.profileId, { ...item, src });
            setFrames(new Map(active));
        });
        const suspended = subscribeIpcEvent('preview-closed', () => {
            stop();
            setFrames(new Map());
            setPaused(true);
        });
        setFrames(new Map());
        start();
        document.addEventListener('visibilitychange', synchronize);
        return () => {
            stop();
            remove?.();
            suspended();
            document.removeEventListener('visibilitychange', synchronize);
        };
    }, [key, paused, enlarged]);

    return { frames, paused, setPaused };
}
