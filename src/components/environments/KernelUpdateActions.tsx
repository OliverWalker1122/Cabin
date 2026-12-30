import { useState } from 'react';
import {
    Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
    MessageBar, MessageBarBody, tokens,
} from '@fluentui/react-components';
import { useNotification } from '../../contexts/NotificationContext';
import { useI18n } from '../../i18n';
import { kernelApi } from '../../services';
import type { ChromeEnvironment, KernelProfileAction, KernelStatus } from '../../types';
import { cleanIpcError, formatBytes, formatDateTime } from '../settings/settingsShared';

type Props = {
    profile: ChromeEnvironment;
    status?: KernelStatus | null;
    dirty: boolean;
    onRefresh: () => Promise<void>;
};

export function KernelUpdateActions({ profile, status, dirty, onRefresh }: Props) {
    const { t, locale } = useI18n();
    const { showNotification } = useNotification();
    const [busy, setBusy] = useState(false);
    const [confirm, setConfirm] = useState<KernelProfileAction | null>(null);
    const installed = (id?: string) => status?.installedKernels.find(item => item.id === id);
    const label = (id?: string) => installed(id)?.name ||
        status?.availableReleases.find(item => item.id === id)?.name || id;
    const { kernelId, pendingKernelId, failedKernelId, rollbackKernelId: from,
        rollbackForKernelId: to, rollbackAt: at } = profile;
    const current = installed(kernelId);
    const next = current?.selectable ? current.upgradeId : undefined;
    const automatic = next && profile.kernelUpdatePolicy === 'auto' &&
        profile.deferredKernelId !== next && failedKernelId !== next;
    const disabled = busy || profile.isRunning || dirty;
    const ids = [profile.id];
    const rollback = confirm?.action === 'rollback';
    const point = confirm && 'expected' in confirm ? confirm.expected : null;
    const run = async (payload: KernelProfileAction) => {
        setBusy(true);
        try {
            const { changed } = await kernelApi.manageProfiles(payload);
            setConfirm(null);
            showNotification(changed ? 'success' : 'warning', !changed
                ? t('环境状态已变化，请刷新后重试。', 'The profile changed. Refresh and try again.')
                : payload.action === 'rollback'
                    ? t('已恢复升级前的数据并固定旧版本。', 'Restored pre-update data and pinned the previous build.')
                    : payload.action === 'discard'
                        ? t('已解除恢复点引用。', 'Restore point released.')
                        : payload.action === 'cancel'
                            ? t('已取消本次升级。', 'Update cancelled.')
                            : t('将在下次启动时升级。', 'Update scheduled for next launch.'));
        } catch (error) {
            showNotification('error', cleanIpcError(error, locale));
        } finally {
            setBusy(false);
            await onRefresh();
        }
    };
    if (profile.recoveryRequired) return (
        <MessageBar intent="warning" layout="multiline"><MessageBarBody>
            {profile.isRunning
                ? t('正在验证新版，当前绑定尚未更改。', 'Validating the new build before switching.')
                : t('升级未完成。关闭所有窗口后重新启动环境，Cabin 将先恢复数据。',
                    'Update interrupted. Close all windows and start the profile to recover its data first.')}
        </MessageBarBody></MessageBar>
    );
    if (!pendingKernelId && !next && !failedKernelId && !from && !profile.cleanupPending) return null;
    return (
        <div style={{ display: 'grid', gap: tokens.spacingVerticalS, fontSize: tokens.fontSizeBase200, overflowWrap: 'anywhere' }}>
            {failedKernelId && <MessageBar intent="warning" layout="multiline"><MessageBarBody>
                {t('升级未成功，已保留原版本。不会自动重试该版本。', 'Update failed. The original build was kept. Automatic retry is paused for ')}
                {' '}{label(failedKernelId)}
            </MessageBarBody></MessageBar>}
            {profile.cleanupPending && <div>{t('快照尚未清理完成，将在下次启动时重试。',
                'Snapshot cleanup will be retried on the next launch.')}</div>}
            {pendingKernelId ? (
                <div>
                    {t('下次启动升级至 ', 'Next launch will update to ')}{label(pendingKernelId)}{' '}
                    <Button type="button" size="small" disabled={disabled}
                        onClick={() => void run({ ids, action: 'cancel' })}>
                        {t('取消升级', 'Cancel update')}
                    </Button>
                </div>
            ) : next && (
                <div>
                    {automatic ? t('下次自动升级至 ', 'Next automatic update to ') : t('可升级至 ', 'Update available to ')}
                    {label(next)}{' '}
                    {!automatic && <Button type="button" size="small" disabled={disabled}
                        onClick={() => void run({ ids, action: 'schedule' })}>
                        {t('下次启动升级', 'Update at next launch')}
                    </Button>}
                </div>
            )}
            {from && to && at && <>
                <div>
                    {t('恢复点', 'Restore point')} · {label(from)}<br />
                    {formatDateTime(at, locale)} · {formatBytes(profile.rollbackBytes)}
                </div>
                <div style={{ display: 'flex', gap: tokens.spacingHorizontalS, flexWrap: 'wrap' }}>
                    <Button type="button" size="small" disabled={disabled || kernelId !== to || !installed(from)?.selectable}
                        onClick={() => setConfirm({ ids, action: 'rollback', confirmed: true, expected: { from, to, at } })}>
                        {t('回滚版本与数据', 'Restore build and data')}
                    </Button>
                    <Button type="button" size="small" appearance="subtle" disabled={disabled}
                        onClick={() => setConfirm({ ids, action: 'discard', confirmed: true, expected: { from, to, at } })}>
                        {t('删除恢复点', 'Delete restore point')}
                    </Button>
                </div>
                {kernelId !== to && <div>{t('回滚前需切回 ', 'To restore, switch back to ')}{label(to)}</div>}
            </>}
            {(dirty || profile.isRunning) && <div>{t('请先保存更改并关闭环境。', 'Save edits and close the profile first.')}</div>}
            {point && <Dialog open modalType="alert" onOpenChange={(_, data) => { if (!data.open && !busy) setConfirm(null); }}>
                <DialogSurface><DialogBody>
                    <DialogTitle>{rollback ? t('回滚此环境？', 'Restore this profile?')
                        : t('永久删除恢复点？', 'Permanently delete this restore point?')}</DialogTitle>
                    <DialogContent>
                        <p>{profile.name} · {label(point.from)} · {formatDateTime(point.at, locale)}</p>
                        {rollback
                            ? t('此环境将固定到旧版本。此内核在恢复点之后的登录、书签、历史和站点数据将丢失，操作无法撤销。',
                                'Pins the previous build. Sign-ins, bookmarks, history and site data saved by this browser since the restore point will be lost. This cannot be undone.')
                            : t('保留当前数据和版本。删除后无法再回到这份升级前的数据。',
                                'Keeps the current build and data. You will lose the option to recover this pre-update copy.')}
                    </DialogContent>
                    <DialogActions>
                        <Button type="button" disabled={busy} onClick={() => setConfirm(null)}>{t('取消', 'Cancel')}</Button>
                        <Button type="button" appearance="primary" disabled={disabled} onClick={() => confirm && void run(confirm)}>
                            {rollback ? t('确认回滚', 'Restore') : t('确认删除', 'Delete')}
                        </Button>
                    </DialogActions>
                </DialogBody></DialogSurface>
            </Dialog>}
        </div>
    );
}
