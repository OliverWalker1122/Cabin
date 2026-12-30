import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, makeStyles, shorthands, tokens } from '@fluentui/react-components';
import { Folder20Regular, Info16Regular, Clock16Regular } from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import { automationApi } from '../../services';
import type { CliApproval, CliDecision } from '../../types';
import { ConsentButton, ConsentDialog } from '../common/ConsentDialog';

const useStyles = makeStyles({
    project: {
        display: 'flex',
        gap: '10px',
        alignItems: 'center',
        marginBottom: '16px',
        '& svg': { flexShrink: 0, color: tokens.colorNeutralForeground2 },
    },
    path: {
        display: 'block',
        fontSize: '14px',
        lineHeight: '21px',
        fontWeight: 600,
        whiteSpace: 'pre-wrap',
    },
    caption: {
        fontSize: tokens.fontSizeBase200,
        lineHeight: '19px',
        color: tokens.colorNeutralForeground2,
    },
    group: { display: 'grid', gap: '8px', margin: 0, minWidth: 0, padding: 0, border: 'none' },
    label: { fontWeight: 600, marginBottom: '8px', padding: 0 },
    option: {
        display: 'flex',
        gap: '10px',
        alignItems: 'flex-start',
        padding: '11px 14px',
        border: '1px solid ' + tokens.colorNeutralStroke1,
        borderRadius: '10px',
        cursor: 'pointer',
        ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
        '&:has(:checked)': {
            ...shorthands.borderColor(tokens.colorPaletteBlueForeground2),
            backgroundColor:
                'color-mix(in srgb, #468afa 9%, ' + tokens.colorNeutralBackground1 + ')',
        },
        '&:has(:focus-visible)': {
            outline: '2px solid ' + tokens.colorStrokeFocus2,
            outlineOffset: '1px',
        },
        '& input': {
            width: '16px',
            height: '16px',
            margin: '3px 0 0',
            flexShrink: 0,
            accentColor: 'var(--consent-accent)',
        },
        '& bdi[dir=ltr]': {
            display: 'block',
            fontFamily: tokens.fontFamilyMonospace,
            fontSize: '12px',
            color: tokens.colorNeutralForeground2,
            marginTop: '3px',
        },
        '@media (forced-colors: active)': {
            '&:has(:checked)': { ...shorthands.borderColor('Highlight') },
        },
    },
    details: { display: 'grid', gap: '2px', minWidth: 0 },
    note: {
        display: 'flex',
        gap: '7px',
        marginTop: '12px',
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        lineHeight: '19px',
        '& svg': { flexShrink: 0, marginTop: '2px' },
    },
    remember: { marginTop: '10px', marginLeft: '-6px' },
    caution: { color: tokens.colorPaletteMarigoldForeground2 },
    timer: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        fontSize: tokens.fontSizeBase200,
        fontVariantNumeric: 'tabular-nums',
        color: tokens.colorNeutralForeground2,
    },
    error: { color: tokens.colorPaletteRedForeground1, marginTop: '8px' },
});

function TimeLeft({ expiresAt }: { expiresAt: number }) {
    const { t } = useI18n();
    const styles = useStyles();
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, []);
    const left = Math.max(0, Math.ceil((expiresAt - now) / 1000));
    const time = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
    return (
        <span role="timer" aria-live="off" className={styles.timer}>
            <Clock16Regular />
            {t('剩余 ' + time, time + ' left')}
        </span>
    );
}

function Approval({ request }: { request: CliApproval }) {
    const styles = useStyles();
    const { t } = useI18n();
    const [all, setAll] = useState(false);
    const [remember, setRemember] = useState(request.canRemember);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    const sending = useRef(false);
    const { client, project, target } = request;
    const name = { pi: 'Pi', codex: 'Codex', claude: 'Claude Code', other: 'CLI' }[client];
    const decide = async (scope: CliDecision) => {
        if (sending.current) return;
        sending.current = true;
        setBusy(true);
        const accepted = await automationApi
            .decideCli(request.id, scope, remember)
            .catch(() => false);
        if (!accepted) {
            sending.current = false;
            setBusy(false);
            setError(true);
        }
    };
    const deny = () => void decide('deny');
    const control = t(
        '可以启停环境、读取和操作已登录的网页、申请填表。',
        'Can start and stop browsers, read and operate signed-in pages, and request form fills.',
    );
    return (
        <ConsentDialog
            kind="access"
            title={t(name + ' 请求访问 Cabin', name + ' requests access to Cabin')}
            subtitle={t(
                '本机授权 · 客户端名称由申请程序提供',
                'Local access · Client name is self-reported',
            )}
            busy={busy}
            onClose={deny}
            closeLabel={t('关闭并拒绝', 'Close and deny')}
            secondary={<TimeLeft expiresAt={request.expiresAt} />}
            actions={
                <>
                    <Button onClick={deny} disabled={busy}>
                        {t('拒绝', 'Deny')}
                    </Button>
                    <ConsentButton
                        disabled={busy}
                        onClick={() => void decide(all ? 'all' : 'scope')}
                    >
                        {all
                            ? t('允许所有环境', 'Allow all profiles')
                            : target
                              ? t('允许此环境', 'Allow this profile')
                              : t('仅允许查看', 'Allow listing only')}
                    </ConsentButton>
                </>
            }
        >
            <div className={styles.project}>
                <Folder20Regular />
                <div>
                    <div className={styles.caption}>{t('申请项目', 'Project folder')}</div>
                    <bdi className={styles.path} dir="ltr" data-selectable="true">
                        {project}
                    </bdi>
                </div>
            </div>
            <fieldset className={styles.group} disabled={busy}>
                <legend className={styles.label}>{t('允许访问的范围', 'Access scope')}</legend>
                <label className={styles.option}>
                    <input
                        type="radio"
                        name="scope"
                        value="scope"
                        checked={!all}
                        onChange={() => setAll(false)}
                    />
                    <span className={styles.details}>
                        <strong>
                            {target ? (
                                <>
                                    {t('仅此环境', 'This profile only')} · <bdi>{target.name}</bdi>
                                </>
                            ) : (
                                t('仅查看环境和会话列表', 'List profiles and sessions only')
                            )}
                        </strong>
                        {target && <bdi dir="ltr">{target.id}</bdi>}
                        <span className={styles.caption}>
                            {target
                                ? control
                                : t(
                                      '不能启动浏览器或操作网页。',
                                      'Cannot start browsers or interact with pages.',
                                  )}
                        </span>
                    </span>
                </label>
                <label className={styles.option}>
                    <input
                        type="radio"
                        name="scope"
                        value="all"
                        checked={all}
                        onChange={() => setAll(true)}
                    />
                    <span className={styles.details}>
                        <strong>{t('所有环境', 'All profiles')}</strong>
                        <span className={styles.caption}>
                            {target
                                ? t(
                                      '在所有环境中启停浏览器、读取和操作网页。',
                                      'Control browsers and signed-in pages across all profiles.',
                                  )
                                : control}
                        </span>
                        {all && (
                            <span className={styles.caution}>
                                {t(
                                    '此授权也适用于以后新增的环境。',
                                    'This also covers future profiles.',
                                )}
                            </span>
                        )}
                    </span>
                </label>
            </fieldset>
            {request.canRemember ? (
                <Checkbox
                    className={styles.remember}
                    name="remember"
                    checked={remember}
                    disabled={busy}
                    onChange={(_, data) => setRemember(data.checked === true)}
                    label={t(
                        '记住此授权，可在「AI 接入」中撤销',
                        'Remember permission until revoked in AI access',
                    )}
                />
            ) : (
                <div className={styles.note}>
                    {t(
                        '系统密钥库不可用，授权仅在本次服务运行期间有效。',
                        'Keychain unavailable. Permission expires when the service stops.',
                    )}
                </div>
            )}
            {!remember && request.canRemember && (
                <div className={styles.caption}>
                    {t(
                        '关闭本机服务后，授权将失效。',
                        'Permission ends when the local service stops.',
                    )}
                </div>
            )}
            <div className={styles.note}>
                <Info16Regular />
                <span>
                    {t(
                        '同一系统账号下的其他程序也可能使用此授权。填卡仍需你单独确认。',
                        'Other programs under your OS account may reuse this permission. Card fills require separate approval.',
                    )}
                </span>
            </div>
            {error && (
                <div className={styles.error} role="alert">
                    {t('申请已失效或窗口未激活。', 'Request expired or window inactive.')}
                </div>
            )}
        </ConsentDialog>
    );
}

export default function CliApprovalHost() {
    const [request, setRequest] = useState<CliApproval | null>(null);
    useEffect(() => {
        let generation = 0;
        let observer: MutationObserver | undefined;
        const refresh = async () => {
            const version = ++generation;
            observer?.disconnect();
            const next = await automationApi.cliApproval().catch(() => null);
            if (version !== generation) return;
            // Never cover a card review or another modal with an approval.
            setRequest(null);
            if (!next) return;
            const show = () => {
                if (
                    version !== generation ||
                    document.querySelector('[role="dialog"],[role="alertdialog"]')
                )
                    return;
                observer?.disconnect();
                if (Date.now() < next.expiresAt) setRequest(next);
            };
            observer = new MutationObserver(show);
            observer.observe(document.body, { childList: true, subtree: true });
            show();
        };
        const unsubscribe = automationApi.onCliApproval(() => void refresh());
        void refresh();
        return () => {
            ++generation;
            observer?.disconnect();
            unsubscribe();
        };
    }, []);
    return request && <Approval key={request.id} request={request} />;
}
