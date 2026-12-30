import React, { useCallback, useEffect, useState } from 'react';
import {
    Badge,
    Button,
    Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
    Field,
    Input,
    Menu,
    MenuItem,
    MenuList,
    MenuPopover,
    MenuTrigger,
    MessageBar,
    MessageBarBody,
    ProgressBar,
    Select,
    Switch,
    Tooltip,
    mergeClasses,
} from '@fluentui/react-components';
import {
    ArrowDownloadRegular,
    ArrowSyncRegular,
    BoxRegular,
    CheckmarkCircleRegular,
    ChevronDownRegular,
    ChevronUpRegular,
    CopyRegular,
    DeleteRegular,
    FolderOpenRegular,
    GlobeRegular,
    MoreHorizontalRegular,
    OpenRegular,
    WindowMultipleRegular,
} from '@fluentui/react-icons';
import type {
    KernelDownloadProgress,
    KernelOpenDirTarget,
    KernelStatus,
    KernelUpdatePolicy,
    ManagedProxy,
    ProxyCoreInfo,
} from '../../types';
import { useNotification } from '../../contexts/NotificationContext';
import { getToneStyle } from '../../theme/semanticColors';
import { translateBackendMessage, useI18n } from '../../i18n';
import { kernelApi } from '../../services';
import { formatProxyDisplayName } from '../../utils/proxyEditor';
import { KernelUpdatePolicyField } from '../common/KernelUpdatePolicyField';
import InfoTip from '../common/InfoTip';
import ComponentReleaseLink, { ComponentEvidenceLink } from './ComponentReleaseLink';
import {
    cleanIpcError,
    formatBytes,
    formatDateTime,
    formatShortSha256,
} from './settingsShared';
import { useSettingsStyles } from './settingsStyles';

export interface ComponentsSettingsPanelProps {
    defaultPolicy: KernelUpdatePolicy;
    onDefaultPolicyChange: (policy: KernelUpdatePolicy) => void;
    autoCheckCatalog: boolean;
    onAutoCheckCatalogChange: (enabled: boolean) => void;
    coreInfo: ProxyCoreInfo | null;
    kernelStatus: KernelStatus | null;
    onKernelStatusChange: (status: KernelStatus) => void;
    managedProxies: ManagedProxy[];
    fallbackProxyEnabled: boolean;
    fallbackProxyAddress: string;
}

function isInteractiveClickTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    return Boolean(
        target.closest(
            'button, a, input, select, textarea, [role="menu"], [role="menuitem"]',
        ),
    );
}

interface CopyableMonoValueProps {
    value: string;
    displayValue?: string;
    showFullTooltip?: boolean;
    copyTooltip: string;
    copyAriaLabel: string;
    onCopy: () => void;
    rowClassName: string;
    monoClassName: string;
}

const CopyableMonoValue: React.FC<CopyableMonoValueProps> = ({
    value,
    displayValue,
    showFullTooltip = false,
    copyTooltip,
    copyAriaLabel,
    onCopy,
    rowClassName,
    monoClassName,
}) => {
    const textEl = (
        <span className={monoClassName}>{displayValue || value}</span>
    );
    return (
        <div className={rowClassName}>
            {showFullTooltip ? (
                <Tooltip content={value} relationship="label">
                    {textEl}
                </Tooltip>
            ) : (
                textEl
            )}
            <Tooltip content={copyTooltip} relationship="label">
                <Button
                    type="button"
                    size="small"
                    appearance="subtle"
                    icon={<CopyRegular />}
                    aria-label={copyAriaLabel}
                    onClick={onCopy}
                />
            </Tooltip>
        </div>
    );
};

interface ExpandToggleButtonProps {
    expanded: boolean;
    testId: string;
    expandLabel: string;
    collapseLabel: string;
    onToggle: () => void;
}

const ExpandToggleButton: React.FC<ExpandToggleButtonProps> = ({
    expanded,
    testId,
    expandLabel,
    collapseLabel,
    onToggle,
}) => (
    <Button
        type="button"
        size="small"
        appearance="subtle"
        data-testid={testId}
        aria-expanded={expanded}
        aria-label={expanded ? collapseLabel : expandLabel}
        icon={expanded ? <ChevronUpRegular /> : <ChevronDownRegular />}
        onClick={(e) => {
            e.stopPropagation();
            onToggle();
        }}
    />
);

const ComponentsSettingsPanel: React.FC<ComponentsSettingsPanelProps> = ({
    coreInfo,
    kernelStatus,
    onKernelStatusChange,
    defaultPolicy,
    onDefaultPolicyChange,
    autoCheckCatalog,
    onAutoCheckCatalogChange,
    managedProxies,
    fallbackProxyEnabled,
    fallbackProxyAddress,
}) => {
    const styles = useSettingsStyles();
    const { locale, isEn, t } = useI18n();
    const { showNotification } = useNotification();

    const [singboxExpanded, setSingboxExpanded] = useState(false);
    const [fpExpanded, setFpExpanded] = useState(false);
    const [chromeExpanded, setChromeExpanded] = useState(false);

    const [removal, setRemoval] = useState<{ items: { id: string; name: string }[]; obsolete: boolean } | null>(null);
    const [selectedRelease, setSelectedRelease] = useState('');
    const [downloadProxyChoice, setDownloadProxyChoice] =
        useState('__direct__');
    const [downloadingFp, setDownloadingFp] = useState(false);
    const [fpProgress, setFpProgress] = useState<KernelDownloadProgress | null>(
        null,
    );
    const [kernelBusy, setKernelBusy] = useState(false);
    const [refreshingFp, setRefreshingFp] = useState(false);
    const [kernelError, setKernelError] = useState('');

    const [selectedSingboxVersion, setSelectedSingboxVersion] = useState('');
    const [singboxProxyChoice, setSingboxProxyChoice] = useState('__direct__');
    const [downloadingSingbox, setDownloadingSingbox] = useState(false);
    const [singboxProgress, setSingboxProgress] =
        useState<KernelDownloadProgress | null>(null);
    const [singboxBusy, setSingboxBusy] = useState(false);
    const [refreshingSingbox, setRefreshingSingbox] = useState(false);
    const [singboxError, setSingboxError] = useState('');

    const [redetectingChrome, setRedetectingChrome] = useState(false);
    const [chromePath, setChromePath] = useState(
        kernelStatus?.systemChromePath || '',
    );
    const [chromeBusy, setChromeBusy] = useState(false);
    const [chromeError, setChromeError] = useState('');

    useEffect(() => {
        setChromePath(kernelStatus?.systemChromePath || '');
    }, [kernelStatus?.systemChromePath]);

    useEffect(() => {
        if (kernelStatus?.systemChromeAvailable === false)
            setChromeExpanded(true);
    }, [kernelStatus?.systemChromeAvailable]);

    useEffect(() => {
        const releases = kernelStatus?.availableReleases || [];
        if (selectedRelease && !releases.some((release) => release.id === selectedRelease)) {
            setSelectedRelease('');
        }
        const sbReleases = kernelStatus?.availableSingboxReleases || [];
        if (sbReleases.length > 0 && !selectedSingboxVersion) {
            const preferred =
                sbReleases.find((r) => r.recommended) || sbReleases[0];
            setSelectedSingboxVersion(preferred.version);
        }
    }, [kernelStatus, selectedRelease, selectedSingboxVersion]);

    useEffect(() => {
        return kernelApi.onDownloadProgress((progress) => {
            if (progress.target === 'sing-box') {
                setSingboxProgress(progress);
                if (progress.stage === 'done' || progress.stage === 'error') {
                    setDownloadingSingbox(false);
                }
            } else {
                setFpProgress(progress);
                if (progress.stage === 'done' || progress.stage === 'error') {
                    setDownloadingFp(false);
                }
            }
        });
    }, []);

    const installedFpList = [...(kernelStatus?.installedKernels || [])].sort((a, b) =>
        (a.provider || '').localeCompare(b.provider || '') || b.name.localeCompare(a.name, 'en', { numeric: true }));
    const obsolete = installedFpList.filter(item => item.replacementId);
    const activeFpKernel = installedFpList.find(
        (k) => k.selectable && k.id === kernelStatus?.activeKernelId,
    );
    const installedSingbox = kernelStatus?.installedSingbox || [];
    const activeSingboxCore = installedSingbox.find(
        (item) => item.id === kernelStatus?.activeSingboxId,
    );
    const singboxReady = Boolean(coreInfo?.available);
    const singboxSummary = kernelStatus?.updateSummary?.singbox;
    const fpSummary = kernelStatus?.updateSummary?.fingerprint;
    const catalog = kernelStatus?.catalog;
    const catalogBlocked = catalog?.source === 'invalid' || catalog?.source === 'expired';
    const revoked = installedFpList.filter(item => item.revoked);

    const recommendedSingboxRelease =
        (kernelStatus?.availableSingboxReleases || []).find(
            (r) => r.recommended,
        ) || kernelStatus?.availableSingboxReleases?.[0];
    const releases = [...(kernelStatus?.availableReleases || [])].sort((a, b) =>
        Number(b.recommended) - Number(a.recommended) ||
        Number(b.review === 'preview') - Number(a.review === 'preview') ||
        Number(b.supportsProxy) - Number(a.supportsProxy));
    const recommendedFpRelease = releases.find(r => r.id === activeFpKernel?.upgradeId) ||
        releases.find(r => r.recommended && (!activeFpKernel || r.provider === activeFpKernel.provider));
    const hasRecommendation = releases.some(r => r.recommended);
    const selectedFpRelease = selectedRelease
        ? releases.find((r) => r.id === selectedRelease)
        : recommendedFpRelease;

    const visibleSource = selectedFpRelease || activeFpKernel;
    const sources = visibleSource ? [visibleSource] : releases.filter((item, index) =>
        releases.findIndex(other => other.repository === item.repository) === index);
    const describeBuild = (item: { review: string; family?: string; supportsProxy?: boolean; supportsCdp?: boolean }) => {
        if (item.review === 'legacy') return t('历史兼容版', 'Legacy build');
        if (!item.family) return '';
        const family = item.family === 'gecko' ? 'Gecko' : 'Chromium';
        if (!item.supportsProxy && !item.supportsCdp) {
            return family + t(' · 仅限无代理桌面使用，不提供 CDP', ' · Desktop without a proxy or CDP');
        }
        return [family, item.supportsProxy ? t('支持代理', 'Proxy') : t('不支持代理', 'No proxy'),
            item.supportsCdp ? t('受保护的 CDP', 'Guarded CDP') : t('无 CDP', 'No CDP')].join(' · ');
    };
    const singboxNeedsAction = Boolean(
        !singboxReady || singboxSummary?.hasUpdate || downloadingSingbox,
    );
    const isFpInstalled = (id: string) => installedFpList.some(
        kernel => kernel.id === id && !kernel.missing && !kernel.integrityFailed,
    );
    const fpNeedsAction = releases.some(release => !isFpInstalled(release.id)) || downloadingFp;

    const buildFpDownloadProxyOptions = useCallback(() => {
        if (downloadProxyChoice === '__global__') {
            return { useGlobalProxy: true };
        }
        if (downloadProxyChoice && downloadProxyChoice !== '__direct__') {
            return { proxyId: downloadProxyChoice };
        }
        return undefined;
    }, [downloadProxyChoice]);

    const buildSingboxProxyOptions = useCallback(() => {
        if (singboxProxyChoice === '__global__') {
            return { useGlobalProxy: true };
        }
        return undefined;
    }, [singboxProxyChoice]);

    const handleCopyText = async (value: string, label: string) => {
        try {
            await navigator.clipboard.writeText(value);
            showNotification(
                'success',
                isEn ? `Copied ${label}` : `已复制${label}`,
            );
        } catch {
            showNotification(
                'error',
                t(
                    '复制失败，请手动选中复制',
                    'Copy failed. Select and copy manually.',
                ),
            );
        }
    };

    const handleOpenComponentDir = async (target: KernelOpenDirTarget) => {
        try {
            const opened = await kernelApi.openDir(target);
            if (!opened) {
                showNotification(
                    'error',
                    t('未找到可打开的本地路径', 'Local path not found'),
                );
            }
        } catch (err) {
            showNotification('error', cleanIpcError(err, locale));
        }
    };

    const handleRefreshSingbox = async () => {
        if (!kernelApi.isAvailable() || refreshingSingbox) return;
        try {
            setRefreshingSingbox(true);
            setSingboxError('');
            const next = await kernelApi.refreshSingboxReleases(
                buildSingboxProxyOptions(),
            );
            onKernelStatusChange(next);
            const sbInfo = next.updateSummary?.singbox;
            if (sbInfo?.hasUpdate && sbInfo.recommendedVersion) {
                showNotification(
                    'info',
                    isEn
                        ? `Recommended version v${sbInfo.recommendedVersion} is available`
                        : `发现可升级版本 v${sbInfo.recommendedVersion}`,
                );
            } else {
                const ver =
                    sbInfo?.currentVersion ||
                    coreInfo?.version ||
                    sbInfo?.recommendedVersion ||
                    '';
                showNotification(
                    'success',
                    isEn
                        ? `Proxy engine is up to date${ver ? ` (v${ver})` : ''}`
                        : `代理引擎已是受控清单推荐版本${ver ? `（v${ver}）` : ''}`,
                );
            }
        } catch (err) {
            setSingboxError(cleanIpcError(err, locale));
        } finally {
            setRefreshingSingbox(false);
        }
    };

    const handleRefreshFp = async () => {
        if (!kernelApi.isAvailable() || refreshingFp) return;
        try {
            setRefreshingFp(true);
            setKernelError('');
            const next = await kernelApi.refreshReleases(
                buildFpDownloadProxyOptions(),
            );
            onKernelStatusChange(next);
            if (next.installedKernels.some(item => item.revoked)) {
                showNotification('error', t('有已安装的内核被撤销，已阻止再次启动。', 'A revoked browser can no longer be launched.'));
                return;
            }
            const fpInfo = next.updateSummary?.fingerprint;
            if (fpInfo?.hasUpdate && fpInfo.recommendedVersion) {
                showNotification(
                    'info',
                    isEn
                        ? `Recommended update ${fpInfo.recommendedVersion} is available`
                        : `发现可升级版本 ${fpInfo.recommendedVersion}`,
                );
            } else if (!fpInfo?.recommendedVersion) {
                showNotification('info', t('暂无推荐版本，已安装的内核保持不变。', 'No recommended build. Installed browsers are unchanged.'));
            } else {
                const ver =
                    fpInfo?.currentVersion ||
                    activeFpKernel?.version ||
                    fpInfo?.recommendedVersion ||
                    '';
                showNotification(
                    'success',
                    isEn
                        ? `Privacy browser is up to date${ver ? ` (${ver})` : ''}`
                        : `防关联浏览器已是受控清单推荐版本${ver ? `（${ver}）` : ''}`,
                );
            }
        } catch (err) {
            setKernelError(cleanIpcError(err, locale));
        } finally {
            setRefreshingFp(false);
        }
    };

    const handleRedetectChrome = async () => {
        if (!kernelApi.isAvailable() || redetectingChrome || chromeBusy) return;
        try {
            setRedetectingChrome(true);
            setChromeError('');
            const next = await kernelApi.setSystemChromePath('');
            if (next) {
                onKernelStatusChange(next);
                setChromePath(next.systemChromePath);
                showNotification(
                    next.systemChromeAvailable ? 'success' : 'info',
                    next.systemChromeAvailable
                        ? t(
                              '已检测到本机标准 Chrome',
                              'Standard Chrome detected',
                          )
                        : t(
                              '仍未检测到本机 Google Chrome',
                              'Google Chrome not detected on this system',
                          ),
                );
            }
        } catch (err) {
            setChromeError(cleanIpcError(err, locale));
        } finally {
            setRedetectingChrome(false);
        }
    };

    const handleSelectChrome = async () => {
        if (chromeBusy || redetectingChrome) return;
        try {
            setChromeBusy(true);
            setChromeError('');
            const result = await kernelApi.selectSystemChrome();
            if (!result.canceled && result.filePaths[0])
                setChromePath(result.filePaths[0]);
        } catch (err) {
            setChromeError(cleanIpcError(err, locale));
        } finally {
            setChromeBusy(false);
        }
    };

    const handleSaveChrome = async () => {
        if (chromeBusy || redetectingChrome || !chromePath.trim()) return;
        try {
            setChromeBusy(true);
            setChromeError('');
            const next = await kernelApi.setSystemChromePath(chromePath);
            onKernelStatusChange(next);
            setChromePath(next.systemChromePath);
            showNotification(
                'success',
                t(
                    'Chrome 路径已保存，下次启动环境时生效',
                    'Chrome path saved. Applies to the next profile launch.',
                ),
            );
        } catch (err) {
            setChromeError(cleanIpcError(err, locale));
        } finally {
            setChromeBusy(false);
        }
    };

    const handleDownloadSingbox = async () => {
        const targetVersion =
            singboxSummary?.recommendedVersion || selectedSingboxVersion;
        if (!kernelApi.isAvailable() || !targetVersion) return;
        try {
            setDownloadingSingbox(true);
            setSingboxError('');
            setSingboxProgress({
                target: 'sing-box',
                version: targetVersion,
                stage: 'downloading',
                percent: 0,
                message: t('正在下载代理引擎…', 'Downloading proxy engine…'),
            });
            const res = await kernelApi.downloadSingbox(
                targetVersion,
                buildSingboxProxyOptions(),
            );
            onKernelStatusChange(res.status);
            showNotification(
                'success',
                isEn
                    ? `Proxy engine v${res.installed.version} is ready`
                    : `代理引擎 v${res.installed.version} 已安装就绪`,
            );
        } catch (err) {
            setSingboxError(cleanIpcError(err, locale));
        } finally {
            setDownloadingSingbox(false);
        }
    };

    const handleCancelSingboxDownload = async () => {
        await kernelApi.cancelDownload('sing-box');
        setDownloadingSingbox(false);
        setSingboxProgress(null);
    };

    const handleImportSingbox = async () => {
        if (!kernelApi.isAvailable()) return;
        try {
            setSingboxBusy(true);
            setSingboxError('');
            const res = await kernelApi.importLocalSingbox();
            onKernelStatusChange(res.status);
            if (!res.canceled && res.installed) {
                showNotification(
                    'success',
                    isEn
                        ? `Imported proxy engine: ${res.installed.name}`
                        : `已导入代理引擎：${res.installed.name}`,
                );
            }
        } catch (err) {
            setSingboxError(cleanIpcError(err, locale));
        } finally {
            setSingboxBusy(false);
        }
    };

    const handleSetActiveSingbox = async (id: string) => {
        if (!kernelApi.isAvailable()) return;
        try {
            setSingboxBusy(true);
            setSingboxError('');
            const next = await kernelApi.setActiveSingbox(id);
            onKernelStatusChange(next);
            showNotification(
                'success',
                t('已切换代理引擎', 'Switched proxy engine'),
            );
        } catch (err) {
            setSingboxError(cleanIpcError(err, locale));
        } finally {
            setSingboxBusy(false);
        }
    };

    const handleRemoveSingbox = async (id: string) => {
        if (!kernelApi.isAvailable()) return;
        try {
            setSingboxBusy(true);
            setSingboxError('');
            const next = await kernelApi.removeSingbox(id);
            onKernelStatusChange(next);
            showNotification(
                'success',
                t('已移除代理引擎', 'Removed proxy engine'),
            );
        } catch (err) {
            setSingboxError(cleanIpcError(err, locale));
        } finally {
            setSingboxBusy(false);
        }
    };

    const handleDownloadKernel = async () => {
        const targetVersion = selectedFpRelease?.id;
        if (!kernelApi.isAvailable() || !targetVersion) return;
        try {
            setDownloadingFp(true);
            setKernelError('');
            setFpProgress({
                target: 'fingerprint-chromium',
                version: targetVersion,
                stage: 'downloading',
                percent: 0,
                message: t(
                    '正在下载防关联浏览器…',
                    'Downloading privacy browser…',
                ),
            });
            const result = await kernelApi.download(
                targetVersion,
                buildFpDownloadProxyOptions(),
            );
            onKernelStatusChange(result.status);
            setSelectedRelease('');
            showNotification(
                'success',
                isEn
                    ? `Installed ${result.installed.name}. The default is unchanged.`
                    : `已安装 ${result.installed.name}，默认项未更改`,
            );
        } catch (err) {
            setKernelError(cleanIpcError(err, locale));
        } finally {
            setDownloadingFp(false);
        }
    };

    const handleCancelFpDownload = async () => {
        await kernelApi.cancelDownload('fingerprint-chromium');
        setDownloadingFp(false);
        setFpProgress(null);
    };

    const handleImportKernel = async (mode: 'file' | 'folder') => {
        if (!kernelApi.isAvailable()) return;
        try {
            setKernelBusy(true);
            setKernelError('');
            const res = await kernelApi.importLocal(mode);
            onKernelStatusChange(res.status);
            if (!res.canceled && res.installed) {
                showNotification(
                    'success',
                    isEn
                        ? `Imported browser: ${res.installed.name}`
                        : `已导入浏览器：${res.installed.name}`,
                );
            }
        } catch (err) {
            setKernelError(cleanIpcError(err, locale));
        } finally {
            setKernelBusy(false);
        }
    };

    const refreshKernelFailure = async (error: unknown) => {
        setKernelError(cleanIpcError(error, locale));
        const next = await kernelApi.getStatus().catch(() => null);
        if (next) onKernelStatusChange(next);
    };

    const handleVerifyKernel = async (kernelId: string) => {
        if (!kernelApi.isAvailable()) return;
        try {
            setKernelBusy(true);
            setKernelError('');
            const result = await kernelApi.verify(kernelId);
            onKernelStatusChange(result.status);
            showNotification(
                'success',
                isEn
                    ? `Verified ${result.files} files and links against the catalog.`
                    : `已核对 ${result.files} 项文件和链接，摘要与内置清单一致。`,
            );
        } catch (error) {
            await refreshKernelFailure(error);
        } finally {
            setKernelBusy(false);
        }
    };

    const handleSetActiveKernel = async (kernelId: string) => {
        if (!kernelApi.isAvailable()) return;
        try {
            setKernelBusy(true);
            setKernelError('');
            const next = await kernelApi.setActive(kernelId);
            onKernelStatusChange(next);
            showNotification(
                'success',
                t('新环境默认版本已更新，已有环境不变', 'Updated the default for new profiles. Existing profiles are unchanged.'),
            );
        } catch (err) {
            await refreshKernelFailure(err);
        } finally {
            setKernelBusy(false);
        }
    };

    const handleRemoveKernel = (kernelId: string) => {
        const item = installedFpList.find(entry => entry.id === kernelId);
        if (item) setRemoval({ items: [item], obsolete: false });
    };

    const confirmRemoval = async () => {
        if (!kernelApi.isAvailable() || !removal) return;
        try {
            setKernelBusy(true);
            setKernelError('');
            const next = removal.obsolete
                ? await kernelApi.removeSuperseded(removal.items.map(item => item.id))
                : await kernelApi.remove(removal.items[0].id);
            onKernelStatusChange(next);
            showNotification('success', t('已移除所选版本', 'Selected builds removed'));
        } catch (err) {
            await refreshKernelFailure(err);
        } finally {
            setRemoval(null);
            setKernelBusy(false);
        }
    };

    const importFileLabel = t('导入本地文件', 'Import Local File');
    const copyPathTip = t('复制路径', 'Copy path');
    const copyShaTip = t('复制完整摘要', 'Copy full SHA-256');
    const canUseFallbackProxy =
        fallbackProxyEnabled && Boolean(fallbackProxyAddress.trim());

    const activeSingboxVersion =
        activeSingboxCore?.version || coreInfo?.version || '';
    const activeSingboxInstalledAt = formatDateTime(
        activeSingboxCore?.installedAt,
        locale,
    );
    const activeFpInstalledAt = formatDateTime(
        activeFpKernel?.installedAt,
        locale,
    );

    const headerClass = mergeClasses(
        styles.cardHeader,
        styles.cardHeaderInteractive,
    );

    return (
        <>
            {/* 代理引擎 */}
            <div className={styles.card}>
                <div
                    className={headerClass}
                    onClick={(e) => {
                        if (isInteractiveClickTarget(e.target)) return;
                        setSingboxExpanded((prev) => !prev);
                    }}
                >
                    <div className={styles.cardTitleGroup}>
                        <BoxRegular
                            className={styles.sectionIcon}
                            style={getToneStyle('teal')}
                        />
                        <h2 className={styles.cardTitle}>
                            {t('代理引擎', 'Proxy Engine')}
                        </h2>
                        <InfoTip
                            content={t(
                                '内置 sing-box 代理转发核心，按需安装并自动完成 SHA-256 完整性校验',
                                'Built-in sing-box proxy core, installed on demand with automatic SHA-256 verification.',
                            )}
                        />
                    </div>

                    <div className={styles.componentRight}>
                        {singboxSummary?.hasUpdate ? (
                            <Badge appearance="tint" color="warning">
                                {isEn
                                    ? `v${singboxSummary.currentVersion} → v${singboxSummary.recommendedVersion}`
                                    : `可升级 v${singboxSummary.recommendedVersion}`}
                            </Badge>
                        ) : singboxReady ? (
                            <Badge appearance="tint" color="success">
                                {isEn
                                    ? `Ready · v${activeSingboxVersion}`
                                    : `已就绪 · v${activeSingboxVersion}`}
                            </Badge>
                        ) : (
                            <Badge appearance="tint" color="subtle">
                                {t('未安装', 'Not Installed')}
                            </Badge>
                        )}

                        <Menu>
                            <MenuTrigger disableButtonEnhancement>
                                <Button
                                    type="button"
                                    size="small"
                                    appearance="subtle"
                                    icon={<MoreHorizontalRegular />}
                                    aria-label={t('更多操作', 'More actions')}
                                />
                            </MenuTrigger>
                            <MenuPopover>
                                <MenuList>
                                    <MenuItem
                                        icon={<OpenRegular />}
                                        onClick={() =>
                                            void handleOpenComponentDir(
                                                'sing-box',
                                            )
                                        }
                                    >
                                        {t('打开所在位置', 'Open Location')}
                                    </MenuItem>
                                    <MenuItem
                                        icon={<FolderOpenRegular />}
                                        disabled={
                                            downloadingSingbox || singboxBusy
                                        }
                                        onClick={() =>
                                            void handleImportSingbox()
                                        }
                                    >
                                        {importFileLabel}
                                    </MenuItem>
                                    {activeSingboxCore && (
                                        <MenuItem
                                            icon={<DeleteRegular />}
                                            disabled={
                                                downloadingSingbox ||
                                                singboxBusy
                                            }
                                            onClick={() =>
                                                void handleRemoveSingbox(
                                                    activeSingboxCore.id,
                                                )
                                            }
                                        >
                                            {t('移除当前引擎', 'Remove Engine')}
                                        </MenuItem>
                                    )}
                                </MenuList>
                            </MenuPopover>
                        </Menu>

                        <ExpandToggleButton
                            expanded={singboxExpanded}
                            testId="component-toggle-singbox"
                            expandLabel={t(
                                '展开代理引擎详情',
                                'Show proxy engine details',
                            )}
                            collapseLabel={t(
                                '收起代理引擎详情',
                                'Hide proxy engine details',
                            )}
                            onToggle={() => setSingboxExpanded((prev) => !prev)}
                        />
                    </div>
                </div>

                {singboxError && (
                    <MessageBar intent="error" layout="multiline">
                        <MessageBarBody>
                            {translateBackendMessage(singboxError, locale)}
                        </MessageBarBody>
                    </MessageBar>
                )}

                <div className={styles.detailHint}>
                    <ComponentReleaseLink
                        component="sing-box"
                        version={
                            singboxNeedsAction
                                ? singboxSummary?.recommendedVersion ||
                                  selectedSingboxVersion
                                : activeSingboxCore?.version
                        }
                        testId="component-source-singbox"
                    />
                </div>

                {singboxExpanded && (
                    <div
                        className={styles.subPanel}
                        data-testid="component-details-singbox"
                    >
                        <div className={styles.infoGrid} data-selectable="true">
                            {singboxReady ? (
                                <>
                                    <span className={styles.infoKey}>
                                        {t('核心版本', 'Version')}
                                    </span>
                                    <div className={styles.detailValueRow}>
                                        <span className={styles.infoVal}>
                                            sing-box v{activeSingboxVersion}
                                        </span>
                                        {!singboxSummary?.hasUpdate &&
                                            singboxSummary?.recommendedVersion && (
                                                <Badge
                                                    size="small"
                                                    appearance="tint"
                                                    color="subtle"
                                                >
                                                    {t(
                                                        '推荐版本',
                                                        'Recommended',
                                                    )}
                                                </Badge>
                                            )}
                                    </div>

                                    <span className={styles.infoKey}>
                                        {t('安装来源', 'Source')}
                                    </span>
                                    <span className={styles.infoVal}>
                                        {activeSingboxCore?.source ===
                                        'github-release' ? (
                                            <ComponentReleaseLink
                                                component="sing-box"
                                                version={
                                                    activeSingboxCore.version
                                                }
                                                label={t(
                                                    'GitHub 官方发行版',
                                                    'Official GitHub Release',
                                                )}
                                            />
                                        ) : activeSingboxCore?.source ===
                                          'local-import' ? (
                                            t('本地导入', 'Local Import')
                                        ) : (
                                            t('内置核心', 'Bundled Core')
                                        )}
                                    </span>

                                    <span className={styles.infoKey}>
                                        {t('完整性校验', 'Verification')}
                                    </span>
                                    <div className={styles.detailValueRow}>
                                        <Badge
                                            size="small"
                                            appearance="tint"
                                            color={
                                                activeSingboxCore?.checksumVerified
                                                    ? 'success'
                                                    : 'subtle'
                                            }
                                        >
                                            {activeSingboxCore?.checksumVerified
                                                ? t(
                                                      'SHA-256 已校验',
                                                      'SHA-256 Verified',
                                                  )
                                                : t(
                                                      '本地文件已登记',
                                                      'Local File Registered',
                                                  )}
                                        </Badge>
                                    </div>

                                    {activeSingboxCore?.executableSha256 && (
                                        <>
                                            <span className={styles.infoKey}>
                                                {t('文件摘要', 'SHA-256')}
                                            </span>
                                            <CopyableMonoValue
                                                value={
                                                    activeSingboxCore.executableSha256
                                                }
                                                displayValue={formatShortSha256(
                                                    activeSingboxCore.executableSha256,
                                                )}
                                                showFullTooltip
                                                copyTooltip={copyShaTip}
                                                copyAriaLabel={t(
                                                    '复制文件摘要',
                                                    'Copy SHA-256',
                                                )}
                                                onCopy={() =>
                                                    void handleCopyText(
                                                        activeSingboxCore.executableSha256,
                                                        t(
                                                            '文件摘要',
                                                            'SHA-256',
                                                        ),
                                                    )
                                                }
                                                rowClassName={
                                                    styles.detailValueRow
                                                }
                                                monoClassName={styles.monoValue}
                                            />
                                        </>
                                    )}

                                    {activeSingboxCore?.sizeBytes ? (
                                        <>
                                            <span className={styles.infoKey}>
                                                {t('占用空间', 'Size')}
                                            </span>
                                            <span className={styles.infoVal}>
                                                {formatBytes(
                                                    activeSingboxCore.sizeBytes,
                                                )}
                                            </span>
                                        </>
                                    ) : null}

                                    {activeSingboxInstalledAt && (
                                        <>
                                            <span className={styles.infoKey}>
                                                {t('安装时间', 'Installed')}
                                            </span>
                                            <span className={styles.infoVal}>
                                                {activeSingboxInstalledAt}
                                            </span>
                                        </>
                                    )}

                                    {activeSingboxCore?.executablePath && (
                                        <>
                                            <span className={styles.infoKey}>
                                                {t('可执行路径', 'Executable')}
                                            </span>
                                            <CopyableMonoValue
                                                value={
                                                    activeSingboxCore.executablePath
                                                }
                                                copyTooltip={copyPathTip}
                                                copyAriaLabel={t(
                                                    '复制代理引擎路径',
                                                    'Copy proxy engine path',
                                                )}
                                                onCopy={() =>
                                                    void handleCopyText(
                                                        activeSingboxCore.executablePath,
                                                        t('路径', 'path'),
                                                    )
                                                }
                                                rowClassName={
                                                    styles.detailValueRow
                                                }
                                                monoClassName={styles.monoValue}
                                            />
                                        </>
                                    )}
                                </>
                            ) : (
                                <>
                                    {recommendedSingboxRelease && (
                                        <>
                                            <span className={styles.infoKey}>
                                                {t('推荐版本', 'Recommended')}
                                            </span>
                                            <span className={styles.infoVal}>
                                                sing-box v
                                                {
                                                    recommendedSingboxRelease.version
                                                }
                                            </span>

                                            {recommendedSingboxRelease.sizeBytes ? (
                                                <>
                                                    <span
                                                        className={
                                                            styles.infoKey
                                                        }
                                                    >
                                                        {t(
                                                            '预计大小',
                                                            'Download Size',
                                                        )}
                                                    </span>
                                                    <span
                                                        className={
                                                            styles.infoVal
                                                        }
                                                    >
                                                        {formatBytes(
                                                            recommendedSingboxRelease.sizeBytes,
                                                        )}
                                                    </span>
                                                </>
                                            ) : null}

                                            {recommendedSingboxRelease.sha256 && (
                                                <>
                                                    <span
                                                        className={
                                                            styles.infoKey
                                                        }
                                                    >
                                                        {t(
                                                            '官方摘要',
                                                            'Official SHA-256',
                                                        )}
                                                    </span>
                                                    <CopyableMonoValue
                                                        value={
                                                            recommendedSingboxRelease.sha256
                                                        }
                                                        displayValue={formatShortSha256(
                                                            recommendedSingboxRelease.sha256,
                                                        )}
                                                        showFullTooltip
                                                        copyTooltip={copyShaTip}
                                                        copyAriaLabel={t(
                                                            '复制官方摘要',
                                                            'Copy official SHA-256',
                                                        )}
                                                        onCopy={() =>
                                                            void handleCopyText(
                                                                recommendedSingboxRelease.sha256,
                                                                t(
                                                                    '官方摘要',
                                                                    'SHA-256',
                                                                ),
                                                            )
                                                        }
                                                        rowClassName={
                                                            styles.detailValueRow
                                                        }
                                                        monoClassName={
                                                            styles.monoValue
                                                        }
                                                    />
                                                </>
                                            )}
                                        </>
                                    )}

                                    {kernelStatus?.singboxDir && (
                                        <>
                                            <span className={styles.infoKey}>
                                                {t('安装目录', 'Install Dir')}
                                            </span>
                                            <span className={styles.monoValue}>
                                                {kernelStatus.singboxDir}
                                            </span>
                                        </>
                                    )}

                                    <span className={styles.infoKey}>
                                        {t('安全策略', 'Security')}
                                    </span>
                                    <span className={styles.infoVal}>
                                        {t(
                                            '仅从 GitHub 官方发行版下载并强制校验 SHA-256 摘要',
                                            'Downloaded exclusively from official GitHub Releases with strict SHA-256 verification.',
                                        )}
                                    </span>
                                </>
                            )}
                        </div>

                        <div className={styles.detailFooter}>
                            <div className={styles.detailActions}>
                                <Button
                                    type="button"
                                    size="small"
                                    appearance="subtle"
                                    disabled={
                                        refreshingSingbox ||
                                        downloadingSingbox ||
                                        singboxBusy
                                    }
                                    icon={<ArrowSyncRegular />}
                                    onClick={() => void handleRefreshSingbox()}
                                >
                                    {refreshingSingbox
                                        ? t('检查中…', 'Checking…')
                                        : t('检查版本', 'Check Version')}
                                </Button>
                                <Button
                                    type="button"
                                    size="small"
                                    appearance="subtle"
                                    icon={<OpenRegular />}
                                    onClick={() =>
                                        void handleOpenComponentDir('sing-box')
                                    }
                                >
                                    {t('定位文件', 'Reveal File')}
                                </Button>
                            </div>
                            {installedSingbox.length > 0 && (
                                <span className={styles.detailHint}>
                                    {isEn
                                        ? `${installedSingbox.length} installed`
                                        : `已安装 ${installedSingbox.length} 个版本`}
                                </span>
                            )}
                        </div>
                    </div>
                )}

                {installedSingbox.length > 1 && (
                    <div className={styles.listStack}>
                        {installedSingbox.map((item) => {
                            const isActive =
                                item.id === kernelStatus?.activeSingboxId;
                            return (
                                <div key={item.id} className={styles.listItem}>
                                    <span className={styles.listItemTitle}>
                                        {item.name}
                                    </span>
                                    <div className={styles.componentRight}>
                                        {isActive ? (
                                            <Badge
                                                appearance="tint"
                                                color="brand"
                                            >
                                                {t('当前使用', 'Active')}
                                            </Badge>
                                        ) : (
                                            <Button
                                                type="button"
                                                size="small"
                                                appearance="outline"
                                                disabled={singboxBusy}
                                                icon={
                                                    <CheckmarkCircleRegular />
                                                }
                                                onClick={() =>
                                                    void handleSetActiveSingbox(
                                                        item.id,
                                                    )
                                                }
                                            >
                                                {t('启用', 'Use')}
                                            </Button>
                                        )}
                                        <Button
                                            type="button"
                                            size="small"
                                            appearance="subtle"
                                            icon={<DeleteRegular />}
                                            disabled={singboxBusy}
                                            aria-label={t('移除版本', 'Remove')}
                                            onClick={() =>
                                                void handleRemoveSingbox(
                                                    item.id,
                                                )
                                            }
                                        />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}

                {singboxNeedsAction && (
                    <div className={styles.subPanel}>
                        <div className={styles.inlineAddRow}>
                            <Select
                                style={{ flex: 1, minWidth: '160px' }}
                                disabled={downloadingSingbox}
                                aria-label={t(
                                    'sing-box 下载连接方式',
                                    'sing-box download connection',
                                )}
                                value={singboxProxyChoice}
                                onChange={(_, data) =>
                                    setSingboxProxyChoice(data.value)
                                }
                            >
                                <option value="__direct__">
                                    {t('默认直连下载', 'Direct Download')}
                                </option>
                                {canUseFallbackProxy && (
                                    <option value="__global__">
                                        {t(
                                            '使用全局备用代理',
                                            'Use Fallback Proxy',
                                        )}
                                    </option>
                                )}
                            </Select>
                            <Button
                                type="button"
                                appearance="primary"
                                disabled={downloadingSingbox || singboxBusy}
                                icon={<ArrowDownloadRegular />}
                                onClick={() => void handleDownloadSingbox()}
                            >
                                {downloadingSingbox
                                    ? t('安装中…', 'Installing…')
                                    : singboxSummary?.hasUpdate
                                      ? t(
                                            `升级到 v${singboxSummary.recommendedVersion}`,
                                            `Upgrade to v${singboxSummary.recommendedVersion}`,
                                        )
                                      : t('立即安装', 'Install Now')}
                            </Button>
                        </div>

                        {downloadingSingbox && singboxProgress && (
                            <div className={styles.listStack}>
                                <div className={styles.row}>
                                    <span className={styles.listItemSub}>
                                        {singboxProgress.message
                                            ? translateBackendMessage(
                                                  singboxProgress.message,
                                                  locale,
                                              )
                                            : t('正在处理…', 'Processing…')}
                                        {singboxProgress.receivedBytes
                                            ? ` (${formatBytes(singboxProgress.receivedBytes)}${singboxProgress.totalBytes ? ` / ${formatBytes(singboxProgress.totalBytes)}` : ''})`
                                            : ''}
                                    </span>
                                    <Button
                                        type="button"
                                        size="small"
                                        appearance="subtle"
                                        onClick={() =>
                                            void handleCancelSingboxDownload()
                                        }
                                    >
                                        {t('取消', 'Cancel')}
                                    </Button>
                                </div>
                                <ProgressBar
                                    aria-label={t(
                                        'sing-box 下载进度',
                                        'sing-box download progress',
                                    )}
                                    value={
                                        singboxProgress.stage ===
                                            'downloading' &&
                                        singboxProgress.totalBytes
                                            ? singboxProgress.percent / 100
                                            : undefined
                                    }
                                />
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* 防关联浏览器 */}
            <div className={styles.card}>
                <div
                    className={headerClass}
                    onClick={(e) => {
                        if (isInteractiveClickTarget(e.target)) return;
                        setFpExpanded((prev) => !prev);
                    }}
                >
                    <div className={styles.cardTitleGroup}>
                        <WindowMultipleRegular
                            className={styles.sectionIcon}
                            style={getToneStyle('violet')}
                        />
                        <h2 className={styles.cardTitle}>
                            {t('防关联浏览器', 'Privacy Browser')}
                        </h2>
                        <InfoTip
                            content={t(
                                '每个环境独立绑定版本。切换默认项仅影响以后创建的环境。',
                                'Each profile pins its own build. A new default applies only to future profiles.',
                            )}
                        />
                    </div>

                    <div className={styles.componentRight}>
                        {fpSummary?.hasUpdate ? (
                            <Badge appearance="tint" color="warning">
                                {t('可升级', 'Update available')} · {recommendedFpRelease?.name || fpSummary.recommendedVersion}
                            </Badge>
                        ) : activeFpKernel ? (
                            <Badge appearance="tint" color="brand">
                                {t('新环境默认', 'Default')} · {activeFpKernel.name}
                            </Badge>
                        ) : (
                            <Badge appearance="tint" color="subtle">
                                {installedFpList.length ? t('未设默认', 'No default') : t('未安装', 'Not Installed')}
                            </Badge>
                        )}

                        <Menu>
                            <MenuTrigger disableButtonEnhancement>
                                <Button
                                    type="button"
                                    size="small"
                                    appearance="subtle"
                                    icon={<MoreHorizontalRegular />}
                                    aria-label={t('更多操作', 'More actions')}
                                />
                            </MenuTrigger>
                            <MenuPopover>
                                <MenuList>
                                    <MenuItem
                                        icon={<OpenRegular />}
                                        onClick={() =>
                                            void handleOpenComponentDir(
                                                'kernels',
                                            )
                                        }
                                    >
                                        {t('打开组件目录', 'Open Folder')}
                                    </MenuItem>
                                    <MenuItem
                                        icon={<FolderOpenRegular />}
                                        disabled={downloadingFp || kernelBusy}
                                        onClick={() =>
                                            void handleImportKernel('file')
                                        }
                                    >
                                        {importFileLabel}
                                    </MenuItem>
                                    <MenuItem
                                        icon={<FolderOpenRegular />}
                                        disabled={downloadingFp || kernelBusy}
                                        onClick={() =>
                                            void handleImportKernel('folder')
                                        }
                                    >
                                        {t('导入本地目录', 'Import Folder')}
                                    </MenuItem>
                                    {activeFpKernel && (
                                        <MenuItem
                                            icon={<DeleteRegular />}
                                            disabled={
                                                downloadingFp || kernelBusy || activeFpKernel.references > 0
                                            }
                                            onClick={() =>
                                                void handleRemoveKernel(
                                                    activeFpKernel.id,
                                                )
                                            }
                                        >
                                            {t(
                                                '移除当前浏览器',
                                                'Remove Browser',
                                            )}
                                        </MenuItem>
                                    )}
                                </MenuList>
                            </MenuPopover>
                        </Menu>

                        <ExpandToggleButton
                            expanded={fpExpanded}
                            testId="component-toggle-fingerprint"
                            expandLabel={t(
                                '展开防关联浏览器详情',
                                'Show privacy browser details',
                            )}
                            collapseLabel={t(
                                '收起防关联浏览器详情',
                                'Hide privacy browser details',
                            )}
                            onToggle={() => setFpExpanded((prev) => !prev)}
                        />
                    </div>
                </div>

                {kernelStatus?.manifestUnreadable && (
                    <MessageBar intent="error" layout="multiline">
                        <MessageBarBody>
                            {t('本机组件清单无法读取。请先从备份恢复 kernels/manifest.json，现有记录不会被覆盖。',
                                'Cannot read the component list. Restore kernels/manifest.json from backup. The existing file is preserved.')}
                        </MessageBarBody>
                    </MessageBar>
                )}
                {kernelError && (
                    <MessageBar intent="error" layout="multiline">
                        <MessageBarBody>
                            {translateBackendMessage(kernelError, locale)}
                        </MessageBarBody>
                    </MessageBar>
                )}

                <div className={styles.detailActions}>
                    {sources.map(source => (
                        <ComponentReleaseLink
                            key={source.id}
                            component="fingerprint-chromium"
                            repository={source.repository}
                            version={source.tag}
                            label={source.repository || source.name}
                            testId={visibleSource || source.provider === 'adryfish'
                                ? 'component-source-fingerprint' : 'component-source-' + source.provider}
                        />
                    ))}
                </div>
                <div className={styles.detailHint} data-testid="browser-catalog-status" aria-live="polite">
                    {catalog?.source === 'invalid'
                        ? t('清单缓存校验失败。请重新检查版本，受管内核已暂停启动。',
                            'Catalog verification failed. Check again to enable managed browsers.')
                        : catalog?.sequence
                            ? t('已验签清单 #', 'Verified catalog #') + catalog.sequence +
                                (catalog.expiresAt ? t(' · 有效期至 ', ' · Expires ') +
                                    new Date(catalog.expiresAt).toLocaleString(locale) : '')
                            : t('当前使用 Cabin 内置清单', 'Using the catalog included with Cabin')}
                    {catalog?.checkFailed && t(' · 最近一次联网检查失败', ' · Last online check failed')}
                </div>
                {catalog?.source === 'expired' && (
                    <MessageBar intent="warning" layout="multiline">
                        <MessageBarBody>
                            {t('清单已过期或系统时间异常。请检查版本。已安装且未撤销的内核仍可启动，暂停安装和升级。',
                                'Catalog expired or clock incorrect. Check again to install or upgrade. Existing non-revoked browsers can still launch.')}
                        </MessageBarBody>
                    </MessageBar>
                )}
                {revoked.length > 0 && (
                    <MessageBar intent="error" layout="multiline">
                        <MessageBarBody>
                            {t('已撤销，禁止再次启动。请关闭使用下列版本的环境。',
                                'Launch blocked. Close profiles using these revoked builds.')}
                            {' '}{revoked.map(item => item.name).join(', ')}
                        </MessageBarBody>
                    </MessageBar>
                )}
                <Switch
                    data-testid="auto-check-browser-catalog"
                    checked={autoCheckCatalog}
                    onChange={(_, data) => onAutoCheckCatalogChange(data.checked)}
                    label={t('启动时和每 12 小时联网检查版本清单', 'Check the catalog online at startup and every 12 hours')}
                />
                {autoCheckCatalog && (
                    <div className={styles.detailHint}>
                        {t('使用已启用的全局代理。仅获取 GitHub 上的签名清单，升级方式由每个环境决定。',
                            'Uses the global proxy when enabled. Fetches only the signed GitHub catalog. Each profile controls upgrades.')}
                    </div>
                )}
                {!catalogBlocked && !hasRecommendation && (
                    <div className={styles.detailHint} data-testid="no-recommended-kernel">
                        {t('暂无推荐版本。预览版需手动选择，安装后不会更换默认内核。敏感账户建议使用系统 Chrome。',
                            'No recommended build yet. Installing a preview keeps the current default. Use system Chrome for sensitive accounts.')}
                    </div>
                )}

                <KernelUpdatePolicyField forNewProfiles value={defaultPolicy} onChange={onDefaultPolicyChange} />

                {fpExpanded && (
                    <div
                        className={styles.subPanel}
                        data-testid="component-details-fingerprint"
                    >
                        <div className={styles.infoGrid} data-selectable="true">
                            {activeFpKernel ? (
                                <>
                                    <span className={styles.infoKey}>
                                        {t('完整版本', 'Version')}
                                    </span>
                                    <div className={styles.detailValueRow}>
                                        <span className={styles.infoVal}>
                                            {activeFpKernel.name}
                                        </span>
                                        {!fpSummary?.hasUpdate &&
                                            recommendedFpRelease?.id === activeFpKernel.id && (
                                                <Badge
                                                    size="small"
                                                    appearance="tint"
                                                    color="subtle"
                                                >
                                                    {t(
                                                        '推荐版本',
                                                        'Recommended',
                                                    )}
                                                </Badge>
                                            )}
                                    </div>

                                    <span className={styles.infoKey}>
                                        {t('安装来源', 'Source')}
                                    </span>
                                    <span className={styles.infoVal}>
                                        {activeFpKernel.source ===
                                        'github-release' ? (
                                            <ComponentReleaseLink
                                                component="fingerprint-chromium"
                                                repository={activeFpKernel.repository}
                                                version={activeFpKernel.tag}
                                                label={t(
                                                    'GitHub 官方发行版',
                                                    'Official GitHub Release',
                                                )}
                                            />
                                        ) : (
                                            t('本地导入', 'Local Import')
                                        )}
                                    </span>

                                    <span className={styles.infoKey}>
                                        {t('安全审计', 'Auditability')}
                                    </span>
                                    <div className={styles.detailValueRow}>
                                        <Badge
                                            size="small"
                                            appearance="tint"
                                            color={
                                                activeFpKernel.sourceAuditable
                                                    ? 'success'
                                                    : 'subtle'
                                            }
                                        >
                                            {activeFpKernel.sourceAuditable
                                                ? t(
                                                      '源码已公开',
                                                      'Source Auditable',
                                                  )
                                                : t(
                                                      '来源未核验',
                                                      'Unverified source',
                                                  )}
                                        </Badge>
                                        <Badge
                                            size="small"
                                            appearance="tint"
                                            color={
                                                activeFpKernel.checksumVerified
                                                    ? 'success'
                                                    : 'subtle'
                                            }
                                        >
                                            {activeFpKernel.checksumVerified
                                                ? t(
                                                      '归档摘要与清单一致',
                                                      'Archive digest matches catalog',
                                                  )
                                                : t(
                                                      '本地文件已登记',
                                                      'Local File Registered',
                                                  )}
                                        </Badge>
                                    </div>

                                    {activeFpKernel.executableSha256 && (
                                        <>
                                            <span className={styles.infoKey}>
                                                {t('文件摘要', 'SHA-256')}
                                            </span>
                                            <CopyableMonoValue
                                                value={
                                                    activeFpKernel.executableSha256
                                                }
                                                displayValue={formatShortSha256(
                                                    activeFpKernel.executableSha256,
                                                )}
                                                showFullTooltip
                                                copyTooltip={copyShaTip}
                                                copyAriaLabel={t(
                                                    '复制内核摘要',
                                                    'Copy kernel SHA-256',
                                                )}
                                                onCopy={() =>
                                                    void handleCopyText(
                                                        activeFpKernel.executableSha256,
                                                        t(
                                                            '文件摘要',
                                                            'SHA-256',
                                                        ),
                                                    )
                                                }
                                                rowClassName={
                                                    styles.detailValueRow
                                                }
                                                monoClassName={styles.monoValue}
                                            />
                                        </>
                                    )}

                                    {activeFpKernel.sizeBytes ? (
                                        <>
                                            <span className={styles.infoKey}>
                                                {t('占用空间', 'Size')}
                                            </span>
                                            <span className={styles.infoVal}>
                                                {formatBytes(
                                                    activeFpKernel.sizeBytes,
                                                )}
                                            </span>
                                        </>
                                    ) : null}

                                    {activeFpInstalledAt && (
                                        <>
                                            <span className={styles.infoKey}>
                                                {t('安装时间', 'Installed')}
                                            </span>
                                            <span className={styles.infoVal}>
                                                {activeFpInstalledAt}
                                            </span>
                                        </>
                                    )}

                                    <span className={styles.infoKey}>
                                        {t('可执行路径', 'Executable')}
                                    </span>
                                    <CopyableMonoValue
                                        value={activeFpKernel.executablePath}
                                        copyTooltip={copyPathTip}
                                        copyAriaLabel={t(
                                            '复制防关联浏览器路径',
                                            'Copy privacy browser path',
                                        )}
                                        onCopy={() =>
                                            void handleCopyText(
                                                activeFpKernel.executablePath,
                                                t('路径', 'path'),
                                            )
                                        }
                                        rowClassName={styles.detailValueRow}
                                        monoClassName={styles.monoValue}
                                    />
                                </>
                            ) : (
                                <>
                                    {recommendedFpRelease && (
                                        <>
                                            <span className={styles.infoKey}>
                                                {t('推荐版本', 'Recommended')}
                                            </span>
                                            <span className={styles.infoVal}>
                                                {recommendedFpRelease.name}
                                            </span>

                                            <span className={styles.infoKey}>
                                                {t('安全审计', 'Auditability')}
                                            </span>
                                            <div
                                                className={
                                                    styles.detailValueRow
                                                }
                                            >
                                                <Badge
                                                    size="small"
                                                    appearance="tint"
                                                    color={
                                                        recommendedFpRelease.sourceAuditable
                                                            ? 'success'
                                                            : 'subtle'
                                                    }
                                                >
                                                    {recommendedFpRelease.sourceAuditable
                                                        ? t(
                                                              '源码已公开',
                                                              'Source Auditable',
                                                          )
                                                        : t(
                                                              '延迟开源',
                                                              'Delayed Source',
                                                          )}
                                                </Badge>
                                            </div>

                                            {recommendedFpRelease.sizeBytes ? (
                                                <>
                                                    <span
                                                        className={
                                                            styles.infoKey
                                                        }
                                                    >
                                                        {t(
                                                            '安装包大小',
                                                            'Package Size',
                                                        )}
                                                    </span>
                                                    <span
                                                        className={
                                                            styles.infoVal
                                                        }
                                                    >
                                                        {formatBytes(
                                                            recommendedFpRelease.sizeBytes,
                                                        )}
                                                    </span>
                                                </>
                                            ) : null}

                                            {recommendedFpRelease.sha256 && (
                                                <>
                                                    <span
                                                        className={
                                                            styles.infoKey
                                                        }
                                                    >
                                                        {t(
                                                            '官方摘要',
                                                            'Official SHA-256',
                                                        )}
                                                    </span>
                                                    <CopyableMonoValue
                                                        value={
                                                            recommendedFpRelease.sha256
                                                        }
                                                        displayValue={formatShortSha256(
                                                            recommendedFpRelease.sha256,
                                                        )}
                                                        showFullTooltip
                                                        copyTooltip={copyShaTip}
                                                        copyAriaLabel={t(
                                                            '复制官方摘要',
                                                            'Copy official SHA-256',
                                                        )}
                                                        onCopy={() =>
                                                            void handleCopyText(
                                                                recommendedFpRelease.sha256 ||
                                                                    '',
                                                                t(
                                                                    '官方摘要',
                                                                    'SHA-256',
                                                                ),
                                                            )
                                                        }
                                                        rowClassName={
                                                            styles.detailValueRow
                                                        }
                                                        monoClassName={
                                                            styles.monoValue
                                                        }
                                                    />
                                                </>
                                            )}
                                        </>
                                    )}

                                    {kernelStatus?.kernelsDir && (
                                        <>
                                            <span className={styles.infoKey}>
                                                {t('组件目录', 'Kernels Dir')}
                                            </span>
                                            <span className={styles.monoValue}>
                                                {kernelStatus.kernelsDir}
                                            </span>
                                        </>
                                    )}

                                    <span className={styles.infoKey}>
                                        {t('隔离机制', 'Isolation')}
                                    </span>
                                    <span className={styles.infoVal}>
                                        {t(
                                            '原生 C++ 硬件指纹隔离，默认零扩展与零 JS 注入',
                                            'Native C++ hardware fingerprint isolation with zero extensions and zero JS hooks by default.',
                                        )}
                                    </span>
                                </>
                            )}
                        </div>

                        <div className={styles.detailFooter}>
                            <div className={styles.detailActions}>
                                <Button
                                    type="button"
                                    size="small"
                                    appearance="subtle"
                                    disabled={
                                        refreshingFp ||
                                        downloadingFp ||
                                        kernelBusy
                                    }
                                    icon={<ArrowSyncRegular />}
                                    onClick={() => void handleRefreshFp()}
                                >
                                    {refreshingFp
                                        ? t('检查中…', 'Checking…')
                                        : t('检查版本', 'Check Version')}
                                </Button>
                                <Button
                                    type="button"
                                    size="small"
                                    appearance="subtle"
                                    icon={<OpenRegular />}
                                    onClick={() =>
                                        void handleOpenComponentDir(
                                            activeFpKernel
                                                ? 'fingerprint-chromium'
                                                : 'kernels',
                                        )
                                    }
                                >
                                    {activeFpKernel
                                        ? t('定位文件', 'Reveal File')
                                        : t('打开组件目录', 'Open Folder')}
                                </Button>
                            </div>
                            {installedFpList.length > 0 && (
                                <span className={styles.detailHint}>
                                    {isEn
                                        ? `${installedFpList.length} installed`
                                        : `已安装 ${installedFpList.length} 个版本`}
                                </span>
                            )}
                        </div>
                    </div>
                )}

                {fpExpanded && [...releases, ...(kernelStatus?.candidates || [])].map((release) => (
                    <div className={styles.listItem} key={release.id} data-testid={`kernel-evidence-${release.id}`}>
                        <div className={styles.listItemMain}>
                            <span className={styles.listItemTitle}>{release.name}</span>
                            <div className={styles.detailHint}>
                                {release.testedProtocols?.length
                                    ? t('已实测 ', 'Tested ') + release.testedProtocols.join(' / ').toUpperCase()
                                    : release.protocol?.toUpperCase()} · {release.provenanceVerified
                                    ? t('已核验构建来源', 'Build provenance verified')
                                    : t('缺少构建来源证明', 'No build provenance')}
                                {release.revoked && t(' · 已撤销', ' · Revoked')}
                                {release.review === 'candidate' && t('，尚未开放使用', '. Not enabled.')}
                                {describeBuild(release) && ' · ' + describeBuild(release)}
                            </div>
                            <div className={styles.detailActions}>
                                <ComponentReleaseLink component="fingerprint-chromium"
                                    repository={release.repository} version={release.tag}
                                    label={t('上游发布页', 'Release')} />
                                {release.patchesUrl && (
                                    <ComponentEvidenceLink url={release.patchesUrl} label={t('源码补丁', 'Source patches')} />
                                )}
                                {release.attestationUrl && (
                                    <ComponentEvidenceLink url={release.attestationUrl} label={t('构建证明', 'Attestation')} />
                                )}
                            </div>
                            {release.sha256 && (
                                <div className={styles.detailActions}>
                                    <span className={styles.detailHint}>{t('归档 SHA-256', 'Archive SHA-256')}</span>
                                    <CopyableMonoValue
                                        value={release.sha256}
                                        displayValue={formatShortSha256(release.sha256)}
                                        showFullTooltip
                                        copyTooltip={copyShaTip}
                                        copyAriaLabel={t('复制归档摘要', 'Copy archive SHA-256') + ' ' + release.name}
                                        onCopy={() => void handleCopyText(release.sha256 || '', 'SHA-256')}
                                        rowClassName={styles.detailValueRow}
                                        monoClassName={styles.monoValue}
                                    />
                                </div>
                            )}
                        </div>
                    </div>
                ))}
                {installedFpList.length > 0 && (
                    <div className={styles.listStack}>
                        {installedFpList.map((kernel) => {
                            const isActive =
                                kernel.selectable && kernel.id === kernelStatus?.activeKernelId;
                            return (
                                <div
                                    key={kernel.id}
                                    className={styles.listItem}
                                >
                                    <div className={styles.listItemMain}>
                                        <span className={styles.listItemTitle}>{kernel.name}</span>
                                        <span className={styles.detailHint}>
                                            {kernel.revoked
                                                ? t('已撤销，已禁止启动', 'Revoked. Launch blocked.')
                                                : kernel.missing
                                                ? t('文件缺失，请恢复原版本', 'Files missing. Restore this version.')
                                                : kernel.integrityFailed
                                                    ? t('校验失败，已阻止启动，请恢复原版本', 'Verification failed. Restore this version to launch.')
                                                    : kernel.selectable
                                                        ? t('启动时校验文件', 'Files checked at launch')
                                                        : t('来源未核验，已禁止启动', 'Unverified source. Launch blocked.')}
                                            {describeBuild(kernel) && ' · ' + describeBuild(kernel)}
                                            {' · '}{kernel.references} {t('个环境引用', 'profile references')}
                                            {kernel.upgradeId && ' · ' + t('有推荐更新', 'Update available')}
                                        </span>
                                    </div>
                                    <div className={styles.componentRight}>
                                        {kernel.sourceAuditable && !kernel.missing && (
                                            <Button
                                                type="button"
                                                size="small"
                                                appearance="subtle"
                                                disabled={kernelBusy || downloadingFp}
                                                onClick={() => void handleVerifyKernel(kernel.id)}
                                            >
                                                {t('校验文件', 'Verify files')}
                                            </Button>
                                        )}
                                        {isActive ? (
                                            <Badge
                                                appearance="tint"
                                                color="brand"
                                            >
                                                {t('新环境默认', 'Default')}
                                            </Badge>
                                        ) : (
                                            <Button
                                                type="button"
                                                size="small"
                                                appearance="outline"
                                                disabled={kernelBusy || !kernel.selectable}
                                                icon={
                                                    <CheckmarkCircleRegular />
                                                }
                                                onClick={() =>
                                                    void handleSetActiveKernel(
                                                        kernel.id,
                                                    )
                                                }
                                            >
                                                {t('设为默认', 'Set default')}
                                            </Button>
                                        )}
                                        <Button
                                            type="button"
                                            size="small"
                                            appearance="subtle"
                                            icon={<DeleteRegular />}
                                            disabled={kernelBusy || kernel.references > 0}
                                            aria-label={t('移除版本', 'Remove')}
                                            onClick={() =>
                                                void handleRemoveKernel(
                                                    kernel.id,
                                                )
                                            }
                                        />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}

                {obsolete.length > 0 && (
                    <div className={styles.detailActions}>
                        <Button type="button" size="small" disabled={downloadingFp || kernelBusy}
                            onClick={() => setRemoval({ items: obsolete, obsolete: true })}>
                            {t('清理闲置旧版', 'Clean up unused builds')} · {obsolete.length}
                        </Button>
                    </div>
                )}
                {removal && (
                    <Dialog open modalType="alert" onOpenChange={(_, data) => { if (!data.open && !kernelBusy) setRemoval(null); }}>
                        <DialogSurface><DialogBody>
                            <DialogTitle>{t('移除以下内核版本？', 'Remove these browser builds?')}</DialogTitle>
                            <DialogContent>
                                <ul>{removal.items.map(item => <li key={item.id}>{item.name}</li>)}</ul>
                                {removal.obsolete
                                    ? t('删除前将重新核验新旧安装，保留默认版本、环境和恢复点所需的内核。',
                                        'Both builds will be verified again. Defaults and builds needed for profiles or restore points are kept.')
                                    : t('将删除 Cabin 托管的安装文件。外部目录只移除登记，环境数据保留。',
                                        'Cabin will delete its managed installation. External folders and profile data are preserved.')}
                                {removal.items.some(item => item.id === kernelStatus?.activeKernelId) &&
                                    <p>{t('移除后需要重新指定新环境的默认内核。', 'Choose a new default after removal.')}</p>}
                            </DialogContent>
                            <DialogActions>
                                <Button type="button" disabled={kernelBusy} onClick={() => setRemoval(null)}>{t('取消', 'Cancel')}</Button>
                                <Button type="button" disabled={kernelBusy} appearance="primary" onClick={() => void confirmRemoval()}>
                                    {kernelBusy ? t('处理中…', 'Working…') : t('确认移除', 'Remove builds')}
                                </Button>
                            </DialogActions>
                        </DialogBody></DialogSurface>
                    </Dialog>
                )}
                {fpNeedsAction && (
                    <div className={styles.subPanel}>
                        <Select
                            aria-label={t('选择内核版本', 'Select browser build')}
                            value={selectedFpRelease?.id || ''}
                            disabled={downloadingFp || kernelBusy}
                            onChange={(_, data) => setSelectedRelease(data.value)}
                        >
                            <option value="" disabled>{t('选择要安装的版本', 'Choose a build to install')}</option>
                            {releases.map((release) => (
                                <option key={release.id} value={release.id}
                                    disabled={isFpInstalled(release.id)}>
                                    {release.name}
                                </option>
                            ))}
                        </Select>
                        {selectedFpRelease && (
                            <div className={styles.detailHint} data-testid="selected-build-capabilities">
                                {describeBuild(selectedFpRelease)}
                                {selectedFpRelease.sizeBytes ? ' · ' + formatBytes(selectedFpRelease.sizeBytes) : ''}
                                {selectedFpRelease.separateProfile &&
                                    t('。独立保存浏览数据，切换内核后需单独登录。', '. Separate data. Sign in again when switching browsers.')}
                            </div>
                        )}
                        <div className={styles.inlineAddRow}>
                            <Select
                                style={{ flex: 1, minWidth: '160px' }}
                                disabled={downloadingFp}
                                aria-label={t(
                                    '浏览器内核下载连接方式',
                                    'Browser engine download connection',
                                )}
                                value={downloadProxyChoice}
                                onChange={(_, data) =>
                                    setDownloadProxyChoice(data.value)
                                }
                            >
                                <option value="__direct__">
                                    {t('默认直连下载', 'Direct Download')}
                                </option>
                                {canUseFallbackProxy && (
                                    <option value="__global__">
                                        {t(
                                            '使用全局备用代理',
                                            'Use Fallback Proxy',
                                        )}
                                    </option>
                                )}
                                {singboxReady &&
                                    managedProxies.map((proxy) => (
                                        <option key={proxy.id} value={proxy.id}>
                                            {t('代理：', 'Proxy: ')}
                                            {formatProxyDisplayName(proxy, t)}
                                        </option>
                                    ))}
                            </Select>
                            <Button
                                type="button"
                                appearance="primary"
                                disabled={downloadingFp || kernelBusy || !selectedFpRelease ||
                                    isFpInstalled(selectedFpRelease.id)}
                                icon={<ArrowDownloadRegular />}
                                onClick={() => void handleDownloadKernel()}
                            >
                                {downloadingFp ? t('安装中…', 'Installing…') : t('仅安装', 'Install only')}
                            </Button>
                        </div>

                        {downloadingFp && fpProgress && (
                            <div className={styles.listStack}>
                                <div className={styles.row}>
                                    <span className={styles.listItemSub}>
                                        {fpProgress.message
                                            ? translateBackendMessage(
                                                  fpProgress.message,
                                                  locale,
                                              )
                                            : t('正在处理…', 'Processing…')}
                                        {fpProgress.receivedBytes
                                            ? ` (${formatBytes(fpProgress.receivedBytes)}${fpProgress.totalBytes ? ` / ${formatBytes(fpProgress.totalBytes)}` : ''})`
                                            : ''}
                                    </span>
                                    <Button
                                        type="button"
                                        size="small"
                                        appearance="subtle"
                                        onClick={() =>
                                            void handleCancelFpDownload()
                                        }
                                    >
                                        {t('取消', 'Cancel')}
                                    </Button>
                                </div>
                                <ProgressBar
                                    aria-label={t(
                                        '浏览器内核下载进度',
                                        'Browser engine download progress',
                                    )}
                                    value={
                                        fpProgress.stage === 'downloading' &&
                                        fpProgress.totalBytes
                                            ? fpProgress.percent / 100
                                            : undefined
                                    }
                                />
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* 标准 Chrome */}
            <div className={styles.card}>
                <div
                    className={headerClass}
                    onClick={(e) => {
                        if (isInteractiveClickTarget(e.target)) return;
                        setChromeExpanded((prev) => !prev);
                    }}
                >
                    <div className={styles.cardTitleGroup}>
                        <GlobeRegular
                            className={styles.sectionIcon}
                            style={getToneStyle('blue')}
                        />
                        <h2 className={styles.cardTitle}>
                            {t('标准 Chrome', 'Standard Chrome')}
                        </h2>
                        <InfoTip
                            content={t(
                                'Windows 和 macOS 启动前核对签名，Linux 检查系统安装路径的归属与写权限。',
                                'Checks the browser signature on Windows and macOS, and path ownership and permissions on Linux.',
                            )}
                        />
                    </div>

                    <div className={styles.componentRight}>
                        <Badge
                            appearance="tint"
                            color={
                                kernelStatus?.systemChromeAvailable
                                    ? 'success'
                                    : 'subtle'
                            }
                        >
                            {kernelStatus?.systemChromeAvailable
                                ? t('已就绪', 'Ready')
                                : t('未检测到', 'Not Found')}
                        </Badge>

                        <ExpandToggleButton
                            expanded={chromeExpanded}
                            testId="component-toggle-chrome"
                            expandLabel={t(
                                '展开标准 Chrome 详情',
                                'Show Standard Chrome details',
                            )}
                            collapseLabel={t(
                                '收起标准 Chrome 详情',
                                'Hide Standard Chrome details',
                            )}
                            onToggle={() => setChromeExpanded((prev) => !prev)}
                        />
                    </div>
                </div>

                {chromeExpanded && (
                    <div
                        className={styles.subPanel}
                        data-testid="component-details-chrome"
                    >
                        <div className={styles.infoGrid} data-selectable="true">
                            <span className={styles.infoKey}>
                                {t('检测状态', 'Status')}
                            </span>
                            <span className={styles.infoVal}>
                                {kernelStatus?.systemChromeAvailable
                                    ? t(
                                          '已检测到系统安装的 Google Chrome',
                                          'System Google Chrome detected',
                                      )
                                    : t(
                                          '未找到 Google Chrome，请在下方指定可执行文件',
                                          'Google Chrome not found. Specify its executable below.',
                                      )}
                            </span>

                            <span className={styles.infoKey}>
                                {t('适用场景', 'Recommended Use')}
                            </span>
                            <span className={styles.infoVal}>
                                {t(
                                    '敏感账号建议使用及时更新的官方浏览器。请通过系统或浏览器检查更新。',
                                    'Use an up-to-date official browser for sensitive accounts. Check for updates in the browser or operating system.',
                                )}
                            </span>

                            <span className={styles.infoKey}>
                                {t('隔离机制', 'Isolation')}
                            </span>
                            <span className={styles.infoVal}>
                                {t(
                                    '独立用户数据目录、严格代理防泄露与原生地区对齐',
                                    'Isolated user data directory, strict fail-closed proxy routing, and native locale alignment.',
                                )}
                            </span>

                            {kernelStatus?.systemChromePath && (
                                <>
                                    <span className={styles.infoKey}>
                                        {t('可执行路径', 'Executable')}
                                    </span>
                                    <CopyableMonoValue
                                        value={kernelStatus.systemChromePath}
                                        copyTooltip={copyPathTip}
                                        copyAriaLabel={t(
                                            '复制标准 Chrome 路径',
                                            'Copy Standard Chrome path',
                                        )}
                                        onCopy={() =>
                                            void handleCopyText(
                                                kernelStatus.systemChromePath,
                                                t('路径', 'path'),
                                            )
                                        }
                                        rowClassName={styles.detailValueRow}
                                        monoClassName={styles.monoValue}
                                    />
                                </>
                            )}
                        </div>

                        <Field
                            label={t('Chrome 可执行文件', 'Chrome executable')}
                            hint={t(
                                '支持非默认安装位置。保存后在下次启动环境时生效。',
                                'Supports custom install locations. Saved changes apply to the next profile launch.',
                            )}
                        >
                            <Input
                                value={chromePath}
                                disabled={chromeBusy || redetectingChrome}
                                data-testid="system-chrome-path"
                                placeholder={t(
                                    '输入 Chrome 可执行文件的完整路径',
                                    'Enter the full Chrome executable path',
                                )}
                                onChange={(_, data) => {
                                    setChromePath(data.value);
                                    setChromeError('');
                                }}
                            />
                        </Field>

                        {chromeError && (
                            <MessageBar intent="error" layout="multiline">
                                <MessageBarBody>{chromeError}</MessageBarBody>
                            </MessageBar>
                        )}

                        <div className={styles.detailFooter}>
                            <div className={styles.detailActions}>
                                <Button
                                    type="button"
                                    appearance="primary"
                                    disabled={
                                        chromeBusy ||
                                        redetectingChrome ||
                                        !chromePath.trim() ||
                                        chromePath ===
                                            kernelStatus?.systemChromePath
                                    }
                                    data-testid="system-chrome-save"
                                    onClick={() => void handleSaveChrome()}
                                >
                                    {t('保存路径', 'Save Path')}
                                </Button>
                                <Button
                                    type="button"
                                    appearance="outline"
                                    icon={<FolderOpenRegular />}
                                    disabled={chromeBusy || redetectingChrome}
                                    onClick={() => void handleSelectChrome()}
                                >
                                    {t('选择文件', 'Choose File')}
                                </Button>
                                <Button
                                    type="button"
                                    size="small"
                                    appearance="subtle"
                                    disabled={redetectingChrome || chromeBusy}
                                    icon={<ArrowSyncRegular />}
                                    onClick={() => void handleRedetectChrome()}
                                >
                                    {redetectingChrome
                                        ? t('检测中…', 'Detecting…')
                                        : t('自动检测', 'Auto-detect')}
                                </Button>
                                {kernelStatus?.systemChromeAvailable && (
                                    <Button
                                        type="button"
                                        size="small"
                                        appearance="subtle"
                                        icon={<OpenRegular />}
                                        onClick={() =>
                                            void handleOpenComponentDir(
                                                'system-chrome',
                                            )
                                        }
                                    >
                                        {t('定位文件', 'Reveal File')}
                                    </Button>
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </>
    );
};

export default ComponentsSettingsPanel;
