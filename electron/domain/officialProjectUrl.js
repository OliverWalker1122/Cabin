const OFFICIAL_REPOSITORIES = [
    '/oliverwalker1122/cabin',
    '/sagernet/sing-box',
    '/adryfish/fingerprint-chromium',
];

export function validateOfficialProjectUrl(rawUrl) {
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
        !OFFICIAL_REPOSITORIES.some(
            (repo) => pathname === repo || pathname.startsWith(`${repo}/`),
        )
    ) {
        throw new Error('Only official project pages are allowed');
    }
    return url.toString();
}
