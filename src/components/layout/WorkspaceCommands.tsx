import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
    Button,
    Dialog,
    DialogActions,
    DialogBody,
    DialogContent,
    DialogSurface,
    DialogTitle,
    Input,
    makeStyles,
    mergeClasses,
    tokens,
} from '@fluentui/react-components';
import { Search20Regular, ChevronRight20Regular } from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import { useEnvironment } from '../../contexts/EnvironmentContext';
import { useNotification } from '../../contexts/NotificationContext';
import { environmentApi } from '../../services';
import { workspaceApi } from '../../services/workspaceApi';
import type { ChromeEnvironment, ManagedProxy } from '../../types';
import type { NavSection } from './NavigationSidebar';
import EnvironmentHealthDialog from '../environments/EnvironmentHealthDialog';
import { WorkspaceResources, ChromeImport } from './WorkspaceReports';

interface Props {
    open: boolean;
    setOpen: (value: boolean) => void;
    enabled: boolean;
    onNavigate: (section: NavSection) => void;
    onCreate: () => void;
    onProfile: (id: string) => void;
    onProxy: (id: string) => void;
    onLaunch: (id: string) => Promise<boolean>;
    onLaunchGroup: (
        ids: string[],
    ) => Promise<{ launchedCount: number; failedCount: number; deferredCount: number }>;
    proxies: ManagedProxy[];
}
const useStyles = makeStyles({
    stack: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '2px' },
    options: { maxHeight: 'min(50vh,420px)', overflowY: 'auto', padding: '2px' },
    command: {
        display: 'flex',
        gap: '12px',
        alignItems: 'center',
        textAlign: 'left',
        width: '100%',
        backgroundColor: 'transparent',
        border: 0,
        borderRadius: '6px',
        font: 'inherit',
        color: 'inherit',
        cursor: 'pointer',
        padding: '10px 12px',
        ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
        ':focus-visible': { outline: '2px solid ' + tokens.colorStrokeFocus2 },
    },
    selected: {
        backgroundColor: tokens.colorBrandBackground2,
        color: tokens.colorBrandForeground2,
    },
    label: { minWidth: 0, flex: 1, overflowWrap: 'anywhere' },
    tag: {
        fontSize: tokens.fontSizeBase200,
        color: tokens.colorNeutralForeground2,
        overflowWrap: 'anywhere',
        maxWidth: '45%',
    },
    hint: {
        fontSize: tokens.fontSizeBase200,
        color: tokens.colorNeutralForeground2,
        margin: '5px 0',
    },
});
interface Command {
    label: string;
    category: string;
    keywords?: string;
    run: () => void;
}

export default function WorkspaceCommands({
    open,
    setOpen,
    enabled,
    onNavigate,
    onCreate,
    onProfile,
    onProxy,
    onLaunch,
    onLaunchGroup,
    proxies,
}: Props) {
    const styles = useStyles();
    const { t } = useI18n();
    const { state, actions } = useEnvironment();
    const { showNotification } = useNotification();
    const [query, setQuery] = useState('');
    const [index, setIndex] = useState(0);
    const [detail, setDetail] = useState('');
    const [view, setView] = useState<'home' | 'resources' | 'import' | 'group'>('home');
    const [group, setGroup] = useState('');
    const [health, setHealth] = useState<ChromeEnvironment | null>(null);
    const profile = state.environments.find((p) => p.id === detail);
    const list = useRef<HTMLDivElement>(null);
    const input = useRef<HTMLInputElement>(null);
    const surface = useRef<HTMLDivElement>(null);
    const reset = () => {
        setView('home');
        setQuery('');
        setIndex(0);
        setDetail('');
    };
    const close = () => {
        setOpen(false);
        reset();
    };
    useEffect(() => {
        if (!open) return;
        // Moving into a different view unmounts the focused search box.
        // Keep keyboard focus inside the dialog so Escape always works.
        if (view === 'home') input.current?.focus();
        else surface.current?.focus();
    }, [open, view, detail]);
    const launch = async (p: ChromeEnvironment) => {
        if (p.isRunning) {
            if (!(await environmentApi.focusWindow(p.id).catch(() => false)))
                showNotification('warning', t('未能聚焦此窗口', 'Could not focus this window'));
        } else await onLaunch(p.id);
    };
    const onShortcut = useRef<(id: string) => void>(() => {});
    onShortcut.current = (id: string) => {
        const target = state.environments.find((p) => p.id === id);
        if (target) void launch(target);
        else
            showNotification(
                'warning',
                t('快捷方式对应的环境已移除。', 'The profile for this shortcut was removed.'),
            );
    };
    useEffect(() => {
        if (!enabled || state.loading) return;
        const check = async () => {
            const result = await workspaceApi.command('launch-request');
            if (result.id) onShortcut.current(result.id);
        };
        const unsubscribe = workspaceApi.onLaunch(() => void check());
        void check();
        return unsubscribe;
    }, [enabled, state.loading]);
    useEffect(() => {
        const hotkey = (e: globalThis.KeyboardEvent) => {
            if (
                enabled &&
                !e.isComposing &&
                !e.altKey &&
                (e.ctrlKey || e.metaKey) &&
                e.key.toLowerCase() === 'k'
            ) {
                if (document.querySelector('[role="dialog"],[role="alertdialog"]')) return;
                e.preventDefault();
                setOpen(true);
            }
        };
        window.addEventListener('keydown', hotkey);
        return () => window.removeEventListener('keydown', hotkey);
    }, [enabled, setOpen]);
    useEffect(() => {
        list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
    }, [index, detail]);
    const shortcut = async (p: ChromeEnvironment) => {
        const result = await workspaceApi.command('shortcut', { id: p.id });
        showNotification(
            result.ok ? 'success' : 'warning',
            result.ok
                ? t('已创建桌面快捷方式', 'Desktop shortcut created')
                : result.exists
                  ? t(
                        '快捷方式已存在，保留原文件。',
                        'Shortcut already exists. Original file preserved.',
                    )
                  : t('无法创建快捷方式。', 'Cannot create shortcut.'),
        );
    };
    const targets = state.environments.filter((p) => p.groupName === group && !p.isRunning);
    const startGroup = async () => {
        const ids = targets.map((p) => p.id);
        close();
        const result = await onLaunchGroup(ids);
        if (!result.deferredCount)
            showNotification(
                result.failedCount ? 'warning' : 'success',
                t('已启动 ', 'Launched ') + result.launchedCount + ' / ' + ids.length,
            );
    };
    const commands: Command[] = [];
    const action = (
        label: string,
        run: () => void,
        category = t('命令', 'Action'),
        keywords?: string,
    ) => commands.push({ label, run, category, keywords });
    const finish = (fn: () => void) => () => {
        close();
        fn();
    };
    if (profile) {
        action(
            profile.isRunning ? t('聚焦浏览器', 'Focus browser') : t('启动环境', 'Start profile'),
            finish(() => void launch(profile)),
        );
        action(
            t('打开环境详情', 'Open profile details'),
            finish(() => onProfile(profile.id)),
        );
        action(
            t('环境体检', 'Check profile health'),
            finish(() => setHealth(profile)),
        );
        action(
            t('创建桌面快捷方式', 'Create desktop shortcut'),
            () => void shortcut(profile).then(close),
        );
    } else {
        action(t('新建环境', 'Create profile'), finish(onCreate));
        action(t('从 Chrome 导入', 'Import from Chrome'), () => setView('import'));
        action(
            t('资源与磁盘占用', 'Memory & disk usage'),
            () => setView('resources'),
            undefined,
            '内存 缓存 cache storage',
        );
        const pages: [NavSection, string][] = [
            ['environments', t('环境', 'Profiles')],
            ['proxies', t('代理', 'Proxies')],
            ['vault', t('保险库', 'Vault')],
            ['access', t('AI 接入', 'AI access')],
            ['settings', t('设置', 'Settings')],
            ['trash', t('回收站', 'Trash')],
        ];
        for (const [section, label] of pages)
            action(
                label,
                finish(() => onNavigate(section)),
                t('页面', 'Page'),
            );
        for (const name of new Set(state.environments.map((p) => p.groupName).filter(Boolean))) {
            action(
                name,
                () => {
                    setGroup(name);
                    setView('group');
                },
                t('启动分组', 'Start group'),
            );
        }
        for (const p of state.environments) {
            action(
                p.name,
                () => {
                    setDetail(p.id);
                    setQuery('');
                    setIndex(0);
                    input.current?.focus();
                },
                t('环境 · ', 'Profile · ') + p.groupName,
                [p.id, ...(p.tags || [])].join(' '),
            );
        }
        for (const p of proxies)
            action(
                p.name,
                finish(() => onProxy(p.id)),
                t('代理', 'Proxy'),
                p.protocol,
            );
    }
    const needle = query.trim().toLowerCase();
    const results = commands.filter((c) =>
        [c.label, c.category, c.keywords].join(' ').toLowerCase().includes(needle),
    );
    const active = Math.min(index, Math.max(0, results.length - 1));
    const keydown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Backspace' && !query && detail) {
            reset();
            return;
        }
        if (!results.length) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setIndex(
                (active + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length,
            );
        } else if (event.key === 'Enter') {
            event.preventDefault();
            results[active].run();
        }
    };
    const title =
        view === 'resources'
            ? t('资源与磁盘占用', 'Memory & disk usage')
            : view === 'import'
              ? t('从 Chrome 导入', 'Import from Chrome')
              : view === 'group'
                ? t('启动分组', 'Start group')
                : profile?.name || t('搜索与命令', 'Search & commands');
    return (
        <>
            {open && (
                <Dialog
                    open
                    onOpenChange={(_, d) => {
                        if (!d.open) close();
                    }}
                >
                    <DialogSurface ref={surface} tabIndex={-1} data-testid="workspace-commands">
                        <DialogBody>
                            <DialogTitle>{title}</DialogTitle>
                            <DialogContent>
                                {view === 'resources' ? (
                                    <WorkspaceResources profiles={state.environments} />
                                ) : view === 'import' ? (
                                    <ChromeImport
                                        onComplete={async (id) => {
                                            await actions.refreshEnvironments();
                                            close();
                                            onProfile(id);
                                        }}
                                    />
                                ) : view === 'group' ? (
                                    <div>
                                        <p>
                                            {group} · {t('将启动 ', 'Start ')}
                                            {targets.length}
                                            {t(
                                                ' 个环境，已运行的保持不变。',
                                                ' profiles. Running profiles stay open.',
                                            )}
                                        </p>
                                        <ul>
                                            {targets.map((p) => (
                                                <li key={p.id}>{p.name}</li>
                                            ))}
                                        </ul>
                                    </div>
                                ) : (
                                    <div className={styles.stack}>
                                        <Input
                                            ref={input}
                                            contentBefore={<Search20Regular />}
                                            placeholder={t(
                                                '搜索名称、标签、分组或操作',
                                                'Find a profile, tag, group or action',
                                            )}
                                            value={query}
                                            onChange={(_, d) => {
                                                setQuery(d.value);
                                                setIndex(0);
                                            }}
                                            onKeyDown={keydown}
                                            role="combobox"
                                            aria-label={t('搜索与命令', 'Search & commands')}
                                            aria-autocomplete="list"
                                            aria-controls="workspace-options"
                                            aria-expanded={true}
                                            aria-activedescendant={
                                                results.length
                                                    ? 'workspace-option-' + active
                                                    : undefined
                                            }
                                        />
                                        <div
                                            ref={list}
                                            className={styles.options}
                                            role="listbox"
                                            id="workspace-options"
                                        >
                                            {results.map((item, i) => (
                                                <button
                                                    className={mergeClasses(
                                                        styles.command,
                                                        i === active && styles.selected,
                                                    )}
                                                    key={item.category + i}
                                                    id={'workspace-option-' + i}
                                                    role="option"
                                                    type="button"
                                                    aria-selected={active === i}
                                                    tabIndex={-1}
                                                    onClick={item.run}
                                                >
                                                    <span className={styles.label}>
                                                        {item.label}
                                                    </span>
                                                    <span className={styles.tag}>
                                                        {item.category}
                                                    </span>
                                                    <ChevronRight20Regular />
                                                </button>
                                            ))}
                                        </div>
                                        <span className={styles.hint}>
                                            {results.length
                                                ? t(
                                                      '↑ ↓ 选择 · Enter 执行 · Esc 关闭',
                                                      '↑ ↓ Select · Enter Run · Esc Close',
                                                  )
                                                : t('没有匹配项', 'No matches')}
                                        </span>
                                    </div>
                                )}
                            </DialogContent>
                            <DialogActions>
                                {(detail || view !== 'home') && (
                                    <Button onClick={reset}>
                                        {t('返回搜索', 'Back to search')}
                                    </Button>
                                )}
                                <Button onClick={close}>{t('关闭', 'Close')}</Button>
                                {view === 'group' && (
                                    <Button
                                        disabled={!targets.length}
                                        appearance="primary"
                                        onClick={() => void startGroup()}
                                    >
                                        {t('启动分组', 'Start group')}
                                    </Button>
                                )}
                            </DialogActions>
                        </DialogBody>
                    </DialogSurface>
                </Dialog>
            )}
            {health && <EnvironmentHealthDialog env={health} onClose={() => setHealth(null)} />}
        </>
    );
}
