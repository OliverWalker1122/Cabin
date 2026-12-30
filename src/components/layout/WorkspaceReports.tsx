import { useEffect, useState, type FormEvent } from 'react';
import { Button, Field, Input, makeStyles, tokens } from '@fluentui/react-components';
import { environmentApi } from '../../services';
import { workspaceApi } from '../../services/workspaceApi';
import type {
    ChromeEnvironment,
    EnvironmentStorageStats,
    RunningResourceStats,
    WorkspaceResult,
} from '../../types';
import { useI18n } from '../../i18n';

const useStyles = makeStyles({
    stack: { display: 'flex', flexDirection: 'column', gap: '12px', padding: '2px' },
    table: {
        width: '100%',
        borderCollapse: 'collapse',
        fontVariantNumeric: 'tabular-nums',
        fontSize: tokens.fontSizeBase200,
        '& :is(th,td)': {
            padding: '8px',
            borderBottom: '1px solid var(--glass-border)',
            textAlign: 'right',
        },
        '& :is(th,td):first-child': { textAlign: 'left', overflowWrap: 'anywhere' },
    },
    summary: {
        backgroundColor: tokens.colorNeutralBackground2,
        padding: '12px',
        borderRadius: '8px',
    },
    muted: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200 },
    error: { color: tokens.colorPaletteRedForeground1 },
});
const size = (n?: number) =>
    n === undefined
        ? '—'
        : n >= 1024 ** 3
          ? (n / 1024 ** 3).toFixed(2) + ' GiB'
          : (n / 1024 ** 2).toFixed(1) + ' MiB';

export function WorkspaceResources({ profiles }: { profiles: ChromeEnvironment[] }) {
    const styles = useStyles();
    const { t } = useI18n();
    const [stats, setStats] = useState<RunningResourceStats | null>(null);
    const [storage, setStorage] = useState<Record<string, EnvironmentStorageStats | null>>({});
    const [rev, setRev] = useState(0);
    const keys = profiles
        .map((p) => p.id)
        .sort()
        .join(',');
    useEffect(() => {
        let stopped = false;
        setStorage({});
        setStats(null);
        void environmentApi
            .getRunningResourceStats()
            .then((result) => {
                if (!stopped) setStats(result);
            })
            .catch(() => {});
        const ids = keys ? keys.split(',') : [];
        let cursor = 0;
        const scan = async () => {
            while (!stopped && cursor < ids.length) {
                const id = ids[cursor++];
                const result = await environmentApi.getStorageStats(id).catch(() => null);
                if (!stopped) setStorage((prev) => ({ ...prev, [id]: result }));
            }
        };
        void scan();
        void scan();
        return () => {
            stopped = true;
        };
    }, [keys, rev]);
    const checked = Object.values(storage);
    const measured = checked.filter((s) => s !== null);
    const total = checked.reduce((n, s) => n + (s?.totalBytes ?? 0), 0);
    const ordered = [...profiles].sort(
        (a, b) => (storage[b.id]?.totalBytes || 0) - (storage[a.id]?.totalBytes || 0),
    );
    return (
        <div className={styles.stack}>
            <div className={styles.summary}>
                {t('总内存', 'Memory')} {size(stats?.totalMemoryBytes)} ·{' '}
                {t('已统计磁盘', 'Disk measured')} {size(total)} · {measured.length}/
                {profiles.length}
            </div>
            <table className={styles.table}>
                <thead>
                    <tr>
                        <th>{t('环境', 'Profile')}</th>
                        <th>{t('内存', 'Memory')}</th>
                        <th>{t('磁盘', 'Disk')}</th>
                        <th>{t('缓存', 'Cache')}</th>
                    </tr>
                </thead>
                <tbody>
                    {ordered.map((p) => (
                        <tr key={p.id}>
                            <td>{p.name}</td>
                            <td>{size(stats?.environments[p.id]?.memoryBytes)}</td>
                            <td>{size(storage[p.id]?.totalBytes)}</td>
                            <td>{size(storage[p.id]?.cacheBytes)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <div className={styles.muted}>
                {t(
                    '缓存已计入磁盘。短横线表示未运行或暂时无法测量。',
                    'Disk includes cache. A dash means inactive or unavailable.',
                )}
            </div>
            <Button
                onClick={() => setRev((n) => n + 1)}
                disabled={checked.length < profiles.length}
            >
                {t('重新统计', 'Refresh')}
            </Button>
        </div>
    );
}

export function ChromeImport({ onComplete }: { onComplete: (id: string) => Promise<void> }) {
    const { t } = useI18n();
    const styles = useStyles();
    const [preview, setPreview] = useState<WorkspaceResult>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    useEffect(
        () => () => {
            void workspaceApi.command('cancel');
        },
        [],
    );
    const choose = async () => {
        setBusy(true);
        setError('');
        setPreview(undefined);
        const reply = await workspaceApi.command('preview');
        if (reply.ok) setPreview(reply);
        else if (!reply.cancelled)
            setError(
                t(
                    '请选择包含可用书签或外观偏好的 Chrome 个人资料文件夹。',
                    'Choose a Chrome profile folder with supported bookmarks or appearance settings.',
                ),
            );
        setBusy(false);
    };
    const submit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (!preview?.ticket || busy) return;
        setBusy(true);
        const data = new FormData(e.currentTarget);
        const reply = await workspaceApi.command('import', {
            ticket: preview.ticket,
            name: String(data.get('name') || ''),
        });
        if (reply.ok && reply.id) await onComplete(reply.id);
        else {
            setError(
                t(
                    '预览可能已过期，请重新选择文件夹。',
                    'Preview may have expired. Choose the folder again.',
                ),
            );
            setBusy(false);
        }
    };
    return (
        <form className={styles.stack} onSubmit={submit}>
            <div>
                {t(
                    '关闭源浏览器，选择 Default 或 Profile 1 等文件夹。将新建独立的系统 Chrome 环境。',
                    'Close the source browser and select its Default or Profile 1 folder. Cabin creates a separate system Chrome profile.',
                )}
            </div>
            <div className={styles.muted}>
                {t(
                    '保留普通网页书签、文件夹和书签栏等显示偏好。含查询参数、片段或登录信息的链接会跳过。Cookie、密码、历史和扩展留在原处。',
                    'Copies web bookmarks, folders and selected display preferences. URLs with query strings, fragments or credentials are skipped. Cookies, passwords, history and extensions stay in the original profile.',
                )}
            </div>
            <Button type="button" disabled={busy} onClick={() => void choose()}>
                {t('选择 Chrome 个人资料文件夹', 'Choose Chrome profile folder')}
            </Button>
            {preview && (
                <>
                    <div className={styles.summary}>
                        {t('书签', 'Bookmarks')} {preview.bookmarks} ·{' '}
                        {t('外观偏好', 'Preferences')} {preview.preferences} ·{' '}
                        {t('跳过', 'Skipped')} {preview.skipped}
                    </div>
                    <Field label={t('新环境名称', 'New profile name')} required>
                        <Input
                            required
                            maxLength={64}
                            name="name"
                            defaultValue={t('从 Chrome 导入', 'Imported from Chrome')}
                        />
                    </Field>
                    <Button type="submit" appearance="primary" disabled={busy}>
                        {t('确认导入到新环境', 'Import into new profile')}
                    </Button>
                </>
            )}
            {error && (
                <span role="alert" className={styles.error}>
                    {error}
                </span>
            )}
        </form>
    );
}
