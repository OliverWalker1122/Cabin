import test from 'node:test';
import assert from 'node:assert/strict';
import {
    isLikelyVirtualInterface,
    normalizeAndRankNetworkInterfaces,
} from '../electron/domain/networkInterfacePolicy.js';
import {
    AUTO_DIRECT_INTERFACE,
    BUILTIN_DIRECT_PROXY_ID,
    buildSingboxConfig,
    directProxyToConfig,
    isExplicitDirectProxyConfig,
    normalizeDirectProxySpec,
    normalizeProxyConfig,
} from '../electron/domain/singboxConfig.js';
import {
    collectOsNetworkInterfaces,
    isHostInterfaceAvailable,
} from '../electron/drivers/networkInterfaceDiscovery.js';
import { ProxyService } from '../electron/services/proxyService.js';

function createMemoryStore() {
    const map = new Map();
    return {
        get: (key, fallback) => (map.has(key) ? structuredClone(map.get(key)) : fallback),
        set: (key, value) => map.set(key, structuredClone(value)),
    };
}

function createFakeSecretStorage() {
    return {
        isEncryptionAvailable: () => true,
        encryptString: (text) => Buffer.from(`enc:${text}`, 'utf8'),
        decryptString: (buf) => {
            const raw = buf.toString('utf8');
            if (!raw.startsWith('enc:')) throw new Error('corrupt');
            return raw.slice(4);
        },
    };
}

test('L0 networkInterfacePolicy separates physical NICs from TUN/VM adapters and recommends online physical adapter', () => {
    assert.equal(isLikelyVirtualInterface({ name: 'Mihomo', description: 'Meta Tunnel' }), true);
    assert.equal(isLikelyVirtualInterface({ name: 'Tailscale', description: 'Tailscale Tunnel' }), true);
    assert.equal(isLikelyVirtualInterface({ name: 'utun3' }), true);
    assert.equal(isLikelyVirtualInterface({ name: 'vEthernet (Default Switch)', virtual: true }), true);
    assert.equal(
        isLikelyVirtualInterface({
            name: '以太网',
            description: 'Realtek Gaming 2.5GbE Family Controller',
            virtual: false,
        }),
        false,
    );

    const ranked = normalizeAndRankNetworkInterfaces([
        { name: 'Mihomo', description: 'Meta Tunnel', virtual: true, isUp: true, hasIpv4: true, hasDefaultRoute: true },
        { name: 'Tailscale', description: 'Tailscale Tunnel', virtual: true, isUp: true, hasIpv4: true },
        { name: 'VMware Network Adapter VMnet8', virtual: true, isUp: true, hasIpv4: true },
        { name: 'WLAN', description: 'Intel Wi-Fi 6E', virtual: false, isUp: false },
        {
            name: '以太网',
            description: 'Realtek Gaming 2.5GbE Family Controller',
            virtual: false,
            isUp: true,
            hasIpv4: true,
            hasIpv6: true,
            hasDefaultRoute: true,
        },
    ]);

    assert.equal(ranked[0].name, '以太网');
    assert.equal(ranked[0].isPhysical, true);
    assert.equal(ranked[0].recommended, true);
    assert.equal(ranked[1].name, 'WLAN');
    assert.equal(ranked[1].isPhysical, true);
    assert.equal(ranked[1].recommended, false);
    assert.ok(ranked.slice(2).every((item) => item.isPhysical === false && item.recommended === false));
});

test('L0 directProxyToConfig builds interface-bound DoH direct config while keeping regular proxy config Fail-Closed', () => {
    const spec = normalizeDirectProxySpec({
        interfaceName: '以太网',
        dnsPreset: 'alidns',
        preferIpv4: true,
    });
    assert.deepEqual(spec, {
        interfaceName: '以太网',
        dnsPreset: 'alidns',
        ipVersion: 'ipv4',
        preferIpv4: true,
    });

    const autoSpec = normalizeDirectProxySpec(
        {
            interfaceName: AUTO_DIRECT_INTERFACE,
            dnsPreset: 'cloudflare',
            ipVersion: 'ipv6',
        },
        { allowAutoInterface: true },
    );
    assert.deepEqual(autoSpec, {
        interfaceName: AUTO_DIRECT_INTERFACE,
        dnsPreset: 'cloudflare',
        ipVersion: 'ipv6',
        preferIpv4: false,
    });
    assert.throws(
        () => directProxyToConfig(autoSpec),
        /直连配置缺少具体的物理网卡名称/,
    );

    const fragment = directProxyToConfig(spec);
    assert.equal(isExplicitDirectProxyConfig(fragment), true);
    assert.equal(fragment.outbounds[0].type, 'direct');
    assert.equal(fragment.outbounds[0].bind_interface, '以太网');
    assert.equal(fragment.dns.servers[0].type, 'https');
    assert.equal(fragment.dns.servers[0].server, '223.5.5.5');
    assert.equal(fragment.dns.servers[0].bind_interface, '以太网');
    assert.equal(fragment.dns.strategy, 'ipv4_only');
    assert.equal(fragment.outbounds[0].domain_resolver.strategy, 'ipv4_only');
    assert.deepEqual(fragment.route.rules, [
        { ip_cidr: ['::/0'], action: 'reject' },
    ]);

    const ipv6Fragment = directProxyToConfig({
        interfaceName: '以太网',
        dnsPreset: 'cloudflare',
        ipVersion: 'ipv6',
    });
    assert.equal(isExplicitDirectProxyConfig(ipv6Fragment), true);
    assert.equal(ipv6Fragment.dns.strategy, 'ipv6_only');
    assert.equal(ipv6Fragment.outbounds[0].domain_resolver.strategy, 'ipv6_only');
    assert.deepEqual(ipv6Fragment.route.rules, [
        { ip_cidr: ['0.0.0.0/0'], action: 'reject' },
    ]);

    const dualStackFragment = directProxyToConfig({
        interfaceName: '以太网',
        dnsPreset: 'alidns',
        preferIpv4: false,
    });
    assert.equal(isExplicitDirectProxyConfig(dualStackFragment), true);
    assert.equal(dualStackFragment.dns.strategy, 'prefer_ipv4');
    assert.equal(dualStackFragment.route.rules, undefined);

    // Regular normalizeProxyConfig & buildSingboxConfig without allowDirect MUST still reject direct
    assert.throws(() => normalizeProxyConfig(fragment), /不允许 direct/);
    assert.throws(() => buildSingboxConfig(fragment, 39101), /不允许 direct/);

    // Explicit allowDirect compiles safely with loopback inbound
    const compiled = buildSingboxConfig(fragment, 39101, { allowDirect: true });
    assert.equal(compiled.inbounds[0].listen, '127.0.0.1');
    assert.equal(compiled.inbounds[0].listen_port, 39101);
    assert.equal(compiled.outbounds[0].bind_interface, '以太网');
    assert.equal(compiled.dns.servers[0].bind_interface, '以太网');
    assert.deepEqual(compiled.route.rules, [
        { ip_cidr: ['::/0'], action: 'reject' },
    ]);

    // Arbitrary route rules on direct configs MUST be rejected even with allowDirect
    assert.throws(
        () =>
            buildSingboxConfig(
                {
                    ...fragment,
                    route: {
                        ...fragment.route,
                        rules: [{ ip_cidr: ['0.0.0.0/0'], action: 'direct' }],
                    },
                },
                39104,
                { allowDirect: true },
            ),
        /不允许 direct/,
    );

    // Tampered direct configs (unbound interface or mismatched DNS interface or mixed outbound) MUST be rejected even with allowDirect
    assert.throws(
        () =>
            buildSingboxConfig(
                {
                    outbounds: [{ type: 'direct', tag: 'direct' }],
                    route: { final: 'direct' },
                },
                39102,
                { allowDirect: true },
            ),
        /不允许 direct/,
    );
    assert.throws(
        () =>
            buildSingboxConfig(
                {
                    ...fragment,
                    dns: { servers: [{ type: 'https', tag: 'direct-doh', server: '223.5.5.5', bind_interface: 'WLAN' }] },
                },
                39103,
                { allowDirect: true },
            ),
        /不允许 direct/,
    );
});

test('L1 networkInterfaceDiscovery ignores loopback addresses and accurately detects adapter liveness', () => {
    const fakeOsIfaces = () => ({
        Loopback: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
        以太网: [
            { address: '192.0.2.10', family: 'IPv4', internal: false },
            { address: 'fe80::1', family: 'IPv6', internal: false },
        ],
    });
    const list = collectOsNetworkInterfaces(fakeOsIfaces);
    assert.equal(list.length, 1);
    assert.equal(list[0].name, '以太网');
    assert.equal(list[0].hasIpv4, true);
    assert.equal(list[0].hasIpv6, true);

    assert.equal(isHostInterfaceAvailable('以太网', fakeOsIfaces), true);
    assert.equal(isHostInterfaceAvailable('Loopback', fakeOsIfaces), false);
    assert.equal(isHostInterfaceAvailable('WLAN', fakeOsIfaces), false);
});

test('L2 ProxyService saves direct adapter outbound, fails closed if adapter is offline, and auto-stops on mid-session disconnect', async () => {
    let adapterOnline = true;
    let checkedConfigs = [];
    let activeExitHandler = null;
    let stopCalls = 0;

    const fakeCore = {
        getInfo: () => ({ version: '1.14.4', available: true }),
        check: async (cfg) => {
            checkedConfigs.push(cfg);
        },
        start: async (_cfg, { onExit }) => {
            activeExitHandler = onExit;
            return {
                stop: async () => {
                    stopCalls += 1;
                    activeExitHandler?.({ unexpected: false });
                },
            };
        },
    };

    const service = new ProxyService({
        store: createMemoryStore(),
        secretStorage: createFakeSecretStorage(),
        core: fakeCore,
        exitProbe: async () => ({ ip: '198.51.100.42', countryCode: 'CN', timezone: 'Asia/Shanghai' }),
        isInterfaceAvailable: (name) => name === '以太网' && adapterOnline,
        directWatchIntervalMs: 30,
    });

    const saved = await service.save({
        name: '直连 · 联通',
        mode: 'direct',
        interfaceName: '以太网',
        dnsPreset: 'dnspod',
        preferIpv4: true,
    });
    assert.equal(saved.mode, 'direct');
    assert.equal(saved.protocol, 'direct');
    assert.equal(saved.interfaceName, '以太网');
    assert.equal(saved.dnsPreset, 'dnspod');
    assert.equal(checkedConfigs[0].outbounds[0].bind_interface, '以太网');
    assert.equal(checkedConfigs[0].dns.servers[0].server, '1.12.12.12');

    // Editor round-trip & config inspection
    const editorData = service.getEditor(saved.id);
    assert.equal(editorData.mode, 'direct');
    assert.equal(editorData.interfaceName, '以太网');
    assert.equal(editorData.dnsPreset, 'dnspod');
    const configView = service.getConfig(saved.id, false);
    assert.ok(configView.json.includes('"bind_interface": "以太网"'));

    // Backup export + import preserves direct mode
    const exported = service.exportDecryptedProxiesForBackup();
    const restoreService = new ProxyService({
        store: createMemoryStore(),
        secretStorage: createFakeSecretStorage(),
        core: fakeCore,
    });
    const restored = restoreService.importProxiesFromBackup(exported);
    assert.equal(restored.restoredCount, 1);
    const restoredCustom = restoreService
        .list()
        .find((item) => item.id === saved.id);
    assert.ok(restoredCustom);
    assert.equal(restoredCustom.mode, 'direct');
    assert.equal(restoredCustom.interfaceName, '以太网');

    // Pre-launch Fail-Closed when adapter is offline
    adapterOnline = false;
    await assert.rejects(
        () => service.ensureStarted(saved.id),
        /所选直连网卡「以太网」当前不可用或已断开/,
    );
    assert.equal(service.isRunning(saved.id), false);

    // Online start succeeds, then mid-session adapter disconnect triggers automatic Fail-Closed stop
    adapterOnline = true;
    const localAddr = await service.ensureStarted(saved.id);
    assert.match(localAddr, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(service.isRunning(saved.id), true);

    adapterOnline = false;
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(stopCalls, 1);
    assert.equal(service.isRunning(saved.id), false);
    const afterDrop = service.list().find((item) => item.id === saved.id);
    assert.equal(afterDrop.status, 'error');
    assert.match(afterDrop.lastError || '', /绑定的直连网卡「以太网」已断开或更换/);

    await service.closeAll();
});

test('L2 Built-in Direct proxy is always pinned, undeletable, resolves auto physical NIC Fail-Closed, and persists settings', async () => {
    let availableNics = [
        {
            name: 'Mihomo',
            isPhysical: false,
            isUp: true,
            hasIpv4: true,
            recommended: false,
        },
        {
            name: '以太网',
            isPhysical: true,
            isUp: true,
            hasIpv4: true,
            hasIpv6: false,
            recommended: true,
        },
        {
            name: 'WLAN',
            isPhysical: true,
            isUp: true,
            hasIpv4: true,
            hasIpv6: true,
            recommended: false,
        },
    ];
    let ethOnline = true;
    const startedConfigs = [];
    let stopCalls = 0;

    const fakeCore = {
        getInfo: () => ({ version: '1.14.4', available: true }),
        check: async () => {},
        start: async (cfg, { onExit }) => {
            startedConfigs.push(cfg);
            return {
                stop: async () => {
                    stopCalls += 1;
                    onExit?.({ unexpected: false });
                },
            };
        },
    };

    const store = createMemoryStore();
    const secretStorage = createFakeSecretStorage();
    const service = new ProxyService({
        store,
        secretStorage,
        core: fakeCore,
        exitProbe: async () => ({
            ip: '198.51.100.88',
            countryCode: 'CN',
            timezone: 'Asia/Shanghai',
        }),
        listNetworkInterfaces: async () => availableNics,
        isInterfaceAvailable: (name) =>
            (name === '以太网' && ethOnline) || name === 'WLAN',
        directWatchIntervalMs: 30,
    });

    // Always pinned at top with default auto + ipv4 + alidns
    const initial = service.list()[0];
    assert.equal(initial.id, BUILTIN_DIRECT_PROXY_ID);
    assert.equal(initial.isBuiltin, true);
    assert.equal(initial.mode, 'direct');
    assert.equal(initial.interfaceName, AUTO_DIRECT_INTERFACE);
    assert.equal(initial.ipVersion, 'ipv4');
    assert.equal(initial.dnsPreset, 'alidns');

    // Built-in direct cannot be deleted
    await assert.rejects(
        () => service.remove(BUILTIN_DIRECT_PROXY_ID),
        /内置本机直连不可删除/,
    );

    // Start in 'auto' mode resolves recommended physical NIC (never TUN) and watches it Fail-Closed
    const addr = await service.ensureStarted(BUILTIN_DIRECT_PROXY_ID);
    assert.match(addr, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(startedConfigs[0].outbounds[0].bind_interface, '以太网');
    assert.equal(startedConfigs[0].dns.servers[0].bind_interface, '以太网');
    const runningSummary = service.list()[0];
    assert.equal(runningSummary.status, 'running');
    assert.equal(runningSummary.activeInterfaceName, '以太网');

    // Mid-session disconnect on resolved physical NIC stops Fail-Closed
    ethOnline = false;
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(stopCalls, 1);
    assert.equal(service.isRunning(BUILTIN_DIRECT_PROXY_ID), false);
    assert.equal(service.list()[0].status, 'error');
    assert.match(
        service.list()[0].lastError || '',
        /绑定的直连网卡「以太网」已断开或更换/,
    );

    // No physical NIC available -> Fail-Closed refusal (never falls back to TUN 'Mihomo')
    availableNics = [
        {
            name: 'Mihomo',
            isPhysical: false,
            isUp: true,
            hasIpv4: true,
            recommended: false,
        },
    ];
    await assert.rejects(
        () => service.ensureStarted(BUILTIN_DIRECT_PROXY_ID),
        /未检测到可用的在线物理网卡/,
    );

    // Save customized settings (locked WLAN + cloudflare + dual) and verify reload & backup round-trip
    const updated = await service.save({
        id: BUILTIN_DIRECT_PROXY_ID,
        name: '本机直连',
        mode: 'direct',
        interfaceName: 'WLAN',
        dnsPreset: 'cloudflare',
        ipVersion: 'dual',
    });
    assert.equal(updated.isBuiltin, true);
    assert.equal(updated.interfaceName, 'WLAN');
    assert.equal(updated.dnsPreset, 'cloudflare');
    assert.equal(updated.ipVersion, 'dual');
    const editor = service.getEditor(BUILTIN_DIRECT_PROXY_ID);
    assert.equal(editor.isBuiltin, true);
    assert.equal(editor.interfaceName, 'WLAN');
    assert.equal(editor.ipVersion, 'dual');

    const reloaded = new ProxyService({ store, secretStorage, core: fakeCore });
    assert.equal(reloaded.list()[0].interfaceName, 'WLAN');
    assert.equal(reloaded.list()[0].dnsPreset, 'cloudflare');
    assert.equal(reloaded.list()[0].ipVersion, 'dual');

    const backup = service.exportDecryptedProxiesForBackup();
    const restoredService = new ProxyService({
        store: createMemoryStore(),
        secretStorage,
        core: fakeCore,
    });
    restoredService.importProxiesFromBackup(backup);
    assert.equal(restoredService.list()[0].interfaceName, 'WLAN');
    assert.equal(restoredService.list()[0].dnsPreset, 'cloudflare');
    assert.equal(restoredService.list()[0].ipVersion, 'dual');

    await service.closeAll();
});

test('L2 ProxyService forwards structured sing-box target/duration details to audit and keeps direct mode healthy on per-site timeouts', async () => {
    const store = createMemoryStore();
    const secretStorage = createFakeSecretStorage();
    const auditEvents = [];
    let emitCoreLog = null;

    const fakeCore = {
        getInfo: () => ({ version: '1.14.4', available: true }),
        check: async () => {},
        start: async (_cfg, { onLog, onExit }) => {
            emitCoreLog = onLog;
            return {
                stop: async () => {
                    onExit?.({ unexpected: false });
                },
            };
        },
    };

    const service = new ProxyService({
        store,
        secretStorage,
        core: fakeCore,
        exitProbe: async () => ({ ip: '198.51.100.42', countryCode: 'CN', timezone: 'Asia/Shanghai' }),
        listNetworkInterfaces: async () => [
            { name: '以太网', isPhysical: true, isUp: true, hasIpv4: true, recommended: true },
        ],
        isInterfaceAvailable: (name) => name === '以太网',
        directWatchIntervalMs: 0,
        onAuditEvent: (event) => auditEvents.push(event),
    });

    await service.ensureStarted(BUILTIN_DIRECT_PROXY_ID);
    assert.equal(typeof emitCoreLog, 'function');

    emitCoreLog({
        level: 'error',
        message: '本机直连超时（目标 blocked.example.invalid:443，网卡 以太网，耗时 10.02s）',
        durationMs: 10020,
        details: {
            stage: 'direct_connect',
            cause: 'timeout',
            target: 'blocked.example.invalid:443',
            directMode: true,
            interfaceName: '以太网',
            elapsedText: '10.02s',
        },
    });

    const singboxAudit = auditEvents.find((e) => e.action === 'proxy.singbox');
    assert.ok(singboxAudit, 'Expected proxy.singbox audit entry');
    assert.equal(singboxAudit.durationMs, 10020);
    assert.equal(singboxAudit.details.target, 'blocked.example.invalid:443');
    assert.equal(singboxAudit.details.interfaceName, '以太网');

    // A single blocked destination timing out must NOT mark built-in direct as stale/broken
    const runtime = service.runtimes.get(BUILTIN_DIRECT_PROXY_ID);
    assert.equal(runtime.staleReason, null);
    assert.equal(service.list()[0].status, 'running');

    await service.closeAll();
});
