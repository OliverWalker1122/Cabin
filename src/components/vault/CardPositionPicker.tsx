import { useState } from 'react';
import { Button, Checkbox, makeStyles, tokens } from '@fluentui/react-components';
import { useI18n } from '../../i18n';
import { vaultApi } from '../../services';
import type { CardPositions, CardRole } from '../../types/vault';
import { vaultError } from './vaultFields';

const useStyles = makeStyles({
    picker: { display: 'grid', gap: '8px' },
    row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
    label: { flex: '1 1 120px' },
    error: { color: tokens.colorPaletteRedForeground1 },
    hint: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200 },
});

export function PositionLabel({ path }: { path: number[] }) {
    const { t } = useI18n();
    const frame = path
        .slice(0, -1)
        .map((n) => n + 1)
        .join(' → ');
    return (
        <span>
            {frame ? t('内嵌框 ', 'Frame ') + frame : t('顶层网页', 'Top page')}
            {' · '}
            {t('控件 ', 'Control ')}
            {path[path.length - 1] + 1}
        </span>
    );
}

interface Props {
    target: { itemId: string; profileId: string; origin: string };
    names: Record<CardRole, string>;
    initial?: CardPositions;
    onFinish: (positions?: CardPositions) => void;
}

export default function CardPositionPicker({ target, names, initial, onFinish }: Props) {
    const styles = useStyles();
    const { t } = useI18n();
    const [positions, update] = useState<CardPositions>(initial ?? {});
    const [split, setSplit] = useState(!!initial?.month);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const complete =
        positions.cardNumber && (split ? positions.month && positions.year : positions.expiry);
    const pick = async (role: CardRole) => {
        setBusy(true);
        setError('');
        const result = await vaultApi
            .desktop()
            ?.pickPosition(target)
            .catch(() => null);
        setBusy(false);
        if (!result?.ok) {
            setError(
                result && result.code !== 'unverified_field'
                    ? vaultError(result, t)
                    : t(
                          '请先在原网页点选可编辑的输入框。',
                          'First select an editable input on the original page.',
                      ),
            );
            return;
        }
        if (
            Object.entries(positions).some(
                ([key, path]) => key !== role && path.join('.') === result.data.join('.'),
            )
        ) {
            setError(t('这个位置已指定给其他字段。', 'This control is assigned to another field.'));
            return;
        }
        update({ ...positions, [role]: result.data });
    };
    const remove = (...roles: CardRole[]) => {
        const next = { ...positions };
        for (const role of roles) delete next[role];
        update(next);
        setError('');
    };
    const roles: CardRole[] = split ? ['cardNumber', 'month', 'year'] : ['cardNumber', 'expiry'];
    roles.push('cardholder', 'cvc');
    return (
        <div className={styles.picker}>
            <strong>{t('手动指定位置', 'Choose field positions')}</strong>
            <div className={styles.hint}>
                {t(
                    '在原网页点一下空白输入框，切回 Cabin，点对应行的「记下位置」。逐项重复，再预览核对。此时不会填写。',
                    'Select an empty field on the page. Switch back to Cabin and choose “Use focus” for its row. Repeat, then review. Nothing is filled yet.',
                )}
            </div>
            <Checkbox
                label={t('月份与年份分开', 'Separate month and year')}
                checked={split}
                disabled={busy}
                onChange={(_, data) => {
                    setSplit(data.checked === true);
                    remove('month', 'year', 'expiry');
                }}
            />
            {roles.map((role) => {
                const path = positions[role];
                return (
                    <div className={styles.row} key={role}>
                        <div className={styles.label}>
                            {names[role]}
                            {(role === 'cardholder' || role === 'cvc') &&
                                t('（可选）', ' (optional)')}
                            {path && (
                                <div className={styles.hint}>
                                    <PositionLabel path={path} />
                                </div>
                            )}
                        </div>
                        {path && (
                            <Button
                                disabled={busy}
                                size="small"
                                appearance="subtle"
                                onClick={() => remove(role)}
                            >
                                {t('清除', 'Clear')}
                            </Button>
                        )}
                        <Button disabled={busy} size="small" onClick={() => void pick(role)}>
                            {t('记下位置', 'Use focus')}
                        </Button>
                    </div>
                );
            })}
            {error && (
                <div role="alert" className={styles.error}>
                    {error}
                </div>
            )}
            <div className={styles.row}>
                <Button disabled={busy} onClick={() => onFinish()}>
                    {t('自动识别', 'Detect automatically')}
                </Button>
                <Button
                    disabled={busy || !complete}
                    appearance="primary"
                    onClick={() => onFinish(positions)}
                >
                    {t('核对位置', 'Review positions')}
                </Button>
            </div>
        </div>
    );
}
