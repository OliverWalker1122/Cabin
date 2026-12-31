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
    CodeRegular,
    PlugConnectedRegular,
    LockClosedRegular,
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
import type { ChromeEnvironment, ManagedProxy, OptionalEnvColumn } from '../../types';
import { formatMemoryBytes } from '../../hooks/useEnvironmentsWorkspace';
import { useI18n } from '../../i18n';
import { getGroupStyle } from '../../theme/semanticColors';
import type { AssistanceRequest } from '../../types/vault';
import { assistanceStatus, canReviewFill, clientLabel } from '../../utils/assistanceStatus';
import EnvironmentProxyCell from './EnvironmentProxyCell';
import ProfileMark from './ProfileMark';
import type { EnvironmentsStyles } from './environmentsStyles';

export interface EnvironmentTableRowProps {
    styles: EnvironmentsStyles;
    env: ChromeEnvironment;
    updateAvailable?: boolean;
    selected: boolean;
    favorite: boolean;
    onToggleFavorite: () => void;
    checked: boolean;
    compactActions: boolean;
    iconsOnly: boolean;
    showAgentCol: boolean;
    client?: string;
    request?: AssistanceRequest;
    onReviewRequest?: (requestId: string) => void;
    proxyIssue: boolean;
    duplicateExitCount?: number;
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
    onInspectProxyLogs: (proxyId: string) => void;
    onDelete: () => void;
}

const EnvironmentTableRow: React.FC<EnvironmentTableRowProps> = ({
    styles,
    env,
    updateAvailable,
    selected,
    checked,
    favorite,
    onToggleFavorite,
    compactActions,
    iconsOnly,
    showAgentCol,
    client,
    request,
    onReviewRequest,
    proxyIssue,
    duplicateExitCount,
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
    onInspectProxyLogs,
    onDelete,
}) => {
    const { isEn, t } = useI18n();
    const updateHint = env.recoveryRequired ? t('升级处理中', 'Update pending')
        : env.pendingKernelId ? t('待升级', 'Scheduled')
        : env.failedKernelId ? t('升级失败', 'Update failed')
        : updateAvailable && (env.kernelUpdatePolicy || 'notify') === 'notify'
            ? t('可升级', 'Update available') : '';

    const reviewing = canReviewFill(request);
    const statusTitle = request
        ? assistanceStatus(request, t)
        : proxyIssue
          ? t('代理异常', 'Proxy issue')
          : env.isRunning
            ? t('运行中', 'Running')
            : t('未运行', 'Stopped');
    const status = request
        ? assistanceStatus(request, t, 'short')
        : proxyIssue && !showAgentCol
          ? t('代理异常', 'Error')
          : statusTitle;
    const paused = request?.protected;
    const agent = paused ? t('已暂停', 'Paused') : client ? clientLabel(client) : '';
    const agentLabel =
        paused && request.clientId ? `${clientLabel(request.clientId)} · ${agent}` : agent;
    const session = agent ? (
        <span className={mergeClasses(styles.agent, paused && styles.muted)} title={agentLabel}>
            {paused ? (
                <LockClosedRegular />
            ) : client === 'Pi' ? (
                <span aria-hidden="true">π</span>
            ) : client === 'Codex' ? (
                <CodeRegular />
            ) : (
                <PlugConnectedRegular />
            )}
            <span className={styles.clippedLabel}>{agent}</span>
        </span>
    ) : null;
    const proxy = (
        <EnvironmentProxyCell
            styles={styles}
            env={env}
            proxy={boundProxy}
            sharedProfiles={sharedProxyEnvs}
            duplicateExits={duplicateExitCount}
            issue={proxyIssue}
            compact={!showProxyCol}
        />
    );
    const caption =
        (!activeOptionalCols.includes('notes') && env.notes) || (!showGroupCol && env.groupName);
    const hasTags = Array.isArray(env.tags) && env.tags.length > 0;
    const statusClass = mergeClasses(
        styles.status,
        request || proxyIssue ? styles.warning : env.isRunning && styles.running,
    );
    const memory = env.isRunning ? formatMemoryBytes(memoryBytes) : '';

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
                    aria-label={isEn ? `Select ${env.name}` : `选择 ${env.name}`}
                    onChange={onToggleChecked}
                />
            </td>
            <td className={styles.td}>
                <div className={styles.identity}>
                    <ProfileMark id={env.id} />
                    <div className={styles.nameTextWrap}>
                        <span className={styles.namePrimary} title={env.name}>
                            <span className={styles.clippedLabel}>{env.name}</span>
                            <FavoriteButton
                                name={env.name}
                                checked={favorite}
                                onToggle={onToggleFavorite}
                            />
                        </span>
                        {(env.browserEngine === 'fingerprint-chromium' || hasTags || caption) && (
                            <div className={styles.rowTagsWrap}>
                                <PrivacyBadge engine={env.browserEngine} />
                                {updateHint && <Badge appearance="tint" size="small"
                                    color={env.failedKernelId ? 'warning' : 'brand'}>{updateHint}</Badge>}
                                {hasTags ? (
                                    <>
                                        {env.tags.slice(0, 3).map((tag) => (
                                            <button
                                                key={tag}
                                                type="button"
                                                className={styles.rowTagChip}
                                                title={t(
                                                    `按标签 #${tag} 筛选`,
                                                    `Filter by tag #${tag}`,
                                                )}
                                                onDoubleClick={(event) => event.stopPropagation()}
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
                                                content={env.tags.map((tag) => `#${tag}`).join(' ')}
                                                relationship="label"
                                            >
                                                <span className={styles.rowTagMore}>
                                                    +{env.tags.length - 3}
                                                </span>
                                            </Tooltip>
                                        )}
                                    </>
                                ) : (
                                    caption && (
                                        <span className={styles.nameSub} title={caption}>
                                            {caption}
                                        </span>
                                    )
                                )}
                            </div>
                        )}
                        {!showProxyCol && proxy}
                    </div>
                </div>
            </td>
            <td className={styles.td}>
                <div className={styles.nameTextWrap}>
                    {request && reviewing && onReviewRequest ? (
                        <button
                            type="button"
                            className={mergeClasses(statusClass, styles.review)}
                            title={statusTitle}
                            aria-label={t(
                                `核对 ${env.name} 的填写申请`,
                                `Review fill for ${env.name}`,
                            )}
                            onDoubleClick={(event) => event.stopPropagation()}
                            onClick={(event) => {
                                event.stopPropagation();
                                onReviewRequest(request.requestId);
                            }}
                        >
                            <span className={styles.clippedLabel}>{status}</span>
                        </button>
                    ) : (
                        <span className={statusClass} title={statusTitle}>
                            <span className={styles.clippedLabel}>{status}</span>
                        </span>
                    )}
                    {!showAgentCol && session
                        ? session
                        : memory && <span className={styles.memory}>{memory}</span>}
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
                        <span className={styles.clippedLabel}>{env.groupName}</span>
                    </span>
                </td>
            )}
            {showProxyCol && <td className={styles.td}>{proxy}</td>}
            {showAgentCol && (
                <td className={styles.td}>{session || <span className={styles.muted}>—</span>}</td>
            )}
            {activeOptionalCols.includes('timezone') && (
                <td className={mergeClasses(styles.td, styles.muted)} title={env.timezone || ''}>
                    {env.timezone || '-'}
                </td>
            )}
            {activeOptionalCols.includes('language') && (
                <td className={mergeClasses(styles.td, styles.muted)}>{env.language || '-'}</td>
            )}
            {activeOptionalCols.includes('notes') && (
                <td className={mergeClasses(styles.td, styles.muted)} title={env.notes || ''}>
                    {env.notes || '-'}
                </td>
            )}
            {activeOptionalCols.includes('createdAt') && (
                <td className={mergeClasses(styles.td, styles.muted)}>
                    {env.createdAt ? dayjs(env.createdAt).format('MM-DD HH:mm') : '-'}
                </td>
            )}
            {activeOptionalCols.includes('id') && (
                <td className={mergeClasses(styles.td, styles.mono)} title={env.id}>
                    {env.id.slice(0, 8)}
                </td>
            )}
            {showLastUsedCol && (
                <td className={mergeClasses(styles.td, styles.muted)}>
                    {env.lastUsed ? dayjs(env.lastUsed).format('MM-DD HH:mm') : '-'}
                </td>
            )}
            <td
                className={mergeClasses(styles.td, styles.actionsTd)}
                onClick={(event) => event.stopPropagation()}
            >
                <div
                    className={styles.actionCell}
                    onDoubleClick={(event) => event.stopPropagation()}
                >
                    <EnvironmentQuickActions
                        name={env.name}
                        running={Boolean(env.isRunning)}
                        compact={compactActions}
                        iconsOnly={iconsOnly}
                        busy={busy}
                        onRunToggle={onRunToggle}
                        onLocate={onLocate}
                    />
                    <Menu positioning="below-end">
                        <MenuTrigger disableButtonEnhancement>
                            <Button
                                size="small"
                                appearance="subtle"
                                className="mc-environment-row-menu"
                                icon={<MoreHorizontalRegular />}
                                aria-label={
                                    isEn ? `More actions for ${env.name}` : `更多操作 ${env.name}`
                                }
                            />
                        </MenuTrigger>
                        <MenuPopover>
                            <MenuList>
                                <MenuItem
                                    icon={env.isRunning ? <StopRegular /> : <PlayRegular />}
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
                                    <MenuItem icon={<CopyRegular />} onClick={onClone}>
                                        {t('克隆环境', 'Clone')}
                                    </MenuItem>
                                )}
                                <MenuItem icon={<FolderOpenRegular />} onClick={onOpenDataDir}>
                                    {t('打开数据目录', 'Open Folder')}
                                </MenuItem>
                                {env.proxyId && (
                                    <MenuItem
                                        icon={<DocumentTextRegular />}
                                        onClick={() => onInspectProxyLogs(env.proxyId!)}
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
