import { approvalFixture } from '../scripts/cli-approval-fixture.mjs';
import { registerCliIpc } from '../electron/ipc/projectIpc.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { listenCli } from '../electron/transport/cliPipe.js';
import { CliAccess } from '../electron/services/cliAccess.js';
import { desktopCommand } from '../skills/cabin/scripts/cabin.mjs';
import { execute } from '../cli/cabin.mjs';
import { bindProject } from '../electron/drivers/projectBinding.js';
import { installCommand, createDesktopCli } from '../electron/services/desktopCli.js';
import { parsePageCommand } from '../electron/drivers/cliBrowser.js';
import { ProfileAssistance } from '../electron/services/profileAssistance.js';

test('the external Node stdio bridge can resolve every local dependency outside app.asar', async () => {
    const { build } = JSON.parse(await fs.readFile('package.json', 'utf8'));
    const visited = new Set();
    async function check(module) {
        if (visited.has(module)) return;
        visited.add(module);
        assert.ok(
            build.asarUnpack.includes('dist/' + module),
            'Missing unpacked dependency ' + module,
        );
        const source = await fs.readFile(module, 'utf8');
        for (const [, rel] of source.matchAll(
            /(?:from\s+|import\s*\(\s*)['"](\.[^'"]+\.js)['"]/g,
        )) {
            await check(path.posix.join(path.posix.dirname(module), rel));
        }
    }
    await check('electron/transport/mcpStdioBridge.js');
});

test('a pipe connection and a client label without a one-time ticket never prompt or run commands', async (t) => {
    const { home, cwd, approvals, calls } = await fixture(t);
    const root = path.join(home, '.cabin', 'bridge-v1');
    const address = await fs.readFile(path.join(root, 'address'), 'utf8');
    const endpoint =
        process.platform === 'win32' ? '\\\\.\\pipe\\cabin-' + address : path.join(root, address);
    const message = JSON.stringify({
        id: randomUUID(),
        nonce: randomUUID(),
        project: cwd,
        args: ['--client', 'pi', 'start', 'Work'],
    });
    const reply = await new Promise((resolve, reject) => {
        const socket = net.createConnection(endpoint, () => socket.write(message + '\n'));
        socket.setTimeout(3000, () => {
            socket.destroy();
            reject(new Error('Expected immediate rejection'));
        });
        socket.on('data', () => reject(new Error('Unverified connection received a reply')));
        socket.on('error', () => {});
        socket.on('close', () => resolve('closed'));
    });
    assert.equal(reply, 'closed');
    assert.equal(approvals.length, 0);
    assert.equal(calls.length, 0);
});

test('an all-profile grant supersedes individual permissions and still honors project pins', async (t) => {
    const { access, call, cwd, profile, other } = await fixture(t);
    assert.ok((await call('list')).ok);
    access.approve = async () => ({ allow: true, remember: true, all: true });
    assert.ok((await call('start', 'Work')).ok);
    assert.deepEqual(
        access.list().map((g) => g.scope),
        ['*'],
    );
    access.approve = async () => ({ allow: false });
    assert.ok((await call('start', 'Spare')).ok);
    await bindProject(cwd, profile.id);
    assert.equal((await call('start', '--id', other.id)).error.code, 'PROFILE_MISMATCH');
    assert.ok(access.revoke(access.list()[0].id));
    assert.equal((await call('list')).error.code, 'ACCESS_DENIED');
    assert.equal((await call('start')).error.code, 'ACCESS_DENIED');
});

async function fixture(t) {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'cb-'));
    const cwd = path.join(home, 'work');
    await fs.mkdir(cwd);
    const profile = { id: randomUUID(), name: 'Work', isRunning: true };
    const other = { id: randomUUID(), name: 'Spare', isRunning: true };
    const profiles = [profile, other];
    const approvals = [],
        calls = [],
        store = new Map(),
        wrapped = new Map();
    const opts = {
        listenCli,
        home,
        store,
        execute,
        keys: {
            available: () => true,
            wrap(x) {
                const key = randomUUID();
                wrapped.set(key, x);
                return key;
            },
            unwrap: (key) => wrapped.get(key),
        },
        transport: { isRunning: () => true, backend: { listProfiles: async () => ({ profiles }) } },
        approve: async (req) => {
            approvals.push(req);
            return { allow: true, remember: true };
        },
        api: async (endpoint, body) => {
            calls.push(endpoint);
            if (endpoint.startsWith('profiles?')) return { profiles };
            if (endpoint === 'status') return { kernels: [{ id: 'fixture', executablePath: 'internal' }] };
            if (endpoint === 'profiles/manage')
                return {
                    profileId: body.profileId,
                    status: 'pending',
                    expiresAt: Date.now() + 100000,
                    requestId: randomUUID(),
                };
            return { profileId: body.profileId, started: true, wsEndpoint: 'private' };
        },
        assistance: new ProfileAssistance({ onChange: () => {} }),
    };
    const access = new CliAccess(opts);
    const call = (...args) => desktopCommand([...args, '--client', 'pi'], { home, cwd });
    t.after(async () => {
        access.stop();
        await fs.rm(home, { recursive: true, force: true });
    });
    await access.sync();
    return { access, call, home, cwd, opts, profile, other, approvals, calls, profiles, store };
}

test('paired CLI lists kernel IDs in list scope, without granting profile creation', async t => {
    const { access, call, calls } = await fixture(t);
    assert.deepEqual((await call('kernels')).data.kernels, [{ id: 'fixture' }]);
    assert.deepEqual(access.list().map(grant => grant.scope), ['list']);
    assert.equal((await call('create', '--kernel', 'fixture')).error.code, 'INVALID_INPUT');
    assert.deepEqual(calls, ['status']);
});

test('real local pipe and independent Node Skill process pair once, scope by profile/project/client and revoke', async (t) => {
    const { access, call, cwd, home, profile, approvals, opts, store } = await fixture(t);
    const installed = await execute(['install-skill', '--client', 'other'], { cwd });
    const skill = path.join(cwd, installed.path, 'scripts/cabin.mjs');
    const { stdout } = await promisify(execFile)(
        process.execPath,
        [skill, '--client', 'pi', 'start', 'Work'],
        {
            cwd,
            env: { HOME: home, USERPROFILE: home },
            windowsHide: true,
        },
    );
    assert.equal(JSON.parse(stdout).data?.profileId, profile.id);
    assert.ok(!stdout.includes('private'));
    assert.equal((await call('start')).data.profileId, profile.id);
    assert.equal(approvals.length, 1);
    assert.ok(!JSON.stringify([...store.values()]).includes(cwd));
    const grant = access.list()[0];
    assert.equal(grant.scope, profile.id);
    access.approve = async () => ({ allow: false });
    for (const args of [['start', 'Spare'], ['list'], ['start', 'Work', '--client', 'codex']]) {
        const result = await desktopCommand(
            args.includes('--client') ? args : [...args, '--client', 'pi'],
            { cwd, home },
        );
        assert.equal(result.error.code, 'ACCESS_DENIED');
    }
    assert.equal(
        (await desktopCommand(['start', 'Work', '--client', 'pi'], { home, cwd: home })).error.code,
        'ACCESS_DENIED',
    );
    access.stop();
    assert.equal((await call('start', 'Work')).error.code, 'OFFLINE');
    const next = new CliAccess({ ...opts, approve: access.approve });
    t.after(() => next.stop());
    await next.sync();
    assert.ok((await call('start', 'Work')).ok);
    assert.ok(next.revoke(grant.id));
    assert.equal((await call('start', 'Work')).error.code, 'ACCESS_DENIED');
    assert.equal(next.list().length, 0);
});

test('deny, temporary approval, disconnected CLI, locked storage and binding prevent unauthorized operations', async (t) => {
    const { access, call, cwd, other, profile, calls, profiles } = await fixture(t);
    access.approve = async () => ({ allow: false });
    assert.equal((await call('start', 'Work')).error.code, 'ACCESS_DENIED');
    profiles.push({ ...other, name: 'Work' });
    assert.equal((await call('start', 'Work')).error.code, 'PROFILE_AMBIGUOUS');
    profiles.pop();
    access.approve = async () => ({ allow: true, remember: true });
    const wrap = access.keys.wrap;
    access.keys.wrap = () => {
        throw Error('not for output');
    };
    assert.equal((await call('start', 'Work')).error.code, 'KEYCHAIN_UNAVAILABLE');
    assert.equal(access.list().length, 0);
    access.keys.wrap = wrap;
    await bindProject(cwd, profile.id);
    assert.equal((await call('start', 'Work')).error.code, 'PROFILE_MISMATCH');
    assert.equal((await call('start', '--id', other.id)).error.code, 'PROFILE_MISMATCH');
    assert.equal((await call('start', '--pool', 'QA')).error.code, 'INVALID_INPUT');
    assert.equal((await call('service')).error.code, 'INVALID_INPUT');
    assert.equal((await call('unbind')).error.code, 'INVALID_INPUT');
    let live = true;
    access.approve = async () => {
        live = false;
        return { allow: true };
    };
    const cancelled = await access.command({ project: cwd, args: ['start'] }, () => live);
    assert.equal(cancelled.error.code, 'ACCESS_CANCELLED');
    assert.equal(calls.length, 0);
    assert.equal((await call('start')).data.profileId, profile.id);
    assert.equal(access.list().length, 1);
    access.stop();
    assert.equal(access.list().length, 0);
});

test('manual approval uses isolated desktop prompt and scopes listing separately', async (t) => {
    const { access, call, profile } = await fixture(t);
    const prompts = [];
    const ui = approvalFixture(registerCliIpc);
    const desktop = createDesktopCli({
        app: { isPackaged: false, getAppPath: () => process.cwd() },
        windows: ui.windows,
    });
    ui.bind(desktop);
    ui.events.on('cli-approval-changed', () => {
        const request = ui.read();
        if (!request) return;
        prompts.push(request);
        assert.ok(ui.answer(request.id, 'scope', true));
    });
    access.approve = desktop.access.approve;
    assert.equal((await call('list')).data.profiles.length, 2);
    assert.equal((await call('start', 'Work')).data.profileId, profile.id);
    assert.equal(prompts.length, 2);
    assert.equal(prompts[0].target, null);
    assert.deepEqual(prompts[1].target, { name: 'Work', id: profile.id });
    assert.deepEqual(
        access.list().map((g) => g.scope),
        ['list', profile.id],
    );
    assert.equal(ui.answer(prompts[1].id, 'all', true), false);
    assert.equal(ui.win.listenerCount('hide'), 0);
    assert.match(
        installCommand("C:\\Cabin's Files", 'win32'),
        /^npx skills add '.*Cabin''s Files.*' --skill cabin -g --copy$/,
    );
});

test('approval is one-shot and accepts decisions only from the focused Cabin document', async () => {
    const ui = approvalFixture(registerCliIpc);
    const desktop = createDesktopCli({
        app: { isPackaged: false, getAppPath: () => process.cwd() },
        windows: ui.windows,
    });
    ui.bind(desktop);
    const request = () =>
        desktop.access.approve({
            project: 'Project',
            client: 'pi',
            canRemember: false,
            target: { id: randomUUID(), name: 'Work', ignored: 'hidden' },
        });
    const result = request();
    const prompt = ui.read();
    const subframe = { ...ui.event, senderFrame: { ...ui.event.senderFrame } };
    assert.equal(ui.read(subframe), null);
    assert.equal(ui.answer(prompt.id, 'all', false, subframe), false);
    const url = ui.event.senderFrame.url;
    ui.event.senderFrame.url = 'https://outside.test/';
    assert.equal(ui.read(), null);
    assert.equal(ui.answer(prompt.id, 'all', false), false);
    ui.event.senderFrame.url = url;
    ui.win.isFocused = () => false;
    assert.equal(ui.answer(prompt.id, 'all', false), false);
    ui.win.isFocused = () => true;
    assert.equal(ui.answer(prompt.id, 'scope', 1), false);
    assert.equal(ui.answer(prompt.id, 'bad', false), false);
    assert.equal(ui.answer(randomUUID(), 'all', false), false);
    assert.ok(ui.answer(prompt.id, 'scope', true));
    assert.deepEqual(await result, { allow: true, all: false, remember: false });
    assert.equal(ui.read(), null);
    for (const cancel of [
        () => ui.win.emit('hide'),
        () => ui.event.sender.emit('render-process-gone'),
        () => ui.event.sender.emit('did-start-navigation', {}, '', false, true),
        () => desktop.access.stop(),
    ]) {
        const pending = request();
        const next = ui.read();
        assert.equal(ui.answer(prompt.id, 'all', false), false);
        cancel();
        assert.equal(await pending, null);
        assert.equal(ui.answer(next.id, 'scope', false), false);
    }
    const denied = request();
    assert.ok(ui.answer(ui.read().id, 'deny', false));
    assert.equal((await denied).allow, false);
});

test('page action allowlist and original assistance ticket boundary', async (t) => {
    const { call } = await fixture(t);
    for (const args of [
        ['goto', 'file:///tmp'],
        ['goto', 'javascript:alert(1)'],
        ['goto', 'https://user:pass@example.org'],
        ['click', 'selector'],
        ['fill', 'e111111111111-1', '{{CABIN:CARD_CVC}}'],
        ['eval', 'alert()'],
    ]) {
        assert.throws(() => parsePageCommand(args), { code: 'INVALID_INPUT' });
    }
    await call('start', 'Work');
    const result = await call('card', '--mode', 'focused', '--origin', 'https://shop.example.org');
    assert.equal(result.data.status, 'pending');
    assert.equal(
        (await call('fill-status', '--request', randomUUID())).error.code,
        'REQUEST_MISMATCH',
    );
});

test('CLI passes only approved focused labels and sanitizes receipts', async (t) => {
    const { cwd, profile } = await fixture(t);
    const requestId = randomUUID();
    const exp = '{{CABIN:CARD_EXP}}';
    const sent = [];
    const request = async (endpoint, body) => {
        sent.push(body);
        return {
            status: 'user_done',
            profileId: profile.id,
            expiresAt: 1,
            requestId,
            resumedAfterFill: true,
            remaining: [exp, 'private', exp],
            values: ['not returned'],
        };
    };
    const op = (...args) => execute([...args, '--id', profile.id], { cwd, request });
    const receipt = await op('card', '--origin', 'https://shop.example.org', '--mode', 'focused');
    assert.deepEqual(receipt.remaining, [exp]);
    assert.equal(sent[0].placeholder, '{{CABIN:CARD_NUM}}');
    await op('fill-field', '--request', requestId, '--placeholder', exp);
    assert.equal(sent[1].action, 'fill_field');
    await op('cancel-fill', '--request', requestId);
    assert.equal(sent[2].action, 'cancel_fill');
    await assert.rejects(op('fill-field', '--request', requestId, '--placeholder', 'secret'), {
        code: 'INVALID_INPUT',
    });
    assert.equal(sent.length, 3);
});
