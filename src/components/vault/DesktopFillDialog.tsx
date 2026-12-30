import { useEffect, useRef, useState } from 'react';
import {
    Button,
    Checkbox,
    Field,
    Input,
    Select,
    Spinner,
    makeStyles,
    tokens,
} from '@fluentui/react-components';
import { ConsentDialog, ConsentButton, ConsentActions } from '../common/ConsentDialog';
import {
    Globe20Regular,
    ArrowHookDownRight20Regular,
    LockClosed16Regular,
} from '@fluentui/react-icons';
import { useEnvironment } from '../../contexts/EnvironmentContext';
import { useVault } from '../../hooks/useVault';
import { useI18n } from '../../i18n';
import { vaultApi } from '../../services';
import type {
    AssistanceRequest,
    CardPositions,
    CardRole,
    FillPreview,
    VaultFailure,
    VaultField,
    VaultSummary,
} from '../../types/vault';
import VaultGate from './VaultGate';
import AssistanceMeta from './AssistanceMeta';
import CardPositionPicker, { PositionLabel } from './CardPositionPicker';
import { fieldNames, vaultError } from './vaultFields';

const useStyles = makeStyles({
    stack: { display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 },
    row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
    site: {
        display: 'grid',
        gridTemplateColumns: '20px minmax(68px, auto) minmax(0, 1fr)',
        columnGap: '8px',
        rowGap: '6px',
        alignItems: 'start',
        overflowWrap: 'anywhere',
        '& svg': { color: tokens.colorNeutralForeground2 },
        '& strong': { fontWeight: 600 },
    },
    label: { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200 },
    profile: {
        marginLeft: 'auto',
        backgroundColor: tokens.colorNeutralBackground3,
        borderRadius: '6px',
        padding: '1px 8px',
        fontSize: tokens.fontSizeBase200,
        color: tokens.colorNeutralForeground2,
        maxWidth: '100%',
    },
    pick: {
        display: 'grid',
        gridTemplateColumns: 'auto minmax(0,1fr)',
        columnGap: '16px',
        alignItems: 'center',
        '& select': { fontWeight: 600, fontVariantNumeric: 'tabular-nums' },
    },
    indent: {
        marginLeft: '26px',
        fontSize: tokens.fontSizeBase200,
        lineHeight: '18px',
        color: tokens.colorNeutralForeground2,
    },
    recipient: { display: 'grid', gap: '6px', marginTop: '-5px' },
    approved: { marginLeft: '-6px' },
    section: {
        borderTop: '1px solid ' + tokens.colorNeutralStroke2,
        paddingTop: '10px',
        display: 'grid',
        gap: '4px',
    },
    options: { display: 'grid', gap: '2px' },
    mode: {
        padding: '10px 12px',
        borderLeft: '3px solid ' + tokens.colorPaletteGreenForeground1,
        backgroundColor: tokens.colorNeutralBackground2,
        borderRadius: '0 8px 8px 0',
        display: 'grid',
        gap: '3px',
    },
    caution: {
        borderRadius: '10px',
        backgroundColor: 'color-mix(in srgb, #eba328 10%, ' + tokens.colorNeutralBackground1 + ')',
        border: '1px solid color-mix(in srgb, #eba328 32%, transparent)',
        padding: '5px 12px 10px',
        color: tokens.colorPaletteMarigoldForeground2,
        '& label': { fontWeight: 600 },
    },
    warning: { marginLeft: '26px', fontSize: tokens.fontSizeBase200, lineHeight: '18px' },
    policy: {
        display: 'flex',
        gap: '8px',
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        lineHeight: '18px',
        '& svg': { flexShrink: 0, marginTop: '1px' },
    },
    grid: {
        '& .fui-Checkbox:has(input:disabled:checked) label': {
            color: tokens.colorNeutralForeground2,
        },
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(158px, 100%), 1fr))',
        marginLeft: '-6px',
    },
    subtle: {
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        overflowWrap: 'anywhere',
    },
    error: { color: tokens.colorPaletteRedForeground1 },
    grow: { flex: '1 1 160px', minWidth: 0 },
});

const core: VaultField[] = ['cardholder', 'givenName', 'familyName', 'cardNumber', 'expiry'];
const offline: VaultFailure = { ok: false, code: 'unavailable' };

interface Actions {
    onClose: () => void;
    onFilled: (count: number) => void;
    onDecline?: () => void;
}

interface Target {
    profileId: string;
    origin: string;
    item: VaultSummary;
    requestId?: string;
    agentRequest?: boolean;
}

function Preview({
    target,
    onFilled,
    busy,
    setBusy,
}: {
    target: Target;
    onFilled: Actions['onFilled'];
    busy: boolean;
    setBusy: (busy: boolean) => void;
}) {
    const { t } = useI18n();
    const styles = useStyles();
    const labels = fieldNames(t);
    const { item, profileId, origin, requestId } = target;
    const itemId = item.id;
    const [revision, setRevision] = useState(0);
    const [choosing, setChoosing] = useState(false);
    const [positions, setPositions] = useState<CardPositions>();
    const [preview, setPreview] = useState<FillPreview>();
    const [error, setError] = useState<VaultFailure>();
    const [fields, setFields] = useState<VaultField[]>([]);
    const [saved, setSaved] = useState(false);
    const [approvedFrame, setApprovedFrame] = useState(false);
    const [keyboard, setKeyboard] = useState(false);
    const [resumeAfterFill, setResumeAfterFill] = useState(false);
    const code = useRef<HTMLInputElement>(null);
    const inFlight = useRef(false);

    useEffect(() => {
        const api = vaultApi.desktop();
        let active = true;
        let ticket: string | undefined;
        let timer: number | undefined;
        const clear = () => {
            if (code.current) code.current.value = '';
            setSaved(false);
            setApprovedFrame(false);
            setKeyboard(false);
            setResumeAfterFill(false);
        };
        setPreview(undefined);
        setError(undefined);
        clear();
        if (choosing) return;
        const load = async () => {
            const response = await api
                ?.previewFill({ itemId, profileId, origin, requestId, positions })
                .catch(() => null);
            if (!response?.ok) {
                if (active) setError(response || offline);
                return;
            }
            ticket = response.data.ticket;
            if (!active) {
                void api?.cancelFill(ticket).catch(() => null);
                return;
            }
            const data = response.data;
            setPreview(data);
            setFields(data.fields.filter((key) => item.kind !== 'card' || core.includes(key)));
            timer = window.setTimeout(
                () => {
                    clear();
                    setPreview(undefined);
                    setError({ ok: false, code: 'form_changed' });
                    void api?.cancelFill(data.ticket).catch(() => null);
                },
                Math.max(0, data.expiresAt - Date.now()),
            );
        };
        void load();
        window.addEventListener('blur', clear);
        return () => {
            active = false;
            window.removeEventListener('blur', clear);
            window.clearTimeout(timer);
            if (ticket) void api?.cancelFill(ticket).catch(() => null);
        };
    }, [profileId, itemId, item.kind, origin, requestId, revision, choosing, positions]);

    const showCode = preview?.cvc && fields.includes('cardNumber');
    const canResume =
        target.agentRequest &&
        !!requestId &&
        item.kind === 'card' &&
        !item.sandbox &&
        fields.includes('cardNumber');
    const canType =
        item.kind === 'card' && (fields.includes('cardNumber') || fields.includes('expiry'));
    const needsApproval = !!(preview?.frameOrigins?.length || preview?.positions);
    const roleNames: Record<CardRole, string> = {
        cardNumber: labels.cardNumber,
        cardholder: labels.cardholder,
        expiry: labels.expiry,
        month: t('到期月', 'Expiry month'),
        year: t('到期年', 'Expiry year'),
        cvc: t('安全码', 'Security code'),
    };
    const confirm = async () => {
        if (
            busy ||
            inFlight.current ||
            !preview ||
            !fields.length ||
            (preview.fillMode === 'focused' && (!canResume || !resumeAfterFill)) ||
            (needsApproval && !approvedFrame)
        )
            return;
        const input = code.current;
        if (showCode && !saved && input && !input.reportValidity()) return;
        inFlight.current = true;
        setBusy(true);
        const pending = vaultApi.desktop()?.confirmFill({
            ticket: preview.ticket,
            fields,
            ...(preview.frameOrigins?.length ? { approveFrame: approvedFrame } : {}),
            ...(preview.positions ? { approvePositions: approvedFrame } : {}),
            ...(canType && keyboard ? { keyboard: true } : {}),
            ...(canResume && resumeAfterFill ? { resumeAfterFill: true } : {}),
            ...(showCode && saved ? { useSavedCode: true } : {}),
            ...(showCode && !saved && input?.value ? { cvc: input.value } : {}),
        });
        if (input) input.value = '';
        const result = await pending?.catch(() => null);
        inFlight.current = false;
        setBusy(false);
        if (result?.ok) onFilled(result.data.filled);
        else {
            setPreview(undefined);
            setError(result || offline);
        }
    };

    if (choosing)
        return (
            <CardPositionPicker
                target={{ profileId, itemId, origin }}
                names={roleNames}
                initial={positions}
                onFinish={(next) => {
                    setPositions(next);
                    setChoosing(false);
                }}
            />
        );

    const chooseButton = item.kind === 'card' && !requestId && (
        <Button disabled={busy} onClick={() => setChoosing(true)}>
            {positions
                ? t('调整位置', 'Edit positions')
                : t('手动指定位置', 'Choose field positions')}
        </Button>
    );
    if (error)
        return (
            <div className={styles.stack}>
                <div role="alert" className={styles.error}>
                    {vaultError(error, t)}
                </div>
                <div className={styles.row}>
                    <Button disabled={busy} onClick={() => setRevision((n) => n + 1)}>
                        {t('重新预览', 'Preview again')}
                    </Button>
                    {chooseButton}
                </div>
            </div>
        );
    if (!preview) return <Spinner size="small" label={t('识别网页字段', 'Checking form fields')} />;
    return (
        <>
            {needsApproval ? (
                <section className={styles.recipient} aria-label={t('收卡方', 'Card recipient')}>
                    {preview.frameOrigins?.slice(0, -1).map((site, index) => (
                        <div key={index} className={styles.site}>
                            <ArrowHookDownRight20Regular />
                            <span className={styles.label}>
                                {t('中间页面', 'Intermediate frame')}
                            </span>
                            <bdi dir="ltr">{site}</bdi>
                        </div>
                    ))}
                    <div className={styles.site}>
                        <ArrowHookDownRight20Regular />
                        <span className={styles.label}>{t('收卡方', 'Card recipient')}</span>
                        <strong dir="ltr">
                            {preview.frameOrigins?.[preview.frameOrigins.length - 1] ?? origin}
                        </strong>
                    </div>
                    {preview.positions && (
                        <div className={styles.subtle}>
                            <strong>
                                {t(
                                    '请核对建议位置（含隐藏控件，从 1 开始计数）',
                                    'Review positions (count from 1, including hidden controls)',
                                )}
                            </strong>
                            {Object.entries(preview.positions).map(([role, path]) => (
                                <div key={role}>
                                    {roleNames[role as CardRole]} · <PositionLabel path={path} />
                                </div>
                            ))}
                        </div>
                    )}
                    <Checkbox
                        className={styles.approved}
                        name="approveFrame"
                        disabled={busy}
                        checked={approvedFrame}
                        label={
                            preview.positions
                                ? t(
                                      '我已核对商户、收卡方及字段位置',
                                      'I checked the merchant, recipient and field positions',
                                  )
                                : t(
                                      '我已核对商户和收卡方，同意填入此支付框',
                                      'I checked the merchant and recipient and approve this payment frame',
                                  )
                        }
                        onChange={(_, data) => setApprovedFrame(data.checked === true)}
                    />
                </section>
            ) : null}
            {preview.fillMode === 'focused' && (
                <div className={styles.mode}>
                    <strong>{t('逐项定位 · 先填卡号', 'Focused mode · number first')}</strong>
                    <div>
                        {t(
                            '先填卡号并交还 Agent。2 分钟内，Agent 可逐项定位。Cabin 核对收卡方后，仅填你允许的有效期和安全码各一次。可在顶栏停止。',
                            'Fill the number and resume agent access. For two minutes the agent can focus each approved expiry and security code field once. Cabin verifies each target and recipient. Stop remaining fills from the banner.',
                        )}
                    </div>
                </div>
            )}
            <div className={styles.section}>
                <strong>
                    {preview.fillMode === 'focused'
                        ? t('本次允许的字段', 'Allowed fields')
                        : t('本次填写', 'Fill once')}
                </strong>
                <div className={styles.grid}>
                    {preview.fields.map((key) => (
                        <Checkbox
                            key={key}
                            disabled={
                                busy || (preview.fillMode === 'focused' && key === 'cardNumber')
                            }
                            name="fillField"
                            value={key}
                            checked={fields.includes(key)}
                            label={
                                key === 'expiry' && preview.expiryFormat
                                    ? t('有效期', 'Expiry') + ' · ' + preview.expiryFormat
                                    : labels[key]
                            }
                            onChange={(_, data) => {
                                setFields((current) =>
                                    data.checked === true
                                        ? [...current, key]
                                        : current.filter((k) => k !== key),
                                );
                                if (key === 'cardNumber') {
                                    setSaved(false);
                                    setResumeAfterFill(false);
                                }
                            }}
                        />
                    ))}
                </div>
                {preview.cardType && fields.includes('cardNumber') && (
                    <div className={styles.subtle}>
                        {t(
                            '按卡号自动选择卡种。匹配不唯一或与已选卡种冲突时会停止。',
                            'Select the card type from the number. Stop if the match is ambiguous or conflicts with an existing selection.',
                        )}
                    </div>
                )}
            </div>
            {showCode && (
                <div className={styles.row}>
                    {item.hasCode && (
                        <Checkbox
                            disabled={busy}
                            className={styles.approved}
                            name="useSavedCode"
                            checked={saved}
                            label={t('使用已保存的安全码', 'Use saved security code')}
                            onChange={(_, data) => setSaved(data.checked === true)}
                        />
                    )}
                    {!saved && (
                        <Field
                            className={styles.grow}
                            label={t('安全码（仅本次）', 'Security code (once)')}
                            hint={
                                item.sandbox
                                    ? t(
                                          '模拟卡仅填 000 或 0000。',
                                          'Use only 000 or 0000 with the demo card.',
                                      )
                                    : undefined
                            }
                        >
                            <Input
                                ref={code}
                                name="oneTimeCode"
                                type="password"
                                disabled={busy}
                                autoComplete="new-password"
                                inputMode="numeric"
                                minLength={3}
                                maxLength={4}
                                pattern={item.sandbox ? '0{3,4}' : '[0-9]{3,4}'}
                                placeholder={t('CVV 或 CVC，可留空', 'CVV or CVC, optional')}
                            />
                        </Field>
                    )}
                </div>
            )}
            {canType && (
                <div className={styles.options}>
                    <Checkbox
                        className={styles.approved}
                        name="cardKeyboard"
                        disabled={busy}
                        checked={keyboard}
                        onChange={(_, data) => setKeyboard(data.checked === true)}
                        label={t('本次逐键输入卡片数字', 'Type card digits one key at a time')}
                    />
                    <div className={styles.indent}>
                        {t(
                            '适用于需要键盘事件的网页。填写时请勿切换窗口，中断后先核对网页。',
                            'For fields that require key events. Keep focus unchanged. If interrupted, check the page before doing anything else.',
                        )}
                    </div>
                </div>
            )}
            {canResume && (
                <div className={styles.caution}>
                    <Checkbox
                        className={styles.approved}
                        name="resumeAfterFill"
                        disabled={busy}
                        checked={resumeAfterFill}
                        onChange={(_, data) => setResumeAfterFill(data.checked === true)}
                        label={
                            preview.fillMode === 'focused'
                                ? t(
                                      '本次填好卡号后自动交还 Agent，允许逐项定位',
                                      'Resume agent access after the number for focused filling',
                                  )
                                : t(
                                      '本次填好后自动交还 Agent',
                                      'Resume agent access after this fill',
                                  )
                        }
                    />
                    <div className={styles.warning}>
                        {t(
                            '恢复后，有权连接此环境的工具都可能读取网页里的卡号和安全码。',
                            'Tools with access to this profile could read the card number and security code on the page. Enable only if you trust them.',
                        )}
                    </div>
                </div>
            )}
            <div className={styles.policy}>
                <LockClosed16Regular />
                {canResume && resumeAfterFill
                    ? t(
                          '确认写入成功后立即恢复连接。Cabin 不提交表单，填写中断时保持暂停。',
                          'Access resumes immediately after verified filling. Cabin never submits. Interrupted fills stay paused.',
                      )
                    : item.kind === 'card' && !item.sandbox
                      ? t(
                            '只填写，不提交。网站可读取所填内容。离开卡片页后再恢复 Agent 连接。',
                            'Fill only. The site can read these fields. Finish on the original site and leave the card page before resuming agent access.',
                        )
                      : t(
                            '请核对网站。填写后网站和已连接的浏览器工具可能读到内容。Cabin 不提交表单。',
                            'Verify the site. The site and connected browser tools may see filled values. Cabin will not submit.',
                        )}
            </div>
            <ConsentActions>
                {chooseButton}
                <ConsentButton
                    disabled={
                        busy ||
                        !fields.length ||
                        (needsApproval && !approvedFrame) ||
                        (preview.fillMode === 'focused' && (!canResume || !resumeAfterFill))
                    }
                    onClick={confirm}
                >
                    {busy ? t('正在填写…', 'Filling…') : t('确认填写', 'Confirm fill')}
                </ConsentButton>
            </ConsentActions>
        </>
    );
}

function Review({
    request,
    items,
    onFilled,
    busy,
    setBusy,
}: {
    request?: AssistanceRequest;
    items: VaultSummary[];
    onFilled: Actions['onFilled'];
    busy: boolean;
    setBusy: (busy: boolean) => void;
}) {
    const { state } = useEnvironment();
    const { t } = useI18n();
    const styles = useStyles();
    const profiles = state.environments.filter((e) => e.isRunning);
    const [selected, select] = useState(
        request?.selectedItem ?? (items.length === 1 ? items[0].id : ''),
    );
    const item = items.find((entry) => entry.id === selected);
    const [profileId, setProfileId] = useState(
        request?.profileId ?? (profiles.length === 1 ? profiles[0].id : ''),
    );
    const profile = profiles.find((e) => e.id === profileId);
    const [sites, setSites] = useState<string[]>([]);
    const [origin, setOrigin] = useState(request?.origin ?? '');
    const [failure, setFailure] = useState<VaultFailure>();
    const [reload, refresh] = useState(0);
    const itemId = item?.id;
    useEffect(() => {
        if (request?.origin || !profileId || !itemId) return;
        let active = true;
        const load = async () => {
            const response = await vaultApi
                .desktop()
                ?.fillSites({ profileId, itemId })
                .catch(() => null);
            if (!active) return;
            if (!response?.ok) setFailure(response || offline);
            else if (!response.data.length) setFailure({ ok: false, code: 'form_unavailable' });
            else {
                setSites(response.data);
                if (response.data.length === 1) setOrigin(response.data[0]);
            }
        };
        void load();
        return () => {
            active = false;
        };
    }, [request?.origin, profileId, itemId, reload]);
    function resetSites() {
        setOrigin('');
        setSites([]);
        setFailure(undefined);
        refresh((x) => x + 1);
    }
    const label = (entry: VaultSummary) =>
        entry.title + (entry.last4 ? ' · •••• ' + entry.last4 : '');
    return (
        <div className={styles.stack}>
            {!request && (
                <div className={styles.row}>
                    <Field className={styles.grow} label={t('浏览器环境', 'Profile')}>
                        <Select
                            name="profileId"
                            value={profileId}
                            disabled={busy}
                            onChange={(_, d) => {
                                setProfileId(d.value);
                                resetSites();
                            }}
                        >
                            <option disabled value="">
                                {t('选择运行中的环境', 'Select a running profile')}
                            </option>
                            {profiles.map((p) => (
                                <option key={p.id} value={p.id}>
                                    {p.name}
                                </option>
                            ))}
                        </Select>
                    </Field>
                    {profile && (
                        <>
                            <Field className={styles.grow} label={t('网站来源', 'Site origin')}>
                                <Select
                                    name="origin"
                                    value={origin}
                                    disabled={busy || !sites.length}
                                    onChange={(_, d) => setOrigin(d.value)}
                                >
                                    <option disabled value="">
                                        {t('选择网站', 'Choose a site')}
                                    </option>
                                    {sites.map((site) => (
                                        <option key={site} value={site}>
                                            {site}
                                        </option>
                                    ))}
                                </Select>
                            </Field>
                            <Button disabled={busy} onClick={resetSites}>
                                {t('刷新', 'Refresh')}
                            </Button>
                        </>
                    )}
                </div>
            )}
            {request && !!items.length && (
                <Field
                    className={styles.pick}
                    label={
                        request.reason === 'card'
                            ? t('选择信用卡', 'Choose card')
                            : t('选择身份资料', 'Choose identity')
                    }
                >
                    <Select
                        name="fillItem"
                        disabled={busy || !!request.selectedItem}
                        value={selected}
                        onChange={(_, data) => select(data.value)}
                    >
                        <option value="" disabled>
                            {t('请选择', 'Select an item')}
                        </option>
                        {items.map((entry) => (
                            <option value={entry.id} key={entry.id}>
                                {label(entry)}
                            </option>
                        ))}
                    </Select>
                </Field>
            )}
            {origin && (
                <div className={styles.site}>
                    <Globe20Regular />
                    <span className={styles.label}>
                        {(request?.reason ?? item?.kind) === 'card'
                            ? t('商户', 'Merchant')
                            : t('网站', 'Site')}
                    </span>
                    <div className={styles.row}>
                        <strong dir="ltr">{origin}</strong>
                        {profile && <bdi className={styles.profile}>{profile.name}</bdi>}
                    </div>
                </div>
            )}
            {!items.length && (
                <div role="alert">
                    {request?.reason === 'identity'
                        ? t(
                              '当前申请需要身份资料，信用卡不能用于这项申请。若正在付款，请点「拒绝」，让 Agent 在原网页申请填入信用卡。',
                              'This request needs an identity. Cards cannot fulfill it. At checkout, decline this request and ask the agent to request a card on the same page.',
                          )
                        : t(
                              '没有适用于当前网站的信用卡。请在「保险库」添加卡片，或在原网页自行填写。',
                              'No eligible card for this site. Add one in Vault or enter it on the original site.',
                          )}
                    <div className={styles.subtle}>
                        {t(
                            '「稍后」会保留本次申请，其他申请需要等待。',
                            'Later keeps this request pending and other requests waiting.',
                        )}
                    </div>
                </div>
            )}
            {(!profiles.length || (profileId && !profile)) && (
                <div role="alert">{vaultError({ ok: false, code: 'profile_unavailable' }, t)}</div>
            )}
            {failure && (
                <div role="alert" className={styles.error}>
                    {vaultError(failure, t)}
                </div>
            )}
            {profile && origin && item && (
                <Preview
                    key={item.id + ':' + profile.id + ':' + origin}
                    target={{
                        profileId: profile.id,
                        origin,
                        item,
                        requestId: request?.requestId,
                        agentRequest: request?.source === 'agent',
                    }}
                    onFilled={onFilled}
                    busy={busy}
                    setBusy={setBusy}
                />
            )}
        </div>
    );
}

function Request({
    request,
    ...props
}: {
    request: AssistanceRequest;
    onFilled: Actions['onFilled'];
    busy: boolean;
    setBusy: (busy: boolean) => void;
}) {
    const { t } = useI18n();
    const vault = useVault();
    const { status, failure } = vault;
    if (!status)
        return failure ? (
            <div role="alert">{vaultError(failure, t)}</div>
        ) : (
            <Spinner size="small" />
        );
    if (status.state === 'empty')
        return (
            <p>
                {t(
                    '请先打开「保险库」，按提示创建并添加资料。',
                    'Open Vault to set it up and add an item first.',
                )}
            </p>
        );
    if (status.state === 'locked')
        return (
            <>
                <strong dir="ltr">{request.origin}</strong>
                <VaultGate
                    embedded
                    create={false}
                    busy={vault.busy}
                    failure={failure}
                    onMismatch={() => undefined}
                    onOpen={(value) => vault.run((api) => api.unlock(value))}
                />
            </>
        );
    const entries = status.items.filter(
        (item) =>
            item.kind === request.reason &&
            (!request.selectedItem || request.selectedItem === item.id) &&
            (item.kind !== 'card' ||
                !!item.sandbox === !!request.origin?.startsWith('http://127.0.0.1:')),
    );
    return <Review {...props} request={request} items={entries} />;
}

export default function DesktopFillDialog({
    item,
    request,
    onClose,
    onFilled,
    onDecline,
}: Actions & {
    item?: VaultSummary;
    request?: AssistanceRequest;
}) {
    const { t } = useI18n();
    const [busy, setBusy] = useState(false);
    const title = request
        ? request.reason === 'card'
            ? request.source === 'agent'
                ? request.fillMode === 'focused'
                    ? t('申请填入信用卡 · 逐项定位', 'Card fill · One field at a time')
                    : t('申请填入信用卡 · 整表填写', 'Card fill · Whole form')
                : t('申请填入信用卡', 'Review card fill')
            : t('申请填入身份资料', 'Review identity fill')
        : t('填入网页', 'Fill web form');
    return (
        <ConsentDialog
            kind={(request?.reason ?? item?.kind) === 'card' ? 'card' : 'identity'}
            title={title}
            subtitle={
                request ? (
                    <AssistanceMeta request={request} />
                ) : (
                    item && (
                        <bdi>
                            {item.title}
                            {item.last4 && ' · •••• ' + item.last4}
                        </bdi>
                    )
                )
            }
            busy={busy}
            closeLabel={request ? t('稍后处理', 'Review later') : t('关闭', 'Close')}
            onClose={onClose}
            secondary={
                onDecline && (
                    <Button appearance="subtle" disabled={busy} onClick={onDecline}>
                        {t('拒绝', 'Decline')}
                    </Button>
                )
            }
            actions={
                <Button disabled={busy} onClick={onClose}>
                    {request ? t('稍后', 'Later') : t('取消', 'Cancel')}
                </Button>
            }
        >
            {request ? (
                <Request request={request} onFilled={onFilled} busy={busy} setBusy={setBusy} />
            ) : (
                item && <Review items={[item]} onFilled={onFilled} busy={busy} setBusy={setBusy} />
            )}
        </ConsentDialog>
    );
}
