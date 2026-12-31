import React, { useId, useState } from 'react';
import {
    Button,
    Menu,
    MenuItem,
    MenuList,
    MenuPopover,
    MenuTrigger,
    Popover,
    PopoverSurface,
    PopoverTrigger,
    Tooltip,
    makeStyles,
    mergeClasses,
    tokens,
} from '@fluentui/react-components';
import {
    ChevronDown16Regular,
    ChevronRight16Regular,
    Delete20Filled,
    Delete20Regular,
    DeleteRegular,
    EditRegular,
    type FluentIcon,
    Folder16Filled,
    Folder16Regular,
    Globe20Filled,
    Globe20Regular,
    Grid16Filled,
    Grid16Regular,
    History20Regular,
    LockClosed20Filled,
    LockClosed20Regular,
    PlugConnected20Filled,
    PlugConnected20Regular,
    MoreHorizontalRegular,
    Search16Regular,
    Star16Filled,
    Star16Regular,
    Window16Regular,
    Settings20Filled,
    Settings20Regular,
    WindowMultiple20Filled,
    WindowMultiple20Regular,
} from '@fluentui/react-icons';
import { useSavedTableValue } from '../../hooks/useTableWorkspace';
import { useI18n } from '../../i18n';
import { systemApi } from '../../services';
import { getGroupTone } from '../../theme/semanticColors';
import AppBrandIcon from '../common/AppBrandIcon';

export type NavSection = 'environments' | 'proxies' | 'vault' | 'access' | 'trash' | 'settings';

interface NavigationSidebarProps {
    activeSection: NavSection;
    onSelectSection: (section: NavSection) => void;
    collapsed: boolean;
    favorites: ReadonlyArray<{ id: string; name: string }>;
    favoritesOnly: boolean;
    onSelectFavorites: (id?: string) => void;
    environmentCount: number;
    proxyCount: number;
    trashCount: number;
    groups: string[];
    groupCounts: Record<string, number>;
    currentGroup: string;
    emptyGroups: string[];
    onSelectGroup: (group: string) => void;
    onRequestRenameGroup: (group: string) => void;
    onRequestDeleteGroup: (group: string) => void;
    settingsBadge?: boolean;
    settingsBadgeTooltip?: string;
    onSearch?: () => void;
    onOpenLogs?: () => void;
    sessionCount?: number;
}

const useStyles = makeStyles({
    sidebar: {
        width: '208px',
        minWidth: 0,
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--sidebar-fill)',
        padding: '0 12px 12px',
        flexShrink: 0,
        transitionProperty: 'width',
        transitionDuration: '140ms',
        transitionTimingFunction: 'cubic-bezier(0.2, 0, 0, 1)',
        overflow: 'hidden',
        '@media (max-height: 680px)': { paddingBottom: '6px' },
    },
    sidebarCollapsed: {
        width: '62px',
        padding: '14px 8px 10px',
    },
    wordmark: {
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        height: '73px',
        paddingInline: '9px',
        gap: '10px',
        color: tokens.colorNeutralForeground1,
        fontFamily: 'var(--mc-font-display)',
        fontWeight: 700,
        fontSize: '23px',
        letterSpacing: '-1px',
        '@media (max-height: 850px)': { height: '63px' },
        '@media (max-height: 680px)': { height: '49px' },
    },
    search: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        paddingInline: '10px',
        border: '1px solid var(--glass-border)',
        borderRadius: '7px',
        color: tokens.colorNeutralForeground3,
        backgroundColor: 'var(--glass-card)',
        cursor: 'pointer',
        fontFamily: 'inherit',
        fontSize: '12px',
        whiteSpace: 'nowrap',
        height: '34px',
        flexShrink: 0,
        ':hover': { border: '1px solid ' + tokens.colorNeutralStroke1Hover },
        ':focus-visible': { outline: '2px solid ' + tokens.colorStrokeFocus2 },
        '& kbd': { marginLeft: 'auto', fontFamily: 'inherit', fontSize: '11px' },
        '@media (max-height: 680px)': { height: '30px' },
    },
    topNav: {
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        '@media (max-height: 680px)': { paddingTop: '6px' },
    },
    caption: {
        padding: '21px 10px 6px',
        fontSize: '12px',
        lineHeight: '18px',
        color: 'var(--shell-foreground-muted)',
        fontWeight: 500,
        '@media (max-height: 850px)': { paddingBlock: '13px 4px' },
        '@media (max-height: 680px)': { display: 'none' },
    },
    bottomNav: {
        flexShrink: 0,
        paddingTop: '8px',
        marginTop: 'auto',
        borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        '@media (max-height: 680px)': { paddingTop: '4px' },
    },
    navItem: {
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        height: '38px',
        width: '100%',
        padding: '0 10px',
        borderRadius: tokens.borderRadiusMedium,
        border: 'none',
        backgroundColor: 'transparent',
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        fontWeight: tokens.fontWeightRegular,
        fontFamily: 'inherit',
        cursor: 'pointer',
        textAlign: 'left',
        '@media (max-height: 850px)': { height: '35px' },
        '@media (max-height: 680px)': { height: '31px' },
        transitionProperty: 'background-color, color',
        transitionDuration: '120ms',
        '&:hover': {
            backgroundColor: tokens.colorSubtleBackgroundHover,
            color: tokens.colorNeutralForeground1,
        },
        '&:active': {
            backgroundColor: tokens.colorSubtleBackgroundPressed,
        },
        '&:focus-visible': {
            outline: `2px solid ${tokens.colorStrokeFocus2}`,
            outlineOffset: '-2px',
        },
    },
    navItemCollapsed: {
        justifyContent: 'center',
        padding: '0',
    },
    navRow: {
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        gap: '2px',
        flexShrink: 0,
    },
    activeItem: {
        color: tokens.colorBrandForeground2,
        backgroundColor: 'var(--shell-selection-fill)',
        fontWeight: 600,
        '&:hover': {
            backgroundColor: 'var(--shell-selection-fill)',
            color: tokens.colorBrandForeground2,
        },
        '&::before': {
            content: '""',
            position: 'absolute',
            left: '0',
            top: '50%',
            transform: 'translateY(-50%)',
            height: '16px',
            width: '2px',
            borderRadius: '999px',
            backgroundColor: tokens.colorBrandBackground,
        },
    },
    navIcon: {
        fontSize: '18px',
        width: '18px',
        height: '18px',
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        '& svg': { width: '18px', height: '18px' },
    },
    navLabel: {
        flex: 1,
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
    },
    navCount: {
        fontSize: '12px',
        color: 'var(--shell-foreground-muted)',
        fontVariantNumeric: 'tabular-nums',
        fontWeight: 400,
        flexShrink: 0,
        textAlign: 'right',
    },
    navDot: {
        width: '7px',
        height: '7px',
        borderRadius: '50%',
        backgroundColor: tokens.colorPaletteRedBackground3,
        flexShrink: 0,
    },
    navDotCollapsed: {
        position: 'absolute',
        top: '6px',
        right: '6px',
        width: '7px',
        height: '7px',
        borderRadius: '50%',
        backgroundColor: tokens.colorPaletteRedBackground3,
        boxShadow: `0 0 0 1.5px ${tokens.colorNeutralBackground3}`,
    },
    filters: {
        minHeight: 0,
        overflowY: 'auto',
        overflowX: 'hidden',
        overscrollBehavior: 'contain',
        marginBottom: '8px',
        scrollbarWidth: 'thin',
    },
    filterActive: {
        fontWeight: 600,
        color: tokens.colorBrandForeground2,
        backgroundColor: 'var(--shell-selection-fill)',
        ':hover': { backgroundColor: 'var(--shell-selection-fill)' },
    },
    shortcuts: {
        paddingLeft: '12px',
        maxHeight: '108px',
        overflowY: 'auto',
        overscrollBehavior: 'contain',
        scrollbarWidth: 'thin',
        '@media (max-height: 780px)': { maxHeight: '68px' },
        '@media (max-height: 630px)': { maxHeight: '36px' },
    },
    groupToggle: {
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) 28px minmax(32px, max-content)',
        gap: 0,
        padding: '0 0 0 10px',
        '& svg': { justifySelf: 'center' },
        marginTop: '14px',
        minHeight: '30px',
        flexShrink: 0,
        fontSize: '12px',
        fontWeight: 500,
        color: 'var(--shell-foreground-muted)',
        '@media (max-height: 850px)': { marginTop: '9px' },
        '@media (max-height: 680px)': { marginTop: '3px' },
    },
    shortcutToggle: {
        gridColumn: '2',
        gridRow: '1',
        justifySelf: 'end',
        position: 'relative',
        display: 'grid',
        placeItems: 'center',
        width: '28px',
        height: '28px',
        padding: 0,
        borderRadius: tokens.borderRadiusMedium,
        border: 'none',
        backgroundColor: 'transparent',
        color: 'var(--shell-foreground-muted)',
        cursor: 'pointer',
        ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
        ':focus-visible': {
            outline: '2px solid ' + tokens.colorStrokeFocus2,
            outlineOffset: '-2px',
        },
    },
    disclosureLabel: { gridRow: '1', gridColumn: '2', marginRight: '28px' },
    groupItems: {
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
    },
    groupItem: {
        position: 'relative',
        display: 'grid',
        gridTemplateColumns: 'subgrid',
        gridColumn: '1 / -1',
        gridRow: '1',
        alignItems: 'center',
        height: '38px',
        width: '100%',
        padding: 0,
        borderRadius: tokens.borderRadiusMedium,
        border: 'none',
        backgroundColor: 'transparent',
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        fontFamily: 'inherit',
        cursor: 'pointer',
        textAlign: 'left',
        '@media (max-height: 850px)': { height: '35px' },
        '@media (max-height: 680px)': { height: '31px' },
        '&:hover': {
            backgroundColor: tokens.colorSubtleBackgroundHover,
            color: tokens.colorNeutralForeground1,
        },
        '&:focus-visible': {
            outline: `2px solid ${tokens.colorStrokeFocus2}`,
            outlineOffset: '-2px',
        },
    },
    groupIcon: {
        width: '18px',
        height: '18px',
        justifySelf: 'end',
        marginRight: '10px',
    },
    groupRow: {
        position: 'relative',
        display: 'grid',
        gridTemplateColumns: '38px minmax(0, 1fr) minmax(32px, max-content)',
        alignItems: 'center',
        minWidth: 0,
        flexShrink: 0,
    },
    editableGroup: {
        '&:hover .mc-group-more, &:focus-within .mc-group-more': {
            opacity: 1,
            pointerEvents: 'auto',
        },
        '&:hover .mc-group-label, &:focus-within .mc-group-label': {
            marginRight: '24px',
        },
    },
    groupSurface: {
        width: '260px',
        maxHeight: 'min(460px, calc(100vh - 80px))',
        overflowY: 'auto',
        padding: '10px',
    },
    flyoutGroups: {
        borderTop: '1px solid var(--glass-border)',
        marginTop: '8px',
        paddingTop: '8px',
    },
    groupSurfaceTitle: {
        margin: '0 8px 8px',
        fontSize: tokens.fontSizeBase200,
        fontWeight: 600,
        color: tokens.colorNeutralForeground2,
    },
    groupMore: {
        gridColumn: '2',
        gridRow: '1',
        justifySelf: 'end',
        position: 'relative',
        minWidth: '22px',
        width: '22px',
        height: '22px',
        padding: 0,
        opacity: 0,
        pointerEvents: 'none',
        transitionProperty: 'opacity',
        transitionDuration: '100ms',
    },
    groupCount: {
        marginRight: '10px',
        paddingLeft: '4px',
    },
    activeCount: {
        color: 'inherit',
    },
});

const NavigationSidebar: React.FC<NavigationSidebarProps> = ({
    activeSection,
    onSelectSection,
    collapsed,
    favorites,
    favoritesOnly,
    onSelectFavorites,
    environmentCount,
    proxyCount,
    trashCount,
    groups,
    groupCounts,
    currentGroup,
    emptyGroups,
    onSelectGroup,
    onRequestRenameGroup,
    onRequestDeleteGroup,
    settingsBadge = false,
    settingsBadgeTooltip,
    onSearch,
    onOpenLogs,
    sessionCount,
}) => {
    const styles = useStyles();
    const { t } = useI18n();
    const groupListId = useId();
    const flyoutId = useId();
    const shortcutsId = useId();
    const isMac = systemApi.getPlatform() === 'darwin';
    const [groupsExpanded, setGroupsExpanded] = useSavedTableValue(
        'multichrome.nav.profileGroups',
        false,
        (value): value is boolean => typeof value === 'boolean',
    );
    const [shortcutsExpanded, setShortcutsExpanded] = useSavedTableValue(
        'multichrome.nav.favoriteShortcuts',
        false,
        (value): value is boolean => typeof value === 'boolean',
    );
    const [groupPopoverOpen, setGroupPopoverOpen] = useState(false);

    React.useEffect(() => {
        if (!collapsed) setGroupPopoverOpen(false);
    }, [collapsed]);

    const visibleGroups = Array.from(new Set([...groups, ...emptyGroups])).filter(
        (g) => g && g !== '全部' && g !== '用户分组',
    );

    const selectGroup = (group: string) => {
        onSelectGroup(group);
        setGroupPopoverOpen(false);
    };

    const showFavorites = (id?: string) => {
        onSelectFavorites(id);
        setGroupPopoverOpen(false);
    };
    const profilesActive = activeSection === 'environments';
    const allActive = profilesActive && !favoritesOnly && currentGroup === '用户分组';
    const favoriteActive = profilesActive && favoritesOnly;
    const allProfilesLabel = t('全部环境', 'All Profiles');
    const renderGroup = (group: string) => {
        const isAll = group === '用户分组';
        const label = isAll ? allProfilesLabel : group;
        const count = isAll ? environmentCount : groupCounts[group] || 0;
        const isActive = activeSection === 'environments' && !favoritesOnly && currentGroup === group;
        const GroupIcon = isAll
            ? isActive
                ? Grid16Filled
                : Grid16Regular
            : isActive
              ? Folder16Filled
              : Folder16Regular;
        return (
            <div key={group} className={mergeClasses(styles.groupRow, !isAll && styles.editableGroup)}>
                <button
                    type="button"
                    className={mergeClasses(styles.groupItem, isActive && styles.filterActive)}
                    aria-pressed={isActive}
                    onClick={() => selectGroup(group)}
                    title={label}
                >
                    <GroupIcon
                        className={styles.groupIcon}
                        style={
                            isAll
                                ? undefined
                                : { color: `var(--tone-${getGroupTone(group)}-foreground)` }
                        }
                    />
                    <span className={mergeClasses(styles.navLabel, 'mc-group-label')}>{label}</span>
                    <span
                        className={mergeClasses(
                            styles.navCount,
                            styles.groupCount,
                            isActive && styles.activeCount,
                        )}
                    >
                        {count}
                    </span>
                </button>
                {!isAll && (
                    <Menu>
                        <MenuTrigger disableButtonEnhancement>
                            <Button
                                appearance="subtle"
                                size="small"
                                icon={<MoreHorizontalRegular />}
                                className={mergeClasses(styles.groupMore, 'mc-group-more')}
                                aria-label={t(`管理分组 ${group}`, `Manage group ${group}`)}
                                title={t('管理分组', 'Manage group')}
                            />
                        </MenuTrigger>
                        <MenuPopover>
                            <MenuList>
                                <MenuItem
                                    icon={<EditRegular />}
                                    onClick={() => {
                                        setGroupPopoverOpen(false);
                                        onRequestRenameGroup(group);
                                    }}
                                >
                                    {t('重命名分组', 'Rename group')}
                                </MenuItem>
                                <MenuItem
                                    icon={<DeleteRegular />}
                                    onClick={() => {
                                        setGroupPopoverOpen(false);
                                        onRequestDeleteGroup(group);
                                    }}
                                >
                                    {t('删除分组', 'Delete group')}
                                </MenuItem>
                            </MenuList>
                        </MenuPopover>
                    </Menu>
                )}
            </div>
        );
    };

    React.useLayoutEffect(() => {
        if (activeSection !== 'environments' || (collapsed && !groupPopoverOpen)) return;
        const area = document.getElementById(collapsed ? flyoutId : groupListId);
        const selected = area?.querySelector<HTMLElement>('button[aria-pressed="true"]');
        selected?.scrollIntoView({ block: 'nearest' });
    }, [
        activeSection,
        collapsed,
        groupPopoverOpen,
        groupsExpanded,
        favoritesOnly,
        currentGroup,
        groupListId,
        flyoutId,
    ]);

    const groupLabel = t('环境分组', 'Profile groups');
    const shortcutLabel = t('常用环境快捷方式', 'Favorite profile shortcuts');
    const GroupToggleIcon = groupsExpanded ? ChevronDown16Regular : ChevronRight16Regular;
    const FavoriteIcon = favoriteActive ? Star16Filled : Star16Regular;
    const FavoriteChevron = shortcutsExpanded ? ChevronDown16Regular : ChevronRight16Regular;
    const renderFavorites = () => (
        <>
            <div className={styles.groupRow}>
                <button
                    type="button"
                    className={mergeClasses(styles.groupItem, favoriteActive && styles.filterActive)}
                    aria-pressed={favoriteActive}
                    onClick={() => showFavorites()}
                >
                    <FavoriteIcon className={styles.groupIcon} />
                    <span
                        className={mergeClasses(
                            styles.navLabel,
                            !!favorites.length && styles.disclosureLabel,
                        )}
                    >
                        {t('常用环境', 'Favorites')}
                    </span>
                    <span className={mergeClasses(styles.navCount, styles.groupCount)}>
                        {favorites.length}
                    </span>
                </button>
                {favorites.length > 0 && (
                    <button
                        type="button"
                        className={styles.shortcutToggle}
                        aria-label={shortcutLabel}
                        title={shortcutLabel}
                        aria-expanded={shortcutsExpanded}
                        aria-controls={shortcutsId}
                        onClick={() => setShortcutsExpanded((value) => !value)}
                    >
                        <FavoriteChevron />
                    </button>
                )}
            </div>
            {favorites.length > 0 && (
                <div id={shortcutsId} hidden={!shortcutsExpanded} className={styles.shortcuts}>
                    {shortcutsExpanded &&
                        favorites.map((env) => (
                            <div key={env.id} className={styles.groupRow}>
                                <button
                                    type="button"
                                    className={styles.groupItem}
                                    title={env.name}
                                    onClick={() => showFavorites(env.id)}
                                >
                                    <Window16Regular className={styles.groupIcon} />
                                    <span className={styles.navLabel}>{env.name}</span>
                                </button>
                            </div>
                        ))}
                </div>
            )}
        </>
    );

    const renderPrimaryItem = (
        id: NavSection,
        label: string,
        icons: readonly [FluentIcon, FluentIcon],
        count?: number,
        showDot?: boolean,
        dotTooltip?: string,
    ) => {
        const isEnvironments = id === 'environments';
        const flyout = isEnvironments && collapsed;
        const active = activeSection === id;
        const allProfiles = isEnvironments && !collapsed;
        const selected = allProfiles ? allActive : active;
        const Icon = selected ? icons[1] : icons[0];
        const button = (
            <button
                type="button"
                aria-current={active ? 'page' : undefined}
                aria-pressed={allProfiles ? allActive : undefined}
                aria-expanded={flyout ? groupPopoverOpen : undefined}
                aria-controls={flyout && groupPopoverOpen ? flyoutId : undefined}
                aria-haspopup={collapsed && isEnvironments ? 'dialog' : undefined}
                aria-label={dotTooltip ? `${label} (${dotTooltip})` : label}
                title={allProfiles ? allProfilesLabel : showDot && dotTooltip ? dotTooltip : undefined}
                className={mergeClasses(
                    styles.navItem,
                    collapsed && styles.navItemCollapsed,
                    selected && styles.activeItem,
                )}
                onClick={() => (allProfiles ? selectGroup('用户分组') : onSelectSection(id))}
            >
                <span className={styles.navIcon} aria-hidden="true">
                    <Icon />
                </span>
                {collapsed && showDot && <span className={styles.navDotCollapsed} aria-hidden="true" />}
                {!collapsed && (
                    <>
                        <span className={styles.navLabel}>{label}</span>
                        {showDot && <span className={styles.navDot} aria-hidden="true" />}
                        {typeof count === 'number' && <span className={styles.navCount}>{count}</span>}
                    </>
                )}
            </button>
        );

        if (collapsed && id === 'environments') {
            return (
                <Popover
                    key={id}
                    open={groupPopoverOpen}
                    onOpenChange={(_, data) => setGroupPopoverOpen(data.open)}
                    positioning="after-top"
                    trapFocus
                >
                    <PopoverTrigger disableButtonEnhancement>{button}</PopoverTrigger>
                    <PopoverSurface
                        id={flyoutId}
                        className={mergeClasses(styles.groupSurface, 'mc-group-popover')}
                        aria-label={t('选择环境分组', 'Select profile group')}
                    >
                        <p className={styles.groupSurfaceTitle}>{t('环境分组', 'Groups')}</p>
                        {renderGroup('用户分组')}
                        {renderFavorites()}
                        {visibleGroups.length > 0 && (
                            <div className={mergeClasses(styles.groupItems, styles.flyoutGroups)}>
                                {visibleGroups.map(renderGroup)}
                            </div>
                        )}
                    </PopoverSurface>
                </Popover>
            );
        }

        return collapsed ? (
            <Tooltip
                key={id}
                content={
                    showDot && dotTooltip
                        ? `${label} · ${dotTooltip}`
                        : typeof count === 'number'
                          ? `${label} (${count})`
                          : label
                }
                positioning="after"
                relationship="label"
            >
                {button}
            </Tooltip>
        ) : (
            <div key={id} className={styles.navRow}>
                {button}
            </div>
        );
    };

    const logLabel = t('操作日志', 'Activity log');
    const logButton = (
        <button
            type="button"
            className={mergeClasses(styles.navItem, collapsed && styles.navItemCollapsed)}
            aria-label={logLabel}
            onClick={onOpenLogs}
        >
            <span className={styles.navIcon} aria-hidden="true">
                <History20Regular />
            </span>
            {!collapsed && <span className={styles.navLabel}>{logLabel}</span>}
        </button>
    );

    return (
        <aside
            id="main-navigation"
            aria-label={t('主导航', 'Main navigation')}
            className={mergeClasses(
                styles.sidebar,
                'mc-shell-chrome',
                collapsed && styles.sidebarCollapsed,
            )}
        >
            {!collapsed && (
                <>
                    <div className={styles.wordmark}>
                        <AppBrandIcon size={32} />
                        <span>Cabin</span>
                    </div>
                    {onSearch && (
                        <button
                            type="button"
                            className={styles.search}
                            aria-label={t('搜索与命令', 'Search & commands')}
                            aria-keyshortcuts={isMac ? 'Meta+k' : 'Control+k'}
                            onClick={onSearch}
                        >
                            <Search16Regular />
                            {t('搜索与命令', 'Search')}
                            <kbd>{isMac ? '⌘ K' : 'Ctrl K'}</kbd>
                        </button>
                    )}
                </>
            )}
            <nav className={styles.topNav} aria-label={t('核心功能', 'Primary')}>
                {!collapsed && <div className={styles.caption}>{t('工作空间', 'Workspace')}</div>}
                {renderPrimaryItem(
                    'environments',
                    allProfilesLabel,
                    [WindowMultiple20Regular, WindowMultiple20Filled],
                    environmentCount,
                )}
                {!collapsed && renderFavorites()}
                {renderPrimaryItem(
                    'proxies',
                    t('代理', 'Proxies'),
                    [Globe20Regular, Globe20Filled],
                    proxyCount,
                )}
                {renderPrimaryItem('vault', t('保险库', 'Vault'), [
                    LockClosed20Regular,
                    LockClosed20Filled,
                ])}
                {!collapsed && <div className={styles.caption}>{t('自动化', 'Automation')}</div>}
                {renderPrimaryItem(
                    'access',
                    t('AI 接入', 'AI access'),
                    [PlugConnected20Regular, PlugConnected20Filled],
                    sessionCount || undefined,
                )}
                {onOpenLogs &&
                    (collapsed ? (
                        <Tooltip content={logLabel} relationship="label" positioning="after">
                            {logButton}
                        </Tooltip>
                    ) : (
                        logButton
                    ))}
            </nav>
            {!collapsed && visibleGroups.length > 0 && (
                <>
                    <button
                        type="button"
                        className={mergeClasses(styles.navItem, styles.groupToggle)}
                        aria-label={groupLabel}
                        aria-controls={groupListId}
                        aria-expanded={groupsExpanded}
                        onClick={() => setGroupsExpanded((value) => !value)}
                    >
                        <span className={styles.navLabel}>{groupLabel}</span>
                        <GroupToggleIcon />
                        <span className={mergeClasses(styles.navCount, styles.groupCount)}>
                            {visibleGroups.length}
                        </span>
                    </button>
                    <div
                        id={groupListId}
                        role="group"
                        aria-label={t('筛选环境', 'Filter profiles')}
                        className={styles.filters}
                        hidden={!groupsExpanded}
                    >
                        {groupsExpanded && (
                            <div className={styles.groupItems}>{visibleGroups.map(renderGroup)}</div>
                        )}
                    </div>
                </>
            )}
            <nav className={styles.bottomNav} aria-label={t('系统工具', 'System')}>
                {renderPrimaryItem(
                    'trash',
                    t('回收站', 'Trash'),
                    [Delete20Regular, Delete20Filled],
                    trashCount > 0 ? trashCount : undefined,
                )}
                {renderPrimaryItem(
                    'settings',
                    t('设置', 'Settings'),
                    [Settings20Regular, Settings20Filled],
                    undefined,
                    settingsBadge,
                    settingsBadgeTooltip,
                )}
            </nav>
        </aside>
    );
};

export default NavigationSidebar;
