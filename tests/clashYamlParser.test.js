import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import {
    isSingleLineClashFlow,
    looksLikeClashYaml,
    parseClashYaml,
} from '../electron/domain/clashYamlParser.js';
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

test('parseClashYaml preserves Clash-safe scalars (leading-zero short-id, hex/scientific strings, passwords with #, Norway strings, dates)', () => {
    const yaml = [
        '\uFEFF---',
        '# Synthetic VLESS Reality fixture',
        'name: NO',
        'created: 2026-12-02',
        'type: vless',
        'server: 2001:db8::1',
        'port: 443',
        `uuid: ${DUMMY_UUID}`,
        'tls: true',
        'udp: true',
        'password: 00123456 # trailing comment',
        'note: pass#without-space',
        'reality-opts:',
        `  public-key: ${DUMMY_PBK}`,
        '  short-id: 01234567',
        '  sci-short-id: 6e123456',
        '  hex-short-id: 0x1a2b',
        '  big-short-id: 9876543210123457',
        '  empty-short-id:',
        '...',
    ].join('\r\n');

    const parsed = parseClashYaml(yaml);
    assert.equal(parsed.name, 'NO');
    assert.equal(parsed.created, '2026-12-02');
    assert.equal(parsed.server, '2001:db8::1');
    assert.equal(parsed.port, 443);
    assert.equal(parsed.tls, true);
    assert.equal(parsed.password, '00123456');
    assert.equal(parsed.note, 'pass#without-space');
    assert.equal(parsed['reality-opts']['short-id'], '01234567');
    assert.equal(parsed['reality-opts']['sci-short-id'], '6e123456');
    assert.equal(parsed['reality-opts']['hex-short-id'], '0x1a2b');
    assert.equal(parsed['reality-opts']['big-short-id'], '9876543210123457');
    assert.equal(parsed['reality-opts']['empty-short-id'], null);
});

test('parseClashYaml handles copy-pasted indentation variants, zero-indent sequences, flow mappings, quotes, anchors, and merge keys', () => {
    // 1) User selected starting at `name:` (skipping `  - `), leaving lines 2+ indented by 4 spaces
    const droppedDashAndIndent = [
        'name: Dropped-Dash-VLESS',
        '    type: vless',
        '    server: 203.0.113.10',
        '    port: 443',
        `    uuid: ${DUMMY_UUID}`,
        '    tls: true',
        '    reality-opts:',
        `      public-key: ${DUMMY_PBK}`,
        '      short-id: 00ab',
    ].join('\n');
    const norm1 = normalizeProxyConfig(droppedDashAndIndent);
    assert.equal(norm1.outbounds[0].tag, 'Dropped-Dash-VLESS');
    assert.equal(norm1.outbounds[0].tls.reality.short_id, '00ab');

    // 2) User selected starting at `- name:` (skipping 2 leading spaces before `-`), leaving lines 2+ at indent 4
    const droppedLeadingSpaces = [
        '- name: Dropped-Leading-Spaces',
        '    type: vless',
        '    server: 203.0.113.11',
        '    port: 443',
        `    uuid: ${DUMMY_UUID}`,
        '    tls: true',
        '    alpn:',
        '      - h2',
        '      - http/1.1',
    ].join('\n');
    const norm2 = normalizeProxyConfig(droppedLeadingSpaces);
    assert.equal(norm2.outbounds[0].tag, 'Dropped-Leading-Spaces');
    assert.deepEqual(norm2.outbounds[0].tls.alpn, ['h2', 'http/1.1']);

    // 3) Zero-indent sequences under mapping keys (`proxies:\n- name:` and `alpn:\n- h3`)
    const zeroIndentSeq = [
        'proxies:',
        '- name: Zero-Indent-TUIC',
        '  type: tuic',
        '  server: tuic.example.com',
        '  port: 8443',
        `  uuid: ${DUMMY_UUID}`,
        '  password: dummy-password',
        '  alpn:',
        '  - h3',
    ].join('\n');
    const norm3 = normalizeProxyConfig(zeroIndentSeq);
    assert.equal(norm3.outbounds[0].type, 'tuic');
    assert.deepEqual(norm3.outbounds[0].tls.alpn, ['h3']);

    // 4) Single-line flow mapping with unquoted keys/values, nested objects, IPv6, and quoted specials
    const flowLine = `- {name: "🇭🇰 HK {01}, #fast", type: vmess, server: 2001:db8::2, port: 443, uuid: ${DUMMY_UUID}, alterId: 0, cipher: auto, tls: true, network: ws, ws-opts: {path: "/ws?ed=2048", headers: {Host: cdn.example.com}}, alpn: [h2, http/1.1]}`;
    assert.equal(isSingleLineClashFlow(flowLine), true);
    const norm4 = normalizeProxyConfig(flowLine);
    assert.equal(norm4.outbounds[0].type, 'vmess');
    assert.equal(norm4.outbounds[0].tag, '🇭🇰 HK {01}, #fast');
    assert.equal(norm4.outbounds[0].server, '2001:db8::2');
    assert.deepEqual(norm4.outbounds[0].transport, {
        type: 'ws',
        path: '/ws?ed=2048',
        headers: { Host: 'cdn.example.com' },
    });

    // 5) Anchors, aliases, merge keys (`<<: *base`), and escaped quotes/unicode
    const withAnchors = [
        'base: &vless_base',
        '  type: vless',
        '  tls: true',
        '  udp: true',
        '  client-fingerprint: chrome',
        'proxies:',
        '  - <<: *vless_base',
        '    name: "US\\u0020Node \\"A\\""',
        '    server: 203.0.113.15',
        '    port: 443',
        `    uuid: ${DUMMY_UUID}`,
        '    servername: \'cdn.\'\'example.com\'',
    ].join('\n');
    const parsedAnchors = parseClashYaml(withAnchors);
    assert.equal(parsedAnchors.proxies[0].name, 'US Node "A"');
    assert.equal(parsedAnchors.proxies[0].servername, "cdn.'example.com");
    assert.equal(parsedAnchors.proxies[0].type, 'vless');
    assert.equal(parsedAnchors.proxies[0]['client-fingerprint'], 'chrome');
});

test('normalizeProxyConfig converts all supported Clash YAML protocols accurately', () => {
    const cases = [
        {
            label: 'VLESS Reality TCP',
            yaml: `
- name: VLESS-Reality-TCP
  type: vless
  server: 203.0.113.10
  port: 443
  uuid: ${DUMMY_UUID}
  network: tcp
  tls: true
  udp: true
  flow: xtls-rprx-vision
  servername: www.microsoft.com
  client-fingerprint: chrome
  reality-opts:
    public-key: ${DUMMY_PBK}
    short-id: 01ab
`,
            verify: (out) => {
                assert.equal(out.type, 'vless');
                assert.equal(out.flow, 'xtls-rprx-vision');
                assert.equal(out.tls.reality.public_key, DUMMY_PBK);
                assert.equal(out.tls.reality.short_id, '01ab');
            },
        },
        {
            label: 'VLESS HTTPUpgrade + string tls',
            yaml: `
name: VLESS-Upgrade
type: vless
server: example.com
port: 443
uuid: ${DUMMY_UUID}
tls: "true"
network: ws
ws-opts:
  path: /up
  v2ray-http-upgrade: true
  headers:
    Host: up.example.com
    X-Trace: demo
`,
            verify: (out) => {
                assert.equal(out.type, 'vless');
                assert.equal(out.tls.enabled, true);
                assert.deepEqual(out.transport, {
                    type: 'httpupgrade',
                    host: 'up.example.com',
                    path: '/up',
                    headers: { 'X-Trace': 'demo' },
                });
            },
        },
        {
            label: 'VMess WS + smux',
            yaml: `
name: VMess-WS
type: vmess
server: example.com
port: 443
uuid: ${DUMMY_UUID}
alterId: 0
cipher: auto
tls: true
skip-cert-verify: true
servername: ws.example.com
client-fingerprint: firefox
global-padding: true
authenticated-length: true
network: ws
ws-opts:
  path: /vmess
  headers:
    Host: cdn.example.com
  max-early-data: 2048
  early-data-header-name: Sec-WebSocket-Protocol
smux:
  enabled: true
  protocol: h2mux
  max-connections: 4
  padding: true
`,
            verify: (out) => {
                assert.equal(out.type, 'vmess');
                assert.equal(out.global_padding, true);
                assert.equal(out.transport.max_early_data, 2048);
                assert.equal(out.multiplex.protocol, 'h2mux');
            },
        },
        {
            label: 'Trojan gRPC',
            yaml: `
- name: Trojan-gRPC
  type: trojan
  server: example.com
  port: 443
  password: dummy-trojan-password
  sni: tj.example.com
  alpn:
    - h2
  network: grpc
  grpc-opts:
    grpc-service-name: my-svc
`,
            verify: (out) => {
                assert.equal(out.type, 'trojan');
                assert.equal(out.tls.enabled, true);
                assert.equal(out.tls.server_name, 'tj.example.com');
                assert.deepEqual(out.transport, {
                    type: 'grpc',
                    service_name: 'my-svc',
                });
            },
        },
        {
            label: 'Shadowsocks obfs + numeric password',
            yaml: `
- name: 101
  type: ss
  server: 203.0.113.20
  port: 8388
  cipher: aes-256-gcm
  password: 00998877
  plugin: obfs
  plugin-opts:
    mode: http
    host: obfs.example.com
  udp-over-tcp: true
`,
            verify: (out) => {
                assert.equal(out.type, 'shadowsocks');
                assert.equal(out.tag, '101');
                assert.equal(out.password, '00998877');
                assert.equal(out.plugin, 'obfs-local');
                assert.equal(
                    out.plugin_opts,
                    'obfs=http;obfs-host=obfs.example.com',
                );
                assert.equal(out.udp_over_tcp, true);
            },
        },
        {
            label: 'Hysteria2 port hopping + salamander',
            yaml: `
- name: Hy2-Node
  type: hysteria2
  server: example.com
  port: 443
  ports: 20000-30000,40000
  hop-interval: 30
  up: 50 Mbps
  down: 1 Gbps
  password: dummy-hy2-password
  obfs: salamander
  obfs-password: dummy-obfs-password
  sni: hy2.example.com
  skip-cert-verify: true
`,
            verify: (out) => {
                assert.equal(out.type, 'hysteria2');
                assert.deepEqual(out.server_ports, [
                    '20000:30000',
                    '40000:40000',
                ]);
                assert.equal(out.hop_interval, '30s');
                assert.equal(out.up_mbps, 50);
                assert.equal(out.down_mbps, 1000);
                assert.deepEqual(out.obfs, {
                    type: 'salamander',
                    password: 'dummy-obfs-password',
                });
            },
        },
        {
            label: 'TUIC v5',
            yaml: `
- name: TUIC-Node
  type: tuic
  server: example.com
  port: 8443
  uuid: ${DUMMY_UUID}
  password: dummy-tuic-password
  congestion-controller: bbr
  udp-relay-mode: native
  reduce-rtt: true
  heartbeat-interval: 10000
  disable-sni: true
  sni: tuic.example.com
`,
            verify: (out) => {
                assert.equal(out.type, 'tuic');
                assert.equal(out.zero_rtt_handshake, true);
                assert.equal(out.heartbeat, '10000ms');
                assert.equal(out.tls.disable_sni, true);
                assert.deepEqual(out.tls.alpn, ['h3']);
            },
        },
        {
            label: 'HTTPS Proxy',
            yaml: `
name: HTTPS-Proxy
type: http
server: proxy.example.com
port: 443
username: demo
password: dummy-http-password
tls: true
headers:
  X-Client: Cabin
`,
            verify: (out) => {
                assert.equal(out.type, 'http');
                assert.equal(out.tls.enabled, true);
                assert.deepEqual(out.headers, { 'X-Client': 'Cabin' });
            },
        },
        {
            label: 'SOCKS5 Proxy (udp false)',
            yaml: `
- name: SOCKS5-Proxy
  type: socks5
  server: 203.0.113.30
  port: 1080
  username: demo
  password: dummy-socks-password
  udp: false
`,
            verify: (out) => {
                assert.equal(out.type, 'socks');
                assert.equal(out.version, '5');
                assert.equal(out.network, 'tcp');
            },
        },
        {
            label: 'Full Clash YAML profile with 1 proxy ignores Clash port/dns/rules',
            yaml: `
port: 7890
socks-port: 7891
mode: rule
dns:
  enable: true
proxies:
  - name: Single-In-Profile
    type: ss
    server: 203.0.113.40
    port: 8388
    cipher: aes-256-gcm
    password: dummy-profile-password
proxy-groups:
  - name: PROXY
    type: select
    proxies:
      - Single-In-Profile
rules:
  - MATCH,PROXY
`,
            verify: (out) => {
                assert.equal(out.type, 'shadowsocks');
                assert.equal(out.tag, 'Single-In-Profile');
                assert.equal(out.server, '203.0.113.40');
            },
        },
    ];

    for (const tc of cases) {
        const spec = normalizeProxyConfig(tc.yaml);
        assert.equal(spec.outbounds.length, 1, tc.label);
        tc.verify(spec.outbounds[0]);
    }
});

test(
    'real SingboxCore.check accepts all converted Clash YAML protocols and redacts all credentials',
    { skip: !singboxAvailable },
    async () => {
        const yamlFixtures = [
            `
- name: YAML-VLESS-Reality
  type: vless
  server: 203.0.113.10
  port: 443
  uuid: ${DUMMY_UUID}
  network: tcp
  tls: true
  udp: true
  flow: xtls-rprx-vision
  servername: www.microsoft.com
  client-fingerprint: chrome
  reality-opts:
    public-key: ${DUMMY_PBK}
    short-id: 01234567
`,
            `- {name: YAML-VLESS-H2, type: vless, server: example.com, port: 443, uuid: ${DUMMY_UUID}, tls: true, network: h2, h2-opts: {host: [h2.example.com], path: /h2}}`,
            `
- name: YAML-VMess-WS
  type: vmess
  server: example.com
  port: 443
  uuid: ${DUMMY_UUID}
  alterId: 0
  cipher: auto
  tls: true
  servername: vmess.example.com
  client-fingerprint: firefox
  network: ws
  ws-opts:
    path: /ws
    headers:
      Host: cdn.example.com
    max-early-data: 2048
    early-data-header-name: Sec-WebSocket-Protocol
  smux:
    enabled: true
    protocol: h2mux
    padding: true
`,
            `
- name: YAML-Trojan-gRPC
  type: trojan
  server: example.com
  port: 443
  password: dummy-password
  sni: tj.example.com
  network: grpc
  grpc-opts:
    grpc-service-name: svc
`,
            `
- name: YAML-SS-Obfs
  type: ss
  server: 203.0.113.20
  port: 8388
  cipher: aes-256-gcm
  password: dummy-password
  plugin: obfs
  plugin-opts:
    mode: http
    host: obfs.example.com
  udp-over-tcp: true
`,
            `
- name: YAML-Hy2-Full
  type: hysteria2
  server: example.com
  port: 443
  ports: 20000-30000,40000
  hop-interval: 30s
  up: 50 Mbps
  down: 100 Mbps
  password: dummy-password
  obfs: salamander
  obfs-password: dummy-obfs-password
  sni: hy2.example.com
`,
            `
- name: YAML-TUIC-v5
  type: tuic
  server: example.com
  port: 443
  uuid: ${DUMMY_UUID}
  password: dummy-password
  congestion-controller: bbr
  udp-relay-mode: native
  reduce-rtt: true
  heartbeat-interval: 10000
  disable-sni: true
  sni: tuic.example.com
`,
            `- {name: YAML-HTTPS, type: http, server: proxy.example.com, port: 443, username: demo, password: dummy-password, tls: true}`,
            `- {name: YAML-SOCKS5, type: socks5, server: 203.0.113.30, port: 1080, username: demo, password: dummy-password, udp: false}`,
        ];

        for (const fixture of yamlFixtures) {
            const spec = normalizeProxyConfig(fixture);
            const compiled = buildSingboxConfig(spec, 0);
            await realCore.check(compiled);
            const redacted = JSON.stringify(redactConfig(compiled));
            assert(!redacted.includes(DUMMY_UUID));
            assert(!redacted.includes(DUMMY_PBK));
            assert(!redacted.includes('dummy-password'));
            assert(!redacted.includes('01234567'));
        }
    },
);

test('fails closed on unsafe Clash YAML inputs, security attacks, and never leaks secrets', () => {
    const secret = 'SUPER-SECRET-YAML-CREDENTIAL';
    const rejectedCases = [
        // Fail-closed protocol/security rules
        [`name: Direct\ntype: direct\n`, /direct/],
        [
            `name: Chain\ntype: vless\nserver: 203.0.113.1\nport: 443\nuuid: ${DUMMY_UUID}\ndialer-proxy: Jump`,
            /dialer-proxy/,
        ],
        [
            `name: BadSocks\ntype: socks5\nserver: example.com\nport: 1080\nusername: u\npassword: ${secret}\ntls: "true"`,
            /SOCKS5.*TLS/,
        ],
        [
            `name: OldTuic\ntype: tuic\nserver: example.com\nport: 443\nversion: 4\nuuid: ${DUMMY_UUID}\npassword: ${secret}`,
            /TUIC v5/,
        ],
        [
            `name: UnsupportedNet\ntype: vless\nserver: example.com\nport: 443\nuuid: ${DUMMY_UUID}\nnetwork: xhttp`,
            /传输协议/,
        ],
        // Multiple nodes in single-proxy editor -> direct to Batch Import
        [
            `proxies:\n  - {name: A, type: socks5, server: 203.0.113.1, port: 1080}\n  - {name: B, type: socks5, server: 203.0.113.2, port: 1080}`,
            /批量导入/,
        ],
        [
            `- {name: A, type: socks5, server: 203.0.113.1, port: 1080}\n- {name: B, type: socks5, server: 203.0.113.2, port: 1080}`,
            /批量导入/,
        ],
        // Prototype pollution
        [
            `type: socks5\nserver: 203.0.113.1\nport: 1080\n__proto__:\n  polluted: true`,
            /非法键名/,
        ],
        [
            `{type: socks5, server: 203.0.113.1, port: 1080, constructor: {prototype: {polluted: true}}}`,
            /括号|非法键名/,
        ],
        // Unsafe YAML custom tag
        [
            `type: socks5\nserver: 203.0.113.1\nport: 1080\npassword: !!js/function ${secret}`,
            /不支持的标签/,
        ],
        // Unclosed flow/quote with secret
        [`{type: ss, password: "${secret}`, /括号|引号/],
        [`name: "${secret}\ntype: ss\nserver: 203.0.113.1\nport: 8388`, /引号/],
        // Deep nesting DoS (unquoted YAML flow so YAML parser hits MAX_DEPTH)
        [`${'{a: '.repeat(40)}1${'}'.repeat(40)}`, /嵌套|括号/],
        // Billion Laughs YAML alias bomb
        [
            [
                'a: &a [x, x, x, x, x, x, x, x, x, x]',
                'b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]',
                'c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]',
                'd: &d [*c, *c, *c, *c, *c, *c, *c, *c, *c, *c]',
                'e: &e [*d, *d, *d, *d, *d, *d, *d, *d, *d, *d]',
            ].join('\n'),
            /超过安全限制/,
        ],
        // Oversized YAML (> 1 MiB)
        [`name: ${'a'.repeat(1024 * 1024 + 32)}\ntype: ss`, /1 MiB/],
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
    assert.equal(({}).polluted, undefined);

    // Direct parseClashYaml checks for deep nesting and constructor key
    assert.throws(
        () => parseClashYaml(`${'['.repeat(40)}1${']'.repeat(40)}`),
        /嵌套层级过深/,
    );
    assert.throws(
        () => parseClashYaml('{constructor: {prototype: {polluted: true}}}'),
        /非法键名/,
    );
});

test('proxyEditor utils extract suggested proxy names from Clash YAML, JSON, and share URIs, and PROXY_YAML_EXAMPLE is valid', async () => {
    const source = readFileSync(
        new URL('../src/utils/proxyEditor.ts', import.meta.url),
        'utf8',
    );
    const exports = {};
    vm.runInNewContext(
        ts.transpileModule(source, {
            compilerOptions: {
                target: ts.ScriptTarget.ES2022,
                module: ts.ModuleKind.CommonJS,
            },
        }).outputText,
        { exports, atob, TextDecoder, Uint8Array },
    );
    const { PROXY_YAML_EXAMPLE, extractSuggestedProxyName } = exports;

    assert.equal(
        extractSuggestedProxyName(PROXY_YAML_EXAMPLE, 'yaml'),
        'my-vless',
    );
    assert.equal(
        extractSuggestedProxyName(
            '- {name: "🇭🇰 HK-01, #fast", type: ss, server: 203.0.113.1, port: 8388}',
            'line',
        ),
        '🇭🇰 HK-01, #fast',
    );
    assert.equal(
        extractSuggestedProxyName(
            'proxies:\n  - name: Single-Proxy\n    type: vless\nproxy-groups:\n  - name: GroupName',
            'yaml',
        ),
        'Single-Proxy',
    );
    assert.equal(
        extractSuggestedProxyName(
            `vless://${DUMMY_UUID}@example.com:443?security=tls#US%20West`,
            'line',
        ),
        'US West',
    );

    const spec = normalizeProxyConfig(PROXY_YAML_EXAMPLE);
    assert.equal(spec.outbounds[0].type, 'vless');
    if (singboxAvailable) {
        await realCore.check(buildSingboxConfig(spec, 0));
    }
});

test('looksLikeClashYaml never hijacks plain proxy lines, URIs, or JSON', () => {
    assert.equal(looksLikeClashYaml('http://user:pass@192.0.2.1:8080'), false);
    assert.equal(looksLikeClashYaml('192.0.2.1:8080:alice:secret'), false);
    assert.equal(
        looksLikeClashYaml('美西: 1 | socks5://user:pass@192.0.2.1:1080'),
        false,
    );
    assert.equal(
        looksLikeClashYaml('{"type":"socks5","server":"192.0.2.1","port":1080}'),
        false,
    );
    assert.equal(
        looksLikeClashYaml('proxies:\n  - name: A\n    type: ss'),
        true,
    );
    assert.equal(
        looksLikeClashYaml('- {name: A, type: ss, server: 203.0.113.1, port: 8388}'),
        true,
    );
    assert.equal(
        looksLikeClashYaml('name: A\ntype: vless\nserver: 203.0.113.1\nport: 443'),
        true,
    );
});

test('ProxyManager.save (yaml, json, line) and batchImport convert Clash YAML, deduplicate, redact errors, and encrypt storage', async () => {
    const { manager, store } = createMockProxyManager();

    const yamlVless = [
        '- name: Sydney-YAML-VLESS',
        '  type: vless',
        '  server: 203.0.113.10',
        '  port: 443',
        `  uuid: ${DUMMY_UUID}`,
        '  network: tcp',
        '  tls: true',
        '  udp: true',
        '  flow: xtls-rprx-vision',
        '  servername: cdn.example.com',
        '  client-fingerprint: chrome',
        '  reality-opts:',
        `    public-key: ${DUMMY_PBK}`,
        '    short-id: 01234567',
    ].join('\n');

    // 1) Save via dedicated `yaml` mode
    const savedYaml = await manager.save({
        name: '悉尼 YAML',
        mode: 'yaml',
        config: yamlVless,
    });
    assert.equal(savedYaml.mode, 'json');
    assert.equal(savedYaml.protocol, 'vless');
    assert.equal(savedYaml.host, '203.0.113.10');
    assert.equal(savedYaml.port, 443);

    const editorPayload = JSON.parse(manager.getEditor(savedYaml.id).config);
    assert.equal(editorPayload.outbounds[0].tls.reality.short_id, '01234567');

    // 2) Save Clash YAML pasted directly into `json` mode
    const savedViaJsonTab = await manager.save({
        name: '东京 YAML-in-JSON',
        mode: 'json',
        config: [
            'name: Tokyo-SS',
            'type: ss',
            'server: 203.0.113.20',
            'port: 8388',
            'cipher: aes-256-gcm',
            'password: yaml-ss-secret-password',
        ].join('\n'),
    });
    assert.equal(savedViaJsonTab.protocol, 'shadowsocks');
    assert.equal(savedViaJsonTab.host, '203.0.113.20');

    // 3) Save single-line Clash YAML flow node pasted into `line` mode
    const savedViaLineTab = await manager.save({
        name: '香港单行 Flow',
        mode: 'line',
        line: `- {name: HK-Flow-Trojan, type: trojan, server: 203.0.113.21, port: 443, password: line-flow-secret-password, sni: hk.example.com}`,
    });
    assert.equal(savedViaLineTab.protocol, 'trojan');
    assert.equal(savedViaLineTab.host, '203.0.113.21');

    // 4) Batch import full Clash YAML config (deduplicating against existing saved nodes + redacting errors)
    const fullClashProfile = `
port: 7890
socks-port: 7891
allow-lan: false
mode: rule
dns:
  enable: true
  nameserver:
    - 223.5.5.5
proxies:
  - name: Sydney-Dup
    type: vless
    server: 203.0.113.10
    port: 443
    uuid: ${DUMMY_UUID}
    tls: true
    servername: cdn.example.com
    reality-opts:
      public-key: ${DUMMY_PBK}
      short-id: 01234567
  - name: Singapore-Hy2
    type: hy2
    server: 203.0.113.30
    port: 443
    password: batch-hy2-secret-password
    sni: sg.example.com
  - {name: "HK | PipeName", type: socks5, server: 203.0.113.31, port: 1080, username: u, password: batch-socks-secret-password}
  - name: Broken-Node
    type: vless
    server: 203.0.113.32
    port: 99999
    uuid: ${DUMMY_UUID_2}
proxy-groups:
  - name: PROXY
    type: select
    proxies:
      - Singapore-Hy2
rules:
  - MATCH,PROXY
`;

    const batchResult = await manager.batchImport({
        text: fullClashProfile,
        namePrefix: 'YAMLBatch',
        skipDuplicates: true,
    });
    assert.equal(batchResult.imported.length, 2);
    assert.equal(batchResult.imported[0].name, 'Singapore-Hy2');
    assert.equal(batchResult.imported[0].protocol, 'hysteria2');
    assert.equal(batchResult.imported[1].name, 'HK | PipeName');
    assert.equal(batchResult.imported[1].protocol, 'socks');
    assert.equal(batchResult.skippedDuplicates.length, 1);
    assert.equal(batchResult.errors.length, 1);
    assert(!batchResult.errors[0].raw.includes(DUMMY_UUID_2));
    assert(!batchResult.errors[0].error.includes(DUMMY_UUID_2));

    // 5) Batch import single-line flow YAML lines (with 1 malformed flow line) never leaks secrets
    const flowBatch = [
        '- {name: Flow-1, type: socks5, server: 203.0.113.40, port: 1080}',
        '- {name: Flow-Bad, type: ss, password: TOP-SECRET-FLOW-PASS, broken: [1, 2}',
        '- {name: Flow-2, type: http, server: 203.0.113.41, port: 8080}',
    ].join('\n');
    const flowParsed = parseBatchProxyText(flowBatch);
    assert.equal(flowParsed.items.length, 2);
    assert.equal(flowParsed.items[0].name, 'Flow-1');
    assert.equal(flowParsed.items[1].name, 'Flow-2');
    assert.equal(flowParsed.errors.length, 1);
    assert.equal(flowParsed.errors[0].lineNumber, 2);
    assert.equal(flowParsed.errors[0].raw, 'YAML #2');
    assert(!flowParsed.errors[0].raw.includes('TOP-SECRET-FLOW-PASS'));
    assert(!flowParsed.errors[0].error.includes('TOP-SECRET-FLOW-PASS'));

    // 6) Persisted store must contain zero plaintext hosts, passwords, UUIDs, or keys
    const persisted = JSON.stringify(store.get('proxies'));
    for (const secret of [
        DUMMY_UUID,
        DUMMY_PBK,
        '203.0.113.10',
        'yaml-ss-secret-password',
        'line-flow-secret-password',
        'batch-hy2-secret-password',
        'batch-socks-secret-password',
    ]) {
        assert(!persisted.includes(secret));
    }
});

test('frontend proxyEditor detectPasteProxyFormat identifies single-line, URI, Clash YAML, JSON, and multi-node paste', () => {
    const source = readFileSync(
        new URL('../src/utils/proxyEditor.ts', import.meta.url),
        'utf8',
    );
    const exports = {};
    vm.runInNewContext(
        ts.transpileModule(source, {
            compilerOptions: {
                target: ts.ScriptTarget.ES2022,
                module: ts.ModuleKind.CommonJS,
            },
        }).outputText,
        { exports },
    );
    const {
        detectPasteProxyFormat,
        extractSuggestedProxyName,
        formatProxyDisplayName,
    } = exports;

    assert.equal(detectPasteProxyFormat('').kind, 'empty');
    assert.equal(
        detectPasteProxyFormat('socks5://u:p@203.0.113.1:1080').kind,
        'simple',
    );
    assert.equal(
        detectPasteProxyFormat('203.0.113.1:8080:user:pass').kind,
        'simple',
    );
    assert.equal(
        detectPasteProxyFormat(`vless://${DUMMY_UUID}@203.0.113.2:443#Demo-VLESS`).kind,
        'uri',
    );
    assert.equal(
        detectPasteProxyFormat(
            '- name: HK-1\n  type: trojan\n  server: 203.0.113.3\n  port: 443\n  password: pw',
        ).kind,
        'clash-yaml',
    );
    assert.equal(
        detectPasteProxyFormat(
            '{"type":"vless","server":"203.0.113.4","server_port":443,"uuid":"' +
                DUMMY_UUID +
                '"}',
        ).kind,
        'singbox-json',
    );
    assert.equal(
        detectPasteProxyFormat(
            'http://203.0.113.1:8080\nhttp://203.0.113.2:8080',
        ).kind,
        'batch',
    );
    assert.equal(
        detectPasteProxyFormat(
            '- name: A\n  type: http\n  server: 203.0.113.1\n  port: 80\n- name: B\n  type: http\n  server: 203.0.113.2\n  port: 80',
        ).kind,
        'batch',
    );
    assert.equal(
        extractSuggestedProxyName(
            '- name: AutoName\n  type: vless\n  server: 203.0.113.3\n  port: 443',
            'paste',
        ),
        'AutoName',
    );
    const tZh = (zh) => zh;
    const tEn = (_zh, en) => en;
    assert.equal(
        formatProxyDisplayName({ name: '本机直连', isBuiltin: true }, tZh),
        '本机直连',
    );
    assert.equal(
        formatProxyDisplayName({ name: '本机直连', isBuiltin: true }, tEn),
        'Direct (Bypass TUN)',
    );
});
