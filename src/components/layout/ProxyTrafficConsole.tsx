import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    Button,
    Select,
    Tooltip,
    makeStyles,
    mergeClasses,
    tokens,
} from '@fluentui/react-components';
import {
    ChevronDownRegular,
    ChevronUpRegular,
    DismissRegular,
    SearchRegular,
} from '@fluentui/react-icons';
import { ManagedProxy, ProxyLog } from '../../types';
import { translateBackendMessage, useI18n } from '../../i18n';
import {
    type LogLevelFilter,
    type LogScope,
} from '../../utils/logWorkspace';
import { formatProxyDisplayName } from '../../utils/proxyEditor';

export interface ProxyTrafficConsoleProps {
    active: boolean;
    compact?: boolean;
    proxies: ManagedProxy[];
    scopeLabel: string;
    hasTarget: boolean;
    emptyMessage?: string;
    errorMessage?: string;
    scope: LogScope;
    onScopeChange: (scope: LogScope) => void;
    level: LogLevelFilter;
    onLevelChange: (level: LogLevelFilter) => void;
    logs: ProxyLog[];
    paused: boolean;
    followLatest: boolean;
    onToggleFollowLatest: () => void;
    jumpToErrorTick?: number;
}

const useStyles = makeStyles({
    root: {
        display: 'flex',
        flexDirection: 'column',
        flex: 1,
        minHeight: 0,
        gap: '6px',
    },
    toolbar: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        flexWrap: 'wrap',
        flexShrink: 0,
    },
    select: {
        minWidth: '124px',
        maxWidth: '210px',
        flexShrink: 1,
    },
    liveMeta: {
        fontSize: tokens.fontSizeBase200,
        color: tokens.colorNeutralForeground3,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        maxWidth: '260px',
        minWidth: 0,
    },
    searchWrap: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        flex: '1 1 180px',
        minWidth: '140px',
        maxWidth: '300px',
        height: '26px',
        padding: '0 8px',
        borderRadius: tokens.borderRadiusMedium,
        border: `1px solid ${tokens.colorNeutralStroke1}`,
        backgroundColor: tokens.colorNeutralBackground1,
        '&:focus-within': {
            border: `1px solid ${tokens.colorBrandStroke1}`,
        },
    },
    searchInput: {
        flex: 1,
        minWidth: 0,
        border: 'none',
        outline: 'none',
        backgroundColor: 'transparent',
        color: tokens.colorNeutralForeground1,
        fontSize: tokens.fontSizeBase200,
        fontFamily: 'inherit',
    },
    searchMeta: {
        fontSize: tokens.fontSizeBase200,
        color: tokens.colorNeutralForeground3,
        fontVariantNumeric: 'tabular-nums',
        whiteSpace: 'nowrap',
    },
    followToggle: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        height: '26px',
        padding: '0 10px',
        borderRadius: tokens.borderRadiusMedium,
        border: '1px solid transparent',
        backgroundColor: 'transparent',
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        fontWeight: 500,
        fontFamily: 'inherit',
        cursor: 'pointer',
        marginLeft: 'auto',
        transitionProperty: 'background-color, border-color, color',
        transitionDuration: '100ms',
        '&:hover': {
            backgroundColor: tokens.colorSubtleBackgroundHover,
            color: tokens.colorNeutralForeground1,
        },
        '&:disabled': {
            opacity: 0.45,
            cursor: 'not-allowed',
        },
        '&:focus-visible': {
            outline: `1px solid ${tokens.colorBrandForeground1}`,
            outlineOffset: '1px',
        },
    },
    followToggleActive: {
        backgroundColor: tokens.colorNeutralBackground1Selected,
        color: tokens.colorBrandForeground1,
        fontWeight: 600,
    },
    followDot: {
        width: '6px',
        height: '6px',
        borderRadius: '999px',
        backgroundColor: tokens.colorNeutralForeground4,
    },
    followDotActive: {
        backgroundColor: tokens.colorBrandForeground1,
    },
    console: {
        flex: 1,
        minHeight: 0,
        overflowY: 'auto',
        overflowX: 'auto',
        padding: '8px 12px',
        borderRadius: '8px',
        fontFamily: tokens.fontFamilyMonospace,
        fontSize: tokens.fontSizeBase200,
        lineHeight: '1.6',
        backgroundColor: 'var(--glass-card-inner)',
        border: `1px solid ${tokens.colorNeutralStroke2}`,
    },
    consoleCompact: {
        borderRadius: 0,
        borderLeft: 'none',
        borderRight: 'none',
        borderBottom: 'none',
        padding: '6px 14px 8px 20px',
    },
    line: {
        display: 'flex',
        alignItems: 'baseline',
        gap: '10px',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        padding: '1px 4px',
        margin: '0 -4px',
        borderRadius: tokens.borderRadiusSmall,
        '&:hover': {
            backgroundColor: tokens.colorSubtleBackgroundHover,
        },
    },
    time: {
        color: tokens.colorNeutralForeground3,
        flexShrink: 0,
        fontVariantNumeric: 'tabular-nums',
    },
    levelInfo: {
        color: tokens.colorNeutralForeground2,
        fontWeight: 600,
        flexShrink: 0,
        minWidth: '28px',
    },
    levelError: {
        color: tokens.colorPaletteRedForeground1,
        fontWeight: 600,
        flexShrink: 0,
        minWidth: '28px',
    },
    message: {
        color: tokens.colorNeutralForeground1,
    },
    messageError: {
        color: tokens.colorPaletteRedForeground1,
    },
    lineHighlighted: {
        backgroundColor: tokens.colorPaletteRedBackground1,
        borderRadius: '4px',
        padding: '1px 4px',
        margin: '0 -4px',
    },
    lineSearchActive: {
        backgroundColor: tokens.colorPaletteYellowBackground2,
        borderRadius: '4px',
        padding: '1px 4px',
        margin: '0 -4px',
    },
    searchMark: {
        backgroundColor: tokens.colorPaletteYellowBackground3,
        color: tokens.colorNeutralForeground1,
        borderRadius: '2px',
        padding: '0 1px',
    },
    searchMarkActive: {
        backgroundColor: tokens.colorPaletteDarkOrangeBackground3,
        color: tokens.colorNeutralForegroundInverted,
        borderRadius: '2px',
        padding: '0 1px',
        fontWeight: 600,
    },
    empty: {
        color: tokens.colorNeutralForeground2,
        fontFamily: tokens.fontFamilyBase,
        fontSize: tokens.fontSizeBase200,
        padding: '18px 0',
        textAlign: 'center',
    },
    error: {
        color: tokens.colorPaletteRedForeground1,
        fontFamily: tokens.fontFamilyBase,
        fontSize: tokens.fontSizeBase200,
        padding: '6px 0',
    },
});

const ProxyTrafficConsole: React.FC<ProxyTrafficConsoleProps> = ({
    active,
    compact = false,
    proxies,
    scopeLabel,
    hasTarget,
    emptyMessage,
    errorMessage,
    scope,
    onScopeChange,
    level,
    onLevelChange,
    logs,
    paused,
    followLatest,
    onToggleFollowLatest,
    jumpToErrorTick = 0,
}) => {
    const styles = useStyles();
    const { locale, isEn, t } = useI18n();
    const consoleRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const [highlightedLogId, setHighlightedLogId] = useState<string | null>(
        null,
    );
    const [searchQuery, setSearchQuery] = useState('');
    const [activeMatchIdx, setActiveMatchIdx] = useState(0);

    const visibleLogs = useMemo(
        () => logs.filter((entry) => level === 'all' || entry.level === level),
        [logs, level],
    );
    const visibleLogsRef = useRef(visibleLogs);
    visibleLogsRef.current = visibleLogs;
    const lastLogId =
        visibleLogs.length > 0 ? visibleLogs[visibleLogs.length - 1].id : '';

    const normalizedQuery = searchQuery.trim().toLowerCase();

    const matchedIds = useMemo(() => {
        if (!normalizedQuery) return [] as string[];
        const proxyNameById = new Map(proxies.map((p) => [p.id, p.name]));
        const deletedLabel = isEn ? 'Deleted Proxy' : '已删除代理';
        const ids: string[] = [];
        for (const entry of visibleLogs) {
            const proxyName = proxyNameById.get(entry.proxyId) || deletedLabel;
            const text = translateBackendMessage(entry.message, locale);
            const timeStr = new Date(entry.time).toLocaleTimeString(locale, {
                hour12: false,
            });
            const levelLabel =
                entry.level === 'error'
                    ? isEn
                        ? 'ERR error'
                        : '错误 error'
                    : isEn
                      ? 'INFO info'
                      : '信息 info';
            const haystack =
                `${timeStr} ${levelLabel} [${proxyName}] ${text}`.toLowerCase();
            if (haystack.includes(normalizedQuery)) {
                ids.push(entry.id);
            }
        }
        return ids;
    }, [normalizedQuery, visibleLogs, proxies, isEn, locale]);

    const safeMatchIdx =
        matchedIds.length > 0
            ? Math.min(activeMatchIdx, matchedIds.length - 1)
            : 0;
    const activeMatchedId =
        matchedIds.length > 0 ? matchedIds[safeMatchIdx] : null;

    useEffect(() => {
        if (!active) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (
                (event.ctrlKey || event.metaKey) &&
                !event.altKey &&
                event.key.toLowerCase() === 'f'
            ) {
                event.preventDefault();
                searchInputRef.current?.focus();
                searchInputRef.current?.select();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [active]);

    useEffect(() => {
        if (!active || !activeMatchedId) return;
        const container = consoleRef.current;
        if (!container) return;
        const frame = window.requestAnimationFrame(() => {
            const el = container.querySelector<HTMLElement>(
                `[data-log-id="${CSS.escape(activeMatchedId)}"]`,
            );
            el?.scrollIntoView({
                behavior: window.matchMedia('(prefers-reduced-motion: reduce)')
                    .matches
                    ? 'instant'
                    : 'smooth',
                block: 'center',
            });
        });
        return () => window.cancelAnimationFrame(frame);
    }, [active, activeMatchedId, safeMatchIdx]);

    const handleStepMatch = (delta: 1 | -1) => {
        if (matchedIds.length === 0) return;
        setActiveMatchIdx(
            (prev) => (prev + delta + matchedIds.length) % matchedIds.length,
        );
    };

    const renderHighlightedText = (text: string, isActiveRow: boolean) => {
        if (!normalizedQuery) return text;
        const lower = text.toLowerCase();
        const nodes: React.ReactNode[] = [];
        let cursor = 0;
        let matchIndex = lower.indexOf(normalizedQuery, cursor);
        let keySeq = 0;
        while (matchIndex !== -1) {
            if (matchIndex > cursor) {
                nodes.push(text.slice(cursor, matchIndex));
            }
            const hit = text.slice(
                matchIndex,
                matchIndex + normalizedQuery.length,
            );
            nodes.push(
                <mark
                    key={keySeq++}
                    className={
                        isActiveRow
                            ? styles.searchMarkActive
                            : styles.searchMark
                    }
                >
                    {hit}
                </mark>,
            );
            cursor = matchIndex + normalizedQuery.length;
            matchIndex = lower.indexOf(normalizedQuery, cursor);
        }
        if (cursor < text.length) {
            nodes.push(text.slice(cursor));
        }
        return nodes;
    };

    useEffect(() => {
        if (!active || !followLatest || paused || Boolean(normalizedQuery)) {
            return;
        }
        const container = consoleRef.current;
        if (!container) return;
        container.scrollTop = container.scrollHeight;
    }, [
        active,
        followLatest,
        paused,
        normalizedQuery,
        lastLogId,
        visibleLogs.length,
    ]);

    useEffect(() => {
        if (!active || !jumpToErrorTick) return;
        const container = consoleRef.current;
        const errorEntries = visibleLogsRef.current.filter(
            (entry) => entry.level === 'error',
        );
        const targetEntry =
            errorEntries.length > 0
                ? errorEntries[errorEntries.length - 1]
                : null;
        if (!targetEntry) return;
        setHighlightedLogId(targetEntry.id);
        const frame = window.requestAnimationFrame(() => {
            const el = container?.querySelector<HTMLElement>(
                `[data-log-id="${CSS.escape(targetEntry.id)}"]`,
            );
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            } else if (container) {
                container.scrollTop = container.scrollHeight;
            }
        });
        const timer = window.setTimeout(() => {
            setHighlightedLogId((current) =>
                current === targetEntry.id ? null : current,
            );
        }, 1800);
        return () => {
            window.cancelAnimationFrame(frame);
            window.clearTimeout(timer);
        };
    }, [active, jumpToErrorTick]);

    const followActive = followLatest && !paused;
    const missingPinnedProxy =
        scope !== '__selected__' &&
        scope !== '__all__' &&
        !proxies.some((proxy) => proxy.id === scope);

    return (
        <div className={styles.root} data-proxy-traffic-view>
            <div
                className={styles.toolbar}
                style={compact ? { padding: '0 14px 0 20px' } : undefined}
            >
                <Select
                    size="small"
                    aria-label={t('日志代理范围', 'Log proxy scope')}
                    className={styles.select}
                    value={scope}
                    onChange={(_, data) => onScopeChange(data.value)}
                >
                    <option value="__selected__">
                        {t('跟随所选', 'Follow Selected')}
                    </option>
                    <option value="__all__">
                        {t('全部代理', 'All Proxies')}
                    </option>
                    {missingPinnedProxy && (
                        <option value={scope}>
                            {t('固定：代理已移除', 'Pinned: Removed')}
                        </option>
                    )}
                    {proxies.map((proxy) => {
                        const displayName = formatProxyDisplayName(proxy, t);
                        return (
                            <option key={proxy.id} value={proxy.id}>
                                {isEn
                                    ? `Pinned: ${displayName}`
                                    : `固定：${displayName}`}
                            </option>
                        );
                    })}
                </Select>

                <Select
                    size="small"
                    aria-label={t('代理流量日志级别', 'Traffic log level')}
                    value={level}
                    onChange={(_, data) =>
                        onLevelChange(data.value as LogLevelFilter)
                    }
                >
                    <option value="all">{t('全部级别', 'All Levels')}</option>
                    <option value="info">{t('仅信息', 'Info Only')}</option>
                    <option value="error">{t('仅错误', 'Errors Only')}</option>
                </Select>

                <div
                    className={styles.searchWrap}
                    role="search"
                    aria-label={t('搜索代理流量日志', 'Search proxy traffic logs')}
                >
                    <SearchRegular
                        style={{
                            fontSize: '13px',
                            color: tokens.colorNeutralForeground3,
                            flexShrink: 0,
                        }}
                    />
                    <input
                        ref={searchInputRef}
                        type="text"
                        className={styles.searchInput}
                        aria-label={t('搜索代理流量', 'Search proxy traffic')}
                        value={searchQuery}
                        placeholder={t(
                            '搜索域名、IP 或错误…',
                            'Find host, IP, or error…',
                        )}
                        onChange={(event) => {
                            setSearchQuery(event.target.value);
                            setActiveMatchIdx(0);
                        }}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                handleStepMatch(event.shiftKey ? -1 : 1);
                            } else if (event.key === 'Escape' && searchQuery) {
                                event.preventDefault();
                                setSearchQuery('');
                            }
                        }}
                    />
                    {searchQuery && (
                        <Button
                            size="small"
                            appearance="transparent"
                            icon={<DismissRegular />}
                            aria-label={t('清空搜索', 'Clear search')}
                            onClick={() => setSearchQuery('')}
                            style={{ minWidth: 'auto', padding: 0, height: '18px' }}
                        />
                    )}
                </div>

                {normalizedQuery && (
                    <>
                        <span className={styles.searchMeta}>
                            {matchedIds.length > 0
                                ? `${safeMatchIdx + 1} / ${matchedIds.length}`
                                : '0 / 0'}
                        </span>
                        <Tooltip
                            content={t('上一个匹配', 'Previous match')}
                            relationship="label"
                        >
                            <Button
                                size="small"
                                appearance="subtle"
                                icon={<ChevronUpRegular />}
                                aria-label={t('上一个匹配', 'Previous match')}
                                disabled={matchedIds.length === 0}
                                onClick={() => handleStepMatch(-1)}
                            />
                        </Tooltip>
                        <Tooltip
                            content={t('下一个匹配', 'Next match')}
                            relationship="label"
                        >
                            <Button
                                size="small"
                                appearance="subtle"
                                icon={<ChevronDownRegular />}
                                aria-label={t('下一个匹配', 'Next match')}
                                disabled={matchedIds.length === 0}
                                onClick={() => handleStepMatch(1)}
                            />
                        </Tooltip>
                    </>
                )}

                <span
                    className={styles.liveMeta}
                    title={`${scopeLabel} · ${paused ? t('已暂停', 'Paused') : t('实时流（仅内存）', 'Live stream (memory only)')}`}
                >
                    {scopeLabel}
                </span>

                <button
                    type="button"
                    aria-pressed={followActive}
                    disabled={paused || !hasTarget}
                    className={mergeClasses(
                        styles.followToggle,
                        followActive && styles.followToggleActive,
                    )}
                    onClick={onToggleFollowLatest}
                >
                    <span
                        className={mergeClasses(
                            styles.followDot,
                            followActive && styles.followDotActive,
                        )}
                    />
                    {t('跟随最新', 'Follow Latest')}
                </button>
            </div>

            <div
                ref={consoleRef}
                className={mergeClasses(
                    styles.console,
                    compact && styles.consoleCompact,
                )}
                role="log"
                aria-label={t(
                    '代理连接与实时流量记录',
                    'Live proxy traffic logs',
                )}
                aria-live="off"
                data-selectable="true"
                onScroll={() => {
                    const el = consoleRef.current;
                    if (!el || !followLatest) return;
                    const nearBottom =
                        el.scrollHeight - el.scrollTop - el.clientHeight < 28;
                    if (!nearBottom) {
                        onToggleFollowLatest();
                    }
                }}
            >
                {errorMessage && (
                    <div className={styles.error} role="status">
                        {errorMessage}
                    </div>
                )}
                {visibleLogs.length > 0 ? (
                    visibleLogs.map((entry) => {
                        const proxyName =
                            proxies.find((p) => p.id === entry.proxyId)?.name ||
                            t('已删除代理', 'Deleted Proxy');
                        const isError = entry.level === 'error';
                        const isActiveMatch = activeMatchedId === entry.id;
                        const timeText = new Date(entry.time).toLocaleTimeString(
                            locale,
                            { hour12: false },
                        );
                        const levelText = isError
                            ? t('错误', 'ERR')
                            : t('信息', 'INFO');
                        const renderedMessage = `[${proxyName}] ${translateBackendMessage(
                            entry.message,
                            locale,
                        )}`;
                        return (
                            <div
                                key={entry.id}
                                data-log-id={entry.id}
                                className={mergeClasses(
                                    styles.line,
                                    highlightedLogId === entry.id &&
                                        styles.lineHighlighted,
                                    isActiveMatch && styles.lineSearchActive,
                                )}
                            >
                                <time className={styles.time}>
                                    {renderHighlightedText(
                                        timeText,
                                        isActiveMatch,
                                    )}
                                </time>
                                <span
                                    className={
                                        isError
                                            ? styles.levelError
                                            : styles.levelInfo
                                    }
                                >
                                    {renderHighlightedText(
                                        levelText,
                                        isActiveMatch,
                                    )}
                                </span>
                                <span
                                    className={mergeClasses(
                                        styles.message,
                                        isError && styles.messageError,
                                    )}
                                >
                                    {renderHighlightedText(
                                        renderedMessage,
                                        isActiveMatch,
                                    )}
                                </span>
                            </div>
                        );
                    })
                ) : (
                    <div className={styles.empty}>
                        {emptyMessage ||
                            (paused
                                ? t(
                                      '已暂停。继续刷新以查看当前范围的实时代理流量。',
                                      'Paused. Resume to view live traffic for the current scope.',
                                  )
                                : level !== 'all'
                                  ? t(
                                        '当前范围没有此级别的流量记录。',
                                        'No traffic entries at this level in the current scope.',
                                    )
                                  : t(
                                        '暂无实时代理流量。启动代理并打开已绑定环境后，这里会显示外联连接明细（仅内存保留）。',
                                        'No live proxy traffic yet. Launch a proxy-bound profile to see live connections here (memory only).',
                                    ))}
                    </div>
                )}
            </div>
        </div>
    );
};

export default ProxyTrafficConsole;
