import assert from 'node:assert/strict';
import test from 'node:test';
import { openBidiPage, playwrightPage } from '../electron/drivers/browserPage.js';
import { browserControl, requireGuardedControl, requireBrowserEngine } from '../electron/domain/browserControl.js';
import { connectGuardedBrowser, nativeBrowserArgs, resolveBrowserTarget } from '../electron/drivers/browserAdapter.js';

class TestSocket extends EventTarget {
    readyState = 1;
    sent = [];

    send(text) {
        const cmd = JSON.parse(text);
        this.sent.push(cmd);
        const reply = {
            'session.new': { capabilities: { browserVersion: 'test' } },
            'browsingContext.create': { context: 'owned-tab' },
            'browsingContext.close': {},
            'session.end': {},
        }[cmd.method];
        if (reply) this.respond(cmd.id, reply);
    }

    respond(id, result, type = 'success') {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ id, type, result }) }));
    }

    close() {
        if (this.readyState === 3) return;
        this.readyState = 3;
        this.dispatchEvent(new Event('close'));
    }
}

test('BiDi scopes commands to its own tab and handles replies out of order', async () => {
    const socket = new TestSocket();
    const page = await openBidiPage(socket);
    assert.equal(page.version, 'test');
    const navigation = page.navigate('about:blank');
    const title = page.title();
    const screenshot = page.capture();
    const click = page.clickAt(32, 24);
    const [, , navCmd, titleCmd, captureCmd, clickCmd] = socket.sent;
    assert.deepEqual(navCmd.params, { context: 'owned-tab', url: 'about:blank', wait: 'complete' });
    assert.equal(titleCmd.params.target.context, 'owned-tab');
    assert.equal(captureCmd.params.context, 'owned-tab');
    assert.equal(clickCmd.params.context, 'owned-tab');
    assert.equal(clickCmd.params.actions[0].actions.at(-1).type, 'pointerUp');
    socket.respond(titleCmd.id, {}, 'event');
    socket.respond(500, {});
    socket.respond(captureCmd.id, { data: 'UE5H' });
    socket.respond(clickCmd.id, {});
    socket.respond(titleCmd.id, { type: 'success', result: { type: 'string', value: 'ok' } });
    socket.respond(navCmd.id, {});
    assert.deepEqual(await Promise.all([navigation, title, screenshot, click]), [{}, 'ok', Buffer.from('PNG'), {}]);
    await page.close();
    await page.close();
    assert.deepEqual(socket.sent.slice(-2).map(item => item.method), ['browsingContext.close', 'session.end']);
    assert.equal(socket.readyState, 3);
    await assert.rejects(page.capture(), /ended/);
});

test('BiDi terminates all pending commands on revocation, disconnect, timeout and malformed frames', async () => {
    for (const mode of ['abort', 'disconnect', 'timeout', 'malformed', 'error', 'send failure']) {
        const socket = new TestSocket();
        const controller = new AbortController();
        const page = await openBidiPage(socket, { signal: controller.signal, timeoutMs: 100 });
        const first = assert.rejects(page.title(), /session ended/);
        if (mode === 'send failure') socket.send = () => { throw new Error('closed'); };
        const second = assert.rejects(page.capture(), /session ended/);
        if (mode === 'abort') controller.abort();
        if (mode === 'disconnect') socket.close();
        if (mode === 'error') socket.dispatchEvent(new Event('error'));
        if (mode === 'malformed') socket.dispatchEvent(new MessageEvent('message', { data: 'not JSON' }));
        await Promise.all([first, second]);
        assert.equal(socket.readyState, 3, mode);
        await assert.rejects(openBidiPage(socket), /unavailable/);
    }
});

test('BiDi rejects protocol errors without reflecting remote details and closes failed handshakes', async () => {
    const socket = new TestSocket();
    socket.send = text => socket.respond(JSON.parse(text).id, { detail: 'untrusted contents' }, 'error');
    await assert.rejects(openBidiPage(socket), { message: 'BiDi command failed' });
    assert.equal(socket.readyState, 3);
    await assert.rejects(openBidiPage(new TestSocket(), { signal: AbortSignal.abort() }), /unavailable/);
});

test('Playwright uses the same page API with bounded operations', async () => {
    const page = playwrightPage({
        goto: (url, options) => [url, options], title: () => 'ok',
        screenshot: opts => opts, mouse: { click: (x, y) => [x, y] },
    });
    assert.deepEqual(page.navigate('about:blank'), ['about:blank', { waitUntil: 'load', timeout: 20000 }]);
    assert.equal(page.title(), 'ok');
    assert.deepEqual(page.capture(), { type: 'png', timeout: 20000 });
    assert.deepEqual(page.clickAt(32, 24), [32, 24]);
});

test('a profile can only launch its explicitly bound release with a supported guarded protocol', async () => {
    const profile = { browserEngine: 'fingerprint-chromium', kernelId: 'pinned' };
    const kernels = { async verifyForLaunch(id) {
        assert.equal(id, 'pinned');
        return { provider: 'adryfish', executablePath: 'test-path' };
    } };
    const target = await resolveBrowserTarget(profile, kernels, assert.fail);
    assert.equal(target.executablePath, 'test-path');
    assert.equal(target.control.nativeFingerprint, true);
    assert.equal(target.control.protocol, 'cdp');
    for (const browserEngine of ['system-chrome', 'future', undefined]) {
        await assert.rejects(resolveBrowserTarget({ ...profile, browserEngine }, kernels, assert.fail), /内核/);
    }
    await assert.rejects(resolveBrowserTarget({ browserEngine: profile.browserEngine }, kernels, assert.fail), /未绑定/);
    await assert.rejects(resolveBrowserTarget(profile, {
        verifyForLaunch() { throw new Error('rejected'); },
    }, assert.fail), /rejected/);
    for (const provider of ['camouwolf', 'camoucat']) {
        const preview = await resolveBrowserTarget(profile, {
            verifyForLaunch: () => ({ provider, executablePath: 'verified' }),
        }, assert.fail);
        assert.equal(preview.control.separateProfile, true);
        assert.equal(preview.control.guarded, provider === 'camouwolf');
    }
    for (const provider of ['firefox', 'system-chrome', 'invalid']) {
        await assert.rejects(resolveBrowserTarget(profile, {
            verifyForLaunch: () => ({ provider }),
        }, assert.fail));
    }
    assert.throws(() => requireBrowserEngine('unknown'));
    assert.throws(() => requireGuardedControl('adryfish', 'bidi'));
    assert.throws(() => nativeBrowserArgs(browserControl('camoucat')));
    assert.ok(nativeBrowserArgs(browserControl('camouwolf')).includes('--disable-non-proxied-udp'));
    assert.deepEqual(nativeBrowserArgs(browserControl('system-chrome')), []);
});

test('only authorized CDP providers can use the loopback guard, regardless of manifest flags', () => {
    const input = {
        provider: 'adryfish', port: 19222, profileId: 'sample-1',
        playwright: { chromium: { connectOverCDP: (url, options) => ({ url, options }) } },
        headers: { 'X-Test': 'fixture' },
    };
    assert.deepEqual(connectGuardedBrowser(input), {
        url: 'ws://127.0.0.1:19222/devtools/browser/sample-1',
        options: { headers: input.headers, noDefaults: true, timeout: 10000 },
    });
    for (const override of [
        { port: 0 }, { port: 65536 }, { port: '123' }, { profileId: undefined },
        { profileId: '../other' }, { profileId: 'a#b' }, { provider: 'camoucat' },
        { provider: 'camoucat', guarded: true }, { provider: 'firefox' },
    ]) assert.throws(() => connectGuardedBrowser({ ...input, ...override }));
    assert.equal(connectGuardedBrowser({ ...input, provider: 'camouwolf' }).url, connectGuardedBrowser(input).url);
    const copy = browserControl('camoucat');
    copy.guarded = true;
    assert.throws(() => requireGuardedControl('camoucat', 'cdp'));
});
