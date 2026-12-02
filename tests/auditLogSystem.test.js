import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket, { WebSocketServer } from 'ws';
import {
    buildDailyLogFileName,
    createAuditBurstDeduplicator,
    formatLocalDateKey,
    inferProfileContextFromLogMessage,
    isDateKeyExpired,
    normalizeAuditLogEntry,
    parseLogFileName,
    selectExpiredLogFiles,
} from '../electron/domain/auditLogPolicy.js';
import { buildSanitizedSupportBundle } from '../electron/domain/supportBundle.js';
import { AuditLogRepository } from '../electron/repositories/auditLogRepository.js';
import { ProxyRepository } from '../electron/repositories/proxyRepository.js';
import { AuditLogService } from '../electron/services/auditLogService.js';
import { ProxyService } from '../electron/services/proxyService.js';
import { AutomationServer } from '../electron/transport/automationServer.js';
import { createAutomationBackend } from '../electron/services/automationService.js';

function createTempLogsDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'cabin-audit-logs-'));
}

test('auditLogPolicy: redacts secrets, OS home usernames, cookies, and typed text while normalizing fields', () => {
    const entry = normalizeAuditLogEntry({
        level: 'info',
        category: 'automation',
        actor: 'mcp',
        action: 'mcp.manage_profile:import_cookies',
        profileId: '11111111-1111-4111-8111-111111111111',
        profileName: 'Demo Alpha',
        message:
            'Import from C:\\Users\\alice\\secret.json https://user:pass@example.test/private?token=abc Authorization: Bearer tok123',
        details: {
            cookiesText: 'session=top-secret-cookie',
            password: 'my-password',
            text: 'typed-secret-value',
            homeMac: '/Users/bob/docs',
            homeLinux: '/home/carol/app',
            safeCount: 12,
        },
    });

    assert.equal(entry.category, 'automation');
    assert.equal(entry.actor, 'mcp');
    assert.equal(entry.profileName, 'Demo Alpha');
    assert.ok(!entry.message.includes('alice'));
    assert.ok(!entry.message.includes('pass'));
    assert.ok(!entry.message.includes('tok123'));
    assert.ok(entry.message.includes('C:\\Users\\[用户]\\secret.json'));
    assert.ok(entry.message.includes('https://example.test/'));
    assert.equal(entry.details.cookiesText, '[已隐藏]');
    assert.equal(entry.details.password, '[已隐藏]');
    assert.equal(entry.details.text, '[已隐藏]');
    assert.equal(entry.details.homeMac, '/Users/[用户]/docs');
    assert.equal(entry.details.homeLinux, '/home/[用户]/app');
    assert.equal(entry.details.safeCount, 12);
});

test('auditLogPolicy: infers profile attribution from launch, kernel, and internal CDP runtime logs', () => {
    const profiles = [
        {
            id: '11111111-1111-4111-8111-111111111111',
            name: 'Demo Alpha',
            proxyId: 'proxy-jp-1',
        },
        {
            id: '22222222-2222-4222-8222-222222222222',
            name: 'Demo Beta',
            proxyId: 'proxy-us-2',
        },
    ];

    const byName = inferProfileContextFromLogMessage(
        '[Demo Alpha] 使用 C++ 指纹内核 148.0.7778.215 (seed=12345)',
        profiles,
    );
    assert.equal(byName?.profileId, profiles[0].id);
    assert.equal(byName?.profileName, 'Demo Alpha');
    assert.equal(byName?.proxyId, 'proxy-jp-1');

    const byShortId = inferProfileContextFromLogMessage(
        '[CDP] 启动页已跳过 (11111111): already-open',
        profiles,
    );
    assert.equal(byShortId?.profileId, profiles[0].id);
    assert.equal(byShortId?.profileName, 'Demo Alpha');

    const byEmojiPrefix = inferProfileContextFromLogMessage(
        '✅ [Demo Alpha] CDP连接成功 - ID:11111111',
        profiles,
    );
    assert.equal(byEmojiPrefix?.profileId, profiles[0].id);

    const byFullUuid = inferProfileContextFromLogMessage(
        '更新Chrome环境: Demo Beta (22222222-2222-4222-8222-222222222222)',
        profiles,
    );
    assert.equal(byFullUuid?.profileId, profiles[1].id);

    const genericApp = inferProfileContextFromLogMessage(
        '[AutomationServer] Listening on http://127.0.0.1:18924',
        profiles,
    );
    assert.equal(genericApp, null);
});

test('auditLogPolicy: enforces exact 7-day rolling retention and unified daily filename parsing', () => {
    const now = new Date(2026, 11, 10, 12, 0, 0); // 2026-12-10 local
    assert.equal(formatLocalDateKey(now), '2026-12-10');
    assert.equal(
        buildDailyLogFileName('2026-12-10', 0),
        'cabin-2026-12-10.jsonl',
    );
    assert.equal(
        buildDailyLogFileName('2026-12-10', 2),
        'cabin-2026-12-10.p2.jsonl',
    );
    assert.deepEqual(parseLogFileName('cabin-2026-12-09.p1.jsonl'), {
        prefix: 'cabin',
        dateKey: '2026-12-09',
        part: 1,
    });
    assert.equal(parseLogFileName('main.log'), null);

    // 7-day window keeps today (Dec 10) through Dec 4 (7 calendar days inclusive)
    assert.equal(isDateKeyExpired('2026-12-10', now, 7), false);
    assert.equal(isDateKeyExpired('2026-12-04', now, 7), false);
    // Dec 3 is 7 days prior (8th day) -> expired
    assert.equal(isDateKeyExpired('2026-12-03', now, 7), true);
    assert.equal(isDateKeyExpired('2026-11-28', now, 7), true);

    const expired = selectExpiredLogFiles(
        [
            'cabin-2026-12-10.jsonl',
            'cabin-2026-12-04.jsonl',
            'cabin-2026-12-03.jsonl',
            'cabin-2026-12-01.p1.jsonl',
            'main.log',
            'README.txt',
        ],
        now,
        7,
    );
    assert.deepEqual(expired, [
        'cabin-2026-12-03.jsonl',
        'cabin-2026-12-01.p1.jsonl',
    ]);
});

test('AuditLogRepository & AuditLogService: writes single daily file, rolls 7-day history, merges bound proxy into profile timeline, and rotates oversized parts', async (t) => {
    const logsDir = createTempLogsDir();
    t.after(() => {
        fs.rmSync(logsDir, { recursive: true, force: true });
    });

    const fixedNow = new Date(2026, 11, 10, 15, 30, 0); // 2026-12-10 local
    const repo = new AuditLogRepository({
        logsDir,
        retentionDays: 7,
        maxFileBytes: 4096,
        maxPartsPerDay: 2,
        now: () => fixedNow,
    });
    const service = new AuditLogService({
        repository: repo,
        resolveProfileRelatedProxyId: (id) =>
            id === 'demo-alpha-id' ? 'proxy-demo-alpha' : undefined,
        now: () => fixedNow,
    });

    // Seed an expired daily file (8 days old) and a valid historical file (2 days old) plus an unrelated file
    fs.mkdirSync(repo.getAuditDir(), { recursive: true });
    fs.writeFileSync(
        path.join(repo.getAuditDir(), 'cabin-2026-12-02.jsonl'),
        `${JSON.stringify(
            normalizeAuditLogEntry({
                time: new Date(2026, 11, 2, 10, 0, 0),
                category: 'profile',
                actor: 'manual',
                action: 'profile.launch',
                profileId: 'demo-alpha-id',
                profileName: 'Demo Alpha',
                message: 'expired history entry',
            }),
        )}\n`,
        'utf8',
    );
    fs.writeFileSync(
        path.join(repo.getAuditDir(), 'cabin-2026-12-08.jsonl'),
        `${JSON.stringify(
            normalizeAuditLogEntry({
                time: new Date(2026, 11, 8, 10, 0, 0),
                category: 'automation',
                actor: 'mcp',
                action: 'mcp.start_profile',
                profileId: 'demo-alpha-id',
                profileName: 'Demo Alpha',
                message: 'historical mcp start',
            }),
        )}\nnot-valid-json-line\n`,
        'utf8',
    );
    fs.writeFileSync(
        path.join(repo.getAuditDir(), 'keep-unrelated.txt'),
        'untouched',
        'utf8',
    );

    const pruned = await service.pruneExpiredAsync(fixedNow);
    assert.deepEqual(pruned.deletedFiles, ['cabin-2026-12-02.jsonl']);
    assert.equal(
        fs.existsSync(path.join(repo.getAuditDir(), 'cabin-2026-12-02.jsonl')),
        false,
    );
    assert.equal(
        fs.existsSync(path.join(repo.getAuditDir(), 'cabin-2026-12-08.jsonl')),
        true,
    );
    assert.equal(
        fs.existsSync(path.join(repo.getAuditDir(), 'keep-unrelated.txt')),
        true,
    );

    // Record events across app, profile, automation, bound proxy, and an unrelated proxy
    service.recordApp('info', 'app.startup', 'Application starting...', {
        time: new Date(2026, 11, 10, 15, 0, 0),
    });
    service.recordProfile('info', 'profile.launch', '手动启动 Demo Alpha', {
        time: new Date(2026, 11, 10, 15, 1, 0),
        actor: 'manual',
        profileId: 'demo-alpha-id',
        profileName: 'Demo Alpha',
    });
    service.recordProxy('warn', 'proxy.singbox', '[Demo AlphaProxy] 代理隧道超时', {
        time: new Date(2026, 11, 10, 15, 1, 30),
        proxyId: 'proxy-demo-alpha',
        proxyName: 'Demo AlphaProxy',
    });
    service.recordProxy('warn', 'proxy.singbox', '[OtherProxy] 无关代理告警', {
        time: new Date(2026, 11, 10, 15, 1, 45),
        proxyId: 'proxy-other',
        proxyName: 'OtherProxy',
    });
    service.recordAutomation('info', 'cdp.humanize.mouse_click', '模拟鼠标点击', {
        time: new Date(2026, 11, 10, 15, 2, 0),
        actor: 'cdp',
        profileId: 'demo-alpha-id',
        profileName: 'Demo Alpha',
        details: { trajectorySteps: 9, dwellMs: 44 },
    });

    // Querying Demo Alpha before flush automatically merges profile + automation + its bound proxy (excluding unrelated proxy & app logs)
    const demoAlphaToday = await service.queryLogs({
        date: '2026-12-10',
        profileId: 'demo-alpha-id',
    });
    assert.deepEqual(
        demoAlphaToday.entries.map((e) => e.action),
        ['profile.launch', 'proxy.singbox', 'cdp.humanize.mouse_click'],
    );
    assert.equal(demoAlphaToday.entries[1].proxyId, 'proxy-demo-alpha');

    await service.flush();

    // Verify ONLY a single daily file exists for 2026-12-10 (not split into 4 category files)
    const filesAfterFlush = fs
        .readdirSync(repo.getAuditDir())
        .filter((name) => name.includes('2026-12-10'));
    assert.deepEqual(filesAfterFlush, ['cabin-2026-12-10.jsonl']);

    // Verify historical recent 7-day query merges Dec 08 + Dec 10 for Demo Alpha in chronological order
    const recentDemoAlpha = await service.queryLogs({
        date: 'recent',
        profileId: 'demo-alpha-id',
    });
    assert.deepEqual(
        recentDemoAlpha.entries.map((e) => e.action),
        [
            'mcp.start_profile',
            'profile.launch',
            'proxy.singbox',
            'cdp.humanize.mouse_click',
        ],
    );

    // Verify clearing session memory does NOT delete persisted 7-day history files
    service.clearSessionEntries();
    const sessionAfterClear = await service.queryLogs({ date: 'session' });
    assert.equal(sessionAfterClear.entries.length, 0);
    const diskAfterClear = await service.queryLogs({ date: '2026-12-10' });
    assert.equal(diskAfterClear.entries.length, 5);

    // Verify size-based part rotation (maxFileBytes=4096, maxPartsPerDay=2)
    for (let i = 0; i < 40; i += 1) {
        service.recordApp(
            'debug',
            'app.bulk',
            `bulk-entry-${i}-${'x'.repeat(200)}`,
            {
                time: new Date(2026, 11, 10, 15, 10, i),
            },
        );
    }
    await service.flush();
    assert.equal(
        fs.existsSync(path.join(repo.getAuditDir(), 'cabin-2026-12-10.p1.jsonl')),
        true,
    );
    // Must not exceed maxPartsPerDay (2 => p0 and p1 only, no p2)
    assert.equal(
        fs.existsSync(path.join(repo.getAuditDir(), 'cabin-2026-12-10.p2.jsonl')),
        false,
    );

    // Verify flushSync immediately persists queued entries on shutdown
    service.recordProxy('info', 'proxy.shutdown', 'sync flush check', {
        time: new Date(2026, 11, 11, 9, 0, 0),
        proxyId: 'proxy-demo-alpha',
    });
    service.flushSync();
    const afterSyncFlush = await service.queryLogs({
        date: '2026-12-11',
        category: 'proxy',
        search: 'sync flush check',
    });
    assert.equal(afterSyncFlush.entries.length, 1);

    const availableDates = await service.listDates();
    assert.deepEqual(
        availableDates.map((d) => d.date),
        ['2026-12-11', '2026-12-10', '2026-12-08'],
    );
});

test('supportBundle preserves timestamp from applicationLogs `time` field and audit metadata', () => {
    const bundle = buildSanitizedSupportBundle({
        recentLogs: [
            {
                id: 'log-1',
                time: '2026-12-01T12:00:00.000Z',
                level: 'info',
                category: 'automation',
                actor: 'cdp',
                action: 'cdp.humanize.mouse_click',
                profileName: 'Demo Alpha',
                message: '模拟鼠标点击 (100, 100)',
            },
        ],
    });
    assert.equal(bundle.recentLogs.length, 1);
    assert.equal(bundle.recentLogs[0].timestamp, '2026-12-01T12:00:00.000Z');
    assert.equal(bundle.recentLogs[0].category, 'automation');
    assert.equal(bundle.recentLogs[0].actor, 'cdp');
    assert.equal(bundle.recentLogs[0].profileName, 'Demo Alpha');
});

test('AutomationServer + CdpGuard: emits non-duplicated MCP & human-pointer audit trail and replies JSON-RPC error instead of hanging on synthetic upstream error', async (t) => {
    const profileId = '22222222-2222-4222-8222-222222222222';
    let failNextSyntheticMouse = false;

    const upstreamWss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((resolve) => upstreamWss.once('listening', resolve));
    const upstreamPort = upstreamWss.address().port;

    upstreamWss.on('connection', (ws) => {
        ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString('utf8'));
            if (
                failNextSyntheticMouse &&
                msg.method === 'Input.dispatchMouseEvent' &&
                msg.id >= 1000000000
            ) {
                failNextSyntheticMouse = false;
                ws.send(
                    JSON.stringify({
                        id: msg.id,
                        ...(msg.sessionId ? { sessionId: msg.sessionId } : {}),
                        error: {
                            code: -32000,
                            message: 'Target crashed during synthetic pointer step',
                        },
                    }),
                );
                return;
            }
            ws.send(
                JSON.stringify({
                    id: msg.id,
                    ...(msg.sessionId ? { sessionId: msg.sessionId } : {}),
                    result: {},
                }),
            );
        });
    });

    const auditService = new AuditLogService();
    const envRecord = {
        id: profileId,
        name: 'Demo Alpha',
        groupName: '用户分组',
        isRunning: true,
        browserEngine: 'fingerprint-chromium',
    };
    const backend = createAutomationBackend({
        chromeManager: {
            getAllEnvironments: async () => [envRecord],
            getActiveEnvironment: async (id) =>
                id === profileId ? envRecord : null,
            launchEnvironmentForAutomation: async () => ({
                debugPort: upstreamPort,
                wsEndpoint: `ws://127.0.0.1:${upstreamPort}`,
            }),
            getAutomationConnectionInfo: async () => ({
                debugPort: upstreamPort,
                wsEndpoint: `ws://127.0.0.1:${upstreamPort}`,
            }),
            getRunningEnvironmentSummary: () => ({
                count: 1,
                ids: [profileId],
                names: ['Demo Alpha'],
            }),
        },
        fetchWsEndpoint: async () => `ws://127.0.0.1:${upstreamPort}`,
    });

    const server = new AutomationServer({
        backend,
        onAuditEvent: (event) => auditService.record(event),
        cdpGuardOptions: {
            humanizeInput: true,
            randInt: (min) => min,
        },
    });
    const { port } = await server.start({ port: 0 });
    t.after(async () => {
        await server.stop();
        await new Promise((resolve) => upstreamWss.close(() => resolve()));
    });

    // 1. MCP start_profile call generates a single clean automation event attributed to Demo Alpha
    const mcpRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
                name: 'start_profile',
                arguments: { name: 'Demo Alpha' },
            },
        }),
    });
    assert.equal(mcpRes.status, 200);

    // 2. Connect to Guarded CDP and run mouse click, wheel, typing, and guard block
    const clientWs = new WebSocket(
        `ws://127.0.0.1:${port}/devtools/browser/${profileId}`,
    );
    await new Promise((resolve, reject) => {
        clientWs.once('open', resolve);
        clientWs.once('error', reject);
    });

    const pendingReplies = new Map();
    clientWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8'));
        const waiter = pendingReplies.get(msg.id);
        if (waiter) {
            pendingReplies.delete(msg.id);
            waiter(msg);
        }
    });

    const sendCdp = (id, method, params = {}) =>
        new Promise((resolve, reject) => {
            const timer = setTimeout(
                () => reject(new Error(`Timed out waiting for CDP id=${id}`)),
                4000,
            );
            pendingReplies.set(id, (msg) => {
                clearTimeout(timer);
                resolve(msg);
            });
            clientWs.send(JSON.stringify({ id, method, params }));
        });

    // Click at (640, 420)
    await sendCdp(10, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: 640,
        y: 420,
        buttons: 0,
    });
    await sendCdp(11, 'Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: 640,
        y: 420,
        button: 'left',
        clickCount: 1,
    });
    await sendCdp(12, 'Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: 640,
        y: 420,
        button: 'left',
        clickCount: 1,
    });
    // Wheel
    await sendCdp(13, 'Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: 640,
        y: 420,
        deltaX: 0,
        deltaY: 360,
    });
    // Guarded typing (must NOT store plaintext secret!)
    await sendCdp(14, 'Input.insertText', {
        text: 'SecretPass123!',
    });
    // Blocked incognito context
    const blockedReply = await sendCdp(15, 'Target.createBrowserContext', {});
    assert.ok(blockedReply.error);

    // Bug 3 regression: synthetic upstream mouse step fails -> client MUST get immediate error reply instead of hanging
    failNextSyntheticMouse = true;
    const failedMoveReply = await sendCdp(16, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: 100,
        y: 120,
        buttons: 0,
    });
    assert.ok(failedMoveReply.error);
    assert.match(failedMoveReply.error.message, /Target crashed/i);

    clientWs.close();
    await new Promise((resolve) => setTimeout(resolve, 60));

    const entries = auditService.getSessionEntries({ profileId });
    const actions = entries.map((e) => e.action);
    assert.equal(
        entries.filter((e) => e.action === 'mcp.start_profile').length,
        1,
    );
    assert.ok(!actions.includes('profile.start_profile'));
    assert.ok(actions.includes('cdp.session.open'));
    assert.ok(actions.includes('cdp.humanize.mouse_move'));
    assert.ok(actions.includes('cdp.humanize.mouse_click'));
    assert.ok(actions.includes('cdp.humanize.mouse_wheel'));
    assert.ok(actions.includes('cdp.humanize.typing'));
    assert.ok(actions.includes('cdp.guard.block'));
    assert.ok(actions.includes('cdp.input.error'));
    assert.ok(actions.includes('cdp.session.close'));

    const clickLog = entries.find(
        (e) => e.action === 'cdp.humanize.mouse_click',
    );
    assert.equal(clickLog.profileName, 'Demo Alpha');
    assert.ok(clickLog.details.trajectorySteps > 0);
    assert.ok(clickLog.details.dwellMs >= 0);

    const serializedAll = JSON.stringify(entries);
    assert.ok(
        !serializedAll.includes('SecretPass123!'),
        'Typed plaintext must never appear in audit logs',
    );
});

test('auditLogPolicy: burst deduplicator keeps first alert, suppresses repeats in window, and reports merged count next window', () => {
    const deduper = createAuditBurstDeduplicator({ windowMs: 5000 });
    assert.deepEqual(deduper.evaluate('p1|error|disconnect', 1000), {
        emit: true,
        mergedPrevious: 0,
    });
    for (let i = 1; i <= 11; i += 1) {
        assert.deepEqual(
            deduper.evaluate('p1|error|disconnect', 1000 + i * 200),
            { emit: false, mergedPrevious: 0 },
        );
    }
    // Different proxy or error key must not be suppressed
    assert.deepEqual(deduper.evaluate('p2|error|disconnect', 2000), {
        emit: true,
        mergedPrevious: 0,
    });
    // Next window emits and reports all 11 suppressed duplicates
    assert.deepEqual(deduper.evaluate('p1|error|disconnect', 6500), {
        emit: true,
        mergedPrevious: 11,
    });
    assert.equal(deduper.clear('p1|'), 0);
});

test('ProxyService + real ProxyRepository: attaches real proxyName to audit logs and deduplicates rapid error bursts without dropping live logs', (t) => {
    const dir = createTempLogsDir();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    let fakeNow = 1_700_000_000_000;
    const saved = new Map([
        [
            'proxies',
            [
                {
                    id: 'proxy-tokyo-01',
                    name: 'Tokyo Demo Node',
                    protocol: 'socks5',
                    host: '198.51.100.10',
                    port: 1080,
                },
            ],
        ],
    ]);
    const memoryStore = {
        path: path.join(dir, 'managed-proxies.json'),
        get: (key, fallback) => (saved.has(key) ? saved.get(key) : fallback),
        set: (key, value) => saved.set(key, value),
    };
    const mockSecretStorage = {
        isEncryptionAvailable: () => true,
        getSelectedStorageBackend: () => 'dpapi',
        encryptString: (text) => Buffer.from(text, 'utf8'),
        decryptString: (buf) => buf.toString('utf8'),
    };

    const proxyRepo = new ProxyRepository({
        store: memoryStore,
        secretStorage: mockSecretStorage,
        configDirectory: dir,
    });
    const auditRepo = new AuditLogRepository({ logsDir: dir });
    const auditService = new AuditLogService({ repository: auditRepo });
    const proxyService = new ProxyService({
        repository: proxyRepo,
        configDirectory: dir,
        now: () => fakeNow,
        auditBurstWindowMs: 5000,
        onAuditEvent: (event) => auditService.record(event),
    });

    // Simulate 12 concurrent disconnect errors within 1.2s
    for (let i = 0; i < 12; i += 1) {
        fakeNow += 100;
        proxyService.addLog(
            'proxy-tokyo-01',
            'error',
            '代理连接中断或上游不可达',
            { action: 'proxy.disconnect' },
        );
    }

    // Live memory stream keeps all 12 entries for real-time Proxy Traffic view
    assert.equal(proxyService.getLogs('proxy-tokyo-01').length, 12);

    // Audit stream keeps only 1 alert in the 5s burst window and preserves real proxyName
    const duringBurst = auditService.getSessionEntries({ category: 'proxy' });
    assert.equal(duringBurst.length, 1);
    assert.equal(duringBurst[0].proxyId, 'proxy-tokyo-01');
    assert.equal(duringBurst[0].proxyName, 'Tokyo Demo Node');
    assert.equal(
        duringBurst[0].message,
        '[Tokyo Demo Node] 代理连接中断或上游不可达',
    );

    // Info events are not burst-suppressed and also carry real proxyName
    proxyService.addLog(
        'proxy-tokyo-01',
        'info',
        '出口检测完成: 198.51.100.10 (120ms)',
        { action: 'proxy.exit_probe' },
    );
    const withInfo = auditService.getSessionEntries({ category: 'proxy' });
    assert.equal(withInfo.length, 2);
    assert.equal(withInfo[1].proxyName, 'Tokyo Demo Node');
    assert.match(withInfo[1].message, /^\[Tokyo Demo Node\] 出口检测完成/);

    // After 5s window elapses, next error emits with mergedDuplicates = 11
    fakeNow += 6000;
    proxyService.addLog(
        'proxy-tokyo-01',
        'error',
        '代理连接中断或上游不可达',
        { action: 'proxy.disconnect' },
    );
    const afterWindow = auditService.getSessionEntries({ category: 'proxy' });
    assert.equal(afterWindow.length, 3);
    assert.equal(afterWindow[2].proxyName, 'Tokyo Demo Node');
    assert.equal(afterWindow[2].details?.mergedDuplicates, 11);
});
