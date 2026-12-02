import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import {
    createProxyExitProbe,
    parseExitInfo,
    probeProxyExit,
} from '../electron/drivers/proxyExitProbe.js';

const EXIT = {
    success: true,
    ip: '203.0.113.22',
    country: '美国',
    country_code: 'US',
    region: '加利福尼亚州',
    city: '洛杉矶',
};

async function proxyFixture(t, onConnect) {
    const server = http.createServer();
    const sockets = new Set();
    server.on('connection', (socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
    });
    server.on('connect', onConnect);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
        for (const socket of sockets) socket.destroy();
        await new Promise((resolve) => server.close(resolve));
    });
    return `http://127.0.0.1:${server.address().port}`;
}

function plaintextTlsFixture(check = () => {}) {
    return createProxyExitProbe({
        connectTls(options, callback) {
            check(options);
            queueMicrotask(callback);
            return options.socket;
        },
    });
}

test('lookup travels through a loopback CONNECT tunnel with fixed HTTPS identity and no credentials', async (t) => {
    let connectRequests = 0;
    let lookupRequests = 0;
    const proxy = await proxyFixture(t, (request, socket) => {
        connectRequests++;
        assert.equal(request.url, 'ipwho.is:443');
        assert.equal(request.headers['proxy-authorization'], undefined);
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        socket.once('data', (chunk) => {
            lookupRequests++;
            const requestText = chunk.toString('utf8');
            assert.match(
                requestText,
                /^GET \/\?fields=success,ip,country,country_code,region,city,timezone,latitude,longitude&lang=en HTTP\/1.1/,
            );
            assert.match(requestText, /Host: ipwho.is\r\n/i);
            assert(!/authorization:/i.test(requestText));
            const body = JSON.stringify(EXIT);
            socket.end(
                `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
            );
        });
    });
    const probe = plaintextTlsFixture((options) => {
        assert.equal(options.servername, 'ipwho.is');
        assert.equal(options.rejectUnauthorized, true);
        assert.deepEqual(options.ALPNProtocols, ['http/1.1']);
    });
    const { latencyMs, ...geo } = await probe(proxy);
    assert.equal(typeof latencyMs, 'number');
    assert.ok(Number.isInteger(latencyMs) && latencyMs >= 0);
    assert.deepEqual(geo, {
        ip: EXIT.ip,
        country: EXIT.country,
        countryCode: EXIT.country_code,
        region: EXIT.region,
        city: EXIT.city,
    });
    assert.equal(connectRequests, 1);
    assert.equal(lookupRequests, 1);
});

test('CONNECT rejection fails without any direct TLS connection or raw server error', async (t) => {
    let tlsCalls = 0;
    let proxyCalls = 0;
    const proxy = await proxyFixture(t, (_request, socket) => {
        proxyCalls++;
        socket.end(
            'HTTP/1.1 407 upstream-fixture-private-error\r\nContent-Length: 0\r\n\r\n',
        );
    });
    const probe = createProxyExitProbe({
        connectTls() {
            tlsCalls++;
            throw new Error('must not connect directly');
        },
    });
    await assert.rejects(probe(proxy), { message: '出口检测失败，请稍后重试' });
    assert.equal(proxyCalls, 1);
    assert.equal(tlsCalls, 0);
});

test('lookup rejects redirects, oversized bodies and invalid payloads', async (t) => {
    for (const [status, body] of [
        [302, ''],
        [200, 'x'.repeat(33 * 1024)],
        [
            200,
            JSON.stringify({
                success: false,
                message: 'upstream-fixture-private-error',
            }),
        ],
        [200, JSON.stringify({ ...EXIT, ip: 'not-an-ip' })],
    ]) {
        const proxy = await proxyFixture(t, (_request, socket) => {
            socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            socket.once('data', () => {
                socket.end(
                    `HTTP/1.1 ${status} fixture\r\nLocation: https://example.test/\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
                );
            });
        });
        await assert.rejects(plaintextTlsFixture()(proxy), {
            message: '出口检测失败，请稍后重试',
        });
    }
});

test('lookup can be cancelled and times out even when CONNECT never replies', async (t) => {
    let notifyConnected;
    const connected = new Promise((resolve) => {
        notifyConnected = resolve;
    });
    const proxy = await proxyFixture(t, () => notifyConnected());
    const controller = new AbortController();
    const lookup = probeProxyExit(proxy, { signal: controller.signal });
    await connected;
    controller.abort();
    await assert.rejects(lookup, {
        name: 'AbortError',
        message: '出口检测已取消',
    });
    await assert.rejects(probeProxyExit(proxy, { timeoutMs: 30 }), {
        message: '出口检测失败，请稍后重试',
    });
});

test('only a bare numeric loopback HTTP proxy is accepted and geolocation text is bounded', async () => {
    for (const address of [
        'http://example.test:8080',
        'http://localhost:8080',
        'https://127.0.0.1:8080',
        'http://fixture:password@127.0.0.1:8080',
        'http://127.0.0.1:8080/?target=example.test',
    ])
        await assert.rejects(probeProxyExit(address), /出口检测失败/);
    const parsed = parseExitInfo({
        ...EXIT,
        ip: '2001:db8::1',
        country: '\u0000' + '国'.repeat(200),
        country_code: 'invalid',
        city: null,
    });
    assert.equal(parsed.country.length, 120);
    assert.equal(parsed.countryCode, '');
    assert.equal(parsed.city, '');
});

test('supports zh-CN/en-US locales, extracts timezone/coords, and falls back to ipinfo.io on upstream 429 or rate-limit payload', async (t) => {
    const requestedHosts = [];
    const requestedPaths = [];
    let attempt = 0;
    const proxy = await proxyFixture(t, (request, socket) => {
        requestedHosts.push(request.url);
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        socket.once('data', (chunk) => {
            const firstLine = chunk.toString('utf8').split('\r\n')[0];
            requestedPaths.push(firstLine);
            attempt += 1;
            if (request.url === 'ipwho.is:443') {
                if (attempt === 1) {
                    socket.end(
                        'HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\nConnection: close\r\n\r\n',
                    );
                    return;
                }
                const rateLimitBody = JSON.stringify({
                    success: false,
                    message: "You've hit the monthly rate limit",
                });
                socket.end(
                    `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(rateLimitBody)}\r\nConnection: close\r\n\r\n${rateLimitBody}`,
                );
                return;
            }
            const body = JSON.stringify(
                attempt <= 2
                    ? {
                          ip: '198.51.100.42',
                          country: 'JP',
                          region: 'Tokyo',
                          city: 'Minato',
                      }
                    : {
                          ip: '198.51.100.77',
                          country: 'BO',
                          region: 'La Paz',
                          city: 'La Paz',
                          timezone: 'America/La_Paz',
                          loc: '-16.5000,-68.1500',
                      },
            );
            socket.end(
                `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
            );
        });
    });

    const tlsHosts = [];
    const probe = plaintextTlsFixture((options) => {
        tlsHosts.push(options.servername);
        assert.equal(options.rejectUnauthorized, true);
    });

    const result = await probe(proxy, { locale: 'en-US' });
    assert.deepEqual(requestedHosts, ['ipwho.is:443', 'ipinfo.io:443']);
    assert.deepEqual(tlsHosts, ['ipwho.is', 'ipinfo.io']);
    assert.match(requestedPaths[0], /lang=en HTTP\/1\.1$/);
    assert.match(requestedPaths[1], /^GET \/json HTTP\/1\.1$/);
    const { latencyMs: jpLatency, ...jpGeo } = result;
    assert.equal(typeof jpLatency, 'number');
    assert.ok(Number.isInteger(jpLatency) && jpLatency >= 0);
    assert.deepEqual(jpGeo, {
        ip: '198.51.100.42',
        country: 'JP',
        countryCode: 'JP',
        region: 'Tokyo',
        city: 'Minato',
    });

    const boliviaResult = await probe(proxy, { locale: 'zh-CN' });
    assert.match(requestedPaths[2], /lang=zh-CN HTTP\/1\.1$/);
    const { latencyMs: boLatency, ...boGeo } = boliviaResult;
    assert.equal(typeof boLatency, 'number');
    assert.ok(Number.isInteger(boLatency) && boLatency >= 0);
    assert.deepEqual(boGeo, {
        ip: '198.51.100.77',
        country: 'BO',
        countryCode: 'BO',
        region: 'La Paz',
        city: 'La Paz',
        timezone: 'America/La_Paz',
        latitude: -16.5,
        longitude: -68.15,
    });
});

test('dual-stack probe prefers IPv4 display with aligned geo and preserves IPv6, while gracefully handling IPv6-only or explicit ipv6 mode', async (t) => {
    const seenTargets = [];
    let failIpify = false;
    let failAllIpv4 = false;
    const proxy = await proxyFixture(t, (request, socket) => {
        seenTargets.push(request.url);
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        socket.once('data', (chunk) => {
            const firstLine = chunk.toString('utf8').split('\r\n')[0];
            if (request.url === 'ipwho.is:443') {
                const isIpv4Lookup = firstLine.startsWith('GET /203.0.113.99?');
                const payload = isIpv4Lookup
                    ? {
                          success: true,
                          ip: '203.0.113.99',
                          country: '香港',
                          country_code: 'HK',
                          region: '香港',
                          city: '香港',
                          timezone: { id: 'Asia/Hong_Kong' },
                          latitude: 22.3193,
                          longitude: 114.1694,
                      }
                    : {
                          success: true,
                          ip: '2001:db8:c:f::2',
                          country: '香港',
                          country_code: 'HK',
                          region: '香港',
                          city: '香港',
                          timezone: { id: 'Asia/Hong_Kong' },
                      };
                const body = JSON.stringify(payload);
                socket.end(
                    `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
                );
                return;
            }
            if (request.url === 'api.ipify.org:443') {
                if (failIpify || failAllIpv4) {
                    socket.end(
                        'HTTP/1.1 503 Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n',
                    );
                    return;
                }
                const body = JSON.stringify({ ip: '203.0.113.99' });
                socket.end(
                    `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
                );
                return;
            }
            if (request.url === 'ipv4.icanhazip.com:443') {
                if (failAllIpv4) {
                    socket.end(
                        'HTTP/1.1 503 Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n',
                    );
                    return;
                }
                const body = '203.0.113.99\n';
                socket.end(
                    `HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
                );
                return;
            }
            socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n');
        });
    });

    const probe = plaintextTlsFixture();

    // 1. Dual-stack: ipwho.is returns IPv6 -> resolves IPv4 via api.ipify.org + geo via ipwho.is/<ipv4> + keeps ipv6
    const dualResult = await probe(proxy, { locale: 'zh-CN', ipVersion: 'dual' });
    assert.equal(dualResult.ip, '203.0.113.99');
    assert.equal(dualResult.ipv6, '2001:db8:c:f::2');
    assert.equal(dualResult.countryCode, 'HK');
    assert.equal(dualResult.timezone, 'Asia/Hong_Kong');
    assert.deepEqual(seenTargets, [
        'ipwho.is:443',
        'api.ipify.org:443',
        'ipwho.is:443',
    ]);

    // 2. Fallback from api.ipify.org to ipv4.icanhazip.com
    seenTargets.length = 0;
    failIpify = true;
    const fallbackResult = await probe(proxy, { locale: 'zh-CN' });
    assert.equal(fallbackResult.ip, '203.0.113.99');
    assert.equal(fallbackResult.ipv6, '2001:db8:c:f::2');
    assert.deepEqual(seenTargets, [
        'ipwho.is:443',
        'api.ipify.org:443',
        'ipv4.icanhazip.com:443',
        'ipwho.is:443',
    ]);

    // 3. IPv6-only proxy (both IPv4 endpoints unavailable): gracefully falls back to IPv6
    seenTargets.length = 0;
    failAllIpv4 = true;
    const v6OnlyResult = await probe(proxy, { locale: 'zh-CN', ipVersion: 'dual' });
    assert.equal(v6OnlyResult.ip, '2001:db8:c:f::2');
    assert.equal(v6OnlyResult.ipv6, undefined);

    // 4. Explicit ipVersion: 'ipv6' skips IPv4 secondary probe completely
    seenTargets.length = 0;
    failAllIpv4 = false;
    failIpify = false;
    const explicitV6 = await probe(proxy, { locale: 'zh-CN', ipVersion: 'ipv6' });
    assert.equal(explicitV6.ip, '2001:db8:c:f::2');
    assert.deepEqual(seenTargets, ['ipwho.is:443']);
});

test('latencyMs measures only a single post-TLS RTT, excluding handshake, body tail, fallback retry, and dual-stack follow-ups', async (t) => {
    let clock = 1000;
    let mode = 'normal';

    const proxy = await proxyFixture(t, (request, socket) => {
        // Simulate slow CONNECT / outer proxy setup (must be excluded from latencyMs)
        clock += 250;
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        socket.once('data', (chunk) => {
            const firstLine = chunk.toString('utf8').split('\r\n')[0];
            if (mode === 'normal') {
                // Single post-TLS RTT until response headers arrive: 85ms
                clock += 85;
                const body = JSON.stringify(EXIT);
                socket.write(
                    `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n`,
                );
                // Slow body delivery after response headers must NOT inflate RTT
                setTimeout(() => {
                    clock += 180;
                    socket.end(body);
                }, 10);
                return;
            }
            if (mode === 'fallback') {
                if (request.url === 'ipwho.is:443') {
                    clock += 500;
                    socket.end(
                        'HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\nConnection: close\r\n\r\n',
                    );
                    return;
                }
                clock += 62;
                const body = JSON.stringify({
                    ip: '198.51.100.42',
                    country: 'US',
                    region: 'California',
                    city: 'San Jose',
                });
                socket.end(
                    `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
                );
                return;
            }
            if (mode === 'dual') {
                if (request.url === 'ipwho.is:443') {
                    const isGeoFollowUp = firstLine.startsWith('GET /203.0.113.99?');
                    clock += isGeoFollowUp ? 300 : 54;
                    const payload = isGeoFollowUp
                        ? {
                              success: true,
                              ip: '203.0.113.99',
                              country: '美国',
                              country_code: 'US',
                              region: '加利福尼亚州',
                              city: '圣何塞',
                          }
                        : {
                              success: true,
                              ip: '2001:db8:c:f::2',
                              country: '美国',
                              country_code: 'US',
                              region: '加利福尼亚州',
                              city: '圣何塞',
                          };
                    const body = JSON.stringify(payload);
                    socket.end(
                        `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
                    );
                    return;
                }
                if (request.url === 'api.ipify.org:443') {
                    clock += 400;
                    const body = JSON.stringify({ ip: '203.0.113.99' });
                    socket.end(
                        `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
                    );
                    return;
                }
            }
            socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n');
        });
    });

    const probe = createProxyExitProbe({
        now: () => clock,
        connectTls(options, callback) {
            // Simulate slow outer+inner TLS handshake (400ms, must be excluded)
            queueMicrotask(() => {
                clock += 400;
                callback();
            });
            return options.socket;
        },
    });

    const normalResult = await probe(proxy);
    assert.equal(normalResult.latencyMs, 85);

    mode = 'fallback';
    const fallbackResult = await probe(proxy);
    assert.equal(fallbackResult.ip, '198.51.100.42');
    assert.equal(fallbackResult.latencyMs, 62);

    mode = 'dual';
    const dualResult = await probe(proxy, { ipVersion: 'dual' });
    assert.equal(dualResult.ip, '203.0.113.99');
    assert.equal(dualResult.ipv6, '2001:db8:c:f::2');
    assert.equal(dualResult.latencyMs, 54);
});
