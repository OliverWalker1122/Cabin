// Called only from the supervised Electron E2E runner. Use the real desktop
// import, selection and launch services in one reusable test environment.
import requireAuditedBuild from './require-browser-supervisor.cjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { previewEnvironment, previewInstall } from './preview-fixture.mjs';
import { createServer } from 'node:http';
import path from 'node:path';
import { availableParallelism } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { getAllowedFingerprintReleases } from '../electron/domain/kernelPolicy.js';

// The target is reachable over loopback. Hold the address fixed, then drop
// only the proxy. A direct retry would be counted even if the page failed.
async function verifyProxyFailure(connectCDP, connection, shutdownProxy, route) {
    const cdp = await connectCDP(connection.wsEndpoint);
    let direct = 0;
    const target = createServer((_req, res) => {
        direct++;
        res.writeHead(200, { Connection: 'close' }).end('direct');
    });
    target.listen(0, '127.0.0.1');
    await once(target, 'listening');
    try {
        route.origin = 'http://127.0.0.1:' + target.address().port;
        const created = await cdp.send('Target.createTarget', { url: 'about:blank' });
        const attached = await cdp.send('Target.attachToTarget', {
            targetId: created.result.targetId, flatten: true,
        });
        const navigate = suffix => cdp.send('Page.navigate', {
            url: route.origin + '/' + suffix,
        }, attached.result.sessionId, 10000);
        const before = await navigate('proxy-active');
        assert.equal(before.result?.errorText, undefined);
        assert.equal(route.proxied, 1);
        assert.equal(direct, 0);
        await shutdownProxy();
        const after = await navigate('proxy-stopped');
        await pause(350);
        assert.equal(direct, 0);
        assert.match(after.result?.errorText || '',
            /^net::ERR_(PROXY_CONNECTION_FAILED|CONNECTION_(RESET|CLOSED|REFUSED|ABORTED)|SOCKET_NOT_CONNECTED|EMPTY_RESPONSE|TUNNEL_CONNECTION_FAILED)$/);
        console.log('[PASS] Camouwolf proxy shutdown blocked navigation, zero direct requests');
    } finally {
        cdp.close();
        target.closeAllConnections();
        await new Promise(resolve => target.close(resolve));
    }
}

export async function verifyDesktopKernel({
    archive, provider, kernelManager, chromeManager, settingsManager, createdEnvIds, connectCDP,
}) {
    requireAuditedBuild();
    const matches = getAllowedFingerprintReleases().filter(item =>
        archive ? item.assetName === path.basename(archive) : item.id === provider || item.provider === provider);
    assert.equal(matches.length, 1, 'Use the complete build ID when several versions exist for this provider');
    const [release] = matches;
    assert.ok(['preview', 'approved'].includes(release?.review) && release.provenanceVerified);
    const gecko = release.family === 'gecko';
    const { installed, reused: cached } = await previewInstall(kernelManager, release, archive);
    assert.equal(installed.id, release.id);
    assert.equal(installed.treeSha256, release.treeSha256);
    assert.equal(kernelManager.getActiveKernel(), null);
    // Reopening the same native profile can restore an older tab. Accept only
    // callbacks from this run and compare its unique value across both launches.
    const run = randomUUID();
    const results = new Map();
    const route = { origin: '', proxied: 0 };
    const requests = { pages: 0, response: 0, tls: 0, wrongOrigin: 0, otherPath: 0, malformed: 0, rejects: 0, connects: 0 };
    const server = createServer((req, res) => {
        // On Chromium this is a mock HTTP proxy. Do not forward any traffic.
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.origin === route.origin && url.pathname === '/proxy-active') {
            route.proxied++;
            res.writeHead(200, { 'Content-Type': 'text/plain', Connection: 'close' }).end('proxied');
            return;
        }
        if (gecko ? url.hostname !== '127.0.0.1' : url.origin !== 'http://cabin.test:8123') {
            if (url.hostname === 'cabin.test' || url.pathname === '/first' || url.pathname === '/second') requests.wrongOrigin++;
            requests.rejects++;
            res.writeHead(403).end();
            return;
        }
        if (url.searchParams.get('run') !== run) {
            res.writeHead(404).end();
            return;
        }
        if (url.pathname === '/result') {
            requests.response++;
            results.set(url.searchParams.get('step'), url.searchParams.get('result'));
            res.writeHead(204).end();
            return;
        }
        if (!['/first', '/second'].includes(url.pathname)) {
            requests.otherPath++;
            res.writeHead(404).end();
            return;
        }
        requests.pages++;
        res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store', Connection: 'close' });
        res.end(`<!doctype html><title>Cabin</title><script>
            const step = location.pathname.slice(1);
            const run = new URL(location.href).searchParams.get('run');
            const checks = [
                Intl.DateTimeFormat().resolvedOptions().timeZone === 'Asia/Taipei',
                navigator.language === 'fr-FR',
                navigator.hardwareConcurrency === ${release.supportsCores ? 6 : availableParallelism()},
                step === 'first' || localStorage.getItem('fixture') === run,
            ];
            ${url.pathname === '/first' && !results.has('first') ? "localStorage.setItem('fixture', run);" : ''}
            fetch('/result?run=' + run + '&step=' + step + '&result=' + checks.map(Number).join(''));
        </script>`);
    });
    // A browser closing during an HTTP CONNECT can reset the upgraded socket.
    // Node's HTTP server stops handling those sockets once it emits 'connect'.
    const clients = new Set();
    server.on('connection', socket => {
        clients.add(socket);
        socket.once('close', () => clients.delete(socket));
        socket.on('error', () => socket.destroy());
    });
    server.on('clientError', (_error, socket) => {
        requests.malformed++;
        socket.destroy();
    });
    server.on('connect', (req, socket) => {
        requests.connects++;
        if (req.url.startsWith('cabin.test:')) requests.tls++;
        socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = 'http://127.0.0.1:' + server.address().port;
    const shutdownProxy = async () => {
        if (!server.listening) return;
        for (const socket of clients) socket.destroy();
        await new Promise(resolve => server.close(resolve));
    };
    try {
        const { profile, reused } = await previewEnvironment(
            chromeManager, settingsManager.getSettings().dataPath, installed.id, gecko ? '' : address,
        );
        console.log('[Preview] ' + release.id + ': install=' + (cached ? 'reused' : 'imported') +
            ', profile=' + (reused ? 'reused' : 'created'));
        createdEnvIds.push(profile.id);
        assert.equal(profile.fingerprintConfig.hardwareConcurrency, 6);
        const id = profile.id;
        const previous = settingsManager.getSettings().defaultKernelUpdatePolicy || 'notify';
        const original = profile.kernelUpdatePolicy || 'notify';
        const upgrading = profile.kernelId !== installed.id;
        assert.equal(profile.pendingKernelId, upgrading ? installed.id : undefined);
        assert.equal(profile.recoveryRequired, false);
        const suggested = kernelManager.getStatus().installedKernels.find(item => item.id === installed.id)?.upgradeId;
        const policy = suggested ? 'notify' : 'auto';
        try {
            const changedDefault = original === 'auto' ? 'notify' : 'auto';
            assert.ok(await settingsManager.saveSettings({ ...settingsManager.getSettings(), defaultKernelUpdatePolicy: changedDefault }));
            assert.equal(settingsManager.getSettings().defaultKernelUpdatePolicy, changedDefault);
            assert.equal(chromeManager.getActiveEnvironment(id).kernelUpdatePolicy, original);
            if (!upgrading && !suggested) {
                assert.deepEqual(await chromeManager.manageKernelUpdates({ ids: [id], action: 'policy', policy: 'pinned' }),
                    { changed: 1, skipped: 0 });
                assert.equal(chromeManager.getActiveEnvironment(id).kernelUpdatePolicy, 'pinned');
                assert.deepEqual(await chromeManager.manageKernelUpdates({ ids: [id], action: 'schedule' }),
                    { changed: 0, skipped: 1 });
            }
            await chromeManager.updateEnvironment(id, { kernelUpdatePolicy: policy });
            const before = chromeManager.getActiveEnvironment(id);
            assert.equal(before.kernelId, profile.kernelId);
            assert.equal(before.pendingKernelId, profile.pendingKernelId);
            assert.equal(before.kernelUpdatePolicy, policy);
        } finally {
            assert.ok(await settingsManager.saveSettings({ ...settingsManager.getSettings(), defaultKernelUpdatePolicy: previous }));
        }
        await chromeManager.updateEnvironment(id, { language: 'fr-FR', timezone: 'Asia/Taipei' });
        assert.throws(() => kernelManager.removeKernel(installed.id), /引用/);
        if (gecko) {
            await assert.rejects(chromeManager.launchEnvironmentForAutomation(id), /桌面交互/);
            await chromeManager.updateEnvironment(id, { proxy: address });
            const preflight = await chromeManager.checkLaunchConsistency(id);
            assert.ok(preflight.issues.some(item => item.id === 'unsupported-kernel-proxy' && item.severity === 'error'));
            await assert.rejects(chromeManager.launchEnvironment(id), /DNS/);
            await chromeManager.inspectEnvironmentHealth(id);
            assert.equal(requests.rejects + requests.connects, 0, 'Blocked profile must not probe the proxy');
            await chromeManager.updateEnvironment(id, { proxy: '' });
            const settings = settingsManager.getSettings();
            await settingsManager.saveSettings({ ...settings, globalProxy: { enabled: true, address } });
            await assert.rejects(chromeManager.launchEnvironment(id), /DNS/);
            await settingsManager.saveSettings(settings);
            assert.equal(chromeManager.runningProcesses.has(id), false);
        }
        const base = gecko ? address : 'http://cabin.test:8123';
        for (const step of ['first', 'second']) {
            await chromeManager.updateEnvironment(id, { startupUrl: base + '/' + step + '?run=' + run });
            assert.equal(await chromeManager.launchEnvironment(id), true);
            const live = chromeManager.runningProcesses.get(id);
            assert.equal(live.provider, release.provider);
            assert.equal(live.kernelId, installed.id);
            assert.deepEqual(await chromeManager.manageKernelUpdates({ ids: [id], action: 'policy', policy: 'pinned' }),
                { changed: 0, skipped: 1 });
            const ready = chromeManager.getActiveEnvironment(id);
            assert.equal(ready.kernelId, installed.id);
            assert.equal(ready.kernelUpdatePolicy, policy);
            assert.equal(ready.pendingKernelId, undefined);
            assert.equal(ready.fingerprintConfig.seed, profile.fingerprintConfig.seed);
            assert.equal(ready.rollbackKernelId, upgrading ? profile.kernelId : profile.rollbackKernelId);
            if (upgrading) {
                assert.equal(ready.rollbackForKernelId, installed.id);
                assert.ok(ready.rollbackAt);
                assert.throws(() => kernelManager.removeKernel(profile.kernelId), /引用/);
            }
            assert.equal(live.dataDir, release.separateProfile
                ? path.join(profile.dataDir, '.cabin-' + release.provider) : profile.dataDir);
            assert.equal(Boolean(live.debugPort), !gecko);
            await assert.rejects(chromeManager.updateEnvironment(id, { browserEngine: 'system-chrome' }), /关闭/);
            if (gecko) {
                assert.equal(await chromeManager.getAutomationConnectionInfo(id), null);
                await assert.rejects(chromeManager.launchEnvironmentForAutomation(id), /桌面交互/);
            } else {
                const connection = await chromeManager.launchEnvironmentForAutomation(id, 25000);
                assert.equal(connection.debugPort, live.debugPort);
                assert.equal(connection.env.startupUrl, base + '/' + step + '?run=' + run);
            }
            const expiry = Date.now() + 15000;
            while (!results.has(step) && Date.now() < expiry && chromeManager.runningProcesses.has(id)) {
                await pause(100);
            }
            assert.equal(results.get(step), '1111',
                'Check timezone, language, cores and storage for ' + step + ' ' + JSON.stringify(requests));
            if (step === 'second' && !gecko) {
                const connection = await chromeManager.getAutomationConnectionInfo(id);
                await verifyProxyFailure(connectCDP, connection, shutdownProxy, route);
            }
            assert.equal(await chromeManager.closeEnvironment(id), true);
            assert.equal(chromeManager.runningProcesses.has(id), false);
        }
        await chromeManager.updateEnvironment(id, { kernelUpdatePolicy: original });
        assert.equal((await chromeManager.getAllEnvironments()).length, 1);
        if (upgrading) console.log('[PASS] same-provider upgrade committed after readiness with original seed and protected rollback');
        console.log('[PASS] per-profile policy, unchanged default binding, active-profile exclusion and exact build selection');
        const after = await kernelManager.verifyForLaunch(installed.id);
        assert.equal(after.treeSha256, release.treeSha256);
        console.log('[CATALOG] ' + JSON.stringify({
            id: release.id, platform: release.platform, arch: release.arch, archive: release.sha256,
            tree: after.treeSha256, executable: after.executableSha256, protocol: release.protocol,
            passed: true, proxyFailureBlocked: !gecko, guardedCdp: !gecko,
        }));
        console.log('[PASS] ' + release.provider + ' desktop package, launch, private data, routing, protocol, persistence and shutdown');
    } finally {
        await shutdownProxy();
    }
}
