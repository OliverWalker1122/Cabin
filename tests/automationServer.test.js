import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import WebSocket, { WebSocketServer } from 'ws';
import {
    DEFAULT_AUTOMATION_PORT,
    formatAutomationBindError,
    sanitizeProfileForAutomation,
    verifyLoopbackRequestSecurity,
} from '../electron/domain/automationPolicy.js';
import {
    findAvailableAutomationPort,
    probeLoopbackPort,
} from '../electron/drivers/portAllocator.js';
import { AutomationConfigManager } from '../electron/repositories/automationConfigRepository.js';
import {
    IGNORED_CDP_OVERRIDE_METHODS,
    extractCdpRequestMeta,
    extractCdpResponseId,
    inspectClientCdpMessage,
    parseCdpHttpRoute,
    parseCdpWsRoute,
} from '../electron/domain/cdpGuardPolicy.js';
import { AutomationServer } from '../electron/transport/automationServer.js';
import {
    AutomationIntegration,
    createAutomationBackend,
} from '../electron/services/automationService.js';
import { registerAutomationIpc } from '../electron/ipc/automationIpc.js';

const PROFILE_1 = '11111111-1111-4111-8111-111111111111';
const PROFILE_2 = '22222222-2222-4222-8222-222222222222';
const PROXY_1 = '33333333-3333-4333-8333-333333333333';

function createMemoryStore(initial = null) {
    const map = new Map();
    if (initial !== null) {
        map.set('automation', structuredClone(initial));
    }
    return {
        get: (key, fallback) => (map.has(key) ? map.get(key) : fallback),
        set: (key, value) => map.set(key, structuredClone(value)),
    };
}

function httpRequest({ port, method = 'GET', path = '/', headers = {}, body }) {
    return new Promise((resolve, reject) => {
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port,
                method,
                path,
                headers: {
                    Host: `127.0.0.1:${port}`,
                    ...headers,
                },
            },
            (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
                res.on('end', () => {
                    const text = Buffer.concat(chunks).toString('utf8');
                    let json = null;
                    try {
                        json = JSON.parse(text);
                    } catch {
                        // non-json
                    }
                    resolve({ status: res.statusCode, text, json });
                });
            },
        );
        req.on('error', reject);
        if (body !== undefined) {
            req.write(typeof body === 'string' ? body : JSON.stringify(body));
        }
        req.end();
    });
}

async function createFakeUpstreamChrome() {
    const receivedFrames = [];
    const httpServer = http.createServer((req, res) => {
        const port = httpServer.address().port;
        if (req.url === '/json/version') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
                JSON.stringify({
                    Browser: 'Chrome/142.0.0.0',
                    'Protocol-Version': '1.3',
                    webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/internal-uuid`,
                }),
            );
            return;
        }
        if (req.url === '/json/list' || req.url === '/json') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
                JSON.stringify([
                    {
                        id: 'page-target-1',
                        type: 'page',
                        title: 'Test Page',
                        url: 'https://example.com',
                        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/page-target-1`,
                        devtoolsFrontendUrl: `/devtools/inspector.html?ws=127.0.0.1:${port}/devtools/page/page-target-1`,
                    },
                ]),
            );
            return;
        }
        res.writeHead(404).end();
    });

    const wss = new WebSocketServer({ server: httpServer });
    wss.on('connection', (ws) => {
        ws.on('message', (data) => {
            const msg = JSON.parse(data.toString('utf8'));
            receivedFrames.push(msg);
            const reply = {
                id: msg.id,
                result: { echoedMethod: msg.method, params: msg.params || {} },
            };
            if (msg.sessionId) {
                reply.sessionId = msg.sessionId;
            }
            ws.send(JSON.stringify(reply));
        });
    });

    await new Promise((resolve) =>
        httpServer.listen(0, '127.0.0.1', () => resolve()),
    );
    const port = httpServer.address().port;

    return {
        port,
        wsEndpoint: `ws://127.0.0.1:${port}/devtools/browser/internal-uuid`,
        receivedFrames,
        close: async () => {
            for (const client of wss.clients) {
                try {
                    client.terminate();
                } catch {
                    // ignore
                }
            }
            await new Promise((resolve) => wss.close(() => resolve()));
            await new Promise((resolve) => httpServer.close(() => resolve()));
        },
    };
}

function sendWsRpc(ws, payload) {
    return new Promise((resolve, reject) => {
        const onMessage = (raw) => {
            const parsed = JSON.parse(raw.toString('utf8'));
            if (parsed.id === payload.id) {
                ws.off('message', onMessage);
                resolve(parsed);
            }
        };
        ws.on('message', onMessage);
        ws.send(JSON.stringify(payload), (err) => {
            if (err) {
                ws.off('message', onMessage);
                reject(err);
            }
        });
    });
}

test('inspectClientCdpMessage: silently absorbs all 8 override commands (including flattened sessionId) and blocks incognito context creation', () => {
    for (const method of IGNORED_CDP_OVERRIDE_METHODS) {
        const topLevel = inspectClientCdpMessage(
            JSON.stringify({ id: 7, method, params: { foo: 'bar' } }),
        );
        assert.equal(topLevel.action, 'reply');
        assert.deepEqual(topLevel.payload, { id: 7, result: {} });

        const flatSession = inspectClientCdpMessage(
            Buffer.from(
                JSON.stringify({
                    id: 42,
                    method,
                    sessionId: 'flat-session-99',
                    params: { width: 800, height: 600 },
                }),
            ),
        );
        assert.equal(flatSession.action, 'reply');
        assert.deepEqual(flatSession.payload, {
            id: 42,
            sessionId: 'flat-session-99',
            result: {},
        });
    }

    const blockedCtx = inspectClientCdpMessage(
        JSON.stringify({
            id: 99,
            method: 'Target.createBrowserContext',
            params: {},
        }),
    );
    assert.equal(blockedCtx.action, 'reply');
    assert.equal(blockedCtx.payload.id, 99);
    assert.match(blockedCtx.payload.error.message, /browser\.contexts\(\)\[0\]/);

    const normalCmd = inspectClientCdpMessage(
        JSON.stringify({
            id: 100,
            method: 'Page.navigate',
            params: { url: 'https://example.com' },
        }),
    );
    assert.equal(normalCmd.action, 'forward');
});

test('parseCdpHttpRoute & parseCdpWsRoute: parses standard and profile-scoped CDP endpoints', () => {
    assert.deepEqual(parseCdpHttpRoute('/json/version'), {
        kind: 'version',
        profileId: null,
        isActiveSlot: true,
    });
    assert.deepEqual(parseCdpHttpRoute('/json/list'), {
        kind: 'list',
        profileId: null,
        isActiveSlot: true,
    });
    assert.deepEqual(parseCdpHttpRoute(`/cdp/${PROFILE_1}/json/version`), {
        kind: 'version',
        profileId: PROFILE_1,
        isActiveSlot: false,
    });

    assert.deepEqual(parseCdpWsRoute(`/devtools/browser/active/${PROFILE_1}`), {
        targetType: 'browser',
        profileId: PROFILE_1,
        targetId: null,
        isActiveSlot: true,
    });
    assert.deepEqual(parseCdpWsRoute(`/devtools/browser/${PROFILE_1}`), {
        targetType: 'browser',
        profileId: PROFILE_1,
        targetId: null,
        isActiveSlot: false,
    });
    assert.deepEqual(parseCdpWsRoute(`/devtools/page/${PROFILE_1}/tab-1`), {
        targetType: 'page',
        profileId: PROFILE_1,
        targetId: 'tab-1',
        isActiveSlot: false,
    });
});

test('AutomationConfigManager: unified enabled state, legacy store migration, port validation, and profile sanitization', async () => {
    // Legacy store with only mcpEnabled: true migrates seamlessly to enabled: true
    const legacyStore = createMemoryStore({
        localApiEnabled: false,
        mcpEnabled: true,
        port: 19005,
        encryptedToken: 'legacy-unused-blob',
    });
    const mgr = new AutomationConfigManager({ store: legacyStore });
    assert.equal(mgr.getConfig().enabled, true);
    assert.equal(mgr.getConfig().port, 19005);

    mgr.updateConfig({ enabled: false, port: DEFAULT_AUTOMATION_PORT });
    assert.equal(mgr.getConfig().enabled, false);
    assert.equal(mgr.getConfig().port, DEFAULT_AUTOMATION_PORT);

    const status = mgr.getStatus({
        running: false,
        activeProfileId: PROFILE_1,
        activeProfileName: 'ProfileOne',
        runningProfiles: [{ id: PROFILE_1, name: 'ProfileOne' }],
    });
    assert.equal(status.baseUrl, `http://127.0.0.1:${DEFAULT_AUTOMATION_PORT}`);
    assert.equal(status.cdpEndpoint, status.baseUrl);
    assert.equal(status.activeProfileId, PROFILE_1);

    // Profile sanitization redacts credentials and never exposes internal debugPort
    const sanitized = sanitizeProfileForAutomation(
        {
            id: PROFILE_1,
            name: 'ProfileOne',
            groupName: 'work',
            proxy: 'socks5://alice:secret123@198.51.100.10:1080',
            isRunning: true,
        },
        {
            wsEndpoint: `ws://127.0.0.1:18922/devtools/browser/${PROFILE_1}`,
        },
        null,
        true,
    );
    assert.equal(sanitized.proxy, 'socks5://[redacted]@198.51.100.10:1080');
    assert.equal(sanitized.isActiveTarget, true);
    assert.equal(
        sanitized.cdp.wsEndpoint,
        `ws://127.0.0.1:18922/devtools/browser/${PROFILE_1}`,
    );
    assert.equal('debugPort' in sanitized.cdp, false);

    // Loopback security check blocks Origin and non-loopback Host
    assert.equal(
        verifyLoopbackRequestSecurity(
            {
                headers: {
                    host: '127.0.0.1:18922',
                    origin: 'https://evil.example',
                },
                socket: { remoteAddress: '127.0.0.1' },
            },
            18922,
        ).status,
        403,
    );
    assert.equal(
        verifyLoopbackRequestSecurity(
            {
                headers: { host: 'attacker.dns-rebind.com:18922' },
                socket: { remoteAddress: '127.0.0.1' },
            },
            18922,
        ).status,
        403,
    );

    // Free port helper skips occupied ports
    const blocker = net.createServer();
    await new Promise((resolve) =>
        blocker.listen({ host: '127.0.0.1', port: 0, exclusive: true }, resolve),
    );
    const occupiedPort = blocker.address().port;
    try {
        const probed = await probeLoopbackPort(occupiedPort);
        assert.equal(probed.available, false);
        const altPort = await findAvailableAutomationPort({
            preferredPort: occupiedPort,
            scanStart: occupiedPort,
            scanCount: 5,
        });
        assert.notEqual(altPort, occupiedPort);
    } finally {
        await new Promise((resolve) => blocker.close(() => resolve()));
    }

    assert.match(
        formatAutomationBindError({ code: 'EADDRINUSE' }, 18922),
        /18922/,
    );
});

test('End-to-end CDP Guard + AutomationServer: discovery rewrite, override absorption, foolproof multi-profile guard, active switch, and Fail-Closed proxy drop', async (t) => {
    const chrome1 = await createFakeUpstreamChrome();
    const chrome2 = await createFakeUpstreamChrome();

    let proxy1Status = 'running';
    const proxySubscribers = new Set();

    const profiles = new Map([
        [
            PROFILE_1,
            {
                id: PROFILE_1,
                name: 'ProfileMain',
                groupName: 'work',
                tags: ['primary'],
                proxyId: PROXY_1,
                browserEngine: 'fingerprint-chromium',
                isRunning: false,
            },
        ],
        [
            PROFILE_2,
            {
                id: PROFILE_2,
                name: 'ProfileBackup',
                groupName: 'backup',
                tags: ['backup'],
                browserEngine: 'fingerprint-chromium',
                isRunning: false,
            },
        ],
    ]);

    const runningProcesses = new Map();
    const chromeManager = {
        runningProcesses,
        getAllEnvironments: async () =>
            Array.from(profiles.values()).map((p) => structuredClone(p)),
        getRunningEnvironmentSummary: () => {
            const running = Array.from(profiles.values()).filter(
                (p) => p.isRunning,
            );
            return {
                count: running.length,
                ids: running.map((p) => p.id),
                names: running.map((p) => p.name),
            };
        },
        launchEnvironment: async (id) => {
            const p = profiles.get(id);
            if (!p) return false;
            p.isRunning = true;
            const upstream = id === PROFILE_1 ? chrome1 : chrome2;
            runningProcesses.set(id, { debugPort: upstream.port });
            return true;
        },
        closeEnvironment: async (id) => {
            const p = profiles.get(id);
            if (!p) return false;
            p.isRunning = false;
            runningProcesses.delete(id);
            return true;
        },
        getAutomationConnectionInfo: async (id) => {
            const rec = runningProcesses.get(id);
            if (!rec) return null;
            const upstream = id === PROFILE_1 ? chrome1 : chrome2;
            return {
                debugPort: upstream.port,
                wsEndpoint: upstream.wsEndpoint,
            };
        },
    };

    const proxyManager = {
        list: () => [
            {
                id: PROXY_1,
                name: 'Tokyo Residential',
                protocol: 'vless',
                status: proxy1Status,
                exitInfo: { status: 'ready', ip: '203.0.113.9', countryCode: 'JP' },
            },
        ],
        subscribe: (fn) => {
            proxySubscribers.add(fn);
            return () => proxySubscribers.delete(fn);
        },
    };

    const backend = createAutomationBackend({
        chromeManager,
        proxyManager,
        appVersion: '1.3.0',
    });
    const server = new AutomationServer({ backend });
    const { port } = await server.start({ port: 0 });

    const openClients = new Set();
    t.after(async () => {
        for (const ws of openClients) {
            try {
                ws.terminate();
            } catch {
                // ignore
            }
        }
        await server.stop();
        await chrome1.close();
        await chrome2.close();
    });

    // 1. 0 profiles running -> /json/version returns 503 foolproof hint
    const emptyVer = await httpRequest({ port, path: '/json/version' });
    assert.equal(emptyVer.status, 503);
    assert.equal(emptyVer.json.error.code, 'NO_RUNNING_PROFILE');

    // 2. Manual launch of 1 profile -> auto-selected by /json/version without extra config
    await chromeManager.launchEnvironment(PROFILE_1);
    const ver1 = await httpRequest({ port, path: '/json/version' });
    assert.equal(ver1.status, 200);
    assert.equal(
        ver1.json.webSocketDebuggerUrl,
        `ws://127.0.0.1:${port}/devtools/browser/active/${PROFILE_1}`,
    );
    // Internal Chrome port must NOT leak in /json/version or /json/list
    assert.equal(ver1.text.includes(String(chrome1.port)), false);

    const list1 = await httpRequest({ port, path: '/json/list' });
    assert.equal(list1.status, 200);
    assert.equal(
        list1.json[0].webSocketDebuggerUrl,
        `ws://127.0.0.1:${port}/devtools/page/active/${PROFILE_1}/page-target-1`,
    );
    assert.equal(list1.text.includes(String(chrome1.port)), false);

    // 3. Manual launch of 2nd profile WITHOUT explicit active selection -> 409 foolproof block!
    await chromeManager.launchEnvironment(PROFILE_2);
    const ambiguousVer = await httpRequest({ port, path: '/json/version' });
    assert.equal(ambiguousVer.status, 409);
    assert.equal(ambiguousVer.json.error.code, 'AMBIGUOUS_ACTIVE_PROFILE');

    // 4. Select PROFILE_1 via POST /api/v1/active-profile (by name!) -> /json/version resolves cleanly
    const switchRes = await httpRequest({
        port,
        method: 'POST',
        path: '/api/v1/active-profile',
        headers: { 'Content-Type': 'application/json' },
        body: { name: 'ProfileMain' },
    });
    assert.equal(switchRes.status, 200);
    assert.equal(switchRes.json.data.activeProfileId, PROFILE_1);

    const resolvedVer = await httpRequest({ port, path: '/json/version' });
    assert.equal(resolvedVer.status, 200);

    // 5. Reject WebSocket upgrade carrying a browser Origin header (anti-CSRF)
    await assert.rejects(
        () =>
            new Promise((resolve, reject) => {
                const badWs = new WebSocket(resolvedVer.json.webSocketDebuggerUrl, {
                    origin: 'https://malicious.site',
                });
                badWs.once('open', () => resolve());
                badWs.once('error', reject);
            }),
    );

    // 6. Connect active-slot client AND explicit parallel PROFILE_2 client simultaneously
    const activeWs = new WebSocket(resolvedVer.json.webSocketDebuggerUrl);
    openClients.add(activeWs);
    await new Promise((resolve, reject) => {
        activeWs.once('open', resolve);
        activeWs.once('error', reject);
    });

    const explicitWs2 = new WebSocket(
        `ws://127.0.0.1:${port}/devtools/browser/${PROFILE_2}`,
    );
    openClients.add(explicitWs2);
    await new Promise((resolve, reject) => {
        explicitWs2.once('open', resolve);
        explicitWs2.once('error', reject);
    });

    // Overrides are silently absorbed by CDP Guard and NEVER reach upstream Chrome
    const uaRes = await sendWsRpc(activeWs, {
        id: 1,
        sessionId: 'page-sess-1',
        method: 'Emulation.setUserAgentOverride',
        params: { userAgent: 'PuppeteerHeadless/1.0' },
    });
    assert.deepEqual(uaRes, { id: 1, sessionId: 'page-sess-1', result: {} });

    const metricsRes = await sendWsRpc(activeWs, {
        id: 2,
        sessionId: 'page-sess-1',
        method: 'Emulation.setDeviceMetricsOverride',
        params: { width: 800, height: 600, deviceScaleFactor: 1, mobile: false },
    });
    assert.deepEqual(metricsRes, {
        id: 2,
        sessionId: 'page-sess-1',
        result: {},
    });

    const ctxErr = await sendWsRpc(activeWs, {
        id: 3,
        method: 'Target.createBrowserContext',
        params: {},
    });
    assert.equal(ctxErr.id, 3);
    assert.ok(ctxErr.error);

    // Normal CDP command passes straight through to upstream Chrome1
    const navRes = await sendWsRpc(activeWs, {
        id: 4,
        sessionId: 'page-sess-1',
        method: 'Page.navigate',
        params: { url: 'https://app.example.com' },
    });
    assert.equal(navRes.result.echoedMethod, 'Page.navigate');
    assert.equal(chrome1.receivedFrames.length, 1);
    assert.equal(chrome1.receivedFrames[0].method, 'Page.navigate');

    // 7. Switching active profile to PROFILE_2 closes activeWs cleanly while explicitWs2 stays open!
    const activeClosedPromise = new Promise((resolve) =>
        activeWs.once('close', (code) => resolve(code)),
    );
    await backend.switchActiveProfile({ name: 'ProfileBackup' });
    const closeCode = await activeClosedPromise;
    assert.equal(closeCode, 1001);
    assert.equal(explicitWs2.readyState, WebSocket.OPEN);

    // 8. Reconnect explicit WS to PROFILE_1, then simulate sing-box proxy crash -> Fail-Closed disconnect!
    const explicitWs1 = new WebSocket(
        `ws://127.0.0.1:${port}/devtools/browser/${PROFILE_1}`,
    );
    openClients.add(explicitWs1);
    await new Promise((resolve, reject) => {
        explicitWs1.once('open', resolve);
        explicitWs1.once('error', reject);
    });

    const proxyDropClose = new Promise((resolve) =>
        explicitWs1.once('close', (code) => resolve(code)),
    );
    proxy1Status = 'error';
    for (const sub of proxySubscribers) {
        sub({ kind: 'state' });
    }
    const dropCode = await proxyDropClose;
    assert.equal(dropCode, 1011);

    // Subsequent connection attempts to PROFILE_1 while proxy is down fail closed with 503
    const brokenScopedVer = await httpRequest({
        port,
        path: `/cdp/${PROFILE_1}/json/version`,
    });
    assert.equal(brokenScopedVer.status, 503);
    assert.equal(brokenScopedVer.json.error.code, 'PROXY_NOT_RUNNING');
});

test('AutomationIntegration + IPC: port conflict recovery and active profile IPC state sync', async (t) => {
    const blocker = net.createServer();
    await new Promise((resolve) =>
        blocker.listen({ host: '127.0.0.1', port: 0, exclusive: true }, resolve),
    );
    const blockedPort = blocker.address().port;

    const store = createMemoryStore();
    const configManager = new AutomationConfigManager({ store });
    const backend = createAutomationBackend({
        chromeManager: {
            getAllEnvironments: async () => [],
            getRunningEnvironmentSummary: () => ({ count: 0, ids: [], names: [] }),
        },
    });
    const server = new AutomationServer({ backend });
    const events = [];
    const integration = new AutomationIntegration({
        configManager,
        server,
        onStateChange: (s) => events.push(s),
    });

    const handlers = new Map();
    registerAutomationIpc({
        ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
        integration,
    });

    t.after(async () => {
        await integration.shutdown();
        await new Promise((resolve) => blocker.close(() => resolve()));
    });

    // Occupying port triggers clean start failure without crashing
    const failedStatus = await handlers.get('automation:update-config')(null, {
        enabled: true,
        port: blockedPort,
    });
    assert.equal(failedStatus.running, false);
    assert.ok(failedStatus.lastError);

    // pick-available-port automatically moves off the occupied port and starts cleanly
    const recoveredStatus = await handlers.get('automation:pick-available-port')();
    assert.equal(recoveredStatus.running, true);
    assert.notEqual(recoveredStatus.port, blockedPort);
    assert.equal(recoveredStatus.lastError, undefined);
    assert.ok(events.length >= 2);
});

test('By-name HTTP start/stop (/api/v1/profiles/start), self-discoverable 503 hint, and legacy 45000–48999 boot auto-recovery', async (t) => {
    const chrome = await createFakeUpstreamChrome();
    const profile = {
        id: PROFILE_1,
        name: 'Profile-1',
        groupName: 'work',
        tags: [],
        browserEngine: 'fingerprint-chromium',
        isRunning: false,
    };
    const runningProcesses = new Map();
    const backend = createAutomationBackend({
        chromeManager: {
            runningProcesses,
            getAllEnvironments: async () => [structuredClone(profile)],
            getRunningEnvironmentSummary: () => ({
                count: profile.isRunning ? 1 : 0,
                ids: profile.isRunning ? [profile.id] : [],
                names: profile.isRunning ? [profile.name] : [],
            }),
            launchEnvironment: async () => {
                profile.isRunning = true;
                runningProcesses.set(profile.id, { debugPort: chrome.port });
                return true;
            },
            closeEnvironment: async () => {
                profile.isRunning = false;
                runningProcesses.delete(profile.id);
                return true;
            },
            getAutomationConnectionInfo: async () => ({
                debugPort: chrome.port,
                wsEndpoint: chrome.wsEndpoint,
            }),
        },
    });

    // Occupy a legacy 45xxx port to verify init() auto-migrates off broken 45000–48999 ports
    const blocker = net.createServer();
    let legacyBlockedPort = 45199;
    try {
        await new Promise((resolve, reject) => {
            blocker.once('error', reject);
            blocker.listen(
                { host: '127.0.0.1', port: legacyBlockedPort, exclusive: true },
                resolve,
            );
        });
    } catch {
        // On Windows where 45199 is already system-reserved (EACCES), binding 45199 will also fail naturally!
    }

    const store = createMemoryStore({
        enabled: true,
        port: legacyBlockedPort,
    });
    const configManager = new AutomationConfigManager({ store });
    const server = new AutomationServer({ backend });
    const integration = new AutomationIntegration({ configManager, server });

    t.after(async () => {
        await integration.shutdown();
        await chrome.close();
        try {
            await new Promise((resolve) => blocker.close(() => resolve()));
        } catch {
            // ignore
        }
    });

    const bootStatus = await integration.init();
    assert.equal(bootStatus.running, true);
    assert.notEqual(bootStatus.port, legacyBlockedPort);
    const port = bootStatus.port;

    // 503 hint explicitly advertises /mcp and /api/v1/profiles/start
    const hint503 = await httpRequest({ port, path: '/json/version' });
    assert.equal(hint503.status, 503);
    assert.match(hint503.json.error.message, /\/mcp/);
    assert.match(hint503.json.error.message, /\/api\/v1\/profiles\/start/);

    // Start and stop by profile name via HTTP without needing UUID
    const startByName = await httpRequest({
        port,
        method: 'POST',
        path: '/api/v1/profiles/start',
        headers: { 'Content-Type': 'application/json' },
        body: { name: 'Profile-1' },
    });
    assert.equal(startByName.status, 200);
    assert.equal(startByName.json.data.profileId, PROFILE_1);

    // Regression guard: WebSocket upgrade must remain functional after server.stop() + start() port switch
    const postRestartWs = new WebSocket(startByName.json.data.wsEndpoint);
    await new Promise((resolve, reject) => {
        postRestartWs.once('open', resolve);
        postRestartWs.once('error', reject);
    });
    const pingRes = await sendWsRpc(postRestartWs, {
        id: 1,
        method: 'Browser.getVersion',
    });
    assert.equal(pingRes.result.echoedMethod, 'Browser.getVersion');
    const postRestartClosed = new Promise((resolve) =>
        postRestartWs.once('close', resolve),
    );
    postRestartWs.close();
    await postRestartClosed;
    await new Promise((resolve) => setTimeout(resolve, 25));

    const stopByName = await httpRequest({
        port,
        method: 'POST',
        path: '/api/v1/profiles/stop',
        headers: { 'Content-Type': 'application/json' },
        body: { name: 'Profile-1' },
    });
    assert.equal(stopByName.status, 200);
    assert.equal(stopByName.json.data.stopped, true);
});

test('Encrypted access token protection: safeStorage encryption, Fail-Closed plaintext refusal, 401 block, Bearer & /t/<token> pass-through, zero echo, and live rotation disconnect', async (t) => {
    // 1. Fail-Closed when OS encryption is unavailable
    const unavailableSecretStorage = {
        isEncryptionAvailable: () => false,
        encryptString: (s) => Buffer.from(s, 'utf8'),
        decryptString: (b) => b.toString('utf8'),
    };
    const brokenStore = createMemoryStore();
    const brokenMgr = new AutomationConfigManager({
        store: brokenStore,
        secretStorage: unavailableSecretStorage,
    });
    assert.throws(
        () => brokenMgr.updateConfig({ enabled: true }),
        /加密|secure storage/i,
    );

    // 2. Encrypted persistence (zero plaintext mc_live_ in JSON store)
    const xorKey = 0x5a;
    const mockSecretStorage = {
        isEncryptionAvailable: () => true,
        encryptString: (plain) =>
            Buffer.from([...Buffer.from(plain, 'utf8')].map((b) => b ^ xorKey)),
        decryptString: (buf) =>
            Buffer.from([...buf].map((b) => b ^ xorKey)).toString('utf8'),
    };
    const rawMap = new Map();
    const encryptedStore = {
        get: (k, fb) => (rawMap.has(k) ? rawMap.get(k) : fb),
        set: (k, v) => rawMap.set(k, structuredClone(v)),
    };

    const configManager = new AutomationConfigManager({
        store: encryptedStore,
        secretStorage: mockSecretStorage,
    });
    const initialToken = configManager.getToken();
    assert.match(initialToken, /^mc_live_[A-Za-z0-9_-]{24,}$/);
    const persistedRaw = JSON.stringify(rawMap.get('automation'));
    assert.equal(
        persistedRaw.includes(initialToken),
        false,
        'Plaintext token must never be written to store',
    );
    assert.equal(
        persistedRaw.includes('mc_live_'),
        false,
        'Token prefix must not appear in encrypted ciphertext',
    );

    const chrome = await createFakeUpstreamChrome();
    let integration = null;
    t.after(async () => {
        await integration?.shutdown();
        await chrome.close();
    });

    const freePort = await new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.once('error', reject);
        probe.listen({ host: '127.0.0.1', port: 0 }, () => {
            const addr = probe.address();
            const chosen = typeof addr === 'object' && addr ? addr.port : 18999;
            probe.close(() => resolve(chosen));
        });
    });

    const profile = {
        id: PROFILE_1,
        name: 'GuardedAuthProfile',
        groupName: 'work',
        tags: [],
        browserEngine: 'fingerprint-chromium',
        isRunning: true,
    };
    const runningProcesses = new Map([[PROFILE_1, { debugPort: chrome.port }]]);
    const backend = createAutomationBackend({
        chromeManager: {
            runningProcesses,
            getAllEnvironments: async () => [structuredClone(profile)],
            getRunningEnvironmentSummary: () => ({
                count: 1,
                ids: [PROFILE_1],
                names: [profile.name],
            }),
            launchEnvironment: async () => true,
            closeEnvironment: async () => true,
            getAutomationConnectionInfo: async () => ({
                debugPort: chrome.port,
                wsEndpoint: chrome.wsEndpoint,
            }),
        },
    });
    const server = new AutomationServer({
        backend,
        getRequiredToken: () => configManager.getToken(),
    });
    integration = new AutomationIntegration({ configManager, server });
    const status = await integration.updateConfig({
        enabled: true,
        port: freePort,
    });
    const port = server.getBoundPort();
    assert.equal(status.authRequired, true);
    // Broadcast status must NEVER contain the raw token
    assert.equal(JSON.stringify(status).includes(initialToken), false);

    // 3. Unauthenticated & wrong-token requests to REST, MCP, CDP HTTP, and CDP WebSocket MUST return 401
    const noAuthRest = await httpRequest({ port, path: '/api/v1/status' });
    assert.equal(noAuthRest.status, 401);
    const noAuthMcp = await httpRequest({
        port,
        method: 'POST',
        path: '/mcp',
        headers: { 'Content-Type': 'application/json' },
        body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    });
    assert.equal(noAuthMcp.status, 401);
    const noAuthCdp = await httpRequest({ port, path: '/json/version' });
    assert.equal(noAuthCdp.status, 401);
    const wrongPathToken = await httpRequest({
        port,
        path: '/t/mc_live_wrong_token_value_1234567890/json/version',
    });
    assert.equal(wrongPathToken.status, 401);

    await assert.rejects(
        () =>
            new Promise((resolve, reject) => {
                const unauthWs = new WebSocket(
                    `ws://127.0.0.1:${port}/devtools/browser/${PROFILE_1}`,
                );
                unauthWs.once('open', resolve);
                unauthWs.once('error', reject);
            }),
    );

    // 4. Valid token works via BOTH `/t/<token>/...` path capability AND `Authorization: Bearer <token>`
    const pathMcpRes = await httpRequest({
        port,
        method: 'POST',
        path: `/t/${initialToken}/mcp`,
        headers: { 'Content-Type': 'application/json' },
        body: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    });
    assert.equal(pathMcpRes.status, 200);
    assert.equal(pathMcpRes.json.result.tools.length, 5);
    assert.equal(pathMcpRes.text.includes(initialToken), false);

    const bearerVerRes = await httpRequest({
        port,
        path: '/json/version',
        headers: { Authorization: `Bearer ${initialToken}` },
    });
    assert.equal(bearerVerRes.status, 200);
    assert.equal(bearerVerRes.text.includes(initialToken), false);

    // Connect WebSocket via `/t/<token>/devtools/browser` (exact format used by @playwright/mcp & chrome-devtools-mcp!)
    const authedWs = new WebSocket(
        `ws://127.0.0.1:${port}/t/${initialToken}/devtools/browser`,
    );
    await new Promise((resolve, reject) => {
        authedWs.once('open', resolve);
        authedWs.once('error', reject);
    });

    // 5. Rotating token disconnects active WebSocket immediately, invalidates old token (401), and activates new token
    const closedOnRotate = new Promise((resolve) =>
        authedWs.once('close', (code) => resolve(code)),
    );
    const rotatedToken = integration.rotateToken();
    assert.notEqual(rotatedToken, initialToken);
    const rotatedCloseCode = await closedOnRotate;
    assert.equal(rotatedCloseCode, 1001);

    const oldTokenAfterRotate = await httpRequest({
        port,
        path: `/t/${initialToken}/api/v1/status`,
    });
    assert.equal(oldTokenAfterRotate.status, 401);

    const newTokenAfterRotate = await httpRequest({
        port,
        path: '/api/v1/status',
        headers: { Authorization: `Bearer ${rotatedToken}` },
    });
    assert.equal(newTokenAfterRotate.status, 200);
});

test('Dual-Mode Guarded CDP Input Shaper: expands Input.insertText, paces rapid dispatchKeyEvent & CJK bursts, respects humanizeInput toggle, and aborts Fail-Closed on proxy drop', async (t) => {
    // 1. L0 Domain Policy verification
    const insertVerdict = inspectClientCdpMessage(
        JSON.stringify({
            id: 15,
            sessionId: 'sess-a',
            method: 'Input.insertText',
            params: { text: 'Hi!' },
        }),
        { humanizeInput: true, speed: 'fast' },
    );
    assert.equal(insertVerdict.action, 'humanize_insert_text');
    assert.equal(insertVerdict.id, 15);
    assert.equal(insertVerdict.sessionId, 'sess-a');
    assert.equal(insertVerdict.plan.steps.length, 3);

    const bulkVerdict = inspectClientCdpMessage(
        JSON.stringify({
            id: 16,
            sessionId: 'sess-a',
            method: 'Input.insertText',
            params: { text: 'x'.repeat(260) },
        }),
        { humanizeInput: true },
    );
    assert.equal(bulkVerdict.action, 'forward');

    const singleCjkVerdict = inspectClientCdpMessage(
        JSON.stringify({
            id: 17,
            sessionId: 'sess-a',
            method: 'Input.insertText',
            params: { text: '中' },
        }),
        { humanizeInput: true },
    );
    assert.equal(singleCjkVerdict.action, 'pace_single_insert');

    const chordVerdict = inspectClientCdpMessage(
        JSON.stringify({
            id: 18,
            sessionId: 'sess-a',
            method: 'Input.dispatchKeyEvent',
            params: { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2 },
        }),
        { humanizeInput: true },
    );
    assert.equal(chordVerdict.action, 'forward');

    const typingKeyVerdict = inspectClientCdpMessage(
        JSON.stringify({
            id: 19,
            sessionId: 'sess-a',
            method: 'Input.dispatchKeyEvent',
            params: { type: 'keyDown', key: 'a', code: 'KeyA', text: 'a', modifiers: 0 },
        }),
        { humanizeInput: true },
    );
    assert.equal(typingKeyVerdict.action, 'pace_key_event');
    assert.equal(typingKeyVerdict.eventType, 'keyDown');

    // 2. L1 Config persistence & L3 Relay end-to-end verification
    const store = createMemoryStore();
    const configManager = new AutomationConfigManager({ store });
    assert.equal(configManager.getConfig().humanizeInput, true);

    const chrome = await createFakeUpstreamChrome();
    let proxyHealthy = true;
    const profile = {
        id: PROFILE_1,
        name: 'ShaperProfile',
        groupName: 'work',
        tags: [],
        browserEngine: 'system-chrome',
        proxyId: PROXY_1,
        isRunning: true,
    };
    const backend = createAutomationBackend({
        chromeManager: {
            runningProcesses: new Map([[PROFILE_1, { debugPort: chrome.port, proxyId: PROXY_1 }]]),
            getAllEnvironments: async () => [structuredClone(profile)],
            getRunningEnvironmentSummary: () => ({
                count: 1,
                ids: [PROFILE_1],
                names: [profile.name],
            }),
            launchEnvironment: async () => true,
            closeEnvironment: async () => true,
            getAutomationConnectionInfo: async () => ({
                debugPort: chrome.port,
                wsEndpoint: chrome.wsEndpoint,
            }),
        },
        proxyManager: {
            list: () => [
                {
                    id: PROXY_1,
                    name: 'TestProxy',
                    status: proxyHealthy ? 'running' : 'stopped',
                },
            ],
        },
    });

    const server = new AutomationServer({
        backend,
        cdpGuardOptions: {
            humanizeSpeed: 'fast',
            isHumanizeInputEnabled: () => configManager.getConfig().humanizeInput,
        },
    });
    const integration = new AutomationIntegration({ configManager, server });
    t.after(async () => {
        await integration.shutdown();
        await chrome.close();
    });

    const freePort = await new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.once('error', reject);
        probe.listen({ host: '127.0.0.1', port: 0 }, () => {
            const p = probe.address().port;
            probe.close(() => resolve(p));
        });
    });

    await integration.updateConfig({ enabled: true, port: freePort });
    const boundPort = server.getBoundPort();

    const ws = new WebSocket(`ws://127.0.0.1:${boundPort}/devtools/browser/${PROFILE_1}`);
    await new Promise((resolve, reject) => {
        ws.once('open', resolve);
        ws.once('error', reject);
    });

    const leakedSyntheticMessages = [];
    ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8'));
        if (typeof msg.id === 'number' && msg.id >= 1000000000) {
            leakedSyntheticMessages.push(msg);
        }
    });

    // Mode A: Playwright MCP / page.fill (`Input.insertText`) expands into real Shift + keyDown/char/keyUp with timing
    chrome.receivedFrames.length = 0;
    const t0 = Date.now();
    const fillAck = await sendWsRpc(ws, {
        id: 101,
        sessionId: 'page-sess-1',
        method: 'Input.insertText',
        params: { text: 'Hi中' },
    });
    const fillElapsed = Date.now() - t0;
    assert.deepEqual(fillAck, {
        id: 101,
        sessionId: 'page-sess-1',
        result: {},
    });
    assert.equal(leakedSyntheticMessages.length, 0, 'Synthetic upstream ACKs must never leak to client');
    assert.ok(fillElapsed >= 35, `Expected human cadence duration >= 35ms, got ${fillElapsed}ms`);
    assert.ok(
        chrome.receivedFrames.some(
            (f) =>
                f.sessionId === 'page-sess-1' &&
                f.method === 'Input.dispatchKeyEvent' &&
                f.params.code === 'ShiftLeft' &&
                f.params.type === 'rawKeyDown',
        ),
    );
    assert.ok(
        chrome.receivedFrames.some(
            (f) =>
                f.sessionId === 'page-sess-1' &&
                f.method === 'Input.dispatchKeyEvent' &&
                f.params.code === 'KeyH' &&
                f.params.type === 'char' &&
                f.params.text === 'H',
        ),
    );
    assert.ok(
        chrome.receivedFrames.some(
            (f) =>
                f.sessionId === 'page-sess-1' &&
                f.method === 'Input.insertText' &&
                f.params.text === '中',
        ),
    );

    // Mode B: DevTools MCP / Puppeteer zero-delay rapid-fire `Input.dispatchKeyEvent` gets Dwell + Flight pacing
    await new Promise((r) => setTimeout(r, 400));
    chrome.receivedFrames.length = 0;
    const b0 = Date.now();
    await sendWsRpc(ws, {
        id: 201,
        sessionId: 'page-sess-1',
        method: 'Input.dispatchKeyEvent',
        params: { type: 'keyDown', key: 'a', code: 'KeyA', text: 'a', modifiers: 0 },
    });
    const bAfterDownA = Date.now();
    await sendWsRpc(ws, {
        id: 202,
        sessionId: 'page-sess-1',
        method: 'Input.dispatchKeyEvent',
        params: { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 0 },
    });
    const bAfterUpA = Date.now();
    await sendWsRpc(ws, {
        id: 203,
        sessionId: 'page-sess-1',
        method: 'Input.dispatchKeyEvent',
        params: { type: 'keyDown', key: 'b', code: 'KeyB', text: 'b', modifiers: 0 },
    });
    const bAfterDownB = Date.now();
    assert.ok(bAfterUpA - bAfterDownA >= 10, `Expected Dwell pacing >= 10ms, got ${bAfterUpA - bAfterDownA}ms`);
    assert.ok(bAfterDownB - bAfterUpA >= 12, `Expected Flight pacing >= 12ms, got ${bAfterDownB - bAfterUpA}ms`);
    assert.ok(bAfterDownB - b0 >= 25);

    // Field transition (`DOM.focus` during multi-field `fill_form`) resets typing burst state immediately
    // so the next field does not inherit accelerated cadence from a long prior field.
    await sendWsRpc(ws, {
        id: 204,
        sessionId: 'page-sess-1',
        method: 'DOM.focus',
        params: { backendNodeId: 42 },
    });
    const f0 = Date.now();
    await sendWsRpc(ws, {
        id: 205,
        sessionId: 'page-sess-1',
        method: 'Input.dispatchKeyEvent',
        params: { type: 'keyDown', key: 'c', code: 'KeyC', text: 'c', modifiers: 0 },
    });
    const fAfterFirstKeyDown = Date.now();
    // First keyDown of a newly focused field has zero prior-field flight delay (< 20ms)
    assert.ok(
        fAfterFirstKeyDown - f0 < 25,
        `Expected reset burst on DOM.focus, got ${fAfterFirstKeyDown - f0}ms`,
    );

    // Live toggle off (`humanizeInput: false`) passes multi-char Input.insertText straight through without expansion
    const toggledOff = await integration.updateConfig({ humanizeInput: false });
    assert.equal(toggledOff.humanizeInput, false);
    chrome.receivedFrames.length = 0;
    await sendWsRpc(ws, {
        id: 301,
        sessionId: 'page-sess-1',
        method: 'Input.insertText',
        params: { text: 'RawFast' },
    });
    assert.equal(chrome.receivedFrames.length, 1);
    assert.equal(chrome.receivedFrames[0].method, 'Input.insertText');
    assert.equal(chrome.receivedFrames[0].params.text, 'RawFast');

    // Toggle back on and verify Fail-Closed abort mid-typing when bound proxy drops
    await integration.updateConfig({ humanizeInput: true });
    chrome.receivedFrames.length = 0;
    const wsClosedPromise = new Promise((resolve) =>
        ws.once('close', (code) => resolve(code)),
    );
    ws.send(
        JSON.stringify({
            id: 401,
            sessionId: 'page-sess-1',
            method: 'Input.insertText',
            params: { text: 'FailClosedLongText1234567890' },
        }),
    );
    await new Promise((r) => setTimeout(r, 25));
    proxyHealthy = false;
    const dropCode = await wsClosedPromise;
    assert.equal(dropCode, 1011);
    assert.ok(
        chrome.receivedFrames.filter((f) => f.params?.type === 'char').length < 28,
        'Typing must abort immediately once bound proxy is unhealthy',
    );
});

test('Guarded CDP Pointer Shaper + Live Session Tracking + Symmetric Control Plane REST routes', async (t) => {
    // 1. L0 Domain Policy mouse event classification
    assert.equal(
        inspectClientCdpMessage(
            JSON.stringify({
                id: 1,
                sessionId: 's1',
                method: 'Input.dispatchMouseEvent',
                params: { type: 'mouseMoved', x: 50, y: 60, buttons: 0 },
            }),
            { humanizeInput: true },
        ).action,
        'humanize_mouse_move',
    );
    assert.equal(
        inspectClientCdpMessage(
            JSON.stringify({
                id: 2,
                sessionId: 's1',
                method: 'Input.dispatchMouseEvent',
                params: { type: 'mouseMoved', x: 55, y: 65, buttons: 1 },
            }),
            { humanizeInput: true },
        ).action,
        'track_mouse_drag',
    );
    assert.equal(
        inspectClientCdpMessage(
            JSON.stringify({
                id: 3,
                sessionId: 's1',
                method: 'Input.dispatchMouseEvent',
                params: {
                    type: 'mousePressed',
                    x: 420,
                    y: 260,
                    button: 'left',
                    clickCount: 1,
                },
            }),
            { humanizeInput: true },
        ).action,
        'humanize_mouse_press',
    );
    assert.equal(
        inspectClientCdpMessage(
            JSON.stringify({
                id: 4,
                sessionId: 's1',
                method: 'Input.dispatchMouseEvent',
                params: {
                    type: 'mouseReleased',
                    x: 420,
                    y: 260,
                    button: 'left',
                    clickCount: 1,
                },
            }),
            { humanizeInput: true },
        ).action,
        'humanize_mouse_release',
    );
    assert.equal(
        inspectClientCdpMessage(
            JSON.stringify({
                id: 5,
                sessionId: 's1',
                method: 'Input.dispatchMouseEvent',
                params: {
                    type: 'mouseWheel',
                    x: 420,
                    y: 260,
                    deltaX: 0,
                    deltaY: 360,
                },
            }),
            { humanizeInput: true },
        ).action,
        'humanize_mouse_wheel',
    );

    // 2. End-to-end WebSocket Pointer Shaper + Active Session Badge Tracking + Symmetric REST
    const chrome = await createFakeUpstreamChrome();
    const profiles = new Map([
        [
            PROFILE_1,
            {
                id: PROFILE_1,
                name: 'PointerProfile',
                groupName: 'work',
                tags: ['ai'],
                browserEngine: 'fingerprint-chromium',
                proxyId: PROXY_1,
                isRunning: true,
            },
        ],
    ]);
    const proxyState = {
        id: PROXY_1,
        name: 'ProxyUS',
        type: 'socks5',
        status: 'running',
        exitInfo: { status: 'ready', ip: '198.51.100.11', countryCode: 'US' },
    };
    const cookieStore = new Map();

    const backend = createAutomationBackend({
        chromeManager: {
            runningProcesses: new Map([
                [PROFILE_1, { debugPort: chrome.port, proxyId: PROXY_1 }],
            ]),
            getAllEnvironments: async () =>
                Array.from(profiles.values()).map((p) => structuredClone(p)),
            getRunningEnvironmentSummary: () => {
                const running = Array.from(profiles.values()).filter(
                    (p) => p.isRunning,
                );
                return {
                    count: running.length,
                    ids: running.map((p) => p.id),
                    names: running.map((p) => p.name),
                };
            },
            launchEnvironmentForAutomation: async (id) => {
                const p = profiles.get(id);
                if (!p) return false;
                p.isRunning = true;
                return true;
            },
            closeEnvironment: async (id) => {
                const p = profiles.get(id);
                if (!p) return false;
                p.isRunning = false;
                return true;
            },
            getAutomationConnectionInfo: async () => ({
                debugPort: chrome.port,
                wsEndpoint: chrome.wsEndpoint,
            }),
            createEnvironment: async (name, groupName, notes, opts = {}) => {
                const created = {
                    id: PROFILE_2,
                    name,
                    groupName,
                    notes,
                    tags: opts.tags || [],
                    proxyId: opts.proxyId,
                    browserEngine: opts.browserEngine || 'fingerprint-chromium',
                    isRunning: false,
                };
                profiles.set(PROFILE_2, created);
                return structuredClone(created);
            },
            cloneEnvironment: async (sourceId, newName) => {
                const src = profiles.get(sourceId);
                const cloneId = '66666666-6666-4666-8666-666666666666';
                const cloned = {
                    ...structuredClone(src),
                    id: cloneId,
                    name: newName || `${src.name}-clone`,
                    isRunning: false,
                };
                profiles.set(cloneId, cloned);
                return structuredClone(cloned);
            },
            clearEnvironmentCache: async () => ({ cleared: true, freedBytes: 2048 }),
            exportEnvironmentCookies: async (id) => {
                const list = cookieStore.get(id) || [];
                return {
                    count: list.length,
                    format: 'json',
                    content: JSON.stringify(list),
                };
            },
            importEnvironmentCookies: async (id, raw) => {
                const parsed = JSON.parse(raw);
                cookieStore.set(id, parsed);
                return { importedCount: parsed.length, totalParsed: parsed.length };
            },
        },
        proxyManager: {
            list: () => [structuredClone(proxyState)],
            isRunning: () => true,
            rotateProxyIp: async () => {
                proxyState.exitInfo = {
                    status: 'ready',
                    ip: '198.51.100.88',
                    countryCode: 'US',
                };
                return {
                    ok: true,
                    statusCode: 200,
                    exitInfo: structuredClone(proxyState.exitInfo),
                };
            },
        },
    });

    let sessionChangeSnapshots = [];
    const server = new AutomationServer({
        backend,
        cdpGuardOptions: {
            humanizeInput: true,
            onSessionsChanged: (counts) => {
                sessionChangeSnapshots.push(counts);
            },
        },
    });
    const { port } = await server.start({ port: 0 });
    t.after(async () => {
        await server.stop();
        await chrome.close();
    });

    const ws = new WebSocket(
        `ws://127.0.0.1:${port}/devtools/browser/${PROFILE_1}`,
    );
    await new Promise((resolve, reject) => {
        ws.once('open', resolve);
        ws.once('error', reject);
    });
    assert.equal(server.cdpGuard.getProfileSessionCount(PROFILE_1), 1);
    assert.ok(sessionChangeSnapshots.some((snap) => snap[PROFILE_1] === 1));

    // When PROFILE_1 has an active CDP session, GET /api/v1/profiles?status=idle returns 0
    const idleWhileBusy = await httpRequest({
        port,
        path: '/api/v1/profiles?status=idle',
    });
    assert.equal(idleWhileBusy.status, 200);
    assert.equal(idleWhileBusy.json.data.count, 0);

    // Teleport click from default cursor (280,220) to (40,50) -> Bezier approach + micro-jitter + dwell
    chrome.receivedFrames.length = 0;
    const clickStart = Date.now();
    await sendWsRpc(ws, {
        id: 501,
        sessionId: 'ptr-sess-1',
        method: 'Input.dispatchMouseEvent',
        params: {
            type: 'mousePressed',
            x: 40,
            y: 50,
            button: 'left',
            buttons: 1,
            clickCount: 1,
        },
    });
    const afterPress = Date.now();
    await sendWsRpc(ws, {
        id: 502,
        sessionId: 'ptr-sess-1',
        method: 'Input.dispatchMouseEvent',
        params: {
            type: 'mouseReleased',
            x: 40,
            y: 50,
            button: 'left',
            buttons: 0,
            clickCount: 1,
        },
    });
    const afterRelease = Date.now();

    const moveFrames = chrome.receivedFrames.filter(
        (f) =>
            f.method === 'Input.dispatchMouseEvent' &&
            f.params.type === 'mouseMoved',
    );
    const pressFrame = chrome.receivedFrames.find(
        (f) =>
            f.method === 'Input.dispatchMouseEvent' &&
            f.params.type === 'mousePressed',
    );
    const releaseFrame = chrome.receivedFrames.find(
        (f) =>
            f.method === 'Input.dispatchMouseEvent' &&
            f.params.type === 'mouseReleased',
    );

    assert.ok(moveFrames.length >= 5, `Expected >= 5 Bezier approach steps, got ${moveFrames.length}`);
    assert.ok(Math.abs(pressFrame.params.x - 40) <= 1.25);
    assert.ok(Math.abs(pressFrame.params.y - 50) <= 1.25);
    // Final mouseMoved must land on the exact same coordinate as mousePressed (zero 1px teleport)
    const lastTeleportMove = moveFrames[moveFrames.length - 1];
    assert.equal(lastTeleportMove.params.x, pressFrame.params.x);
    assert.equal(lastTeleportMove.params.y, pressFrame.params.y);
    assert.equal(releaseFrame.params.x, pressFrame.params.x);
    assert.equal(releaseFrame.params.y, pressFrame.params.y);
    assert.ok(
        afterRelease - afterPress >= 18,
        `Expected click dwell >= 18ms, got ${afterRelease - afterPress}ms (total=${afterRelease - clickStart}ms)`,
    );

    // Standard Puppeteer/Playwright click sequence (`mouseMoved(x,y)` -> `mousePressed(x,y)` -> `mouseReleased(x,y)`):
    // must settle the pointer onto the exact jittered click point BEFORE pressing, with pre-click pause & matching release.
    chrome.receivedFrames.length = 0;
    await sendWsRpc(ws, {
        id: 511,
        sessionId: 'ptr-sess-1',
        method: 'Input.dispatchMouseEvent',
        params: {
            type: 'mouseMoved',
            x: 320,
            y: 240,
            button: 'none',
            buttons: 0,
        },
    });
    const afterHoverMove = Date.now();
    await sendWsRpc(ws, {
        id: 512,
        sessionId: 'ptr-sess-1',
        method: 'Input.dispatchMouseEvent',
        params: {
            type: 'mousePressed',
            x: 320,
            y: 240,
            button: 'left',
            buttons: 1,
            clickCount: 1,
        },
    });
    const afterStdPress = Date.now();
    await sendWsRpc(ws, {
        id: 513,
        sessionId: 'ptr-sess-1',
        method: 'Input.dispatchMouseEvent',
        params: {
            type: 'mouseReleased',
            x: 320,
            y: 240,
            button: 'left',
            buttons: 0,
            clickCount: 1,
        },
    });
    const stdMoves = chrome.receivedFrames.filter(
        (f) =>
            f.method === 'Input.dispatchMouseEvent' &&
            f.params.type === 'mouseMoved',
    );
    const stdPress = chrome.receivedFrames.find(
        (f) =>
            f.method === 'Input.dispatchMouseEvent' &&
            f.params.type === 'mousePressed',
    );
    const stdRelease = chrome.receivedFrames.find(
        (f) =>
            f.method === 'Input.dispatchMouseEvent' &&
            f.params.type === 'mouseReleased',
    );
    assert.ok(stdMoves.length >= 6, `Expected curved approach + settle move, got ${stdMoves.length}`);
    assert.equal(stdMoves[stdMoves.length - 1].params.x, stdPress.params.x);
    assert.equal(stdMoves[stdMoves.length - 1].params.y, stdPress.params.y);
    assert.equal(stdRelease.params.x, stdPress.params.x);
    assert.equal(stdRelease.params.y, stdPress.params.y);
    assert.ok(
        afterStdPress - afterHoverMove >= 15,
        `Expected settle + hover-to-press pause >= 15ms, got ${afterStdPress - afterHoverMove}ms`,
    );

    // Momentum mouseWheel splits large deltaY into multiple frames summing to exact deltaY
    chrome.receivedFrames.length = 0;
    await sendWsRpc(ws, {
        id: 503,
        sessionId: 'ptr-sess-1',
        method: 'Input.dispatchMouseEvent',
        params: {
            type: 'mouseWheel',
            x: 40,
            y: 50,
            deltaX: 0,
            deltaY: 420,
        },
    });
    const wheelFrames = chrome.receivedFrames.filter(
        (f) =>
            f.method === 'Input.dispatchMouseEvent' &&
            f.params.type === 'mouseWheel',
    );
    assert.equal(wheelFrames.length, 4);
    assert.equal(
        wheelFrames.reduce((sum, f) => sum + f.params.deltaY, 0),
        420,
    );

    // Close WebSocket and verify session count returns to 0 and idle filter finds PROFILE_1
    const closedDone = new Promise((resolve) => ws.once('close', resolve));
    ws.close();
    await closedDone;
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(server.cdpGuard.getProfileSessionCount(PROFILE_1), 0);

    const idleAfterClose = await httpRequest({
        port,
        path: '/api/v1/profiles?status=idle',
    });
    assert.equal(idleAfterClose.json.data.count, 1);

    // 3. Symmetric Control Plane REST routes (`create`, `clone`, `rotate-ip`, `cookies`, `clear-cache`)
    const restCreate = await httpRequest({
        port,
        method: 'POST',
        path: '/api/v1/profiles/create',
        headers: { 'Content-Type': 'application/json' },
        body: { name: 'rest-created', groupName: 'api-pool', proxyId: PROXY_1 },
    });
    assert.equal(restCreate.status, 200);
    assert.equal(restCreate.json.data.profile.name, 'rest-created');

    const restClone = await httpRequest({
        port,
        method: 'POST',
        path: `/api/v1/profiles/${PROFILE_1}/clone`,
        headers: { 'Content-Type': 'application/json' },
        body: { newName: 'rest-cloned' },
    });
    assert.equal(restClone.status, 200);
    assert.equal(restClone.json.data.profile.name, 'rest-cloned');

    const restRotate = await httpRequest({
        port,
        method: 'POST',
        path: `/api/v1/profiles/${PROFILE_1}/rotate-ip`,
        headers: { 'Content-Type': 'application/json' },
        body: {},
    });
    assert.equal(restRotate.status, 200);
    assert.equal(restRotate.json.data.statusCode, 200);
    assert.equal(restRotate.json.data.proxy.id, PROXY_1);
    assert.equal(restRotate.json.data.proxy.exitInfo.ip, '198.51.100.88');

    const restImportCookies = await httpRequest({
        port,
        method: 'POST',
        path: `/api/v1/profiles/${PROFILE_1}/cookies`,
        headers: { 'Content-Type': 'application/json' },
        body: {
            cookies: JSON.stringify([
                { name: 'sess', value: 'synth_rest', domain: '.example.net', path: '/' },
            ]),
        },
    });
    assert.equal(restImportCookies.status, 200);
    assert.equal(restImportCookies.json.data.importedCount, 1);

    const restExportCookies = await httpRequest({
        port,
        path: `/api/v1/profiles/${PROFILE_1}/cookies?format=json`,
    });
    assert.equal(restExportCookies.status, 200);
    assert.equal(restExportCookies.json.data.count, 1);

    const restClearCache = await httpRequest({
        port,
        method: 'POST',
        path: `/api/v1/profiles/${PROFILE_2}/clear-cache`,
        headers: { 'Content-Type': 'application/json' },
        body: {},
    });
    assert.equal(restClearCache.status, 200);
    assert.equal(restClearCache.json.data.cleared, true);
});

test('cdpGuardPolicy: extractCdpRequestMeta and O(1) extractCdpResponseId handle large responses and ignore nested event IDs', () => {
    const reqMeta = extractCdpRequestMeta(
        JSON.stringify({
            id: 42,
            method: 'Page.captureScreenshot',
            sessionId: 'sess-1',
            params: { format: 'png' },
        }),
    );
    assert.deepEqual(reqMeta, {
        id: 42,
        method: 'Page.captureScreenshot',
        sessionId: 'sess-1',
    });

    // Multi-megabyte screenshot response still extracts id cleanly from prefix
    const hugeScreenshot = Buffer.from(
        `{"id":42,"sessionId":"sess-1","result":{"data":"${'A'.repeat(2 * 1024 * 1024)}"}}`,
    );
    assert.equal(extractCdpResponseId(hugeScreenshot), 42);

    // Response with sessionId before id
    assert.equal(
        extractCdpResponseId(
            JSON.stringify({ sessionId: 'sess-1', id: 99, result: {} }),
        ),
        99,
    );

    // Event containing nested "id" inside params must NOT be mistaken for a response id
    const targetEvent = JSON.stringify({
        method: 'Target.targetCreated',
        params: { targetInfo: { id: 'target-123', targetId: 'target-123' } },
    });
    assert.equal(extractCdpResponseId(targetEvent), null);
});

test('Guarded CDP Relay tracks stalled commands, exposes live diagnostics, and fails pending IDs explicitly on disconnect', async (t) => {
    const auditEvents = [];
    let hangScreenshot = true;

    const httpServer = http.createServer((req, res) => {
        const port = httpServer.address().port;
        if (req.url === '/json/version') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
                JSON.stringify({
                    Browser: 'Chrome/142.0.0.0',
                    webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/hang-test`,
                }),
            );
            return;
        }
        res.writeHead(404).end();
    });
    const wss = new WebSocketServer({ server: httpServer });
    wss.on('connection', (ws) => {
        ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString('utf8'));
            if (msg.method === 'Page.captureScreenshot' && hangScreenshot) {
                // Intentionally never reply to simulate a stalled Chromium command
                return;
            }
            ws.send(
                JSON.stringify({
                    id: msg.id,
                    ...(msg.sessionId ? { sessionId: msg.sessionId } : {}),
                    result: { ok: true },
                }),
            );
        });
    });
    await new Promise((resolve) =>
        httpServer.listen(0, '127.0.0.1', () => resolve()),
    );
    t.after(async () => {
        for (const c of wss.clients) c.terminate();
        await new Promise((r) => wss.close(r));
        await new Promise((r) => httpServer.close(r));
    });

    const upstreamPort = httpServer.address().port;
    const proxyState = {
        id: PROXY_1,
        name: 'DiagProxy',
        status: 'running',
        exitInfo: { status: 'ready', ip: '198.51.100.30' },
    };
    const backend = createAutomationBackend({
        chromeManager: {
            runningProcesses: new Map([
                [PROFILE_1, { debugPort: upstreamPort, proxyId: PROXY_1 }],
            ]),
            getAllEnvironments: async () => [
                {
                    id: PROFILE_1,
                    name: 'stall-test-profile',
                    groupName: 'pool',
                    proxyId: PROXY_1,
                    browserEngine: 'fingerprint-chromium',
                    isRunning: true,
                },
            ],
            getAutomationConnectionInfo: async () => ({
                debugPort: upstreamPort,
                wsEndpoint: `ws://127.0.0.1:${upstreamPort}/devtools/browser/hang-test`,
            }),
        },
        proxyManager: {
            list: () => [structuredClone(proxyState)],
            isRunning: () => proxyState.status === 'running',
        },
    });

    const server = new AutomationServer({
        backend,
        cdpGuardOptions: {
            slowCommandWarnMs: 70,
            watchdogIntervalMs: 25,
        },
        onAuditEvent: (event) => auditEvents.push(event),
    });
    const { port } = await server.start({ port: 0 });
    t.after(async () => {
        await server.stop();
    });

    const ws = new WebSocket(`ws://127.0.0.1:${port}/devtools/browser/${PROFILE_1}`);
    await new Promise((resolve, reject) => {
        ws.once('open', resolve);
        ws.once('error', reject);
    });

    const receivedReplies = [];
    ws.on('message', (raw) => {
        receivedReplies.push(JSON.parse(raw.toString('utf8')));
    });

    // Normal command completes cleanly
    ws.send(JSON.stringify({ id: 1, method: 'Browser.getVersion', params: {} }));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(receivedReplies.some((m) => m.id === 1 && m.result?.ok), true);

    // Send stalled command and wait past slowCommandWarnMs (70ms)
    ws.send(
        JSON.stringify({
            id: 2,
            sessionId: 'page-sess-1',
            method: 'Page.captureScreenshot',
            params: { format: 'png' },
        }),
    );
    await new Promise((r) => setTimeout(r, 140));

    // 1. Watchdog emitted slow command warning
    const slowAudit = auditEvents.find((e) => e.action === 'cdp.command.slow');
    assert.ok(slowAudit, 'Expected cdp.command.slow audit event');
    assert.equal(slowAudit.details.method, 'Page.captureScreenshot');

    // 2. Live diagnostics expose the stalled command to the AI
    const liveDiag = await httpRequest({
        port,
        path: `/api/v1/diagnostics?name=stall-test-profile`,
    });
    assert.equal(liveDiag.status, 200);
    assert.equal(liveDiag.json.data.cdp.activeSessions.length, 1);
    assert.equal(
        liveDiag.json.data.cdp.activeSessions[0].stalledCommands[0].method,
        'Page.captureScreenshot',
    );

    // 3. When bound proxy disconnects (Fail-Closed), Relay explicitly fails pending ID 2 BEFORE closing WS
    const closedPromise = new Promise((resolve) => ws.once('close', resolve));
    proxyState.status = 'stopped';
    server.cdpGuard.disconnectProfileSessions(
        PROFILE_1,
        'Bound proxy disconnected (Fail-Closed)',
    );
    await closedPromise;

    const failReply = receivedReplies.find((m) => m.id === 2);
    assert.ok(failReply, 'Expected explicit CDP JSON-RPC error reply for stalled command');
    assert.equal(failReply.sessionId, 'page-sess-1');
    assert.equal(failReply.error.code, -32000);
    assert.match(failReply.error.message, /Page\.captureScreenshot/);
    assert.match(failReply.error.message, /Bound proxy disconnected \(Fail-Closed\)/);

    // 4. Post-close diagnostics & session close audit retain abandonedCommands
    const closeAudit = auditEvents.find((e) => e.action === 'cdp.session.close');
    assert.ok(closeAudit);
    assert.equal(closeAudit.level, 'warn');
    assert.match(closeAudit.message, /Page\.captureScreenshot/);
    assert.equal(
        closeAudit.details.abandonedCommands[0].method,
        'Page.captureScreenshot',
    );

    const postDiag = await httpRequest({
        port,
        path: `/api/v1/diagnostics?profileId=${PROFILE_1}`,
    });
    assert.equal(postDiag.status, 200);
    assert.equal(
        postDiag.json.data.cdp.recentClosures[0].abandonedCommands[0].method,
        'Page.captureScreenshot',
    );
    hangScreenshot = false;
});

test('Guarded CDP Relay pipelines synthetic mouse/wheel steps under slow upstream ACKs and aggregates concurrent slow-command watchdog bursts', async (t) => {
    const auditEvents = [];
    const upstreamFrames = [];
    const upstreamTimers = new Set();
    let mouseAckDelayMs = 110;
    let failNextSyntheticMove = false;
    let hangCallFunction = false;

    const httpServer = http.createServer((req, res) => {
        const port = httpServer.address().port;
        if (req.url === '/json/version') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
                JSON.stringify({
                    Browser: 'Chrome/142.0.0.0',
                    webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/pipe-test`,
                }),
            );
            return;
        }
        res.writeHead(404).end();
    });
    const wss = new WebSocketServer({ server: httpServer });
    wss.on('connection', (ws) => {
        ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString('utf8'));
            upstreamFrames.push(msg);

            if (msg.method === 'Runtime.callFunctionOn' && hangCallFunction) {
                return;
            }

            const isSynthetic =
                typeof msg.id === 'number' && msg.id >= 1000000000;
            if (
                msg.method === 'Input.dispatchMouseEvent' &&
                isSynthetic &&
                failNextSyntheticMove
            ) {
                failNextSyntheticMove = false;
                ws.send(
                    JSON.stringify({
                        id: msg.id,
                        ...(msg.sessionId ? { sessionId: msg.sessionId } : {}),
                        error: {
                            code: -32000,
                            message: 'Target crashed during pipelined pointer step',
                        },
                    }),
                );
                return;
            }

            const delayMs =
                msg.method === 'Input.dispatchMouseEvent' ? mouseAckDelayMs : 0;
            const reply = () => {
                if (ws.readyState !== WebSocket.OPEN) return;
                ws.send(
                    JSON.stringify({
                        id: msg.id,
                        ...(msg.sessionId ? { sessionId: msg.sessionId } : {}),
                        result: { ok: true },
                    }),
                );
            };
            if (delayMs > 0) {
                const timer = setTimeout(() => {
                    upstreamTimers.delete(timer);
                    reply();
                }, delayMs);
                upstreamTimers.add(timer);
            } else {
                reply();
            }
        });
    });
    await new Promise((resolve) =>
        httpServer.listen(0, '127.0.0.1', () => resolve()),
    );
    t.after(async () => {
        for (const timer of upstreamTimers) clearTimeout(timer);
        upstreamTimers.clear();
        for (const c of wss.clients) c.terminate();
        await new Promise((r) => wss.close(r));
        await new Promise((r) => httpServer.close(r));
    });

    const upstreamPort = httpServer.address().port;
    const backend = createAutomationBackend({
        chromeManager: {
            runningProcesses: new Map([
                [PROFILE_1, { debugPort: upstreamPort, proxyId: PROXY_1 }],
            ]),
            getAllEnvironments: async () => [
                {
                    id: PROFILE_1,
                    name: 'pipe-test-profile',
                    groupName: 'pool',
                    proxyId: PROXY_1,
                    browserEngine: 'fingerprint-chromium',
                    isRunning: true,
                },
            ],
            getAutomationConnectionInfo: async () => ({
                debugPort: upstreamPort,
                wsEndpoint: `ws://127.0.0.1:${upstreamPort}/devtools/browser/pipe-test`,
            }),
        },
        proxyManager: {
            list: () => [
                {
                    id: PROXY_1,
                    name: 'PipeProxy',
                    status: 'running',
                    exitInfo: { status: 'ready', ip: '198.51.100.31' },
                },
            ],
            isRunning: () => true,
        },
    });

    const server = new AutomationServer({
        backend,
        cdpGuardOptions: {
            humanizeInput: true,
            humanizeSpeed: 'fast',
            slowCommandWarnMs: 80,
            watchdogIntervalMs: 30,
        },
        onAuditEvent: (event) => auditEvents.push(event),
    });
    const { port } = await server.start({ port: 0 });
    t.after(async () => {
        await server.stop();
    });

    const ws = new WebSocket(
        `ws://127.0.0.1:${port}/devtools/browser/${PROFILE_1}`,
    );
    await new Promise((resolve, reject) => {
        ws.once('open', resolve);
        ws.once('error', reject);
    });
    t.after(() => {
        if (ws.readyState === WebSocket.OPEN) ws.close();
    });

    // 1. Long Bezier mouseMoved (>= 8 steps) with 110ms upstream ACK latency must pipeline
    //    instead of serially waiting N * 110ms (>= 900ms+).
    upstreamFrames.length = 0;
    const tMove0 = Date.now();
    const moveReply = await sendWsRpc(ws, {
        id: 701,
        sessionId: 'pipe-sess-1',
        method: 'Input.dispatchMouseEvent',
        params: { type: 'mouseMoved', x: 760, y: 520, button: 'none', buttons: 0 },
    });
    const moveElapsedMs = Date.now() - tMove0;
    assert.deepEqual(moveReply.result, { ok: true });
    const moveFrames = upstreamFrames.filter(
        (f) =>
            f.method === 'Input.dispatchMouseEvent' &&
            f.params.type === 'mouseMoved',
    );
    assert.ok(
        moveFrames.length >= 8,
        `Expected >= 8 Bezier mouseMoved steps, got ${moveFrames.length}`,
    );
    assert.equal(moveFrames[moveFrames.length - 1].id, 701);
    assert.equal(moveFrames[moveFrames.length - 1].params.x, 760);
    assert.equal(moveFrames[moveFrames.length - 1].params.y, 520);
    // Serial dispatch would require moveFrames.length * 110ms + cadence (>= 1000ms).
    // Pipelined dispatch overlaps intermediate ACKs and finishes well below serial floor.
    assert.ok(
        moveElapsedMs < moveFrames.length * mouseAckDelayMs * 0.72,
        `Expected pipelined move (${moveFrames.length} steps @ ${mouseAckDelayMs}ms ACK) to finish well below serial floor, took ${moveElapsedMs}ms`,
    );

    // 2. Momentum mouseWheel (4 frames) also pipelines cleanly and preserves exact deltaY sum
    upstreamFrames.length = 0;
    const tWheel0 = Date.now();
    const wheelReply = await sendWsRpc(ws, {
        id: 702,
        sessionId: 'pipe-sess-1',
        method: 'Input.dispatchMouseEvent',
        params: {
            type: 'mouseWheel',
            x: 760,
            y: 520,
            deltaX: 0,
            deltaY: 420,
        },
    });
    const wheelElapsedMs = Date.now() - tWheel0;
    assert.deepEqual(wheelReply.result, { ok: true });
    const wheelFrames = upstreamFrames.filter(
        (f) =>
            f.method === 'Input.dispatchMouseEvent' &&
            f.params.type === 'mouseWheel',
    );
    assert.equal(wheelFrames.length, 4);
    assert.equal(
        wheelFrames.reduce((acc, f) => acc + f.params.deltaY, 0),
        420,
    );
    assert.ok(
        wheelElapsedMs < wheelFrames.length * mouseAckDelayMs * 0.9,
        `Expected pipelined wheel to finish faster than serial, took ${wheelElapsedMs}ms`,
    );

    // 3. Synthetic error inside a pipelined trajectory aborts cleanly and replies with JSON-RPC error
    mouseAckDelayMs = 10;
    failNextSyntheticMove = true;
    await new Promise((r) => setTimeout(r, 30));
    const errReply = await sendWsRpc(ws, {
        id: 703,
        sessionId: 'pipe-sess-1',
        method: 'Input.dispatchMouseEvent',
        params: { type: 'mouseMoved', x: 80, y: 90, button: 'none', buttons: 0 },
    });
    assert.equal(errReply.id, 703);
    assert.equal(errReply.error?.code, -32000);
    assert.match(
        errReply.error?.message || '',
        /Target crashed during pipelined pointer step/,
    );

    // 4. Watchdog burst aggregation: 5 concurrent stalled Runtime.callFunctionOn commands
    //    must emit ONE aggregated cdp.command.slow audit entry with stalledCount === 5
    auditEvents.length = 0;
    hangCallFunction = true;
    for (let i = 0; i < 5; i += 1) {
        ws.send(
            JSON.stringify({
                id: 800 + i,
                sessionId: 'pipe-sess-1',
                method: 'Runtime.callFunctionOn',
                params: { functionDeclaration: '() => 1' },
            }),
        );
    }
    await new Promise((r) => setTimeout(r, 150));

    const slowBursts = auditEvents.filter(
        (e) =>
            e.action === 'cdp.command.slow' &&
            e.details?.method === 'Runtime.callFunctionOn',
    );
    assert.equal(
        slowBursts.length,
        1,
        `Expected 1 aggregated cdp.command.slow alert for 5 concurrent stalled calls, got ${slowBursts.length}`,
    );
    assert.equal(slowBursts[0].details?.stalledCount, 5);
    assert.match(slowBursts[0].message, /等 5 条并发请求/);
    hangCallFunction = false;
});
