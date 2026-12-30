import { useEffect, useState } from 'react';
import { makeStyles, tokens } from '@fluentui/react-components';
import { useI18n } from '../../i18n';
import type { AssistanceRequest } from '../../types/vault';

const useStyles = makeStyles({
    meta: {
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        fontVariantNumeric: 'tabular-nums',
        overflowWrap: 'anywhere',
    },
});

// clientId is only a self-declared display label. It never grants permission.
export default function AssistanceMeta({ request }: { request: AssistanceRequest }) {
    const { t } = useI18n();
    const styles = useStyles();
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        if (request.expired) return;
        setNow(Date.now());
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [request.requestId, request.expired]);
    const left = Math.max(0, Math.ceil((request.expiresAt - now) / 1000));
    const time = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
    const client =
        request.clientId &&
        { pi: 'Pi', codex: 'Codex', claude: 'Claude', other: 'Agent' }[request.clientId];
    const source =
        request.source === 'extension'
            ? t('浏览器扩展', 'Browser extension')
            : request.source === 'desktop'
              ? t('本人填写', 'Desktop fill')
              : client && client !== 'Agent'
                ? t('客户端标记 ', 'Client label ') + client
                : 'Agent';
    return (
        <div className={styles.meta}>
            {source} ·{' '}
            <span role="timer" aria-live="off">
                {request.expired || !left
                    ? t('申请已过期', 'Request expired')
                    : t('剩余 ' + time, time + ' remaining')}
            </span>
            {request.protected &&
                t(
                    ' · 此环境的 Agent 浏览器连接已暂停',
                    ' · Agent browser access paused for this profile',
                )}
        </div>
    );
}
