import {
    PlugConnectedRegular,
    PulseRegular,
    WarningRegular,
    WindowRegular,
} from '@fluentui/react-icons';
import { useSettings } from '../../contexts/SettingsContext';
import type { EnvStatusFilter } from '../../hooks/useEnvironmentsWorkspace';
import { useI18n } from '../../i18n';
import AstronautScene from './AstronautScene';
import './environmentOverview.css';

interface Props {
    counts: Record<EnvStatusFilter, number>;
    value: EnvStatusFilter;
    onChange: (value: EnvStatusFilter) => void;
    scoped: boolean;
}

export default function EnvironmentOverview({ counts, value, onChange, scoped }: Props) {
    const { t } = useI18n();
    const { settings } = useSettings();
    const professional = settings.palette === 'professional';
    const all = scoped ? t('当前范围', 'In this view') : t('全部环境', 'All profiles');
    const options = [
        ['all', t('全部', 'All'), WindowRegular],
        ['running', t('运行中', 'Running'), PulseRegular],
        ['stopped', t('未运行', 'Stopped'), null],
        ['connected', t('AI 已连接', 'AI connected'), PlugConnectedRegular],
        ['proxyIssue', t('代理异常', 'Proxy issues'), WarningRegular],
    ] as const;
    return (
        <>
            <div
                className="mc-env-overview"
                role="group"
                aria-label={t('环境概览', 'Profile overview')}
            >
                {options.map(([key, label, Icon]) => {
                    if (!Icon) return null;
                    const name = key === 'all' ? all : label;
                    return (
                        <button
                            key={key}
                            type="button"
                            data-status={key}
                            aria-pressed={value === key}
                            aria-label={t(
                                `查看${name}，${counts[key]} 个环境`,
                                `Show ${name}, ${counts[key]} profiles`,
                            )}
                            onClick={() => onChange(key)}
                        >
                            <span className="mc-env-stat-label">
                                <Icon aria-hidden="true" />
                                {name}
                            </span>
                            <strong>{counts[key]}</strong>
                            {professional && (
                                <span className="mc-env-meter" aria-hidden="true">
                                    <i
                                        style={{
                                            width: counts.all
                                                ? `${(counts[key] / counts.all) * 100}%`
                                                : 0,
                                        }}
                                    />
                                </span>
                            )}
                        </button>
                    );
                })}
                <AstronautScene />
            </div>
            <div
                className="mc-env-filters"
                role="group"
                aria-label={t('按运行状态筛选', 'Filter by status')}
            >
                {options.map(([key, label]) => (
                    <button
                        key={key}
                        type="button"
                        data-status={key}
                        aria-pressed={value === key}
                        aria-label={`${label} (${counts[key]})`}
                        onClick={() => onChange(key)}
                    >
                        {label}
                        <span>{counts[key]}</span>
                    </button>
                ))}
            </div>
        </>
    );
}
