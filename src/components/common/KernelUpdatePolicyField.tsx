import { Field, Select } from '@fluentui/react-components';
import { useI18n } from '../../i18n';
import type { KernelUpdatePolicy } from '../../types';

type Props = {
    value: KernelUpdatePolicy;
    onChange: (policy: KernelUpdatePolicy) => void;
    forNewProfiles?: boolean;
    disabled?: boolean;
};

export function KernelUpdatePolicyField({ value, onChange, forNewProfiles, disabled }: Props) {
    const { t } = useI18n();
    const hint = value === 'auto'
        ? t('下次启动前尝试同一内核的已核验推荐版，保留一个恢复点。',
            'Try the reviewed recommendation for this browser at next launch. Keep one restore point.')
        : value === 'pinned'
            ? t('保持当前版本，仍可手动升级。', 'Keep this version. Manual updates remain available.')
            : t('有推荐版本时显示提醒，确认后才升级。', 'Show available updates and wait for confirmation.');
    return (
        <Field
            label={forNewProfiles ? t('新环境的升级策略', 'Updates for new profiles') : t('内核升级', 'Browser updates')}
            hint={forNewProfiles ? t('仅影响以后创建的环境。', 'Applies only to new profiles. ') + hint : hint}
        >
            <Select
                data-testid={forNewProfiles ? 'default-kernel-policy' : 'profile-kernel-policy'}
                value={value}
                disabled={disabled}
                onChange={(_, data) => onChange(data.value as KernelUpdatePolicy)}
            >
                <option value="notify">{t('提醒确认', 'Ask before updating')}</option>
                <option value="auto">{t('自动跟随推荐版', 'Follow recommended builds')}</option>
                <option value="pinned">{t('固定版本', 'Pin this version')}</option>
            </Select>
        </Field>
    );
}
