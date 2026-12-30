import { getKernelCatalog, loadKernelManifest } from './kernelPolicy.js';

const OFFICIAL_REPOSITORIES = [
    '/oliverwalker1122/cabin',
    '/sagernet/sing-box',
    '/adryfish/fingerprint-chromium',
];

// Authorize exact catalog pages, never the full repositories of candidates.
function isReviewPage(url, manifest) {
    const targets = new Set(manifest.browsers.flatMap(item => Object.keys(item.assets)));
    for (const target of targets) {
        const [platform, arch] = target.split('-');
        for (const item of getKernelCatalog(platform, arch, manifest)) {
            const page = 'https://github.com/' + item.repository + '/releases/tag/' + encodeURIComponent(item.tag);
            if (url === page || url === item.patchesUrl || url === item.attestationUrl) return true;
        }
    }
    return false;
}

export function validateOfficialProjectUrl(rawUrl, manifest = loadKernelManifest()) {
    let url;
    try {
        if (typeof rawUrl !== 'string') throw new Error();
        url = new URL(rawUrl);
    } catch {
        throw new Error('Invalid project URL');
    }
    const pathname = url.pathname.toLowerCase();
    if (
        url.origin !== 'https://github.com' ||
        url.username ||
        url.password ||
        (!isReviewPage(url.href, manifest) && !OFFICIAL_REPOSITORIES.some(
            (repo) => pathname === repo || pathname.startsWith(`${repo}/`),
        ))
    ) {
        throw new Error('Only official project pages are allowed');
    }
    return url.toString();
}
