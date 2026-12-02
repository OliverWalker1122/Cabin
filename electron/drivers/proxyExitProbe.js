import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { performance } from 'node:perf_hooks';
import tls from 'node:tls';
import { isValidIanaTimeZone } from '../domain/proxyGeo.js';

const PRIMARY_HOST = 'ipwho.is';
const FALLBACK_HOST = 'ipinfo.io';
const FALLBACK_PATH = '/json';
const IPV4_ONLY_TARGETS = [
    { host: 'api.ipify.org', path: '/?format=json', kind: 'json' },
    { host: 'ipv4.icanhazip.com', path: '/', kind: 'text' },
];
const MAX_RESPONSE_BYTES = 32 * 1024;
const RETRYABLE_UPSTREAM_STATUS = new Set([429, 500, 502, 503, 504]);

function buildPrimaryPath(locale = 'en-US', targetIp = '') {
    const lang = locale === 'zh-CN' ? 'zh-CN' : 'en';
    const prefix = targetIp ? `/${encodeURIComponent(targetIp)}` : '/';
    return `${prefix}?fields=success,ip,country,country_code,region,city,timezone,latitude,longitude&lang=${lang}`;
}

function parseIpv4Json(value) {
    if (!value || typeof value !== 'object' || typeof value.ip !== 'string') {
        throw probeError();
    }
    const ip = value.ip.trim();
    if (net.isIP(ip) !== 4) {
        throw probeError();
    }
    return ip;
}

function parseIpv4Text(rawText) {
    const ip = String(rawText || '').trim();
    if (net.isIP(ip) !== 4) {
        throw probeError();
    }
    return ip;
}

function probeError(aborted = false) {
    const error = new Error(
        aborted ? '出口检测已取消' : '出口检测失败，请稍后重试',
    );
    error.name = aborted ? 'AbortError' : 'Error';
    return error;
}

function locationText(value) {
    if (typeof value !== 'string') return '';
    return [...value]
        .filter((character) => {
            const code = character.charCodeAt(0);
            return code >= 32 && code !== 127;
        })
        .join('')
        .trim()
        .slice(0, 120);
}

function attachOptionalGeoFields(result, value) {
    const rawTz =
        typeof value.timezone === 'string'
            ? value.timezone.trim()
            : value.timezone &&
                typeof value.timezone === 'object' &&
                typeof value.timezone.id === 'string'
              ? value.timezone.id.trim()
              : '';
    if (rawTz && isValidIanaTimeZone(rawTz)) {
        result.timezone = rawTz;
    }

    let lat;
    let lon;
    if (typeof value.latitude === 'number' && typeof value.longitude === 'number') {
        lat = value.latitude;
        lon = value.longitude;
    } else if (typeof value.loc === 'string' && value.loc.includes(',')) {
        const [rawLat, rawLon] = value.loc.split(',').map((s) => Number(s.trim()));
        if (Number.isFinite(rawLat) && Number.isFinite(rawLon)) {
            lat = rawLat;
            lon = rawLon;
        }
    }
    if (
        typeof lat === 'number' &&
        typeof lon === 'number' &&
        Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        lat >= -90 &&
        lat <= 90 &&
        lon >= -180 &&
        lon <= 180
    ) {
        result.latitude = lat;
        result.longitude = lon;
    }
    return result;
}

export function parseExitInfo(value) {
    if (
        !value ||
        value.success !== true ||
        typeof value.ip !== 'string' ||
        !net.isIP(value.ip)
    ) {
        const err = probeError();
        if (
            value &&
            value.success === false &&
            typeof value.message === 'string' &&
            /limit|quota|rate/i.test(value.message)
        ) {
            err.retryable = true;
        }
        throw err;
    }
    return attachOptionalGeoFields(
        {
            ip: value.ip,
            country: locationText(value.country),
            countryCode: /^[A-Z]{2}$/.test(value.country_code || '')
                ? value.country_code
                : '',
            region: locationText(value.region),
            city: locationText(value.city),
        },
        value,
    );
}

export function parseFallbackIpInfo(value) {
    if (
        !value ||
        typeof value !== 'object' ||
        typeof value.ip !== 'string' ||
        !net.isIP(value.ip)
    ) {
        throw probeError();
    }
    const rawCountry =
        typeof value.country === 'string' ? value.country.trim().toUpperCase() : '';
    const countryCode = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : '';
    return attachOptionalGeoFields(
        {
            ip: value.ip,
            country: countryCode,
            countryCode,
            region: locationText(value.region),
            city: locationText(value.city),
        },
        value,
    );
}

function validateLoopbackProxyAddress(localAddress) {
    let address;
    try {
        address = new URL(localAddress);
        if (
            address.protocol !== 'http:' ||
            address.hostname !== '127.0.0.1' ||
            !address.port ||
            address.username ||
            address.password ||
            address.pathname !== '/' ||
            address.search ||
            address.hash
        ) {
            throw probeError();
        }
    } catch {
        throw probeError();
    }
    return Number(address.port);
}

function normalizeLatencyMs(deltaMs) {
    if (
        typeof deltaMs !== 'number' ||
        !Number.isFinite(deltaMs) ||
        deltaMs <= 0
    ) {
        return 0;
    }
    return Math.max(1, Math.round(deltaMs));
}

function probeSingleTarget(
    proxyPort,
    { host, path, parse, rawBody = false, connectTls, now, signal, timeoutMs },
) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject({ error: probeError(true), retryable: false });
            return;
        }

        let settled = false;
        let tunnelRequest;
        let tunnelSocket;
        let secureSocket;
        let lookupRequest;
        let agent;

        const finish = (failure, result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            lookupRequest?.destroy();
            secureSocket?.destroy();
            tunnelSocket?.destroy();
            tunnelRequest?.destroy();
            agent?.destroy();
            if (failure) reject(failure);
            else resolve(result);
        };

        const fail = (retryable = false) =>
            finish({ error: probeError(false), retryable });
        const onAbort = () =>
            finish({ error: probeError(true), retryable: false });
        const timer = setTimeout(() => fail(false), Math.max(1, timeoutMs));
        signal?.addEventListener('abort', onAbort, { once: true });

        tunnelRequest = http.request({
            hostname: '127.0.0.1',
            port: proxyPort,
            method: 'CONNECT',
            path: `${host}:443`,
            headers: { Host: `${host}:443` },
            agent: false,
        });
        tunnelRequest.once('error', () => fail(false));
        tunnelRequest.once('response', () => fail(false));
        tunnelRequest.once('connect', (response, socket, head) => {
            tunnelSocket = socket;
            socket.on('error', () => fail(false));
            if (settled) {
                socket.destroy();
                return;
            }
            if (response.statusCode !== 200 || head.length) {
                fail(false);
                return;
            }
            let requestSentAt = null;
            agent = new https.Agent({ keepAlive: false, maxSockets: 1 });
            agent.createConnection = (_options, callback) => {
                try {
                    secureSocket = connectTls(
                        {
                            socket,
                            servername: host,
                            rejectUnauthorized: true,
                            ALPNProtocols: ['http/1.1'],
                        },
                        () => {
                            // Anchor right after outer proxy + inner TLS handshakes finish,
                            // immediately before flushing the HTTP GET over the established tunnel.
                            requestSentAt = now();
                            callback(null, secureSocket);
                        },
                    );
                    secureSocket.on('error', () => fail(false));
                } catch {
                    fail(false);
                }
            };
            lookupRequest = https.request(
                {
                    hostname: host,
                    port: 443,
                    path,
                    method: 'GET',
                    agent,
                    headers: {
                        Accept: 'application/json',
                        'Accept-Encoding': 'identity',
                        Connection: 'close',
                    },
                },
                (lookupResponse) => {
                    // Pure single-RTT (Unified Delay style): response headers arrival minus GET dispatch.
                    const latencyMs =
                        requestSentAt !== null
                            ? normalizeLatencyMs(now() - requestSentAt)
                            : 0;
                    const status = lookupResponse.statusCode || 0;
                    const encoding =
                        lookupResponse.headers['content-encoding'];
                    if (
                        status !== 200 ||
                        (encoding && encoding !== 'identity')
                    ) {
                        lookupResponse.destroy();
                        // Only fallback on explicit upstream rate-limit / 5xx outage
                        // after the loopback CONNECT tunnel itself succeeded.
                        fail(RETRYABLE_UPSTREAM_STATUS.has(status));
                        return;
                    }
                    const chunks = [];
                    let bytes = 0;
                    lookupResponse.on('error', () => fail(false));
                    lookupResponse.on('aborted', () => fail(false));
                    lookupResponse.on('data', (chunk) => {
                        bytes += chunk.length;
                        if (bytes > MAX_RESPONSE_BYTES) {
                            lookupResponse.destroy();
                            fail(false);
                        } else {
                            chunks.push(chunk);
                        }
                    });
                    lookupResponse.on('end', () => {
                        if (settled) return;
                        try {
                            const text = Buffer.concat(chunks).toString('utf8');
                            finish(null, {
                                value: parse(rawBody ? text : JSON.parse(text)),
                                latencyMs,
                            });
                        } catch (parseErr) {
                            fail(Boolean(parseErr?.retryable));
                        }
                    });
                },
            );
            lookupRequest.once('error', () => fail(false));
            lookupRequest.end();
        });
        tunnelRequest.end();
    });
}

/**
 * The only TCP destination is the managed loopback listener. The lookup host
 * is resolved by that proxy, and HTTPS uses the resulting CONNECT socket.
 * No environment proxy settings, redirects, or direct retry are involved.
 * On upstream 429/5xx outage from ipwho.is, falls back to ipinfo.io over the
 * exact same verified loopback HTTPS CONNECT tunnel.
 * connectTls is injectable solely for isolated transport tests.
 */
export function createProxyExitProbe({
    connectTls = tls.connect,
    now = () => performance.now(),
} = {}) {
    async function probeIpv4Only(proxyPort, { signal, timeoutMs }) {
        const startedAt = now();
        for (const target of IPV4_ONLY_TARGETS) {
            const remainingMs = timeoutMs - (now() - startedAt);
            if (signal?.aborted || remainingMs <= 400) return '';
            try {
                const outcome = await probeSingleTarget(proxyPort, {
                    host: target.host,
                    path: target.path,
                    rawBody: target.kind === 'text',
                    parse:
                        target.kind === 'text' ? parseIpv4Text : parseIpv4Json,
                    connectTls,
                    now,
                    signal,
                    timeoutMs: remainingMs,
                });
                if (net.isIP(outcome.value) === 4) return outcome.value;
            } catch {
                // Try next IPv4-only endpoint or fall back to IPv6 result
            }
        }
        return '';
    }

    return async function probeProxyExit(
        localAddress,
        { signal, timeoutMs = 12000, locale = 'en-US', ipVersion = 'dual' } = {},
    ) {
        const proxyPort = validateLoopbackProxyAddress(localAddress);
        if (signal?.aborted) {
            throw probeError(true);
        }

        const startedAt = now();
        let primaryOutcome;
        try {
            primaryOutcome = await probeSingleTarget(proxyPort, {
                host: PRIMARY_HOST,
                path: buildPrimaryPath(locale),
                parse: parseExitInfo,
                connectTls,
                now,
                signal,
                timeoutMs,
            });
        } catch (primaryFailure) {
            const elapsed = now() - startedAt;
            const remainingMs = timeoutMs - elapsed;
            if (
                primaryFailure?.retryable &&
                !signal?.aborted &&
                remainingMs > 500
            ) {
                try {
                    primaryOutcome = await probeSingleTarget(proxyPort, {
                        host: FALLBACK_HOST,
                        path: FALLBACK_PATH,
                        parse: parseFallbackIpInfo,
                        connectTls,
                        now,
                        signal,
                        timeoutMs: remainingMs,
                    });
                } catch (fallbackFailure) {
                    throw fallbackFailure?.error || probeError(false);
                }
            } else {
                throw primaryFailure?.error || probeError(false);
            }
        }

        const primaryResult = {
            ...primaryOutcome.value,
            latencyMs: primaryOutcome.latencyMs,
        };

        // If the dual-stack lookup returned IPv6 while the user did not lock IPv6-only,
        // probe an IPv4-only endpoint over the same loopback CONNECT tunnel so the main
        // display shows IPv4 while preserving the detected IPv6 for transparency.
        if (
            primaryResult &&
            net.isIP(primaryResult.ip) === 6 &&
            ipVersion !== 'ipv6' &&
            !signal?.aborted
        ) {
            const detectedIpv6 = primaryResult.ip;
            const remainingForIpv4 = timeoutMs - (now() - startedAt);
            if (remainingForIpv4 > 600) {
                const ipv4 = await probeIpv4Only(proxyPort, {
                    signal,
                    timeoutMs: remainingForIpv4,
                });
                if (ipv4) {
                    const remainingForGeo =
                        timeoutMs - (now() - startedAt);
                    if (remainingForGeo > 600 && !signal?.aborted) {
                        try {
                            const ipv4Geo = await probeSingleTarget(proxyPort, {
                                host: PRIMARY_HOST,
                                path: buildPrimaryPath(locale, ipv4),
                                parse: parseExitInfo,
                                connectTls,
                                now,
                                signal,
                                timeoutMs: remainingForGeo,
                            });
                            return {
                                ...ipv4Geo.value,
                                ip: ipv4,
                                ipv6: detectedIpv6,
                                latencyMs: primaryResult.latencyMs,
                            };
                        } catch {
                            // Fall back to primary geolocation with resolved IPv4
                        }
                    }
                    return {
                        ...primaryResult,
                        ip: ipv4,
                        ipv6: detectedIpv6,
                    };
                }
            }
        }

        return primaryResult;
    };
}

export const probeProxyExit = createProxyExitProbe();
