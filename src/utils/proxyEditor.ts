import type { ProxyEditorState } from '../types';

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

const MAX_SUGGESTED_NAME_LENGTH = 80;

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
    // Strip inline comment only when preceded by whitespace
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

    // Flow mapping: `{name: "...", ...}` or `- { name: ..., ... }`
    const flowMatch = scope.match(
        /[{,]\s*["']?name["']?\s*:\s*("(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,}\n]+)/,
    );
    if (flowMatch?.[1]) {
        const candidate = sanitizeSuggestedName(unquoteYamlScalar(flowMatch[1]));
        if (candidate) return candidate;
    }

    // Block mapping: `name: ...` or `- name: ...`
    const blockMatch = scope.match(
        /(?:^|\n)[ \t]*(?:-[ \t]+)?["']?name["']?[ \t]*:[ \t]*([^\n]+)/,
    );
    if (blockMatch?.[1]) {
        const candidate = sanitizeSuggestedName(unquoteYamlScalar(blockMatch[1]));
        if (candidate) return candidate;
    }

    return '';
}

/**
 * Lightweight client-side helper to suggest a default proxy name when a user
 * pastes Clash YAML, Clash or sing-box JSON, or a share URI with `#remark`.
 */
export function extractSuggestedProxyName(
    text: string,
    mode: 'line' | 'json' | 'yaml',
): string {
    const trimmed = text.trim();
    if (!trimmed) return '';

    if (mode === 'line') {
        if (/^vmess:\/\//i.test(trimmed)) {
            try {
                const payload = trimmed.slice('vmess://'.length).trim();
                const padded = payload
                    .replace(/-/g, '+')
                    .replace(/_/g, '/')
                    .padEnd(Math.ceil(payload.length / 4) * 4, '=');
                const bytes = Uint8Array.from(atob(padded), (c) =>
                    c.charCodeAt(0),
                );
                const parsed = JSON.parse(new TextDecoder().decode(bytes));
                const ps = sanitizeSuggestedName(parsed?.ps);
                if (ps) return ps;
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
            return '';
        }
        if (trimmed.startsWith('{') || /^-\s*\{/.test(trimmed)) {
            return extractNameFromYamlText(trimmed);
        }
        return '';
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

export const createEmptyProxyEditor = (): ProxyEditorState => ({
    mode: 'line',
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
    preferIpv4: true,
});
