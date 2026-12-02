import React from 'react';
import {
    Badge,
    Button,
    Checkbox,
    Menu,
    MenuDivider,
    MenuItem,
    MenuList,
    MenuPopover,
    MenuTrigger,
    Tooltip,
    mergeClasses,
    tokens,
} from '@fluentui/react-components';
import {
    CheckmarkCircleRegular,
    CopyRegular,
    DeleteRegular,
    DocumentTextRegular,
    FolderOpenRegular,
    KeyboardRegular,
    MoreHorizontalRegular,
    PanelRightRegular,
    PlayRegular,
    ShieldCheckmarkRegular,
    StopRegular,
} from '@fluentui/react-icons';
import EnvironmentQuickActions from './EnvironmentQuickActions';
import PrivacyBadge from './PrivacyBadge';
import FavoriteButton from './FavoriteButton';
import dayjs from 'dayjs';
import type {
    ChromeEnvironment,
    ManagedProxy,
    OptionalEnvColumn,
} from '../../types';
import { formatMemoryBytes } from '../../hooks/useEnvironmentsWorkspace';
import { useI18n } from '../../i18n';
import { getGroupStyle } from '../../theme/semanticColors';
import { formatProxyDisplayName } from '../../utils/proxyEditor';
import type { EnvironmentsStyles } from './environmentsStyles';

export interface EnvironmentTableRowProps {
    styles: EnvironmentsStyles;
    env: ChromeEnvironment;
    selected: boolean;
    favorite: boolean;
    onToggleFavorite: () => void;
    checked: boolean;
    narrowWindow: boolean;
    showGroupCol: boolean;
    showProxyCol: boolean;
    showLastUsedCol: boolean;
    activeOptionalCols: OptionalEnvColumn[];
    boundProxy: ManagedProxy | undefined;
    sharedProxyEnvs: ChromeEnvironment[];
    memoryBytes?: number;
    busy: boolean;
    selectionRowProps: React.HTMLAttributes<HTMLTableRowElement>;
    onToggleChecked: () => void;
    onSelect: () => void;
    onLocate: () => void;
    onOpenDetails: () => void;
    onOpenContextMenu: (event: React.MouseEvent) => void;
    onToggleTagFilter: (tag: string) => void;
    onRunToggle: () => void;
    onInspectHealth: () => void;
    onOpenHumanTyping?: () => void;
    onClone?: () => void;
    onOpenDataDir: () => void;
    onClearCheckpoint?: () => void;
    onInspectProxyLogs: (proxyId: string) => void;
    onDelete: () => void;
}

const EnvironmentTableRow: React.FC<EnvironmentTableRowProps> = ({
    styles,
    env,
    selected,
    checked,
    favorite,
    onToggleFavorite,
    narrowWindow,
    showGroupCol,
    showProxyCol,
    showLastUsedCol,
    activeOptionalCols,
    boundProxy,
    sharedProxyEnvs,
    memoryBytes,
    busy,
    selectionRowProps,
    onToggleChecked,
    onSelect,
    onLocate,
    onOpenDetails,
    onOpenContextMenu,
    onToggleTagFilter,
    onRunToggle,
    onInspectHealth,
    onOpenHumanTyping,
    onClone,
    onOpenDataDir,
    onClearCheckpoint,
    onInspectProxyLogs,
    onDelete,
}) => {
    const { isEn, t } = useI18n();

    const proxyDisplay = env.proxyId
        ? boundProxy
            ? formatProxyDisplayName(boundProxy, t)
            : t('代理已失效', 'Proxy Missing')
        : env.proxyLabel || env.proxy || t('全局默认', 'Global Default');
    const boundProtocolLabel = boundProxy
        ? boundProxy.protocol === 'direct'
            ? t('直连', 'Direct')
            : boundProxy.protocol.toUpperCase()
        : '';
    const proxySub = env.proxyId
        ? boundProxy
            ? boundProxy.status === 'running'
                ? `${boundProtocolLabel} · ${t('本地服务已启动', 'Running')}`
                : boundProxy.status === 'error'
                  ? `${boundProtocolLabel} · ${t('启动异常', 'Error')}`
                  : `${boundProtocolLabel} · ${t('按需启动', 'On demand')}`
            : t('请重新分配', 'Reassign required')
        : env.proxy
          ? t('手动代理', 'Manual proxy')
          : '';

    return (
        <tr
            {...selectionRowProps}
            aria-selected={selected}
            className={mergeClasses(styles.row, selected && styles.rowSelected)}
            onClick={onSelect}
            onContextMenu={onOpenContextMenu}
            onDoubleClick={() => {
                onSelect();
                onOpenDetails();
            }}
        >
            <td
                className={styles.td}
                style={{
                    width: '44px',
                    paddingLeft: '14px',
                    paddingRight: '4px',
                    overflow: 'visible',
                    textOverflow: 'clip',
                }}
                onClick={(event) => event.stopPropagation()}
            >
                <Checkbox
                    checked={checked}
                    style={{ marginLeft: '-2px' }}
                    aria-label={
                        isEn
                            ? `Select ${env.name}`
                            : `选择 ${env.name}`
                    }
                    onChange={onToggleChecked}
                />
            </td>
            <td className={styles.td}>
                <div className={styles.nameTextWrap}>
                    <span className={styles.namePrimary} title={env.name}>
                        <FavoriteButton name={env.name} checked={favorite} onToggle={onToggleFavorite} />
                        <span className={styles.clippedLabel}>{env.name}</span>
                        <PrivacyBadge engine={env.browserEngine} />
                    </span>
                    {Array.isArray(env.tags) && env.tags.length > 0 && (
                        <div className={styles.rowTagsWrap}>
                            {env.tags.slice(0, 3).map((tag) => (
                                <button
                                    key={tag}
                                    type="button"
                                    className={styles.rowTagChip}
                                    title={t(
                                        `按标签 #${tag} 筛选`,
                                        `Filter by tag #${tag}`,
                                    )}
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        onToggleTagFilter(tag);
                                    }}
                                >
                                    #{tag}
                                </button>
                            ))}
                            {env.tags.length > 3 && (
                                <Tooltip
                                    content={env.tags
                                        .map((tag) => `#${tag}`)
                                        .join(' ')}
                                    relationship="label"
                                >
                                    <span className={styles.rowTagMore}>
                                        +{env.tags.length - 3}
                                    </span>
                                </Tooltip>
                            )}
                        </div>
                    )}
                    {(narrowWindow || (env.notes && !activeOptionalCols.includes('notes'))) && (
                        <span
                            className={styles.nameSub}
                            style={
                                narrowWindow &&
                                env.proxyId &&
                                sharedProxyEnvs.length > 1
                                    ? {
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: '4px',
                                          maxWidth: '100%',
                                      }
                                    : undefined
                            }
                        >
                            <span
                                style={{
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                }}
                            >
                                {narrowWindow
                                    ? `${env.groupName} · ${proxyDisplay}`
                                    : env.notes}
                            </span>
                            {narrowWindow &&
                                env.proxyId &&
                                sharedProxyEnvs.length > 1 && (
                                    <Tooltip
                                        content={
                                            isEn
                                                ? `Proxy reuse warning: ${sharedProxyEnvs.length} profiles share this proxy (${sharedProxyEnvs.map((e) => e.name).join(', ')})`
                                                : `代理查重提醒：共 ${sharedProxyEnvs.length} 个环境共用此代理（${sharedProxyEnvs.map((e) => e.name).join('、')}）`
                                        }
                                        relationship="description"
                                    >
                                        <span
                                            style={{
                                                fontSize: '12px',
                                                fontWeight: 600,
                                                padding: '0 4px',
                                                borderRadius: '4px',
                                                flexShrink: 0,
                                                backgroundColor:
                                                    tokens.colorPaletteYellowBackground1,
                                                color: tokens.colorPaletteYellowForeground2,
                                            }}
                                        >
                                            {isEn ? 'Shared×' : '共用×'}
                                            {sharedProxyEnvs.length}
                                        </span>
                                    </Tooltip>
                                )}
                        </span>
                    )}
                </div>
            </td>
            <td className={styles.td}>
                <div
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '2px',
                        alignItems: 'flex-start',
                        lineHeight: '14px',
                    }}
                >
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                            flexWrap: 'wrap',
                        }}
                    >
                        {env.isRunning ? (
                            <>
                                <Badge appearance="tint" color="success" size="small">
                                    {t('运行中', 'Running')}
                                </Badge>
                                {(env.activeCdpSessions ?? 0) > 0 && (
                                    <Badge appearance="tint" color="brand" size="small">
                                        {t('AI 控制中', 'AI Active')}
                                    </Badge>
                                )}
                            </>
                        ) : (
                            <span className={styles.statusStopped}>
                                {t('未运行', 'Stopped')}
                            </span>
                        )}
                        {env.lease && (env.activeCdpSessions ?? 0) === 0 && (
                            <Tooltip
                                content={
                                    isEn
                                        ? `Leased by ${env.lease.owner} (${env.lease.remainingSeconds}s remaining)`
                                        : `已由 ${env.lease.owner} 租用（剩余 ${env.lease.remainingSeconds} 秒）`
                                }
                                relationship="description"
                            >
                                <Badge appearance="outline" color="informative" size="small">
                                    {t('已租用', 'Leased')}
                                </Badge>
                            </Tooltip>
                        )}
                        {env.checkpoint && (
                            <Tooltip
                                content={
                                    env.checkpoint.message
                                        ? `${env.checkpoint.message}`
                                        : isEn
                                          ? 'Flagged by AI agent for attention'
                                          : '已由 AI 标记为待处理状态'
                                }
                                relationship="description"
                            >
                                <Badge
                                    appearance="tint"
                                    color={
                                        env.checkpoint.kind === 'rate_limited' ||
                                        env.checkpoint.kind === 'attention'
                                            ? 'warning'
                                            : 'danger'
                                    }
                                    size="small"
                                >
                                    {env.checkpoint.kind === 'captcha'
                                        ? t('需人工验证', 'Verification')
                                        : env.checkpoint.kind === 'two_factor'
                                          ? t('需二次验证', '2FA Required')
                                          : env.checkpoint.kind ===
                                              'auth_expired'
                                            ? t('登录失效', 'Session Expired')
                                            : env.checkpoint.kind ===
                                                'rate_limited'
                                              ? t('触发限流', 'Rate Limited')
                                              : t('待处理', 'Needs Attention')}
                                </Badge>
                            </Tooltip>
                        )}
                    </div>
                    {env.isRunning && memoryBytes && (
                        <span
                            style={{
                                fontSize: 'var(--mc-font-size-meta)',
                                lineHeight: tokens.lineHeightBase200,
                                color: tokens.colorNeutralForeground3,
                                fontVariantNumeric: 'tabular-nums',
                            }}
                        >
                            {formatMemoryBytes(memoryBytes)}
                        </span>
                    )}
                </div>
            </td>
            {showGroupCol && (
                <td className={styles.td}>
                    <span
                        className={styles.groupLabel}
                        style={{ color: getGroupStyle(env.groupName).color }}
                        title={env.groupName}
                    >
                        <span aria-hidden="true" className={styles.groupDot} />
                        <span className={styles.clippedLabel}>
                            {env.groupName}
                        </span>
                    </span>
                </td>
            )}
            {showProxyCol && (
                <td
                    className={styles.td}
                    title={`${proxyDisplay}${proxySub ? ` (${proxySub})` : ''}`}
                >
                    <div className={styles.nameTextWrap}>
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '5px',
                                minWidth: 0,
                            }}
                        >
                            <span
                                className={styles.clippedLabel}
                                style={{
                                    color:
                                        env.proxyId ||
                                        env.proxy ||
                                        env.proxyLabel
                                            ? undefined
                                            : tokens.colorNeutralForeground3,
                                }}
                            >
                                {proxyDisplay}
                            </span>
                            {env.proxyId && sharedProxyEnvs.length > 1 && (
                                <Tooltip
                                    content={
                                        isEn
                                            ? `Proxy reuse warning: ${sharedProxyEnvs.length} profiles share this proxy (${sharedProxyEnvs.map((e) => e.name).join(', ')})`
                                            : `代理查重提醒：共 ${sharedProxyEnvs.length} 个环境共用此代理（${sharedProxyEnvs.map((e) => e.name).join('、')}）`
                                    }
                                    relationship="description"
                                >
                                    <span
                                        style={{
                                            fontSize: '12px',
                                            fontWeight: 600,
                                            padding: '0 4px',
                                            borderRadius: '4px',
                                            flexShrink: 0,
                                            backgroundColor:
                                                tokens.colorPaletteYellowBackground1,
                                            color: tokens.colorPaletteYellowForeground2,
                                        }}
                                    >
                                        {isEn ? 'Shared×' : '共用×'}
                                        {sharedProxyEnvs.length}
                                    </span>
                                </Tooltip>
                            )}
                        </div>
                        {proxySub && (
                            <span
                                className={styles.proxySubRow}
                                style={
                                    boundProxy?.status === 'error'
                                        ? {
                                              color: tokens.colorStatusDangerForeground1,
                                          }
                                        : undefined
                                }
                            >
                                {boundProxy?.status === 'running' && (
                                    <span className={styles.miniGreenDot} />
                                )}
                                <span
                                    style={{
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                    }}
                                >
                                    {proxySub}
                                </span>
                            </span>
                        )}
                    </div>
                </td>
            )}
            {activeOptionalCols.includes('timezone') && (
                <td
                    className={mergeClasses(styles.td, styles.muted)}
                    title={env.timezone || ''}
                >
                    {env.timezone || '-'}
                </td>
            )}
            {activeOptionalCols.includes('language') && (
                <td className={mergeClasses(styles.td, styles.muted)}>
                    {env.language || '-'}
                </td>
            )}
            {activeOptionalCols.includes('notes') && (
                <td
                    className={mergeClasses(styles.td, styles.muted)}
                    title={env.notes || ''}
                >
                    {env.notes || '-'}
                </td>
            )}
            {activeOptionalCols.includes('createdAt') && (
                <td className={mergeClasses(styles.td, styles.muted)}>
                    {env.createdAt
                        ? dayjs(env.createdAt).format('MM-DD HH:mm')
                        : '-'}
                </td>
            )}
            {activeOptionalCols.includes('id') && (
                <td
                    className={mergeClasses(styles.td, styles.mono)}
                    title={env.id}
                >
                    {env.id.slice(0, 8)}
                </td>
            )}
            {showLastUsedCol && (
                <td className={mergeClasses(styles.td, styles.muted)}>
                    {env.lastUsed
                        ? dayjs(env.lastUsed).format('MM-DD HH:mm')
                        : '-'}
                </td>
            )}
            <td
                className={mergeClasses(styles.td, styles.actionsTd)}
                onClick={(event) => event.stopPropagation()}
            >
                <div className={styles.actionCell} onDoubleClick={event => event.stopPropagation()}>
                    <EnvironmentQuickActions name={env.name} running={Boolean(env.isRunning)}
                        busy={busy} onRunToggle={onRunToggle} onLocate={onLocate} />
                    <Menu positioning="below-end">
                        <MenuTrigger disableButtonEnhancement>
                            <Button
                                size="small"
                                appearance="subtle"
                                className="mc-environment-row-menu"
                                icon={<MoreHorizontalRegular />}
                                aria-label={
                                    isEn
                                        ? `More actions for ${env.name}`
                                        : `更多操作 ${env.name}`
                                }
                            />
                        </MenuTrigger>
                        <MenuPopover>
                            <MenuList>
                                <MenuItem
                                    icon={
                                        env.isRunning ? (
                                            <StopRegular />
                                        ) : (
                                            <PlayRegular />
                                        )
                                    }
                                    onClick={onRunToggle}
                                >
                                    {env.isRunning
                                        ? t('关闭环境', 'Stop')
                                        : t('启动环境', 'Launch')}
                                </MenuItem>
                                <MenuItem
                                    icon={<PanelRightRegular />}
                                    onClick={() => {
                                        onSelect();
                                        onOpenDetails();
                                    }}
                                >
                                    {t('查看详情', 'Details')}
                                </MenuItem>
                                <MenuItem
                                    icon={<ShieldCheckmarkRegular />}
                                    onClick={onInspectHealth}
                                >
                                    {t('安全自检', 'Health Check')}
                                </MenuItem>
                                {onOpenHumanTyping && (
                                    <MenuItem
                                        icon={<KeyboardRegular />}
                                        disabled={!env.isRunning}
                                        onClick={onOpenHumanTyping}
                                    >
                                        {t('拟人输入', 'Type as Human')}
                                    </MenuItem>
                                )}
                                {onClone && (
                                    <MenuItem
                                        icon={<CopyRegular />}
                                        onClick={onClone}
                                    >
                                        {t('克隆环境', 'Clone')}
                                    </MenuItem>
                                )}
                                {env.checkpoint && onClearCheckpoint && (
                                    <MenuItem
                                        icon={<CheckmarkCircleRegular />}
                                        onClick={onClearCheckpoint}
                                    >
                                        {t('清除待处理标记', 'Clear Status Flag')}
                                    </MenuItem>
                                )}
                                <MenuItem
                                    icon={<FolderOpenRegular />}
                                    onClick={onOpenDataDir}
                                >
                                    {t('打开数据目录', 'Open Folder')}
                                </MenuItem>
                                {env.proxyId && (
                                    <MenuItem
                                        icon={<DocumentTextRegular />}
                                        onClick={() =>
                                            onInspectProxyLogs(env.proxyId!)
                                        }
                                    >
                                        {t('查看代理日志', 'Proxy Logs')}
                                    </MenuItem>
                                )}
                                <MenuDivider />
                                <MenuItem
                                    icon={<DeleteRegular />}
                                    style={{
                                        color: tokens.colorPaletteRedForeground1,
                                    }}
                                    onClick={onDelete}
                                >
                                    {t('移入回收站', 'Move to Trash')}
                                </MenuItem>
                            </MenuList>
                        </MenuPopover>
                    </Menu>
                </div>
            </td>
        </tr>
    );
};

export default EnvironmentTableRow;
