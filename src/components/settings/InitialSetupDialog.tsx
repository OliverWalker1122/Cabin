import React, { useEffect, useRef, useState } from 'react';
import {
    Badge,
    Button,
    Checkbox,
    Dialog,
    DialogActions,
    DialogBody,
    DialogContent,
    DialogSurface,
    DialogTitle,
    MessageBar,
    MessageBarBody,
    ProgressBar,
} from '@fluentui/react-components';
import {
    ArrowDownloadRegular,
    BoxRegular,
    FolderOpenRegular,
    WindowMultipleRegular,
} from '@fluentui/react-icons';
import type {
    KernelDownloadProgress,
    KernelStatus,
    StorageDirectoryInfo,
    StorageTargetInspection,
} from '../../types';
import { useI18n } from '../../i18n';
import { kernelApi, systemApi } from '../../services';
import ComponentReleaseLink from './ComponentReleaseLink';
import { cleanIpcError } from './settingsShared';
import { useSettingsStyles } from './settingsStyles';

interface PendingStorageTarget extends StorageTargetInspection {
    allowCreate?: boolean;
}

interface InitialSetupDialogProps {
    dataDirectory?: string;
    status: KernelStatus;
    singboxReady: boolean;
    onStatusChange: (status: KernelStatus) => void;
    onComplete: (createFirst: boolean) => Promise<void>;
    empty?: boolean;
}

const InitialSetupDialog: React.FC<InitialSetupDialogProps> = ({
    dataDirectory = '',
    status,
    singboxReady,
    onStatusChange,
    onComplete,
    empty,
}) => {
    const { isEn, locale, t } = useI18n();
    const styles = useSettingsStyles();
    const [busy, setBusy] = useState(false);
    const [createFirst, setCreateFirst] = useState(true);
    const [dirBusy, setDirBusy] = useState(false);
    const [error, setError] = useState('');
    const [progress, setProgress] = useState<KernelDownloadProgress | null>(
        null,
    );
    const [storageInfo, setStorageInfo] =
        useState<StorageDirectoryInfo | null>(null);
    const [pendingTarget, setPendingTarget] =
        useState<PendingStorageTarget | null>(null);
    const cancelled = useRef(false);
    const hasSingbox = singboxReady || Boolean(status.activeSingboxId);
    const hasFingerprint = Boolean(
        status.activeKernelId &&
        status.installedKernels.some(
            (item) => item.id === status.activeKernelId,
        ),
    );
    const ready = hasSingbox && hasFingerprint;
    const singboxRelease =
        status.availableSingboxReleases?.find((item) => item.recommended) ||
        status.availableSingboxReleases?.[0];
    const fingerprintRelease =
        status.availableReleases.find((item) => item.recommended) ||
        status.availableReleases[0];

    useEffect(() => kernelApi.onDownloadProgress(setProgress), []);

    useEffect(() => {
        let active = true;
        void systemApi
            .getStorageInfo()
            .then((info) => {
                if (active && info) setStorageInfo(info);
            })
            .catch(() => {
                // Fall back to settings.dataPath.
            });
        return () => {
            active = false;
        };
    }, [dataDirectory]);

    const currentDirectory = storageInfo?.dataDirectory || dataDirectory;
    const recommendedDirectory = storageInfo?.recommendedDirectory || null;
    const actionsDisabled = busy || dirBusy;

    const inspectDirectory = async (targetPath: string, allowCreate = false) => {
        try {
            setError('');
            const inspected = await systemApi.inspectStorageTarget(targetPath, {
                allowCreate,
            });
            setPendingTarget({ ...inspected, allowCreate });
        } catch (err) {
            setError(cleanIpcError(err, locale));
        }
    };

    const selectDataDirectory = async () => {
        try {
            setError('');
            const result = await systemApi.selectFolder();
            if (!result.canceled && result.filePaths[0]) {
                await inspectDirectory(result.filePaths[0], false);
            }
        } catch (err) {
            setError(cleanIpcError(err, locale));
        }
    };

    const confirmDataDirectory = async () => {
        if (!pendingTarget) return;
        setDirBusy(true);
        setError('');
        try {
            await systemApi.changeConfigDir(pendingTarget.targetPath, {
                allowCreate: pendingTarget.allowCreate,
                copyData: false,
            });
        } catch (err) {
            setError(cleanIpcError(err, locale));
            setDirBusy(false);
            setPendingTarget(null);
        }
    };

    const finish = async (skip = false) => {
        setBusy(true);
        setError('');
        try {
            await onComplete(Boolean(empty && createFirst && !skip));
        } catch (err) {
            setError(cleanIpcError(err, locale));
        } finally {
            setBusy(false);
        }
    };

    const install = async () => {
        setBusy(true);
        setError('');
        setPendingTarget(null);
        cancelled.current = false;
        try {
            if (!hasSingbox) {
                if (!singboxRelease)
                    throw new Error(
                        t(
                            '当前平台暂无可下载的 sing-box，请在组件设置中导入。',
                            'No sing-box download is available for this platform. Import it in Components.',
                        ),
                    );
                const result = await kernelApi.downloadSingbox(
                    singboxRelease.version,
                );
                onStatusChange(result.status);
            }
            if (!hasFingerprint && !cancelled.current) {
                if (!fingerprintRelease)
                    throw new Error(
                        t(
                            '当前平台暂无可下载的指纹内核，请在组件设置中导入。',
                            'No fingerprint engine download is available for this platform. Import it in Components.',
                        ),
                    );
                const result = await kernelApi.download(
                    fingerprintRelease.version,
                );
                onStatusChange(result.status);
            }
        } catch (err) {
            if (!cancelled.current) setError(cleanIpcError(err, locale));
        } finally {
            setBusy(false);
            setProgress(null);
        }
    };

    const cancel = async () => {
        cancelled.current = true;
        try {
            await Promise.all([
                kernelApi.cancelDownload('sing-box'),
                kernelApi.cancelDownload('fingerprint-chromium'),
            ]);
        } catch (err) {
            setError(cleanIpcError(err, locale));
        }
    };

    return (
        <Dialog open>
            <DialogSurface data-testid="initial-setup-dialog">
                <DialogBody>
                    <DialogTitle>
                        {t('欢迎使用 Cabin', 'Welcome to Cabin')}
                    </DialogTitle>
                    <DialogContent>
                        <p>
                            {t(
                                '先确认数据目录，再安装推荐组件以准备代理连接和独立指纹浏览器。',
                                'Confirm your data folder first, then install the recommended components for proxy connections and isolated fingerprint browsing.',
                            )}
                        </p>
                        <div className={styles.listStack}>
                            <div
                                className={styles.subPanel}
                                data-testid="initial-setup-storage"
                            >
                                <div className={styles.row}>
                                    <span>
                                        <FolderOpenRegular />{' '}
                                        {t('数据目录', 'Data Directory')}
                                    </span>
                                    <Button
                                        size="small"
                                        appearance="outline"
                                        disabled={actionsDisabled}
                                        data-testid="initial-setup-change-dir"
                                        onClick={() =>
                                            void selectDataDirectory()
                                        }
                                    >
                                        {t('更改目录', 'Change Folder')}
                                    </Button>
                                </div>
                                {currentDirectory && (
                                    <span
                                        className={styles.monoValue}
                                        data-testid="initial-setup-data-path"
                                    >
                                        {currentDirectory}
                                    </span>
                                )}
                                <span className={styles.detailHint}>
                                    {t(
                                        '配置、浏览器环境与下载的组件都将统一存放在此目录，独立于程序安装目录。',
                                        'Settings, browser profiles, and downloaded components are stored together here, separate from the install folder.',
                                    )}
                                </span>
                                {recommendedDirectory && !pendingTarget && (
                                    <div className={styles.row}>
                                        <span className={styles.detailHint}>
                                            {isEn
                                                ? `Suggested folder on your install drive: ${recommendedDirectory}`
                                                : `建议使用安装盘独立目录：${recommendedDirectory}`}
                                        </span>
                                        <Button
                                            size="small"
                                            appearance="subtle"
                                            disabled={actionsDisabled}
                                            data-testid="initial-setup-use-recommended"
                                            onClick={() =>
                                                void inspectDirectory(
                                                    recommendedDirectory,
                                                    true,
                                                )
                                            }
                                        >
                                            {isEn
                                                ? `Use ${recommendedDirectory}`
                                                : `使用此目录`}
                                        </Button>
                                    </div>
                                )}
                                {pendingTarget && (
                                    <div className={styles.detailFooter}>
                                        <div className={styles.listStack}>
                                            <span className={styles.detailHint}>
                                                {pendingTarget.mode === 'switch'
                                                    ? t(
                                                          '检测到已有 Cabin 数据目录，将直接切换并重启，不会覆盖目录内已有文件：',
                                                          'Existing Cabin data detected. Switch directly and restart without overwriting files:',
                                                      )
                                                    : t(
                                                          '将把数据目录指向以下位置并重启（不复制旧文件），随后继续组件安装：',
                                                          'Point the data folder to the location below and restart without copying files, then continue setup:',
                                                      )}
                                            </span>
                                            <span className={styles.monoValue}>
                                                {pendingTarget.targetPath}
                                            </span>
                                        </div>
                                        <div className={styles.detailActions}>
                                            <Button
                                                size="small"
                                                disabled={dirBusy}
                                                onClick={() =>
                                                    setPendingTarget(null)
                                                }
                                            >
                                                {t('取消', 'Cancel')}
                                            </Button>
                                            <Button
                                                size="small"
                                                appearance="primary"
                                                disabled={dirBusy}
                                                data-testid="initial-setup-confirm-dir"
                                                onClick={() =>
                                                    void confirmDataDirectory()
                                                }
                                            >
                                                {dirBusy
                                                    ? t('正在重启…', 'Restarting…')
                                                    : pendingTarget.mode ===
                                                        'switch'
                                                      ? t(
                                                            '切换并重启',
                                                            'Switch and Restart',
                                                        )
                                                      : t(
                                                            '确认并重启',
                                                            'Confirm and Restart',
                                                        )}
                                            </Button>
                                        </div>
                                    </div>
                                )}
                            </div>
                            <div className={styles.subPanel}>
                                <div className={styles.row}>
                                    <span>
                                        <BoxRegular /> sing-box
                                    </span>
                                    <Badge
                                        appearance="tint"
                                        color={
                                            hasSingbox ? 'success' : 'subtle'
                                        }
                                    >
                                        {hasSingbox
                                            ? t('已就绪', 'Ready')
                                            : t('待安装', 'Not Installed')}
                                    </Badge>
                                </div>
                                <span className={styles.detailHint}>
                                    {t(
                                        '代理引擎，为绑定代理的环境提供网络连接。',
                                        'Proxy engine providing network connections for profiles with a bound proxy.',
                                    )}
                                </span>
                                <ComponentReleaseLink
                                    component="sing-box"
                                    version={singboxRelease?.version}
                                />
                            </div>
                            <div className={styles.subPanel}>
                                <div className={styles.row}>
                                    <span>
                                        <WindowMultipleRegular />{' '}
                                        {t('指纹内核', 'Fingerprint Engine')}
                                    </span>
                                    <Badge
                                        appearance="tint"
                                        color={
                                            hasFingerprint
                                                ? 'success'
                                                : 'subtle'
                                        }
                                    >
                                        {hasFingerprint
                                            ? t('已就绪', 'Ready')
                                            : t('待安装', 'Not Installed')}
                                    </Badge>
                                </div>
                                <span className={styles.detailHint}>
                                    {t(
                                        '为各个浏览器环境提供独立指纹和隐私保护。',
                                        'Provides distinct fingerprints and privacy protection for browser profiles.',
                                    )}
                                </span>
                                <ComponentReleaseLink
                                    component="fingerprint-chromium"
                                    version={fingerprintRelease?.version}
                                />
                            </div>
                            {busy && progress && (
                                <>
                                    <span>{progress.message}</span>
                                    <ProgressBar
                                        aria-label={t(
                                            '组件安装进度',
                                            'Component installation progress',
                                        )}
                                        value={progress.percent / 100}
                                    />
                                </>
                            )}
                            {empty && (
                                <Checkbox
                                    checked={createFirst}
                                    onChange={(_, data) => setCreateFirst(data.checked === true)}
                                    label={t(
                                        '组件就绪后，继续创建第一个环境',
                                        'Continue to create my first profile when components are ready',
                                    )}
                                />
                            )}
                            {error && (
                                <MessageBar intent="error" layout="multiline">
                                    <MessageBarBody>{error}</MessageBarBody>
                                </MessageBar>
                            )}
                            <span className={styles.detailHint}>
                                {t(
                                    '下载前可通过官方 GitHub 链接核实来源。稍后也可在“设置 → 组件”中安装。',
                                    'Verify the source on GitHub before downloading. You can also install later in Settings → Components.',
                                )}
                            </span>
                        </div>
                    </DialogContent>
                    <DialogActions fluid>
                        {busy && progress ? (
                            <Button onClick={() => void cancel()}>
                                {t('取消下载', 'Cancel Download')}
                            </Button>
                        ) : (
                            <Button
                                disabled={actionsDisabled}
                                data-testid="initial-setup-skip"
                                onClick={() => void finish(true)}
                            >
                                {t('稍后安装', 'Install Later')}
                            </Button>
                        )}
                        <Button
                            appearance="primary"
                            disabled={actionsDisabled}
                            icon={ready ? undefined : <ArrowDownloadRegular />}
                            data-testid="initial-setup-install"
                            onClick={() => void (ready ? finish() : install())}
                        >
                            {busy
                                ? t('处理中…', 'Working…')
                                : ready
                                  ? t('开始使用', 'Get Started')
                                  : t(
                                        '安装推荐组件',
                                        'Install Recommended Components',
                                    )}
                        </Button>
                    </DialogActions>
                </DialogBody>
            </DialogSurface>
        </Dialog>
    );
};

export default InitialSetupDialog;
