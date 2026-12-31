import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, makeStyles, tokens } from '@fluentui/react-components';
import { HandLeft20Regular, ShieldTaskRegular } from '@fluentui/react-icons';
import { useI18n } from '../../i18n';
import DesktopFillDialog from './DesktopFillDialog';
import AssistanceMeta from './AssistanceMeta';
import { vaultError } from './vaultFields';
import { environmentApi, profileAssistanceApi } from '../../services';
import type { ChromeEnvironment } from '../../types';
import type { AssistanceRequest, VaultKind } from '../../types/vault';
import { canReviewFill } from '../../utils/assistanceStatus';

const useStyles = makeStyles({
    bar: {
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '8px',
        padding: '12px 16px',
        backgroundColor: tokens.colorBrandBackground2,
        borderBottom: '1px solid var(--glass-border)',
    },
    message: {
        flex: '1 1 230px',
        minWidth: 0,
        overflowWrap: 'anywhere',
    },
    detail: {
        fontSize: tokens.fontSizeBase200,
        color: tokens.colorNeutralForeground2,
    },
});

interface Props {
    profiles: ChromeEnvironment[];
    onOpenVault: (kind: VaultKind) => void;
    inVault: boolean;
    requests: AssistanceRequest[];
    intent: { requestId: string } | null;
    host: HTMLDivElement | null;
}

export default function ProfileAssistanceBar({ profiles, onOpenVault, inVault, requests, intent, host }: Props) {
    const { t } = useI18n();
    const styles = useStyles();
    const [error, setError] = useState('');
    const [review, setReview] = useState('');
    const [selected, setSelected] = useState('');
    const current = requests.find((item) => item.requestId === selected) || requests[0];
    const canReview = canReviewFill(current);
    const api = profileAssistanceApi.desktop();

    useEffect(() => {
        if (!intent) return;
        setSelected(intent.requestId);
        setReview(intent.requestId);
    }, [intent]);

    const currentId = current?.requestId;
    useEffect(() => setError(''), [currentId]);
    useEffect(() => {
        if (!currentId || !canReview) return;
        const open = () => {
            if (!document.querySelector('[role="dialog"],[role="alertdialog"]'))
                setReview(currentId);
        };
        if (document.hasFocus()) open();
        else window.addEventListener('focus', open, { once: true });
        return () => window.removeEventListener('focus', open);
    }, [currentId, canReview]);
    if (!current || !api) return null;

    const label =
        profiles.find((p) => p.id === current.profileId)?.name ?? current.profileId.slice(0, 8);
    const kind = current.reason;
    const reason = {
        identity: t('填写身份资料', 'Enter identity details'),
        login: t('填写登录信息', 'Enter login details'),
        card: current.origin
            ? t('核对付款信息', 'Review payment details')
            : t('请手动处理付款信息', 'Manual payment assistance'),
        blocked: t('Agent 需要你接手', 'Agent needs your help'),
    }[current.reason];

    const resolve = async (decision: 'user_done' | 'declined') => {
        const ok = await api
            .resolve(current.profileId, current.requestId, decision)
            .catch(() => false);
        if (!ok) setError(t('请求已失效或窗口未激活。', 'Request expired or window inactive.'));
    };
    const focus = async () => {
        const ok = await environmentApi.focusWindow(current.profileId).catch(() => false);
        if (!ok)
            setError(t('请手动切换到对应浏览器窗口。', 'Switch to the browser window manually.'));
    };

    const controls = (
        <aside className={host ? 'cb-request cb-assistance' : styles.bar} aria-label={t('本人处理', 'User assistance')}>
            {!host && <HandLeft20Regular />}
            <div className={styles.message} role="status">
                <strong>
                    {host && <ShieldTaskRegular />}
                    {label} ·{' '}
                    {current.focusActive
                        ? t(
                              '正在逐项填写，Agent 已恢复连接',
                              'Focused fill active, agent access resumed',
                          )
                        : current.uncertain
                          ? t(
                                '填写结果未确认，请在原网页核对',
                                'Fill unconfirmed. Check the original page',
                            )
                          : current.writing
                            ? t('正在本机填写', 'Filling locally')
                            : current.filled
                              ? t(
                                    '已填写 ' + current.filled + ' 项，未提交',
                                    'Filled ' + current.filled + ' fields, not submitted',
                                )
                              : reason}
                </strong>
                {host && current.origin && <div className="cb-origin">{current.origin}</div>}
                <AssistanceMeta request={current} />
                {current.uncertain && current.issue && current.issue !== 'form_changed' && (
                    <div className={styles.detail}>
                        {vaultError({ ok: false, code: current.issue }, t)}
                    </div>
                )}
                <div className={styles.detail}>
                    {error ||
                        (current.focusActive
                            ? t(
                                  '可停止后续填写。已经写入网页的内容不会撤回。',
                                  'Stopping cancels remaining fields only. Existing entries stay on the page.',
                              )
                            : current.protected && !current.origin
                              ? t(
                                    'Agent 请求你手动处理，本次不会自动填卡。离开卡片页面后再恢复连接。',
                                    'The agent requested manual help. No card will be filled. Leave the card page before resuming.',
                                )
                              : current.protected
                                ? t(
                                      '请先在原网页核对并离开卡片页面，再恢复连接。',
                                      'Review the original site and leave the card page before restoring access.',
                                  )
                                : t(
                                      '先核对网站。页面不再显示敏感信息后再让 Agent 继续。',
                                      'Check the site. Resume the agent only when sensitive information is no longer visible.',
                                  ))}
                </div>
            </div>
            {requests.length > 1 && (
                <Button
                    size="small"
                    onClick={() => {
                        setReview('');
                        setSelected(
                            requests[(requests.indexOf(current) + 1) % requests.length].requestId,
                        );
                    }}
                >
                    {t('下一项', 'Next')} ({requests.indexOf(current) + 1}/{requests.length})
                </Button>
            )}
            <Button size="small" onClick={focus}>
                {t('打开环境', 'Show profile')}
            </Button>
            {canReview && (
                <Button
                    size="small"
                    appearance="primary"
                    onClick={() => setReview(current.requestId)}
                >
                    {t('核对填写', 'Review fill')}
                </Button>
            )}
            {!current.origin && !inVault && kind !== 'blocked' && (
                <Button size="small" onClick={() => onOpenVault(kind)}>
                    {t('打开保险库', 'Open vault')}
                </Button>
            )}
            {!current.writing &&
                !(
                    current.protected &&
                    (current.filled || current.expired || current.uncertain)
                ) && (
                    <Button size="small" onClick={() => resolve('declined')}>
                        {current.focusActive
                            ? t('停止后续填写', 'Stop remaining fills')
                            : t('拒绝', 'Decline')}
                    </Button>
                )}
            {!current.writing &&
                !current.focusActive &&
                (current.source !== 'extension' || (current.protected && !canReview)) && (
                    <Button
                        size="small"
                        appearance={current.origin && !current.filled ? 'secondary' : 'primary'}
                        onClick={() => resolve('user_done')}
                    >
                        {current.expired ||
                        current.uncertain ||
                        current.source === 'desktop' ||
                        current.source === 'extension'
                            ? t('已离开卡片页面，恢复连接', 'Card page closed, restore access')
                            : t('已处理，继续', 'Done, resume')}
                    </Button>
                )}
        </aside>
    );
    return (
        <>
            {host ? createPortal(controls, host) : controls}
            {canReview && current.requestId === review && (
                <DesktopFillDialog
                    key={current.requestId}
                    request={current}
                    onClose={() => setReview('')}
                    onDecline={() => void resolve('declined')}
                    onFilled={() => setReview('')}
                />
            )}
        </>
    );
}
