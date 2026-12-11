import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
    isProfileIdleForAutomation,
    isSilentTrayLaunchRequested,
} from '../electron/domain/aiRuntimeGovernancePolicy.js';
import { AutomationConfigRepository } from '../electron/repositories/automationConfigRepository.js';
import { createAutomationBackend } from '../electron/services/automationService.js';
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
    assert.equal(isProfileIdleForAutomation({ isRunning: true, activeCdpSessions: 0, inFlightLifecycleOps: 0 }), true);
    assert.equal(isProfileIdleForAutomation({ isRunning: false, activeCdpSessions: 0, inFlightLifecycleOps: 0 }), false);
    assert.equal(isProfileIdleForAutomation({ isRunning: true, activeCdpSessions: 1, inFlightLifecycleOps: 0 }), false);
    assert.equal(isProfileIdleForAutomation({ isRunning: true, activeCdpSessions: 0, inFlightLifecycleOps: 1 }), false);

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

    // Disconnecting PROFILE_1's CDP session immediately returns it to idle with zero manual release
    sessionCounts.set(PROFILE_1, 0);
    const idleAfterDisconnect = await httpJson({
        port,
        path: '/api/v1/profiles?status=idle',
    });
    assert.equal(idleAfterDisconnect.status, 200);
    assert.equal(idleAfterDisconnect.json.data.count, 2);

    // 3. Legacy leaseOwner field on REST start_profile is tolerated quietly without error or 409 lockouts
    const legacyStart = await httpJson({
        port,
        method: 'POST',
        path: '/api/v1/profiles/start',
        body: { name: 'pool-worker-1', leaseOwner: 'legacy-script' },
    });
    assert.equal(legacyStart.status, 200);
    assert.equal('lease' in legacyStart.json.data, false);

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

    // 5. MCP `multichrome://playbook` is neutral and free of lease/checkpoint/CAPTCHA instructions
    const playbookRes = await mcp.handlePayload({
        jsonrpc: '2.0',
        id: 3,
        method: 'resources/read',
        params: { uri: 'multichrome://playbook' },
    });
    const playbookText = playbookRes.result.contents[0].text;
    assert.equal(playbookRes.result.contents[0].mimeType, 'text/markdown');
    assert.match(playbookText, /status: "idle"/);
    assert.match(playbookText, /multichrome:\/\/diagnostics/);
    assert.equal(/lease|checkpoint|captcha/i.test(playbookText), false);
});
