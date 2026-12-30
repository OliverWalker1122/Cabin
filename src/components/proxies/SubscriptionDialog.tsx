import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
    Badge,
    Button,
    Dialog,
    DialogActions,
    DialogBody,
    DialogContent,
    DialogSurface,
    DialogTitle,
    Field,
    Input,
    Select,
    makeStyles,
    tokens,
} from '@fluentui/react-components';
import { ArrowSync20Regular } from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import { proxyApi } from '../../services';
import type { ProxySubscription } from '../../types';

const useStyles = makeStyles({
    stack: { display: 'flex', flexDirection: 'column', gap: '12px', padding: '2px' },
    row: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' },
    grow: { flex: '1 1 150px', minWidth: 0, overflowWrap: 'anywhere' },
    muted: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2, margin: 0 },
    warning: { color: tokens.colorPaletteRedForeground1 },
    item: {
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        padding: '14px',
        backgroundColor: tokens.colorNeutralBackground2,
        borderRadius: '8px',
    },
});

interface Props {
    onFilter: (source: string) => void;
    onRefresh: () => void;
    source: string;
}

export default function SubscriptionDialog({ onFilter, onRefresh, source }: Props) {
    const { t } = useI18n();
    const styles = useStyles();
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [items, setItems] = useState<ProxySubscription[]>([]);
    const [error, setError] = useState('');
    const [editing, setEditing] = useState('');
    const [confirm, setConfirm] = useState('');
    const warnings = items.filter((s) => s.error || s.stale || s.pending).length;
    const refresh = useCallback(async () => {
        const result = await proxyApi.subscription('list').catch(() => null);
        if (result?.ok) setItems(result.items);
    }, []);
    useEffect(() => {
        void refresh();
        const timer = window.setInterval(() => void refresh(), open ? 5000 : 60000);
        return () => window.clearInterval(timer);
    }, [refresh, open]);
    const message = (code?: string) => {
        if (code === 'invalid_address')
            return t(
                '请输入 HTTPS 订阅链接，避免在地址中嵌入用户名或密码。',
                'Use an HTTPS subscription URL without an embedded username or password.',
            );
        if (code === 'invalid_input')
            return t('请使用唯一的简短订阅名称。', 'Use a short, unique name.');
        if (code === 'keychain') return t('请先解锁系统密钥库。', 'Unlock the system keychain.');
        if (code === 'invalid_nodes')
            return t(
                '节点校验失败。请检查订阅格式和 sing-box 核心。',
                'Invalid nodes. Check the feed format and sing-box installation.',
            );
        if (code === 'download_failed')
            return t(
                '下载失败。请检查地址、连接及订阅有效期。',
                'Download failed. Check the URL, connection and subscription expiry.',
            );
        if (code === 'busy') return t('正在更新，请稍候。', 'An update is in progress.');
        return t(
            '暂时无法更新，已保留原节点。',
            'Could not update. Previous nodes were preserved.',
        );
    };
    const run = async (op: string, data: Record<string, unknown>) => {
        if (busy) return false;
        setBusy(true);
        setError('');
        const result = await proxyApi.subscription(op, data).catch(() => null);
        setBusy(false);
        if (!result?.ok) {
            setError(message(result?.code));
            return false;
        }
        setItems(result.items);
        setEditing('');
        setConfirm('');
        if (source && !result.items.some((s) => s.id === source)) onFilter('');
        onRefresh();
        return true;
    };
    const submit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        const success = await run(editing ? 'update' : 'add', {
            id: editing,
            name: data.get('name'),
            url: data.get('url'),
            hours: Number(data.get('hours')),
        });
        if (success) form.reset();
    };
    const active = items.find((s) => s.id === editing);
    const close = () => {
        if (!busy) {
            setEditing('');
            setConfirm('');
            setOpen(false);
            setError('');
        }
    };
    return (
        <>
            <Button appearance="subtle" icon={<ArrowSync20Regular />} onClick={() => setOpen(true)}>
                {t('订阅', 'Subscriptions')}
                {warnings > 0 && (
                    <Badge size="small" color="warning">
                        {warnings}
                    </Badge>
                )}
            </Button>
            {source && (
                <Button size="small" onClick={() => onFilter('')}>
                    {items.find((s) => s.id === source)?.name || t('已筛选', 'Filtered')} ×
                </Button>
            )}
            {open && (
                <Dialog
                    open
                    onOpenChange={(_, d) => {
                        if (!d.open) close();
                    }}
                >
                    <DialogSurface>
                        <DialogBody>
                            <DialogTitle>{t('代理订阅', 'Proxy subscriptions')}</DialogTitle>
                            <DialogContent>
                                <div className={styles.stack}>
                                    <form
                                        key={editing}
                                        onSubmit={submit}
                                        autoComplete="off"
                                        className={styles.stack}
                                    >
                                        <div className={styles.row}>
                                            <Field
                                                label={t('订阅名称', 'Subscription name')}
                                                className={styles.grow}
                                                required
                                            >
                                                <Input
                                                    name="name"
                                                    required
                                                    defaultValue={active?.name}
                                                    readOnly={!!active}
                                                    maxLength={40}
                                                    placeholder="Studio"
                                                />
                                            </Field>
                                            <Field label={t('自动刷新', 'Refresh interval')}>
                                                <Select
                                                    name="hours"
                                                    defaultValue={String(active?.hours ?? 0)}
                                                >
                                                    <option value="0">
                                                        {t('仅手动', 'Manual only')}
                                                    </option>
                                                    {[1, 6, 12, 24, 168].map((h) => (
                                                        <option value={h} key={h}>
                                                            {h}
                                                            {t(' 小时', ' h')}
                                                        </option>
                                                    ))}
                                                </Select>
                                            </Field>
                                        </div>
                                        <Field
                                            label={t('HTTPS 订阅地址', 'HTTPS feed URL')}
                                            required={!editing}
                                        >
                                            <Input
                                                type="password"
                                                name="url"
                                                autoComplete="new-password"
                                                maxLength={4096}
                                                required={!editing}
                                                placeholder={
                                                    editing
                                                        ? t(
                                                              '留空保留原地址',
                                                              'Leave blank to keep the URL',
                                                          )
                                                        : 'https://…'
                                                }
                                            />
                                        </Field>
                                        <p className={styles.muted}>
                                            {t(
                                                '支持节点列表、Base64、Clash YAML 与 sing-box JSON。地址在本机加密。只在 Cabin 运行时按所选周期刷新。',
                                                'Node lists, Base64, Clash YAML and sing-box JSON. Addresses are encrypted locally. Scheduled refresh runs while Cabin is open.',
                                            )}
                                        </p>
                                        <div className={styles.row}>
                                            <Button
                                                type="submit"
                                                disabled={busy}
                                                appearance="primary"
                                            >
                                                {busy
                                                    ? t('处理中…', 'Working…')
                                                    : editing
                                                      ? t('保存设置', 'Save settings')
                                                      : t('添加并刷新', 'Add and refresh')}
                                            </Button>
                                            {editing && (
                                                <Button
                                                    type="button"
                                                    onClick={() => setEditing('')}
                                                >
                                                    {t('取消', 'Cancel')}
                                                </Button>
                                            )}
                                        </div>
                                    </form>
                                    {error && (
                                        <div role="alert" className={styles.warning}>
                                            {error}
                                        </div>
                                    )}
                                    {items.map((s) => (
                                        <div key={s.id} className={styles.item}>
                                            <div className={styles.row}>
                                                <strong className={styles.grow}>
                                                    {s.name} · {s.count}
                                                </strong>
                                                <span className={styles.muted}>
                                                    {s.hours ? s.hours + ' h' : t('手动', 'Manual')}
                                                </span>
                                                <Button
                                                    size="small"
                                                    disabled={busy || s.refreshing}
                                                    onClick={() =>
                                                        void run('refresh', { id: s.id })
                                                    }
                                                >
                                                    {t('立即刷新', 'Refresh')}
                                                </Button>
                                            </div>
                                            <p className={styles.muted}>
                                                {s.lastSuccess
                                                    ? new Date(s.lastSuccess).toLocaleString()
                                                    : t(
                                                          '尚未成功刷新',
                                                          'No successful update',
                                                      )}{' '}
                                                · {t('跳过重复', 'Duplicates skipped')}{' '}
                                                {s.skipped || 0}
                                            </p>
                                            {s.error && (
                                                <div className={styles.warning}>
                                                    {message(s.error)}
                                                </div>
                                            )}
                                            {s.stale > 0 && (
                                                <div role="status">
                                                    {s.stale}{' '}
                                                    {t(
                                                        '个节点已从订阅移除，保留原绑定。',
                                                        'missing from feed. Bindings preserved.',
                                                    )}
                                                </div>
                                            )}
                                            {s.pending > 0 && (
                                                <div role="status">
                                                    {s.pending}{' '}
                                                    {t(
                                                        '个节点正在使用，停止后请刷新。',
                                                        'in use. Refresh after stopping.',
                                                    )}
                                                </div>
                                            )}
                                            <div className={styles.row}>
                                                <Button
                                                    size="small"
                                                    onClick={() => {
                                                        onFilter(s.id);
                                                        close();
                                                    }}
                                                >
                                                    {t('查看节点', 'View nodes')}
                                                </Button>
                                                <Button
                                                    size="small"
                                                    disabled={busy}
                                                    onClick={() => {
                                                        setEditing(s.id);
                                                        setConfirm('');
                                                    }}
                                                >
                                                    {t('修改', 'Edit')}
                                                </Button>
                                                <Button
                                                    size="small"
                                                    appearance="subtle"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        setConfirm(confirm === s.id ? '' : s.id)
                                                    }
                                                >
                                                    {t('取消订阅', 'Unsubscribe')}
                                                </Button>
                                                {confirm === s.id && (
                                                    <Button
                                                        size="small"
                                                        disabled={busy}
                                                        onClick={() =>
                                                            void run('forget', { id: s.id })
                                                        }
                                                    >
                                                        {t(
                                                            '确认并保留节点',
                                                            'Confirm and keep nodes',
                                                        )}
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </DialogContent>
                            <DialogActions>
                                <Button disabled={busy} onClick={close}>
                                    {t('关闭', 'Close')}
                                </Button>
                            </DialogActions>
                        </DialogBody>
                    </DialogSurface>
                </Dialog>
            )}
        </>
    );
}
