import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import {
    Badge,
    Button,
    Dialog,
    DialogBody,
    DialogContent,
    DialogSurface,
    DialogTitle,
    Input,
    MessageBar,
    MessageBarBody,
    Select,
    Tooltip,
    makeStyles,
    mergeClasses,
    tokens,
} from '@fluentui/react-components';
import {
    ArrowClockwiseRegular,
    ArrowDownloadRegular,
    ChevronDownRegular,
    ChevronRightRegular,
    DeleteRegular,
    DismissRegular,
    FolderOpenRegular,
    PauseRegular,
    PlayRegular,
    SearchRegular,
} from '@fluentui/react-icons';
import type {
    AppLog,
    AuditLogActor,
    AuditLogCategory,
    AuditLogDateSummary,
} from '../../types';
import { translateBackendMessage, useI18n } from '../../i18n';
import { systemApi } from '../../services';
import { moveTabFocus } from '../../utils/tabKeyboard';

type CategoryFilter = 'all' | AuditLogCategory;
type ActorFilter = 'all' | AuditLogActor;

interface ProfileOption {
    id: string;
    name: string;
    proxyId?: string;
}

interface ApplicationLogsPanelProps {
    onClose: () => void;
    environments?: ReadonlyArray<ProfileOption>;
    initialProfileId?: string;
    initialCategory?: CategoryFilter;
}

function formatByteSize(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const useStyles = makeStyles({
    surface: {
        width: 'min(1080px, calc(100vw - 40px))',
        maxWidth: '1080px',
        height: 'min(720px, calc(100vh - 72px))',
        maxHeight: 'calc(100vh - 72px)',
        padding: '20px',
        overflow: 'hidden',
    },
    body: {
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
    },
    header: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        flexShrink: 0,
    },
    content: {
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minHeight: 0,
        gap: '10px',
    },
    subtitle: {
        color: tokens.colorNeutralForeground3,
        fontSize: tokens.fontSizeBase200,
        margin: 0,
    },
    tabsRow: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        flexWrap: 'wrap',
        flexShrink: 0,
    },
    pillTabsBar: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '3px',
        padding: '3px',
        borderRadius: '9px',
        backgroundColor: 'var(--glass-pill)',
        border: '1px solid var(--glass-border)',
        flexWrap: 'wrap',
    },
    pillTab: {
        display: 'inline-flex',
        alignItems: 'center',
        height: '26px',
        padding: '0 10px',
        borderRadius: '6px',
        border: 'none',
        backgroundColor: 'transparent',
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        fontWeight: 500,
        fontFamily: 'inherit',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        transitionProperty: 'background-color, color, box-shadow',
        transitionDuration: '120ms',
        ':hover': {
            color: tokens.colorNeutralForeground1,
            backgroundColor: tokens.colorSubtleBackgroundHover,
        },
        ':focus-visible': {
            outline: `2px solid ${tokens.colorStrokeFocus2}`,
            outlineOffset: '-2px',
        },
    },
    pillTabActive: {
        backgroundColor: tokens.colorNeutralBackground1,
        color: tokens.colorBrandForeground1,
        fontWeight: 600,
        boxShadow: tokens.shadow2,
        ':hover': {
            backgroundColor: tokens.colorNeutralBackground1,
            color: tokens.colorBrandForeground1,
        },
    },
    actionGroup: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        flexWrap: 'wrap',
    },
    toolbar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        flexWrap: 'wrap',
        flexShrink: 0,
    },
    search: { flex: '1 1 200px', minWidth: '160px' },
    selectCompact: { minWidth: '112px', maxWidth: '190px' },
    log: {
        flex: 1,
        minHeight: 0,
        overflow: 'auto',
        border: '1px solid var(--glass-border)',
        borderRadius: tokens.borderRadiusMedium,
        backgroundColor: 'var(--glass-card-inner)',
        padding: '6px 10px',
        fontFamily: tokens.fontFamilyMonospace,
        fontSize: tokens.fontSizeBase200,
        lineHeight: '1.6',
        userSelect: 'text',
        outlineOffset: '-2px',
    },
    rowWrap: {
        borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
        padding: '4px 0',
        ':last-child': {
            borderBottom: 'none',
        },
    },
    row: {
        display: 'flex',
        alignItems: 'baseline',
        gap: '8px',
        flexWrap: 'wrap',
    },
    time: {
        color: tokens.colorNeutralForeground3,
        whiteSpace: 'nowrap',
        fontVariantNumeric: 'tabular-nums',
        flexShrink: 0,
    },
    levelTag: {
        minWidth: '32px',
        fontWeight: 600,
        flexShrink: 0,
    },
    metaChips: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        flexShrink: 0,
        fontFamily: tokens.fontFamilyBase,
    },
    message: {
        flex: '1 1 260px',
        minWidth: 0,
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        color: tokens.colorNeutralForeground1,
    },
    duration: {
        color: tokens.colorNeutralForeground3,
        fontVariantNumeric: 'tabular-nums',
        whiteSpace: 'nowrap',
        flexShrink: 0,
    },
    detailToggle: {
        minWidth: 'auto',
        height: '20px',
        padding: '0 4px',
        flexShrink: 0,
        fontFamily: tokens.fontFamilyBase,
    },
    detailsBox: {
        marginTop: '6px',
        marginLeft: '16px',
        padding: '8px 10px',
        borderRadius: '8px',
        backgroundColor: tokens.colorNeutralBackground2,
        border: `1px solid ${tokens.colorNeutralStroke2}`,
        fontSize: tokens.fontSizeBase100,
        lineHeight: '1.5',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        color: tokens.colorNeutralForeground2,
    },
    info: { color: tokens.colorNeutralForeground2 },
    debug: { color: tokens.colorNeutralForeground3 },
    warn: { color: tokens.colorPaletteDarkOrangeForeground1 },
    error: { color: tokens.colorPaletteRedForeground1 },
    footer: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        fontSize: tokens.fontSizeBase200,
        color: tokens.colorNeutralForeground3,
        flexShrink: 0,
        flexWrap: 'wrap',
    },
    empty: {
        padding: '32px 12px',
        textAlign: 'center',
        color: tokens.colorNeutralForeground3,
        fontFamily: tokens.fontFamilyBase,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '8px',
    },
});

/** Unified live and 7-day rolling audit log viewer; proxy connection logs remain in the dock. */
const ApplicationLogsPanel: React.FC<ApplicationLogsPanelProps> = ({
    onClose,
    environments = [],
    initialProfileId = 'all',
    initialCategory = 'all',
}) => {
    const styles = useStyles();
    const { locale, isEn, t } = useI18n();
    const levelLabels = useMemo(
        () => ({
            debug: t('调试', 'DBG'),
            info: t('信息', 'INFO'),
            warn: t('警告', 'WARN'),
            error: t('错误', 'ERR'),
        }),
        [t],
    );
    const categoryLabels = useMemo<Record<AuditLogCategory, string>>(
        () => ({
            profile: t('环境', 'Profile'),
            automation: t('自动化', 'Automation'),
            proxy: t('代理', 'Proxy'),
            app: t('系统', 'System'),
        }),
        [t],
    );
    const actorLabels = useMemo<Record<AuditLogActor, string>>(
        () => ({
            manual: t('手动', 'Manual'),
            mcp: 'MCP',
            cdp: 'CDP',
            rest: 'API',
            system: t('系统', 'System'),
        }),
        [t],
    );

    const [entries, setEntries] = useState<AppLog[]>([]);
    const [totalMatched, setTotalMatched] = useState(0);
    const [truncated, setTruncated] = useState(false);
    const [retentionDays, setRetentionDays] = useState(7);
    const [dates, setDates] = useState<AuditLogDateSummary[]>([]);
    const [dateScope, setDateScope] = useState<string>(
        initialProfileId && initialProfileId !== 'all' ? 'today' : 'session',
    );
    const [category, setCategory] = useState<CategoryFilter>(initialCategory);
    const [profileId, setProfileId] = useState<string>(
        initialProfileId || 'all',
    );
    const [actor, setActor] = useState<ActorFilter>('all');
    const [level, setLevel] = useState<
        'all' | 'debug' | 'info' | 'warn' | 'error'
    >('all');
    const [search, setSearch] = useState('');
    const [paused, setPaused] = useState(false);
    const [following, setFollowing] = useState(true);
    const [loading, setLoading] = useState(false);
    const [clearing, setClearing] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [statusNotice, setStatusNotice] = useState('');
    const [error, setError] = useState('');
    const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

    const alive = useRef(false);
    const clearingRef = useRef(false);
    const generation = useRef(0);
    const pending = useRef<Promise<unknown> | null>(null);
    const entriesSigRef = useRef('');
    const logRef = useRef<HTMLDivElement>(null);
    const previousFocus = useRef<HTMLElement | null>(
        document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null,
    );

    const selectedProfile = useMemo(
        () =>
            profileId !== 'all'
                ? environments.find((env) => env.id === profileId) || null
                : null,
        [environments, profileId],
    );
    const selectedRelatedProxyId = selectedProfile?.proxyId || undefined;

    const isLiveScope = dateScope === 'session' || dateScope === 'today';

    const loadDates = useCallback(async () => {
        try {
            const list = await systemApi.listAuditLogDates();
            if (alive.current && Array.isArray(list)) {
                setDates(list);
            }
        } catch {
            // ignore date listing failure
        }
    }, []);

    const load = useCallback(
        async (silent = false) => {
            if (!alive.current || pending.current || clearingRef.current)
                return;
            if (silent && document.hidden) return;
            const version = generation.current;
            if (!silent) setLoading(true);
            let request: Promise<unknown> | null = null;
            try {
                request = systemApi.queryAuditLogs({
                    date: dateScope,
                    category,
                    profileId: profileId === 'all' ? undefined : profileId,
                    relatedProxyId: selectedRelatedProxyId,
                    actor,
                    level,
                    limit: 1000,
                });
                pending.current = request;
                const result = (await request) as Awaited<
                    ReturnType<typeof systemApi.queryAuditLogs>
                >;
                if (alive.current && version === generation.current) {
                    const nextEntries = Array.isArray(result?.entries)
                        ? result.entries
                        : [];
                    const firstId = nextEntries[0]?.id || '';
                    const lastId =
                        nextEntries[nextEntries.length - 1]?.id || '';
                    const nextSig = `${dateScope}|${category}|${profileId}|${selectedRelatedProxyId || ''}|${actor}|${level}|${nextEntries.length}|${firstId}|${lastId}`;
                    if (nextSig !== entriesSigRef.current) {
                        entriesSigRef.current = nextSig;
                        setEntries(nextEntries);
                    }
                    setTotalMatched(
                        typeof result?.totalMatched === 'number'
                            ? result.totalMatched
                            : nextEntries.length,
                    );
                    setTruncated(Boolean(result?.truncated));
                    if (typeof result?.retentionDays === 'number') {
                        setRetentionDays(result.retentionDays);
                    }
                    setError((prev) => (prev ? '' : prev));
                }
            } catch {
                if (alive.current && version === generation.current) {
                    setError(
                        t(
                            '无法读取后台日志，请点击刷新重试。',
                            'Failed to read application logs. Click Refresh to retry.',
                        ),
                    );
                }
            } finally {
                if (pending.current === request) pending.current = null;
                if (alive.current && !silent) setLoading(false);
            }
        },
        [dateScope, category, profileId, selectedRelatedProxyId, actor, level, t],
    );

    useEffect(() => {
        alive.current = true;
        if (!previousFocus.current?.isConnected) {
            previousFocus.current =
                document.activeElement instanceof HTMLElement
                    ? document.activeElement
                    : null;
        }
        void loadDates();
        return () => {
            alive.current = false;
            generation.current += 1;
            const previous = previousFocus.current;
            requestAnimationFrame(() => {
                if (
                    !document.querySelector('[data-application-logs]') &&
                    previous?.isConnected
                )
                    previous.focus({ preventScroll: true });
            });
        };
    }, [loadDates]);

    useEffect(() => {
        generation.current += 1;
        entriesSigRef.current = '';
        pending.current = null;
        void load(false);
    }, [load]);

    useEffect(() => {
        if (paused || clearing || !isLiveScope) return;
        const handleVisibilityChange = () => {
            if (!document.hidden) {
                void load(true);
            }
        };
        const timer = window.setInterval(() => void load(true), 2000);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener(
                'visibilitychange',
                handleVisibilityChange,
            );
        };
    }, [paused, clearing, isLiveScope, load]);

    const filtered = useMemo(() => {
        const term = search.trim().toLowerCase();
        if (!term) return entries;
        return entries.filter((entry) => {
            const displayMessage = translateBackendMessage(
                entry.message,
                locale,
            );
            const hay = [
                displayMessage,
                entry.message,
                entry.action || '',
                entry.profileName || '',
                entry.proxyName || '',
                entry.details ? JSON.stringify(entry.details) : '',
            ]
                .join(' ')
                .toLowerCase();
            return hay.includes(term);
        });
    }, [entries, search, locale]);

    useEffect(() => {
        if (following && logRef.current)
            logRef.current.scrollTop = logRef.current.scrollHeight;
    }, [filtered, following]);

    const clear = async () => {
        if (clearingRef.current) return;
        clearingRef.current = true;
        generation.current += 1;
        setClearing(true);
        try {
            await systemApi.clearAppLogs();
            if (alive.current) {
                entriesSigRef.current = '';
                setEntries([]);
                setTotalMatched(0);
                setError('');
                setStatusNotice(
                    t(
                        '已清空本次运行内存视图（已落盘的 7 天历史日志文件不受影响）。',
                        'Cleared live session memory view (persisted 7-day rolling log files remain intact).',
                    ),
                );
            }
        } catch {
            if (alive.current)
                setError(
                    t(
                        '清空后台日志失败，请重试。',
                        'Failed to clear application logs. Please retry.',
                    ),
                );
        } finally {
            clearingRef.current = false;
            if (alive.current) setClearing(false);
        }
    };

    const handleOpenDir = async () => {
        try {
            await systemApi.openAuditLogsDir();
        } catch {
            setError(
                t(
                    '无法打开日志目录，请检查本地磁盘权限。',
                    'Unable to open the log directory.',
                ),
            );
        }
    };

    const handleExport = async () => {
        if (exporting) return;
        setExporting(true);
        setStatusNotice('');
        try {
            const res = await systemApi.exportAuditLogs({
                date: dateScope,
                category,
                profileId: profileId === 'all' ? undefined : profileId,
                relatedProxyId: selectedRelatedProxyId,
                actor,
                level,
                search: search.trim() || undefined,
            });
            if (!res?.canceled && alive.current) {
                setStatusNotice(
                    isEn
                        ? `Exported ${res.count ?? filtered.length} sanitized log entries.`
                        : `已导出 ${res.count ?? filtered.length} 条脱敏日志。`,
                );
            }
        } catch {
            if (alive.current) {
                setError(
                    t('导出日志失败，请重试。', 'Failed to export logs.'),
                );
            }
        } finally {
            if (alive.current) setExporting(false);
        }
    };

    const categoryTabs: Array<{ id: CategoryFilter; label: string }> = [
        { id: 'all', label: t('全部', 'All') },
        { id: 'profile', label: t('环境操作', 'Profiles') },
        { id: 'automation', label: t('自动化与 CDP', 'Automation & CDP') },
        { id: 'proxy', label: t('代理', 'Proxy') },
        { id: 'app', label: t('应用系统', 'System') },
    ];

    const hasExplicitFilters =
        Boolean(search.trim()) ||
        level !== 'all' ||
        category !== 'all' ||
        profileId !== 'all' ||
        actor !== 'all';

    const missingInitialProfile =
        profileId !== 'all' && !environments.some((env) => env.id === profileId);

    const toggleExpand = (id: string) => {
        setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
    };

    return (
        <Dialog
            open
            onOpenChange={(_, data) => {
                if (!data.open) onClose();
            }}
        >
            <DialogSurface className={styles.surface} data-application-logs>
                <DialogBody className={styles.body}>
                    <div className={styles.header}>
                        <DialogTitle>
                            {t('后台日志与审计中心', 'Application & Audit Logs')}
                        </DialogTitle>
                        <Button
                            appearance="subtle"
                            icon={<DismissRegular />}
                            aria-label={t('关闭后台日志', 'Close application logs')}
                            onClick={onClose}
                        />
                    </div>
                    <DialogContent className={styles.content}>
                        <p className={styles.subtitle}>
                            {selectedProfile
                                ? isEn
                                    ? `Unified timeline for "${selectedProfile.name}": manual actions, kernel launch, MCP, Guarded CDP input${selectedRelatedProxyId ? ', and bound proxy events' : ''} · Daily rolling ${retentionDays}-day file`
                                    : `已聚合「${selectedProfile.name}」的统一时间线：手动操作、内核启动、MCP 与 CDP 模拟输入${selectedRelatedProxyId ? '及关联代理事件' : ''} · 按天单文件滚动保留 ${retentionDays} 天`
                                : isEn
                                  ? `Unified timeline for profiles, kernel launch, MCP, Guarded CDP input, proxy alerts, and system logs · Daily rolling ${retentionDays}-day file (live sing-box traffic stays in Proxy Logs)`
                                  : `统一时间线记录环境操作、内核启动、MCP 与 CDP 模拟输入、代理告警与系统日志 · 按天单文件滚动保留 ${retentionDays} 天（实时代理外联流量仍在底部代理日志查看）`}
                        </p>

                        <div className={styles.tabsRow}>
                            <div
                                className={styles.pillTabsBar}
                                role="tablist"
                                aria-label={t('日志分类', 'Log category')}
                                onKeyDown={moveTabFocus}
                            >
                                {categoryTabs.map((tab) => {
                                    const active = category === tab.id;
                                    return (
                                        <button
                                            key={tab.id}
                                            type="button"
                                            role="tab"
                                            aria-selected={active}
                                            tabIndex={active ? 0 : -1}
                                            className={mergeClasses(
                                                styles.pillTab,
                                                active && styles.pillTabActive,
                                            )}
                                            onClick={() => setCategory(tab.id)}
                                        >
                                            {tab.label}
                                        </button>
                                    );
                                })}
                            </div>

                            <div className={styles.actionGroup}>
                                <Button
                                    size="small"
                                    icon={
                                        paused ? (
                                            <PlayRegular />
                                        ) : (
                                            <PauseRegular />
                                        )
                                    }
                                    disabled={!isLiveScope}
                                    onClick={() => setPaused((value) => !value)}
                                >
                                    {paused
                                        ? t('继续刷新', 'Resume')
                                        : t('暂停刷新', 'Pause')}
                                </Button>
                                <Button
                                    size="small"
                                    icon={<ArrowClockwiseRegular />}
                                    disabled={loading || clearing}
                                    onClick={() => {
                                        void loadDates();
                                        void load(false);
                                    }}
                                >
                                    {t('刷新', 'Refresh')}
                                </Button>
                                <Tooltip
                                    content={t(
                                        '在文件管理器中打开本地 7 天滚动日志目录',
                                        'Open local 7-day rolling log folder',
                                    )}
                                    relationship="label"
                                >
                                    <Button
                                        size="small"
                                        appearance="subtle"
                                        icon={<FolderOpenRegular />}
                                        aria-label={t(
                                            '打开日志目录',
                                            'Open log folder',
                                        )}
                                        onClick={() => void handleOpenDir()}
                                    />
                                </Tooltip>
                                <Tooltip
                                    content={t(
                                        '导出当前筛选结果（脱敏 JSON）',
                                        'Export filtered sanitized logs (JSON)',
                                    )}
                                    relationship="label"
                                >
                                    <Button
                                        size="small"
                                        appearance="subtle"
                                        icon={<ArrowDownloadRegular />}
                                        aria-label={t('导出日志', 'Export logs')}
                                        disabled={exporting}
                                        onClick={() => void handleExport()}
                                    />
                                </Tooltip>
                                <Tooltip
                                    content={t(
                                        '清空当前运行内存缓冲（不删除历史日志文件）',
                                        'Clear live session buffer (keeps persisted history files)',
                                    )}
                                    relationship="label"
                                >
                                    <Button
                                        size="small"
                                        icon={<DeleteRegular />}
                                        disabled={
                                            loading ||
                                            clearing ||
                                            dateScope !== 'session' ||
                                            entries.length === 0
                                        }
                                        onClick={() => void clear()}
                                    >
                                        {clearing
                                            ? t('清空中…', 'Clearing…')
                                            : t('清空', 'Clear')}
                                    </Button>
                                </Tooltip>
                            </div>
                        </div>

                        <div className={styles.toolbar}>
                            <Select
                                size="small"
                                className={styles.selectCompact}
                                aria-label={t('日志日期范围', 'Log date range')}
                                value={dateScope}
                                onChange={(_, data) =>
                                    setDateScope(data.value)
                                }
                            >
                                <option value="session">
                                    {t('本次运行（实时）', 'Current Session')}
                                </option>
                                <option value="today">
                                    {t('今天（含落盘）', 'Today (Disk)')}
                                </option>
                                <option value="recent">
                                    {isEn
                                        ? `Last ${retentionDays} Days`
                                        : `最近 ${retentionDays} 天`}
                                </option>
                                {dates.map((item) => (
                                    <option key={item.date} value={item.date}>
                                        {`${item.date} (${formatByteSize(item.totalBytes)})`}
                                    </option>
                                ))}
                            </Select>

                            <Select
                                size="small"
                                className={styles.selectCompact}
                                aria-label={t('按环境筛选日志', 'Filter by profile')}
                                value={profileId}
                                onChange={(_, data) =>
                                    setProfileId(data.value)
                                }
                            >
                                <option value="all">
                                    {t('全部环境', 'All Profiles')}
                                </option>
                                {missingInitialProfile && (
                                    <option value={profileId}>
                                        {`${t('环境', 'Profile')}: ${profileId.slice(0, 8)}`}
                                    </option>
                                )}
                                {environments.map((env) => (
                                    <option key={env.id} value={env.id}>
                                        {env.name}
                                    </option>
                                ))}
                            </Select>

                            <Select
                                size="small"
                                className={styles.selectCompact}
                                aria-label={t('按操作来源筛选', 'Filter by actor')}
                                value={actor}
                                onChange={(_, data) =>
                                    setActor(data.value as ActorFilter)
                                }
                            >
                                <option value="all">
                                    {t('全部来源', 'All Actors')}
                                </option>
                                <option value="manual">
                                    {t('手动操作', 'Manual')}
                                </option>
                                <option value="mcp">MCP</option>
                                <option value="cdp">
                                    {t('CDP 守卫', 'CDP Guard')}
                                </option>
                                <option value="rest">
                                    {t('本地 API', 'Local API')}
                                </option>
                                <option value="system">
                                    {t('系统', 'System')}
                                </option>
                            </Select>

                            <Select
                                size="small"
                                aria-label={t('后台日志级别', 'Application log level')}
                                value={level}
                                onChange={(_, data) =>
                                    setLevel(
                                        data.value as
                                            | 'all'
                                            | 'debug'
                                            | 'info'
                                            | 'warn'
                                            | 'error',
                                    )
                                }
                            >
                                <option value="all">
                                    {t('全部级别', 'All Levels')}
                                </option>
                                <option value="error">
                                    {t('错误', 'Error')}
                                </option>
                                <option value="warn">
                                    {t('警告', 'Warn')}
                                </option>
                                <option value="info">
                                    {t('信息', 'Info')}
                                </option>
                                <option value="debug">
                                    {t('调试', 'Debug')}
                                </option>
                            </Select>

                            <Input
                                size="small"
                                className={styles.search}
                                contentBefore={<SearchRegular />}
                                placeholder={t(
                                    '搜索操作、环境或坐标详情…',
                                    'Search actions, profiles, or details…',
                                )}
                                aria-label={t(
                                    '搜索后台日志',
                                    'Search application logs',
                                )}
                                value={search}
                                onChange={(_, data) => setSearch(data.value)}
                            />
                        </div>

                        {error && (
                            <MessageBar intent="error">
                                <MessageBarBody>{error}</MessageBarBody>
                            </MessageBar>
                        )}
                        {statusNotice && !error && (
                            <MessageBar intent="info">
                                <MessageBarBody>{statusNotice}</MessageBarBody>
                            </MessageBar>
                        )}

                        <div
                            ref={logRef}
                            className={styles.log}
                            role="log"
                            aria-label={t(
                                '应用后台日志记录',
                                'Application log entries',
                            )}
                            aria-live="off"
                            tabIndex={0}
                            data-selectable="true"
                            onScroll={() => {
                                const node = logRef.current;
                                if (
                                    node &&
                                    node.scrollHeight -
                                        node.scrollTop -
                                        node.clientHeight >
                                        24
                                )
                                    setFollowing(false);
                            }}
                        >
                            {filtered.length ? (
                                filtered.map((entry) => {
                                    const hasDetails = Boolean(
                                        entry.details &&
                                            Object.keys(entry.details).length >
                                                0,
                                    );
                                    const isExpanded = Boolean(
                                        expandedIds[entry.id],
                                    );
                                    const cat = entry.category || 'app';
                                    const act = entry.actor || 'system';
                                    return (
                                        <div
                                            key={entry.id}
                                            className={styles.rowWrap}
                                        >
                                            <div className={styles.row}>
                                                <time
                                                    className={styles.time}
                                                    dateTime={entry.time}
                                                >
                                                    {new Date(
                                                        entry.time,
                                                    ).toLocaleString(locale, {
                                                        month: '2-digit',
                                                        day: '2-digit',
                                                        hour: '2-digit',
                                                        minute: '2-digit',
                                                        second: '2-digit',
                                                        hour12: false,
                                                    })}
                                                </time>
                                                <span
                                                    className={mergeClasses(
                                                        styles.levelTag,
                                                        styles[entry.level],
                                                    )}
                                                >
                                                    {levelLabels[entry.level]}
                                                </span>
                                                <span
                                                    className={styles.metaChips}
                                                >
                                                    <Badge
                                                        size="small"
                                                        appearance="tint"
                                                        color={
                                                            cat === 'automation'
                                                                ? 'brand'
                                                                : cat ===
                                                                    'profile'
                                                                  ? 'informative'
                                                                  : cat ===
                                                                      'proxy'
                                                                    ? 'warning'
                                                                    : 'subtle'
                                                        }
                                                    >
                                                        {categoryLabels[cat] ||
                                                            cat}
                                                    </Badge>
                                                    <Badge
                                                        size="small"
                                                        appearance="outline"
                                                        color={
                                                            act === 'manual'
                                                                ? 'success'
                                                                : act ===
                                                                        'mcp' ||
                                                                    act ===
                                                                        'cdp'
                                                                  ? 'brand'
                                                                  : 'subtle'
                                                        }
                                                    >
                                                        {actorLabels[act] ||
                                                            act}
                                                    </Badge>
                                                    {entry.profileName && (
                                                        <Badge
                                                            size="small"
                                                            appearance="tint"
                                                            color="subtle"
                                                        >
                                                            {entry.profileName}
                                                        </Badge>
                                                    )}
                                                </span>
                                                <span
                                                    className={styles.message}
                                                >
                                                    {translateBackendMessage(
                                                        entry.message,
                                                        locale,
                                                    )}
                                                </span>
                                                {typeof entry.durationMs ===
                                                    'number' && (
                                                    <span
                                                        className={
                                                            styles.duration
                                                        }
                                                    >
                                                        {entry.durationMs}ms
                                                    </span>
                                                )}
                                                {hasDetails && (
                                                    <Button
                                                        size="small"
                                                        appearance="subtle"
                                                        className={
                                                            styles.detailToggle
                                                        }
                                                        icon={
                                                            isExpanded ? (
                                                                <ChevronDownRegular />
                                                            ) : (
                                                                <ChevronRightRegular />
                                                            )
                                                        }
                                                        aria-expanded={
                                                            isExpanded
                                                        }
                                                        onClick={() =>
                                                            toggleExpand(
                                                                entry.id,
                                                            )
                                                        }
                                                    >
                                                        {t('详情', 'Details')}
                                                    </Button>
                                                )}
                                            </div>
                                            {hasDetails && isExpanded && (
                                                <pre
                                                    className={
                                                        styles.detailsBox
                                                    }
                                                >
                                                    {JSON.stringify(
                                                        {
                                                            action: entry.action,
                                                            ...(entry.sessionId
                                                                ? {
                                                                      sessionId:
                                                                          entry.sessionId,
                                                                  }
                                                                : {}),
                                                            ...(entry.outcome
                                                                ? {
                                                                      outcome:
                                                                          entry.outcome,
                                                                  }
                                                                : {}),
                                                            ...entry.details,
                                                        },
                                                        null,
                                                        2,
                                                    )}
                                                </pre>
                                            )}
                                        </div>
                                    );
                                })
                            ) : (
                                <div className={styles.empty}>
                                    <span>
                                        {loading
                                            ? t(
                                                  '正在读取日志…',
                                                  'Loading logs…',
                                              )
                                            : error && entries.length === 0
                                              ? null
                                              : hasExplicitFilters
                                                ? t(
                                                      '当前筛选条件下没有匹配的日志',
                                                      'No matching logs for current filters',
                                                  )
                                                : t(
                                                      '暂无日志记录',
                                                      'No log entries yet',
                                                  )}
                                    </span>
                                    {!loading &&
                                        !error &&
                                        hasExplicitFilters && (
                                            <Button
                                                appearance="subtle"
                                                size="small"
                                                onClick={() => {
                                                    setSearch('');
                                                    setLevel('all');
                                                    setCategory('all');
                                                    setProfileId('all');
                                                    setActor('all');
                                                }}
                                            >
                                                {t('清除筛选', 'Clear filters')}
                                            </Button>
                                        )}
                                </div>
                            )}
                        </div>

                        <div className={styles.footer}>
                            <span>
                                {isEn
                                    ? `${filtered.length} shown (${totalMatched} matched${truncated ? ', capped to latest 1,000' : ''}) · ${
                                          !isLiveScope
                                              ? `History (${dateScope})`
                                              : paused
                                                ? 'Auto-refresh paused'
                                                : 'Refreshing every 2s'
                                      }`
                                    : `已显示 ${filtered.length} 条（共匹配 ${totalMatched} 条${truncated ? '，仅展示最新 1000 条' : ''}）· ${
                                          !isLiveScope
                                              ? `历史视图（${dateScope}）`
                                              : paused
                                                ? '已暂停自动刷新'
                                                : '每 2 秒刷新'
                                      }`}
                            </span>
                            <Button
                                size="small"
                                appearance={following ? 'primary' : 'subtle'}
                                aria-pressed={following}
                                onClick={() => setFollowing((value) => !value)}
                            >
                                {t('跟随最新', 'Follow Latest')}
                            </Button>
                        </div>
                    </DialogContent>
                </DialogBody>
            </DialogSurface>
        </Dialog>
    );
};

export default ApplicationLogsPanel;
