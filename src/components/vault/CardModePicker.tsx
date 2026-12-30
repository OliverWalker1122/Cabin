import { useEffect, useId, useState } from 'react';
import { Select, makeStyles, tokens } from '@fluentui/react-components';
import { Payment20Regular } from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import { vaultApi } from '../../services';
import type { CardMode, VaultFailure } from '../../types/vault';
import { vaultError } from './vaultFields';

const useStyles = makeStyles({
    row: {
        display: 'flex',
        gap: '12px',
        alignItems: 'center',
        padding: '12px 16px',
        border: '1px solid var(--glass-border)',
        borderRadius: tokens.borderRadiusLarge,
        backgroundColor: 'var(--glass-card)',
        flexShrink: 0,
        flexWrap: 'wrap',
    },
    copy: { flex: '1 1 320px', minWidth: 0 },
    title: { fontWeight: tokens.fontWeightSemibold },
    description: { margin: '3px 0 0', color: tokens.colorNeutralForeground2 },
    error: { margin: '3px 0 0', color: tokens.colorPaletteRedForeground1 },
});

export default function CardModePicker() {
    const styles = useStyles();
    const { t } = useI18n();
    const id = useId();
    const [mode, setMode] = useState<CardMode | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<VaultFailure | null>(null);
    useEffect(() => {
        let active = true;
        async function load() {
            const result = await vaultApi
                .desktop()
                ?.cardMode()
                .catch(() => null);
            if (!active) return;
            if (result?.ok) setMode(result.data);
            else setError(result || { ok: false, code: 'unavailable' });
        }
        void load();
        return () => {
            active = false;
        };
    }, []);

    const save = async (next: CardMode) => {
        setSaving(true);
        setError(null);
        const result = await vaultApi
            .desktop()
            ?.setCardMode(next)
            .catch(() => null);
        if (result?.ok) setMode(result.data);
        else setError(result || { ok: false, code: 'unavailable' });
        setSaving(false);
    };

    return (
        <div className={styles.row}>
            <Payment20Regular aria-hidden />
            <div className={styles.copy}>
                <label className={styles.title} htmlFor={id}>
                    {t('AI 填卡方式', 'AI card fill mode')}
                </label>
                <p id={id + '-hint'} aria-live="polite" className={styles.description}>
                    {mode &&
                        t(
                            '所有环境仅允许此方式。',
                            'Only this mode is allowed across all profiles. ',
                        )}
                    {mode === 'form' &&
                        t(
                            'AI 可先标出空白字段，你确认后由 Cabin 一次填入。',
                            'AI can map empty fields. Cabin fills them together after your approval.',
                        )}
                    {mode === 'focused' &&
                        t(
                            'AI 逐项定位，Cabin 按占位符填写。需另行同意交还控制权，AI 可能读到已填内容。',
                            'AI locates each field and sends Cabin a placeholder. Returning control requires separate approval and may expose filled values to AI.',
                        )}
                </p>
                {error && (
                    <p role="alert" className={styles.error}>
                        {vaultError(error, t)}
                    </p>
                )}
            </div>
            <Select
                id={id}
                name="agentCardMode"
                aria-describedby={id + '-hint'}
                disabled={!mode || saving}
                value={mode ?? ''}
                onChange={(_, { value }) => {
                    if (value === 'form' || value === 'focused') void save(value);
                }}
            >
                {!mode && <option value="">—</option>}
                <option value="form">{t('整表填写', 'Whole form')}</option>
                <option value="focused">{t('逐项定位（占位符）', 'One field at a time')}</option>
            </Select>
        </div>
    );
}
