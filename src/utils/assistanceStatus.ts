import type { AssistanceRequest } from '../types/vault';

type Translate = (zh: string, en: string) => string;

export function canReviewFill(item?: AssistanceRequest) {
    return (
        !!item?.origin &&
        !item.filled &&
        !item.writing &&
        !item.expired &&
        !item.uncertain &&
        !item.focusActive
    );
}

export function assistanceStatus(
    item: AssistanceRequest,
    t: Translate,
    format: 'full' | 'short' = 'full',
): string {
    const short = format === 'short';
    if (item.focusActive)
        return short
            ? t('填写中', 'Filling')
            : t('逐项填写中，Agent 已恢复', 'Filling fields · agent resumed');
    if (item.uncertain)
        return short ? t('待核对', 'Check') : t('填写结果待核对', 'Check fill result');
    if (item.writing) return short ? t('填写中', 'Filling') : t('正在本机填写', 'Filling locally');
    if (item.expired)
        return short
            ? t('已过期', 'Expired')
            : t('申请已过期，等待交还', 'Expired · awaiting release');
    if (item.filled)
        return short ? t('待交还', 'Filled') : t('已填写，等待交还', 'Filled · awaiting release');
    if (item.reason === 'blocked') return short ? t('待接手', 'Help') : t('需要接手', 'Needs help');
    if (!item.origin)
        return short ? t('待处理', 'Manual') : t('等待手动处理', 'Manual help needed');
    if (short) return t('待确认', 'Review');
    if (item.reason === 'card') return t('等待填卡确认', 'Review card fill');
    if (item.reason === 'login') return t('等待登录确认', 'Review login');
    return t('等待资料确认', 'Review details');
}

export function clientLabel(client?: string) {
    switch (client?.toLowerCase()) {
        case 'pi':
            return 'Pi';
        case 'claude':
            return 'Claude';
        case 'codex':
            return 'Codex';
        case 'other':
            return 'Agent';
        default:
            return client || 'CDP';
    }
}
