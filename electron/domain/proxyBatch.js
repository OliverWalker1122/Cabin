import {
    hostValue,
    isObject,
    normalizeProxyConfig,
    parseJsonConfig,
    parseProxyLine,
} from './singboxConfig.js';
import {
    convertClashProxyToOutbound,
    isClashProxyObject,
} from './clashProxyConverter.js';
import {
    buildOutboundEndpointKey,
    isAdvancedProxyUri,
    parseProxyUriToOutbound,
    redactProxyUri,
} from './proxyUriParser.js';

export function buildProxyEndpointKey(entry) {
    if (!entry) return '';
    if (typeof entry.endpointKey === 'string' && entry.endpointKey) {
        return entry.endpointKey;
    }
    if (typeof entry.type === 'string' && entry.server !== undefined) {
        return buildOutboundEndpointKey(entry);
    }
    const protocol = String(entry.protocol || '').toLowerCase();
    const host = String(entry.host || '')
        .trim()
        .replace(/^\[([^\]]+)\]$/, '$1')
        .toLowerCase();
    const port = Number(entry.port) || 0;
    const username = String(entry.username || '');
    return `${protocol}://${username}@${host}:${port}`;
}

function summarizeRedactedJsonNode(node, index) {
    if (!isObject(node)) return `JSON #${index}`;
    const rawType =
        typeof node.type === 'string' && /^[a-z0-9_-]{1,24}$/i.test(node.type.trim())
            ? node.type.trim().toLowerCase()
            : '';
    let safeHost = '';
    if (typeof node.server === 'string' && node.server.trim()) {
        try {
            safeHost = hostValue(node.server);
        } catch {
            safeHost = '';
        }
    }
    const rawPort = node.server_port ?? node.port;
    const safePort =
        typeof rawPort === 'number' && Number.isInteger(rawPort) && rawPort > 0
            ? String(rawPort)
            : typeof rawPort === 'string' && /^\d{1,6}$/.test(rawPort.trim())
              ? rawPort.trim()
              : '';
    if (rawType && safeHost && safePort) {
        return `${rawType} ${safeHost}:${safePort}`;
    }
    if (rawType && safeHost) {
        return `${rawType} ${safeHost}`;
    }
    if (rawType) {
        return `${rawType} #${index}`;
    }
    return `JSON #${index}`;
}

function parseJsonNodeCandidate(
    node,
    { lineNumber, explicitName = '', prefix, seenKeys, nextIndex },
) {
    const safeRaw = summarizeRedactedJsonNode(node, lineNumber);
    let suggestedName = '';
    let config;

    if (isClashProxyObject(node)) {
        const converted = convertClashProxyToOutbound(node);
        suggestedName = converted.suggestedName;
        config = normalizeProxyConfig(converted.outbound);
    } else {
        config = normalizeProxyConfig(node);
        const primary = config.outbounds[0];
        if (primary?.tag && primary.tag !== 'proxy') {
            suggestedName = primary.tag.slice(0, 80);
        }
    }

    const outbound = config.outbounds[0];
    const protocol = outbound?.type || 'sing-box';
    const host = outbound?.server || '';
    const port = outbound?.server_port || 0;
    const key = buildOutboundEndpointKey(outbound);
    const duplicate = Boolean(key && seenKeys.has(key));
    if (key) seenKeys.add(key);
    const validIndex = nextIndex();

    const name =
        explicitName ||
        suggestedName ||
        (prefix
            ? `${prefix}-${validIndex}`
            : host && port
              ? `${host}:${port}`
              : `JSON-${validIndex}`);

    return {
        lineNumber,
        name: name.slice(0, 80),
        line: safeRaw,
        safeRaw,
        mode: 'json',
        protocol,
        host,
        port,
        parsed: {
            outbound,
            config,
            protocol,
            host,
            port,
            suggestedName,
            endpointKey: key,
        },
        key,
        duplicate,
    };
}

function tryParseJsonBatchDocument(rawText, { prefix, seenKeys }) {
    const trimmed = rawText.trim();
    if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
        return null;
    }

    let parsedDoc;
    try {
        parsedDoc = parseJsonConfig(trimmed);
    } catch {
        // Allow NDJSON (one complete JSON object per line) to fall through to line mode.
        const nonEmptyLines = trimmed
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(
                (line) =>
                    line && !line.startsWith('#') && !line.startsWith('//'),
            );
        if (
            nonEmptyLines.length > 1 &&
            nonEmptyLines.every(
                (line) => line.startsWith('{') && line.endsWith('}'),
            )
        ) {
            return null;
        }
        return {
            items: [],
            errors: [
                {
                    lineNumber: 1,
                    raw: 'JSON',
                    error: 'JSON 格式无效，请检查括号、引号和逗号',
                },
            ],
        };
    }

    let nodes;
    if (Array.isArray(parsedDoc)) {
        nodes = parsedDoc;
    } else if (isObject(parsedDoc) && Array.isArray(parsedDoc.proxies)) {
        nodes = parsedDoc.proxies;
    } else if (isObject(parsedDoc) && Array.isArray(parsedDoc.outbounds)) {
        nodes = parsedDoc.outbounds;
    } else if (isObject(parsedDoc) && 'type' in parsedDoc) {
        nodes = [parsedDoc];
    } else {
        return {
            items: [],
            errors: [
                {
                    lineNumber: 1,
                    raw: 'JSON',
                    error: '请粘贴 Clash 节点列表、sing-box 出口数组或单个节点 JSON',
                },
            ],
        };
    }

    if (nodes.length === 0) {
        return {
            items: [],
            errors: [
                {
                    lineNumber: 1,
                    raw: 'JSON',
                    error: 'JSON 节点列表为空',
                },
            ],
        };
    }

    const items = [];
    const errors = [];
    let validIndex = 0;
    const nextIndex = () => {
        validIndex += 1;
        return validIndex;
    };

    nodes.forEach((node, idx) => {
        const itemNumber = idx + 1;
        try {
            items.push(
                parseJsonNodeCandidate(node, {
                    lineNumber: itemNumber,
                    prefix,
                    seenKeys,
                    nextIndex,
                }),
            );
        } catch (error) {
            errors.push({
                lineNumber: itemNumber,
                raw: summarizeRedactedJsonNode(node, itemNumber).slice(0, 120),
                error:
                    error instanceof Error ? error.message : '代理格式无效',
            });
        }
    });

    return { items, errors };
}

/**
 * Parse multi-line proxy text or JSON node lists into structured batch items.
 * Supports:
 *   - Plain lines: protocol://user:pass@host:port, host:port:user:pass, host:port
 *   - Advanced share URIs: vless://, vmess://, trojan://, ss://, hy2://, hysteria2://, tuic://
 *   - Clash / Mihomo or sing-box JSON: single object, array, { proxies: [...] }, { outbounds: [...] }, or NDJSON lines
 *   - Named lines: "名称 | 代理地址" or "名称\t代理地址" (falls back to #remark or JSON name, then prefix-N)
 *   - Ignores empty lines and lines starting with # or //
 */
export function parseBatchProxyText(
    text,
    { namePrefix = '代理', existingKeys = [] } = {},
) {
    const rawText = typeof text === 'string' ? text : '';
    const seenKeys = new Set(
        Array.isArray(existingKeys) ? existingKeys.filter(Boolean) : [],
    );
    const prefix =
        typeof namePrefix === 'string' && namePrefix.trim()
            ? namePrefix.trim().slice(0, 60)
            : '';

    const jsonDocResult = tryParseJsonBatchDocument(rawText, {
        prefix,
        seenKeys,
    });
    if (jsonDocResult) {
        return jsonDocResult;
    }

    const lines = rawText.split(/\r?\n/);
    const items = [];
    const errors = [];
    let validIndex = 0;
    const nextIndex = () => {
        validIndex += 1;
        return validIndex;
    };

    lines.forEach((rawLine, idx) => {
        const lineNumber = idx + 1;
        const trimmed = rawLine.trim();
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
            return;
        }

        let explicitName = '';
        let proxySpec = trimmed;

        // Support "Name | proxy" or "Name\tproxy" (do not split inside JSON objects)
        if (!trimmed.startsWith('{')) {
            const pipeIdx = trimmed.indexOf('|');
            const tabIdx = trimmed.indexOf('\t');
            if (pipeIdx > 0 && !trimmed.slice(0, pipeIdx).includes('://')) {
                explicitName = trimmed.slice(0, pipeIdx).trim();
                proxySpec = trimmed.slice(pipeIdx + 1).trim();
            } else if (tabIdx > 0 && !trimmed.slice(0, tabIdx).includes('://')) {
                explicitName = trimmed.slice(0, tabIdx).trim();
                proxySpec = trimmed.slice(tabIdx + 1).trim();
            }
        }

        try {
            if (proxySpec.startsWith('{') && proxySpec.endsWith('}')) {
                const parsedNode = parseJsonConfig(proxySpec);
                items.push(
                    parseJsonNodeCandidate(parsedNode, {
                        lineNumber,
                        explicitName,
                        prefix,
                        seenKeys,
                        nextIndex,
                    }),
                );
            } else if (isAdvancedProxyUri(proxySpec)) {
                const parsed = parseProxyUriToOutbound(proxySpec);
                const key = parsed.endpointKey;
                const duplicate = seenKeys.has(key);
                seenKeys.add(key);
                validIndex += 1;

                const name =
                    explicitName ||
                    parsed.suggestedName ||
                    (prefix
                        ? `${prefix}-${validIndex}`
                        : `${parsed.host}:${parsed.port}`);

                items.push({
                    lineNumber,
                    name: name.slice(0, 80),
                    line: proxySpec,
                    mode: 'json',
                    protocol: parsed.protocol,
                    host: parsed.host,
                    port: parsed.port,
                    parsed,
                    key,
                    duplicate,
                });
            } else {
                const simple = parseProxyLine(proxySpec);
                const key = buildProxyEndpointKey(simple);
                const duplicate = seenKeys.has(key);
                seenKeys.add(key);
                validIndex += 1;

                const name =
                    explicitName ||
                    (prefix
                        ? `${prefix}-${validIndex}`
                        : `${simple.host}:${simple.port}`);

                items.push({
                    lineNumber,
                    name: name.slice(0, 80),
                    line: proxySpec,
                    mode: 'simple',
                    protocol: simple.protocol,
                    host: simple.host,
                    port: simple.port,
                    simple,
                    key,
                    duplicate,
                });
            }
        } catch (error) {
            const safeSpec = proxySpec.startsWith('{')
                ? `JSON #${lineNumber}`
                : redactProxyUri(proxySpec);
            const safeRaw = explicitName
                ? `${explicitName} | ${safeSpec}`
                : safeSpec;
            errors.push({
                lineNumber,
                raw: safeRaw.slice(0, 120),
                error:
                    error instanceof Error
                        ? error.message
                        : '代理格式无效',
            });
        }
    });

    return { items, errors };
}

/**
 * Group environments by proxyId to detect duplicate proxy usage across environments.
 */
export function buildProxyUsageMap(environments) {
    const usage = new Map();
    for (const env of environments || []) {
        if (!env?.proxyId) continue;
        const list = usage.get(env.proxyId) || [];
        list.push({
            id: env.id,
            name: env.name,
            groupName: env.groupName,
            isRunning: Boolean(env.isRunning),
        });
        usage.set(env.proxyId, list);
    }
    return usage;
}
