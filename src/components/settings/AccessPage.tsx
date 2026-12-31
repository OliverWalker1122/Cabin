import { useEffect, useState } from 'react';
import {
    Badge,
    Button,
    Field,
    Select,
    Tab,
    TabList,
    makeStyles,
    tokens,
} from '@fluentui/react-components';
import {
    ArrowDownload20Regular,
    FolderOpen20Regular,
    PlugDisconnected20Regular,
} from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import { useEnvironment } from '../../contexts/EnvironmentContext';
import { automationApi } from '../../services';
import type { AutomationSession } from '../../types';
import AutomationSettingsPanel from './AutomationSettingsPanel';
import CliAccessPanel from './CliAccessPanel';
import { ConfirmAction } from '../common/ConfirmAction';

const useStyles = makeStyles({
    page: {
        flex: 1,
        minWidth: 0,
        overflowY: 'auto',
        padding: '20px 24px',
        '@media (max-width:820px)': { padding: '14px 16px' },
    },
    heading: {
        margin: 0,
        fontSize: tokens.fontSizeBase500,
        fontWeight: tokens.fontWeightSemibold,
        lineHeight: tokens.lineHeightBase500,
    },
    stack: {
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        maxWidth: '1050px',
        margin: '0 auto',
    },
    item: {
        border: '1px solid var(--glass-border)',
        backgroundColor: 'var(--glass-card)',
        padding: '16px 18px',
        borderRadius: tokens.borderRadiusLarge,
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
    },
    row: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
    grow: { flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' },
    muted: {
        margin: 0,
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase300,
    },
    title: { margin: 0, fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold },
    example: {
        backgroundColor: tokens.colorNeutralBackground3,
        padding: '10px',
        borderRadius: '6px',
        overflowWrap: 'anywhere',
        userSelect: 'text',
    },
});

export default function AccessPage({ initialSessions = false }: { initialSessions?: boolean }) {
    const { t } = useI18n();
    const { state } = useEnvironment();
    const styles = useStyles();
    const [section, setSection] = useState(initialSessions ? 'sessions' : 'connection');
    const [sessions, setSessions] = useState<AutomationSession[]>([]);
    const [client, setClient] = useState('codex');
    const [selected, setSelected] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [pending, setPending] = useState<AutomationSession | null>(null);
    const [offline, setOffline] = useState(false);
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        let disposed = false;
        let request = 0;
        async function refresh() {
            const id = ++request;
            try {
                const list = await automationApi.listSessions();
                if (!disposed && request === id) {
                    setSessions(list);
                    setOffline(false);
                }
            } catch {
                if (!disposed && id === request) setOffline(true);
            }
        }
        void refresh();
        const off = automationApi.onStateChanged(() => void refresh());
        const timer =
            section === 'sessions' ? window.setInterval(() => void refresh(), 4000) : undefined;
        return () => {
            disposed = true;
            off();
            window.clearInterval(timer);
        };
    }, [section, revision]);
    const configure = async (op: 'bind' | 'install') => {
        if (busy) return;
        setBusy(true);
        const outcome = await automationApi
            .configureProject(op, op === 'bind' ? selected : client)
            .catch(() => 'failed');
        setBusy(false);
        setNotice(
            outcome === 'ok'
                ? op === 'bind'
                    ? t('已绑定该项目。', 'Project bound.')
                    : t(
                          '已安装。重新打开客户端以发现 Skill。',
                          'Installed. Reopen the client to discover the skill.',
                      )
                : outcome === 'exists'
                  ? t(
                        '已保留原项目中的配置，请检查后再操作。',
                        'Existing project files were preserved. Check them before trying again.',
                    )
                  : outcome === 'cancelled'
                    ? ''
                    : t('配置失败，请检查文件夹权限。', 'Check folder permissions and try again.'),
        );
    };
    const disconnect = async () => {
        if (!pending) return;
        const ok = await automationApi
            .disconnectSession(pending.profileId, pending.sessionId)
            .catch(() => false);
        setPending(null);
        setNotice(
            ok
                ? t('会话已断开，浏览器保持运行。', 'Session disconnected. Browser still running.')
                : t(
                      '会话已变化，请检查当前列表。',
                      'The session changed. Review the refreshed list.',
                  ),
        );
        setRevision((v) => v + 1);
    };
    return (
        <section className={styles.page} aria-label={t('AI 接入', 'AI access')}>
            <div className={styles.stack}>
                <h1 className={styles.heading}>{t('AI 接入', 'AI access')}</h1>
                <TabList
                    selectedValue={section}
                    onTabSelect={(_, data) => {
                        setSection(String(data.value));
                        setNotice('');
                    }}
                >
                    <Tab value="connection">{t('快速接入', 'Get started')}</Tab>
                    <Tab value="clients">{t('项目设置', 'Projects')}</Tab>
                    <Tab value="sessions">
                        {t('会话', 'Sessions')} · {sessions.length}
                    </Tab>
                    <Tab value="advanced">{t('高级设置', 'Advanced')}</Tab>
                </TabList>
                {section === 'connection' && <CliAccessPanel />}
                {section === 'advanced' && (
                    <>
                        <p className={styles.muted}>
                            {t(
                                '供已有客户端和自定义脚本使用。使用 Cabin Skill 时可在「快速接入」中管理权限。',
                                'For existing clients and custom scripts. Cabin Skill users can manage access in Get started.',
                            )}
                        </p>
                        <AutomationSettingsPanel />
                    </>
                )}
                {section === 'clients' && (
                    <>
                        <div className={styles.item}>
                            <h2 className={styles.title}>
                                {t('离线安装项目 Skill', 'Install a project skill offline')}
                            </h2>
                            <p className={styles.muted}>
                                {t(
                                    '选择客户端和项目文件夹，安装说明和本机脚本。已有文件将保留。',
                                    'Choose a client and folder for the instructions and local script. Existing files are preserved.',
                                )}
                            </p>
                            <div className={styles.row}>
                                <Select
                                    aria-label={t('客户端', 'Client')}
                                    value={client}
                                    onChange={(_, d) => setClient(d.value)}
                                >
                                    <option value="codex">Codex · Pi</option>
                                    <option value="claude">Claude Code</option>
                                    <option value="other">
                                        {t('其他兼容客户端', 'Other compatible client')}
                                    </option>
                                </Select>
                                <Button
                                    disabled={busy}
                                    icon={<ArrowDownload20Regular />}
                                    onClick={() => void configure('install')}
                                >
                                    {t('选择项目并安装', 'Choose project and install')}
                                </Button>
                                <code>
                                    {client === 'codex'
                                        ? '.agents/'
                                        : client === 'claude'
                                          ? '.claude/'
                                          : ''}
                                    skills/cabin/SKILL.md
                                </code>
                            </div>
                        </div>
                        <div className={styles.item}>
                            <h2 className={styles.title}>
                                {t('固定项目使用的环境', 'Pin a profile to a project')}
                            </h2>
                            <p className={styles.muted}>
                                {t(
                                    '在项目根目录写入 .cabin-profile.json，仅包含版本和环境 ID。CLI 拒绝为已绑定项目换用其他身份。',
                                    'Save a version and profile ID in .cabin-profile.json. The CLI rejects a different profile in this project.',
                                )}
                            </p>
                            <div className={styles.row}>
                                <Field className={styles.grow}>
                                    <Select
                                        aria-label={t('指定环境', 'Pinned profile')}
                                        value={selected}
                                        onChange={(_, d) => setSelected(d.value)}
                                    >
                                        <option value="">
                                            {t('选择一个环境', 'Select a profile')}
                                        </option>
                                        {state.environments.map((p) => (
                                            <option key={p.id} value={p.id}>
                                                {p.name} · {p.id.slice(0, 8)}
                                            </option>
                                        ))}
                                    </Select>
                                </Field>
                                <Button
                                    disabled={!selected || busy}
                                    icon={<FolderOpen20Regular />}
                                    onClick={() => void configure('bind')}
                                >
                                    {t('选择项目并绑定', 'Choose project and bind')}
                                </Button>
                            </div>
                            <p className={styles.muted}>
                                {t(
                                    '仅当环境可互换且项目未绑定时，才从指定分组选择空闲环境。',
                                    'For interchangeable work in an unbound project, select an idle profile from a group.',
                                )}
                            </p>
                            <code className={styles.example}>cabin start --pool QA --json</code>
                        </div>
                        <div className={styles.item}>
                            <h2 className={styles.title}>
                                {t('Windows 与 WSL', 'Windows and WSL')}
                            </h2>
                            <p className={styles.muted}>
                                {t(
                                    '分别在客户端配置本地接入。WSL 镜像网络可使用回环地址，普通 NAT 下可从 WSL 调用 Windows 的 node.exe。保持只监听本机。',
                                    'Configure each client locally. With mirrored WSL networking use loopback. Under NAT, invoke Windows node.exe from WSL. Keep the listener on loopback.',
                                )}
                            </p>
                            <code className={styles.example}>cabin doctor --json</code>
                        </div>
                    </>
                )}
                {section === 'sessions' && (
                    <>
                        <p className={styles.muted}>
                            {t(
                                '显示正在控制浏览器的 CDP 连接。客户端标签仅供辨认。断开后客户端可重新连接。',
                                'Live CDP connections only. Client labels are hints. A disconnected client may reconnect.',
                            )}
                        </p>
                        {offline ? (
                            <p role="alert">
                                {t('会话列表暂不可用。', 'Session list unavailable.')}
                            </p>
                        ) : !sessions.length ? (
                            <div className={styles.item}>
                                {t('当前无浏览器连接。', 'No browser connections.')}
                            </div>
                        ) : (
                            sessions.map((s) => (
                                <div className={styles.item} key={s.profileId + s.sessionId}>
                                    <div className={styles.row}>
                                        <Badge appearance="tint" color="success">
                                            {s.client}
                                        </Badge>
                                        <div className={styles.grow}>
                                            <strong>{s.profileName || s.profileId}</strong>
                                            <div className={styles.muted}>
                                                {s.sessionId} · {Math.floor(s.connectedMs / 1000)} s
                                            </div>
                                        </div>
                                        <Button
                                            icon={<PlugDisconnected20Regular />}
                                            onClick={() => setPending(s)}
                                        >
                                            {t('断开', 'Disconnect')}
                                        </Button>
                                    </div>
                                </div>
                            ))
                        )}
                    </>
                )}
                {notice && <div role="status">{notice}</div>}
            </div>
            {pending && (
                <ConfirmAction
                    title={t('断开这次连接？', 'Disconnect this session?')}
                    action={t('断开', 'Disconnect')}
                    onCancel={() => setPending(null)}
                    onConfirm={() => void disconnect()}
                >
                    {pending.client} · {pending.profileName || pending.profileId} —{' '}
                    {t('仅结束这个连接。浏览器将继续运行。', 'The browser will remain open.')}
                </ConfirmAction>
            )}
        </section>
    );
}
