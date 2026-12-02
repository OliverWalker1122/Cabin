import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
    createCheckpointRecord,
    createLeaseRecord,
    evaluateLeaseAccess,
    formatLeaseForAutomation,
    isSilentTrayLaunchRequested,
    shouldAutoClearCheckpointOnAction,
    validateCheckpointKind,
    validateLeaseOwner,
    validateLeaseTtlSeconds,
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

test('L0 aiRuntimeGovernancePolicy: lease collision, TTL expiry, checkpoint self-heal rules, and --tray launch detection', () => {
    assert.equal(validateLeaseOwner('  worker-01  '), 'worker-01');
    assert.equal(validateLeaseOwner(''), undefined);
    assert.throws(() => validateLeaseOwner('', { required: true }), /required/);
    assert.throws(() => validateLeaseOwner('bad\nowner'), /printable/);
    assert.equal(validateLeaseTtlSeconds(undefined), 900);
    assert.equal(validateLeaseTtlSeconds(60), 60);
    assert.throws(() => validateLeaseTtlSeconds(5), /between 10 and 86400/);

    assert.equal(validateCheckpointKind('captcha'), 'captcha');
    assert.throws(() => validateCheckpointKind('unknown_flag'), /checkpointKind/);

    const t0 = 1_700_000_000_000;
    const lease = createLeaseRecord('agent-alpha', 120, t0);
    assert.equal(evaluateLeaseAccess(lease, 'agent-alpha', t0 + 5000).allowed, true);
    assert.equal(evaluateLeaseAccess(lease, 'agent-beta', t0 + 5000).allowed, false);
    assert.equal(evaluateLeaseAccess(lease, undefined, t0 + 5000).allowed, false);
    // Expired after 121s -> unlocked automatically
    assert.equal(evaluateLeaseAccess(lease, 'agent-beta', t0 + 121_000).allowed, true);
    assert.equal(formatLeaseForAutomation(lease, t0 + 121_000), null);

    const rateChk = createCheckpointRecord(
        { kind: 'rate_limited', message: 'HTTP 429\non search', flaggedBy: 'agent-alpha' },
        t0,
    );
    assert.equal(rateChk.message, 'HTTP 429 on search');
    assert.equal(shouldAutoClearCheckpointOnAction(rateChk, 'rotate_ip'), true);
    assert.equal(shouldAutoClearCheckpointOnAction(rateChk, 'import_cookies'), false);

    const captchaChk = createCheckpointRecord({ kind: 'captcha' }, t0);
    assert.equal(shouldAutoClearCheckpointOnAction(captchaChk, 'rotate_ip'), false);

    const authChk = createCheckpointRecord({ kind: 'auth_expired' }, t0);
    assert.equal(shouldAutoClearCheckpointOnAction(authChk, 'import_cookies'), true);

    assert.equal(isSilentTrayLaunchRequested(['electron', '.']), false);
    assert.equal(isSilentTrayLaunchRequested(['electron', '.', '--tray']), true);
    assert.equal(isSilentTrayLaunchRequested(['electron', '--daemon']), true);
    assert.equal(isSilentTrayLaunchRequested(['electron'], { wasOpenedAsHidden: true }), true);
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

test('End-to-end Profile Lease + Checkpoint Self-Heal + Playbook Resource across MCP and symmetric REST', async (t) => {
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

    let governanceEvents = 0;
    const backend = createAutomationBackend({
        chromeManager: {
            runningProcesses: new Map([
                [PROFILE_1, { debugPort: 56101, proxyId: PROXY_1 }],
                [PROFILE_2, { debugPort: 56102, proxyId: PROXY_1 }],
            ]),
            getAllEnvironments: async () =>
                Array.from(profiles.values()).map((p) => structuredClone(p)),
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
    backend.setGovernanceListener(() => {
        governanceEvents += 1;
    });

    const server = new AutomationServer({ backend });
    const { port } = await server.start({ port: 0 });
    t.after(async () => {
        await server.stop();
    });
    const mcp = createMcpHandler({ backend });

    // 1. Agent A leases PROFILE_1 via start_profile; Agent B collision gets 409 PROFILE_LEASED
    const startA = await mcp.handlePayload({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
            name: 'start_profile',
            arguments: {
                name: 'pool-worker-1',
                leaseOwner: 'agent-a',
                leaseTtlSeconds: 300,
            },
        },
    });
    assert.equal(startA.result.isError, false);
    assert.equal(startA.result.structuredContent.lease.owner, 'agent-a');
    assert.match(
        startA.result.structuredContent.wsEndpoint,
        /\?leaseOwner=agent-a$/,
    );

    // Data-plane HTTP discovery on leased profile rejects unleased or mismatched caller with 409, allows matching leaseOwner
    const unleasedCdpVer = await httpJson({
        port,
        path: `/cdp/${PROFILE_1}/json/version`,
    });
    assert.equal(unleasedCdpVer.status, 409);
    assert.equal(unleasedCdpVer.json.error.code, 'PROFILE_LEASED');

    const collideRest = await httpJson({
        port,
        method: 'POST',
        path: '/api/v1/profiles/start',
        body: { name: 'pool-worker-1', leaseOwner: 'agent-b' },
    });
    assert.equal(collideRest.status, 409);
    assert.equal(collideRest.json.error.code, 'PROFILE_LEASED');

    // Idle pool now returns ONLY PROFILE_2 because PROFILE_1 is leased!
    const idleList = await httpJson({
        port,
        path: '/api/v1/profiles?status=idle',
    });
    assert.equal(idleList.status, 200);
    assert.equal(idleList.json.data.count, 1);
    assert.equal(idleList.json.data.profiles[0].id, PROFILE_2);

    // 2. Flag rate_limited checkpoint on PROFILE_1 -> status=attention finds it -> rotate-ip auto-clears it!
    const flagRate = await httpJson({
        port,
        method: 'POST',
        path: `/api/v1/profiles/${PROFILE_1}/checkpoint`,
        body: {
            checkpointKind: 'rate_limited',
            message: '429 Too Many Requests',
            leaseOwner: 'agent-a',
        },
    });
    assert.equal(flagRate.status, 200);
    assert.equal(flagRate.json.data.checkpoint.kind, 'rate_limited');

    const attentionList = await httpJson({
        port,
        path: '/api/v1/profiles?status=attention',
    });
    assert.equal(attentionList.json.data.count, 1);
    assert.equal(attentionList.json.data.profiles[0].id, PROFILE_1);

    const healed = await httpJson({
        port,
        method: 'POST',
        path: `/api/v1/profiles/${PROFILE_1}/rotate-ip`,
        body: {},
    });
    assert.equal(healed.status, 200);
    assert.equal(healed.json.data.checkpointCleared, true);
    assert.equal(backend.getProfileRuntimeGovernance(PROFILE_1).checkpoint, null);

    // 3. Flag CAPTCHA checkpoint via MCP & clear via UI supervisor hook (`clearProfileCheckpoint`)
    const flagCaptcha = await mcp.handlePayload({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
            name: 'manage_profile',
            arguments: {
                action: 'flag_checkpoint',
                profileId: PROFILE_2,
                checkpointKind: 'captcha',
                message: 'Turnstile challenge',
            },
        },
    });
    assert.equal(flagCaptcha.result.isError, false);
    assert.equal(
        backend.getProfileRuntimeGovernance(PROFILE_2).checkpoint.kind,
        'captcha',
    );

    const uiCleared = backend.clearProfileCheckpoint(PROFILE_2);
    assert.equal(uiCleared.cleared, true);
    assert.equal(backend.getProfileRuntimeGovernance(PROFILE_2).checkpoint, null);

    // 4. Release lease on PROFILE_1 via standard bodyless DELETE /api/v1/profiles/:id/lease?leaseOwner=agent-a
    const releaseRes = await httpJson({
        port,
        method: 'DELETE',
        path: `/api/v1/profiles/${PROFILE_1}/lease?leaseOwner=agent-a`,
    });
    assert.equal(releaseRes.status, 200);
    assert.equal(releaseRes.json.data.released, true);
    assert.ok(governanceEvents >= 4);

    const idleAfterRelease = await httpJson({
        port,
        path: '/api/v1/profiles?status=idle',
    });
    assert.equal(idleAfterRelease.json.data.count, 2);

    // 5. MCP `multichrome://playbook` resource returns token-free AI orchestration guide
    const playbookRes = await mcp.handlePayload({
        jsonrpc: '2.0',
        id: 3,
        method: 'resources/read',
        params: { uri: 'multichrome://playbook' },
    });
    assert.equal(playbookRes.result.contents[0].mimeType, 'text/markdown');
    assert.match(playbookRes.result.contents[0].text, /status: "idle"/);
    assert.match(playbookRes.result.contents[0].text, /leaseOwner/);
});
