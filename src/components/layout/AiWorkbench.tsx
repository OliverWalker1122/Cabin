import { useEffect, useState } from 'react';
import { Badge, Button } from '@fluentui/react-components';
import {
    ClockRegular,
    DismissRegular,
    PanelRightContractRegular,
    PlugConnectedRegular,
    PlugDisconnectedRegular,
    ShieldCheckmarkRegular,
    ShieldTaskRegular,
} from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import { useNotification } from '../../contexts/NotificationContext';
import type { ChromeEnvironment } from '../../types';
import type { useWorkspaceActivity } from '../../hooks/useWorkspaceActivity';
import { environmentApi } from '../../services';
import { clientLabel } from '../../utils/assistanceStatus';
import PreviewGrid from './PreviewGrid';
import './aiWorkbench.css';

type Props = ReturnType<typeof useWorkspaceActivity> & {
    profiles: ChromeEnvironment[];
    onClose: () => void;
    assistanceHost: (host: HTMLDivElement | null) => void;
    onSessions: () => void;
    onLogs: () => void;
};

export default function AiWorkbench({
    profiles,
    sessions,
    approval,
    requests,
    events,
    onClose,
    assistanceHost,
    onSessions,
    onLogs,
}: Props) {
    const { t, locale } = useI18n();
    const { showNotification } = useNotification();
    const [zoom, setZoom] = useState<string>();
    const byId = new Map(profiles.map((p) => [p.id, p]));
    const clients = new Set(sessions.map((s) => s.profileId));
    const running = profiles
        .filter((p) => p.isRunning)
        .sort((a, b) => Number(clients.has(b.id)) - Number(clients.has(a.id)));
    const selected = running.find((p) => p.id === zoom);
    useEffect(() => {
        if (zoom && !selected) setZoom(undefined);
    }, [zoom, selected]);
    const labels: Record<string, string> = {
        connected: t('已连接', 'Connected'),
        disconnected: t('已断开', 'Disconnected'),
        'assistance.requested': t('收到协助申请', 'Assistance requested'),
        'assistance.expired': t('申请已过期', 'Request expired'),
        'assistance.approved': t('已确认填写', 'Fill approved'),
        'assistance.unconfirmed': t('填写结果待核对', 'Check fill result'),
        'assistance.filled': t('已填写，未提交', 'Filled, not submitted'),
        'assistance.resumed_after_fill': t('已自动交还 Agent', 'Agent access restored'),
        'assistance.field_filled': t('已填写一项', 'Field filled'),
        'assistance.field_cancelled': t('已停止逐项填写', 'Stopped focused fill'),
        'assistance.declined': t('申请已拒绝', 'Request declined'),
        'assistance.released': t('已恢复访问', 'Access restored'),
        'assistance.user_done': t('本人已处理', 'Handoff complete'),
    };
    const locate = async (id: string) => {
        if (!(await environmentApi.focusWindow(id).catch(() => false))) {
            showNotification(
                'error',
                t('请手动切换到原窗口。', 'Switch to the original browser window manually.'),
            );
        }
    };
    const previews = (
        <PreviewGrid
            running={running}
            sessions={sessions}
            requests={requests}
            selected={selected}
            select={setZoom}
            onLocate={locate}
            onClose={onClose}
        />
    );
    return (
        <aside
            id="ai-workbench"
            className="cb-dock"
            data-expanded={!!selected}
            aria-label={t('AI 工作台', 'AI workbench')}
        >
            <h2 className="cb-dock-head">
                <button
                    id="ai-workbench-toggle"
                    type="button"
                    className="cb-flex cb-dock-toggle"
                    aria-expanded="true"
                    aria-controls="ai-workbench-body"
                    aria-label={t('关闭工作台', 'Close workbench')}
                    title={t('收起 AI 工作台', 'Collapse AI workbench')}
                    onClick={onClose}
                    onKeyDown={(event) => {
                        if (event.key === 'Escape') onClose();
                    }}
                >
                    <PanelRightContractRegular />
                    {t('AI 工作台', 'AI workbench')}
                    <Badge
                        color={sessions.length ? 'brand' : 'subtle'}
                        appearance="tint"
                        shape="rounded"
                    >
                        {sessions.length} {t('个连接', 'connected')}
                    </Badge>
                    <span className="cb-spacer" />
                    <DismissRegular />
                </button>
            </h2>
            <div id="ai-workbench-body" className="cb-dock-body">
                {previews}
                {approval && (
                    <div className="cb-request">
                        <div className="cb-flex">
                            <ShieldTaskRegular />
                            <strong>{t('等待本机授权', 'Local approval pending')}</strong>
                            <div className="cb-spacer" />
                            {clientLabel(approval.client)}
                        </div>
                        <p>
                            {t(
                                '请在授权窗口核对项目和允许访问的环境。',
                                'Check the project and allowed profiles in the approval dialog.',
                            )}
                        </p>
                    </div>
                )}
                <div ref={assistanceHost} className="cb-assistance-host" />
                <section>
                    <header className="cb-flex cb-section-head">
                        <strong>{t('最近活动', 'Recent activity')}</strong>
                        <div className="cb-spacer" />
                        <Button appearance="transparent" size="small" onClick={onLogs}>
                            {t('查看日志', 'View logs')}
                        </Button>
                    </header>
                    {!events.length && (
                        <div className="cb-muted">
                            {t(
                                'AI 连接环境或发起协助时，活动会显示在这里。',
                                'Agent connections and assistance requests will appear here.',
                            )}
                        </div>
                    )}
                    <ol className="cb-events">
                        {events.slice(0, 6).map(({ kind, profileId, at, client }, i) => (
                            <li key={i + '-' + at}>
                                <span className="cb-event-icon">
                                    {kind === 'connected' ? (
                                        <PlugConnectedRegular />
                                    ) : kind === 'disconnected' ? (
                                        <PlugDisconnectedRegular />
                                    ) : (
                                        <ClockRegular />
                                    )}
                                </span>
                                <div>
                                    <strong>
                                        {client && clientLabel(client) + ' · '}
                                        {labels[kind] ?? t('协助状态已变更', 'Handoff updated')}
                                    </strong>
                                    <div className="cb-clip">
                                        {byId.get(profileId)?.name ||
                                            t('原环境', 'Original profile')}
                                    </div>
                                </div>
                                <time>
                                    {new Date(at).toLocaleTimeString(locale, {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                        hour12: false,
                                    })}
                                </time>
                            </li>
                        ))}
                    </ol>
                </section>
            </div>
            <footer className="cb-flex cb-dock-foot">
                <ShieldCheckmarkRegular />
                {t('仅在本机预览', 'Local preview only')}
                <span className="cb-spacer" />
                <Button
                    icon={<PlugConnectedRegular />}
                    size="small"
                    appearance="transparent"
                    onClick={onSessions}
                >
                    {t('管理会话', 'Manage sessions')}
                </Button>
            </footer>
        </aside>
    );
}
