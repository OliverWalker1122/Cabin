import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    convertClashProxyToOutbound,
    isClashProxyObject,
} from '../electron/domain/clashProxyConverter.js';
import {
    buildSingboxConfig,
    normalizeProxyConfig,
    redactConfig,
} from '../electron/domain/singboxConfig.js';
import { parseBatchProxyText } from '../electron/domain/proxyBatch.js';
import { SingboxCore } from '../electron/drivers/singboxCore.js';
import { ProxyManager } from '../electron/services/proxyService.js';

const binaryPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../resources/sing-box',
    process.platform === 'win32' ? 'sing-box.exe' : 'sing-box',
);
const singboxAvailable = existsSync(binaryPath);
const realCore = new SingboxCore({ binaryPath });

const DUMMY_UUID = '11111111-1111-4111-8111-111111111111';
const DUMMY_UUID_2 = '22222222-2222-4222-8222-222222222222';
// Valid 32-byte base64url public key fixture (all zero bytes)
const DUMMY_PBK = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

function createMockProxyManager() {
    const key = randomBytes(32);
    const values = new Map();
    const store = {
        path: 'fixture/managed-proxies.json',
        get: (name, fallback) => values.get(name) ?? fallback,
        set: (name, value) => values.set(name, structuredClone(value)),
    };
    const secretStorage = {
        isEncryptionAvailable: () => true,
        encryptString(value) {
            const iv = randomBytes(12);
            const cipher = createCipheriv('aes-256-gcm', key, iv);
            const encrypted = Buffer.concat([
                cipher.update(value, 'utf8'),
                cipher.final(),
            ]);
            return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
        },
        decryptString(value) {
            const decipher = createDecipheriv(
                'aes-256-gcm',
                key,
                value.subarray(0, 12),
            );
            decipher.setAuthTag(value.subarray(12, 28));
            return Buffer.concat([
                decipher.update(value.subarray(28)),
                decipher.final(),
            ]).toString('utf8');
        },
    };
    const core = {
        getInfo: () => ({ version: '1.14.4', available: true }),
        check: async () => {},
    };
    return {
        manager: new ProxyManager({
            store,
            secretStorage,
            core,
            configDirectory: 'fixture',
        }),
        store,
    };
}

test('isClashProxyObject distinguishes Clash nodes from native sing-box outbounds', () => {
    assert.equal(
        isClashProxyObject({
            name: 'Synthetic-VLESS',
            type: 'vless',
            server: '203.0.113.10',
            port: 443,
            uuid: DUMMY_UUID,
            tls: true,
        }),
        true,
    );
    assert.equal(
        isClashProxyObject({
            type: 'ss',
            server: '203.0.113.11',
            cipher: 'aes-256-gcm',
        }),
        true,
    );
    assert.equal(
        isClashProxyObject({
            type: 'socks5',
            server: '203.0.113.12',
            port: 1080,
        }),
        true,
    );

    // Native sing-box outbounds must NOT be hijacked
    assert.equal(
        isClashProxyObject({
            type: 'vless',
            tag: 'proxy',
            server: 'example.com',
            server_port: 443,
            uuid: DUMMY_UUID,
            tls: { enabled: true, server_name: 'example.com' },
        }),
        false,
    );
    assert.equal(isClashProxyObject({ type: 'direct' }), false);
    assert.equal(isClashProxyObject({ outbounds: [] }), false);
});

test('converts Clash VLESS Reality Vision TCP node (with empty short-id) into canonical sing-box config', () => {
    const clashVless = {
        name: 'Synthetic-VLESS-Reality',
        type: 'vless',
        server: '203.0.113.10',
        port: 443,
        uuid: DUMMY_UUID,
        network: 'tcp',
        tls: true,
        udp: true,
        flow: 'xtls-rprx-vision',
        servername: 'cdn.example.com',
        'client-fingerprint': 'chrome',
        'reality-opts': {
            'public-key': DUMMY_PBK,
            'short-id': '',
        },
    };

    const normalized = normalizeProxyConfig(JSON.stringify(clashVless));
    assert.equal(normalized.route.final, 'Synthetic-VLESS-Reality');
    assert.deepEqual(normalized.outbounds, [
        {
            type: 'vless',
            tag: 'Synthetic-VLESS-Reality',
            server: '203.0.113.10',
            server_port: 443,
            uuid: DUMMY_UUID,
            flow: 'xtls-rprx-vision',
            tls: {
                enabled: true,
                server_name: 'cdn.example.com',
                utls: { enabled: true, fingerprint: 'chrome' },
                reality: {
                    enabled: true,
                    public_key: DUMMY_PBK,
                },
            },
        },
    ]);

    // xtls-rprx-vision-udp443 normalizes to xtls-rprx-vision, missing client-fingerprint defaults to chrome for Reality
    const udp443 = convertClashProxyToOutbound({
        type: 'vless',
        server: '203.0.113.11',
        port: '443',
        uuid: DUMMY_UUID,
        flow: 'xtls-rprx-vision-udp443',
        udp: false,
        xudp: true,
        'reality-opts': { 'public-key': DUMMY_PBK, 'short-id': '01ab' },
        servername: 'cdn.example.com',
    });
    assert.equal(udp443.outbound.flow, 'xtls-rprx-vision');
    assert.equal(udp443.outbound.network, 'tcp');
    assert.equal(udp443.outbound.packet_encoding, 'xudp');
    assert.deepEqual(udp443.outbound.tls.utls, {
        enabled: true,
        fingerprint: 'chrome',
    });
    assert.equal(udp443.outbound.tls.reality.short_id, '01ab');
});

test('converts Clash VMess, Trojan, Shadowsocks, Hysteria2, TUIC, HTTP, and SOCKS5 nodes accurately', () => {
    // VMess + WS + early data + smux + global-padding
    const vmess = convertClashProxyToOutbound({
        name: 'VMess-WS',
        type: 'vmess',
        server: 'example.com',
        port: 443,
        uuid: DUMMY_UUID,
        alterId: 0,
        cipher: 'auto',
        tls: true,
        'skip-cert-verify': true,
        servername: 'ws.example.com',
        'client-fingerprint': 'randomized',
        'global-padding': true,
        'authenticated-length': true,
        network: 'ws',
        'ws-opts': {
            path: '/vmess',
            headers: { Host: 'cdn.example.com' },
            'max-early-data': 2048,
            'early-data-header-name': 'Sec-WebSocket-Protocol',
        },
        smux: { enabled: true, protocol: 'h2mux', 'max-connections': 4, padding: true },
    });
    assert.equal(vmess.outbound.type, 'vmess');
    assert.equal(vmess.outbound.security, 'auto');
    assert.equal(vmess.outbound.alter_id, 0);
    assert.equal(vmess.outbound.global_padding, true);
    assert.equal(vmess.outbound.authenticated_length, true);
    assert.deepEqual(vmess.outbound.transport, {
        type: 'ws',
        path: '/vmess',
        headers: { Host: 'cdn.example.com' },
        max_early_data: 2048,
        early_data_header_name: 'Sec-WebSocket-Protocol',
    });
    assert.deepEqual(vmess.outbound.multiplex, {
        enabled: true,
        protocol: 'h2mux',
        max_connections: 4,
        padding: true,
    });

    // VLESS + Mihomo HTTPUpgrade via ws-opts v2ray-http-upgrade
    const httpUpgrade = convertClashProxyToOutbound({
        name: 'VLESS-Upgrade',
        type: 'vless',
        server: 'example.com',
        port: 443,
        uuid: DUMMY_UUID,
        tls: true,
        network: 'ws',
        'ws-opts': {
            path: '/up',
            'v2ray-http-upgrade': true,
            headers: { Host: 'up.example.com', 'X-Trace': 'demo' },
        },
    });
    assert.deepEqual(httpUpgrade.outbound.transport, {
        type: 'httpupgrade',
        host: 'up.example.com',
        path: '/up',
        headers: { 'X-Trace': 'demo' },
    });

    // Trojan + gRPC (TLS enabled by default even when `tls` omitted)
    const trojan = convertClashProxyToOutbound({
        name: 'Trojan-gRPC',
        type: 'trojan',
        server: 'example.com',
        port: 443,
        password: 'dummy-trojan-password',
        sni: 'tj.example.com',
        alpn: ['h2'],
        network: 'grpc',
        'grpc-opts': { 'grpc-service-name': 'my-svc' },
    });
    assert.equal(trojan.outbound.type, 'trojan');
    assert.equal(trojan.outbound.tls.enabled, true);
    assert.equal(trojan.outbound.tls.server_name, 'tj.example.com');
    assert.deepEqual(trojan.outbound.transport, {
        type: 'grpc',
        service_name: 'my-svc',
    });

    // Shadowsocks + obfs plugin + udp-over-tcp
    const ss = convertClashProxyToOutbound({
        name: 'SS-Obfs',
        type: 'ss',
        server: '203.0.113.20',
        port: 8388,
        cipher: 'aes-256-gcm',
        password: 'dummy-ss-password',
        plugin: 'obfs',
        'plugin-opts': { mode: 'http', host: 'obfs.example.com' },
        'udp-over-tcp': true,
    });
    assert.deepEqual(ss.outbound, {
        type: 'shadowsocks',
        tag: 'SS-Obfs',
        server: '203.0.113.20',
        server_port: 8388,
        method: 'aes-256-gcm',
        password: 'dummy-ss-password',
        plugin: 'obfs-local',
        plugin_opts: 'obfs=http;obfs-host=obfs.example.com',
        udp_over_tcp: true,
    });

    // Hysteria2 + bandwidth units + port hopping + salamander obfs
    const hy2 = convertClashProxyToOutbound({
        name: 'Hy2-Node',
        type: 'hysteria2',
        server: 'example.com',
        port: 443,
        ports: '20000-30000,40000',
        'hop-interval': 30,
        up: '50 Mbps',
        down: '1 Gbps',
        password: 'dummy-hy2-password',
        obfs: 'salamander',
        'obfs-password': 'dummy-obfs-password',
        sni: 'hy2.example.com',
        'skip-cert-verify': true,
    });
    assert.equal(hy2.outbound.type, 'hysteria2');
    assert.deepEqual(hy2.outbound.server_ports, ['20000:30000', '40000:40000']);
    assert.equal(hy2.outbound.hop_interval, '30s');
    assert.equal(hy2.outbound.up_mbps, 50);
    assert.equal(hy2.outbound.down_mbps, 1000);
    assert.deepEqual(hy2.outbound.obfs, {
        type: 'salamander',
        password: 'dummy-obfs-password',
    });
    assert.equal(hy2.outbound.tls.insecure, true);

    // TUIC v5
    const tuic = convertClashProxyToOutbound({
        name: 'TUIC-Node',
        type: 'tuic',
        server: 'example.com',
        port: 8443,
        uuid: DUMMY_UUID,
        password: 'dummy-tuic-password',
        'congestion-controller': 'bbr',
        'udp-relay-mode': 'native',
        'reduce-rtt': true,
        'heartbeat-interval': 10000,
        'disable-sni': true,
        sni: 'tuic.example.com',
    });
    assert.equal(tuic.outbound.type, 'tuic');
    assert.equal(tuic.outbound.zero_rtt_handshake, true);
    assert.equal(tuic.outbound.heartbeat, '10000ms');
    assert.equal(tuic.outbound.tls.disable_sni, true);
    assert.deepEqual(tuic.outbound.tls.alpn, ['h3']);

    // HTTP with TLS + SOCKS5
    const httpNode = convertClashProxyToOutbound({
        name: 'HTTPS-Proxy',
        type: 'http',
        server: 'proxy.example.com',
        port: 443,
        username: 'demo',
        password: 'dummy-http-password',
        tls: true,
        headers: { 'X-Client': 'MultiChrome' },
    });
    assert.equal(httpNode.outbound.type, 'http');
    assert.equal(httpNode.outbound.tls.enabled, true);
    assert.deepEqual(httpNode.outbound.headers, { 'X-Client': 'MultiChrome' });

    const socksNode = convertClashProxyToOutbound({
        name: 'SOCKS5-Proxy',
        type: 'socks5',
        server: '203.0.113.30',
        port: 1080,
        username: 'demo',
        password: 'dummy-socks-password',
        udp: false,
    });
    assert.deepEqual(socksNode.outbound, {
        type: 'socks',
        tag: 'SOCKS5-Proxy',
        server: '203.0.113.30',
        server_port: 1080,
        version: '5',
        username: 'demo',
        password: 'dummy-socks-password',
        network: 'tcp',
    });
});

test('fails closed on direct, dialer-proxy, socks5+tls, TUIC v4 token, unsupported transports, and never leaks secrets', () => {
    const secret = 'SUPER-SECRET-CREDENTIAL-XYZ';
    const rejectedCases = [
        [{ type: 'direct', name: 'Direct' }, /direct/],
        [
            {
                type: 'vless',
                server: '203.0.113.1',
                port: 443,
                uuid: DUMMY_UUID,
                'dialer-proxy': 'Jump-Node',
            },
            /dialer-proxy/,
        ],
        [
            {
                type: 'socks5',
                server: 'example.com',
                port: 1080,
                password: secret,
                username: 'u',
                tls: true,
            },
            /SOCKS5.*TLS/,
        ],
        [
            {
                type: 'tuic',
                server: 'example.com',
                port: 443,
                token: secret,
            },
            /TUIC v5/,
        ],
        [
            {
                type: 'vless',
                server: 'example.com',
                port: 443,
                uuid: DUMMY_UUID,
                network: 'kcp',
            },
            /传输协议/,
        ],
        [
            {
                type: 'ss',
                server: 'example.com',
                port: 443,
                cipher: 'aes-256-gcm',
                password: secret,
                plugin: 'shadow-tls',
            },
            /shadow-tls/,
        ],
        [
            {
                type: 'vless',
                server: 'example.com',
                port: 443,
                uuid: secret,
                'reality-opts': { 'short-id': 'ab' },
            },
            /public-key/,
        ],
        [
            {
                type: 'reject',
                server: 'example.com',
                port: 443,
            },
            /不支持/,
        ],
    ];

    for (const [input, pattern] of rejectedCases) {
        assert.throws(
            () => normalizeProxyConfig(input),
            (err) =>
                pattern.test(err.message) &&
                !err.message.includes(secret) &&
                !err.message.includes(DUMMY_UUID),
        );
    }

    // Single-item wrapper { proxies: [node] } succeeds; multi-item directs user to Batch Import
    const singleWrapped = normalizeProxyConfig({
        proxies: [
            {
                name: 'Wrapped-One',
                type: 'socks5',
                server: '203.0.113.1',
                port: 1080,
            },
        ],
    });
    assert.equal(singleWrapped.outbounds[0].tag, 'Wrapped-One');

    assert.throws(
        () =>
            normalizeProxyConfig({
                proxies: [
                    { name: 'A', type: 'socks5', server: '203.0.113.1', port: 1080 },
                    { name: 'B', type: 'socks5', server: '203.0.113.2', port: 1080 },
                ],
            }),
        /批量导入/,
    );
});

test(
    'real SingboxCore.check accepts all converted Clash protocols and transports',
    { skip: !singboxAvailable },
    async () => {
        const clashFixtures = [
            {
                name: 'VLESS-Reality-TCP',
                type: 'vless',
                server: '203.0.113.10',
                port: 443,
                uuid: DUMMY_UUID,
                network: 'tcp',
                tls: true,
                udp: true,
                flow: 'xtls-rprx-vision',
                servername: 'www.microsoft.com',
                'client-fingerprint': 'chrome',
                'reality-opts': { 'public-key': DUMMY_PBK, 'short-id': '' },
            },
            {
                name: 'VLESS-H2',
                type: 'vless',
                server: 'example.com',
                port: 443,
                uuid: DUMMY_UUID,
                tls: true,
                network: 'h2',
                'h2-opts': { host: ['h2.example.com'], path: '/h2' },
            },
            {
                name: 'VLESS-HTTP',
                type: 'vless',
                server: 'example.com',
                port: 80,
                uuid: DUMMY_UUID,
                tls: false,
                network: 'http',
                'http-opts': {
                    method: 'GET',
                    path: ['/stream'],
                    headers: { Host: ['a.example.com', 'b.example.com'] },
                },
            },
            {
                name: 'VLESS-Upgrade',
                type: 'vless',
                server: 'example.com',
                port: 443,
                uuid: DUMMY_UUID,
                tls: true,
                network: 'ws',
                'ws-opts': {
                    path: '/up',
                    'v2ray-http-upgrade': true,
                    headers: { Host: 'up.example.com' },
                },
            },
            {
                name: 'VMess-WS',
                type: 'vmess',
                server: 'example.com',
                port: 443,
                uuid: DUMMY_UUID,
                alterId: 0,
                cipher: 'auto',
                tls: true,
                servername: 'vmess.example.com',
                'client-fingerprint': 'firefox',
                network: 'ws',
                'ws-opts': {
                    path: '/ws',
                    headers: { Host: 'cdn.example.com' },
                    'max-early-data': 2048,
                    'early-data-header-name': 'Sec-WebSocket-Protocol',
                },
                smux: { enabled: true, protocol: 'h2mux', padding: true },
            },
            {
                name: 'Trojan-gRPC',
                type: 'trojan',
                server: 'example.com',
                port: 443,
                password: 'dummy-password',
                sni: 'tj.example.com',
                network: 'grpc',
                'grpc-opts': { 'grpc-service-name': 'svc' },
            },
            {
                name: 'SS-Obfs',
                type: 'ss',
                server: '203.0.113.20',
                port: 8388,
                cipher: 'aes-256-gcm',
                password: 'dummy-password',
                plugin: 'obfs',
                'plugin-opts': { mode: 'http', host: 'obfs.example.com' },
                'udp-over-tcp': true,
            },
            {
                name: 'SS-V2Ray',
                type: 'ss',
                server: 'example.com',
                port: 443,
                cipher: 'aes-256-gcm',
                password: 'dummy-password',
                plugin: 'v2ray-plugin',
                'plugin-opts': {
                    mode: 'websocket',
                    tls: true,
                    host: 'example.com',
                    path: '/ss',
                },
            },
            {
                name: 'Hy2-Full',
                type: 'hysteria2',
                server: 'example.com',
                port: 443,
                ports: '20000-30000,40000',
                'hop-interval': '30s',
                up: '50 Mbps',
                down: '100 Mbps',
                password: 'dummy-password',
                obfs: 'salamander',
                'obfs-password': 'dummy-obfs-password',
                sni: 'hy2.example.com',
            },
            {
                name: 'TUIC-v5',
                type: 'tuic',
                server: 'example.com',
                port: 443,
                uuid: DUMMY_UUID,
                password: 'dummy-password',
                'congestion-controller': 'bbr',
                'udp-relay-mode': 'native',
                'reduce-rtt': true,
                'heartbeat-interval': 10000,
                'disable-sni': true,
                sni: 'tuic.example.com',
            },
            {
                name: 'HTTPS-Node',
                type: 'http',
                server: 'proxy.example.com',
                port: 443,
                username: 'demo',
                password: 'dummy-password',
                tls: true,
            },
            {
                name: 'SOCKS5-Node',
                type: 'socks5',
                server: '203.0.113.30',
                port: 1080,
                username: 'demo',
                password: 'dummy-password',
                udp: false,
            },
        ];

        for (const fixture of clashFixtures) {
            const spec = normalizeProxyConfig(fixture);
            const compiled = buildSingboxConfig(spec, 0);
            await realCore.check(compiled);
            const redacted = JSON.stringify(redactConfig(compiled));
            assert(!redacted.includes(DUMMY_UUID));
            assert(!redacted.includes(DUMMY_PBK));
            assert(!redacted.includes('dummy-password'));
        }
    },
);

test('ProxyManager.save and batchImport convert Clash JSON nodes, deduplicate, and encrypt storage', async () => {
    const { manager, store } = createMockProxyManager();

    const clashNode = {
        name: 'Sydney-Fixture',
        type: 'vless',
        server: '203.0.113.10',
        port: 443,
        uuid: DUMMY_UUID,
        network: 'tcp',
        tls: true,
        udp: true,
        flow: 'xtls-rprx-vision',
        servername: 'cdn.example.com',
        'client-fingerprint': 'chrome',
        'reality-opts': { 'public-key': DUMMY_PBK, 'short-id': '' },
    };

    // Single save via JSON mode
    const saved = await manager.save({
        name: '悉尼节点',
        mode: 'json',
        config: JSON.stringify(clashNode, null, 2),
    });
    assert.equal(saved.mode, 'json');
    assert.equal(saved.protocol, 'vless');
    assert.equal(saved.host, '203.0.113.10');
    assert.equal(saved.port, 443);

    const editorPayload = JSON.parse(manager.getEditor(saved.id).config);
    assert.equal(editorPayload.outbounds[0].server_port, 443);
    assert.equal(editorPayload.outbounds[0].tls.reality.public_key, DUMMY_PBK);

    // Batch import with { proxies: [...] } deduplicating against existing saved node and redacting errors
    const batchPayload = JSON.stringify({
        proxies: [
            clashNode, // duplicate of saved node
            {
                name: 'Tokyo-Trojan',
                type: 'trojan',
                server: '203.0.113.20',
                port: 443,
                password: 'batch-secret-password',
                sni: 'tj.example.com',
            },
            {
                name: 'Broken-Node',
                type: 'vless',
                server: '203.0.113.30',
                port: 99999,
                uuid: DUMMY_UUID_2,
            },
        ],
    });

    const batchResult = await manager.batchImport({
        text: batchPayload,
        namePrefix: 'Batch',
        skipDuplicates: true,
    });
    assert.equal(batchResult.imported.length, 1);
    assert.equal(batchResult.imported[0].name, 'Tokyo-Trojan');
    assert.equal(batchResult.imported[0].protocol, 'trojan');
    assert.equal(batchResult.skippedDuplicates.length, 1);
    assert.equal(batchResult.errors.length, 1);
    assert(!batchResult.errors[0].raw.includes(DUMMY_UUID_2));
    assert(!batchResult.errors[0].error.includes(DUMMY_UUID_2));

    // Also verify NDJSON lines in parseBatchProxyText
    const ndjson = [
        JSON.stringify({
            name: 'ND-1',
            type: 'socks5',
            server: '203.0.113.40',
            port: 1080,
        }),
        JSON.stringify({
            name: 'ND-2',
            type: 'ss',
            server: '203.0.113.41',
            port: 8388,
            cipher: 'aes-256-gcm',
            password: 'nd-secret-password',
        }),
    ].join('\n');
    const ndParsed = parseBatchProxyText(ndjson);
    assert.equal(ndParsed.errors.length, 0);
    assert.equal(ndParsed.items.length, 2);
    assert.equal(ndParsed.items[0].name, 'ND-1');
    assert.equal(ndParsed.items[1].name, 'ND-2');

    // Persisted store must contain zero plaintext hosts, passwords, UUIDs, or keys
    const persisted = JSON.stringify(store.get('proxies'));
    assert(!persisted.includes(DUMMY_UUID));
    assert(!persisted.includes(DUMMY_PBK));
    assert(!persisted.includes('203.0.113.10'));
    assert(!persisted.includes('batch-secret-password'));
});
