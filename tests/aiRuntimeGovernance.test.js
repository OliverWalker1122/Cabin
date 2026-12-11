import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';
import {
    isProfileIdleForAutomation,
    isSilentTrayLaunchRequested,
} from '../electron/domain/aiRuntimeGovernancePolicy.js';
import { AutomationConfigRepository } from '../electron/repositories/automationConfigRepository.js';
import { createAutomationBackend } from '../electron/services/automationService.js';
import { ProxyCoordinator } from '../electron/services/proxyCoordinator.js';
import { AutomationServer } from '../electron/transport/automationServer.js';
import { createMcpHandler } from '../electron/transport/mcpServer.js';

const PROFILE_1 = '11111111-1111-4111-8111-111111111111';
const PROFILE_2 = '22222222-2222-4222-8222-222222222222';
const PROXY_1 = '33333333-3333-4333-8333-333333333333';

function httpJson({ port, method = 'GET', path = '/', body }) {
    return new Promise((resolve, reject) => {
        const serialized =
            body !== undefined ? JSON.stringify(body) : undefined;
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port,
                method,
                path,
                headers: {
                    Host: `127.0.0.1:${port}`,
                    ...(serialized !== undefined
                        ? {
                              'Content-Type': 'application/json',
                              'Content-Length': Buffer.byteLength(serialized),
                          }
                        : {}),
                },
            },
            (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(Buffer.from(c)));
                res.on('end', () => {
                    const text = Buffer.concat(chunks).toString('utf8');
                    resolve({
                        status: res.statusCode,
                        json: text ? JSON.parse(text) : null,
                    });
                });
            },
        );
        req.on('error', reject);
        if (serialized !== undefined) {
            req.write(serialized);
        }
        req.end();
    });
}

test('L0 aiRuntimeGovernancePolicy: automatic idle evaluation and --tray launch detection', () => {
    assert.equal(isProfileIdleForAutomation({ isRunning: true, activeCdpSessions: 0, inFlightLifecycleOps: 0, proxyHealthy: true }), true);
    assert.equal(isProfileIdleForAutomation({ isRunning: false, activeCdpSessions: 0, inFlightLifecycleOps: 0, proxyHealthy: true }), false);
    assert.equal(isProfileIdleForAutomation({ isRunning: true, activeCdpSessions: 1, inFlightLifecycleOps: 0, proxyHealthy: true }), false);
    assert.equal(isProfileIdleForAutomation({ isRunning: true, activeCdpSessions: 0, inFlightLifecycleOps: 1, proxyHealthy: true }), false);
    assert.equal(isProfileIdleForAutomation({ isRunning: true, activeCdpSessions: 0, inFlightLifecycleOps: 0, proxyHealthy: false }), false);

    assert.equal(isSilentTrayLaunchRequested(['electron', '.']), false);
    assert.equal(isSilentTrayLaunchRequested(['electron', '.', '--tray']), true);
    assert.equal(isSilentTrayLaunchRequested(['electron', '--daemon']), true);
    assert.equal(
        isSilentTrayLaunchRequested(['electron'], { wasOpenedAsHidden: true }),
        true,
    );
});

test('L1 AutomationConfigRepository persists startOnLoginInTray and notifies OS login item hook', () => {
    const map = new Map();
    const store = {
        get: (k, fb) => (map.has(k) ? map.get(k) : fb),
        set: (k, v) => map.set(k, structuredClone(v)),
    };
    const loginChanges = [];
    const repo = new AutomationConfigRepository({
        store,
        onLoginItemChange: (enabled) => loginChanges.push(enabled),
    });

    assert.equal(repo.getConfig().startOnLoginInTray, false);
    repo.updateConfig({ startOnLoginInTray: true });
    assert.equal(repo.getConfig().startOnLoginInTray, true);
    assert.deepEqual(loginChanges, [true]);

    const reloaded = new AutomationConfigRepository({ store });
    assert.equal(reloaded.getConfig().startOnLoginInTray, true);
});

test('End-to-end transparent concurrency coordination, zero manual-handoff blockers, and clean Playbook across MCP and REST', async (t) => {
    const profiles = new Map([
        [
            PROFILE_1,
            {
                id: PROFILE_1,
                name: 'pool-worker-1',
                groupName: 'pool',
                tags: ['ai'],
                proxyId: PROXY_1,
                browserEngine: 'fingerprint-chromium',
                isRunning: true,
            },
        ],
        [
            PROFILE_2,
            {
                id: PROFILE_2,
                name: 'pool-worker-2',
                groupName: 'pool',
                tags: ['ai'],
                proxyId: PROXY_1,
                browserEngine: 'fingerprint-chromium',
                isRunning: true,
            },
        ],
    ]);
    const proxyState = {
        id: PROXY_1,
        name: 'PoolProxy',
        status: 'running',
        exitInfo: { status: 'ready', ip: '198.51.100.20', countryCode: 'US' },
    };

    const sessionCounts = new Map([
        [PROFILE_1, 0],
        [PROFILE_2, 0],
    ]);
    const backend = createAutomationBackend({
        chromeManager: {
            runningProcesses: new Map([
                [PROFILE_1, { debugPort: 56101, proxyId: PROXY_1 }],
                [PROFILE_2, { debugPort: 56102, proxyId: PROXY_1 }],
            ]),
            getAllEnvironments: async () =>
                Array.from(profiles.values()).map((p) => ({
                    ...structuredClone(p),
                    activeCdpSessions: sessionCounts.get(p.id) || 0,
                })),
            getRunningEnvironmentSummary: () => ({
                count: 2,
                ids: [PROFILE_1, PROFILE_2],
                names: ['pool-worker-1', 'pool-worker-2'],
            }),
            launchEnvironmentForAutomation: async (id) => ({
                debugPort: id === PROFILE_1 ? 56101 : 56102,
                wsEndpoint: 'ws://127.0.0.1:56101/devtools/browser/internal',
            }),
            closeEnvironment: async (id) => {
                profiles.get(id).isRunning = false;
                return true;
            },
            getAutomationConnectionInfo: async (id) => ({
                debugPort: id === PROFILE_1 ? 56101 : 56102,
                wsEndpoint: 'ws://127.0.0.1:56101/devtools/browser/internal',
            }),
        },
        proxyManager: {
            list: () => [structuredClone(proxyState)],
            isRunning: () => true,
            rotateProxyIp: async () => {
                proxyState.exitInfo.ip = '198.51.100.77';
                return {
                    ok: true,
                    statusCode: 200,
                    exitInfo: structuredClone(proxyState.exitInfo),
                };
            },
        },
    });

    const server = new AutomationServer({ backend });
    const { port } = await server.start({ port: 0 });
    t.after(async () => {
        await server.stop();
    });
    // Override live session count lookup to test automatic CDP-driven idle separation
    backend.attachCdpGuard({
        getProfileSessionCount: (id) => sessionCounts.get(id) || 0,
        getActiveSlotSessionCount: () => sessionCounts.get(PROFILE_1) || 0,
        disconnectActiveSlotSessions: () => {},
        disconnectProfileSessions: () => {},
        closeAll: () => {},
    });
    const mcp = createMcpHandler({ backend });

    // 1. Starting PROFILE_1 via MCP returns clean endpoints without exposing lease/checkpoint internals
    const startA = await mcp.handlePayload({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
            name: 'start_profile',
            arguments: {
                name: 'pool-worker-1',
            },
        },
    });
    assert.equal(startA.result.isError, false);
    assert.equal('lease' in startA.result.structuredContent, false);
    assert.equal('lease' in startA.result.structuredContent.profile, false);
    assert.equal('checkpoint' in startA.result.structuredContent.profile, false);
    assert.equal(
        String(startA.result.structuredContent.wsEndpoint).includes('leaseOwner'),
        false,
    );

    // 2. Once an AI CDP session connects to PROFILE_1, idle pool automatically yields only PROFILE_2
    sessionCounts.set(PROFILE_1, 1);
    const idleList = await httpJson({
        port,
        path: '/api/v1/profiles?status=idle',
    });
    assert.equal(idleList.status, 200);
    assert.equal(idleList.json.data.count, 1);
    assert.equal(idleList.json.data.profiles[0].id, PROFILE_2);
    assert.equal('lease' in idleList.json.data.profiles[0], false);
    assert.equal('checkpoint' in idleList.json.data.profiles[0], false);

    // Summary view also hides lease/checkpoint internals
    const summaryList = await httpJson({
        port,
        path: '/api/v1/profiles?view=summary',
    });
    assert.equal(summaryList.status, 200);
    assert.equal('leased' in summaryList.json.data.profiles[0], false);
    assert.equal('leaseOwner' in summaryList.json.data.profiles[0], false);
    assert.equal('checkpointKind' in summaryList.json.data.profiles[0], false);

    // Starting PROFILE_2 while PROFILE_1 has an active slot session protects PROFILE_1 automatically
    const startB = await httpJson({
        port,
        method: 'POST',
        path: '/api/v1/profiles/start',
        body: { name: 'pool-worker-2' },
    });
    assert.equal(startB.status, 200);
    assert.equal(startB.json.data.isActiveTarget, false);

    // Starting or stopping an occupied profile fails fast with 409 PROFILE_BUSY unless stop passes force: true
    const busyStartRest = await httpJson({
        port,
        method: 'POST',
        path: '/api/v1/profiles/start',
        body: { name: 'pool-worker-1' },
    });
    assert.equal(busyStartRest.status, 409);
    assert.equal(busyStartRest.json.error.code, 'PROFILE_BUSY');

    const busyStopRest = await httpJson({
        port,
        method: 'POST',
        path: '/api/v1/profiles/stop',
        body: { name: 'pool-worker-1' },
    });
    assert.equal(busyStopRest.status, 409);
    assert.equal(busyStopRest.json.error.code, 'PROFILE_BUSY');

    // Disconnecting PROFILE_1's CDP session immediately returns it to idle with zero manual release
    sessionCounts.set(PROFILE_1, 0);
    const idleAfterDisconnect = await httpJson({
        port,
        path: '/api/v1/profiles?status=idle',
    });
    assert.equal(idleAfterDisconnect.status, 200);
    assert.equal(idleAfterDisconnect.json.data.count, 2);

    // 3. Legacy lease keys are rejected strictly on both REST and MCP (no backward compatibility shim)
    for (const legacyField of [
        { leaseOwner: 'legacy-script' },
        { leaseTtlSeconds: 60 },
        { forceLease: true },
    ]) {
        const restStartRejected = await httpJson({
            port,
            method: 'POST',
            path: '/api/v1/profiles/start',
            body: { name: 'pool-worker-1', ...legacyField },
        });
        assert.equal(restStartRejected.status, 400);
        assert.equal(restStartRejected.json.error.code, 'INVALID_INPUT');

        const restStopRejected = await httpJson({
            port,
            method: 'POST',
            path: '/api/v1/profiles/stop',
            body: { name: 'pool-worker-1', ...legacyField },
        });
        assert.equal(restStopRejected.status, 400);
        assert.equal(restStopRejected.json.error.code, 'INVALID_INPUT');

        const mcpStartRejected = await mcp.handlePayload({
            jsonrpc: '2.0',
            id: 21,
            method: 'tools/call',
            params: {
                name: 'start_profile',
                arguments: { name: 'pool-worker-1', ...legacyField },
            },
        });
        assert.equal(mcpStartRejected.result.isError, true);
        assert.equal(mcpStartRejected.result.structuredContent.error.code, 'INVALID_INPUT');
    }

    // 4. Manual lease & checkpoint endpoints/actions are not exposed
    const checkpointRoute = await httpJson({
        port,
        method: 'POST',
        path: `/api/v1/profiles/${PROFILE_1}/checkpoint`,
        body: { checkpointKind: 'captcha' },
    });
    assert.equal(checkpointRoute.status, 404);

    const leaseRoute = await httpJson({
        port,
        method: 'POST',
        path: `/api/v1/profiles/${PROFILE_1}/lease`,
        body: { leaseOwner: 'agent-a' },
    });
    assert.equal(leaseRoute.status, 404);

    const attentionFilter = await httpJson({
        port,
        path: '/api/v1/profiles?status=attention',
    });
    assert.equal(attentionFilter.status, 400);

    const rotateRes = await httpJson({
        port,
        method: 'POST',
        path: `/api/v1/profiles/${PROFILE_1}/rotate-ip`,
        body: {},
    });
    assert.equal(rotateRes.status, 200);
    assert.equal(rotateRes.json.data.action, 'rotate_ip');

    // 5. MCP `multichrome://playbook` is neutral, documents 409 PROFILE_BUSY & disconnect cleanup, and has zero lease/checkpoint/CAPTCHA terms
    const playbookRes = await mcp.handlePayload({
        jsonrpc: '2.0',
        id: 3,
        method: 'resources/read',
        params: { uri: 'multichrome://playbook' },
    });
    const playbookText = playbookRes.result.contents[0].text;
    assert.equal(playbookRes.result.contents[0].mimeType, 'text/markdown');
    assert.match(playbookText, /status: "idle"/);
    assert.match(playbookText, /409 PROFILE_BUSY/);
    assert.match(playbookText, /multichrome:\/\/diagnostics/);
    assert.equal(/lease|checkpoint|captcha/i.test(playbookText), false);
});

async function createMockUpstreamChrome() {
    const httpServer = http.createServer((req, res) => {
        if (req.url === '/json/version') {
            const addr = httpServer.address();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
                JSON.stringify({
                    Browser: 'Chrome/146.0.0.0',
                    webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/browser/internal`,
                }),
            );
            return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('[]');
    });
    const wss = new WebSocketServer({ server: httpServer });
    wss.on('connection', (ws) => {
        ws.on('message', (raw) => {
            try {
                const msg = JSON.parse(raw.toString('utf8'));
                if (msg.id !== undefined) {
                    ws.send(JSON.stringify({ id: msg.id, result: { ok: true } }));
                }
            } catch {
                // ignore
            }
        });
    });
    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const port = httpServer.address().port;
    return {
        port,
        wsEndpoint: `ws://127.0.0.1:${port}/devtools/browser/internal`,
        async close() {
            for (const c of wss.clients) c.terminate();
            await new Promise((resolve) => wss.close(resolve));
            await new Promise((resolve) => httpServer.close(resolve));
        },
    };
}

function connectWsWithResponse(url) {
    return new Promise((resolve) => {
        const ws = new WebSocket(url);
        let rejectedResponse = null;
        ws.once('unexpected-response', (_req, res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(Buffer.from(c)));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                let json = null;
                try {
                    json = JSON.parse(text);
                } catch {
                    // ignore
                }
                rejectedResponse = { statusCode: res.statusCode, json, text };
                resolve({ ok: false, ws, ...rejectedResponse });
            });
        });
        ws.once('open', () => {
            resolve({ ok: true, ws, statusCode: 101 });
        });
        ws.once('error', (err) => {
            if (!rejectedResponse) {
                resolve({ ok: false, ws, statusCode: 0, error: err });
            }
        });
    });
}

test('Real WebSocket: atomic 409 PROFILE_BUSY occupancy, implicit desktop default-slot pinning, shared ProxyCoordinator & proxy health idle filtering, and dual App Audit + API error logging', async (t) => {
    const chrome1 = await createMockUpstreamChrome();
    const chrome2 = await createMockUpstreamChrome();
    t.after(async () => {
        await chrome1.close();
        await chrome2.close();
    });

    // Desktop manually launched ONLY PROFILE_1 (`activeProfileId` stays null — implicit active slot!)
    const profiles = new Map([
        [
            PROFILE_1,
            {
                id: PROFILE_1,
                name: 'desktop-alpha',
                groupName: 'default',
                proxyId: PROXY_1,
                browserEngine: 'fingerprint-chromium',
                isRunning: true,
            },
        ],
        [
            PROFILE_2,
            {
                id: PROFILE_2,
                name: 'worker-beta',
                groupName: 'default',
                proxyId: null,
                browserEngine: 'fingerprint-chromium',
                isRunning: false,
            },
        ],
    ]);
    const proxyState = {
        id: PROXY_1,
        name: 'PrimaryProxy',
        status: 'running',
        exitInfo: { status: 'ready', ip: '198.51.100.30', countryCode: 'US' },
    };
    const chromeManager = {
        runningProcesses: new Map([
            [PROFILE_1, { debugPort: chrome1.port, proxyId: PROXY_1 }],
        ]),
        getAllEnvironments: async () =>
            Array.from(profiles.values()).map((p) => structuredClone(p)),
        getRunningEnvironmentSummary: () => {
            const running = Array.from(profiles.values()).filter((p) => p.isRunning);
            return {
                count: running.length,
                ids: running.map((p) => p.id),
                names: running.map((p) => p.name),
            };
        },
        launchEnvironmentForAutomation: async (id) => {
            const env = profiles.get(id);
            env.isRunning = true;
            const target = id === PROFILE_1 ? chrome1 : chrome2;
            chromeManager.runningProcesses.set(id, {
                debugPort: target.port,
                proxyId: env.proxyId || null,
            });
            return { debugPort: target.port, wsEndpoint: target.wsEndpoint };
        },
        closeEnvironment: async (id) => {
            const env = profiles.get(id);
            env.isRunning = false;
            chromeManager.runningProcesses.delete(id);
            return true;
        },
        getAutomationConnectionInfo: async (id) => {
            const target = id === PROFILE_1 ? chrome1 : chrome2;
            return { debugPort: target.port, wsEndpoint: target.wsEndpoint };
        },
    };
    const proxyManager = {
        list: () => [structuredClone(proxyState)],
        isRunning: (id) => id === PROXY_1 && proxyState.status === 'running',
    };
    const coordinator = new ProxyCoordinator({ chromeManager, proxyManager });
    const auditEvents = [];

    const backend = createAutomationBackend({
        chromeManager,
        proxyManager,
        proxyIntegration: coordinator,
    });
    const server = new AutomationServer({
        backend,
        onAuditEvent: (event) => auditEvents.push(event),
    });
    const { port } = await server.start({ port: 0 });
    t.after(async () => {
        await server.stop();
    });

    // 1. High #2: Agent 1 connects to default slot `/devtools/browser` while PROFILE_1 was only opened via desktop (`activeProfileId === null`)
    const agent1Conn = await connectWsWithResponse(
        `ws://127.0.0.1:${port}/devtools/browser`,
    );
    assert.equal(agent1Conn.ok, true);
    t.after(() => agent1Conn.ws.terminate());

    // Agent 2 starts PROFILE_2 without explicit `setActive`: MUST pin PROFILE_1 on the default slot & NOT disconnect Agent 1!
    const start2 = await httpJson({
        port,
        method: 'POST',
        path: '/api/v1/profiles/start',
        body: { name: 'worker-beta' },
    });
    assert.equal(start2.status, 200);
    assert.equal(start2.json.data.isActiveTarget, false);
    assert.equal(agent1Conn.ws.readyState, WebSocket.OPEN);
    assert.equal(backend.getActiveTargetSnapshot().activeProfileId, PROFILE_1);

    // Default discovery still unambiguously resolves to PROFILE_1 (not 409 AMBIGUOUS_ACTIVE_PROFILE)
    const verDefault = await httpJson({ port, path: '/json/version' });
    assert.equal(verDefault.status, 200);
    assert.ok(verDefault.json.webSocketDebuggerUrl.endsWith(`/${PROFILE_1}`));

    // 2. High #1 + Dual Error Logging: Two agents race to connect to pre-warmed PROFILE_2 simultaneously
    const [raceA, raceB] = await Promise.all([
        connectWsWithResponse(`ws://127.0.0.1:${port}/devtools/browser/${PROFILE_2}`),
        connectWsWithResponse(`ws://127.0.0.1:${port}/devtools/browser/${PROFILE_2}`),
    ]);
    const winner = raceA.ok ? raceA : raceB;
    const loser = raceA.ok ? raceB : raceA;
    assert.equal(winner.ok, true, 'Exactly one racing client should win occupancy');
    assert.equal(loser.ok, false, 'Competing client must be atomically rejected');
    assert.equal(loser.statusCode, 409);
    assert.equal(loser.json?.error?.code, 'PROFILE_BUSY');
    assert.equal(loser.json?.error?.details?.profileId, PROFILE_2);
    assert.ok(
        auditEvents.some(
            (e) =>
                e.action === 'cdp.upgrade.rejected' &&
                e.profileId === PROFILE_2 &&
                e.details?.errorCode === 'PROFILE_BUSY',
        ),
        'App Audit Log must record PROFILE_BUSY rejection on CDP upgrade',
    );
    t.after(() => winner.ws.terminate());

    // Competing REST `start` and non-forced `stop` on occupied PROFILE_2 fail with 409 PROFILE_BUSY + App Audit Logs
    const restBusyStart = await httpJson({
        port,
        method: 'POST',
        path: '/api/v1/profiles/start',
        body: { name: 'worker-beta' },
    });
    assert.equal(restBusyStart.status, 409);
    assert.equal(restBusyStart.json.error.code, 'PROFILE_BUSY');
    assert.ok(
        auditEvents.some(
            (e) =>
                e.action === 'rest.post' &&
                e.profileId === PROFILE_2 &&
                e.details?.errorCode === 'PROFILE_BUSY',
        ),
    );

    const restBusyStop = await httpJson({
        port,
        method: 'POST',
        path: '/api/v1/profiles/stop',
        body: { name: 'worker-beta' },
    });
    assert.equal(restBusyStop.status, 409);
    assert.equal(restBusyStop.json.error.code, 'PROFILE_BUSY');
    assert.equal(winner.ws.readyState, WebSocket.OPEN);

    // Forced stop disconnects winner and closes PROFILE_2
    const winnerClosed = new Promise((resolve) => winner.ws.once('close', resolve));
    const restForceStop = await httpJson({
        port,
        method: 'POST',
        path: '/api/v1/profiles/stop',
        body: { name: 'worker-beta', force: true },
    });
    assert.equal(restForceStop.status, 200);
    assert.equal(restForceStop.json.data.stopped, true);
    await winnerClosed;

    // 3. Medium #3: Disconnect Agent 1 -> PROFILE_1 is idle; during desktop `coordinator.runForProfile`, PROFILE_1 is excluded from `status=idle`
    const agent1Closed = new Promise((resolve) => agent1Conn.ws.once('close', resolve));
    agent1Conn.ws.close();
    await agent1Closed;
    await new Promise((r) => setTimeout(r, 25));

    const idleBeforeDesktopOp = await httpJson({
        port,
        path: '/api/v1/profiles?status=idle',
    });
    assert.deepEqual(
        idleBeforeDesktopOp.json.data.profiles.map((p) => p.id),
        [PROFILE_1],
    );

    let releaseDesktopOp;
    const desktopPending = coordinator.runForProfile(
        PROFILE_1,
        () =>
            new Promise((resolve) => {
                releaseDesktopOp = resolve;
            }),
    );
    const idleDuringDesktopOp = await httpJson({
        port,
        path: '/api/v1/profiles?status=idle',
    });
    assert.equal(idleDuringDesktopOp.json.data.count, 0);
    releaseDesktopOp();
    await desktopPending;

    const idleAfterDesktopOp = await httpJson({
        port,
        path: '/api/v1/profiles?status=idle',
    });
    assert.equal(idleAfterDesktopOp.json.data.count, 1);

    // Unhealthy bound proxy excludes PROFILE_1 from `status=idle`
    proxyState.status = 'error';
    const idleWithBrokenProxy = await httpJson({
        port,
        path: '/api/v1/profiles?status=idle',
    });
    assert.equal(idleWithBrokenProxy.json.data.count, 0);

    // 4. Dual error logging on unknown endpoint & invalid MCP method
    const notFound = await httpJson({ port, path: '/unknown-route' });
    assert.equal(notFound.status, 404);
    assert.ok(
        auditEvents.some(
            (e) => e.action === 'http.not_found' && e.details?.statusCode === 404,
        ),
    );
    const badMcp = await httpJson({
        port,
        method: 'POST',
        path: '/mcp',
        body: { jsonrpc: '2.0', id: 99, method: 'unknown/method' },
    });
    assert.equal(badMcp.status, 200);
    assert.equal(badMcp.json.error.code, -32601);
    assert.ok(
        auditEvents.some(
            (e) =>
                e.action === 'mcp.method_not_found' &&
                e.details?.errorCode === 'METHOD_NOT_FOUND',
        ),
    );
});
