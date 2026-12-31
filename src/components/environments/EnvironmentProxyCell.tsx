import { Tooltip, mergeClasses } from '@fluentui/react-components';
import { useI18n } from '../../i18n';
import type { ChromeEnvironment, ManagedProxy } from '../../types';
import { formatProxyDisplayName } from '../../utils/proxyEditor';
import type { EnvironmentsStyles } from './environmentsStyles';

type Props = {
    styles: EnvironmentsStyles;
    env: ChromeEnvironment;
    proxy?: ManagedProxy;
    sharedProfiles: ChromeEnvironment[];
    duplicateExits?: number;
    issue: boolean;
    compact: boolean;
};

export default function EnvironmentProxyCell({
    styles,
    env,
    proxy,
    sharedProfiles,
    duplicateExits,
    issue,
    compact,
}: Props) {
    const { t } = useI18n();
    const name = proxy
        ? formatProxyDisplayName(proxy, t)
        : env.proxyId
          ? t('代理已失效', 'Proxy missing')
          : env.proxyLabel ||
            (env.proxy ? t('手动代理', 'Manual proxy') : t('全局默认', 'Global default'));
    // Only describe an active, successful probe as an exit. The configured
    // upstream host and a stopped service's cached address are not current.
    const info = proxy?.status === 'running' ? proxy.exitInfo : undefined;
    const exit = info?.status === 'ready' ? info : undefined;
    const code = exit?.countryCode?.toUpperCase();
    const region = exit?.city || exit?.region || exit?.country;
    const ip = exit?.ip || exit?.ipv6;
    const latency = exit?.latencyMs && exit.latencyMs > 0 ? `${Math.round(exit.latencyMs)} ms` : '';
    const protocol = proxy?.mode === 'direct' ? t('直连', 'Direct') : proxy?.protocol.toUpperCase();
    const service = !proxy
        ? env.proxyId
            ? t('请重新分配', 'Reassign required')
            : ''
        : proxy.status === 'error'
          ? t('启动异常', 'Start error')
          : proxy.subscriptionState === 'missing'
            ? t('订阅已移除', 'Missing in subscription')
            : proxy.status === 'stopped'
              ? t('按需启动', 'On demand')
              : info?.status === 'error'
                ? t('检测失败', 'Probe failed')
                : info?.status === 'checking'
                  ? t('检测中…', 'Probing…')
                  : t('本地服务已启动', 'Running');

    const primary = region || ip || name;
    const details =
        exit && !issue && (region || ip)
            ? [region && ip, name === primary || name === ip ? '' : name]
            : [protocol, service];
    const summary = [name, protocol, service, exit?.country, region, ip, exit?.ipv6, latency]
        .filter((item, index, values) => item && values.indexOf(item) === index)
        .join(' · ');
    const duplicate = duplicateExits !== undefined && duplicateExits > 1;
    const sharedBadge = sharedProfiles.length > 1 && (
        <Tooltip
            relationship="description"
            content={t(
                `以下环境共用同一代理：${sharedProfiles.map((item) => item.name).join('、')}`,
                `Profiles sharing this proxy: ${sharedProfiles.map((item) => item.name).join(', ')}`,
            )}
        >
            <span className={styles.warningBadge}>
                {t('共用×', 'Shared×')}
                {sharedProfiles.length}
            </span>
        </Tooltip>
    );
    // Keep each warning on its own line even with the proxy column folded.
    const showDetails = !compact && details.some(Boolean);

    return (
        <div className={styles.nameTextWrap} title={summary}>
            <div className={mergeClasses(styles.proxyHeading, compact && styles.nameSub)}>
                {code && <span className={styles.country}>{code}</span>}
                <span className={styles.clippedLabel}>{primary}</span>
                {latency && !compact && !duplicate && !sharedBadge && (
                    <span className={styles.latency}>{latency}</span>
                )}
                {duplicate ? (
                    <Tooltip
                        relationship="description"
                        content={t(
                            `${duplicateExits} 个不同代理检测到相同出口 IP`,
                            `${duplicateExits} different proxies have the same detected exit IP`,
                        )}
                    >
                        <span className={styles.warningBadge}>
                            {t('同 IP×', 'Same IP×')}
                            {duplicateExits}
                        </span>
                    </Tooltip>
                ) : (
                    sharedBadge
                )}
            </div>
            {(showDetails || (duplicate && sharedBadge)) && (
                <span className={mergeClasses(styles.proxySubRow, issue && styles.warning)}>
                    {showDetails && proxy?.status === 'running' && !exit && !issue && (
                        <span className={styles.miniGreenDot} />
                    )}
                    {showDetails && (
                        <span className={styles.clippedLabel}>
                            {details.filter(Boolean).join(' · ')}
                        </span>
                    )}
                    {duplicate && sharedBadge}
                </span>
            )}
        </div>
    );
}
