import React, { useRef, useState } from 'react';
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
    makeStyles,
    tokens,
} from '@fluentui/react-components';
import { ArrowUpload16Regular } from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import { readCardFile } from './cardImport';
import type {
    VaultFailure,
    VaultField,
    VaultInput,
    VaultKind,
    VaultSummary,
} from '../../types/vault';
import { fieldNames, fields, kindNames, required, vaultError } from './vaultFields';

const useStyles = makeStyles({
    grid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(206px, 100%), 1fr))',
        gap: '14px 16px',
        padding: '2px 2px 12px',
        '@media (max-height: 690px)': { rowGap: '10px' },
    },
    wide: { gridColumn: '1 / -1' },
    input: { width: '100%', minWidth: 0 },
    importRow: {
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '6px 12px',
        padding: '0 2px 10px',
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
    },
    help: {
        gridColumn: '1 / -1',
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
    },
    divider: {
        gridColumn: '1 / -1',
        paddingTop: '10px',
        borderTop: '1px solid var(--glass-border)',
        fontWeight: tokens.fontWeightSemibold,
    },
    error: { color: tokens.colorPaletteRedForeground1, paddingTop: '8px' },
});

interface Props {
    kind: VaultKind;
    item?: VaultSummary;
    busy: boolean;
    failure: VaultFailure | null;
    onSave: (input: VaultInput) => void;
    onClose: () => void;
}

export default function VaultEditor({ kind, item, busy, failure, onSave, onClose }: Props) {
    const styles = useStyles();
    const { t } = useI18n();
    const labels = fieldNames(t);
    const custom = item?.present.filter((key) => key.startsWith('custom.')) ?? [];
    const allFields = [...fields[kind], ...custom];
    for (const key of custom) labels[key] = key.slice(7);
    const [splitName, setSplitName] = useState(
        Boolean(item?.present.some((key) => key === 'givenName' || key === 'familyName')),
    );
    const [expiry, setExpiry] = useState('');
    const [saveCode, setSaveCode] = useState(Boolean(item?.hasCode));
    const [extra, setExtra] = useState(0);
    const [customError, setCustomError] = useState(false);
    const [removed, setRemoved] = useState<VaultField[]>([]);
    const name = kindNames(t)[kind];
    const picker = useRef<HTMLInputElement>(null);
    const importedNumber = useRef('');
    const [draft, setDraft] = useState<VaultInput['fields'] | null>(null);
    const [reading, setReading] = useState(false);
    const [importError, setImportError] = useState('');
    const [title, setTitle] = useState(item?.title ?? '');
    const importFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const control = event.currentTarget;
        const file = control.files?.[0];
        control.value = '';
        if (!file || reading || busy || item || kind !== 'card' || draft) return;
        const form = control.form;
        if (!form) return;
        const hasInput = () =>
            Array.from(new FormData(form)).some(([key, value]) => key !== 'title' && !!value);
        const keep = t(
            '请在空白卡片中导入，已输入的内容会保留。',
            'Import into a blank card. Your entries have been preserved.',
        );
        if (hasInput()) {
            setImportError(keep);
            return;
        }
        setImportError('');
        setReading(true);
        const parsed = await readCardFile(file);
        if (!control.isConnected || picker.current !== control) return;
        setReading(false);
        if (hasInput()) {
            setImportError(keep);
            return;
        }
        if (!parsed.ok) {
            const messages = {
                missing: t(
                    '未找到卡号。请检查文件或手动填写。',
                    'No card number found. Check the file or enter the card manually.',
                ),
                ambiguous: t(
                    '发现多条卡号。请选择仅含一张卡的文件。',
                    'More than one card number found. Choose a file with a single card.',
                ),
                file: t(
                    '无法读取这张卡。请选择不超过 256 KB 的 JSON，卡号请使用数字字符串。',
                    'Choose a valid JSON file up to 256 KB with the card number as a string of digits.',
                ),
            };
            setImportError(messages[parsed.reason]);
            return;
        }
        // Keep the number out of form controls, component props and text.
        importedNumber.current = parsed.number;
        const last4 = parsed.number.slice(-4);
        setTitle((previous) => (previous.trim() ? previous : t('信用卡 ', 'Card ') + last4));
        setExpiry(parsed.fields.expiry || '');
        setSplitName(Boolean(parsed.fields.givenName || parsed.fields.familyName));
        setDraft(parsed.fields);
    };
    const submit = (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy || reading) return;
        setImportError('');
        const form = new FormData(event.currentTarget);
        const updated: VaultInput['fields'] = {};
        for (const key of allFields) {
            const value = form.get(key);
            if (removed.includes(key)) updated[key] = '';
            else if (typeof value === 'string' && value !== '') updated[key] = value;
        }
        if (draft && kind === 'card' && !item) updated.cardNumber = importedNumber.current;
        for (let i = 0; i < extra; i++) {
            const keyName = String(form.get('key-' + i) || '').trim();
            const value = String(form.get('value-' + i) || '').trim();
            if (!keyName && !value) continue;
            const key = ('custom.' + keyName) as VaultField;
            if (!keyName || !value || allFields.includes(key) || key in updated) {
                setCustomError(true);
                return;
            }
            updated[key] = value;
        }
        setCustomError(false);
        const securityCode = saveCode && form.get('securityCode');
        onSave({
            id: item?.id,
            kind,
            title: String(form.get('title') || ''),
            fields: updated,
            ...(kind === 'card' ? { saveCode } : {}),
            ...(typeof securityCode === 'string' && securityCode ? { securityCode } : {}),
        });
    };

    const placeholders: Partial<Record<VaultField, string>> = {
        expiry: 'MM/YY',
        website: 'https://example.com',
    };

    return (
        <Dialog
            open
            onOpenChange={(_, data) => {
                if (!data.open && !busy) onClose();
            }}
        >
            <DialogSurface>
                <form
                    onSubmit={submit}
                    onInput={() => {
                        if (importError) setImportError('');
                    }}
                    autoComplete="off"
                    spellCheck={false}
                >
                    <DialogBody>
                        <DialogTitle>
                            {(item ? t('编辑', 'Edit ') : t('添加', 'Add ')) + name}
                        </DialogTitle>
                        <DialogContent>
                            {kind === 'card' && !item && (
                                <div className={styles.importRow}>
                                    {draft ? (
                                        <span role="status">
                                            {t(
                                                '已从文件读取，尚未保存。请核对卡片，安全码需另行输入。',
                                                'Review the imported card before saving. Enter any security code separately.',
                                            )}
                                        </span>
                                    ) : (
                                        <>
                                            <input
                                                ref={picker}
                                                type="file"
                                                hidden
                                                accept=".json,application/json"
                                                aria-label={t(
                                                    '选择本地卡片文件',
                                                    'Choose a local card file',
                                                )}
                                                onChange={importFile}
                                            />
                                            <Button
                                                size="small"
                                                type="button"
                                                icon={<ArrowUpload16Regular />}
                                                disabled={reading || busy}
                                                onClick={() => picker.current?.click()}
                                            >
                                                {t('从 JSON 导入', 'Import from JSON')}
                                            </Button>
                                            <span>
                                                {t(
                                                    '仅在本机读取一张卡，不导入安全码。',
                                                    'One card, processed locally. No security code imported.',
                                                )}
                                            </span>
                                            {importError && (
                                                <span className={styles.error} role="alert">
                                                    {importError}
                                                </span>
                                            )}
                                        </>
                                    )}
                                </div>
                            )}
                            <div className={styles.grid}>
                                {item && (
                                    <div className={styles.help}>
                                        {t(
                                            '已保存的字段留空即可保留原值。',
                                            'Leave saved fields blank to keep their current values.',
                                        )}
                                    </div>
                                )}
                                <Field
                                    label={labels.title}
                                    required
                                    className={kind === 'card' ? undefined : styles.wide}
                                >
                                    <Input
                                        name="title"
                                        value={title}
                                        onChange={(_, data) => setTitle(data.value)}
                                        placeholder={t(
                                            '只写方便辨认的别名',
                                            'Choose a non-sensitive label',
                                        )}
                                        maxLength={64}
                                        autoComplete="off"
                                    />
                                </Field>
                                {allFields.map((key) => {
                                    if (!splitName && key === 'familyName') return null;
                                    if (!splitName && key === 'givenName')
                                        return (
                                            <div key={key} className={styles.wide}>
                                                <Button
                                                    type="button"
                                                    size="small"
                                                    appearance="subtle"
                                                    onClick={() => setSplitName(true)}
                                                >
                                                    {t(
                                                        '补充分开的姓和名',
                                                        'Add separate given and family names',
                                                    )}
                                                </Button>
                                            </div>
                                        );
                                    const exists = item?.present.includes(key);
                                    const remove = removed.includes(key);
                                    const masked = !!draft && key === 'cardNumber';
                                    const hidden =
                                        (key === 'cardNumber' && !masked) || key === 'password';
                                    const clearable = exists && !required.includes(key);
                                    const placeholder = remove
                                        ? t('保存后清除', 'Will be cleared')
                                        : exists
                                          ? t('已保存', 'Saved')
                                          : placeholders[key];
                                    return (
                                        <React.Fragment key={(draft ? 'file-' : '') + key}>
                                            {key === 'address' && (
                                                <div className={styles.divider}>
                                                    {kind === 'card'
                                                        ? t('账单地址', 'Billing address')
                                                        : t('联系地址', 'Mailing address')}
                                                </div>
                                            )}
                                            <Field
                                                label={labels[key]}
                                                hint={
                                                    key === 'expiry'
                                                        ? t(
                                                              '输入 0930 即显示 09/30，也支持 09/2030。',
                                                              'Type 0930 for 09/30, or enter 09/2030.',
                                                          )
                                                        : undefined
                                                }
                                                required={!exists && required.includes(key)}
                                                className={
                                                    key === 'website' ? styles.wide : undefined
                                                }
                                                validationState={
                                                    failure?.field === key ? 'error' : 'none'
                                                }
                                            >
                                                <Input
                                                    className={styles.input}
                                                    name={key}
                                                    autoComplete={hidden ? 'new-password' : 'off'}
                                                    type={hidden ? 'password' : 'text'}
                                                    disabled={remove}
                                                    readOnly={masked}
                                                    {...(masked
                                                        ? {
                                                              value:
                                                                  '•••• ' +
                                                                  importedNumber.current.slice(-4),
                                                          }
                                                        : draft && key !== 'expiry'
                                                          ? { defaultValue: draft[key] }
                                                          : {})}
                                                    placeholder={placeholder}
                                                    inputMode={
                                                        key === 'cardNumber' || key === 'expiry'
                                                            ? 'numeric'
                                                            : undefined
                                                    }
                                                    {...(key === 'expiry' && {
                                                        value: expiry,
                                                        onChange: (_event, data) => {
                                                            const value = data.value.replace(
                                                                /\s+/g,
                                                                '',
                                                            );
                                                            setExpiry(
                                                                value.replace(
                                                                    /^(\d{2})(\d{1,4})$/,
                                                                    '$1/$2',
                                                                ),
                                                            );
                                                        },
                                                    })}
                                                    maxLength={
                                                        key === 'password'
                                                            ? 1024
                                                            : key === 'expiry'
                                                              ? 7
                                                              : 256
                                                    }
                                                    contentAfter={
                                                        clearable ? (
                                                            <Button
                                                                appearance="transparent"
                                                                size="small"
                                                                type="button"
                                                                aria-label={
                                                                    (remove
                                                                        ? t('保留', 'Keep ')
                                                                        : t('清除', 'Clear ')) +
                                                                    labels[key]
                                                                }
                                                                onClick={() =>
                                                                    setRemoved((previous) =>
                                                                        remove
                                                                            ? previous.filter(
                                                                                  (k) => k !== key,
                                                                              )
                                                                            : [...previous, key],
                                                                    )
                                                                }
                                                            >
                                                                {remove
                                                                    ? t('撤销', 'Undo')
                                                                    : t('清除', 'Clear')}
                                                            </Button>
                                                        ) : undefined
                                                    }
                                                />
                                            </Field>
                                            {key === 'expiry' && (
                                                <>
                                                    <Checkbox
                                                        name="saveCode"
                                                        checked={saveCode}
                                                        label={t(
                                                            '在本机加密保存安全码（CVV）',
                                                            'Save encrypted CVV or CVC on this device',
                                                        )}
                                                        onChange={(_, data) =>
                                                            setSaveCode(data.checked === true)
                                                        }
                                                    />
                                                    {saveCode && (
                                                        <Field
                                                            label={t(
                                                                '安全码（3 或 4 位）',
                                                                'Security code (3 or 4 digits)',
                                                            )}
                                                            required={!item?.hasCode}
                                                        >
                                                            <Input
                                                                name="securityCode"
                                                                type="password"
                                                                autoComplete="new-password"
                                                                inputMode="numeric"
                                                                pattern="[0-9]{3,4}"
                                                                minLength={3}
                                                                maxLength={4}
                                                                placeholder={
                                                                    item?.hasCode
                                                                        ? t('已保存', 'Saved')
                                                                        : '•••'
                                                                }
                                                            />
                                                        </Field>
                                                    )}
                                                    <div className={styles.help}>
                                                        {saveCode
                                                            ? t(
                                                                  '查看需验证主密码。安全码不进备份，填入网页时另行确认。更换卡号请重填安全码。',
                                                                  'Viewing requires the master password. Excluded from backups. Approve each fill separately. Re-enter the code if you change card numbers.',
                                                              )
                                                            : item?.hasCode
                                                              ? t(
                                                                    '保存后将删除已存的安全码。',
                                                                    'Saving will remove the stored code.',
                                                                )
                                                              : t(
                                                                    '默认不保存安全码，可在填写网页时临时输入。',
                                                                    'Off by default. You can enter the code once when filling a page.',
                                                                )}
                                                    </div>
                                                </>
                                            )}
                                        </React.Fragment>
                                    );
                                })}
                                {Array.from({ length: extra }, (_, index) => (
                                    <React.Fragment key={index}>
                                        <Field label={t('字段名', 'Field name')}>
                                            <Input
                                                name={'key-' + index}
                                                maxLength={24}
                                                placeholder="department"
                                            />
                                        </Field>
                                        <Field label={t('普通资料', 'Non-sensitive value')}>
                                            <Input name={'value-' + index} maxLength={256} />
                                        </Field>
                                    </React.Fragment>
                                ))}
                                {kind === 'identity' && custom.length + extra < 12 && (
                                    <div className={styles.wide}>
                                        <Button
                                            size="small"
                                            type="button"
                                            onClick={() => setExtra((n) => n + 1)}
                                        >
                                            {t('添加自定义字段', 'Add custom field')}
                                        </Button>
                                        {!!extra && (
                                            <div className={styles.help}>
                                                {t(
                                                    '字段名使用字母、数字、下划线或短横线。请勿保存密码、验证码或支付信息。',
                                                    'Use letters, digits, _ or - in names. Keep passwords, verification codes and payment data out of these fields.',
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )}
                                {customError && (
                                    <div role="alert" className={styles.error}>
                                        {t(
                                            '请填写不重复的字段名和对应值。',
                                            'Provide a unique name and value for each field.',
                                        )}
                                    </div>
                                )}
                            </div>
                            {failure && !importError && (
                                <div className={styles.error} role="alert">
                                    {vaultError(failure, t)}
                                </div>
                            )}
                        </DialogContent>
                        <DialogActions>
                            <Button type="button" onClick={onClose} disabled={busy}>
                                {t('取消', 'Cancel')}
                            </Button>
                            <Button type="submit" appearance="primary" disabled={busy || reading}>
                                {t('保存', 'Save')}
                            </Button>
                        </DialogActions>
                    </DialogBody>
                </form>
            </DialogSurface>
        </Dialog>
    );
}
