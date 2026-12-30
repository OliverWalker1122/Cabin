import React from 'react';
import { Button, Field, Input, makeStyles, tokens } from '@fluentui/react-components';
import { LockClosed28Regular, ShieldLock28Regular } from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import type { VaultFailure } from '../../types/vault';
import { vaultError } from './vaultFields';

const useStyles = makeStyles({
    embedded: { display: 'grid', gap: '12px', marginTop: '16px' },
    wrapper: {
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        padding: '24px 0',
    },
    form: {
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
        boxSizing: 'border-box',
        width: 'min(100%, 420px)',
        margin: 'auto',
        padding: '28px',
        borderRadius: tokens.borderRadiusXLarge,
        backgroundColor: 'var(--glass-card)',
        border: '1px solid var(--glass-border)',
        boxShadow: tokens.shadow2,
    },
    icon: {
        display: 'grid',
        placeItems: 'center',
        borderRadius: tokens.borderRadiusLarge,
        backgroundColor: tokens.colorBrandBackground2,
        color: tokens.colorBrandForeground2,
        width: '48px',
        height: '48px',
    },
    heading: {
        margin: '0 0 6px',
        fontSize: tokens.fontSizeBase500,
        lineHeight: tokens.lineHeightBase500,
    },
    secondary: { color: tokens.colorNeutralForeground2, margin: 0 },
    note: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
    error: { color: tokens.colorPaletteRedForeground1 },
});

interface Props {
    embedded?: boolean;
    create: boolean;
    busy: boolean;
    failure: VaultFailure | null;
    onMismatch: () => void;
    onOpen: (passphrase: string) => void;
}

export default function VaultGate({ embedded, create, busy, failure, onMismatch, onOpen }: Props) {
    const styles = useStyles();
    const { t } = useI18n();
    const submit = (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy) return;
        const form = new FormData(event.currentTarget);
        const passphrase = String(form.get('passphrase') || '');
        if (create && form.get('confirm') !== passphrase) {
            onMismatch();
            return;
        }
        event.currentTarget.reset();
        onOpen(passphrase);
    };
    return (
        <div className={embedded ? undefined : styles.wrapper}>
            <form
                className={embedded ? styles.embedded : styles.form}
                onSubmit={submit}
                autoComplete="off"
                spellCheck={false}
            >
                {!embedded && (
                    <div className={styles.icon}>
                        {create ? <ShieldLock28Regular /> : <LockClosed28Regular />}
                    </div>
                )}
                <div>
                    <h2 className={styles.heading}>
                        {create
                            ? t('创建本地保险库', 'Create a local vault')
                            : t('保险库已锁定', 'Vault locked')}
                    </h2>
                    <p className={styles.secondary}>
                        {create
                            ? t(
                                  '在本机加密保存身份资料、登录信息和信用卡。MCP 和 REST 不提供这些数据。',
                                  'Store identities, logins and credit cards on this device. Cabin does not expose them to agents through its automation API.',
                              )
                            : t(
                                  '输入主密码，查看这台设备上的条目。',
                                  'Enter your passphrase to access items on this device.',
                              )}
                    </p>
                </div>
                <Field label={t('主密码', 'Vault passphrase')} required>
                    <Input
                        type="password"
                        name="passphrase"
                        placeholder={
                            create ? t('至少 10 个字符', 'At least 10 characters') : undefined
                        }
                        maxLength={1024}
                        autoComplete="new-password"
                    />
                </Field>
                {create && (
                    <Field label={t('确认主密码', 'Confirm passphrase')} required>
                        <Input
                            type="password"
                            name="confirm"
                            maxLength={1024}
                            autoComplete="new-password"
                        />
                    </Field>
                )}
                {failure && (
                    <div role="alert" className={styles.error}>
                        {vaultError(failure, t)}
                    </div>
                )}
                <Button type="submit" appearance="primary" disabled={busy}>
                    {busy
                        ? t('正在处理…', 'Working…')
                        : create
                          ? t('创建保险库', 'Create vault')
                          : t('解锁', 'Unlock')}
                </Button>
                <div className={styles.note}>
                    {create
                        ? t(
                              '请妥善保管主密码和系统密钥。丢失任一项都无法恢复。普通配置备份不包含保险库。',
                              'Keep your passphrase and system key. Both are required for recovery. Settings backups exclude the vault.',
                          )
                        : t(
                              '闲置 15 分钟、锁屏或隐藏到托盘后自动锁定。',
                              'Locks after 15 minutes of inactivity, screen lock or hiding to the tray.',
                          )}
                </div>
            </form>
        </div>
    );
}
