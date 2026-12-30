import { useEffect, useState } from 'react';
import { Badge, Button, Switch, makeStyles, tokens } from '@fluentui/react-components';
import { Copy20Regular, Checkmark20Regular } from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import { automationApi } from '../../services';
import { useEnvironment } from '../../contexts/EnvironmentContext';
import type { CliAccessState, AutomationStatus } from '../../types';
import { ConsentButton, ConsentDialog } from '../common/ConsentDialog';

const useStyles = makeStyles({
    card: {
        backgroundColor: 'var(--glass-card)',
        border: '1px solid var(--glass-border)',
        borderRadius: tokens.borderRadiusLarge,
        padding: '18px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
    },
    row: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '12px' },
    grow: { flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' },
    title: { margin: 0, fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold },
    muted: {
        color: tokens.colorNeutralForeground2,
        lineHeight: tokens.lineHeightBase400,
        margin: 0,
    },
    code: {
        backgroundColor: tokens.colorNeutralBackground3,
        borderRadius: tokens.borderRadiusMedium,
        padding: '12px 14px',
        fontFamily: tokens.fontFamilyMonospace,
        overflowWrap: 'anywhere',
        userSelect: 'text',
        fontSize: tokens.fontSizeBase300,
    },
    grant: { borderTop: '1px solid var(--glass-border)', paddingTop: '12px' },
});
const names: Record<string, string> = {
    pi: 'Pi',
    codex: 'Codex',
    claude: 'Claude Code',
    other: 'CLI',
};

export default function CliAccessPanel() {
    const { t } = useI18n();
    const styles = useStyles();
    const { state } = useEnvironment();
    const [status, setStatus] = useState<AutomationStatus | null>(null);
    const [info, setInfo] = useState<CliAccessState | null>(null);
    const [busy, setBusy] = useState(false);
    const [copied, setCopied] = useState(false);
    const [error, setError] = useState('');
    const [pending, setPending] = useState<CliAccessState['grants'][number] | null>(null);
    useEffect(() => {
        let version = 0;
        const refresh = async () => {
            const request = ++version;
            const [next, access] = await Promise.all([
                automationApi.getStatus().catch(() => null),
                automationApi.cliAccess().catch(() => null),
            ]);
            if (request === version) {
                setStatus(next);
                setInfo(access);
            }
        };
        const off = automationApi.onStateChanged(() => void refresh());
        const unsubscribe = automationApi.onCliAccess(() => void refresh());
        void refresh();
        return () => {
            version++;
            off();
            unsubscribe();
        };
    }, []);
    const toggle = async (enabled: boolean) => {
        setBusy(true);
        setError('');
        try {
            setStatus(await automationApi.updateConfig({ enabled }));
        } catch {
            setError(
                t('服务设置失败，请查看高级设置。', 'Check advanced settings for service errors.'),
            );
        } finally {
            setBusy(false);
        }
    };
    const copy = async () => {
        if (!info?.command) return;
        setError('');
        try {
            await navigator.clipboard.writeText(info.command);
            setCopied(true);
        } catch {
            setError(t('请选中命令手动复制。', 'Select the command and copy it manually.'));
        }
    };
    const revoke = async () => {
        if (!pending) return;
        setBusy(true);
        setError('');
        const id = pending.id;
        setPending(null);
        const ok = await automationApi.revokeCli(id).catch(() => false);
        if (!ok)
            setError(
                t(
                    '撤销未完成，请检查授权列表和系统密钥库。',
                    'Check the grant list and your system keychain.',
                ),
            );
        setInfo(await automationApi.cliAccess().catch(() => null));
        setBusy(false);
    };
    const ready = status?.running && info?.ready;
    return (
        <>
            <div data-testid="cli-access-panel" className={styles.card}>
                <div className={styles.row}>
                    <div className={styles.grow}>
                        <h2 className={styles.title}>
                            {t('允许本机 AI 接入', 'Allow local AI access')}
                        </h2>
                        <p className={styles.muted}>
                            {t(
                                '首次使用时在 Cabin 确认访问范围。填卡仍需单独确认。',
                                'Approve access in Cabin on first use. Cards require separate confirmation.',
                            )}
                        </p>
                    </div>
                    <Badge color={ready ? 'success' : 'subtle'} appearance="tint">
                        {ready
                            ? t('已就绪', 'Ready')
                            : status?.enabled
                              ? t('暂不可用', 'Unavailable')
                              : t('已关闭', 'Off')}
                    </Badge>
                    <Switch
                        aria-label={t('允许本机 AI 接入', 'Allow local AI access')}
                        checked={!!status?.enabled}
                        disabled={!status || busy}
                        onChange={(_, d) => void toggle(d.checked)}
                    />
                </div>
                {status?.enabled && !ready && (
                    <p role="status">
                        {t(
                            '请在高级设置检查本地服务，确认当前账号可写入用户目录。',
                            'Check the service in Advanced and allow access to your home folder.',
                        )}
                    </p>
                )}
            </div>
            <div className={styles.card}>
                <div className={styles.row}>
                    <h2 className={styles.title + ' ' + styles.grow}>
                        {t('安装 Cabin Skill', 'Install the Cabin Skill')}
                    </h2>
                    <Button
                        appearance="primary"
                        icon={copied ? <Checkmark20Regular /> : <Copy20Regular />}
                        disabled={!info?.command}
                        onClick={() => void copy()}
                    >
                        {copied ? t('已复制', 'Copied') : t('复制安装命令', 'Copy install command')}
                    </Button>
                </div>
                <code className={styles.code} data-testid="cli-install-command">
                    {info?.command || t('安装命令暂不可用', 'Install command unavailable')}
                </code>
                <p className={styles.muted}>
                    {t(
                        '在本机终端运行，选择 Pi、Codex 或 Claude Code。Skill 来自此安装目录，命令不含密钥。首次运行 npx 可能提示下载 skills 工具。',
                        'Run in a local terminal and choose Pi, Codex or Claude Code. The skill comes from this installation. No key is included. On first use npx may offer to download the skills tool.',
                    )}
                </p>
                <p className={styles.muted}>
                    {t(
                        '重新加载 Skill 后，试着说「用 Cabin 打开我的工作环境」。',
                        'Reload skills, then try “Use Cabin to open my Work profile.”',
                    )}
                </p>
            </div>
            <div className={styles.card}>
                <h2 className={styles.title}>{t('本机授权', 'Local permissions')}</h2>
                {info?.unavailable ? (
                    <p role="alert">
                        {t(
                            '无法读取授权，请检查系统密钥库。',
                            'Permissions unavailable. Check your system keychain.',
                        )}
                    </p>
                ) : !info?.grants.length ? (
                    <p className={styles.muted}>
                        {t('还没有已授权的项目。', 'No projects have been authorized yet.')}
                    </p>
                ) : (
                    info.grants.map((g) => (
                        <div key={g.id} className={styles.row + ' ' + styles.grant}>
                            <div className={styles.grow}>
                                <strong>
                                    {names[g.client]} ·{' '}
                                    {g.scope === '*'
                                        ? t('所有环境', 'All profiles')
                                        : g.scope === 'list'
                                          ? t('仅查看列表', 'Listing only')
                                          : state.environments.find((p) => p.id === g.scope)
                                                ?.name || g.scope}
                                </strong>
                                <p className={styles.muted}>{g.project}</p>
                            </div>
                            <Badge appearance="outline">
                                {g.remember
                                    ? t('长期', 'Remembered')
                                    : t('本次服务运行期间', 'Until service stops')}
                            </Badge>
                            <Button disabled={busy} onClick={() => setPending(g)}>
                                {t('撤销授权', 'Revoke')}
                            </Button>
                        </div>
                    ))
                )}
            </div>
            {error && <div role="alert">{error}</div>}
            {pending && (
                <ConsentDialog
                    kind="access"
                    title={t('撤销此授权？', 'Revoke this permission?')}
                    subtitle={
                        names[pending.client] +
                        ' · ' +
                        (pending.scope === '*'
                            ? t('所有环境', 'All profiles')
                            : pending.scope === 'list'
                              ? t('仅查看列表', 'Listing only')
                              : state.environments.find((p) => p.id === pending.scope)?.name ||
                                pending.scope)
                    }
                    closeLabel={t('关闭', 'Close')}
                    busy={busy}
                    onClose={() => setPending(null)}
                    actions={
                        <>
                            <Button onClick={() => setPending(null)} disabled={busy}>
                                {t('取消', 'Cancel')}
                            </Button>
                            <ConsentButton disabled={busy} onClick={() => void revoke()}>
                                {t('撤销', 'Revoke')}
                            </ConsentButton>
                        </>
                    }
                >
                    <strong>
                        <bdi dir="ltr">{pending.project}</bdi>
                    </strong>
                    <p className={styles.muted}>
                        {t(
                            '相关连接将断开，浏览器保持运行。',
                            'Related connections will close. Browsers stay open.',
                        )}
                    </p>
                </ConsentDialog>
            )}
        </>
    );
}
