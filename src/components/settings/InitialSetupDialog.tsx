import React, { useEffect, useRef, useState } from 'react';
import {
    Badge,
    Button,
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
    WindowMultipleRegular,
} from '@fluentui/react-icons';
import type { KernelDownloadProgress, KernelStatus } from '../../types';
import { useI18n } from '../../i18n';
import { kernelApi } from '../../services';
import ComponentReleaseLink from './ComponentReleaseLink';
import { cleanIpcError } from './settingsShared';
import { useSettingsStyles } from './settingsStyles';

interface InitialSetupDialogProps {
    status: KernelStatus;
    singboxReady: boolean;
    onStatusChange: (status: KernelStatus) => void;
    onComplete: () => Promise<void>;
}

const InitialSetupDialog: React.FC<InitialSetupDialogProps> = ({
    status,
    singboxReady,
    onStatusChange,
    onComplete,
}) => {
    const { locale, t } = useI18n();
    const styles = useSettingsStyles();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [progress, setProgress] = useState<KernelDownloadProgress | null>(
        null,
    );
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

    const finish = async () => {
        setBusy(true);
        setError('');
        try {
            await onComplete();
        } catch (err) {
            setError(cleanIpcError(err, locale));
        } finally {
            setBusy(false);
        }
    };

    const install = async () => {
        setBusy(true);
        setError('');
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
                                '先安装推荐组件，准备好代理连接和独立指纹浏览器。',
                                'Install the recommended components for proxy connections and isolated fingerprint browsing.',
                            )}
                        </p>
                        <div className={styles.listStack}>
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
                                disabled={busy}
                                data-testid="initial-setup-skip"
                                onClick={() => void finish()}
                            >
                                {t('稍后安装', 'Install Later')}
                            </Button>
                        )}
                        <Button
                            appearance="primary"
                            disabled={busy}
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
