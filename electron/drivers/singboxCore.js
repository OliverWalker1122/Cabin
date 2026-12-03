import { spawn } from 'node:child_process';
import net from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const wait = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds));
const activeChildren = new Set();
const killActiveChildren = () => {
    for (const child of activeChildren)
        if (child.exitCode === null) child.kill('SIGKILL');
};

function configPayload(config) {
    let payload;
    try {
        payload = JSON.stringify(config);
    } catch {
        throw new Error('sing-box 配置无法序列化');
    }
    if (!payload || Buffer.byteLength(payload) > 1024 * 1024)
        throw new Error('sing-box 配置超过大小限制');
    return payload;
}

const ANSI_ESC = String.fromCharCode(27);
const ANSI_ESCAPE_REGEX = new RegExp(`${ANSI_ESC}\\[[0-9;]*[A-Za-z]`, 'g');

export function stripAnsi(text) {
    return typeof text === 'string'
        ? text.replace(ANSI_ESCAPE_REGEX, '')
        : '';
}

function checkFailure(text) {
    const clean = stripAnsi(text);
    if (/unknown outbound type|unknown endpoint type/i.test(clean))
        return '此出口类型不受内置 sing-box 核心支持';
    if (/unknown field|unmarshal|decode config|invalid character/i.test(clean))
        return 'sing-box 配置字段或语法无效，请检查当前核心版本的配置格式';
    if (/deprecated|removed in/i.test(clean))
        return '配置使用了已移除的 sing-box 字段，请按当前核心版本迁移';
    if (/uuid/i.test(clean)) return 'sing-box UUID 配置无效';
    if (/certificate|private key|public key|tls/i.test(clean))
        return 'sing-box TLS 或密钥配置无效';
    if (/outbound.*not found|detour.*not found/i.test(clean))
        return 'sing-box 引用了不存在的出口';
    return 'sing-box 配置校验失败，请检查协议参数及依赖配置';
}

const PUBLIC_DIRECT_DNS_IPS = new Set([
    '223.5.5.5',
    '223.6.6.6',
    '1.12.12.12',
    '120.53.53.53',
    '1.1.1.1',
    '1.0.0.1',
    '8.8.8.8',
    '8.8.4.4',
]);

function parseGoDuration(token) {
    if (typeof token !== 'string' || !token.trim()) return null;
    const raw = token.trim();
    const re = /(\d+(?:\.\d+)?)(ns|µs|us|ms|s|m|h)/g;
    let totalMs = 0;
    let matchedLen = 0;
    let match;
    while ((match = re.exec(raw)) !== null) {
        matchedLen += match[0].length;
        const val = Number(match[1]);
        const unit = match[2];
        if (!Number.isFinite(val)) return null;
        if (unit === 'h') totalMs += val * 3600000;
        else if (unit === 'm') totalMs += val * 60000;
        else if (unit === 's') totalMs += val * 1000;
        else if (unit === 'ms') totalMs += val;
        else if (unit === 'µs' || unit === 'us') totalMs += val / 1000;
        else if (unit === 'ns') totalMs += val / 1000000;
    }
    if (matchedLen !== raw.length) return null;
    return {
        text: raw,
        durationMs: Math.max(0, Math.round(totalMs)),
    };
}

function extractSingboxDuration(clean) {
    const bracketMatch = clean.match(
        /\[\d+\s+((?:\d+(?:\.\d+)?(?:h|m(?!s)|s|ms|µs|us|ns))+)\]/,
    );
    if (bracketMatch) {
        return parseGoDuration(bracketMatch[1]);
    }
    return null;
}

function normalizeHostToken(raw) {
    if (typeof raw !== 'string') return '';
    return raw.trim().replace(/[.,;:'")]+$/, '');
}

function stripPortFromHost(target) {
    if (!target) return '';
    if (target.startsWith('[')) {
        const end = target.indexOf(']');
        return end > 1 ? target.slice(1, end).toLowerCase() : target.toLowerCase();
    }
    const colonCount = (target.match(/:/g) || []).length;
    if (colonCount === 1) {
        return target.slice(0, target.lastIndexOf(':')).toLowerCase();
    }
    return target.toLowerCase();
}

function isUpstreamServerMatch(target, upstreamHosts) {
    if (!target || !Array.isArray(upstreamHosts) || upstreamHosts.length === 0) {
        return false;
    }
    const host = stripPortFromHost(target);
    return upstreamHosts.some(
        (srv) => typeof srv === 'string' && srv.trim().toLowerCase() === host,
    );
}

function extractSingboxTarget(clean, { directMode = false, upstreamHosts = [] } = {}) {
    const patterns = [
        /\bopen connection to ([a-z0-9.[\]:_-]{1,260})(?=\s|$|:|;|,)/i,
        /\b(?:inbound|outbound) connection to ([a-z0-9.[\]:_-]{1,260})(?=\s|$|:|;|,)/i,
        /\bexchange ([a-z0-9._-]{1,253})\.?\s+IN\s+(?:A|AAAA|HTTPS|SVCB|CNAME|TXT|SRV|MX|NS)\b/i,
        /\blookup ([a-z0-9._-]{1,253})(?::|\s|$)/i,
    ];
    if (directMode) {
        patterns.push(
            /\bdial (?:tcp|udp)[46]?\s+(?:[^->\s]+->)?([a-z0-9.[\]:_-]{1,260})(?::|\s|$)/i,
        );
    }
    for (const pattern of patterns) {
        const match = clean.match(pattern);
        if (!match) continue;
        const candidate = normalizeHostToken(match[1]);
        if (!candidate) continue;
        if (isUpstreamServerMatch(candidate, upstreamHosts)) continue;
        return candidate;
    }
    return '';
}

function extractPublicDnsServer(clean, context = {}) {
    const urlMatch = clean.match(/https?:\/\/([0-9.]{7,15})(?::\d+)?(\/dns-query)?/i);
    if (urlMatch) {
        const host = urlMatch[1];
        if (
            PUBLIC_DIRECT_DNS_IPS.has(host) ||
            (context.directDnsServer && host === context.directDnsServer)
        ) {
            return urlMatch[2] ? `${host}${urlMatch[2]}` : host;
        }
    }
    if (context.directDnsServer) {
        return context.directDnsServer;
    }
    return '';
}

function sanitizeCauseTail(clean, { upstreamHosts = [] } = {}) {
    let tail = clean
        .replace(/^[+-]\d{4}\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\s+/i, '')
        .replace(/^\b(?:FATAL|ERROR|WARN|INFO|DEBUG)\b\s*/i, '')
        .replace(/^\[\d+(?:\s+[^\]]+)?\]\s*/, '')
        .trim();

    const segments = tail.split(/:\s+/);
    let picked =
        segments.length >= 2
            ? segments.slice(-2).join(': ')
            : tail;

    for (const host of upstreamHosts) {
        if (typeof host === 'string' && host.trim()) {
            const escaped = host
                .trim()
                .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            picked = picked.replace(new RegExp(escaped, 'gi'), '[上游]');
        }
    }

    picked = picked
        .replace(/https?:\/\/[^\s"'<>]+/gi, (rawUrl) => {
            try {
                const u = new URL(rawUrl);
                if (PUBLIC_DIRECT_DNS_IPS.has(u.hostname)) {
                    return `${u.protocol}//${u.host}${u.pathname === '/dns-query' ? '/dns-query' : ''}`;
                }
                return `${u.protocol}//${u.host}`;
            } catch {
                return '[链接]';
            }
        })
        .replace(/([A-Za-z]:\\Users\\|\/Users\/|\/home\/)[^\\/\s]+/g, '$1[用户]')
        .replace(/\b(Bearer|Basic)\s+[^\s,;"']+/gi, '$1 [已隐藏]')
        .replace(/\b(?:password|passwd|token|secret|uuid|key|auth)=[^\s,&;"']+/gi, '[已隐藏]')
        .replace(/\s+/g, ' ')
        .trim();

    // Avoid UI copy slash-paired dual-word patterns inside fallback text.
    picked = picked.replace(/\b([A-Za-z]{2,})\s*\/\s*([A-Za-z]{2,})\b/g, '$1 $2');

    return picked.slice(0, 140);
}

function buildMetaSuffix({
    target = '',
    directMode = false,
    interfaceName = '',
    dnsEndpoint = '',
    durationText = '',
} = {}) {
    const parts = [];
    if (target) parts.push(`目标 ${target}`);
    if (dnsEndpoint) parts.push(`DNS ${dnsEndpoint}`);
    if (directMode && interfaceName) parts.push(`网卡 ${interfaceName}`);
    if (durationText) parts.push(`耗时 ${durationText}`);
    return parts.length > 0 ? `（${parts.join('，')}）` : '';
}

export function safeLog(line, context = {}) {
    const clean = stripAnsi(line);
    if (!clean) return null;
    const severityMatch = clean.match(/\b(FATAL|ERROR|WARN)\b/i);
    if (severityMatch) {
        const rawSeverity = severityMatch[1].toUpperCase();
        // Local browser/client or startup readiness probe closing a loopback HTTP socket
        // before/between requests is benign and must never poison proxy health/stale state.
        if (
            /read http request:.*(?:use of closed network connection|unexpected EOF|\bEOF\b|connection reset|forcibly closed|broken pipe)/i.test(
                clean,
            ) &&
            /inbound\/http\[multichrome-in\]/i.test(clean)
        ) {
            return null;
        }
        if (/read http request:.*use of closed network connection/i.test(clean)) {
            return null;
        }

        const outboundMatch =
            clean.match(/using\s+outbound\/([a-z0-9_-]+)\[([^\]]+)\]/i) ||
            clean.match(/\boutbound\/([a-z0-9_-]+)\[([^\]]+)\]/i);
        const outboundType =
            outboundMatch?.[1]?.toLowerCase() ||
            (context.isDirect ? 'direct' : '');
        const directMode = Boolean(
            context.isDirect || outboundType === 'direct',
        );
        const interfaceName =
            typeof context.interfaceName === 'string'
                ? context.interfaceName.trim()
                : '';
        const upstreamHosts = Array.isArray(context.upstreamHosts)
            ? context.upstreamHosts
            : [];
        const duration = extractSingboxDuration(clean);
        const target = extractSingboxTarget(clean, {
            directMode,
            upstreamHosts,
        });
        const isDns =
            /\bdns-query\b|\bexchange\s+[a-z0-9._-]+\.?\s+IN\s+|\blookup\s+[a-z0-9._-]+|no such host|\bnxdomain\b|server misbehaving|\bdns:/i.test(
                clean,
            );
        const dnsEndpoint = isDns
            ? extractPublicDnsServer(clean, context)
            : '';

        const buildResult = (level, message, stage, cause, extraDetails = {}) => {
            const details = {
                stage,
                cause,
                ...(target ? { target } : {}),
                ...(outboundType ? { outboundType } : {}),
                ...(directMode ? { directMode: true } : {}),
                ...(directMode && interfaceName ? { interfaceName } : {}),
                ...(dnsEndpoint ? { dnsServer: dnsEndpoint } : {}),
                ...(duration ? { elapsedText: duration.text } : {}),
                ...extraDetails,
            };
            return {
                level,
                message,
                ...(duration ? { durationMs: duration.durationMs } : {}),
                details,
            };
        };

        const meta = buildMetaSuffix({
            target,
            directMode,
            interfaceName,
            dnsEndpoint: isDns ? dnsEndpoint : '',
            durationText: duration?.text || '',
        });

        if (/reality verification failed/i.test(clean)) {
            return buildResult(
                'error',
                `REALITY 握手校验失败${meta}，请检查公钥、Short ID 与 SNI，或排查透明代理的 TLS 域名嗅探覆写`,
                'tls_reality',
                'reality_verification_failed',
            );
        }
        if (
            !directMode &&
            /authentication|authenticate|\b(?:unexpected\s+status|http(?:\/1\.[01])?|status(?:\s+code)?)\s*:?\s*(?:407|401)\b|\b407\s+proxy|\b401\s+unauthorized/i.test(
                clean,
            )
        ) {
            return buildResult(
                'error',
                `上游代理认证失败${meta}，请检查认证配置`,
                'proxy_auth',
                'auth_failed',
            );
        }
        if (/unexpected status:\s*403\b|403 Forbidden/i.test(clean)) {
            return buildResult(
                'warn',
                `上游代理拒绝了部分目标连接（HTTP 403）${meta}`,
                'target_rejected',
                'http_403',
            );
        }
        if (/address already in use|bind:/i.test(clean)) {
            return buildResult(
                'error',
                `本地代理端口被占用${meta}`,
                'inbound_bind',
                'address_in_use',
            );
        }
        if (
            /\bconnection rejected\b|\baction:\s*reject\b|\breject(?:ed)? connection\b|\brouted to reject\b/i.test(
                clean,
            )
        ) {
            return buildResult(
                'warn',
                `连接已被路由规则拦截${meta}`,
                'route_reject',
                'rule_rejected',
            );
        }
        if (isDns) {
            if (/timeout|timed out|deadline exceeded/i.test(clean)) {
                return buildResult(
                    'error',
                    `${directMode ? '本机直连 DNS 解析超时' : '代理 DNS 解析超时'}${meta}`,
                    'dns',
                    'dns_timeout',
                );
            }
            if (/no such host|\bnxdomain\b/i.test(clean)) {
                return buildResult(
                    'warn',
                    `DNS 域名不存在${meta}`,
                    'dns',
                    'nxdomain',
                );
            }
            if (/\bempty result\b/i.test(clean)) {
                return buildResult(
                    'warn',
                    `DNS 无匹配记录${meta}`,
                    'dns',
                    'dns_empty',
                );
            }
            const safeCause = sanitizeCauseTail(clean, { upstreamHosts });
            return buildResult(
                rawSeverity === 'WARN' ? 'warn' : 'error',
                `${directMode ? '本机直连 DNS 解析失败' : '代理 DNS 解析失败'}${meta}${safeCause ? `：${safeCause}` : ''}`,
                'dns',
                'dns_error',
                safeCause ? { detail: safeCause } : {},
            );
        }
        if (/timeout|timed out|deadline exceeded/i.test(clean)) {
            return buildResult(
                'error',
                `${directMode ? '本机直连超时' : '代理连接超时'}${meta}`,
                directMode ? 'direct_connect' : 'proxy_connect',
                'timeout',
            );
        }
        if (/\btls:|x509:|handshake/i.test(clean)) {
            return buildResult(
                'error',
                directMode
                    ? `本机直连 TLS 握手失败${meta}`
                    : `上游 TLS 握手失败${meta}，请检查证书、SNI 或协议配置`,
                'tls',
                'tls_handshake_failed',
            );
        }
        if (
            /network is unreachable|no route to host|host is unreachable|unreachable/i.test(
                clean,
            )
        ) {
            return buildResult(
                'error',
                `${directMode ? '本机直连网络不可达' : '代理目标或上游网络不可达'}${meta}`,
                directMode ? 'direct_connect' : 'proxy_connect',
                'network_unreachable',
            );
        }
        if (/connection refused|\brefused\b/i.test(clean)) {
            return buildResult(
                'error',
                `${directMode ? '本机直连被目标拒绝' : '代理连接被拒绝'}${meta}`,
                directMode ? 'direct_connect' : 'proxy_connect',
                'connection_refused',
            );
        }
        if (/reset|closed|eof|broken pipe|forcibly closed/i.test(clean)) {
            const subCause = /broken pipe/i.test(clean)
                ? 'broken_pipe'
                : /reset|forcibly closed/i.test(clean)
                  ? 'connection_reset'
                  : /\beof\b/i.test(clean)
                    ? 'eof'
                    : 'connection_closed';
            return buildResult(
                'error',
                `${directMode ? '本机直连连接中断' : '代理连接中断或上游不可达'}${meta}`,
                directMode ? 'direct_connect' : 'proxy_connect',
                subCause,
            );
        }

        const safeCause = sanitizeCauseTail(clean, { upstreamHosts });
        const level = rawSeverity === 'WARN' ? 'warn' : 'error';
        return buildResult(
            level,
            directMode
                ? `本机直连连接异常${meta}${safeCause ? `：${safeCause}` : ''}`
                : `sing-box 连接或配置发生错误${meta}${safeCause ? `：${safeCause}` : '，请检查上游配置'}`,
            directMode ? 'direct_other' : 'singbox_other',
            'unknown',
            safeCause ? { detail: safeCause } : {},
        );
    }
    const target = clean.match(
        /(?:inbound connection to|outbound connection to) ([a-z0-9.[\]:_-]{1,260})(?:\s|$)/i,
    )?.[1];
    if (target) return { level: 'info', message: `连接目标 ${target}` };
    if (clean.includes('sing-box started'))
        return { level: 'info', message: 'sing-box 核心已就绪' };
    return null;
}

function consumeLines(stream, callback) {
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, end);
            buffer = buffer.slice(end + 1);
            callback(line.slice(0, 8192));
        }
        // A malicious or malformed message cannot grow the retained buffer.
        if (buffer.length > 16384) buffer = buffer.slice(-8192);
    });
    stream.on('end', () => {
        if (buffer) callback(buffer.slice(0, 8192));
    });
}

async function probe(port) {
    return new Promise((resolve) => {
        const socket = net.connect({ host: '127.0.0.1', port });
        const finish = (result) => {
            socket.destroy();
            resolve(result);
        };
        socket.once('connect', () => finish(true));
        socket.once('error', () => finish(false));
        socket.setTimeout(200, () => finish(false));
    });
}

export class SingboxCore {
    constructor({
        binaryPath = '',
        resolveBinary = null,
        workingDirectory,
        version = '1.14.4',
        checkTimeoutMs = 10000,
        startTimeoutMs = 10000,
    }) {
        this.binaryPath = binaryPath;
        this.resolveBinary = typeof resolveBinary === 'function' ? resolveBinary : null;
        this.workingDirectory = workingDirectory;
        this.version = version;
        this.checkTimeoutMs = checkTimeoutMs;
        this.startTimeoutMs = startTimeoutMs;
    }

    resolveCurrentBinary() {
        if (this.resolveBinary) {
            const resolved = this.resolveBinary();
            if (resolved?.binaryPath && existsSync(resolved.binaryPath)) {
                return {
                    binaryPath: resolved.binaryPath,
                    version: resolved.version || this.version,
                    available: true,
                };
            }
        }
        if (this.binaryPath && existsSync(this.binaryPath)) {
            let detectedVersion = this.version;
            try {
                const metadata = JSON.parse(
                    readFileSync(
                        path.join(path.dirname(this.binaryPath), 'core.json'),
                        'utf8',
                    ),
                );
                if (
                    typeof metadata.version === 'string' &&
                    /^\d+\.\d+\.\d+/.test(metadata.version)
                ) {
                    detectedVersion = metadata.version;
                }
            } catch {
                /* Public bundled version metadata is optional in tests. */
            }
            return {
                binaryPath: this.binaryPath,
                version: detectedVersion,
                available: true,
            };
        }
        return {
            binaryPath: this.binaryPath || '',
            version: '',
            available: false,
        };
    }

    getInfo() {
        const resolved = this.resolveCurrentBinary();
        return {
            version: resolved.version,
            available: resolved.available,
            binaryPath: resolved.available ? resolved.binaryPath : '',
        };
    }

    spawn(command, payload) {
        const resolved = this.resolveCurrentBinary();
        if (!resolved.available || !resolved.binaryPath) {
            throw new Error(
                '尚未安装 sing-box 代理核心，请前往「设置 → 代理核心（sing-box）」下载官方核心',
            );
        }
        let child;
        try {
            const args = [command, '-c', 'stdin'];
            if (this.workingDirectory) args.push('-D', this.workingDirectory);
            child = spawn(resolved.binaryPath, args, {
                windowsHide: true,
                cwd: this.workingDirectory,
                stdio: ['pipe', 'pipe', 'pipe'],
            });
        } catch {
            throw new Error(
                '无法启动 sing-box 核心，请前往「设置」重新下载官方核心',
            );
        }
        child.stdin.on('error', () => {});
        child.stdin.end(payload);
        return child;
    }

    async check(config) {
        const payload = configPayload(config);
        return new Promise((resolve, reject) => {
            const child = this.spawn('check', payload);
            let output = '';
            let settled = false;
            const done = (error) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                if (error) reject(error);
                else resolve();
            };
            const collect = (chunk) => {
                if (output.length < 65536)
                    output += chunk.toString().slice(0, 65536 - output.length);
            };
            child.stdout.on('data', collect);
            child.stderr.on('data', collect);
            const timer = setTimeout(() => {
                child.kill('SIGKILL');
                done(
                    new Error(
                        `sing-box 配置校验超时（已等待 ${this.checkTimeoutMs}ms）`,
                    ),
                );
            }, this.checkTimeoutMs);
            child.once('error', () =>
                done(new Error('无法启动内置 sing-box，请重新安装程序')),
            );
            child.once('close', (code) =>
                done(code === 0 ? undefined : new Error(checkFailure(output))),
            );
        });
    }

    async start(config, { onLog = () => {}, onExit = () => {} } = {}) {
        const inbound = config?.inbounds?.[0];
        if (
            inbound?.listen !== '127.0.0.1' ||
            !Number.isInteger(inbound.listen_port) ||
            inbound.listen_port < 1 ||
            inbound.listen_port > 65535
        ) {
            throw new Error('sing-box 本地监听配置无效');
        }
        const child = this.spawn('run', configPayload(config));
        activeChildren.add(child);
        if (activeChildren.size === 1) process.once('exit', killActiveChildren);
        let exited = false;
        let stopping = false;
        let readyMessage = false;
        let closeResolve;
        let stopPromise;
        const closed = new Promise((resolve) => {
            closeResolve = resolve;
        });
        const outbounds = Array.isArray(config?.outbounds)
            ? config.outbounds
            : [];
        const isDirect =
            outbounds.length === 1 && outbounds[0]?.type === 'direct';
        const logContext = {
            isDirect,
            interfaceName: isDirect
                ? String(outbounds[0]?.bind_interface || '').trim()
                : '',
            directDnsServer: isDirect
                ? String(config?.dns?.servers?.[0]?.server || '').trim()
                : '',
            upstreamHosts: isDirect
                ? []
                : outbounds
                      .map((item) =>
                          typeof item?.server === 'string'
                              ? item.server.trim()
                              : '',
                      )
                      .filter(Boolean),
        };
        const recordLine = (line) => {
            if (line.includes('sing-box started')) readyMessage = true;
            const message = safeLog(line, logContext);
            if (message) onLog(message);
        };
        consumeLines(child.stdout, recordLine);
        consumeLines(child.stderr, recordLine);
        const finish = (code) => {
            if (exited) return;
            exited = true;
            activeChildren.delete(child);
            if (activeChildren.size === 0)
                process.removeListener('exit', killActiveChildren);
            closeResolve();
            onExit({ unexpected: !stopping, code });
        };
        child.once('error', () => finish(null));
        child.once('close', finish);
        const waitForExit = async (milliseconds) => {
            let timer;
            try {
                await Promise.race([
                    closed,
                    new Promise((resolve) => {
                        timer = setTimeout(resolve, milliseconds);
                    }),
                ]);
            } finally {
                clearTimeout(timer);
            }
        };
        const stop = () => {
            if (stopPromise) return stopPromise;
            stopping = true;
            stopPromise = (async () => {
                if (exited) return;
                child.kill();
                await waitForExit(3000);
                if (!exited) {
                    child.kill('SIGKILL');
                    await waitForExit(2000);
                }
                if (!exited)
                    throw new Error('sing-box 核心未能停止，请重试退出');
            })();
            return stopPromise;
        };
        const startAt = Date.now();
        const deadline = startAt + this.startTimeoutMs;
        while (!exited && Date.now() < deadline) {
            if (readyMessage && (await probe(inbound.listen_port))) {
                if (!exited) return { stop };
            }
            await wait(40);
        }
        const waitedMs = Math.max(0, Date.now() - startAt);
        await stop();
        throw new Error(
            exited
                ? `sing-box 启动失败（进程已提前退出，耗时 ${waitedMs}ms），请检查配置和本地端口 127.0.0.1:${inbound.listen_port}`
                : `sing-box 启动超时（等待本地端口 127.0.0.1:${inbound.listen_port} 就绪已耗时 ${waitedMs}ms，上限 ${this.startTimeoutMs}ms），请检查配置和本地端口`,
        );
    }
}
