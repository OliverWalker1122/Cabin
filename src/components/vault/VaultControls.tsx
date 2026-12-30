import { ConsentDialog, ConsentButton } from '../common/ConsentDialog';
import { useId, useState, type FormEvent } from 'react';
import {
    Button,
    Checkbox,
    Dialog,
    DialogActions,
    DialogBody,
    DialogContent,
    DialogSurface,
    DialogTitle,
    Field,
    Input,
    Select,
    makeStyles,
    tokens,
} from '@fluentui/react-components';
import { useEnvironment } from '../../contexts/EnvironmentContext';
import { useI18n } from '../../i18n';
import type { useVault } from '../../hooks/useVault';
import type { VaultField, VaultSummary } from '../../types/vault';
import { fieldNames, vaultError } from './vaultFields';

type Vault = ReturnType<typeof useVault>;
const useStyles = makeStyles({
    body: { display: 'flex', flexDirection: 'column', gap: '12px', padding: '2px' },
    row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
    grow: { flex: '1 1 150px', minWidth: 0, overflowWrap: 'anywhere' },
    muted: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
    error: { color: tokens.colorPaletteRedForeground1 },
    panel: {
        padding: '10px',
        borderRadius: '8px',
        backgroundColor: tokens.colorNeutralBackground2,
    },
});

export function VaultArchive({ vault }: { vault: Vault }) {
    const styles = useStyles();
    const { t } = useI18n();
    const [mode, setMode] = useState<'archive' | 'restore' | null>(null);
    const saving = mode === 'archive';
    const close = () => {
        setMode(null);
        vault.setFailure(null);
    };
    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!mode || vault.busy) return;
        const data = new FormData(event.currentTarget);
        const password = String(data.get('password') || '');
        if (saving && data.get('confirmation') !== password) {
            vault.setFailure({ ok: false, code: 'mismatch' });
            return;
        }
        if (await vault.run((api) => api[mode](password))) close();
    };
    return (
        <>
            <Button
                size="small"
                appearance="subtle"
                onClick={() => {
                    vault.setFailure(null);
                    setMode('archive');
                }}
            >
                {t('加密备份', 'Back up')}
            </Button>
            <Button
                size="small"
                appearance="subtle"
                onClick={() => {
                    vault.setFailure(null);
                    setMode('restore');
                }}
            >
                {t('恢复', 'Restore')}
            </Button>
            {vault.status?.saved && <span role="status">{t('备份已保存', 'Backup saved')}</span>}
            {vault.status?.sandboxFilled && (
                <span role="status">
                    {t('已填写测试卡，未提交', 'Test card filled, awaiting review')}
                </span>
            )}
            {vault.status?.imported !== undefined && (
                <span role="status">
                    {t('已恢复 ', 'Restored ')}
                    {vault.status.imported} · {t('已跳过 ', 'Skipped ')}
                    {vault.status.skipped}
                </span>
            )}
            {mode && (
                <Dialog
                    open
                    onOpenChange={(_, d) => {
                        if (!d.open && !vault.busy) close();
                    }}
                >
                    <DialogSurface>
                        <form onSubmit={submit} autoComplete="off">
                            <DialogBody>
                                <DialogTitle>
                                    {saving
                                        ? t('备份保险库', 'Back up vault')
                                        : t('从备份恢复', 'Restore vault')}
                                </DialogTitle>
                                <DialogContent>
                                    <div className={styles.body}>
                                        <div>
                                            {saving
                                                ? t(
                                                      '请分开保管 .cav 文件和备份密码。可恢复完整卡号和登录资料，不含安全码和授权。',
                                                      'Store the .cav file and password separately. Full card numbers and logins are included. Security codes and grants are excluded.',
                                                  )
                                                : t(
                                                      '仅添加新条目，跳过重复 ID。不恢复安全码和原授权。',
                                                      'Adds new items only. Duplicate IDs are skipped. Security codes and grants are excluded.',
                                                  )}
                                        </div>
                                        <Field label={t('备份密码', 'Backup password')} required>
                                            <Input
                                                type="password"
                                                name="password"
                                                required
                                                minLength={10}
                                                maxLength={1024}
                                                autoComplete="new-password"
                                            />
                                        </Field>
                                        {saving && (
                                            <Field
                                                label={t('确认备份密码', 'Confirm backup password')}
                                                required
                                            >
                                                <Input
                                                    type="password"
                                                    name="confirmation"
                                                    required
                                                    minLength={10}
                                                    autoComplete="new-password"
                                                />
                                            </Field>
                                        )}
                                        {vault.failure && (
                                            <span role="alert" className={styles.error}>
                                                {vaultError(vault.failure, t)}
                                            </span>
                                        )}
                                    </div>
                                </DialogContent>
                                <DialogActions>
                                    <Button type="button" disabled={vault.busy} onClick={close}>
                                        {t('取消', 'Cancel')}
                                    </Button>
                                    <Button
                                        type="submit"
                                        disabled={vault.busy}
                                        appearance="primary"
                                    >
                                        {t('选择文件', 'Choose file')}
                                    </Button>
                                </DialogActions>
                            </DialogBody>
                        </form>
                    </DialogSurface>
                </Dialog>
            )}
        </>
    );
}

export function IdentityAccess({ vault, item }: { vault: Vault; item: VaultSummary }) {
    const formId = useId();
    const [open, setOpen] = useState(false);
    const { state } = useEnvironment();
    const { t } = useI18n();
    const names = fieldNames(t);
    const styles = useStyles();
    const close = () => {
        setOpen(false);
        vault.setFailure(null);
    };
    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (vault.busy) return;
        const data = new FormData(event.currentTarget);
        const text = (key: string) => String(data.get(key) || '').trim();
        if (item.sandbox) {
            if (
                await vault.run((api) =>
                    api.fillTestCard({
                        itemId: item.id,
                        profileId: text('profileId'),
                        origin: text('origin'),
                    }),
                )
            )
                close();
            return;
        }
        const grant = {
            itemId: item.id,
            alias: text('alias'),
            clientId: text('clientId'),
            origin: text('origin'),
            profileId: text('profileId'),
            fields: data.getAll('field') as VaultField[],
            remember: data.has('remember'),
        };
        if (await vault.run((api) => api.authorize(grant))) close();
    };
    return (
        <>
            <Button
                appearance="subtle"
                size="small"
                aria-label={t('授权 ', 'Authorize ') + item.title}
                onClick={() => {
                    vault.setFailure(null);
                    setOpen(true);
                }}
            >
                {item.sandbox ? t('测试填写', 'Test fill') : t('授权', 'Access')}
                {item.grants?.length ? ' · ' + item.grants.length : ''}
            </Button>
            {open && (
                <ConsentDialog
                    kind={item.sandbox ? 'card' : 'identity'}
                    title={
                        item.sandbox
                            ? t('支付沙箱', 'Payment sandbox')
                            : t('身份授权', 'Identity access')
                    }
                    subtitle={<bdi>{item.title}</bdi>}
                    closeLabel={t('关闭窗口', 'Close window')}
                    busy={vault.busy}
                    onClose={close}
                    actions={
                        <>
                            <Button type="button" disabled={vault.busy} onClick={close}>
                                {t('关闭', 'Close')}
                            </Button>
                            <ConsentButton form={formId} disabled={vault.busy}>
                                {item.sandbox
                                    ? t('填写测试卡', 'Fill test card')
                                    : t('允许填写', 'Allow fill')}
                            </ConsentButton>
                        </>
                    }
                >
                    <form id={formId} autoComplete="off" onSubmit={submit}>
                        <div className={styles.body}>
                            {item.grants?.map((g) => (
                                <div key={g.id} className={styles.panel}>
                                    <div className={styles.row}>
                                        <strong className={styles.grow}>
                                            {g.alias} · {g.origin}
                                        </strong>
                                        <Button
                                            size="small"
                                            type="button"
                                            disabled={vault.busy}
                                            onClick={() => vault.run((api) => api.revoke(g.id))}
                                        >
                                            {t('撤销', 'Revoke')}
                                        </Button>
                                    </div>
                                    <div className={styles.muted}>
                                        {state.environments.find((p) => p.id === g.profileId)
                                            ?.name || t('环境已移除', 'Missing profile')}{' '}
                                        · {g.clientId} ·{' '}
                                        {g.remember
                                            ? t('持续有效', 'Remembered')
                                            : t('仅一次', 'One use')}
                                    </div>
                                    <div className={styles.muted}>
                                        {g.fields
                                            .map((key) => names[key] || key.slice(7))
                                            .join(' · ')}
                                    </div>
                                </div>
                            ))}
                            <Field label={t('浏览器环境', 'Profile')} required>
                                <Select name="profileId" required defaultValue="">
                                    <option value="" disabled>
                                        {t('请选择指定环境', 'Choose a profile')}
                                    </option>
                                    {state.environments.map((p) => (
                                        <option key={p.id} value={p.id}>
                                            {p.name}
                                        </option>
                                    ))}
                                </Select>
                            </Field>
                            <Field label={t('网站来源', 'Site origin')} required>
                                <Input
                                    name="origin"
                                    type="url"
                                    placeholder={
                                        item.sandbox
                                            ? 'http://127.0.0.1:8080'
                                            : 'https://example.org'
                                    }
                                    required
                                />
                            </Field>
                            {item.sandbox ? (
                                <p>
                                    {t(
                                        '仅向本机测试表单填写示例卡的持卡人、卡号和有效期。不会发送账单资料，也不会提交。',
                                        'Fill the local test form with the example cardholder, number and expiry. Billing information stays private. No submission.',
                                    )}
                                </p>
                            ) : (
                                <>
                                    <div className={styles.row}>
                                        <Field
                                            className={styles.grow}
                                            label={t('客户端标签', 'Client label')}
                                            required
                                        >
                                            <Input
                                                name="clientId"
                                                defaultValue="codex"
                                                required
                                                maxLength={48}
                                            />
                                        </Field>
                                        <Field
                                            className={styles.grow}
                                            label={t(
                                                '授权别名（Agent 可见）',
                                                'Alias visible to agent',
                                            )}
                                            required
                                        >
                                            <Input name="alias" required maxLength={40} />
                                        </Field>
                                    </div>
                                    <strong>{t('允许填写的字段', 'Allowed fields')}</strong>
                                    <div className={styles.row}>
                                        {item.present.map((key) => (
                                            <Checkbox
                                                name="field"
                                                key={key}
                                                value={key}
                                                label={names[key] || key.slice(7)}
                                            />
                                        ))}
                                    </div>
                                    <Checkbox
                                        name="remember"
                                        label={t(
                                            '记住授权，直至撤销或改动这些字段',
                                            'Remember until revoked or a selected value changes',
                                        )}
                                    />
                                    <div className={styles.muted}>
                                        {t(
                                            '默认仅可尝试一次。限接入 Cabin 的表单。标签由本机客户端声明，网页及其控制者可能看到填入的内容。',
                                            'One attempt by default. Participating forms only. Clients declare their own label. The site and page controllers may see filled data.',
                                        )}
                                    </div>
                                </>
                            )}
                            {vault.failure && (
                                <span role="alert" className={styles.error}>
                                    {vaultError(vault.failure, t)}
                                </span>
                            )}
                        </div>
                    </form>
                </ConsentDialog>
            )}
        </>
    );
}
