import type { ManagedProxy, ProxyEditorState, ProxyIpVersion } from '../types';

export const PROXY_JSON_EXAMPLE = JSON.stringify(
    {
        type: 'vless',
        tag: 'my-vless',
        server: 'proxy.example.com',
        server_port: 443,
        uuid: '00000000-0000-4000-8000-000000000000',
        tls: { enabled: true, server_name: 'proxy.example.com' },
    },
    null,
    2,
);

export const PROXY_YAML_EXAMPLE = [
    '- name: my-vless',
    '  type: vless',
    '  server: proxy.example.com',
    '  port: 443',
    '  uuid: 00000000-0000-4000-8000-000000000000',
    '  network: tcp',
    '  tls: true',
    '  udp: true',
    '  flow: xtls-rprx-vision',
    '  servername: proxy.example.com',
    '  client-fingerprint: chrome',
    '  reality-opts:',
    '    public-key: AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    '    short-id: ""',
].join('\n');

export const PROXY_PASTE_PLACEHOLDER = [
    '# 支持直接粘贴以下任意格式（自动识别）：',
    '# 1) 代理链接：socks5://user:pass@host:port 或 host:port:user:pass',
    '# 2) 分享链接：vless://...  vmess://...  trojan://...  ss://...  hy2://...  tuic://...',
    '# 3) Clash YAML 节点（块格式或单行 - {name: ..., type: ...}）',
    '# 4) sing-box 出口 JSON 对象或配置片段',
].join('\n');

export const PROXY_PASTE_PLACEHOLDER_EN = [
    '# Paste any supported format (auto-detected):',
    '# 1) Proxy line: socks5://user:pass@host:port or host:port:user:pass',
    '# 2) Share URI: vless://...  vmess://...  trojan://...  ss://...  hy2://...  tuic://...',
    '# 3) Clash YAML node (block YAML or single-line - {name: ..., type: ...})',
    '# 4) sing-box outbound JSON object or config snippet',
].join('\n');

export type PasteFormatKind =
    | 'empty'
    | 'simple'
    | 'uri'
    | 'clash-yaml'
    | 'clash-json'
    | 'singbox-json'
    | 'batch'
    | 'unknown';

export interface PasteFormatDetection {
    kind: PasteFormatKind;
    protocol?: string;
    count?: number;
}

const MAX_SUGGESTED_NAME_LENGTH = 80;

const PROTOCOL_DISPLAY_NAMES: Record<string, string> = {
    http: 'HTTP',
    https: 'HTTPS',
    socks: 'SOCKS5',
    socks5: 'SOCKS5',
    socks5h: 'SOCKS5',
    vless: 'VLESS',
    vmess: 'VMess',
    trojan: 'Trojan',
    ss: 'Shadowsocks',
    shadowsocks: 'Shadowsocks',
    hy2: 'Hysteria2',
    hysteria2: 'Hysteria2',
    tuic: 'TUIC',
    wireguard: 'WireGuard',
};

function formatDetectedProtocol(raw: unknown): string {
    const lower = String(raw || '')
        .trim()
        .toLowerCase();
    return PROTOCOL_DISPLAY_NAMES[lower] || (lower ? lower.toUpperCase() : '');
}

function sanitizeSuggestedName(raw: unknown): string {
    if (typeof raw !== 'string' && typeof raw !== 'number') return '';
    return [...String(raw)]
        .filter((ch) => {
            const code = ch.charCodeAt(0);
            return code >= 32 && code !== 127;
        })
        .join('')
        .trim()
        .slice(0, MAX_SUGGESTED_NAME_LENGTH);
}

function unquoteYamlScalar(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('"')) {
        let out = '';
        let escaped = false;
        for (let i = 1; i < trimmed.length; i += 1) {
            const ch = trimmed[i];
            if (escaped) {
                if (ch === '"' || ch === '\\' || ch === '/') out += ch;
                else if (ch === 't') out += ' ';
                else out += ch;
                escaped = false;
            } else if (ch === '\\') {
                escaped = true;
            } else if (ch === '"') {
                return out;
            } else {
                out += ch;
            }
        }
        return out;
    }
    if (trimmed.startsWith("'")) {
        let out = '';
        for (let i = 1; i < trimmed.length; i += 1) {
            if (trimmed[i] === "'") {
                if (trimmed[i + 1] === "'") {
                    out += "'";
                    i += 1;
                } else {
                    return out;
                }
            } else {
                out += trimmed[i];
            }
        }
        return out;
    }
    let end = trimmed.length;
    for (let i = 0; i < trimmed.length; i += 1) {
        if (
            trimmed[i] === '#' &&
            i > 0 &&
            (trimmed[i - 1] === ' ' || trimmed[i - 1] === '\t')
        ) {
            end = i;
            break;
        }
    }
    return trimmed.slice(0, end).trim();
}

function extractNameFromObject(value: unknown): string {
    if (Array.isArray(value)) {
        return value.length === 1 ? extractNameFromObject(value[0]) : '';
    }
    if (!value || typeof value !== 'object') return '';
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.proxies)) {
        return record.proxies.length === 1
            ? extractNameFromObject(record.proxies[0])
            : '';
    }
    if (Array.isArray(record.outbounds)) {
        return record.outbounds.length === 1
            ? extractNameFromObject(record.outbounds[0])
            : '';
    }
    const directName = sanitizeSuggestedName(record.name);
    if (directName) return directName;
    const tag = sanitizeSuggestedName(record.tag);
    return tag && tag !== 'proxy' ? tag : '';
}

function extractNameFromYamlText(text: string): string {
    const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const proxiesMatch = normalized.match(/(?:^|\n)proxies\s*:\s*(?:\n|$)/);
    const scope =
        proxiesMatch && proxiesMatch.index !== undefined
            ? normalized.slice(proxiesMatch.index + proxiesMatch[0].length)
            : normalized;

    const flowMatch = scope.match(
        /[{,]\s*["']?name["']?\s*:\s*("(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,}\n]+)/,
    );
    if (flowMatch?.[1]) {
        const candidate = sanitizeSuggestedName(unquoteYamlScalar(flowMatch[1]));
        if (candidate) return candidate;
    }

    const blockMatch = scope.match(
        /(?:^|\n)[ \t]*(?:-[ \t]+)?["']?name["']?[ \t]*:[ \t]*([^\n]+)/,
    );
    if (blockMatch?.[1]) {
        const candidate = sanitizeSuggestedName(unquoteYamlScalar(blockMatch[1]));
        if (candidate) return candidate;
    }

    return '';
}

function extractSingleLineUriName(trimmed: string): string {
    if (/^vmess:\/\//i.test(trimmed)) {
        try {
            const payload = trimmed.slice('vmess://'.length).trim();
            const padded = payload
                .replace(/-/g, '+')
                .replace(/_/g, '/')
                .padEnd(Math.ceil(payload.length / 4) * 4, '=');
            const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
            const parsed = JSON.parse(new TextDecoder().decode(bytes));
            return sanitizeSuggestedName(parsed?.ps);
        } catch {
            return '';
        }
    }
    if (/^(?:vless|trojan|ss|hy2|hysteria2|tuic):\/\//i.test(trimmed)) {
        const hashIdx = trimmed.indexOf('#');
        if (hashIdx >= 0 && hashIdx + 1 < trimmed.length) {
            const rawRemark = trimmed.slice(hashIdx + 1);
            try {
                return sanitizeSuggestedName(decodeURIComponent(rawRemark));
            } catch {
                return sanitizeSuggestedName(rawRemark);
            }
        }
    }
    return '';
}

function countYamlProxyEntries(text: string): number {
    const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const lines = normalized.split('\n');
    let scopeLines = lines;
    const proxiesIdx = lines.findIndex((line) =>
        /^proxies\s*:\s*(?:#.*)?$/.test(line),
    );
    if (proxiesIdx >= 0) {
        const collected: string[] = [];
        for (let i = proxiesIdx + 1; i < lines.length; i += 1) {
            const line = lines[i];
            if (
                line.trim() &&
                !line.trim().startsWith('#') &&
                !line.startsWith(' ') &&
                !line.startsWith('-')
            ) {
                break;
            }
            collected.push(line);
        }
        scopeLines = collected;
    }
    const contentLines = scopeLines.filter(
        (line) => line.trim() && !line.trim().startsWith('#'),
    );
    if (contentLines.length === 0) return 0;

    // Count items at the shallowest dash indent in scope
    const dashIndents = contentLines
        .filter((line) => /^\s*-(?:\s|$)/.test(line))
        .map((line) => line.length - line.trimStart().length);
    if (dashIndents.length === 0) return 0;
    const minDashIndent = Math.min(...dashIndents);
    return contentLines.filter((line) => {
        const indent = line.length - line.trimStart().length;
        return indent === minDashIndent && /^\s*-(?:\s|$)/.test(line);
    }).length;
}

function extractYamlType(text: string): string {
    const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const flowMatch = normalized.match(
        /[{,]\s*["']?type["']?\s*:\s*["']?([a-z0-9_-]+)["']?/i,
    );
    if (flowMatch?.[1]) return formatDetectedProtocol(flowMatch[1]);
    const blockMatch = normalized.match(
        /(?:^|\n)[ \t]*(?:-[ \t]+)?["']?type["']?[ \t]*:[ \t]*["']?([a-z0-9_-]+)["']?/i,
    );
    return blockMatch?.[1] ? formatDetectedProtocol(blockMatch[1]) : '';
}

function isSimpleProxyLine(line: string): string {
    const scheme = line.match(/^(https?|socks5h?|socks):\/\//i);
    if (scheme) return formatDetectedProtocol(scheme[1]);
    if (
        !line.includes('://') &&
        !line.includes(' ') &&
        /^(?:\[[^\]]+\]|[a-z0-9.-]+):\d{1,5}(?::.*)?$/i.test(line)
    ) {
        return 'HTTP';
    }
    return '';
}

/**
 * Lightweight client-side detector providing instant format feedback inside the
 * unified Paste Config textarea (including multi-node detection for Batch Import).
 */
export function detectPasteProxyFormat(text: string): PasteFormatDetection {
    const trimmed = text.replace(/^\uFEFF/, '').trim();
    if (!trimmed) return { kind: 'empty' };

    const lines = trimmed
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#') && !line.startsWith('//'));
    if (lines.length === 0) return { kind: 'empty' };

    // 1) JSON object / array / NDJSON
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        if (trimmed.length <= 65536) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) {
                    if (parsed.length > 1) {
                        return { kind: 'batch', count: parsed.length };
                    }
                    const single = parsed[0];
                    if (single && typeof single === 'object') {
                        const rec = single as Record<string, unknown>;
                        const isClash =
                            'port' in rec && !('server_port' in rec);
                        return {
                            kind: isClash ? 'clash-json' : 'singbox-json',
                            protocol: formatDetectedProtocol(rec.type),
                        };
                    }
                } else if (parsed && typeof parsed === 'object') {
                    const rec = parsed as Record<string, unknown>;
                    if (
                        Array.isArray(rec.proxies) &&
                        !('outbounds' in rec)
                    ) {
                        if (rec.proxies.length > 1) {
                            return { kind: 'batch', count: rec.proxies.length };
                        }
                        const first = rec.proxies[0] as
                            | Record<string, unknown>
                            | undefined;
                        return {
                            kind: 'clash-json',
                            protocol: formatDetectedProtocol(first?.type),
                        };
                    }
                    if (Array.isArray(rec.outbounds)) {
                        const first = rec.outbounds[0] as
                            | Record<string, unknown>
                            | undefined;
                        return {
                            kind: 'singbox-json',
                            protocol: formatDetectedProtocol(first?.type),
                        };
                    }
                    if (typeof rec.type === 'string') {
                        const isClash =
                            !('server_port' in rec) &&
                            ('port' in rec ||
                                typeof rec.tls === 'boolean' ||
                                ['ss', 'socks5', 'hy2'].includes(
                                    rec.type.toLowerCase(),
                                ));
                        return {
                            kind: isClash ? 'clash-json' : 'singbox-json',
                            protocol: formatDetectedProtocol(rec.type),
                        };
                    }
                }
            } catch {
                // Fall through: could be NDJSON, JSONC, or unquoted Clash flow YAML
            }
        }
        if (
            lines.length > 1 &&
            lines.every((line) => line.startsWith('{') && line.endsWith('}'))
        ) {
            return { kind: 'batch', count: lines.length };
        }
        const flowType = extractYamlType(trimmed);
        if (flowType) {
            const looksSingbox = /"server_port"\s*:/.test(trimmed);
            return {
                kind: looksSingbox ? 'singbox-json' : 'clash-yaml',
                protocol: flowType,
            };
        }
        return { kind: 'unknown' };
    }

    // 2) Single-line share URI, Clash flow node, or simple proxy line
    if (lines.length === 1) {
        const line = lines[0];
        const advMatch = line.match(
            /^(vless|vmess|trojan|ss|hy2|hysteria2|tuic):\/\//i,
        );
        if (advMatch) {
            return {
                kind: 'uri',
                protocol: formatDetectedProtocol(advMatch[1]),
            };
        }
        if (/^-\s*\{.*\}$/.test(line)) {
            return {
                kind: 'clash-yaml',
                protocol: extractYamlType(line),
            };
        }
        const simpleProto = isSimpleProxyLine(line);
        if (simpleProto) {
            return { kind: 'simple', protocol: simpleProto };
        }
    }

    // 3) Multiple lines of URIs / basic proxy lines
    const lineItemCount = lines.filter((line) => {
        const stripped = line.includes('|') && !line.startsWith('-')
            ? line.slice(line.indexOf('|') + 1).trim()
            : line;
        return (
            /^(?:vless|vmess|trojan|ss|hy2|hysteria2|tuic|https?|socks5h?|socks):\/\//i.test(
                stripped,
            ) || Boolean(isSimpleProxyLine(stripped))
        );
    }).length;
    if (lines.length > 1 && lineItemCount === lines.length) {
        return { kind: 'batch', count: lines.length };
    }

    // 4) Clash YAML (block node, sequence, proxies section, or full config)
    const yamlCount = countYamlProxyEntries(trimmed);
    if (yamlCount > 1) {
        return { kind: 'batch', count: yamlCount };
    }
    const yamlType = extractYamlType(trimmed);
    if (
        yamlType ||
        /^proxies\s*:/m.test(trimmed) ||
        (/^\s*(?:-\s+)?(?:server|port)\s*:/m.test(trimmed) &&
            !trimmed.includes('://'))
    ) {
        return {
            kind: 'clash-yaml',
            protocol: yamlType,
        };
    }

    return { kind: 'unknown' };
}

/**
 * Lightweight client-side helper to suggest a default proxy name when a user
 * pastes Clash YAML, Clash or sing-box JSON, or a share URI with `#remark`.
 */
export function extractSuggestedProxyName(
    text: string,
    mode: 'paste' | 'line' | 'json' | 'yaml' = 'paste',
): string {
    const trimmed = text.trim();
    if (!trimmed) return '';

    if (mode === 'line' || mode === 'paste') {
        if (!trimmed.includes('\n') && !trimmed.includes('\r')) {
            const fromUri = extractSingleLineUriName(trimmed);
            if (fromUri) return fromUri;
            if (trimmed.startsWith('{') || /^-\s*\{/.test(trimmed)) {
                return extractNameFromYamlText(trimmed);
            }
            if (mode === 'line') return '';
        }
    }

    if (
        trimmed.length <= 32768 &&
        (trimmed.startsWith('{') || trimmed.startsWith('['))
    ) {
        try {
            const parsed = JSON.parse(trimmed);
            const fromJson = extractNameFromObject(parsed);
            if (fromJson) return fromJson;
        } catch {
            // Fall through to YAML extraction (handles JSONC and flow YAML)
        }
    }

    return extractNameFromYamlText(trimmed);
}

export function formatProxyDisplayName(
    proxy: Pick<ManagedProxy, 'name' | 'isBuiltin'>,
    t: (zh: string, en: string) => string,
): string {
    return proxy.isBuiltin
        ? t('本机直连', 'Direct (Bypass TUN)')
        : proxy.name;
}

export function formatIpVersionLabel(
    ipVersion: ProxyIpVersion | undefined,
    t: (zh: string, en: string) => string,
): string {
    if (ipVersion === 'ipv4') return t('仅 IPv4', 'IPv4 Only');
    if (ipVersion === 'ipv6') return t('仅 IPv6', 'IPv6 Only');
    return t('双栈', 'Dual-stack');
}

export const createEmptyProxyEditor = (): ProxyEditorState => ({
    mode: 'paste',
    name: '',
    protocol: 'http',
    host: '',
    port: '',
    username: '',
    password: '',
    hasPassword: false,
    clearCredentials: false,
    line: '',
    config: '',
    rotationUrl: '',
    interfaceName: '',
    dnsPreset: 'alidns',
    ipVersion: 'dual',
    preferIpv4: true,
});
