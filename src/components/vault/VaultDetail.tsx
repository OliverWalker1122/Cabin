import { useCallback, useEffect, useRef, useState } from 'react';
import {
    Button,
    Dialog,
    DialogActions,
    DialogBody,
    DialogContent,
    DialogSurface,
    DialogTitle,
    Input,
    makeStyles,
    tokens,
} from '@fluentui/react-components';
import { Eye20Regular, EyeOff20Regular } from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import { vaultApi } from '../../services';
import type { VaultField, VaultSummary } from '../../types/vault';
import { fieldNames, vaultError } from './vaultFields';

const useStyles = makeStyles({
    help: { color: tokens.colorNeutralForeground2, marginBottom: '12px' },
    title: { overflowWrap: 'anywhere' },
    row: {
        display: 'grid',
        gridTemplateColumns: 'minmax(88px, 30%) minmax(0, 1fr) auto',
        gap: '8px',
        alignItems: 'center',
        padding: '8px 0',
        borderBottom: '1px solid var(--glass-border)',
    },
    value: {
        fontFamily: tokens.fontFamilyMonospace,
        overflowWrap: 'anywhere',
        whiteSpace: 'pre-wrap',
        userSelect: 'text',
    },
    error: { color: tokens.colorPaletteRedForeground1 },
});

interface Props {
    item: VaultSummary;
    onClose: () => void;
    onEdit: () => void;
}

export default function VaultDetail({ item, onClose, onEdit }: Props) {
    const { t } = useI18n();
    const styles = useStyles();
    const labels = fieldNames(t);
    for (const key of item.present) if (key.startsWith('custom.')) labels[key] = key.slice(7);
    const [revealed, setRevealed] = useState<{ key: VaultField | 'localCode'; value: string }>();
    const [verify, setVerify] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const generation = useRef(0);
    const hide = useCallback(() => {
        generation.current++;
        setVerify(false);
        setBusy(false);
        setRevealed(undefined);
    }, []);

    useEffect(() => {
        const pending = generation;
        window.addEventListener('blur', hide);
        document.addEventListener('visibilitychange', hide);
        return () => {
            pending.current++;
            window.removeEventListener('blur', hide);
            document.removeEventListener('visibilitychange', hide);
        };
    }, [hide]);

    useEffect(() => {
        if (!revealed) return;
        const timer = window.setTimeout(hide, 20_000);
        return () => window.clearTimeout(timer);
    }, [hide, revealed]);

    const showCode = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy) return;
        const passphrase = String(new FormData(event.currentTarget).get('proof') ?? '');
        event.currentTarget.reset();
        setBusy(true);
        setError('');
        const version = ++generation.current;
        const result = await vaultApi
            .desktop()
            ?.revealCode(item.id, passphrase)
            .catch(() => null);
        if (version !== generation.current || !document.hasFocus()) return;
        setBusy(false);
        if (result?.ok) {
            setVerify(false);
            setRevealed({ key: 'localCode', value: result.data });
        } else setError(vaultError(result ?? { ok: false, code: 'unavailable' }, t));
    };

    const toggle = async (key: VaultField) => {
        hide();
        setError('');
        if (revealed?.key === key) return;
        const version = generation.current;
        const response = await vaultApi
            .desktop()
            ?.reveal(item.id, key)
            .catch(() => null);
        if (version !== generation.current || !document.hasFocus()) return;
        if (response?.ok) {
            const value =
                key === 'expiry'
                    ? response.data.replace(/^(\d{2})\/20(\d{2})$/, '$1/$2')
                    : response.data;
            setRevealed({ key, value });
        } else setError(vaultError(response ?? { ok: false, code: 'unavailable' }, t));
    };

    return (
        <Dialog
            open
            onOpenChange={(_, data) => {
                if (!data.open) onClose();
            }}
        >
            <DialogSurface>
                <DialogBody>
                    <DialogTitle className={styles.title}>{item.title}</DialogTitle>
                    <DialogContent>
                        <div className={styles.help}>
                            {t(
                                '一次显示一个字段，20 秒后或窗口失去焦点时隐藏。',
                                'One field is visible at a time. It hides after 20 seconds or when you leave the window.',
                            )}
                        </div>
                        {item.present.map((key) => {
                            const visible = revealed?.key === key;
                            const mask = key === 'cardNumber' ? '•••• ' + item.last4 : '••••••';
                            return (
                                <div key={key} className={styles.row}>
                                    <span>{labels[key]}</span>
                                    <span className={styles.value}>
                                        {visible ? revealed.value : mask}
                                    </span>
                                    <Button
                                        appearance="subtle"
                                        icon={visible ? <EyeOff20Regular /> : <Eye20Regular />}
                                        aria-label={
                                            (visible ? t('隐藏', 'Hide ') : t('显示', 'Show ')) +
                                            labels[key]
                                        }
                                        onClick={() => toggle(key)}
                                    />
                                </div>
                            );
                        })}
                        {item.hasCode && (
                            <>
                                <div className={styles.row}>
                                    <span>{t('安全码（CVV）', 'CVV or CVC')}</span>
                                    <span className={styles.value}>
                                        {revealed?.key === 'localCode' ? revealed.value : '•••'}
                                    </span>
                                    <Button
                                        appearance="subtle"
                                        aria-label={
                                            revealed?.key === 'localCode' || verify
                                                ? t('隐藏安全码', 'Hide code')
                                                : t('显示安全码', 'Show code')
                                        }
                                        icon={
                                            revealed?.key === 'localCode' || verify ? (
                                                <EyeOff20Regular />
                                            ) : (
                                                <Eye20Regular />
                                            )
                                        }
                                        onClick={() => {
                                            hide();
                                            setError('');
                                            if (!verify && revealed?.key !== 'localCode')
                                                setVerify(true);
                                        }}
                                    />
                                </div>
                                {verify && (
                                    <form
                                        onSubmit={showCode}
                                        className={styles.row}
                                        autoComplete="off"
                                    >
                                        <label htmlFor="code-proof">
                                            {t('主密码', 'Master password')}
                                        </label>
                                        <Input
                                            id="code-proof"
                                            name="proof"
                                            type="password"
                                            required
                                            autoComplete="new-password"
                                        />
                                        <Button type="submit" disabled={busy}>
                                            {t('验证并显示', 'Verify and reveal')}
                                        </Button>
                                    </form>
                                )}
                            </>
                        )}
                        {error && (
                            <p role="alert" className={styles.error}>
                                {error}
                            </p>
                        )}
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={onEdit}>{t('编辑', 'Edit')}</Button>
                        <Button appearance="primary" onClick={onClose}>
                            {t('关闭', 'Close')}
                        </Button>
                    </DialogActions>
                </DialogBody>
            </DialogSurface>
        </Dialog>
    );
}
