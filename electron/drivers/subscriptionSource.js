const MAX_BYTES = 2 * 1024 * 1024;

export function subscriptionUrl(value) {
    if (typeof value !== 'string' || value.length > 4096) throw new Error('invalid_address');
    let url;
    try {
        url = new URL(value);
    } catch {
        throw new Error('invalid_address');
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || !url.hostname)
        throw new Error('invalid_address');
    return url.href;
}

export async function downloadSubscription(raw, { signal, fetchImpl = fetch } = {}) {
    const url = subscriptionUrl(raw);
    const controller = AbortSignal.timeout(18000);
    const timeout = signal ? AbortSignal.any([signal, controller]) : controller;
    try {
        const response = await fetchImpl(url, {
            signal: timeout,
            redirect: 'error',
            credentials: 'omit',
            cache: 'no-store',
            referrerPolicy: 'no-referrer',
        });
        if (
            !response.ok ||
            response.redirected ||
            !response.body ||
            Number(response.headers.get('content-length')) > MAX_BYTES
        ) {
            await response.body?.cancel();
            throw new Error();
        }
        let size = 0;
        const chunks = [];
        for await (const chunk of response.body) {
            size += chunk.length;
            if (size > MAX_BYTES) throw new Error();
            chunks.push(chunk);
        }
        const content = Buffer.concat(chunks).toString('utf8').trim();
        if (!content) throw new Error();
        if (/^[a-z0-9+/=_\s-]+$/i.test(content)) {
            const decoded = Buffer.from(content, 'base64').toString('utf8').trim();
            if (decoded && !decoded.includes('\ufffd')) return decoded;
        }
        return content;
    } catch {
        throw new Error('download_failed');
    }
}
