import React from 'react';
import {
    Button,
    MenuItemRadio,
    MenuItemCheckbox,
    Input,
    Menu,
    MenuDivider,
    MenuItem,
    MenuList,
    MenuPopover,
    MenuTrigger,
    Popover,
    PopoverSurface,
    PopoverTrigger,
    Select,
    mergeClasses,
    tokens,
} from '@fluentui/react-components';
import {
    AddRegular,
    ArrowMinimizeRegular,
    ArrowResetRegular,
    ArrowSortRegular,
    ArrowSortDownRegular,
    ArrowSortUpRegular,
    ArrowImportRegular,
    PanelRightExpandRegular,
    ChevronDownRegular,
    DeleteRegular,
    DismissRegular,
    EditRegular,
    GridRegular,
    MaximizeRegular,
    MoreHorizontalRegular,
    SearchRegular,
    SplitVerticalRegular,
    SquareMultipleRegular,
    TableSettingsRegular,
    TagRegular,
    WindowNewRegular,
} from '@fluentui/react-icons';
import type { DisplayOption, OptionalEnvColumn, WindowArrangeMode } from '../../types';
import {
    type EnvStatusFilter,
    type EnvSortKey,
    type EnvSortOrder,
    OPTIONAL_COLUMNS,
} from '../../hooks/useEnvironmentsWorkspace';
import { useI18n } from '../../i18n';
import { getTagStyle } from '../../theme/semanticColors';
import type { TagFilterMode } from '../../utils/environmentTags';
import EnvironmentOverview from './EnvironmentOverview';
import type { EnvironmentsStyles } from './environmentsStyles';

export interface EnvironmentsToolbarProps {
    styles: EnvironmentsStyles;
    headingTitle: string;
    workbenchOpen: boolean;
    onToggleWorkbench: () => void;
    onImportProfiles: () => void;
    hasRequests: boolean;
    favoritesOnly: boolean;
    allGroups: string[];
    onSelectGroup: (group: string) => void;
    currentGroup: string;
    narrowWindow: boolean;
    showCards: boolean;
    onShowCardsChange: (show: boolean) => void;
    counts: Record<EnvStatusFilter, number>;
    allRunningCount: number;
    closingAll: boolean;
    tilingWindows?: boolean;
    consoleDocked?: boolean;
    displays?: DisplayOption[];
    targetDisplayId?: number | null;
    onTargetDisplayChange?: (displayId: number | null) => void;
    onRefreshDisplays?: () => void;
    search: string;
    onSearchChange: (value: string) => void;
    statusFilter: EnvStatusFilter;
    onStatusFilterChange: (value: EnvStatusFilter) => void;
    tagStats: Array<{ tag: string; count: number }>;
    selectedTags: string[];
    onClearSelectedTags: () => void;
    tagFilterMode: TagFilterMode;
    onTagFilterModeChange: React.Dispatch<React.SetStateAction<TagFilterMode>>;
    onToggleTagFilter: (tag: string) => void;
    optionalColumns: OptionalEnvColumn[];
    onToggleOptionalColumn: (col: OptionalEnvColumn) => void;
    sortBy: EnvSortKey;
    onSortByChange: (next: EnvSortKey) => void;
    sortOrder: EnvSortOrder;
    onSortOrderChange: React.Dispatch<React.SetStateAction<EnvSortOrder>>;
    onCreateClick: () => void;
    onTileWindows?: (mode?: WindowArrangeMode) => void;
    onRequestRenameGroup?: (groupName: string) => void;
    onRequestDeleteGroup?: (groupName: string) => void;
}

const EnvironmentsToolbar: React.FC<EnvironmentsToolbarProps> = ({
    styles,
    headingTitle,
    showCards,
    onShowCardsChange,
    workbenchOpen,
    onToggleWorkbench,
    onImportProfiles,
    hasRequests,
    favoritesOnly,
    allGroups,
    onSelectGroup,
    currentGroup,
    narrowWindow,
    counts,
    allRunningCount,
    closingAll,
    tilingWindows = false,
    consoleDocked = false,
    displays = [],
    targetDisplayId = null,
    onTargetDisplayChange,
    onRefreshDisplays,
    search,
    onSearchChange,
    statusFilter,
    onStatusFilterChange,
    tagStats,
    selectedTags,
    onClearSelectedTags,
    tagFilterMode,
    onTagFilterModeChange,
    onToggleTagFilter,
    optionalColumns,
    onToggleOptionalColumn,
    sortBy,
    onSortByChange,
    sortOrder,
    onSortOrderChange,
    onCreateClick,
    onTileWindows,
    onRequestRenameGroup,
    onRequestDeleteGroup,
}) => {
    const { isEn, t } = useI18n();
    const tagLabel =
        selectedTags.length > 0
            ? t(`标签 (${selectedTags.length})`, `Tags (${selectedTags.length})`)
            : t('标签', 'Tags');
    const sortOptions = [
        ['lastUsed', t('最近使用', 'Last used')],
        ['createdAt', t('创建时间', 'Created at')],
        ['name', t('名称', 'Name')],
    ] as const;
    const sortLabel = sortOptions.find(([key]) => sortBy === key)?.[1];
    const sortHint =
        sortOrder === 'desc' ? t('改为升序', 'Sort ascending') : t('改为降序', 'Sort descending');

    return (
        <>
            <div className={styles.header}>
                <div className={styles.headingGroup}>
                    <h1 className={styles.title} title={headingTitle}>
                        {headingTitle}
                    </h1>
                </div>
                <div className={styles.headerActions}>
                    {allRunningCount === 0 && consoleDocked && onTileWindows && (
                        <Button
                            appearance="subtle"
                            icon={<ArrowResetRegular />}
                            disabled={tilingWindows}
                            aria-label={t('恢复主窗口', 'Reset Window')}
                            onClick={() => onTileWindows('reset-app-window')}
                        >
                            <span className="mc-env-arrange-label">
                                {t('恢复主窗口', 'Reset Window')}
                            </span>
                        </Button>
                    )}
                    {onTileWindows && (
                        <Menu
                            positioning="below-end"
                            checkedValues={{
                                display: [
                                    targetDisplayId !== null && targetDisplayId !== undefined
                                        ? String(targetDisplayId)
                                        : 'auto',
                                ],
                            }}
                            onCheckedValueChange={(_, data) => {
                                if (data.name === 'display' && onTargetDisplayChange) {
                                    const picked = data.checkedItems[0];
                                    onTargetDisplayChange(
                                        !picked || picked === 'auto' ? null : Number(picked),
                                    );
                                }
                            }}
                            onOpenChange={(_, data) => {
                                if (data.open) {
                                    onRefreshDisplays?.();
                                }
                            }}
                        >
                            <MenuTrigger disableButtonEnhancement>
                                <Button
                                    appearance="secondary"
                                    icon={<SquareMultipleRegular />}
                                    title={t('排列浏览器窗口', 'Arrange browser windows')}
                                    disabled={allRunningCount === 0 || tilingWindows || closingAll}
                                    aria-label={t('排列浏览器窗口', 'Arrange browser windows')}
                                >
                                    <span className="mc-env-arrange-label">
                                        {t('排列窗口', 'Arrange')}
                                    </span>
                                </Button>
                            </MenuTrigger>
                            <MenuPopover>
                                <MenuList>
                                    <MenuItem
                                        icon={<GridRegular />}
                                        onClick={() => onTileWindows('grid')}
                                    >
                                        {t('无缝宫格平铺', 'Seamless Grid')}
                                    </MenuItem>
                                    <MenuItem
                                        icon={<SplitVerticalRegular />}
                                        onClick={() => onTileWindows('split-grid')}
                                    >
                                        {t('分屏并排平铺', 'Split Beside Console')}
                                    </MenuItem>
                                    <MenuItem
                                        icon={<SquareMultipleRegular />}
                                        onClick={() => onTileWindows('stack')}
                                    >
                                        {t('统一尺寸堆叠', 'Uniform Stack')}
                                    </MenuItem>
                                    <MenuItem
                                        icon={<WindowNewRegular />}
                                        onClick={() => onTileWindows('cascade')}
                                    >
                                        {t('阶梯错位层叠', 'Cascade Windows')}
                                    </MenuItem>
                                    {displays.length > 1 && (
                                        <>
                                            <MenuDivider />
                                            <MenuItemRadio name="display" value="auto">
                                                {t(
                                                    '目标屏幕：跟随主窗口',
                                                    'Target Display: Follow Console',
                                                )}
                                            </MenuItemRadio>
                                            {displays.map((d) => (
                                                <MenuItemRadio
                                                    key={d.id}
                                                    name="display"
                                                    value={String(d.id)}
                                                >
                                                    {isEn
                                                        ? `${d.isPrimary ? 'Primary' : `Display ${d.index}`} (${d.width}×${d.height})`
                                                        : `${d.isPrimary ? '主屏幕' : `副屏 ${d.index}`} (${d.width}×${d.height})`}
                                                </MenuItemRadio>
                                            ))}
                                        </>
                                    )}
                                    <MenuDivider />
                                    <MenuItem
                                        icon={<ArrowMinimizeRegular />}
                                        onClick={() => onTileWindows('minimize')}
                                    >
                                        {t('最小化全部窗口', 'Minimize All')}
                                    </MenuItem>
                                    <MenuItem
                                        icon={<MaximizeRegular />}
                                        onClick={() => onTileWindows('restore')}
                                    >
                                        {t('恢复全部窗口', 'Restore All')}
                                    </MenuItem>
                                    <MenuDivider />
                                    <MenuItem
                                        icon={<ArrowResetRegular />}
                                        onClick={() => onTileWindows('reset-app-window')}
                                    >
                                        {t('恢复主窗口大小', 'Reset App Window')}
                                    </MenuItem>
                                </MenuList>
                            </MenuPopover>
                        </Menu>
                    )}
                    <div className={styles.createActions}>
                        <Button
                            appearance="primary"
                            icon={<AddRegular className="mc-create-icon" />}
                            onClick={onCreateClick}
                        >
                            {t('新建环境', 'New Profile')}
                        </Button>
                        <Menu positioning="below-end">
                            <MenuTrigger disableButtonEnhancement>
                                <Button
                                    appearance="primary"
                                    icon={<ChevronDownRegular />}
                                    aria-label={t('导入环境', 'Import profiles')}
                                    title={t('导入环境', 'Import profiles')}
                                />
                            </MenuTrigger>
                            <MenuPopover>
                                <MenuList>
                                    <MenuItem
                                        onClick={onImportProfiles}
                                        icon={<ArrowImportRegular />}
                                    >
                                        {t('导入环境…', 'Import profiles…')}
                                    </MenuItem>
                                </MenuList>
                            </MenuPopover>
                        </Menu>
                    </div>
                    {!workbenchOpen && (
                        <Button
                            id="ai-workbench-toggle"
                            appearance="secondary"
                            icon={<PanelRightExpandRegular />}
                            aria-label={t('AI 工作台', 'AI workbench')}
                            aria-expanded={false}
                            title={t('展开 AI 工作台', 'Expand AI workbench')}
                            onClick={onToggleWorkbench}
                        >
                            <span className="mc-env-workbench-label">
                                {t('AI 工作台', 'AI workbench')}
                            </span>
                            {hasRequests && (
                                <span
                                    className={styles.requestDot}
                                    aria-label={t('有待处理申请', 'Pending request')}
                                />
                            )}
                        </Button>
                    )}
                </div>
            </div>
            <EnvironmentOverview
                counts={counts}
                scoped={favoritesOnly || currentGroup !== '用户分组'}
                value={statusFilter}
                onChange={onStatusFilterChange}
            />

            <div className={mergeClasses('mc-env-tools', styles.toolbar)}>
                <Input
                    className={styles.searchInput}
                    aria-label={t('搜索环境', 'Search profiles')}
                    contentBefore={<SearchRegular />}
                    contentAfter={
                        search ? (
                            <Button
                                appearance="transparent"
                                size="small"
                                icon={<DismissRegular />}
                                aria-label={t('清空搜索', 'Clear search')}
                                onClick={() => onSearchChange('')}
                            />
                        ) : undefined
                    }
                    placeholder={t('搜索环境、分组或地区', 'Search name, group or region')}
                    title={t(
                        '按名称、分组、标签、代理、出口 IP、地区或备注搜索',
                        'Search by name, group, tags, proxy, exit IP, region or notes',
                    )}
                    value={search}
                    onChange={(_, data) => onSearchChange(data.value)}
                />
                {!favoritesOnly && (
                    <Select
                        className={styles.groupSelect}
                        aria-label={t('筛选分组', 'Filter by group')}
                        value={currentGroup}
                        onChange={(_, data) => onSelectGroup(data.value)}
                    >
                        <option value="用户分组">{t('全部分组', 'All groups')}</option>
                        {currentGroup !== '用户分组' && !allGroups.includes(currentGroup) && (
                            <option value={currentGroup}>{currentGroup}</option>
                        )}
                        {allGroups
                            .filter((group) => group !== '用户分组')
                            .map((group) => (
                                <option key={group} value={group}>
                                    {group}
                                </option>
                            ))}
                    </Select>
                )}
                <div className={styles.toolbarActions}>
                    {!favoritesOnly &&
                        currentGroup !== '用户分组' &&
                        (onRequestRenameGroup || onRequestDeleteGroup) && (
                            <Menu positioning="below-end">
                                <MenuTrigger disableButtonEnhancement>
                                    <Button
                                        appearance="subtle"
                                        icon={<MoreHorizontalRegular />}
                                        size="small"
                                        aria-label={t('管理分组', 'Manage group')}
                                        title={t('管理分组', 'Manage group')}
                                    >
                                        <span className="mc-env-control-label">
                                            {t('管理分组', 'Manage group')}
                                        </span>
                                    </Button>
                                </MenuTrigger>
                                <MenuPopover>
                                    <MenuList>
                                        {onRequestRenameGroup && (
                                            <MenuItem
                                                icon={<EditRegular />}
                                                onClick={() => onRequestRenameGroup(currentGroup)}
                                            >
                                                {t('重命名分组', 'Rename group')}
                                            </MenuItem>
                                        )}
                                        {onRequestDeleteGroup && (
                                            <MenuItem
                                                icon={<DeleteRegular />}
                                                onClick={() => onRequestDeleteGroup(currentGroup)}
                                            >
                                                {t('删除分组', 'Delete group')}
                                            </MenuItem>
                                        )}
                                    </MenuList>
                                </MenuPopover>
                            </Menu>
                        )}

                    {(tagStats.length > 0 || selectedTags.length > 0) && (
                        <Popover positioning="below-end">
                            <PopoverTrigger disableButtonEnhancement>
                                <Button
                                    appearance={selectedTags.length > 0 ? 'secondary' : 'subtle'}
                                    size="small"
                                    icon={<TagRegular />}
                                    aria-label={tagLabel}
                                    title={tagLabel}
                                >
                                    <span className="mc-env-control-label">{tagLabel}</span>
                                </Button>
                            </PopoverTrigger>
                            <PopoverSurface>
                                <div className={styles.tagPopoverBox}>
                                    <div className={styles.tagPopoverHeader}>
                                        <span
                                            style={{
                                                fontSize: 'var(--mc-font-size-meta)',
                                                fontWeight: 600,
                                                color: tokens.colorNeutralForeground2,
                                            }}
                                        >
                                            {t('按标签筛选', 'Filter by Tags')}
                                        </span>
                                        <div
                                            className={styles.tagModeGroup}
                                            role="group"
                                            aria-label={t('标签匹配逻辑', 'Tag match mode')}
                                        >
                                            <button
                                                type="button"
                                                className={mergeClasses(
                                                    styles.tagModeBtn,
                                                    tagFilterMode === 'all' &&
                                                        styles.tagModeBtnActive,
                                                )}
                                                aria-pressed={tagFilterMode === 'all'}
                                                onClick={() => onTagFilterModeChange('all')}
                                            >
                                                {t('全部 AND', 'All')}
                                            </button>
                                            <button
                                                type="button"
                                                className={mergeClasses(
                                                    styles.tagModeBtn,
                                                    tagFilterMode === 'any' &&
                                                        styles.tagModeBtnActive,
                                                )}
                                                aria-pressed={tagFilterMode === 'any'}
                                                onClick={() => onTagFilterModeChange('any')}
                                            >
                                                {t('任一 OR', 'Any')}
                                            </button>
                                        </div>
                                    </div>

                                    {tagStats.length === 0 ? (
                                        <span
                                            style={{
                                                fontSize: 'var(--mc-font-size-meta)',
                                                color: tokens.colorNeutralForeground3,
                                            }}
                                        >
                                            {t(
                                                '当前列表暂无标签，可在新建环境或右侧详情面板中为环境添加。',
                                                'No tags yet. Add tags when creating or editing a profile.',
                                            )}
                                        </span>
                                    ) : (
                                        <div className={styles.tagOptionList}>
                                            {tagStats.map(({ tag, count }) => {
                                                const active = selectedTags.some(
                                                    (item) =>
                                                        item.toLowerCase() === tag.toLowerCase(),
                                                );
                                                return (
                                                    <button
                                                        key={tag}
                                                        type="button"
                                                        className={mergeClasses(
                                                            styles.tagOptionChip,
                                                            active && styles.tagOptionChipActive,
                                                        )}
                                                        style={getTagStyle(tag)}
                                                        aria-pressed={active}
                                                        onClick={() => onToggleTagFilter(tag)}
                                                    >
                                                        <span>#{tag}</span>
                                                        <span
                                                            style={{
                                                                opacity: 0.75,
                                                                fontSize: '11px',
                                                            }}
                                                        >
                                                            {count}
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}

                                    {selectedTags.length > 0 && (
                                        <div
                                            style={{
                                                display: 'flex',
                                                justifyContent: 'flex-end',
                                            }}
                                        >
                                            <Button
                                                size="small"
                                                appearance="subtle"
                                                onClick={onClearSelectedTags}
                                            >
                                                {t('清空标签筛选', 'Clear Tag Filter')}
                                            </Button>
                                        </div>
                                    )}
                                </div>
                            </PopoverSurface>
                        </Popover>
                    )}
                    <Button
                        appearance="secondary"
                        size="small"
                        className="mc-env-sort"
                        icon={
                            sortOrder === 'desc' ? <ArrowSortDownRegular /> : <ArrowSortUpRegular />
                        }
                        onClick={() => onSortOrderChange(sortOrder === 'desc' ? 'asc' : 'desc')}
                        aria-label={`${sortLabel} · ${sortHint}`}
                        title={`${sortLabel} · ${sortHint}`}
                    >
                        <span className="mc-env-control-label">{sortLabel}</span>
                    </Button>
                    <Menu positioning="below-end">
                        <MenuTrigger disableButtonEnhancement>
                            <Button size="small" appearance="secondary" icon={<GridRegular />}>
                                {t('视图', 'View')} <ChevronDownRegular />
                            </Button>
                        </MenuTrigger>
                        <MenuPopover>
                            <MenuList checkedValues={{ layout: [showCards ? 'cards' : 'list'] }}>
                                <MenuItemRadio
                                    name="layout"
                                    value="cards"
                                    onClick={() => onShowCardsChange(true)}
                                >
                                    {t('卡片和列表', 'Cards and list')}
                                </MenuItemRadio>
                                <MenuItemRadio
                                    name="layout"
                                    value="list"
                                    onClick={() => onShowCardsChange(false)}
                                >
                                    {t('仅列表', 'List only')}
                                </MenuItemRadio>
                                <MenuDivider />
                                <Menu>
                                    <MenuTrigger disableButtonEnhancement>
                                        <MenuItem icon={<ArrowSortRegular />}>
                                            {t('排序方式', 'Sort by')}
                                        </MenuItem>
                                    </MenuTrigger>
                                    <MenuPopover>
                                        <MenuList>
                                            {sortOptions.map(([key, label]) => (
                                                <MenuItem
                                                    key={key}
                                                    onClick={() => {
                                                        const initial =
                                                            key === 'name' ? 'asc' : 'desc';
                                                        onSortOrderChange(
                                                            sortBy === key && sortOrder === initial
                                                                ? initial === 'asc'
                                                                    ? 'desc'
                                                                    : 'asc'
                                                                : initial,
                                                        );
                                                        onSortByChange(key);
                                                    }}
                                                >
                                                    {label}
                                                    {sortBy === key &&
                                                        (sortOrder === 'desc' ? ' ↓' : ' ↑')}
                                                </MenuItem>
                                            ))}
                                        </MenuList>
                                    </MenuPopover>
                                </Menu>
                                {!narrowWindow && (
                                    <Menu>
                                        <MenuTrigger disableButtonEnhancement>
                                            <MenuItem icon={<TableSettingsRegular />}>
                                                {t('显示列', 'Show columns')}
                                            </MenuItem>
                                        </MenuTrigger>
                                        <MenuPopover>
                                            <MenuList checkedValues={{ columns: optionalColumns }}>
                                                {OPTIONAL_COLUMNS.map((col) => (
                                                    <MenuItemCheckbox
                                                        key={col.key}
                                                        name="columns"
                                                        value={col.key}
                                                        onClick={() =>
                                                            onToggleOptionalColumn(col.key)
                                                        }
                                                    >
                                                        {isEn ? col.en : col.zh}
                                                    </MenuItemCheckbox>
                                                ))}
                                            </MenuList>
                                        </MenuPopover>
                                    </Menu>
                                )}
                            </MenuList>
                        </MenuPopover>
                    </Menu>
                </div>
            </div>

            {selectedTags.length > 0 && (
                <div
                    className={styles.activeTagBar}
                    aria-label={t('已启用标签筛选', 'Active tag filters')}
                >
                    <Button
                        size="small"
                        appearance="subtle"
                        onClick={() =>
                            onTagFilterModeChange((prev) => (prev === 'all' ? 'any' : 'all'))
                        }
                    >
                        {tagFilterMode === 'all'
                            ? t('同时包含 (AND)', 'Match All (AND)')
                            : t('包含任一 (OR)', 'Match Any (OR)')}
                    </Button>
                    {selectedTags.map((tag) => (
                        <button
                            key={tag}
                            type="button"
                            className={styles.activeTagChip}
                            style={getTagStyle(tag)}
                            title={t('点击移除此标签筛选', 'Click to remove tag filter')}
                            onClick={() => onToggleTagFilter(tag)}
                        >
                            <span>#{tag}</span>
                            <span aria-hidden="true">×</span>
                        </button>
                    ))}
                    <Button size="small" appearance="transparent" onClick={onClearSelectedTags}>
                        {t('清空', 'Clear')}
                    </Button>
                </div>
            )}
        </>
    );
};

export default EnvironmentsToolbar;
