import React from 'react';
import {
    Button,
    Tooltip,
    makeStyles,
    tokens,
} from '@fluentui/react-components';
import { ArrowClockwiseRegular } from '@fluentui/react-icons';
import { ManagedProxy } from '../../types';
import { useI18n } from '../../i18n';
import { formatProxyDisplayName } from '../../utils/proxyEditor';

const useStyles = makeStyles({
    root: { display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 },
    text: { display: 'flex', flexDirection: 'column', minWidth: 0 },
    ip: {
        fontVariantNumeric: 'tabular-nums',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        color: tokens.colorNeutralForeground1,
    },
    location: {
        fontSize: 'var(--mc-font-size-meta)',
        color: tokens.colorNeutralForeground3,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
    },
    hint: { fontSize: 'var(--mc-font-size-meta)', color: tokens.colorNeutralForeground3 },
    shared: { fontWeight: 600, color: tokens.colorPaletteDarkOrangeForeground1 },
    error: { fontSize: 'var(--mc-font-size-meta)', color: tokens.colorPaletteRedForeground1 },
});

const ProxyExitInfo: React.FC<{
    proxy: ManagedProxy;
    duplicateCount?: number;
    refreshing: boolean;
    onRefresh: () => void;
}> = ({ proxy, duplicateCount, refreshing, onRefresh }) => {
    const styles = useStyles();
    const { locale, isEn, t } = useI18n();
    const info = proxy.exitInfo;
    if (proxy.status !== 'running')
        return <span className={styles.hint}>{t('启动后检测', 'Probe on start')}</span>;
    if (refreshing || info?.status === 'checking')
        return <span className={styles.hint}>{t('检测中…', 'Probing…')}</span>;
    if (info?.status === 'ready' && info.ip) {
        const location =
            [info.country, info.city || info.region]
                .filter(Boolean)
                .join(' · ') || t('位置未知', 'Unknown location');
        const latencyText =
            typeof info.latencyMs === 'number' && info.latencyMs > 0
                ? ` · ${info.latencyMs}ms`
                : '';
        const checkedStr = info.checkedAt
            ? ` · ${new Date(info.checkedAt).toLocaleString(locale)}`
            : '';
        const ipv6Note =
            info.ipv6 && info.ipv6 !== info.ip
                ? isEn
                    ? ` · IPv6: ${info.ipv6}`
                    : ` · IPv6：${info.ipv6}`
                : '';
        const shared = duplicateCount
            ? t(` · ${duplicateCount} 个运行中的代理检测到相同出口 IP`,
                ` · ${duplicateCount} running proxies share an exit IP`) : '';
        const tooltip = isEn
            ? `${info.ip}${ipv6Note} · ${location}${latencyText}${checkedStr} (probed via this proxy)`
            : `${info.ip}${ipv6Note} · ${location}${latencyText}${checkedStr}，通过此代理检测`;
        return (
            <Tooltip content={tooltip + shared} relationship="description">
                <span className={styles.text} tabIndex={0}>
                    <span className={styles.ip} data-selectable="true">
                        {info.ip}
                    </span>
                    <span className={styles.location}>
                        {duplicateCount && (
                            <span className={styles.shared}>
                                {t('同出口', 'Shared IP')} ×{duplicateCount} ·{' '}
                            </span>
                        )}
                        {location}
                        {latencyText}
                    </span>
                </span>
            </Tooltip>
        );
    }
    return (
        <span className={styles.root}>
            <Tooltip
                content={
                    info?.error ||
                    t(
                        '通过此代理检测出口 IP 和位置',
                        'Probe exit IP and location via this proxy',
                    )
                }
                relationship="description"
            >
                <span
                    tabIndex={info?.status === 'error' ? 0 : undefined}
                    className={
                        info?.status === 'error' ? styles.error : styles.hint
                    }
                >
                    {info?.status === 'error'
                        ? t('检测失败', 'Probe failed')
                        : t('等待检测', 'Pending')}
                </span>
            </Tooltip>
            <Button
                size="small"
                appearance="subtle"
                icon={<ArrowClockwiseRegular />}
                aria-label={
                    isEn
                        ? `Re-probe exit for ${formatProxyDisplayName(proxy, t)}`
                        : `重新检测出口 ${formatProxyDisplayName(proxy, t)}`
                }
                onClick={(event) => {
                    event.stopPropagation();
                    onRefresh();
                }}
            />
        </span>
    );
};

export default ProxyExitInfo;
