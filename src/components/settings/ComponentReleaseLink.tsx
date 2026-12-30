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
    repository?: string;
    label?: string;
    testId?: string;
}

const ComponentReleaseLink: React.FC<ComponentReleaseLinkProps> = ({
    component,
    version,
    repository,
    label,
    testId,
}) => {
    const { t } = useI18n();
    const repo =
        component === 'sing-box'
            ? 'SagerNet/sing-box'
            : repository || 'adryfish/fingerprint-chromium';
    const tag =
        version &&
        (component === 'sing-box' ? `v${version.replace(/^v/, '')}` : version);
    const url = `https://github.com/${repo}/releases${tag ? `/tag/${encodeURIComponent(tag)}` : ''}`;
    return (
        <ComponentEvidenceLink url={url} testId={testId}
            label={label || `${t('官方 GitHub', 'Official GitHub')}: ${repo}`} />
    );
};

export function ComponentEvidenceLink({
    url, label, testId,
}: { url: string; label: string; testId?: string }) {
    const { locale } = useI18n();
    const { showNotification } = useNotification();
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
            {label}{' '}
            <OpenRegular aria-hidden="true" />
        </Link>
    );
}

export default ComponentReleaseLink;
