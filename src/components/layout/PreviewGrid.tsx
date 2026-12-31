import { useEffect, useState } from 'react';
import { Button } from '@fluentui/react-components';
import {
    ArrowLeftRegular,
    ArrowSyncRegular,
    ChevronLeftRegular,
    ChevronRightRegular,
    CursorClickRegular,
    DismissRegular,
    GridRegular,
    LockOpenRegular,
    OpenRegular,
    PauseRegular,
    PlayRegular,
} from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import type { ChromeEnvironment, AutomationSession } from '../../types';
import type { AssistanceRequest } from '../../types/vault';
import type { PreviewAction, PreviewScope } from '../../types/workbench';
import { previewApi } from '../../services/previewApi';
import { clientLabel } from '../../utils/assistanceStatus';
import { usePreviewFeed } from '../../hooks/usePreviewFeed';
import { ConfirmAction } from '../common/ConfirmAction';
import { PreviewSurface } from './PreviewSurface';

type Props = {
    running: ChromeEnvironment[];
    sessions: AutomationSession[];
    requests: AssistanceRequest[];
    selected?: ChromeEnvironment;
    select: (id?: string) => void;
    onLocate: (id: string) => void;
    onClose: () => void;
};

type Confirmation = { frame: PreviewScope; action: 'claim' | 'resume' };

function BackgroundTime({ at }: { at?: number }) {
    const { t } = useI18n();
    if (!at) return null;
    const time = new Date(at).toTimeString().slice(0, 8);
    return (
        <span
            className="cb-background-time"
            title={t('后台预览，上次更新于 ' + time, 'Background preview updated at ' + time)}
        >
            {t('后台', 'Background')} · {time}
        </span>
    );
}

export default function PreviewGrid({
    running,
    sessions,
    requests,
    selected,
    select,
    onLocate,
    onClose,
}: Props) {
    const { t } = useI18n();
    const [index, setIndex] = useState(0);
    const pages = Math.max(1, Math.ceil(running.length / 4));
    const page = Math.min(index, pages - 1);
    const profiles = selected ? [selected] : running.slice(page * 4, page * 4 + 4);
    const { frames, paused, setPaused } = usePreviewFeed(
        profiles.map((p) => p.id),
        !!selected,
    );
    const [confirm, setConfirm] = useState<Confirmation | null>(null);
    const [error, setError] = useState('');
    const [picture, setPicture] = useState<{ width: number; height: number }>();
    const [actualPixels, setActualPixels] = useState(false);
    const current = selected && frames.get(selected.id);
    const request = selected && requests.find((item) => item.profileId === selected.id);
    const sensitive = !!request && request.reason !== 'blocked';
    const action = async (frame: PreviewScope, kind: PreviewAction) => {
        setConfirm(null);
        setError('');
        const ok = await previewApi.send(frame, kind);
        if (!ok)
            setError(
                t(
                    '页面或权限已变化，请核对原窗口。',
                    'Page or permissions changed. Check the original window.',
                ),
            );
    };
    useEffect(() => {
        setConfirm(null);
        setError('');
        setPicture(undefined);
        setActualPixels(false);
    }, [selected?.id, sensitive, paused]);

    if (selected) {
        const controlling = current?.controlled;
        const concealed = sensitive || current?.state === 'private';
        const viewable = current?.src && !concealed && !paused;
        const pixelLabel = actualPixels
            ? t('适应窗口', 'Fit to window')
            : t('按原始像素查看', 'View at actual pixels');
        return (
            <section className="cb-viewer" aria-label={t('窗口预览', 'Window preview')}>
                <header className="cb-flex cb-viewer-tools">
                    <Button
                        appearance="subtle"
                        icon={<ArrowLeftRegular />}
                        onClick={() => select()}
                    >
                        {t('返回工作台', 'Back to workbench')}
                    </Button>
                    <strong className="cb-clip" title={selected.name}>
                        {selected.name}
                    </strong>
                    {viewable && current?.state === 'background' && (
                        <BackgroundTime at={current.capturedAt} />
                    )}
                    {viewable && picture && (
                        <div className="cb-flex cb-resolution">
                            <span>
                                {picture.width} × {picture.height}
                            </span>
                            <Button
                                size="small"
                                appearance={actualPixels ? 'primary' : 'secondary'}
                                aria-label={pixelLabel}
                                title={pixelLabel}
                                aria-pressed={actualPixels}
                                onClick={() => setActualPixels((value) => !value)}
                            >
                                1:1
                            </Button>
                        </div>
                    )}
                    {requests.length > 0 && (
                        <span role="status">
                            <Button
                                size="small"
                                className="cb-pending-link"
                                onClick={() => select()}
                            >
                                {request
                                    ? t('本窗口待处理', 'Action needed here')
                                    : t(
                                          requests.length + ' 项待处理',
                                          requests.length + ' pending',
                                      )}
                            </Button>
                        </span>
                    )}
                    <div className="cb-spacer" />
                    <Button icon={<OpenRegular />} onClick={() => onLocate(selected.id)}>
                        {t('定位原窗口', 'Show window')}
                    </Button>
                    {paused ? (
                        <Button icon={<PlayRegular />} onClick={() => setPaused(false)}>
                            {t('恢复预览', 'Resume preview')}
                        </Button>
                    ) : (
                        current &&
                        (controlling ? (
                            <Button
                                appearance="primary"
                                onClick={() => void action(current, 'release')}
                            >
                                {t('结束接管', 'Release control')}
                            </Button>
                        ) : concealed ? (
                            <Button
                                disabled={!!request}
                                icon={<LockOpenRegular />}
                                onClick={() => setConfirm({ frame: current, action: 'resume' })}
                            >
                                {t('恢复预览', 'Resume preview')}
                            </Button>
                        ) : current.state === 'offline' ? (
                            <Button
                                icon={<ArrowSyncRegular />}
                                onClick={() => void action(current, 'retry')}
                            >
                                {t('重新连接', 'Reconnect')}
                            </Button>
                        ) : (
                            <Button
                                icon={<CursorClickRegular />}
                                appearance="primary"
                                disabled={!current.src || current.state !== 'live' || !!request}
                                onClick={() => setConfirm({ frame: current, action: 'claim' })}
                            >
                                {t('人工接管', 'Take control')}
                            </Button>
                        ))
                    )}
                    <Button
                        appearance="subtle"
                        icon={<DismissRegular />}
                        aria-label={t('关闭工作台', 'Close workbench')}
                        onClick={onClose}
                    />
                </header>
                <div className="cb-viewer-stage">
                    {paused ? (
                        <div className="cb-preview-placeholder">
                            <PauseRegular />
                            {t('已暂停预览', 'Preview paused')}
                        </div>
                    ) : (
                        <PreviewSurface
                            enlarged
                            frame={current}
                            sensitive={sensitive}
                            label={selected.name}
                            actualSize={actualPixels ? picture : undefined}
                            onResolution={(width, height) => {
                                if (width !== picture?.width || height !== picture?.height) {
                                    setPicture({ width, height });
                                }
                            }}
                        />
                    )}
                </div>
                <div className="cb-viewer-note" role="status">
                    {error ||
                        (concealed
                            ? t(
                                  '请在原窗口完成操作并离开敏感页面。恢复预览需单独确认。',
                                  'Finish in the original window and leave the sensitive page before resuming preview.',
                              )
                            : request
                              ? t(
                                    'Agent 正在等待你处理。请定位原窗口，处理后返回工作台确认。',
                                    'An agent needs help. Open the original window, then confirm in the workbench.',
                                )
                              : controlling
                                ? t(
                                      '正在接管 · 本环境的 AI 连接已暂停。可点击、滚动和输入。返回工作台会结束接管，Agent 可重新连接。',
                                      'Manual control · Agent access paused. Click, scroll or type. Going back releases control and allows agents to reconnect.',
                                  )
                                : current?.state === 'background'
                                  ? t(
                                        '后台画面自动更新，AI 可继续操作。需要接管时，请先定位原窗口。',
                                        'Background preview updates automatically. Agents can keep working. Show the window to take control.',
                                    )
                                  : current?.state === 'unavailable'
                                    ? t(
                                          '无法确认当前网页。请定位原窗口，检查选中的标签是否为普通网页。',
                                          'Cannot verify the selected page. Show the window and check the active tab.',
                                      )
                                    : t(
                                          '仅预览 · 网页操作仍由原窗口或已连接的 Agent 完成。',
                                          'View only · The original window and connected agents remain active.',
                                      ))}
                </div>
                {confirm &&
                    confirm.frame.inputEpoch === current?.inputEpoch &&
                    confirm.frame.generation === current?.generation && (
                        <ConfirmAction
                            title={
                                confirm.action === 'claim'
                                    ? t('接管此环境？', 'Take control of this profile?')
                                    : t('已离开敏感页面？', 'Have you left the sensitive page?')
                            }
                            action={
                                confirm.action === 'claim'
                                    ? t('确认接管', 'Take control')
                                    : t('恢复预览', 'Resume preview')
                            }
                            onCancel={() => setConfirm(null)}
                            onConfirm={() => void action(confirm.frame, confirm.action)}
                        >
                            <strong>{selected.name}</strong>
                            <p>
                                {confirm.action === 'claim'
                                    ? t(
                                          '将断开这个环境当前的自动化连接。你的点击和输入会直接作用于网页。结束接管后，Agent 可以重新连接。',
                                          'This disconnects automation in this profile. Your clicks and typing will affect the live page. Agents can reconnect after release.',
                                      )
                                    : t(
                                          '请先确认原网页已不再显示卡片、密码或其他隐私信息。恢复后工作台将显示实时画面。',
                                          'Check that the page no longer shows card details, passwords or other private information. The workbench will resume live viewing.',
                                      )}
                            </p>
                        </ConfirmAction>
                    )}
            </section>
        );
    }

    return (
        <section className="cb-grid-section">
            <header className="cb-flex cb-section-head">
                <strong>{t('窗口预览', 'Live windows')}</strong>
                <span>
                    {running.length} {t('个运行中', 'running')}
                </span>
                <div className="cb-spacer" />
                {pages > 1 && (
                    <>
                        <Button
                            size="small"
                            appearance="subtle"
                            icon={<ChevronLeftRegular />}
                            disabled={!page}
                            aria-label={t('上一组', 'Previous windows')}
                            onClick={() => setIndex(page - 1)}
                        />
                        <span>
                            {page + 1}/{pages}
                        </span>
                        <Button
                            size="small"
                            appearance="subtle"
                            icon={<ChevronRightRegular />}
                            disabled={page === pages - 1}
                            aria-label={t('下一组', 'Next windows')}
                            onClick={() => setIndex(page + 1)}
                        />
                    </>
                )}
                {!!running.length && (
                    <Button
                        size="small"
                        appearance="subtle"
                        icon={paused ? <PlayRegular /> : <PauseRegular />}
                        title={
                            paused
                                ? t('恢复预览', 'Resume preview')
                                : t('暂停预览', 'Pause preview')
                        }
                        aria-label={
                            paused
                                ? t('恢复预览', 'Resume preview')
                                : t('暂停预览', 'Pause preview')
                        }
                        onClick={() => setPaused(!paused)}
                    />
                )}
            </header>
            {running.length === 0 || paused ? (
                <div className="cb-empty-view">
                    {paused ? <PauseRegular /> : <GridRegular />}
                    <strong>
                        {paused
                            ? t('预览已暂停', 'Preview paused')
                            : t('还没有运行中的环境', 'No profiles running')}
                    </strong>
                    {paused ? (
                        <Button
                            size="small"
                            icon={<PlayRegular />}
                            onClick={() => setPaused(false)}
                        >
                            {t('恢复预览', 'Resume preview')}
                        </Button>
                    ) : (
                        <span>
                            {t(
                                '启动环境后，可在此查看网页并接管。',
                                'Start a profile to preview a page or take control.',
                            )}
                        </span>
                    )}
                </div>
            ) : (
                <div className="cb-tile-grid" data-single={profiles.length === 1}>
                    {profiles.map((profile) => {
                        const item = requests.find((r) => r.profileId === profile.id);
                        const session = sessions.find((s) => s.profileId === profile.id);
                        const frame = frames.get(profile.id);
                        const hidden = !!item && item.reason !== 'blocked';
                        return (
                            <button
                                key={profile.id}
                                className="cb-tile"
                                type="button"
                                data-preview-state={
                                    hidden ? 'private' : (frame?.state ?? 'connecting')
                                }
                                data-active={!!session}
                                title={profile.name}
                                aria-label={t('查看窗口 ', 'View window ') + profile.name}
                                onClick={() => select(profile.id)}
                            >
                                <span className="cb-tile-top cb-flex">
                                    <i />
                                    <strong className="cb-clip">{profile.name}</strong>
                                    <span className="cb-spacer" />
                                    <span className="cb-clip">
                                        {item
                                            ? t('待处理', 'Pending')
                                            : session
                                              ? clientLabel(session.client)
                                              : t('空闲', 'Idle')}
                                    </span>
                                </span>
                                <span className="cb-tile-image">
                                    <PreviewSurface
                                        frame={frame}
                                        sensitive={hidden}
                                        label={profile.name}
                                    />
                                    {!hidden && frame?.state === 'background' && frame.src && (
                                        <BackgroundTime at={frame.capturedAt} />
                                    )}
                                </span>
                            </button>
                        );
                    })}
                </div>
            )}
        </section>
    );
}
