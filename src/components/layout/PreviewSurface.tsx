import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowSyncRegular, LockClosedRegular, WindowRegular } from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import { previewApi } from '../../services/previewApi';
import { createCursorSurface } from '../../cursor/surface';
import type { DisplayFrame } from '../../hooks/usePreviewFeed';
import type { PreviewInput } from '../../types/workbench';

const keys = new Set([
    'Enter',
    'Delete',
    'Backspace',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End',
    'Escape',
    'Tab',
]);

// Map only the visible picture, excluding letterbox margins. Both the outgoing
// coordinates and the driver are scoped to the frame's original document.
function point(img: HTMLImageElement | null, x: number, y: number) {
    if (!img?.naturalWidth || !img.naturalHeight) return;
    const box = img.getBoundingClientRect();
    const scale = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
    if (!scale) return;
    const rx = (x - box.left - box.width / 2) / (scale * img.naturalWidth) + 0.5;
    const ry = (y - box.top - box.height / 2) / (scale * img.naturalHeight) + 0.5;
    if (rx >= 0 && rx <= 1 && ry >= 0 && ry <= 1) return { x: rx, y: ry };
}

export function PreviewSurface({
    frame,
    sensitive,
    label,
    enlarged,
    actualSize,
    onResolution,
}: {
    frame?: DisplayFrame;
    sensitive: boolean;
    label: string;
    enlarged?: boolean;
    actualSize?: { width: number; height: number };
    onResolution?: (width: number, height: number) => void;
}) {
    const { t } = useI18n();
    const image = useRef<HTMLImageElement>(null);
    const cursor = useRef<HTMLSpanElement>(null);
    const typing = useRef<HTMLTextAreaElement>(null);
    const [failed, setFailed] = useState(false);
    const control = Boolean(frame?.controlled && frame.state === 'live' && frame.src && !sensitive);
    const pending = useRef(0);
    const { watchId, profileId, generation, inputEpoch } = frame ?? {};
    const canPoint = Boolean(frame?.src && !sensitive && !control && frame.state !== 'private');

    // Keep one animation clock across JPEG replacements. Release it on every
    // change of document, viewer, sensitive state or manual control lease.
    useLayoutEffect(() => {
        if (!canPoint || !cursor.current || !image.current) return;
        const display = createCursorSurface(cursor.current, image.current, !enlarged);
        const unsubscribe = previewApi.desktop()?.onPointer?.((sample) => {
            if (
                sample.watchId === watchId &&
                sample.profileId === profileId &&
                sample.generation === generation &&
                sample.inputEpoch === inputEpoch
            ) {
                display.push(sample.points);
            }
        });
        return () => {
            unsubscribe?.();
            display.dispose();
        };
    }, [canPoint, enlarged, watchId, profileId, generation, inputEpoch]);

    useEffect(() => {
        if (control) typing.current?.focus({ preventScroll: true });
        setFailed(false);
    }, [control, frame?.generation, frame?.inputEpoch]);

    // A wheel forwarded to the controlled page must not also pan the 1:1 viewer.
    useEffect(() => {
        const target = typing.current;
        if (!target || !actualSize) return;
        const preventPan = (event: WheelEvent) => {
            if (!event.ctrlKey) event.preventDefault();
        };
        target.addEventListener('wheel', preventPan, { passive: false });
        return () => target.removeEventListener('wheel', preventPan);
    }, [control, actualSize, frame?.generation, frame?.inputEpoch]);

    const send = (input: PreviewInput) => {
        if (!control || !frame) return;
        const revision = ++pending.current;
        void previewApi.send(frame, 'input', input).then((ok) => {
            if (revision === pending.current) setFailed(!ok);
        });
    };

    if (sensitive || frame?.state === 'private') {
        return (
            <span className="cb-preview-placeholder cb-preview-private">
                <LockClosedRegular />
                {t('敏感页面已隐藏', 'Sensitive page hidden')}
            </span>
        );
    }
    if (!frame?.src) {
        const offline = frame?.state === 'offline';
        const unavailable = frame?.state === 'unavailable';
        return (
            <span className="cb-preview-placeholder">
                {offline || unavailable ? <WindowRegular /> : <ArrowSyncRegular />}
                {offline
                    ? t('连接不可用', 'Connection unavailable')
                    : unavailable
                      ? t('当前标签暂不可预览', 'Selected tab unavailable')
                      : t('正在连接', 'Connecting')}
            </span>
        );
    }
    return (
        <span
            className="cb-preview-surface"
            data-controlled={control}
            style={
                actualSize && {
                    width: actualSize.width / window.devicePixelRatio,
                    height: actualSize.height / window.devicePixelRatio,
                }
            }
        >
            <img
                ref={image}
                src={frame.src}
                alt={label}
                draggable={false}
                onLoad={({ currentTarget: img }) =>
                    onResolution?.(img.naturalWidth, img.naturalHeight)
                }
            />
            {canPoint && <span aria-hidden="true" ref={cursor} />}
            {enlarged && control && (
                <textarea
                    key={frame.generation + ':' + frame.inputEpoch}
                    ref={typing}
                    className="cb-preview-input"
                    aria-label={t(
                        '接管网页。按 Shift + Tab 返回工具栏',
                        'Control page. Shift + Tab returns to toolbar',
                    )}
                    autoComplete="off"
                    spellCheck={false}
                    autoCapitalize="none"
                    onClick={(event) => {
                        const at = point(image.current, event.clientX, event.clientY);
                        if (at) send({ kind: 'click', ...at });
                    }}
                    onWheel={(event) => {
                        if (event.ctrlKey) return;
                        const at = point(image.current, event.clientX, event.clientY);
                        const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 480 : 1;
                        const delta = (v: number) => Math.max(-4096, Math.min(4096, v * factor));
                        if (at)
                            send({
                                kind: 'wheel',
                                ...at,
                                deltaX: delta(event.deltaX),
                                deltaY: delta(event.deltaY),
                            });
                    }}
                    onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                        if (event.key === 'Tab' && event.shiftKey) return;
                        if (
                            keys.has(event.key) &&
                            !event.ctrlKey &&
                            !event.altKey &&
                            !event.metaKey
                        ) {
                            event.preventDefault();
                            event.stopPropagation();
                            send({ kind: 'key', key: event.key });
                        }
                    }}
                    onInput={(event) => {
                        if ((event.nativeEvent as InputEvent).isComposing) return;
                        const text = event.currentTarget.value;
                        event.currentTarget.value = '';
                        if (text) send({ kind: 'text', text });
                    }}
                    onCompositionEnd={(event) => {
                        event.currentTarget.value = '';
                        if (event.data) send({ kind: 'text', text: event.data });
                    }}
                    onBlur={(event) => {
                        event.currentTarget.value = '';
                    }}
                    onDrop={(event) => event.preventDefault()}
                    onPaste={(event) => event.preventDefault()}
                />
            )}
            {control && failed && (
                <span className="cb-input-error" role="alert">
                    {t('输入未确认，请核对原窗口', 'Input unconfirmed. Check original window.')}
                </span>
            )}
        </span>
    );
}
