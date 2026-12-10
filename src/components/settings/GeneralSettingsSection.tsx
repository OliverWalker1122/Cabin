import PalettePicker from './PalettePicker';
import React, { useEffect, useState } from 'react';
import {
    Button,
    Dialog,
    DialogActions,
    DialogBody,
    DialogContent,
    DialogSurface,
    DialogTitle,
    Field,
    Input,
    MessageBar,
    MessageBarBody,
    Radio,
    RadioGroup,
    Select,
} from '@fluentui/react-components';
import {
    ArrowDownloadRegular,
    ArrowUploadRegular,
    FolderOpenRegular,
    OpenRegular,
    SettingsRegular,
    ShieldLockRegular,
} from '@fluentui/react-icons';
import type {
    AppLocale,
    ProxyCoreInfo,
    StorageDirectoryInfo,
    StorageTargetInspection,
    ThemeMode,
} from '../../types';
import { useNotification } from '../../contexts/NotificationContext';
import { getToneStyle } from '../../theme/semanticColors';
import { translateBackendMessage, useI18n } from '../../i18n';
import { systemApi } from '../../services';
import InfoTip from '../common/InfoTip';
import { cleanIpcError } from './settingsShared';
import { useSettingsStyles } from './settingsStyles';

interface PendingStorageChange extends StorageTargetInspection {
    allowCreate?: boolean;
}

export interface GeneralSettingsSectionProps {
    dataPath: string;
    coreInfo: ProxyCoreInfo | null;
    theme: ThemeMode;
    onThemeChange: (next: ThemeMode) => void;
    onDataRestored?: () => void;
    hasUnsavedChanges?: boolean;
}

const GeneralSettingsSection: React.FC<GeneralSettingsSectionProps> = ({
    dataPath,
    coreInfo,
    theme,
    onThemeChange,
    onDataRestored,
    hasUnsavedChanges = false,
}) => {
    const styles = useSettingsStyles();
    const { locale, isEn, setLocale: setAppLocale, t } = useI18n();
    const { showNotification } = useNotification();

    const [backupDialogMode, setBackupDialogMode] = useState<
        'export' | 'restore' | null
    >(null);
    const [backupPassword, setBackupPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [backupBusy, setBackupBusy] = useState(false);
    const [backupError, setBackupError] = useState('');
    const [storageInfo, setStorageInfo] =
        useState<StorageDirectoryInfo | null>(null);
    const [pendingStorageChange, setPendingStorageChange] =
        useState<PendingStorageChange | null>(null);
    const [changeAction, setChangeAction] = useState<'point' | 'migrate'>(
        'point',
    );
    const [storageBusy, setStorageBusy] = useState(false);
    const [storageError, setStorageError] = useState('');

    useEffect(() => {
        let active = true;
        void systemApi
            .getStorageInfo()
            .then((info) => {
                if (active && info) setStorageInfo(info);
            })
            .catch(() => {
                // Fall back to settings.dataPath and coreInfo.configDirectory.
            });
        return () => {
            active = false;
        };
    }, [dataPath, coreInfo?.configDirectory]);

    const currentDataDir =
        storageInfo?.dataDirectory || dataPath || coreInfo?.configDirectory || '';
    const legacyConfigDir =
        storageInfo && !storageInfo.isUnified ? storageInfo.configDirectory : '';
    const recommendedDir = storageInfo?.recommendedDirectory || null;

    const inspectAndPromptTarget = async (
        targetPath: string,
        allowCreate = false,
    ) => {
        try {
            setStorageError('');
            const inspected = await systemApi.inspectStorageTarget(targetPath, {
                allowCreate,
            });
            setChangeAction('point');
            setPendingStorageChange({ ...inspected, allowCreate });
        } catch (err) {
            setStorageError(cleanIpcError(err, locale));
        }
    };

    const selectStorageDirectory = async () => {
        try {
            setStorageError('');
            const result = await systemApi.selectFolder();
            if (!result.canceled && result.filePaths[0]) {
                await inspectAndPromptTarget(result.filePaths[0], false);
            }
        } catch (err) {
            setStorageError(cleanIpcError(err, locale));
        }
    };

    const confirmStorageDirectoryChange = async () => {
        if (!pendingStorageChange) return;
        setStorageBusy(true);
        try {
            await systemApi.changeConfigDir(pendingStorageChange.targetPath, {
                allowCreate: pendingStorageChange.allowCreate,
                copyData:
                    pendingStorageChange.mode === 'migrate' &&
                    changeAction === 'migrate',
            });
        } catch (err) {
            setStorageError(cleanIpcError(err, locale));
            setStorageBusy(false);
            setPendingStorageChange(null);
        }
    };

    const openBackupDialog = (mode: 'export' | 'restore') => {
        setBackupDialogMode(mode);
        setBackupPassword('');
        setConfirmPassword('');
        setBackupError('');
    };

    const closeBackupDialog = () => {
        if (backupBusy) return;
        setBackupDialogMode(null);
        setBackupPassword('');
        setConfirmPassword('');
        setBackupError('');
    };

    const handleOpenDataDir = async () => {
        try {
            const opened = await systemApi.openDataDir();
            if (!opened) {
                showNotification(
                    'error',
                    t('无法打开数据目录', 'Failed to open data folder'),
                );
            }
        } catch (err) {
            showNotification('error', cleanIpcError(err, locale));
        }
    };

    const handleOpenConfigDir = async () => {
        try {
            const opened = await systemApi.openConfigDir();
            if (!opened) {
                showNotification(
                    'error',
                    t('无法打开配置文件目录', 'Failed to open config folder'),
                );
            }
        } catch (err) {
            showNotification('error', cleanIpcError(err, locale));
        }
    };

    const handleBackupSubmit = async () => {
        if (!backupDialogMode || backupBusy) return;
        if (backupPassword.length < 8) {
            setBackupError(
                t(
                    '备份密码长度至少需要 8 位字符',
                    'Backup password must be at least 8 characters.',
                ),
            );
            return;
        }
        if (
            backupDialogMode === 'export' &&
            backupPassword !== confirmPassword
        ) {
            setBackupError(
                t('两次输入的密码不一致', 'The two passwords do not match.'),
            );
            return;
        }

        try {
            setBackupBusy(true);
            setBackupError('');
            if (backupDialogMode === 'export') {
                const res = await systemApi.exportBackup(backupPassword);
                if (res.canceled) return;
                setBackupDialogMode(null);
                showNotification(
                    'success',
                    t('加密备份已导出', 'Encrypted backup exported'),
                );
            } else {
                const res = await systemApi.restoreBackup(backupPassword);
                if (res.canceled) return;
                setBackupDialogMode(null);
                onDataRestored?.();
                showNotification(
                    'success',
                    isEn
                        ? `Restored ${res.restoredEnvironments ?? 0} profiles and ${res.restoredProxies ?? 0} proxies`
                        : `已恢复 ${res.restoredEnvironments ?? 0} 个环境与 ${res.restoredProxies ?? 0} 个代理`,
                );
            }
        } catch (err) {
            setBackupError(cleanIpcError(err, locale));
        } finally {
            setBackupBusy(false);
        }
    };

    return (
        <>
            <div className={styles.card}>
                <div className={styles.cardTitleGroup}>
                    <FolderOpenRegular
                        className={styles.sectionIcon}
                        style={getToneStyle('amber')}
                    />
                    <h2 className={styles.cardTitle}>
                        {t('存储位置', 'Storage')}
                    </h2>
                </div>

                <Field
                    label={
                        <span className={styles.rowLabel}>
                            {t('数据目录', 'Data Directory')}
                            <InfoTip
                                content={t(
                                    '统一存放配置文件、代理配置、浏览器环境与已下载组件（sing-box 和指纹内核）；更改目录时可选择仅修改指向或复制现有数据',
                                    'Stores settings, proxies, browser profiles, and downloaded components (sing-box and fingerprint engine) in one folder. Choose whether to point only or copy existing data when changing it.',
                                )}
                            />
                        </span>
                    }
                >
                    <div className={styles.pathRow}>
                        <Input
                            style={{ flex: 1 }}
                            readOnly
                            data-testid="storage-data-directory"
                            value={currentDataDir}
                        />
                        <Button
                            type="button"
                            appearance="outline"
                            icon={<OpenRegular />}
                            onClick={() => void handleOpenDataDir()}
                        >
                            {t('打开目录', 'Open Folder')}
                        </Button>
                        <Button
                            type="button"
                            appearance="outline"
                            icon={<FolderOpenRegular />}
                            disabled={storageBusy || hasUnsavedChanges}
                            data-testid="change-config-directory"
                            onClick={() => void selectStorageDirectory()}
                        >
                            {t('更改目录', 'Change Folder')}
                        </Button>
                    </div>
                    {recommendedDir && (
                        <div className={styles.row}>
                            <span className={styles.detailHint}>
                                {isEn
                                    ? `Recommended non-system drive folder: ${recommendedDir}`
                                    : `建议迁出系统盘，统一存放至 ${recommendedDir}`}
                            </span>
                            <div className={styles.componentRight}>
                                <Button
                                    type="button"
                                    size="small"
                                    appearance="subtle"
                                    style={{ whiteSpace: 'nowrap' }}
                                    disabled={storageBusy || hasUnsavedChanges}
                                    onClick={() =>
                                        void inspectAndPromptTarget(
                                            recommendedDir,
                                            true,
                                        )
                                    }
                                >
                                    {isEn
                                        ? `Use ${recommendedDir}`
                                        : `切换到 ${recommendedDir}`}
                                </Button>
                            </div>
                        </div>
                    )}
                    {legacyConfigDir && (
                        <div className={styles.row}>
                            <span className={styles.detailHint}>
                                {isEn
                                    ? `Legacy settings folder: ${legacyConfigDir}`
                                    : `旧配置目录：${legacyConfigDir}`}
                            </span>
                            <div className={styles.componentRight}>
                                <Button
                                    type="button"
                                    size="small"
                                    appearance="subtle"
                                    style={{ whiteSpace: 'nowrap' }}
                                    icon={<OpenRegular />}
                                    onClick={() => void handleOpenConfigDir()}
                                >
                                    {t('打开旧目录', 'Open Legacy')}
                                </Button>
                                {currentDataDir && (
                                    <Button
                                        type="button"
                                        size="small"
                                        appearance="outline"
                                        style={{ whiteSpace: 'nowrap' }}
                                        disabled={
                                            storageBusy || hasUnsavedChanges
                                        }
                                        data-testid="merge-legacy-config"
                                        onClick={() =>
                                            void inspectAndPromptTarget(
                                                currentDataDir,
                                                false,
                                            )
                                        }
                                    >
                                        {t(
                                            '合并配置到此目录',
                                            'Merge Config Here',
                                        )}
                                    </Button>
                                )}
                            </div>
                        </div>
                    )}
                    {hasUnsavedChanges && (
                        <span className={styles.detailHint}>
                            {t(
                                '请先保存当前设置，再更改数据目录。',
                                'Save pending settings before changing the data directory.',
                            )}
                        </span>
                    )}
                </Field>
                {storageError && (
                    <MessageBar intent="error" layout="multiline">
                        <MessageBarBody>{storageError}</MessageBarBody>
                    </MessageBar>
                )}
            </div>

            <Dialog
                open={Boolean(pendingStorageChange)}
                onOpenChange={(_, data) => {
                    if (!data.open && !storageBusy) {
                        setPendingStorageChange(null);
                    }
                }}
            >
                <DialogSurface>
                    <DialogBody>
                        <DialogTitle>
                            {pendingStorageChange?.mode === 'switch'
                                ? t(
                                      '切换到已有数据目录并重启',
                                      'Switch to Existing Data Folder and Restart',
                                  )
                                : pendingStorageChange?.mode === 'merge-config'
                                  ? t(
                                        '合并旧配置到当前数据目录并重启',
                                        'Merge Legacy Config into Data Folder and Restart',
                                    )
                                  : t(
                                        '更改数据目录并重启',
                                        'Change Data Folder and Restart',
                                    )}
                        </DialogTitle>
                        <DialogContent>
                            <div className={styles.listStack}>
                                <p className={styles.monoValue}>
                                    {pendingStorageChange?.targetPath}
                                </p>
                                {pendingStorageChange?.mode === 'switch' ? (
                                    <p>
                                        {t(
                                            '检测到该目录已包含 Cabin 数据。将直接更改目录指向并重启，不会复制或覆盖目录内已有文件；当前目录数据也会保留。',
                                            'Existing Cabin data was found in this folder. Cabin will point to it and restart without copying or overwriting any files. Your current folder stays intact.',
                                        )}
                                    </p>
                                ) : pendingStorageChange?.mode ===
                                  'merge-config' ? (
                                    <p>
                                        {t(
                                            '仅将旧配置目录中的设置、代理配置与加密上下文复制到当前数据目录并重启，不复制也不改动已有的浏览器环境与组件；旧配置目录保留作为备份。',
                                            'Copy only settings, proxy configuration, and encryption context from the legacy folder into the current data folder and restart. Existing browser profiles and components are untouched, and the legacy folder stays as a backup.',
                                        )}
                                    </p>
                                ) : (
                                    <RadioGroup
                                        className={styles.listStack}
                                        value={changeAction}
                                        disabled={storageBusy}
                                        onChange={(_, data) =>
                                            setChangeAction(
                                                data.value === 'migrate'
                                                    ? 'migrate'
                                                    : 'point',
                                            )
                                        }
                                    >
                                        <div className={styles.subPanel}>
                                            <Radio
                                                value="point"
                                                data-testid="storage-mode-point"
                                                label={t(
                                                    '仅更改目录指向（不复制现有数据）',
                                                    'Point to this folder only (do not copy existing data)',
                                                )}
                                            />
                                            <span className={styles.detailHint}>
                                                {t(
                                                    '只将 Cabin 指向该目录并重启，适合自行复制文件或从空白目录开始；原目录保留不变。',
                                                    'Point Cabin to this folder and restart without copying files. Best for manual file moves or a fresh start; your original folder stays untouched.',
                                                )}
                                            </span>
                                        </div>
                                        <div className={styles.subPanel}>
                                            <Radio
                                                value="migrate"
                                                data-testid="storage-mode-copy"
                                                label={t(
                                                    '复制当前数据到新目录并切换',
                                                    'Copy current data to this folder and switch',
                                                )}
                                            />
                                            <span className={styles.detailHint}>
                                                {t(
                                                    '复制配置、代理、浏览器环境与已下载组件到该目录并重启，原目录保留作为备份；环境较多时可能耗时并占用额外空间。',
                                                    'Copy settings, proxies, browser profiles, and downloaded components to this folder and restart, keeping the original as a backup. Large profile sets take extra time and disk space.',
                                                )}
                                            </span>
                                        </div>
                                    </RadioGroup>
                                )}
                            </div>
                        </DialogContent>
                        <DialogActions fluid>
                            <Button
                                disabled={storageBusy}
                                onClick={() => setPendingStorageChange(null)}
                            >
                                {t('取消', 'Cancel')}
                            </Button>
                            <Button
                                appearance="primary"
                                disabled={storageBusy}
                                data-testid="storage-confirm-change"
                                onClick={() =>
                                    void confirmStorageDirectoryChange()
                                }
                            >
                                {storageBusy
                                    ? t('正在重启…', 'Restarting…')
                                    : pendingStorageChange?.mode ===
                                        'merge-config'
                                      ? t('合并配置并重启', 'Merge and Restart')
                                      : pendingStorageChange?.mode ===
                                              'migrate' &&
                                          changeAction === 'migrate'
                                        ? t('复制并重启', 'Copy and Restart')
                                        : t('切换并重启', 'Switch and Restart')}
                            </Button>
                        </DialogActions>
                    </DialogBody>
                </DialogSurface>
            </Dialog>

            <div className={styles.card}>
                <div className={styles.cardTitleGroup}>
                    <SettingsRegular
                        className={styles.sectionIcon}
                        style={getToneStyle('violet')}
                    />
                    <h2 className={styles.cardTitle}>
                        {t('外观', 'Appearance')}
                    </h2>
                </div>
                <div className={styles.twoCol}>
                    <Field label={t('明暗模式', 'Color mode')}>
                        <Select
                            value={theme}
                            onChange={(_, data) =>
                                onThemeChange(data.value as ThemeMode)
                            }
                        >
                            <option value="system">
                                {t('跟随系统', 'System')}
                            </option>
                            <option value="light">{t('浅色', 'Light')}</option>
                            <option value="dark">{t('深色', 'Dark')}</option>
                        </Select>
                    </Field>
                    <Field label={t('界面语言', 'Language')}>
                        <Select
                            value={locale}
                            onChange={(_, data) =>
                                void setAppLocale(data.value as AppLocale)
                            }
                        >
                            <option value="en-US">English</option>
                            <option value="zh-CN">简体中文</option>
                        </Select>
                    </Field>
                </div>
                <PalettePicker />
            </div>

            <div className={styles.card}>
                <div className={styles.cardTitleGroup}>
                    <ShieldLockRegular
                        className={styles.sectionIcon}
                        style={getToneStyle('teal')}
                    />
                    <h2 className={styles.cardTitle}>
                        {t('加密备份', 'Encrypted Backup')}
                    </h2>
                </div>

                <div className={styles.row}>
                    <span className={styles.rowLabel}>
                        {t('本地迁移包', 'Local Migration Archive')}
                        <InfoTip
                            content={t(
                                '使用 AES-256-GCM 密码加密导出或恢复环境元数据、指纹种子与代理配置（不含浏览器缓存目录，全程零云端上传）',
                                'Exports or restores profile metadata, fingerprint seeds, and proxy configs with AES-256-GCM password encryption (excludes browser cache folders; zero cloud upload).',
                            )}
                        />
                    </span>
                    <div className={styles.componentRight}>
                        <Button
                            type="button"
                            appearance="subtle"
                            icon={<ArrowUploadRegular />}
                            onClick={() => openBackupDialog('restore')}
                        >
                            {t('恢复备份', 'Restore Backup')}
                        </Button>
                        <Button
                            type="button"
                            appearance="outline"
                            icon={<ArrowDownloadRegular />}
                            onClick={() => openBackupDialog('export')}
                        >
                            {t('导出备份', 'Export Backup')}
                        </Button>
                    </div>
                </div>
            </div>

            <Dialog
                open={backupDialogMode !== null}
                onOpenChange={(_, data) => {
                    if (!data.open) closeBackupDialog();
                }}
            >
                <DialogSurface>
                    <DialogBody>
                        <DialogTitle>
                            {backupDialogMode === 'export'
                                ? t('导出加密备份', 'Export Encrypted Backup')
                                : t('恢复加密备份', 'Restore Encrypted Backup')}
                        </DialogTitle>
                        <DialogContent>
                            <div className={styles.listStack}>
                                {backupError && (
                                    <MessageBar intent="error" layout="multiline">
                                        <MessageBarBody>
                                            {translateBackendMessage(
                                                backupError,
                                                locale,
                                            )}
                                        </MessageBarBody>
                                    </MessageBar>
                                )}
                                <Field label={t('备份密码', 'Backup Password')}>
                                    <Input
                                        type="password"
                                        value={backupPassword}
                                        disabled={backupBusy}
                                        placeholder={t(
                                            '至少 8 位备份密码',
                                            'At least 8 characters',
                                        )}
                                        onChange={(_, data) =>
                                            setBackupPassword(data.value)
                                        }
                                    />
                                </Field>
                                {backupDialogMode === 'export' && (
                                    <Field
                                        label={t(
                                            '确认密码',
                                            'Confirm Password',
                                        )}
                                    >
                                        <Input
                                            type="password"
                                            value={confirmPassword}
                                            disabled={backupBusy}
                                            placeholder={t(
                                                '再次输入备份密码',
                                                'Re-enter backup password',
                                            )}
                                            onChange={(_, data) =>
                                                setConfirmPassword(data.value)
                                            }
                                        />
                                    </Field>
                                )}
                            </div>
                        </DialogContent>
                        <DialogActions>
                            <Button
                                type="button"
                                appearance="secondary"
                                disabled={backupBusy}
                                onClick={closeBackupDialog}
                            >
                                {t('取消', 'Cancel')}
                            </Button>
                            <Button
                                type="button"
                                appearance="primary"
                                disabled={backupBusy}
                                onClick={() => void handleBackupSubmit()}
                            >
                                {backupBusy
                                    ? t('处理中…', 'Processing…')
                                    : backupDialogMode === 'export'
                                      ? t('导出备份', 'Export Backup')
                                      : t('恢复备份', 'Restore Backup')}
                            </Button>
                        </DialogActions>
                    </DialogBody>
                </DialogSurface>
            </Dialog>
        </>
    );
};

export default GeneralSettingsSection;
