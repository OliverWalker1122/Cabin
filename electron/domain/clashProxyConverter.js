import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';

const CLASH_SUPPORTED_TYPES = new Set([
    'vless',
    'vmess',
    'trojan',
    'ss',
    'shadowsocks',
    'hysteria2',
    'hy2',
    'tuic',
    'http',
    'https',
    'socks5',
    'socks',
]);

const CLASH_EXCLUSIVE_TYPES = new Set(['ss', 'socks5', 'hy2']);

const CLASH_EXCLUSIVE_KEYS = [
    'reality-opts',
    'client-fingerprint',
    'skip-cert-verify',
    'servername',
    'ws-opts',
    'grpc-opts',
    'h2-opts',
    'http-opts',
    'httpupgrade-opts',
    'ws-path',
    'ws-headers',
    'obfs-password',
    'plugin-opts',
    'alterId',
    'cipher',
    'congestion-controller',
    'udp-relay-mode',
    'reduce-rtt',
    'disable-sni',
    'heartbeat-interval',
    'packet-encoding',
    'dialer-proxy',
    'udp-over-tcp',
    'global-padding',
    'authenticated-length',
    'hop-interval',
    'smux',
];

const TUIC_CONGESTION_CONTROLS = new Set(['bbr', 'cubic', 'new_reno']);
const TUIC_UDP_MODES = new Set(['native', 'quic']);
const SMUX_PROTOCOLS = new Set(['smux', 'yamux', 'h2mux']);
const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TAG_LENGTH = 128;
const MAX_NAME_LENGTH = 80;

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasControlChars(value) {
    return [...value].some((character) => {
        const code = character.charCodeAt(0);
        return code < 32 || code === 127;
    });
}

function stripControlChars(value) {
    return [...value]
        .filter((character) => {
            const code = character.charCodeAt(0);
            return code >= 32 && code !== 127;
        })
        .join('');
}

function assertCleanString(value, message) {
    if (typeof value !== 'string' || hasControlChars(value)) {
        throw new Error(message);
    }
}

function normalizeHost(value) {
    if (typeof value !== 'string') throw new Error('代理服务器地址无效');
    const host = value.trim().replace(/^\[([^\]]+)\]$/, '$1');
    if (isIP(host)) return host;
    if (!host || host.length > 253 || /[\s/@?#:\\]/u.test(host)) {
        throw new Error('代理服务器地址无效');
    }
    const ascii = domainToASCII(host);
    if (
        !ascii ||
        !ascii
            .split('.')
            .every((part) =>
                /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part),
            )
    ) {
        throw new Error('代理服务器地址无效');
    }
    return ascii;
}

function normalizePort(rawPort) {
    if (typeof rawPort === 'string') {
        const trimmed = rawPort.trim();
        if (!/^\d+$/.test(trimmed)) {
            throw new Error('代理端口必须为 1 到 65535 的整数');
        }
        rawPort = Number(trimmed);
    }
    if (!Number.isInteger(rawPort) || rawPort < 1 || rawPort > 65535) {
        throw new Error('代理端口必须为 1 到 65535 的整数');
    }
    return rawPort;
}

function normalizeTagAndName(node) {
    const rawName =
        typeof node.name === 'string' || typeof node.name === 'number'
            ? String(node.name)
            : typeof node.tag === 'string' || typeof node.tag === 'number'
              ? String(node.tag)
              : '';
    const cleaned = stripControlChars(rawName).trim();
    return {
        tag: cleaned.slice(0, MAX_TAG_LENGTH) || 'proxy',
        suggestedName: cleaned.slice(0, MAX_NAME_LENGTH),
    };
}

function isTruthyFlag(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value === 1;
    if (typeof value !== 'string') return false;
    const lower = value.trim().toLowerCase();
    return lower === '1' || lower === 'true' || lower === 'yes';
}

function isFalsyFlag(value) {
    if (typeof value === 'boolean') return !value;
    if (typeof value === 'number') return value === 0;
    if (typeof value !== 'string') return false;
    const lower = value.trim().toLowerCase();
    return lower === '0' || lower === 'false' || lower === 'no';
}

function parseAlpn(raw) {
    if (Array.isArray(raw)) {
        const list = raw
            .map((item) => String(item ?? '').trim())
            .filter(Boolean);
        for (const item of list) {
            if (hasControlChars(item)) throw new Error('ALPN 参数无效');
        }
        return list;
    }
    if (typeof raw !== 'string' || !raw.trim()) return [];
    const list = raw
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    for (const item of list) {
        if (hasControlChars(item)) throw new Error('ALPN 参数无效');
    }
    return list;
}

function normalizeHeaders(rawHeaders, label = '请求头') {
    if (rawHeaders === undefined || rawHeaders === null) return undefined;
    if (!isPlainObject(rawHeaders)) {
        throw new Error(`Clash ${label} 格式无效`);
    }
    const result = {};
    for (const [rawKey, rawVal] of Object.entries(rawHeaders)) {
        const key = String(rawKey).trim();
        if (!key || hasControlChars(key)) {
            throw new Error(`Clash ${label} 键名无效`);
        }
        let val = '';
        if (Array.isArray(rawVal)) {
            const items = rawVal
                .map((item) => String(item ?? '').trim())
                .filter(Boolean);
            val = items.join(', ');
        } else if (rawVal !== undefined && rawVal !== null) {
            val = String(rawVal).trim();
        }
        if (hasControlChars(val)) {
            throw new Error(`Clash ${label} 参数值无效`);
        }
        if (val) result[key] = val;
    }
    return Object.keys(result).length > 0 ? result : undefined;
}

function extractHostValues(raw) {
    if (Array.isArray(raw)) {
        const list = raw
            .map((item) => String(item ?? '').trim())
            .filter(Boolean);
        for (const item of list) {
            assertCleanString(item, 'Clash 传输 Host 参数无效');
        }
        return list;
    }
    if (typeof raw === 'string' && raw.trim()) {
        const list = raw
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean);
        for (const item of list) {
            assertCleanString(item, 'Clash 传输 Host 参数无效');
        }
        return list;
    }
    return [];
}

function extractHeaderHost(headers) {
    if (!isPlainObject(headers)) return [];
    for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() === 'host') {
            return extractHostValues(value);
        }
    }
    return [];
}

function buildClashTransport(node) {
    const rawNetwork = String(node.network ?? 'tcp')
        .trim()
        .toLowerCase();

    if (
        !rawNetwork ||
        rawNetwork === 'tcp' ||
        rawNetwork === 'raw' ||
        rawNetwork === 'none'
    ) {
        return { transport: undefined, transportHost: '' };
    }

    if (rawNetwork === 'ws' || rawNetwork === 'httpupgrade') {
        const wsOpts = isPlainObject(node['ws-opts'])
            ? node['ws-opts']
            : isPlainObject(node['httpupgrade-opts'])
              ? node['httpupgrade-opts']
              : {};
        const isHttpUpgrade =
            rawNetwork === 'httpupgrade' ||
            isTruthyFlag(wsOpts['v2ray-http-upgrade']);

        const rawPath = wsOpts.path ?? node['ws-path'] ?? '';
        const path = typeof rawPath === 'string' ? rawPath : String(rawPath);
        if (path) {
            assertCleanString(
                path,
                isHttpUpgrade
                    ? 'HTTPUpgrade path 参数无效'
                    : 'WebSocket path 参数无效',
            );
        }

        const rawHeaders = wsOpts.headers ?? node['ws-headers'];
        const normalizedHeaders = normalizeHeaders(rawHeaders, '传输请求头');
        const hostCandidates = extractHeaderHost(rawHeaders);
        const explicitHost = extractHostValues(wsOpts.host)[0] || '';
        const primaryHost = explicitHost || hostCandidates[0] || '';

        if (isHttpUpgrade) {
            const otherHeaders = normalizedHeaders
                ? Object.fromEntries(
                      Object.entries(normalizedHeaders).filter(
                          ([key]) => key.toLowerCase() !== 'host',
                      ),
                  )
                : undefined;
            return {
                transport: {
                    type: 'httpupgrade',
                    ...(primaryHost ? { host: primaryHost } : {}),
                    ...(path ? { path } : {}),
                    ...(otherHeaders && Object.keys(otherHeaders).length > 0
                        ? { headers: otherHeaders }
                        : {}),
                },
                transportHost: primaryHost,
            };
        }

        const ws = { type: 'ws' };
        if (path) ws.path = path;
        if (normalizedHeaders) ws.headers = normalizedHeaders;

        const maxEarlyData = wsOpts['max-early-data'] ?? wsOpts.max_early_data;
        if (
            maxEarlyData !== undefined &&
            maxEarlyData !== null &&
            maxEarlyData !== ''
        ) {
            const parsedEd = Number(maxEarlyData);
            if (!Number.isInteger(parsedEd) || parsedEd < 0 || parsedEd > 65535) {
                throw new Error('WebSocket max-early-data 参数无效');
            }
            if (parsedEd > 0) ws.max_early_data = parsedEd;
        }
        const earlyDataHeader = String(
            wsOpts['early-data-header-name'] ??
                wsOpts.early_data_header_name ??
                '',
        ).trim();
        if (earlyDataHeader) {
            assertCleanString(
                earlyDataHeader,
                'WebSocket early-data-header-name 参数无效',
            );
            ws.early_data_header_name = earlyDataHeader;
        }

        return { transport: ws, transportHost: primaryHost };
    }

    if (rawNetwork === 'grpc') {
        const grpcOpts = isPlainObject(node['grpc-opts'])
            ? node['grpc-opts']
            : {};
        const serviceName = String(
            grpcOpts['grpc-service-name'] ??
                grpcOpts.service_name ??
                grpcOpts.serviceName ??
                '',
        ).trim();
        if (serviceName) {
            assertCleanString(serviceName, 'gRPC service-name 参数无效');
        }
        return {
            transport: {
                type: 'grpc',
                ...(serviceName ? { service_name: serviceName } : {}),
            },
            transportHost: '',
        };
    }

    if (rawNetwork === 'h2') {
        const h2Opts = isPlainObject(node['h2-opts']) ? node['h2-opts'] : {};
        const hosts = extractHostValues(h2Opts.host);
        const path = typeof h2Opts.path === 'string' ? h2Opts.path : '';
        if (path) {
            assertCleanString(path, 'HTTP 传输 path 参数无效');
        }
        return {
            transport: {
                type: 'http',
                ...(hosts.length > 0 ? { host: hosts } : {}),
                ...(path ? { path } : {}),
            },
            transportHost: hosts.length === 1 ? hosts[0] : '',
        };
    }

    if (rawNetwork === 'http') {
        const httpOpts = isPlainObject(node['http-opts'])
            ? node['http-opts']
            : {};
        const method = String(httpOpts.method ?? '').trim();
        if (method) {
            assertCleanString(method, 'HTTP 传输 method 参数无效');
        }
        let path = '';
        if (Array.isArray(httpOpts.path)) {
            path = String(httpOpts.path.find((item) => String(item ?? '').trim()) ?? '');
        } else if (typeof httpOpts.path === 'string') {
            path = httpOpts.path;
        }
        if (path) {
            assertCleanString(path, 'HTTP 传输 path 参数无效');
        }
        const hosts = extractHeaderHost(httpOpts.headers);
        const normalizedHeaders = normalizeHeaders(httpOpts.headers, 'HTTP 传输请求头');
        const otherHeaders = normalizedHeaders
            ? Object.fromEntries(
                  Object.entries(normalizedHeaders).filter(
                      ([key]) => key.toLowerCase() !== 'host',
                  ),
              )
            : undefined;
        return {
            transport: {
                type: 'http',
                ...(hosts.length > 0 ? { host: hosts } : {}),
                ...(path ? { path } : {}),
                ...(method ? { method } : {}),
                ...(otherHeaders && Object.keys(otherHeaders).length > 0
                    ? { headers: otherHeaders }
                    : {}),
            },
            transportHost: hosts.length === 1 ? hosts[0] : '',
        };
    }

    throw new Error('当前 sing-box 核心不支持此 Clash 传输协议类型');
}

function buildClashTls(
    node,
    host,
    {
        defaultEnabled = false,
        forceEnabled = false,
        defaultAlpn = [],
        fallbackServerName = '',
        allowReality = false,
        allowDisableSni = false,
    } = {},
) {
    const rawReality = node['reality-opts'];
    if (rawReality !== undefined && rawReality !== null && !isPlainObject(rawReality)) {
        throw new Error('Clash reality-opts 配置格式无效');
    }
    const hasReality = isPlainObject(rawReality);
    if (hasReality && !allowReality) {
        throw new Error('此代理协议不支持 Reality TLS 配置');
    }

    let enabled = forceEnabled;
    if (!forceEnabled) {
        if (typeof node.tls === 'boolean') {
            enabled = node.tls || hasReality;
        } else if (isPlainObject(node.tls)) {
            enabled = isTruthyFlag(node.tls.enabled) || hasReality;
        } else if (typeof node.tls === 'string' && node.tls.trim()) {
            enabled = isTruthyFlag(node.tls)
                ? true
                : isFalsyFlag(node.tls)
                  ? hasReality
                  : defaultEnabled || hasReality;
        } else {
            enabled = defaultEnabled || hasReality;
        }
    }

    if (!enabled) return undefined;

    const explicitSni = String(
        node.servername ?? node.sni ?? node['server-name'] ?? '',
    ).trim();
    if (explicitSni) {
        assertCleanString(explicitSni, 'TLS SNI 参数无效');
    }

    const fallbackHost =
        fallbackServerName && !isIP(fallbackServerName)
            ? fallbackServerName
            : !isIP(host)
              ? host
              : '';
    const serverName = explicitSni || fallbackHost;

    const parsedAlpn = parseAlpn(node.alpn);
    const alpn = parsedAlpn.length > 0 ? parsedAlpn : defaultAlpn;
    const insecure = isTruthyFlag(
        node['skip-cert-verify'] ?? node.insecure ?? node.allowInsecure,
    );
    const disableSni =
        allowDisableSni && isTruthyFlag(node['disable-sni'] ?? node.disable_sni);

    // In Clash/Mihomo, `client-fingerprint` is the uTLS fingerprint (whereas `fingerprint` is TLS cert pin).
    const clientFp = String(node['client-fingerprint'] ?? '').trim();
    if (clientFp) {
        assertCleanString(clientFp, 'uTLS client-fingerprint 参数无效');
    }

    let reality;
    let utls;
    if (hasReality) {
        const publicKey = String(
            rawReality['public-key'] ?? rawReality.public_key ?? '',
        ).trim();
        const shortId = String(
            rawReality['short-id'] ?? rawReality.short_id ?? '',
        ).trim();
        if (!publicKey || hasControlChars(publicKey)) {
            throw new Error('Clash Reality 配置缺少有效的公钥 (public-key)');
        }
        assertCleanString(shortId, 'Clash Reality Short ID 参数无效');
        const utlsFp =
            clientFp && clientFp.toLowerCase() !== 'none' ? clientFp : 'chrome';
        utls = { enabled: true, fingerprint: utlsFp };
        reality = {
            enabled: true,
            public_key: publicKey,
            ...(shortId ? { short_id: shortId } : {}),
        };
    } else if (clientFp && clientFp.toLowerCase() !== 'none') {
        utls = { enabled: true, fingerprint: clientFp };
    }

    return {
        enabled: true,
        ...(serverName ? { server_name: serverName } : {}),
        ...(alpn.length > 0 ? { alpn } : {}),
        ...(insecure ? { insecure: true } : {}),
        ...(disableSni ? { disable_sni: true } : {}),
        ...(utls ? { utls } : {}),
        ...(reality ? { reality } : {}),
    };
}

function buildClashMultiplex(node) {
    const smux = node.smux;
    if (smux === undefined || smux === null) return undefined;
    if (!isPlainObject(smux)) {
        throw new Error('Clash smux 配置格式无效');
    }
    if (!isTruthyFlag(smux.enabled)) return undefined;

    const protocol = String(smux.protocol || 'h2mux')
        .trim()
        .toLowerCase();
    if (!SMUX_PROTOCOLS.has(protocol)) {
        throw new Error('Clash smux protocol 参数无效');
    }
    const multiplex = { enabled: true, protocol };
    const intFields = [
        ['max-connections', 'max_connections'],
        ['min-streams', 'min_streams'],
        ['max-streams', 'max_streams'],
    ];
    for (const [clashKey, sbKey] of intFields) {
        const raw = smux[clashKey] ?? smux[sbKey];
        if (raw !== undefined && raw !== null && raw !== '') {
            const parsed = Number(raw);
            if (!Number.isInteger(parsed) || parsed < 0) {
                throw new Error(`Clash smux ${clashKey} 参数无效`);
            }
            if (parsed > 0) multiplex[sbKey] = parsed;
        }
    }
    if (isTruthyFlag(smux.padding)) {
        multiplex.padding = true;
    }
    return multiplex;
}

function parseBandwidthMbps(raw, fieldName) {
    if (raw === undefined || raw === null || raw === '') return undefined;
    if (typeof raw === 'number') {
        if (!Number.isFinite(raw) || raw <= 0) {
            throw new Error(`Hysteria2 ${fieldName} 带宽参数无效`);
        }
        return Math.max(1, Math.round(raw));
    }
    if (typeof raw !== 'string') {
        throw new Error(`Hysteria2 ${fieldName} 带宽参数无效`);
    }
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*([a-z]*)$/i);
    if (!match) {
        throw new Error(`Hysteria2 ${fieldName} 带宽参数无效`);
    }
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error(`Hysteria2 ${fieldName} 带宽参数无效`);
    }
    let mbps = amount;
    if (unit === '' || unit === 'mbps' || unit === 'm') mbps = amount;
    else if (unit === 'gbps' || unit === 'g') mbps = amount * 1000;
    else if (unit === 'kbps' || unit === 'k') mbps = amount / 1000;
    else if (unit === 'bps' || unit === 'b') mbps = amount / 1_000_000;
    else throw new Error(`Hysteria2 ${fieldName} 带宽单位不受支持`);
    return Math.max(1, Math.round(mbps));
}

function parseHysteria2Ports(raw) {
    if (raw === undefined || raw === null || raw === '') return undefined;
    const tokens = Array.isArray(raw)
        ? raw.map((item) => String(item ?? '').trim()).filter(Boolean)
        : String(raw)
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean);
    if (tokens.length === 0) return undefined;
    const ranges = [];
    for (const token of tokens) {
        const rangeMatch = token.match(/^(\d+)[-:/](\d+)$/);
        if (rangeMatch) {
            const start = normalizePort(Number(rangeMatch[1]));
            const end = normalizePort(Number(rangeMatch[2]));
            if (start > end) {
                throw new Error('Hysteria2 端口跳跃范围无效');
            }
            ranges.push(`${start}:${end}`);
            continue;
        }
        if (/^\d+$/.test(token)) {
            const single = normalizePort(Number(token));
            ranges.push(`${single}:${single}`);
            continue;
        }
        throw new Error('Hysteria2 端口跳跃范围无效');
    }
    return ranges;
}

function formatDurationSecondsOrMs(raw, fieldName, defaultUnit = 's') {
    if (raw === undefined || raw === null || raw === '') return undefined;
    if (typeof raw === 'number') {
        if (!Number.isFinite(raw) || raw <= 0) {
            throw new Error(`Clash ${fieldName} 参数无效`);
        }
        return `${Math.round(raw)}${defaultUnit}`;
    }
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed) return undefined;
        if (/^\d+$/.test(trimmed)) {
            const num = Number(trimmed);
            if (num <= 0) throw new Error(`Clash ${fieldName} 参数无效`);
            return `${num}${defaultUnit}`;
        }
        if (/^\d+(?:ms|s|m|h)$/i.test(trimmed)) {
            return trimmed.toLowerCase();
        }
    }
    throw new Error(`Clash ${fieldName} 参数无效`);
}

function buildShadowsocksPlugin(node) {
    const rawPlugin = String(node.plugin ?? '').trim();
    if (!rawPlugin) return {};
    assertCleanString(rawPlugin, 'Shadowsocks plugin 参数无效');

    const lowerPlugin = rawPlugin.toLowerCase();
    if (lowerPlugin === 'shadow-tls') {
        throw new Error(
            'Shadowsocks shadow-tls 插件需改用 sing-box detour 出站配置，暂不支持直接转换',
        );
    }

    const mappedPlugin = lowerPlugin === 'obfs' ? 'obfs-local' : rawPlugin;
    const rawOpts = node['plugin-opts'] ?? node.plugin_opts;
    if (rawOpts === undefined || rawOpts === null || rawOpts === '') {
        return { plugin: mappedPlugin };
    }
    if (typeof rawOpts === 'string') {
        assertCleanString(rawOpts, 'Shadowsocks plugin-opts 参数无效');
        return { plugin: mappedPlugin, plugin_opts: rawOpts.trim() };
    }
    if (!isPlainObject(rawOpts)) {
        throw new Error('Shadowsocks plugin-opts 参数格式无效');
    }

    const parts = [];
    if (mappedPlugin === 'obfs-local') {
        const mode = String(rawOpts.mode ?? '').trim();
        const obfsHost = String(rawOpts.host ?? '').trim();
        if (mode) {
            assertCleanString(mode, 'Shadowsocks obfs mode 参数无效');
            parts.push(`obfs=${mode}`);
        }
        if (obfsHost) {
            assertCleanString(obfsHost, 'Shadowsocks obfs host 参数无效');
            parts.push(`obfs-host=${obfsHost}`);
        }
    } else if (mappedPlugin === 'v2ray-plugin') {
        const mode = String(rawOpts.mode ?? '').trim();
        if (mode) {
            assertCleanString(mode, 'v2ray-plugin mode 参数无效');
            parts.push(`mode=${mode}`);
        }
        if (isTruthyFlag(rawOpts.tls)) parts.push('tls');
        const pluginHost = String(rawOpts.host ?? '').trim();
        if (pluginHost) {
            assertCleanString(pluginHost, 'v2ray-plugin host 参数无效');
            parts.push(`host=${pluginHost}`);
        }
        const pluginPath = String(rawOpts.path ?? '').trim();
        if (pluginPath) {
            assertCleanString(pluginPath, 'v2ray-plugin path 参数无效');
            parts.push(`path=${pluginPath}`);
        }
        if (isFalsyFlag(rawOpts.mux)) parts.push('mux=0');
        if (isTruthyFlag(rawOpts['skip-cert-verify'])) {
            parts.push('skip-cert-verify=true');
        }
    } else {
        for (const [key, value] of Object.entries(rawOpts)) {
            if (value === undefined || value === null || value === false) continue;
            assertCleanString(key, 'Shadowsocks plugin-opts 键名无效');
            if (value === true) {
                parts.push(key);
            } else {
                const strVal = String(value).trim();
                assertCleanString(strVal, 'Shadowsocks plugin-opts 参数值无效');
                if (strVal) parts.push(`${key}=${strVal}`);
            }
        }
    }

    return {
        plugin: mappedPlugin,
        ...(parts.length > 0 ? { plugin_opts: parts.join(';') } : {}),
    };
}

function resolvePacketEncoding(node) {
    const raw = String(
        node['packet-encoding'] ?? node.packet_encoding ?? '',
    ).trim();
    if (raw) {
        assertCleanString(raw, 'Clash packet-encoding 参数无效');
        return raw;
    }
    if (isTruthyFlag(node.xudp)) {
        return 'xudp';
    }
    return '';
}

function resolveTcpOnlyNetwork(node) {
    return isFalsyFlag(node.udp) ? { network: 'tcp' } : {};
}

/**
 * Detects whether a parsed JSON object is a Clash / Mihomo proxy node definition
 * rather than a native sing-box outbound.
 */
export function isClashProxyObject(value) {
    if (!isPlainObject(value) || typeof value.type !== 'string') {
        return false;
    }
    // Native sing-box outbounds use `server_port`; never hijack them as Clash.
    if ('server_port' in value) {
        return false;
    }
    const type = value.type.trim().toLowerCase();
    if (type === 'direct') {
        return false;
    }
    if (CLASH_EXCLUSIVE_TYPES.has(type)) {
        return true;
    }
    if ('port' in value) {
        return true;
    }
    if (typeof value.tls === 'boolean') {
        return true;
    }
    return CLASH_EXCLUSIVE_KEYS.some((key) => key in value);
}

/**
 * Converts a Clash / Mihomo proxy node object into a canonical sing-box 1.14+ outbound.
 * Fails closed on `direct`, `dialer-proxy`, unsupported transports, or unsupported TLS combinations.
 * Never echoes credentials, UUIDs, passwords, or keys in error messages.
 */
export function convertClashProxyToOutbound(node) {
    if (!isPlainObject(node) || typeof node.type !== 'string') {
        throw new Error('Clash 代理节点格式无效');
    }

    const rawType = node.type.trim().toLowerCase();
    if (rawType === 'direct') {
        throw new Error('内置代理不允许 direct 出口，避免代理故障时直连');
    }
    if (!CLASH_SUPPORTED_TYPES.has(rawType)) {
        throw new Error('暂不支持自动转换此 Clash 代理协议类型');
    }

    const dialerProxy = String(node['dialer-proxy'] ?? '').trim();
    if (dialerProxy) {
        throw new Error(
            '暂不支持自动转换包含 dialer-proxy 的链式 Clash 节点，请改用 sing-box detour 配置',
        );
    }

    const { tag, suggestedName } = normalizeTagAndName(node);
    const host = normalizeHost(node.server);
    const port = normalizePort(node.port);

    if (rawType === 'vless') {
        const uuid = String(node.uuid ?? '').trim();
        if (!uuid || hasControlChars(uuid)) {
            throw new Error('Clash VLESS 节点缺少有效的 UUID');
        }
        const encryption = String(node.encryption ?? '').trim().toLowerCase();
        if (encryption && encryption !== 'none') {
            throw new Error('Clash VLESS 节点包含当前不支持的 encryption 配置');
        }
        let flow = String(node.flow ?? '').trim();
        if (flow) {
            assertCleanString(flow, 'Clash VLESS flow 参数无效');
            if (flow.toLowerCase() === 'none') {
                flow = '';
            } else if (flow === 'xtls-rprx-vision-udp443') {
                flow = 'xtls-rprx-vision';
            }
        }
        const { transport, transportHost } = buildClashTransport(node);
        const tls = buildClashTls(node, host, {
            defaultEnabled: false,
            fallbackServerName: transportHost,
            allowReality: true,
        });
        const packetEncoding = resolvePacketEncoding(node);
        const multiplex = buildClashMultiplex(node);

        return {
            outbound: {
                type: 'vless',
                tag,
                server: host,
                server_port: port,
                uuid,
                ...(flow ? { flow } : {}),
                ...(packetEncoding ? { packet_encoding: packetEncoding } : {}),
                ...resolveTcpOnlyNetwork(node),
                ...(tls ? { tls } : {}),
                ...(transport ? { transport } : {}),
                ...(multiplex ? { multiplex } : {}),
            },
            suggestedName,
        };
    }

    if (rawType === 'vmess') {
        const uuid = String(node.uuid ?? '').trim();
        if (!uuid || hasControlChars(uuid)) {
            throw new Error('Clash VMess 节点缺少有效的 UUID');
        }
        const security = String(node.cipher || node.security || 'auto').trim();
        assertCleanString(security, 'Clash VMess 加密方式参数无效');

        let alterId = 0;
        const rawAlterId = node.alterId ?? node.alter_id;
        if (rawAlterId !== undefined && rawAlterId !== null && rawAlterId !== '') {
            const parsedAid = Number(rawAlterId);
            if (
                !Number.isInteger(parsedAid) ||
                parsedAid < 0 ||
                parsedAid > 65535
            ) {
                throw new Error('Clash VMess alterId 参数无效');
            }
            alterId = parsedAid;
        }

        const { transport, transportHost } = buildClashTransport(node);
        const tls = buildClashTls(node, host, {
            defaultEnabled: false,
            fallbackServerName: transportHost,
            allowReality: false,
        });
        const packetEncoding = resolvePacketEncoding(node);
        const multiplex = buildClashMultiplex(node);

        return {
            outbound: {
                type: 'vmess',
                tag,
                server: host,
                server_port: port,
                uuid,
                security,
                alter_id: alterId,
                ...(isTruthyFlag(node['global-padding'])
                    ? { global_padding: true }
                    : {}),
                ...(isTruthyFlag(node['authenticated-length'])
                    ? { authenticated_length: true }
                    : {}),
                ...(packetEncoding ? { packet_encoding: packetEncoding } : {}),
                ...resolveTcpOnlyNetwork(node),
                ...(tls ? { tls } : {}),
                ...(transport ? { transport } : {}),
                ...(multiplex ? { multiplex } : {}),
            },
            suggestedName,
        };
    }

    if (rawType === 'trojan') {
        const password = String(node.password ?? '');
        if (!password || hasControlChars(password)) {
            throw new Error('Clash Trojan 节点缺少有效的密码');
        }
        const { transport, transportHost } = buildClashTransport(node);
        const tls = buildClashTls(node, host, {
            defaultEnabled: true,
            fallbackServerName: transportHost,
            allowReality: true,
        });
        const multiplex = buildClashMultiplex(node);

        return {
            outbound: {
                type: 'trojan',
                tag,
                server: host,
                server_port: port,
                password,
                ...resolveTcpOnlyNetwork(node),
                ...(tls ? { tls } : {}),
                ...(transport ? { transport } : {}),
                ...(multiplex ? { multiplex } : {}),
            },
            suggestedName,
        };
    }

    if (rawType === 'ss' || rawType === 'shadowsocks') {
        const method = String(node.cipher ?? node.method ?? '').trim();
        if (!method || hasControlChars(method)) {
            throw new Error('Clash Shadowsocks 节点缺少有效的加密方式');
        }
        const password = String(node.password ?? '');
        if (!password || hasControlChars(password)) {
            throw new Error('Clash Shadowsocks 节点缺少有效的密码');
        }
        const pluginFields = buildShadowsocksPlugin(node);
        const multiplex = buildClashMultiplex(node);

        return {
            outbound: {
                type: 'shadowsocks',
                tag,
                server: host,
                server_port: port,
                method,
                password,
                ...pluginFields,
                ...(isTruthyFlag(node['udp-over-tcp'])
                    ? { udp_over_tcp: true }
                    : {}),
                ...resolveTcpOnlyNetwork(node),
                ...(multiplex ? { multiplex } : {}),
            },
            suggestedName,
        };
    }

    if (rawType === 'hysteria2' || rawType === 'hy2') {
        const password = String(node.password ?? node.auth ?? '');
        if (!password || hasControlChars(password)) {
            throw new Error('Clash Hysteria2 节点缺少有效的密码');
        }
        const upMbps = parseBandwidthMbps(node.up, 'up');
        const downMbps = parseBandwidthMbps(node.down, 'down');
        const serverPorts = parseHysteria2Ports(node.ports);
        const hopInterval = formatDurationSecondsOrMs(
            node['hop-interval'] ?? node.hop_interval,
            'hop-interval',
            's',
        );

        let obfsConfig;
        if (isPlainObject(node.obfs)) {
            const obfsType = String(node.obfs.type ?? '').trim().toLowerCase();
            const obfsPass = String(node.obfs.password ?? '');
            if (obfsType && obfsType !== 'none') {
                if (obfsType !== 'salamander') {
                    throw new Error('Hysteria2 仅支持 salamander 混淆方式');
                }
                if (!obfsPass || hasControlChars(obfsPass)) {
                    throw new Error(
                        'Hysteria2 salamander 混淆缺少有效的 obfs-password',
                    );
                }
                obfsConfig = { type: 'salamander', password: obfsPass };
            }
        } else {
            const obfs = String(node.obfs ?? '').trim().toLowerCase();
            const obfsPassword = String(
                node['obfs-password'] ?? node.obfs_password ?? '',
            );
            if (obfs && obfs !== 'none') {
                if (obfs !== 'salamander') {
                    throw new Error('Hysteria2 仅支持 salamander 混淆方式');
                }
                if (!obfsPassword || hasControlChars(obfsPassword)) {
                    throw new Error(
                        'Hysteria2 salamander 混淆缺少有效的 obfs-password',
                    );
                }
                obfsConfig = { type: 'salamander', password: obfsPassword };
            }
        }

        const tls = buildClashTls(node, host, {
            forceEnabled: true,
            allowReality: false,
        });

        return {
            outbound: {
                type: 'hysteria2',
                tag,
                server: host,
                server_port: port,
                ...(serverPorts ? { server_ports: serverPorts } : {}),
                ...(hopInterval ? { hop_interval: hopInterval } : {}),
                ...(upMbps ? { up_mbps: upMbps } : {}),
                ...(downMbps ? { down_mbps: downMbps } : {}),
                password,
                ...(obfsConfig ? { obfs: obfsConfig } : {}),
                tls,
            },
            suggestedName,
        };
    }

    if (rawType === 'tuic') {
        if (
            node.version !== undefined &&
            node.version !== null &&
            String(node.version).trim() !== '' &&
            String(node.version).trim() !== '5'
        ) {
            throw new Error(
                '当前 sing-box 核心仅支持 TUIC v5（需要有效的 uuid），不支持旧版协议',
            );
        }
        const uuid = String(node.uuid ?? '').trim();
        if (!uuid) {
            if (node.token) {
                throw new Error(
                    '当前 sing-box 核心仅支持 TUIC v5（需要有效的 uuid），不支持旧版 token',
                );
            }
            throw new Error('Clash TUIC 节点缺少有效的 UUID');
        }
        if (!UUID_PATTERN.test(uuid)) {
            throw new Error('Clash TUIC 节点 UUID 格式无效');
        }
        const password = String(node.password ?? '');
        assertCleanString(password, 'Clash TUIC 密码格式无效');

        const congestionControl = String(
            node['congestion-controller'] ??
                node.congestion_control ??
                'bbr',
        )
            .trim()
            .toLowerCase();
        if (!TUIC_CONGESTION_CONTROLS.has(congestionControl)) {
            throw new Error('Clash TUIC congestion-controller 参数无效');
        }
        const udpRelayMode = String(
            node['udp-relay-mode'] ?? node.udp_relay_mode ?? 'native',
        )
            .trim()
            .toLowerCase();
        if (!TUIC_UDP_MODES.has(udpRelayMode)) {
            throw new Error('Clash TUIC udp-relay-mode 参数无效');
        }
        const zeroRtt = isTruthyFlag(
            node['reduce-rtt'] ?? node['zero-rtt-handshake'] ?? node.zero_rtt_handshake,
        );
        const heartbeat = formatDurationSecondsOrMs(
            node['heartbeat-interval'] ?? node.heartbeat,
            'heartbeat-interval',
            'ms',
        );
        const tls = buildClashTls(node, host, {
            forceEnabled: true,
            defaultAlpn: ['h3'],
            allowReality: false,
            allowDisableSni: true,
        });

        return {
            outbound: {
                type: 'tuic',
                tag,
                server: host,
                server_port: port,
                uuid,
                ...(password ? { password } : {}),
                congestion_control: congestionControl,
                udp_relay_mode: udpRelayMode,
                ...(zeroRtt ? { zero_rtt_handshake: true } : {}),
                ...(heartbeat ? { heartbeat } : {}),
                tls,
            },
            suggestedName,
        };
    }

    if (rawType === 'http' || rawType === 'https') {
        const username = String(node.username ?? '');
        const password = String(node.password ?? '');
        assertCleanString(username, '代理认证信息无效');
        assertCleanString(password, '代理认证信息无效');
        if (password && !username) {
            throw new Error('填写密码时也需要填写用户名');
        }
        if (username.includes(':')) {
            throw new Error('HTTP 用户名不能包含冒号');
        }
        const headers = normalizeHeaders(node.headers, 'HTTP 请求头');
        const tls = buildClashTls(node, host, {
            defaultEnabled: rawType === 'https',
            allowReality: false,
        });

        return {
            outbound: {
                type: 'http',
                tag,
                server: host,
                server_port: port,
                ...(username ? { username, password } : {}),
                ...(headers ? { headers } : {}),
                ...(tls ? { tls } : {}),
            },
            suggestedName,
        };
    }

    // socks5 / socks
    if (
        isTruthyFlag(node.tls) ||
        (isPlainObject(node.tls) && isTruthyFlag(node.tls.enabled))
    ) {
        throw new Error('sing-box 的 SOCKS5 出口不支持启用 TLS');
    }
    const username = String(node.username ?? '');
    const password = String(node.password ?? '');
    assertCleanString(username, '代理认证信息无效');
    assertCleanString(password, '代理认证信息无效');
    if (password && !username) {
        throw new Error('填写密码时也需要填写用户名');
    }
    if (
        Buffer.byteLength(username) > 255 ||
        Buffer.byteLength(password) > 255
    ) {
        throw new Error('SOCKS5 用户名和密码均不能超过 255 字节');
    }

    return {
        outbound: {
            type: 'socks',
            tag,
            server: host,
            server_port: port,
            version: '5',
            ...(username ? { username, password } : {}),
            ...resolveTcpOnlyNetwork(node),
        },
        suggestedName,
    };
}
