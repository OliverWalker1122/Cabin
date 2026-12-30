import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { SingboxCore } from '../drivers/singboxCore.js';
import { probeProxyExit } from '../drivers/proxyExitProbe.js';
import { triggerProxyRotation } from '../drivers/proxyRotationClient.js';
import { reserveEphemeralLoopbackPort } from '../drivers/portAllocator.js';
import {
    isHostInterfaceAvailable,
    listHostNetworkInterfaces,
} from '../drivers/networkInterfaceDiscovery.js';
import {
    ProxyRepository,
    extractSummaryMetadata,
} from '../repositories/proxyRepository.js';
import { validateProxyRotationUrl } from '../domain/proxyRotationPolicy.js';
import {
    AUTO_DIRECT_INTERFACE,
    BUILTIN_DIRECT_PROXY_ID,
    parseProxyLine,
    simpleProxyToConfig,
    normalizeDirectProxySpec,
    normalizeProxyIpVersion,
    directProxyToConfig,
    normalizeProxyConfig,
    buildSingboxConfig,
    redactConfig,
} from '../domain/singboxConfig.js';
import {
    buildProxyEndpointKey,
    parseBatchProxyText,
} from '../domain/proxyBatch.js';
import {
    isAdvancedProxyUri,
    parseProxyUriToOutbound,
    redactProxyUri,
} from '../domain/proxyUriParser.js';
import { isSingleLineClashFlow } from '../domain/clashYamlParser.js';
import {
    createAuditBurstDeduplicator,
    DEFAULT_AUDIT_BURST_WINDOW_MS,
} from '../domain/auditLogPolicy.js';

const MAX_LOGS = 1000;
const EXIT_PROBE_COOLDOWN_MS = 15000;
const DEFAULT_IDLE_RECYCLE_MS = 2 * 60 * 1000;
const BATCH_CHECK_CONCURRENCY = 4;
const GENERIC_START_ERROR = 'sing-box 启动失败，请检查核心、配置和本地端口';

const SAFE_START_ERROR_PATTERNS = [
    /^尚未安装 sing-box 代理核心/,
    /^无法解密代理配置/,
    /^此出口类型不受内置 sing-box 核心支持$/,
    /^sing-box 配置/,
    /^配置使用了已移除的 sing-box 字段/,
    /^sing-box UUID 配置无效$/,
    /^sing-box TLS 或密钥配置无效$/,
    /^sing-box 引用了不存在的出口$/,
    /^无法分配本地代理端口$/,
    /^无法启动内置 sing-box/,
    /^无法启动 sing-box 核心/,
    /^所选直连网卡/,
    /^绑定的直连网卡/,
    /^未检测到可用的在线物理网卡/,
];

export function resolveSafeStartError(error) {
    const message =
        error && typeof error.message === 'string' ? error.message.trim() : '';
    if (
        message &&
        SAFE_START_ERROR_PATTERNS.some((pattern) => pattern.test(message))
    ) {
        return message.includes('启动失败')
            ? message
            : `sing-box 启动失败：${message}`;
    }
    return GENERIC_START_ERROR;
}

function validateName(value) {
    if (
        typeof value !== 'string' ||
        !value.trim() ||
        value.length > 80 ||
        [...value].some((character) => character.charCodeAt(0) < 32)
    ) {
        throw new Error('请填写不超过 80 个字符的代理名称');
    }
    return value.trim();
}

async function runWithConcurrency(items, concurrency, worker) {
    const results = new Array(items.length);
    let cursor = 0;
    const workerCount = Math.min(Math.max(1, concurrency), items.length);
    const runners = Array.from({ length: workerCount }, async () => {
        while (cursor < items.length) {
            const index = cursor;
            cursor += 1;
            results[index] = await worker(items[index], index);
        }
    });
    await Promise.all(runners);
    return results;
}

/**
 * Managed Proxy Application Service (Layer 2).
 * Orchestrates encrypted `ProxyRepository`, `SingboxCore` process driver,
 * local port allocation, idle/resume tunnel recycling, and Geo exit probing.
 */
export class ProxyService {
    /**
     * @param {{
     *   repository?: ProxyRepository | null,
     *   store?: any,
     *   secretStorage?: any,
     *   core?: any,
     *   binaryPath?: string,
     *   resolveBinary?: (() => { binaryPath: string; version?: string } | null) | null,
     *   configDirectory?: string,
     *   coreVersion?: string,
     *   exitProbe?: any,
     *   now?: () => number,
     *   getLocale?: (() => string) | null,
     *   idleRecycleMs?: number,
     *   auditBurstWindowMs?: number,
     *   onAuditEvent?: ((event: Record<string, any>) => void) | null,
     * }} options
     */
    constructor({
        repository = null,
        store = null,
        secretStorage = null,
        core = null,
        binaryPath = '',
        resolveBinary = null,
        configDirectory = '',
        coreVersion = '1.14.4',
        exitProbe = probeProxyExit,
        now = Date.now,
        getLocale = null,
        idleRecycleMs = DEFAULT_IDLE_RECYCLE_MS,
        listNetworkInterfaces = listHostNetworkInterfaces,
        isInterfaceAvailable = isHostInterfaceAvailable,
        directWatchIntervalMs = 4000,
        auditBurstWindowMs = DEFAULT_AUDIT_BURST_WINDOW_MS,
        onAuditEvent = null,
    }) {
        this.onAuditEvent =
            typeof onAuditEvent === 'function' ? onAuditEvent : null;
        this.auditBurstDeduper = createAuditBurstDeduplicator({
            windowMs: auditBurstWindowMs,
        });
        this.repository =
            repository ||
            new ProxyRepository({
                store,
                secretStorage,
                configDirectory,
            });
        this.exitProbe = exitProbe;
        this.now = now;
        this.getLocale = typeof getLocale === 'function' ? getLocale : null;
        this.listNetworkInterfacesImpl = listNetworkInterfaces;
        this.isInterfaceAvailable = isInterfaceAvailable;
        this.directWatchIntervalMs =
            typeof directWatchIntervalMs === 'number' &&
            Number.isFinite(directWatchIntervalMs) &&
            directWatchIntervalMs >= 0
                ? directWatchIntervalMs
                : 4000;
        this.idleRecycleMs =
            typeof idleRecycleMs === 'number' &&
            Number.isFinite(idleRecycleMs) &&
            idleRecycleMs >= 0
                ? idleRecycleMs
                : DEFAULT_IDLE_RECYCLE_MS;
        this.core =
            core ||
            new SingboxCore({
                binaryPath:
                    binaryPath ||
                    path.resolve(
                        'resources',
                        'sing-box',
                        process.platform === 'win32'
                            ? 'sing-box.exe'
                            : 'sing-box',
                    ),
                resolveBinary,
                version: coreVersion,
                workingDirectory: configDirectory || undefined,
            });
        this.configDirectory = configDirectory;
        this.runtimes = new Map();
        this.recyclingPromises = new Map();
        this.stopGenerations = new Map();
        this.listeners = new Set();
        this.logs = [];
        this.closed = false;
    }

    get records() {
        return this.repository.getRecords();
    }

    subscribe(listener) {
        if (typeof listener !== 'function') return () => {};
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    notifyChange(kind = 'state', proxyId = undefined) {
        if (this.listeners.size === 0) return;
        for (const listener of this.listeners) {
            try {
                listener({ kind, proxyId });
            } catch {
                // ignore listener errors
            }
        }
    }

    isBuiltinDirect(id) {
        return id === BUILTIN_DIRECT_PROXY_ID;
    }

    builtinDirectName() {
        return this.getLocale?.() === 'en-US'
            ? 'Direct (Bypass TUN)'
            : '本机直连';
    }

    builtinDirectRecord() {
        return {
            id: BUILTIN_DIRECT_PROXY_ID,
            name: this.builtinDirectName(),
            isBuiltin: true,
        };
    }

    find(id) {
        if (this.isBuiltinDirect(id)) {
            return this.builtinDirectRecord();
        }
        return this.repository.find(id);
    }

    summary(record) {
        const runtime = this.runtimes.get(record.id);
        if (this.isBuiltinDirect(record.id)) {
            const directSpec = this.repository.getBuiltinDirectSpec();
            const activeIface = runtime?.resolvedInterfaceName || '';
            const displayHost =
                activeIface ||
                (directSpec.interfaceName === AUTO_DIRECT_INTERFACE
                    ? ''
                    : directSpec.interfaceName);
            return {
                id: BUILTIN_DIRECT_PROXY_ID,
                name: this.builtinDirectName(),
                isBuiltin: true,
                mode: 'direct',
                protocol: 'direct',
                host: displayHost,
                port: 0,
                username: '',
                hasPassword: false,
                interfaceName: directSpec.interfaceName,
                ...(activeIface ? { activeInterfaceName: activeIface } : {}),
                dnsPreset: directSpec.dnsPreset,
                ipVersion: directSpec.ipVersion,
                preferIpv4: directSpec.ipVersion === 'ipv4',
                status: runtime?.handle
                    ? 'running'
                    : runtime?.lastError
                      ? 'error'
                      : 'stopped',
                localAddress: runtime?.handle ? runtime.localAddress : undefined,
                lastError: runtime?.lastError,
                hasRotationUrl: false,
                exitInfo: { ...(runtime?.exitInfo || { status: 'idle' }) },
            };
        }
        const { meta, credentialError } =
            this.repository.resolveSummaryMetadata(record);
        const resolvedIpVersion =
            meta?.ipVersion ||
            (meta?.mode === 'direct'
                ? meta?.preferIpv4 === false
                    ? 'dual'
                    : 'ipv4'
                : 'dual');
        return {
            id: record.id,
            name: record.name,
            ...(record.subscriptionId
                ? {
                      subscriptionId: record.subscriptionId,
                      subscriptionState: record.subscriptionState,
                  }
                : {}),
            mode: meta?.mode || 'json',
            protocol: meta?.protocol || 'sing-box',
            host: meta?.host || '',
            port: meta?.port || 0,
            username: meta?.username || '',
            hasPassword: Boolean(meta?.hasPassword),
            ...(meta?.interfaceName ? { interfaceName: meta.interfaceName } : {}),
            ...(meta?.dnsPreset ? { dnsPreset: meta.dnsPreset } : {}),
            ipVersion: resolvedIpVersion,
            ...(typeof meta?.preferIpv4 === 'boolean'
                ? { preferIpv4: meta.preferIpv4 }
                : {}),
            status: runtime?.handle
                ? 'running'
                : runtime?.lastError || credentialError
                  ? 'error'
                  : 'stopped',
            localAddress: runtime?.handle ? runtime.localAddress : undefined,
            lastError: runtime?.lastError || credentialError,
            hasRotationUrl: Boolean(meta?.hasRotationUrl),
            exitInfo: { ...(runtime?.exitInfo || { status: 'idle' }) },
        };
    }

    isRunning(id) {
        return Boolean(this.runtimes.get(id)?.handle);
    }

    list() {
        return [
            this.summary(this.builtinDirectRecord()),
            ...this.repository
                .getRecords()
                .map((record) => this.summary(record)),
        ];
    }

    async listNetworkInterfaces() {
        return this.listNetworkInterfacesImpl();
    }

    getCoreInfo() {
        return {
            ...this.core.getInfo(),
            configDirectory: this.configDirectory,
        };
    }

    getEditor(id, asJson = false) {
        if (this.isBuiltinDirect(id)) {
            const direct = this.repository.getBuiltinDirectSpec();
            return {
                mode: 'direct',
                isBuiltin: true,
                interfaceName: direct.interfaceName,
                dnsPreset: direct.dnsPreset,
                ipVersion: direct.ipVersion,
                preferIpv4: direct.ipVersion === 'ipv4',
                rotationUrl: '',
            };
        }
        const data = this.repository.decodePayload(this.find(id));
        const rotationUrl = data.rotationUrl || '';
        if (data.mode === 'direct' && !asJson) {
            const ipVersion = normalizeProxyIpVersion(
                data.direct?.ipVersion,
                data.direct?.preferIpv4 === false ? 'dual' : 'ipv4',
            );
            return {
                mode: 'direct',
                interfaceName: data.direct?.interfaceName || '',
                dnsPreset: data.direct?.dnsPreset || 'alidns',
                ipVersion,
                preferIpv4: ipVersion === 'ipv4',
                rotationUrl,
            };
        }
        const ipVersion = normalizeProxyIpVersion(data.ipVersion, 'dual');
        return data.mode === 'json' || asJson
            ? {
                  mode: 'json',
                  config: JSON.stringify(data.config, null, 2),
                  ipVersion,
                  rotationUrl,
              }
            : { mode: 'simple', ipVersion, rotationUrl };
    }

    getConfig(id, reveal = false) {
        const record = this.find(id);
        const runtime = this.runtimes.get(id);
        if (this.isBuiltinDirect(id)) {
            const directSpec = this.repository.getBuiltinDirectSpec();
            const previewInterface =
                runtime?.resolvedInterfaceName ||
                (directSpec.interfaceName === AUTO_DIRECT_INTERFACE
                    ? 'auto-physical-interface'
                    : directSpec.interfaceName);
            const config =
                runtime?.handle && runtime.config
                    ? runtime.config
                    : buildSingboxConfig(
                          directProxyToConfig({
                              ...directSpec,
                              interfaceName: previewInterface,
                          }),
                          runtime?.port || 0,
                          { allowDirect: true },
                      );
            return {
                json: JSON.stringify(
                    reveal ? config : redactConfig(config),
                    null,
                    2,
                ),
                redacted: !reveal,
                running: Boolean(runtime?.handle),
                sourcePath: this.repository.sourcePath,
                coreVersion: this.core.getInfo().version,
            };
        }
        const decoded = this.repository.decodePayload(record);
        const effectiveSpec =
            decoded.mode === 'direct' && decoded.direct
                ? directProxyToConfig(decoded.direct)
                : decoded.config;
        const ipVersion =
            decoded.mode === 'direct'
                ? undefined
                : normalizeProxyIpVersion(decoded.ipVersion, 'dual');
        const config =
            runtime?.handle && runtime.config
                ? runtime.config
                : buildSingboxConfig(effectiveSpec, runtime?.port || 0, {
                      allowDirect: decoded.mode === 'direct',
                      ipVersion,
                  });
        return {
            json: JSON.stringify(
                reveal ? config : redactConfig(config),
                null,
                2,
            ),
            redacted: !reveal,
            running: Boolean(runtime?.handle),
            sourcePath: this.repository.sourcePath,
            coreVersion: this.core.getInfo().version,
        };
    }

    assertStopped(id) {
        const runtime = this.runtimes.get(id);
        if (
            runtime?.handle ||
            runtime?.starting ||
            runtime?.stopping ||
            this.recyclingPromises.has(id)
        ) {
            const error = new Error('请先停止此代理，再修改或删除');
            error.code = 'PROXY_IN_USE';
            throw error;
        }
    }

    parseUnifiedPasteInput(rawConfig) {
        const text = typeof rawConfig === 'string' ? rawConfig.trim() : '';
        if (!text) {
            throw new Error(
                '请粘贴代理链接、Clash YAML 或 sing-box JSON 配置',
            );
        }
        const isSingleLine = !text.includes('\n') && !text.includes('\r');
        if (isSingleLine) {
            if (isAdvancedProxyUri(text)) {
                const parsed = parseProxyUriToOutbound(text);
                return {
                    mode: 'json',
                    config: normalizeProxyConfig(parsed.config),
                };
            }
            if (
                isSingleLineClashFlow(text) ||
                text.startsWith('{') ||
                text.startsWith('[')
            ) {
                return {
                    mode: 'json',
                    config: normalizeProxyConfig(text),
                };
            }
            try {
                const simple = parseProxyLine(text);
                return {
                    mode: 'simple',
                    simple,
                    config: simpleProxyToConfig(simple),
                };
            } catch (lineError) {
                try {
                    return {
                        mode: 'json',
                        config: normalizeProxyConfig(text),
                    };
                } catch {
                    throw lineError;
                }
            }
        }
        return {
            mode: 'json',
            config: normalizeProxyConfig(text),
        };
    }

    async save(input) {
        if (this.closed) throw new Error('代理服务正在退出');
        if (!input || typeof input !== 'object' || Array.isArray(input))
            throw new Error('代理配置无效');

        if (this.isBuiltinDirect(input.id)) {
            this.assertStopped(BUILTIN_DIRECT_PROXY_ID);
            const direct = normalizeDirectProxySpec(
                {
                    interfaceName: input.interfaceName,
                    dnsPreset: input.dnsPreset,
                    ipVersion: input.ipVersion,
                    preferIpv4: input.preferIpv4,
                },
                { allowAutoInterface: true },
            );
            const previewInterface =
                direct.interfaceName === AUTO_DIRECT_INTERFACE
                    ? 'auto-physical-interface'
                    : direct.interfaceName;
            await this.core.check(
                buildSingboxConfig(
                    directProxyToConfig({
                        ...direct,
                        interfaceName: previewInterface,
                    }),
                    0,
                    { allowDirect: true },
                ),
            );
            if (this.closed) throw new Error('代理服务正在退出');
            this.assertStopped(BUILTIN_DIRECT_PROXY_ID);
            this.repository.saveBuiltinDirectSpec(direct);
            this.runtimes.delete(BUILTIN_DIRECT_PROXY_ID);
            this.addLog(
                BUILTIN_DIRECT_PROXY_ID,
                'info',
                '本机直连配置校验通过并已保存',
            );
            this.notifyChange('state', BUILTIN_DIRECT_PROXY_ID);
            return this.summary(this.builtinDirectRecord());
        }

        const previous = input.id ? this.find(input.id) : undefined;
        if (previous) this.assertStopped(previous.id);
        const name = validateName(input.name);
        let previousDecoded;
        if (previous) {
            try {
                previousDecoded = this.repository.decodePayload(previous);
            } catch {
                previousDecoded = undefined;
            }
        }
        let data;
        if (input.mode === 'direct') {
            const direct = normalizeDirectProxySpec({
                interfaceName: input.interfaceName,
                dnsPreset: input.dnsPreset,
                ipVersion: input.ipVersion,
                preferIpv4: input.preferIpv4,
            });
            data = {
                mode: 'direct',
                direct,
                config: directProxyToConfig(direct),
            };
        } else if (input.mode === 'paste') {
            data = this.parseUnifiedPasteInput(input.config);
        } else if (input.mode === 'json' || input.mode === 'yaml') {
            data = { mode: 'json', config: normalizeProxyConfig(input.config) };
        } else if (input.mode === 'line' && isAdvancedProxyUri(input.line)) {
            const parsed = parseProxyUriToOutbound(input.line);
            data = {
                mode: 'json',
                config: normalizeProxyConfig(parsed.config),
            };
        } else if (input.mode === 'line' && isSingleLineClashFlow(input.line)) {
            data = {
                mode: 'json',
                config: normalizeProxyConfig(input.line),
            };
        } else {
            let simple;
            if (input.mode === 'line') {
                simple = parseProxyLine(input.line);
            } else {
                if (input.mode && input.mode !== 'simple')
                    throw new Error('代理输入方式无效');
                const oldSimple =
                    input.password === undefined && previous
                        ? previousDecoded?.simple
                        : undefined;
                simple = {
                    protocol: input.protocol,
                    host: input.host,
                    port: input.port,
                    username: input.username ?? '',
                    password: input.password ?? oldSimple?.password ?? '',
                };
            }
            data = {
                mode: 'simple',
                simple,
                config: simpleProxyToConfig(simple),
            };
        }
        if (!this.repository.encryptionAvailable())
            throw new Error('系统安全存储不可用，无法保存代理配置');
        if (data.mode !== 'direct') {
            const ipVersion = normalizeProxyIpVersion(
                input.ipVersion !== undefined
                    ? input.ipVersion
                    : previousDecoded?.ipVersion,
                'dual',
            );
            if (ipVersion !== 'dual') {
                data.ipVersion = ipVersion;
            } else {
                delete data.ipVersion;
            }
        }
        const previousRotationUrl = previousDecoded?.rotationUrl || '';
        const rotationUrl =
            data.mode === 'direct'
                ? ''
                : input.rotationUrl !== undefined
                  ? validateProxyRotationUrl(input.rotationUrl)
                  : previousRotationUrl;
        if (rotationUrl) {
            data.rotationUrl = rotationUrl;
        } else {
            delete data.rotationUrl;
        }
        await this.core.check(
            buildSingboxConfig(data.config, 0, {
                allowDirect: data.mode === 'direct',
                ipVersion:
                    data.mode === 'direct'
                        ? undefined
                        : normalizeProxyIpVersion(data.ipVersion, 'dual'),
            }),
        );
        if (this.closed) throw new Error('代理服务正在退出');
        if (previous) this.assertStopped(previous.id);
        const encrypted = this.repository.encryptPayload(data);
        const record = {
            id: previous?.id || randomUUID(),
            name,
            payload: encrypted,
            version: 2,
        };
        this.repository.saveRecord(record, data, Boolean(previous));
        this.runtimes.delete(record.id);
        this.addLog(record.id, 'info', 'sing-box 配置校验通过，已加密保存');
        this.notifyChange('state', record.id);
        return this.summary(record);
    }

    async batchImport({ text, namePrefix = '代理', skipDuplicates = true } = {}) {
        if (this.closed) throw new Error('代理服务正在退出');
        const existingKeys = [];
        for (const record of this.repository.getRecords()) {
            const { meta } = this.repository.resolveSummaryMetadata(record);
            if (meta && meta.host && meta.port) {
                existingKeys.push(
                    meta.endpointKey ||
                        buildProxyEndpointKey({
                            protocol: meta.protocol,
                            host: meta.host,
                            port: meta.port,
                            username: meta.username,
                        }),
                );
            }
        }
        const parsed = parseBatchProxyText(text, {
            namePrefix,
            existingKeys,
        });
        const imported = [];
        const skippedDuplicates = [];
        const errors = [...parsed.errors];
        const candidates = [];

        for (const item of parsed.items) {
            if (item.duplicate && skipDuplicates) {
                skippedDuplicates.push({
                    lineNumber: item.lineNumber,
                    name: item.name,
                    host: item.host ?? item.simple?.host ?? '',
                    port: item.port ?? item.simple?.port ?? 0,
                });
                continue;
            }
            candidates.push(item);
        }

        if (candidates.length > 0) {
            const outcomes = await runWithConcurrency(
                candidates,
                BATCH_CHECK_CONCURRENCY,
                async (item) => {
                    if (this.closed) {
                        return {
                            ok: false,
                            item,
                            error: '代理服务正在退出',
                        };
                    }
                    try {
                        const name = validateName(item.name);
                        let data;
                        if (
                            item.mode === 'json' ||
                            isAdvancedProxyUri(item.line)
                        ) {
                            const parsedUri =
                                item.parsed ||
                                parseProxyUriToOutbound(item.line);
                            data = {
                                mode: 'json',
                                config: normalizeProxyConfig(parsedUri.config),
                            };
                        } else {
                            const simple =
                                item.simple || parseProxyLine(item.line);
                            data = {
                                mode: 'simple',
                                simple,
                                config: simpleProxyToConfig(simple),
                            };
                        }
                        if (!this.repository.encryptionAvailable()) {
                            throw new Error(
                                '系统安全存储不可用，无法保存代理配置',
                            );
                        }
                        await this.core.check(
                            buildSingboxConfig(data.config, 0),
                        );
                        if (this.closed) {
                            throw new Error('代理服务正在退出');
                        }
                        const encrypted = this.repository.encryptPayload(data);
                        const record = {
                            id: randomUUID(),
                            name,
                            payload: encrypted,
                            version: 2,
                        };
                        return {
                            ok: true,
                            item,
                            record,
                            meta: extractSummaryMetadata(data),
                        };
                    } catch (error) {
                        return {
                            ok: false,
                            item,
                            error:
                                error instanceof Error
                                    ? error.message
                                    : '代理保存失败',
                        };
                    }
                },
            );

            if (this.closed) {
                throw new Error('代理服务正在退出');
            }

            const newRecords = [];
            const newMetaEntries = [];
            for (const outcome of outcomes) {
                if (outcome.ok) {
                    newRecords.push(outcome.record);
                    newMetaEntries.push({
                        id: outcome.record.id,
                        token: `v2:${outcome.record.payload}`,
                        meta: outcome.meta,
                    });
                } else {
                    errors.push({
                        lineNumber: outcome.item.lineNumber,
                        raw: (
                            outcome.item.safeRaw ||
                            redactProxyUri(outcome.item.line)
                        ).slice(0, 120),
                        error: outcome.error,
                    });
                }
            }

            if (newRecords.length > 0) {
                this.repository.appendBatch(newRecords, newMetaEntries);
                for (const record of newRecords) {
                    this.addLog(
                        record.id,
                        'info',
                        'sing-box 配置校验通过，已加密保存',
                    );
                    imported.push(this.summary(record));
                }
                this.notifyChange('state');
            }
        }

        return {
            imported,
            skippedDuplicates,
            errors,
        };
    }

    async remove(id) {
        if (this.isBuiltinDirect(id)) {
            throw new Error('内置本机直连不可删除');
        }
        this.find(id);
        this.assertStopped(id);
        this.repository.removeRecord(id);
        this.runtimes.delete(id);
        this.stopGenerations.delete(id);
        this.clearLogs(id);
        this.notifyChange('state', id);
    }

    addLog(proxyId, level, message, options = {}) {
        const time = new Date().toISOString();
        this.logs.push({
            id: randomUUID(),
            proxyId,
            time,
            level,
            message,
        });
        if (this.logs.length > MAX_LOGS)
            this.logs.splice(0, this.logs.length - MAX_LOGS);
        this.notifyChange('log', proxyId);

        const persistAudit =
            options.persistAudit !== undefined
                ? Boolean(options.persistAudit)
                : true;
        if (
            this.onAuditEvent &&
            (persistAudit || level === 'error' || level === 'warn')
        ) {
            try {
                const normalizedLevel =
                    level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'info';
                let mergedDuplicates = 0;
                if (normalizedLevel === 'error' || normalizedLevel === 'warn') {
                    const dedupBody = String(message || '')
                        .replace(/，?耗时\s*[0-9.]+(?:h|m(?!s)|s|ms|µs|us|ns)/g, '')
                        .trim();
                    const verdict = this.auditBurstDeduper.evaluate(
                        `${proxyId}|${normalizedLevel}|${dedupBody}`,
                        this.now(),
                    );
                    if (!verdict.emit) {
                        return;
                    }
                    mergedDuplicates = verdict.mergedPrevious;
                }
                const record = this.isBuiltinDirect(proxyId)
                    ? this.builtinDirectRecord()
                    : this.repository?.findById?.(proxyId) ||
                      this.repository?.getRecords?.()?.find((item) => item.id === proxyId) ||
                      null;
                const proxyName = record?.name || undefined;
                const prefix = proxyName ? `[${proxyName}] ` : '';
                const formattedMessage =
                    prefix && !String(message).startsWith(prefix)
                        ? `${prefix}${message}`
                        : String(message);
                const mergedDetails =
                    options.details && typeof options.details === 'object'
                        ? {
                              ...options.details,
                              ...(mergedDuplicates > 0 ? { mergedDuplicates } : {}),
                          }
                        : mergedDuplicates > 0
                          ? { mergedDuplicates }
                          : undefined;
                this.onAuditEvent({
                    time,
                    level: normalizedLevel,
                    category: 'proxy',
                    actor: options.actor || 'system',
                    action: options.action || 'proxy.event',
                    outcome: normalizedLevel === 'error' ? 'error' : 'ok',
                    proxyId,
                    proxyName,
                    ...(typeof options.durationMs === 'number' &&
                    Number.isFinite(options.durationMs)
                        ? { durationMs: options.durationMs }
                        : {}),
                    message: formattedMessage,
                    ...(mergedDetails ? { details: mergedDetails } : {}),
                });
            } catch {
                // ignore audit sink error
            }
        }
    }

    getLogs(id) {
        return this.logs
            .filter((item) => !id || item.proxyId === id)
            .map((item) => ({ ...item }));
    }

    clearLogs(id) {
        this.logs = id ? this.logs.filter((item) => item.proxyId !== id) : [];
        this.notifyChange('log', id);
    }

    async rotateProxyIp(id) {
        if (this.closed) throw new Error('代理服务正在退出');
        if (this.isBuiltinDirect(id)) {
            throw new Error('此代理尚未配置换 IP 链接');
        }
        const record = this.find(id);
        const data = this.repository.decodePayload(record);
        const rotationUrl = data.rotationUrl
            ? validateProxyRotationUrl(data.rotationUrl)
            : '';
        if (!rotationUrl) {
            throw new Error('此代理尚未配置换 IP 链接');
        }
        const res = await triggerProxyRotation(rotationUrl);
        this.addLog(id, 'info', `已触发换 IP 请求（HTTP ${res.statusCode}）`);
        const runtime = this.runtimes.get(id);
        let exitInfo;
        if (runtime?.handle && !runtime.stopping) {
            await new Promise((r) => setTimeout(r, 900));
            exitInfo = await this.refreshExitInfo(id, { force: true });
        }
        return {
            ok: true,
            statusCode: res.statusCode,
            exitInfo,
        };
    }

    exportDecryptedProxiesForBackup() {
        const list = this.repository.getRecords().map((record) => ({
            id: record.id,
            name: record.name,
            data: this.repository.decodePayload(record),
        }));
        const customBuiltin = this.repository.store.get('builtinDirect', null);
        if (customBuiltin && typeof customBuiltin === 'object') {
            const direct = this.repository.getBuiltinDirectSpec();
            list.push({
                id: BUILTIN_DIRECT_PROXY_ID,
                name: this.builtinDirectName(),
                data: { mode: 'direct', direct },
            });
        }
        return list;
    }

    importProxiesFromBackup(items) {
        if (!Array.isArray(items) || items.length === 0) {
            return { restoredCount: 0, skippedCount: 0 };
        }
        if (!this.repository.encryptionAvailable()) {
            throw new Error('系统安全存储不可用，无法导入备份代理配置');
        }
        const existingIds = new Set(
            this.repository.getRecords().map((record) => record.id),
        );
        const newRecords = [];
        const newMetaEntries = [];
        let skippedCount = 0;
        let builtinRestored = false;

        for (const item of items) {
            const id =
                typeof item?.id === 'string' && item.id.trim()
                    ? item.id.trim()
                    : randomUUID();
            if (this.isBuiltinDirect(id)) {
                const rawDirect = item?.data?.direct;
                if (rawDirect && typeof rawDirect === 'object') {
                    this.repository.saveBuiltinDirectSpec(rawDirect);
                    builtinRestored = true;
                }
                continue;
            }
            if (existingIds.has(id)) {
                skippedCount += 1;
                continue;
            }
            const name = validateName(item?.name || 'Imported Proxy');
            const rawData = item?.data;
            if (!rawData || typeof rawData !== 'object') {
                skippedCount += 1;
                continue;
            }
            let normalizedData;
            if (rawData.mode === 'direct' && rawData.direct) {
                const direct = normalizeDirectProxySpec(rawData.direct);
                normalizedData = {
                    mode: 'direct',
                    direct,
                    config: directProxyToConfig(direct),
                };
            } else {
                const config = normalizeProxyConfig(rawData.config);
                const ipVersion = normalizeProxyIpVersion(
                    rawData.ipVersion,
                    'dual',
                );
                normalizedData = {
                    mode:
                        rawData.mode === 'simple' && rawData.simple
                            ? 'simple'
                            : 'json',
                    ...(rawData.simple ? { simple: rawData.simple } : {}),
                    config,
                    ...(ipVersion !== 'dual' ? { ipVersion } : {}),
                    ...(rawData.rotationUrl
                        ? {
                              rotationUrl: validateProxyRotationUrl(
                                  rawData.rotationUrl,
                              ),
                          }
                        : {}),
                };
            }
            const encrypted = this.repository.encryptPayload(normalizedData);
            const record = {
                id,
                name,
                payload: encrypted,
                version: 2,
            };
            existingIds.add(id);
            newRecords.push(record);
            newMetaEntries.push({
                id: record.id,
                token: `v2:${record.payload}`,
                meta: extractSummaryMetadata(normalizedData),
            });
        }

        if (newRecords.length > 0) {
            this.repository.appendBatch(newRecords, newMetaEntries);
            this.notifyChange('state');
        } else if (builtinRestored) {
            this.notifyChange('state', BUILTIN_DIRECT_PROXY_ID);
        }
        return { restoredCount: newRecords.length, skippedCount };
    }

    cancelExitProbe(runtime) {
        runtime.exitAbort?.abort();
        runtime.exitAbort = null;
        runtime.exitProbePromise = null;
        runtime.exitInfo = { status: 'idle' };
        runtime.lastExitProbeAt = 0;
    }

    async refreshExitInfo(id, { force = false } = {}) {
        if (this.closed) throw new Error('代理服务正在退出');
        this.find(id);
        const runtime = this.runtimes.get(id);
        if (!runtime?.handle || runtime.stopping)
            throw new Error('请先启动代理，再检测出口');
        if (runtime.exitProbePromise) return runtime.exitProbePromise;
        if (
            !force &&
            runtime.exitInfo.status !== 'idle' &&
            this.now() - runtime.lastExitProbeAt < EXIT_PROBE_COOLDOWN_MS
        )
            return { ...runtime.exitInfo };

        const controller = new AbortController();
        runtime.exitAbort = controller;
        const startedAt = this.now();
        runtime.lastExitProbeAt = startedAt;
        runtime.exitInfo = { status: 'checking' };
        this.notifyChange('state', id);
        const isCurrent = () =>
            this.runtimes.get(id) === runtime &&
            runtime.exitAbort === controller &&
            !controller.signal.aborted &&
            Boolean(runtime.handle) &&
            !runtime.stopping &&
            !this.closed;
        const record = this.find(id);
        const ipVersion = this.isBuiltinDirect(id)
            ? this.repository.getBuiltinDirectSpec().ipVersion
            : this.repository.resolveSummaryMetadata(record).meta?.ipVersion ||
              'dual';
        const probeOptions = {
            signal: controller.signal,
            ...(this.getLocale ? { locale: this.getLocale() } : {}),
            ipVersion,
        };
        const pending = Promise.resolve()
            .then(() => {
                if (!isCurrent()) return null;
                return this.exitProbe(runtime.localAddress, probeOptions);
            })
            .then((result) => {
                if (isCurrent() && result) {
                    const finishedAt = this.now();
                    const latencyMs =
                        typeof result.latencyMs === 'number' &&
                        Number.isFinite(result.latencyMs) &&
                        result.latencyMs >= 0
                            ? Math.round(result.latencyMs)
                            : Math.max(0, finishedAt - startedAt);
                    runtime.exitInfo = {
                        ...result,
                        latencyMs,
                        status: 'ready',
                        checkedAt: new Date(finishedAt).toISOString(),
                    };
                    runtime.lastActiveAt = finishedAt;
                    if (runtime.staleReason === 'upstream-error') {
                        runtime.staleReason = null;
                    }
                    if (runtime.lastError) {
                        runtime.lastError = undefined;
                    }
                    this.addLog(
                        id,
                        'info',
                        `出口检测完成：${result.ip} (${latencyMs}ms)`,
                    );
                    this.notifyChange('state', id);
                }
                return { ...runtime.exitInfo };
            })
            .catch(() => {
                if (isCurrent()) {
                    runtime.exitInfo = {
                        status: 'error',
                        error: '出口检测失败，请稍后重试',
                        checkedAt: new Date(this.now()).toISOString(),
                    };
                    if (!runtime.staleReason) {
                        runtime.staleReason = 'upstream-error';
                    }
                    this.addLog(
                        id,
                        'error',
                        '出口检测失败，请稍后重试；代理服务仍在运行',
                    );
                    this.notifyChange('state', id);
                }
                return { ...runtime.exitInfo };
            })
            .finally(() => {
                if (runtime.exitProbePromise === pending) {
                    runtime.exitProbePromise = null;
                    runtime.exitAbort = null;
                }
            });
        runtime.exitProbePromise = pending;
        return pending;
    }

    touchActivity(id) {
        const runtime = this.runtimes.get(id);
        if (runtime?.handle && !runtime.stopping) {
            runtime.lastActiveAt = this.now();
        }
    }

    markAllStale(reason = 'system-resume') {
        for (const runtime of this.runtimes.values()) {
            if (runtime?.handle && !runtime.stopping) {
                runtime.staleReason = reason;
            }
        }
    }

    getStaleReason(id) {
        const runtime = this.runtimes.get(id);
        if (!runtime?.handle || runtime.stopping) return null;
        if (runtime.staleReason) return runtime.staleReason;
        const baseline = runtime.lastActiveAt || runtime.startedAt || 0;
        if (
            this.idleRecycleMs > 0 &&
            baseline > 0 &&
            this.now() - baseline >= this.idleRecycleMs
        ) {
            return 'idle-timeout';
        }
        return null;
    }

    async ensureFresh(id, { isInUse } = {}) {
        if (this.closed) throw new Error('代理服务正在退出');
        this.find(id);
        const stopGen = this.stopGenerations.get(id) || 0;

        const inflightRecycle = this.recyclingPromises.get(id);
        if (inflightRecycle) return inflightRecycle;

        const runtime = this.runtimes.get(id);
        if (runtime?.stopping) {
            await runtime.stopping;
            if (
                this.closed ||
                (this.stopGenerations.get(id) || 0) !== stopGen
            ) {
                throw new Error('代理服务启动已取消');
            }
            return this.ensureFresh(id, { isInUse });
        }
        if (runtime?.starting) return runtime.starting;
        if (!runtime?.handle) return this.ensureStartedInternal(id);

        const staleReason = this.getStaleReason(id);
        if (!staleReason) {
            this.touchActivity(id);
            return runtime.localAddress;
        }

        let inUse = false;
        if (typeof isInUse === 'function') {
            try {
                inUse = Boolean(await isInUse(id));
            } catch {
                inUse = true;
            }
        }

        if (this.closed) throw new Error('代理服务正在退出');
        if ((this.stopGenerations.get(id) || 0) !== stopGen) {
            throw new Error('代理服务启动已取消');
        }
        const concurrentRecycle = this.recyclingPromises.get(id);
        if (concurrentRecycle) return concurrentRecycle;

        const current = this.runtimes.get(id);
        if (current?.stopping) {
            await current.stopping;
            if (
                this.closed ||
                (this.stopGenerations.get(id) || 0) !== stopGen
            ) {
                throw new Error('代理服务启动已取消');
            }
            return this.ensureFresh(id, { isInUse });
        }
        if (current?.starting) return current.starting;
        if (!current?.handle) return this.ensureStartedInternal(id);

        if (inUse) {
            this.touchActivity(id);
            return current.localAddress;
        }

        const currentReason = this.getStaleReason(id);
        if (!currentReason) {
            this.touchActivity(id);
            return current.localAddress;
        }

        let startRecycle;
        const recycleTask = new Promise((resolve, reject) => {
            startRecycle = () =>
                (async () => {
                    const logMessage =
                        currentReason === 'system-resume'
                            ? '检测到系统从休眠恢复，正在重建 sing-box 通道'
                            : currentReason === 'upstream-error'
                              ? '检测到代理先前出现连接异常，正在重建 sing-box 通道'
                              : '检测到代理长时间闲置，正在重建 sing-box 通道以避免首开卡顿';
                    this.addLog(id, 'info', logMessage);
                    await this.stopInternal(id);
                    if (this.closed) throw new Error('代理服务正在退出');
                    if ((this.stopGenerations.get(id) || 0) !== stopGen) {
                        throw new Error('代理服务启动已取消');
                    }
                    return await this.ensureStartedInternal(id);
                })().then(resolve, reject);
        });

        this.recyclingPromises.set(id, recycleTask);
        startRecycle();
        try {
            return await recycleTask;
        } finally {
            if (this.recyclingPromises.get(id) === recycleTask) {
                this.recyclingPromises.delete(id);
            }
        }
    }

    async ensureStarted(id) {
        if (this.closed) throw new Error('代理服务正在退出');
        this.find(id);
        const inflightRecycle = this.recyclingPromises.get(id);
        if (inflightRecycle) return inflightRecycle;
        return this.ensureStartedInternal(id);
    }

    async ensureStartedInternal(id) {
        if (this.closed) throw new Error('代理服务正在退出');
        const record = this.find(id);
        let runtime = this.runtimes.get(id);
        if (runtime?.stopping) {
            await runtime.stopping;
            return this.ensureStartedInternal(id);
        }
        if (runtime?.starting) return runtime.starting;
        if (runtime?.handle) {
            runtime.lastActiveAt = this.now();
            return runtime.localAddress;
        }
        runtime = {
            handle: null,
            starting: null,
            stopping: null,
            lastError: undefined,
            port: 0,
            localAddress: undefined,
            config: null,
            startedAt: 0,
            lastActiveAt: 0,
            staleReason: null,
            exitInfo: { status: 'idle' },
            exitProbePromise: null,
            exitAbort: null,
            lastExitProbeAt: 0,
            interfaceWatcher: null,
            disconnectReason: null,
        };
        this.runtimes.set(id, runtime);
        runtime.starting = this.start(record, runtime);
        try {
            return await runtime.starting;
        } finally {
            runtime.starting = null;
        }
    }

    clearInterfaceWatcher(runtime) {
        if (runtime?.interfaceWatcher) {
            clearInterval(runtime.interfaceWatcher);
            runtime.interfaceWatcher = null;
        }
    }

    async start(record, runtime) {
        let exited = false;
        try {
            const isBuiltin = this.isBuiltinDirect(record.id);
            let isDirect = false;
            let boundInterface = '';
            let effectiveSpec;
            let ipVersion;

            if (isBuiltin) {
                isDirect = true;
                const directSpec = this.repository.getBuiltinDirectSpec();
                if (directSpec.interfaceName === AUTO_DIRECT_INTERFACE) {
                    const interfaces = await this.listNetworkInterfacesImpl();
                    const chosen =
                        (Array.isArray(interfaces) ? interfaces : []).find(
                            (item) => item?.recommended,
                        ) ||
                        (Array.isArray(interfaces) ? interfaces : []).find(
                            (item) => item?.isPhysical && item?.isUp,
                        );
                    if (!chosen?.name) {
                        throw new Error(
                            '未检测到可用的在线物理网卡，已阻断直连启动以防止回退到系统 TUN',
                        );
                    }
                    boundInterface = chosen.name;
                } else {
                    boundInterface = directSpec.interfaceName;
                    if (!this.isInterfaceAvailable(boundInterface)) {
                        throw new Error(
                            `所选直连网卡「${boundInterface}」当前不可用或已断开，已阻断启动以防止回退到系统 TUN`,
                        );
                    }
                }
                runtime.resolvedInterfaceName = boundInterface;
                effectiveSpec = directProxyToConfig({
                    ...directSpec,
                    interfaceName: boundInterface,
                });
            } else {
                const decoded = this.repository.decodePayload(record);
                isDirect = decoded.mode === 'direct';
                boundInterface = isDirect
                    ? decoded.direct?.interfaceName ||
                      decoded.config?.outbounds?.[0]?.bind_interface ||
                      ''
                    : '';

                if (isDirect) {
                    if (
                        !boundInterface ||
                        !this.isInterfaceAvailable(boundInterface)
                    ) {
                        throw new Error(
                            `所选直连网卡「${boundInterface || '未知'}」当前不可用或已断开，已阻断启动以防止回退到系统 TUN`,
                        );
                    }
                }
                effectiveSpec =
                    isDirect && decoded.direct
                        ? directProxyToConfig(decoded.direct)
                        : decoded.config;
                ipVersion = isDirect
                    ? undefined
                    : normalizeProxyIpVersion(decoded.ipVersion, 'dual');
            }

            runtime.port = await reserveEphemeralLoopbackPort();
            runtime.config = buildSingboxConfig(effectiveSpec, runtime.port, {
                allowDirect: isDirect,
                ipVersion,
            });
            runtime.disconnectReason = null;
            await this.core.check(runtime.config);
            const handle = await this.core.start(runtime.config, {
                onLog: ({ level, message, durationMs, details }) => {
                    this.addLog(record.id, level, message, {
                        persistAudit: level === 'error' || level === 'warn',
                        action: 'proxy.singbox',
                        durationMs,
                        details,
                    });
                    if (level === 'error') {
                        const isDirectDestinationError =
                            isDirect && details?.stage !== 'inbound_bind';
                        if (!isDirectDestinationError) {
                            runtime.lastError = message;
                            if (!runtime.staleReason) {
                                runtime.staleReason = 'upstream-error';
                            }
                            this.notifyChange('state', record.id);
                        }
                    }
                },
                onExit: ({ unexpected }) => {
                    exited = true;
                    this.clearInterfaceWatcher(runtime);
                    this.cancelExitProbe(runtime);
                    runtime.handle = null;
                    runtime.localAddress = undefined;
                    runtime.resolvedInterfaceName = undefined;
                    runtime.config = null;
                    runtime.startedAt = 0;
                    runtime.lastActiveAt = 0;
                    runtime.staleReason = null;
                    if (runtime.disconnectReason) {
                        runtime.lastError = runtime.disconnectReason;
                        runtime.disconnectReason = null;
                    } else if (unexpected) {
                        runtime.lastError =
                            'sing-box 意外退出，浏览器代理连接已中断；请关闭环境后重新启动';
                        this.addLog(record.id, 'error', runtime.lastError);
                    }
                    this.notifyChange('state', record.id);
                },
            });
            if (exited || this.closed) {
                await handle.stop();
                throw new Error('代理服务启动已取消');
            }
            const startedAt = this.now();
            runtime.handle = handle;
            runtime.localAddress = `http://127.0.0.1:${runtime.port}`;
            runtime.startedAt = startedAt;
            runtime.lastActiveAt = startedAt;
            runtime.staleReason = null;
            runtime.lastError = undefined;
            if (isDirect && boundInterface && this.directWatchIntervalMs > 0) {
                runtime.interfaceWatcher = setInterval(() => {
                    if (
                        this.closed ||
                        !runtime.handle ||
                        runtime.stopping ||
                        runtime.disconnectReason
                    ) {
                        this.clearInterfaceWatcher(runtime);
                        return;
                    }
                    if (!this.isInterfaceAvailable(boundInterface)) {
                        this.clearInterfaceWatcher(runtime);
                        const reason = `绑定的直连网卡「${boundInterface}」已断开或更换，已自动停止服务以阻断连接`;
                        runtime.disconnectReason = reason;
                        runtime.lastError = reason;
                        this.addLog(record.id, 'error', reason);
                        void handle.stop().catch(() => {});
                    }
                }, this.directWatchIntervalMs);
                runtime.interfaceWatcher.unref?.();
            }
            this.addLog(
                record.id,
                'info',
                isDirect
                    ? `sing-box 直连通道已启动 ${runtime.localAddress}（绑定网卡：${boundInterface}）`
                    : `sing-box 已启动 ${runtime.localAddress}`,
            );
            this.notifyChange('state', record.id);
            void this.refreshExitInfo(record.id).catch(() => {});
            return runtime.localAddress;
        } catch (error) {
            this.clearInterfaceWatcher(runtime);
            runtime.resolvedInterfaceName = undefined;
            runtime.config = null;
            runtime.lastError = resolveSafeStartError(error);
            this.addLog(record.id, 'error', runtime.lastError);
            this.notifyChange('state', record.id);
            throw new Error(runtime.lastError);
        }
    }

    async stop(id) {
        this.find(id);
        this.stopGenerations.set(id, (this.stopGenerations.get(id) || 0) + 1);
        const inflightRecycle = this.recyclingPromises.get(id);
        if (inflightRecycle) {
            await inflightRecycle.catch(() => {});
        }
        return this.stopInternal(id);
    }

    async stopInternal(id) {
        this.find(id);
        const runtime = this.runtimes.get(id);
        if (!runtime) return;
        if (runtime.stopping) return runtime.stopping;
        runtime.stopping = (async () => {
            this.clearInterfaceWatcher(runtime);
            this.cancelExitProbe(runtime);
            if (runtime.starting) await runtime.starting.catch(() => {});
            this.clearInterfaceWatcher(runtime);
            this.cancelExitProbe(runtime);
            if (runtime.handle) {
                await runtime.handle.stop();
                runtime.handle = null;
                runtime.localAddress = undefined;
                runtime.resolvedInterfaceName = undefined;
                runtime.config = null;
                runtime.startedAt = 0;
                runtime.lastActiveAt = 0;
                runtime.staleReason = null;
                this.addLog(id, 'info', 'sing-box 已停止');
            }
            runtime.lastError = undefined;
            this.notifyChange('state', id);
        })();
        try {
            await runtime.stopping;
        } finally {
            runtime.stopping = null;
        }
    }

    async closeAll() {
        this.closed = true;
        const ids = [
            ...(this.runtimes.has(BUILTIN_DIRECT_PROXY_ID)
                ? [BUILTIN_DIRECT_PROXY_ID]
                : []),
            ...this.repository.getRecords().map((record) => record.id),
        ];
        await Promise.all(ids.map((id) => this.stop(id)));
        this.repository.clearCache();
    }
}

export { ProxyService as ProxyManager };
