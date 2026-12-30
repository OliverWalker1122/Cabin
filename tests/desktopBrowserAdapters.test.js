import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
    assertBrowserUse, assertLaunchUnchanged, browserControl, hasProfileProxy,
} from '../electron/domain/browserControl.js';
import { buildCamouConfig, camouVariables, camouWindowArgs } from '../electron/domain/camouConfig.js';
import { getKernelCatalog } from '../electron/domain/kernelPolicy.js';
import { evaluateLaunchConsistency } from '../electron/domain/launchGuard.js';
import {
    camouLaunchEnvironment, chromiumStartupPlan, nativeBrowserArgs, prepareBrowserProfile,
} from '../electron/drivers/browserAdapter.js';
import { connectJuggler, geckoArguments } from '../electron/drivers/camoucat.js';
import { isLockfileHeldSync } from '../electron/drivers/profileLock.js';
import { windowsTestProfileDirectory } from '../electron/drivers/windowsTestBrowser.js';

const fingerprint = { hardwareConcurrency: 6, windowSize: { width: 1280, height: 720 } };
const options = { language: 'fr-FR', timezone: 'Asia/Taipei' };

test('preview builds advertise the capabilities of their actual drivers and platform', () => {
    for (const platform of ['win32', 'linux']) {
        const releases = getKernelCatalog(platform, 'x64');
        const previews = releases.filter(item => item.review === 'preview');
        assert.deepEqual(previews.map(item => item.provider).sort(), ['camoucat', 'camouwolf']);
        for (const item of previews) {
            assert.equal(item.installable, true);
            assert.equal(item.provenanceVerified, true);
            assert.equal(item.recommended, false);
            assert.equal(item.separateProfile, true);
            assert.equal(item.supportsProxy, item.family === 'chromium');
            assert.equal(item.supportsCdp, item.protocol === 'cdp');
            assert.equal(item.supportsCores, item.family === 'gecko' || platform === 'linux');
        }
    }
    assert.ok(getKernelCatalog('darwin', 'arm64').every(item => item.review !== 'preview'));
});

test('native browser options are scoped to the selected build and do not inherit launcher overrides', () => {
    const runtime = {
        LANG: 'C', HOME: '/home/test', CAMOU_CONFIG_9: 'untrusted', PW_PIPE_WRITE: 'untrusted',
        NODE_OPTIONS: 'untrusted', HTTP_PROXY: 'untrusted', OTHER: 'untrusted',
    };
    const env = camouLaunchEnvironment('camouwolf', fingerprint, options, runtime);
    assert.deepEqual(Object.keys(env).sort(), ['CAMOU_CONFIG_1', 'HOME', 'LANG', 'TZ']);
    assert.equal(env.TZ, 'Asia/Taipei');
    const config = JSON.parse(env.CAMOU_CONFIG_1);
    assert.deepEqual(config['navigator.languages'], ['fr-FR', 'fr']);
    assert.equal(config['navigator.hardwareConcurrency'], process.platform === 'linux' ? 6 : undefined);
    const flags = nativeBrowserArgs(browserControl('camouwolf'), fingerprint, options);
    assert.ok(flags.includes('--window-size=1280,720'));
    assert.ok(!flags.some(flag => flag.startsWith('--fingerprint') || flag.includes('extension')));
    const gecko = camouVariables('camoucat', fingerprint, options);
    const prefs = JSON.parse(gecko.CAMOU_PREFS_1);
    assert.equal(prefs['media.peerconnection.enabled'], false);
    assert.equal(prefs['network.http.http3.enable'], false);
    assert.equal(prefs['intl.accept_languages'], 'fr-FR, fr');
    assert.equal(JSON.parse(gecko.CAMOU_CONFIG_1)['navigator.hardwareConcurrency'], 6);
    assert.deepEqual(camouWindowArgs('camoucat', fingerprint), ['-width', '1280', '-height', '720']);
    assert.deepEqual(camouWindowArgs('camoucat', { windowSize: { width: 0, height: 800 } }), []);
    assert.throws(() => buildCamouConfig('camoucat', {}, { userAgent: 'invalid\nheader' }));
    assert.throws(() => buildCamouConfig('camoucat', {}, { timezone: '../invalid' }));
    assert.throws(() => buildCamouConfig('unknown', fingerprint));
});

test('new Camouwolf profiles defer navigation until CDP is ready and existing ones restore tabs', () => {
    const url = 'https://cabin.test/start';
    const wolf = browserControl('camouwolf');
    assert.deepEqual(chromiumStartupPlan(wolf, url, false), { args: ['about:blank'], openAfterConnect: true });
    assert.deepEqual(chromiumStartupPlan(wolf, undefined, false), { args: [], openAfterConnect: false });
    assert.deepEqual(chromiumStartupPlan(wolf, 'about:blank', false), { args: ['about:blank'], openAfterConnect: false });
    for (const provider of ['system-chrome', 'adryfish', 'camouwolf']) {
        assert.deepEqual(chromiumStartupPlan(browserControl(provider), url, true), {
            args: ['--restore-last-session'], openAfterConnect: true,
        });
    }
    assert.deepEqual(chromiumStartupPlan(browserControl('adryfish'), url, false), {
        args: ['--restore-last-session', url], openAfterConnect: false,
    });
    assert.throws(() => chromiumStartupPlan(browserControl('camoucat'), url, false));
});

test('native config uses bounded ASCII chunks on Windows, including surrogate pairs', () => {
    const userAgent = '中文😀'.repeat(205);
    const vars = camouVariables('camoucat', fingerprint, { ...options, userAgent });
    const chunks = Object.entries(vars).filter(([key]) => key.startsWith('CAMOU_CONFIG_')).map(([, value]) => value);
    assert.ok(chunks.length > 1 && chunks.every(chunk => /^[ -~]{1,2000}$/.test(chunk)));
    assert.equal(JSON.parse(chunks.join(''))['navigator.userAgent'], userAgent);
});

test('manual, managed, and global proxy bindings block Gecko without a change of route', () => {
    const control = browserControl('camoucat');
    assert.doesNotThrow(() => assertBrowserUse(control));
    assert.throws(() => assertBrowserUse(control, { automation: true }), /桌面交互/);
    for (const [env, globalProxyEnabled] of [
        [{ proxyId: 'missing' }, false], [{ proxy: 'http://127.0.0.1:1' }, false], [{}, true],
    ]) {
        const proxyConfigured = hasProfileProxy(env, globalProxyEnabled);
        assert.equal(proxyConfigured, true);
        assert.throws(() => assertBrowserUse(control, { proxyConfigured }), /DNS/);
        const result = evaluateLaunchConsistency({ env, globalProxyEnabled, provider: 'camoucat' });
        assert.ok(result.issues.some(item => item.id === 'unsupported-kernel-proxy' && item.severity === 'error'));
        assert.doesNotThrow(() => assertBrowserUse(browserControl('camouwolf'), { proxyConfigured, automation: true }));
    }
});

test('a launch snapshot cannot outlive deletion, kernel, directory or route changes', () => {
    const original = { dataDir: '/a', browserEngine: 'fingerprint-chromium', kernelId: 'pinned' };
    const inactive = { enabled: false, address: '' };
    const active = { enabled: true, address: 'http://127.0.0.1:1' };
    assert.doesNotThrow(() => assertLaunchUnchanged(original, { ...original, name: 'renamed' }, inactive, inactive));
    assert.throws(() => assertLaunchUnchanged(original, null, inactive, inactive));
    for (const change of [
        { dataDir: '/b' }, { browserEngine: 'system-chrome' }, { kernelId: 'other' },
        { proxyId: 'binding' }, { proxy: active.address },
    ]) {
        assert.throws(() => assertLaunchUnchanged(original, { ...original, ...change }, inactive, inactive));
    }
    assert.throws(() => assertLaunchUnchanged(original, original, inactive, active));
    assert.throws(() => assertLaunchUnchanged(original, original, active, { ...active, address: '' }));
});

test('private profiles are distinct, preserve previous cookies, reject redirection and surface live locks', async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'cabin-profile-layout-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const existing = path.join(root, 'Cookies');
    await writeFile(existing, 'fixture');
    assert.equal(await prepareBrowserProfile(root, 'adryfish'), root);
    const wolf = await prepareBrowserProfile(root, 'camouwolf');
    const cat = await prepareBrowserProfile(root, 'camoucat');
    assert.notEqual(cat, wolf);
    assert.equal(await prepareBrowserProfile(root, 'camoucat'), cat);
    assert.equal(await readFile(existing, 'utf8'), 'fixture');
    if (process.platform !== 'win32') {
        for (const [file, target] of [
            [path.join(cat, 'lock'), '127.0.0.1:+' + process.pid],
            [path.join(wolf, 'SingletonLock'), 'local-' + process.pid],
        ]) {
            await symlink(target, file);
            assert.equal(isLockfileHeldSync(root), true);
            await rm(file);
            assert.equal(isLockfileHeldSync(root), false);
        }
    }
    const other = path.join(root, 'other');
    await mkdir(other);
    await symlink(cat, path.join(other, '.cabin-camouwolf'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(prepareBrowserProfile(other, 'camouwolf'), /重定向/);
});

test('Windows supervised argument parsing rejects mixed and ambiguous profiles', () => {
    const dir = 'fixture';
    const args = geckoArguments(dir, fingerprint);
    assert.equal(windowsTestProfileDirectory('camoucat', args), dir);
    assert.equal(windowsTestProfileDirectory('camouwolf', ['--user-data-dir=fixture']), dir);
    assert.ok(args.includes('-wait-for-browser'));
    assert.ok(args.every(arg => !arg.includes('remote-debugging-port')));
    for (const extra of [['-P', 'other'], ['--profile=other'], ['-profile', 'other'], ['--user-data-dir=other']]) {
        assert.throws(() => windowsTestProfileDirectory('camoucat', [...args, ...extra]));
    }
    assert.throws(() => windowsTestProfileDirectory('camoucat', args.filter(arg => arg !== '-juggler-pipe')));
    assert.throws(() => windowsTestProfileDirectory('camouwolf', args));
});

function pipeFixture(timeout = 200) {
    const child = new EventEmitter();
    const writer = new PassThrough();
    const reader = new PassThrough();
    child.stdio = [null, null, null, writer, reader];
    const sent = [];
    writer.on('data', chunk => sent.push(JSON.parse(chunk.toString().slice(0, -1))));
    const receive = (...messages) => reader.write(messages.map(item => JSON.stringify(item) + '\0').join(''));
    return { session: connectJuggler(child, timeout), reader, receive, sent, child };
}

test('private Juggler session handles partial frames and navigates only its own target', async () => {
    const { session, receive, reader, sent } = pipeFixture();
    assert.deepEqual(Object.keys(session).sort(), ['openUrl', 'ready', 'requestClose']);
    const ready = session.ready();
    assert.equal(sent[0].method, 'Browser.enable');
    reader.write('{"id":');
    reader.write('1,"result":{}}\0');
    await Promise.resolve();
    assert.equal(sent[1].method, 'Browser.getInfo');
    receive({ id: 2, result: { version: 'Firefox/159.0' } });
    await ready;
    for (const invalid of ['file:///local', 'javascript:void(0)', 'https://example@cabin.test']) {
        await assert.rejects(session.openUrl(invalid), /HTTP/);
    }
    assert.equal(sent.length, 2);
    const navigating = session.openUrl('https://cabin.test');
    assert.equal(sent[2].method, 'Browser.newPage');
    receive(
        { id: 3, result: { targetId: 'owned' } },
        { method: 'Browser.attachedToTarget', params: {
            sessionId: 's', targetInfo: { type: 'page', targetId: 'owned' },
        } },
        { method: 'Page.frameAttached', sessionId: 's', params: { frameId: 'f' } },
    );
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(sent[3].method, 'Page.navigate');
    assert.deepEqual(sent[3].params, { frameId: 'f', url: 'https://cabin.test/' });
    receive({ id: 4, sessionId: 'other', error: {} }, { id: 4, sessionId: 's', result: {} });
    assert.equal(await navigating, true);
    const closing = session.requestClose();
    assert.equal(sent[4].method, 'Browser.close');
    receive({ id: 5, result: {} });
    await closing;
    await assert.rejects(session.openUrl('https://cabin.test'), /断开/);
});

test('private pipe rejects malformed data, unexpected products, remote errors, timeouts and disconnection', async () => {
    const bad = pipeFixture();
    const malformed = bad.session.ready();
    bad.reader.write('not-json\0');
    await assert.rejects(malformed, /断开/);
    const foreign = pipeFixture();
    const handshake = foreign.session.ready();
    foreign.receive({ id: 1, result: {} });
    await Promise.resolve();
    foreign.receive({ id: 2, result: { version: 'Unknown' } });
    await assert.rejects(handshake, /无法确认/);
    foreign.child.emit('exit');
    const failed = pipeFixture();
    const request = failed.session.ready();
    failed.receive({ id: 1, error: { message: 'remote message' } });
    await assert.rejects(request, /^Error: Camoucat 控制命令未完成$/);
    failed.child.emit('exit');
    const timed = pipeFixture(15);
    await assert.rejects(timed.session.ready(), /超时/);
    const pending = timed.session.ready();
    timed.child.emit('exit');
    await assert.rejects(pending, /断开/);
});
