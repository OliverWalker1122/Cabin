import React from 'react';
import { Link } from '@fluentui/react-components';
import { OpenRegular } from '@fluentui/react-icons';
import { useNotification } from '../../contexts/NotificationContext';
import { useI18n } from '../../i18n';
import { systemApi } from '../../services';
import { cleanIpcError } from './settingsShared';

interface ComponentReleaseLinkProps {
    component: 'sing-box' | 'fingerprint-chromium';
    version?: string;
    label?: string;
    testId?: string;
}

const ComponentReleaseLink: React.FC<ComponentReleaseLinkProps> = ({
    component,
    version,
    label,
    testId,
}) => {
    const { locale, t } = useI18n();
    const { showNotification } = useNotification();
    const repo =
        component === 'sing-box'
            ? 'SagerNet/sing-box'
            : 'adryfish/fingerprint-chromium';
    const tag =
        version &&
        (component === 'sing-box' ? `v${version.replace(/^v/, '')}` : version);
    const url = `https://github.com/${repo}/releases${tag ? `/tag/${encodeURIComponent(tag)}` : ''}`;

    const openRelease = async () => {
        try {
            await systemApi.openExternal(url);
        } catch (err) {
            showNotification('error', cleanIpcError(err, locale));
        }
    };

    return (
        <Link
            href={url}
            title={url}
            data-testid={testId}
            onClick={(event) => {
                event.preventDefault();
                void openRelease();
            }}
        >
            {label || `${t('官方 GitHub', 'Official GitHub')}: ${repo}`}{' '}
            <OpenRegular aria-hidden="true" />
        </Link>
    );
};

export default ComponentReleaseLink;
