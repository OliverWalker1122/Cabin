// An opt-in offline lab. Experimental protocols stay inside the sandbox.
// The outer process checks the pinned Linux payload before creating a disposable
// namespace. No home directory, project checkout, network or display is shared.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import path from 'node:path';

const here = fileURLToPath(import.meta.url);
const inside = '/probe/worker.mjs';
if (process.platform !== 'linux') throw new Error('Requires native Linux and bubblewrap');

async function isolate() {
    const { getKernelCatalog } = await import('../electron/domain/kernelPolicy.js');
    const { verifyKernelTree } = await import('../electron/drivers/kernelIntegrity.js');
    const { values } = parseArgs({ options: {
        provider: { type: 'string' }, root: { type: 'string' }, bidi: { type: 'boolean' },
        guarded: { type: 'boolean' }, desktop: { type: 'boolean' },
        'inspect-dns': { type: 'boolean' }, 'map-hostname': { type: 'boolean' },
    } });
    const inspectDns = values['inspect-dns'];
    assert.ok(process.getuid() !== 0, 'Use an ordinary Linux account');
    const release = getKernelCatalog().find(item =>
        item.provider === values.provider && ['preview', 'candidate'].includes(item.review));
    assert.ok(release?.provenanceVerified && release.treeSha256, 'Missing reviewed package identity');
    assert.ok(!values.bidi || release.family === 'gecko');
    assert.ok(!values.guarded || release.protocol === 'cdp', 'Guarded CDP requires a CDP build');
    assert.ok(!values.desktop || (release.provider === 'camoucat' && !values.bidi),
        'Use the Camoucat private pipe and BiDi checks separately');
    const root = await realpath(values.root);
    await verifyKernelTree(path.join(root, release.entry), release);
    const project = path.dirname(path.dirname(here));
    const fixtures = await mkdtemp('/tmp/cabin-route-');
    const hosts = path.join(fixtures, 'hosts');
    const resolver = path.join(fixtures, 'resolv.conf');
    // Mount just the relay and its policy dependencies, never the checkout.
    const guardFiles = [
        'node_modules/ws',
        'electron/transport/cdpGuardRelay.js', 'electron/transport/cursorObserver.js',
        ...['automationPolicy', 'browserControl', 'cardHints', 'cardPlaceholders', 'cdpGuardPolicy',
            'humanPointerPolicy', 'humanTypingPolicy', 'identityGrants', 'managedProxyArgs', 'vaultError']
            .map(name => 'electron/domain/' + name + '.js'),
    ];
    const args = [
        '--die-with-parent', '--new-session', '--unshare-all', '--clearenv',
        '--hostname', 'cabin-lab',
        '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin',
        '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64',
        '--ro-bind', '/etc/fonts', '/etc/fonts', '--ro-bind', '/etc/ld.so.cache', '/etc/ld.so.cache',
        '--ro-bind', hosts, '/etc/hosts', '--ro-bind', resolver, '/etc/resolv.conf',
        '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--tmpfs', '/run',
        '--dir', '/home/test', '--setenv', 'HOME', '/home/test',
        '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'LANG', 'C.UTF-8',
        '--ro-bind', process.execPath, '/probe/node',
        '--ro-bind', path.join(project, 'node_modules/playwright-core'), '/probe/node_modules/playwright-core',
        '--ro-bind', path.join(project, 'electron/drivers/browserPage.js'), '/probe/page.mjs',
        '--ro-bind', path.join(project, 'electron/drivers/camoucat.js'), '/probe/electron/drivers/camoucat.js',
        '--ro-bind', path.join(project, 'electron/domain/camouConfig.js'), '/probe/electron/domain/camouConfig.js',
        ...(values.guarded ? guardFiles.flatMap(file => ['--ro-bind', path.join(project, file), '/probe/' + file]) : []),
        '--ro-bind', here, inside, '--ro-bind', root, '/engine',
        '--chdir', '/tmp',
        ...(inspectDns ? ['/usr/bin/unshare', '--user', '--map-current-user', '--net', '--keep-caps'] : []),
        '/probe/node', inside, ...(inspectDns ? ['--observe-dns'] : []), release.entry,
        values.bidi ? 'bidi' : release.protocol, ...(values.guarded ? ['--guarded'] : []),
        ...(values.desktop ? ['--desktop'] : []),
    ];
    try {
        await writeFile(hosts, '127.0.0.1 localhost cabin.test\n' +
            (values['map-hostname'] ? '127.0.1.1 cabin-lab\n' : ''));
        // Never use the system's resolver. The optional listener returns NXDOMAIN.
        await writeFile(resolver, 'nameserver 127.0.0.1\noptions timeout:1 attempts:1\n');
        const { stdout } = await promisify(execFile)('/usr/bin/bwrap', args, { timeout: 90000 });
        const result = JSON.parse(stdout);
        delete result.boundAt;
        console.log(JSON.stringify({ id: release.id, mappedHostname: !!values['map-hostname'], ...result }));
        if (!result.passed) process.exitCode = 1;
    } finally {
        await rm(fixtures, { recursive: true, force: true });
    }
}

// Optional diagnostic. Only this receiver can bind a low port inside the
// fresh network namespace. Drop all capabilities before starting the worker.
// No queries are forwarded or logged. Retain counts by fixture category only.
async function observeDns() {
    const execute = promisify(execFile);
    const links = JSON.parse((await execute('/usr/sbin/ip', ['-j', 'link', 'show'])).stdout);
    assert.equal(process.getuid() > 0 && links.length === 1 && links[0].ifname === 'lo' &&
        links[0].operstate === 'DOWN', true, 'Expected an empty disposable network namespace');
    await execute('/usr/sbin/ip', ['link', 'set', 'lo', 'up']);
    const server = createSocket('udp4');
    const queries = [];
    server.on('message', (packet, peer) => {
        if (peer.address !== '127.0.0.1' || packet.length < 17 || queries.length >= 1024) return;
        let offset = 12;
        const labels = [];
        while (offset < packet.length && packet[offset] > 0) {
            const size = packet[offset++];
            if (size > 63 || offset + size > packet.length) return;
            labels.push(packet.toString('ascii', offset, offset + size).toLowerCase());
            offset += size;
        }
        if (offset + 5 > packet.length) return;
        const name = labels.join('.');
        const category = ['cabin-lab', 'control.cabin.test', 'bound.cabin.test', 'after-disconnect.cabin.test',
            'google.com', 'googleapis.com', 'gstatic.com', 'mozilla.org', 'mozilla.com', 'camoufox.com']
            .find(domain => name === domain || name.endsWith('.' + domain)) || 'other';
        const type = packet.readUInt16BE(offset + 1);
        queries.push({ category, type, time: Date.now() });
        const response = Buffer.from(packet.subarray(0, offset + 5));
        response.writeUInt16BE(0x8183, 2); // NXDOMAIN
        response.writeUInt16BE(1, 4);
        response.fill(0, 6, 12);
        server.send(response, peer.port, peer.address);
    });
    server.bind(53, '127.0.0.1');
    await once(server, 'listening');
    try {
        const { stdout } = await promisify(execFile)('/usr/bin/setpriv', [
            '--inh-caps=-all', '--ambient-caps=-all', '/probe/node', inside, ...process.argv.slice(3),
        ], { timeout: 85000 });
        const result = JSON.parse(stdout);
        const { boundAt, ...observed } = result;
        const dns = { control: {}, bound: {}, boundTypes: {} };
        for (const { category, type, time } of queries) {
            const group = time < boundAt ? dns.control : dns.bound;
            group[category] = (group[category] || 0) + 1;
            if (group === dns.bound) {
                const key = type === 1 ? 'A' : type === 28 ? 'AAAA' : 'other';
                dns.boundTypes[key] = (dns.boundTypes[key] || 0) + 1;
            }
        }
        // Outgoing UDP counts here include one NXDOMAIN reply per query.
        observed.boundUdp -= Object.values(dns.bound).reduce((sum, count) => sum + count, 0);
        observed.passed &&= Boolean(dns.control['control.cabin.test'] && !Object.keys(dns.bound).length);
        console.log(JSON.stringify({ ...observed, dns }));
    } finally {
        server.close();
    }
}

async function checkPage(driver) {
    const url = 'data:text/html,' + encodeURIComponent(
        '<title>Cabin</title><button style="width:100px;height:64px" onclick="document.title=42">Test</button>');
    await driver.navigate(url);
    assert.equal(await driver.title(), 'Cabin');
    assert.equal((await driver.capture()).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    await driver.clickAt(32, 24);
    assert.equal(await driver.title(), '42');
}

async function checkBidi(executablePath, openBidiPage, localProxyPort, probe) {
    const profile = localProxyPort ? '/home/test/proxied' : '/home/test/direct';
    await mkdir(profile);
    const child = spawn(executablePath, [
        '--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', '0', 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    try {
        const port = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('BiDi startup timeout')), 25000);
            child.once('error', error => {
                clearTimeout(timer);
                reject(error);
            });
            child.once('exit', () => {
                clearTimeout(timer);
                reject(new Error('BiDi stopped'));
            });
            let log = '';
            child.stderr.on('data', chunk => {
                log = (log + chunk).slice(-4096);
                const match = log.match(/WebDriver BiDi listening on ws:\/\/127\.0\.0\.1:(\d+)/);
                if (match) {
                    clearTimeout(timer);
                    resolve(Number(match[1]));
                }
            });
        });
        const socket = new WebSocket('ws://127.0.0.1:' + port + '/session');
        await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
        const driver = await openBidiPage(socket, { localProxyPort });
        try {
            await probe(driver);
            return driver.version;
        } finally {
            await driver.close();
        }
    } finally {
        // Do not let the previous browser contribute traffic to the next phase.
        if (child.pid && child.exitCode == null && child.signalCode == null) {
            const closed = once(child, 'close', { signal: AbortSignal.timeout(8000) });
            const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
            child.kill();
            try {
                await closed;
            } finally {
                clearTimeout(timeout);
            }
        }
    }
}

async function withBrowser(executablePath, protocol, localProxyPort, probe) {
    const { openBidiPage, playwrightPage } = await import('./page.mjs');
    if (protocol === 'bidi') {
        return checkBidi(executablePath, openBidiPage, localProxyPort, probe);
    }
    const { chromium, firefox } = await import('playwright-core');
    assert.ok(['cdp', 'juggler'].includes(protocol));
    const type = protocol === 'cdp' ? chromium : firefox;
    const browser = await type.launch({
        executablePath, headless: true, timeout: 20000,
        ...(localProxyPort ? { proxy: { server: 'http://127.0.0.1:' + localProxyPort } } : {}),
        ...(type === chromium ? { chromiumSandbox: true } : {}),
    });
    try {
        await probe(playwrightPage(await browser.newPage()));
        return browser.version();
    } finally {
        await browser.close();
    }
}

async function listen(server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
}

async function shut(server) {
    if (!server.listening) return;
    const done = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await done;
}

// The real Cabin relay runs entirely within the disposable network namespace.
// Substitute only the desktop's profile registry and proxy health notification.
async function checkCdpGuard(executablePath, proxy, url) {
    const { chromium } = await import('playwright-core');
    const { default: WebSocketClient } = await import('ws');
    const { createCdpGuard } = await import('./electron/transport/cdpGuardRelay.js');
    const { buildGuardedBrowserWsUrl } = await import('./electron/domain/cdpGuardPolicy.js');
    const { buildManagedProxyArgs } = await import('./electron/domain/managedProxyArgs.js');
    const { camouVariables } = await import('./electron/domain/camouConfig.js');
    const { playwrightPage } = await import('./page.mjs');
    const profileId = 'linux-candidate';
    const dir = '/home/test/' + profileId;
    const proxyPort = await listen(proxy);
    const instance = await chromium.launchPersistentContext(dir, {
        executablePath, headless: true, chromiumSandbox: true, timeout: 20000,
        env: { HOME: '/home/test', PATH: '/usr/bin:/bin', LANG: 'C.UTF-8',
            ...camouVariables('camouwolf', { hardwareConcurrency: 6 }, { language: 'fr-FR', timezone: 'Asia/Taipei' }) },
        args: ['--remote-debugging-port=0', '--lang=fr-FR', ...buildManagedProxyArgs('http://127.0.0.1:' + proxyPort)],
    });
    const server = createServer((_, response) => response.writeHead(404).end());
    let guard;
    try {
        const [port, endpoint] = (await readFile(dir + '/DevToolsActivePort', 'utf8')).trim().split(/\r?\n/);
        assert.match(port, /^\d+$/);
        assert.match(endpoint, /^\/devtools\/browser\/[a-f0-9-]+$/i);
        let healthy = true;
        let manual = false;
        const token = crypto.randomUUID();
        const headers = { Authorization: 'Bearer ' + token };
        const backend = {
            isProfileProxyHealthy: id => healthy && id === profileId,
            assertPageAccess() {
                if (manual) throw Object.assign(new Error('Manual control active'), {
                    code: 'PROFILE_BUSY', statusCode: 409,
                });
            },
            resolveGuardedCdpTarget(id) {
                if (!this.isProfileProxyHealthy(id)) throw new Error('Profile unavailable');
                return {
                    profileId, name: 'Lab', internalDebugPort: Number(port),
                    internalWsEndpoint: 'ws://127.0.0.1:' + port + endpoint,
                };
            },
        };
        guard = createCdpGuard({
            backend, getBoundPort: () => server.address().port,
            getRequiredToken: () => token, isHumanizeInputEnabled: () => false, logger: null,
        });
        server.on('upgrade', guard.handleUpgrade);
        const address = buildGuardedBrowserWsUrl(await listen(server), profileId);
        async function denied(status, auth) {
            const ws = new WebSocketClient(address, { headers: auth, handshakeTimeout: 4000 });
            try {
                await assert.rejects(once(ws, 'open'), error =>
                    error.message === 'Unexpected server response: ' + status);
            } finally {
                ws.terminate();
            }
        }
        await denied(401);
        const connect = () => chromium.connectOverCDP(address, { headers, noDefaults: true, timeout: 10000 });
        const client = await connect();
        assert.equal(guard.getProfileSessionCount(profileId), 1);
        await denied(409, headers);
        await assert.rejects(client.newContext(), /Cabin CDP Guard/);
        const page = client.contexts()[0].pages()[0];
        page.setDefaultTimeout(8000);
        const driver = playwrightPage(page);
        await checkPage(driver);
        assert.equal(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'Asia/Taipei');
        assert.equal(await page.evaluate(() => navigator.hardwareConcurrency), 6);
        assert.equal(await page.evaluate(() => navigator.language), 'fr-FR');
        await page.setContent('<iframe srcdoc="<button onclick=parent.document.title=43>Frame</button>"></iframe>');
        await page.frameLocator('iframe').getByRole('button').click();
        assert.equal(await driver.title(), '43');
        const takenOver = once(client, 'disconnected', { signal: AbortSignal.timeout(5000) });
        manual = true;
        guard.disconnectProfileSessions(profileId, 'Manual control', { closeCode: 1001 });
        await takenOver;
        await denied(409, headers);
        manual = false;
        const resumed = await connect();
        const original = playwrightPage(resumed.contexts()[0].pages()[0]);
        assert.equal(await original.title(), '43', 'Handoff did not retain the original tab');
        await original.navigate(url);
        assert.equal(await original.title(), 'Proxy');
        const disconnected = once(resumed, 'disconnected', { signal: AbortSignal.timeout(5000) });
        const stopping = shut(proxy);
        healthy = false;
        guard.disconnectProfileSessions(profileId);
        await Promise.all([disconnected, stopping]);
        assert.equal(resumed.isConnected(), false);
        assert.equal(guard.getProfileSessionCount(profileId), 0);
        await denied(503, headers);
        return { auth: true, exclusive: true, contextBlocked: true, frameClick: true, handoff: true, revoked: true };
    } finally {
        guard?.closeAll();
        await shut(server);
        await instance.close();
    }
}

async function checkDesktopPipe(executablePath) {
    const { launchCamoucat } = await import('./electron/drivers/camoucat.js');
    const { camouVariables } = await import('./electron/domain/camouConfig.js');
    const directory = '/home/test/gecko-persistent';
    await mkdir(directory);
    const fingerprint = { hardwareConcurrency: 6, windowSize: { width: 1280, height: 720 } };
    const variables = {
        HOME: '/home/test', PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', MOZ_HEADLESS: '1',
        ...camouVariables('camoucat', fingerprint, { language: 'fr-FR', timezone: 'Asia/Taipei' }),
    };
    const server = createServer((req, res) => {
        if (req.url === '/ok') server.emit('verified');
        res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
        if (!['/first', '/next'].includes(req.url)) return res.end();
        res.end('<script>' +
            'if (' + (req.url === '/first' ? 'true' : 'localStorage.getItem("fixture")==="one"') +
            ' && Intl.DateTimeFormat().resolvedOptions().timeZone==="Asia/Taipei"' +
            ' && navigator.hardwareConcurrency===6 && navigator.language==="fr-FR") {' +
            'localStorage.setItem("fixture","one"); fetch("/ok");}</script>');
    });
    const url = 'http://cabin.test:' + await listen(server);
    try {
        for (const step of ['/first', '/next']) {
            const browser = await launchCamoucat({ executablePath, directory, fingerprint, variables });
            try {
                const verified = once(server, 'verified', { signal: AbortSignal.timeout(10000) });
                await Promise.all([verified, browser.openUrl(url + step)]);
            } finally {
                await browser.close();
            }
        }
        return { privatePipe: true, persistent: true, nativeSettings: true };
    } finally {
        await shut(server);
    }
}

async function udpSent() {
    const rows = (await readFile('/proc/net/snmp', 'utf8')).split('\n')
        .filter(line => line.startsWith('Udp:')).map(line => line.trim().split(/\s+/));
    const v4 = Number(rows[1][rows[0].indexOf('OutDatagrams')]);
    const v6 = Number((await readFile('/proc/net/snmp6', 'utf8'))
        .match(/^Udp6OutDatagrams\s+(\d+)/m)?.[1]);
    assert.ok(Number.isSafeInteger(v4 + v6), 'UDP counters unavailable');
    return v4 + v6;
}

async function runInside() {
    const status = await readFile('/proc/self/status', 'utf8');
    for (const field of ['CapInh', 'CapPrm', 'CapEff', 'CapAmb']) {
        assert.match(status, new RegExp('^' + field + ':\\s+0+$', 'm'), 'Unexpected worker capabilities');
    }
    assert.ok(process.getuid() !== 0);
    const [, , entry, protocol] = process.argv;
    const executablePath = '/engine/' + entry;
    const interfaces = Object.values(networkInterfaces()).flat();
    assert.ok(interfaces.length && interfaces.every(item => item.internal), 'Expected loopback-only networking');
    // Both destinations live inside the namespace. The first, unbound launch
    // proves that the test browser can resolve and reach the origin directly.
    let direct = 0;
    let proxied = 0;
    let unexpected = 0;
    let controlUdp = 0;
    const options = { 'Content-Type': 'text/html', 'Cache-Control': 'no-store', Connection: 'close' };
    const origin = createServer((req, res) => {
        if (req.url.startsWith('/route/')) direct++;
        res.writeHead(200, options).end('<title>Direct</title>');
    });
    const originPort = await listen(origin);
    const base = 'http://cabin.test:' + originPort + '/route/';
    const fresh = label => 'http://' + label + '.cabin.test:' + originPort + '/route/dns';
    const proxy = createServer((req, res) => {
        if (!req.url.startsWith(base) && req.url !== fresh('bound')) {
            if (![base, fresh('bound')].some(url => req.url.startsWith(new URL(url).origin + '/'))) unexpected++;
            res.writeHead(403, options).end();
            return;
        }
        proxied++;
        res.writeHead(200, options).end('<title>Proxy</title>');
    });
    proxy.on('connect', (_req, socket) => {
        unexpected++;
        socket.destroy();
    });
    try {
        const desktop = process.argv.includes('--desktop') ? await checkDesktopPipe(executablePath) : undefined;
        const version = await withBrowser(executablePath, protocol, undefined, async page => {
            await checkPage(page);
            await page.navigate(base + 'baseline');
            assert.equal(await page.title(), 'Direct');
            assert.ok(direct > 0, 'Origin control was unreachable');
            const before = await udpSent();
            await assert.rejects(page.navigate(fresh('control')));
            controlUdp = await udpSent() - before;
        });
        direct = 0;
        const port = await listen(proxy);
        const beforeBound = await udpSent();
        const boundAt = Date.now();
        await withBrowser(executablePath, protocol, port, async page => {
            await page.navigate(base + 'bound');
            assert.equal(await page.title(), 'Proxy', 'Page did not use the configured proxy');
            assert.ok(proxied > 0);
            assert.equal(direct, 0, 'Direct traffic while bound');
            await page.navigate(fresh('bound'));
            assert.equal(await page.title(), 'Proxy');
            await shut(proxy);
            await assert.rejects(page.navigate(base + 'after-disconnect'));
            await assert.rejects(page.navigate(fresh('after-disconnect')));
            assert.equal(direct, 0, 'Direct traffic after proxy failure');
        });
        let guarded;
        if (process.argv.includes('--guarded')) {
            const before = proxied;
            guarded = await checkCdpGuard(executablePath, proxy, base + 'guarded');
            assert.ok(proxied > before, 'Guarded browser did not use the proxy');
        }
        const boundUdp = await udpSent() - beforeBound;
        console.log(JSON.stringify({
            protocol, version, passed: controlUdp > 0 && boundUdp === 0 && direct === 0 && unexpected === 0,
            proxied, direct, controlUdp, boundUdp, otherProxyRequests: unexpected, boundAt, guarded, desktop,
        }));
    } finally {
        await Promise.all([shut(proxy), shut(origin)]);
    }
}

if (here !== inside) await isolate();
else if (process.argv[2] === '--observe-dns') await observeDns();
else await runInside();
