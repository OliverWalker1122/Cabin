import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { run, execute, createClient } from '../cli/cabin.mjs';
import { CABIN_SKILL_FILES, installProjectSkill } from '../electron/drivers/installSkill.js';
import {
    bindProject,
    readBinding,
    PROFILE_FILE,
    scopeProjectMessage,
} from '../electron/drivers/projectBinding.js';

async function temp(t) {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'cabin-cli-'));
    t.after(() => fs.rm(cwd, { recursive: true, force: true }));
    return cwd;
}
const profileId = randomUUID();
const other = randomUUID();
test('project-scoped MCP pins the selector and rejects alternate names and profile mutations', () => {
    const msg = (name, args) => ({ method: 'tools/call', params: { name, arguments: args } });
    assert.deepEqual(scopeProjectMessage(msg('start_profile', {}), profileId).params.arguments, {
        profileId,
    });
    for (const invalid of [
        msg('manage_profile', { action: 'create' }),
        msg('manage_profile', { action: ' clone ' }),
        msg('start_profile', { name: 'Other' }),
        msg('stop_profile', { profileId: other }),
        [msg('start_profile', { profileId: other })],
    ]) {
        assert.throws(() => scopeProjectMessage(invalid, profileId), { code: 'PROFILE_MISMATCH' });
    }
});
const profile = {
    id: profileId,
    groupName: 'QA',
    name: 'Work',
    isRunning: true,
    activeCdpSessions: 0,
};
const fakeApi = async (endpoint, body) => {
    if (endpoint.startsWith('profiles?')) return { profiles: [profile] };
    if (endpoint === 'status') return { status: 'ok', profiles: { total: 1 }, version: 'test' };
    if (endpoint === 'profiles/start') return { profileId: body.profileId, started: true };
    if (endpoint === 'profiles/stop') return { profileId: body.profileId, stopped: true };
    if (endpoint === 'profiles/manage')
        return {
            identities: [{ alias: 'Shared', fields: ['email'], values: ['never displayed'] }],
        };
    if (endpoint === 'diagnostics')
        return {
            cdp: {
                activeSessions: [
                    {
                        profileId,
                        sessionId: 'abc',
                        client: 'Codex',
                        inFlightCommands: ['never displayed'],
                    },
                ],
            },
        };
    assert.fail('Unexpected endpoint');
};

test('CLI refuses scope mismatch before starting a profile, including pool fallback', async (t) => {
    const cwd = await temp(t);
    const options = { cwd, request: fakeApi };
    assert.equal((await execute(['bind', '--id', profileId], options)).created, true);
    assert.equal((await execute(['bind', '--id', profileId], options)).created, false);
    assert.equal((await execute(['start'], options)).profileId, profileId);
    assert.equal((await execute(['stop'], options)).stopped, true);
    assert.equal((await execute(['status'], options)).projectProfileId, profileId);
    assert.equal((await execute(['doctor'], options)).checks.length, 4);
    for (const argv of [
        ['start', '--id', other],
        ['bind', '--id', other],
        ['start', '--pool', 'QA'],
        ['stop', '--id', other],
    ]) {
        await assert.rejects(execute(argv, { cwd, request: assert.fail }), {
            code: 'PROFILE_MISMATCH',
        });
    }
    assert.equal(await readBinding(cwd), profileId);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(cwd, PROFILE_FILE), 'utf8')), {
        version: 1,
        profileId,
    });
    await fs.writeFile(path.join(cwd, PROFILE_FILE), '{}');
    await assert.rejects(bindProject(cwd, other), { code: 'INVALID_BINDING' });
    await assert.rejects(execute(['start', '--id', profileId], options), {
        code: 'INVALID_BINDING',
    });
});

test('nested commands inherit project bindings and never remove an ancestor pin', async (t) => {
    const cwd = await temp(t);
    const dir = path.join(cwd, 'src', 'lib');
    await fs.mkdir(dir, { recursive: true });
    await fs.mkdir(path.join(cwd, '.git'));
    await bindProject(cwd, profileId);
    const opts = { cwd: dir, request: fakeApi };
    assert.equal((await execute(['start'], opts)).profileId, profileId);
    await assert.rejects(execute(['bind', '--id', other], opts), { code: 'PROFILE_MISMATCH' });
    await assert.rejects(execute(['start', '--pool', 'QA'], opts), { code: 'PROFILE_MISMATCH' });
    await assert.rejects(execute(['unbind', '--id', profileId], opts), {
        code: 'PROFILE_MISMATCH',
    });
    await fs.writeFile(path.join(dir, '.git'), 'worktree');
    assert.equal((await execute(['status'], opts)).projectProfileId, null);
    await assert.rejects(execute(['unbind', '--id', other], { cwd }), { code: 'PROFILE_MISMATCH' });
    assert.equal((await execute(['unbind', '--id', profileId], { cwd })).removed, true);
    assert.equal(await readBinding(cwd), null);
});

test('CLI selects an explicit idle pool only for unbound projects', async (t) => {
    const cwd = await temp(t);
    const opts = { cwd, request: fakeApi };
    assert.equal((await execute(['start', '--pool', 'QA'], opts)).profileId, profileId);
    await assert.rejects(execute(['start', '--pool', 'Other'], opts), { code: 'POOL_EMPTY' });
    await assert.rejects(execute(['start'], opts), { code: 'PROFILE_REQUIRED' });
    await assert.rejects(execute(['stop', '--pool', 'QA'], opts), { code: 'INVALID_INPUT' });
    await assert.rejects(execute(['start', '--pool', 'QA', '--id', profileId], opts), {
        code: 'POOL_INVALID',
    });
});

test('fill commands use the pinned profile, filter replies and accept no values', async (t) => {
    const cwd = await temp(t);
    await bindProject(cwd, profileId);
    const requestId = randomUUID(),
        calls = [];
    const request = async (endpoint, body) => {
        calls.push({ endpoint, ...body });
        return {
            profileId,
            requestId,
            status: 'pending',
            filled: 4,
            expiresAt: 456,
            title: 'private',
            securityCode: 'invalid',
        };
    };
    const origin = 'https://store.example.invalid';
    const fill = ['fill', '--kind', 'card', '--origin', origin];
    const result = await execute(fill, { cwd, request });
    assert.deepEqual(result, {
        profileId,
        requestId,
        status: 'pending',
        filled: 4,
        expiresAt: 456,
    });
    assert.deepEqual(
        await execute(['fill-status', '--request', requestId], { cwd, request }),
        result,
    );
    for (const args of [
        [...fill, '--code', 'invalid'],
        [...fill, '--id', other],
        ['fill', '--kind', 'login', '--origin', origin],
        ['fill', '--kind', 'card', '--origin', origin + '/payment'],
        ['fill-status', '--request', 'not-an-id'],
    ])
        await assert.rejects(execute(args, { cwd, request }));
    assert.deepEqual(calls, [
        { endpoint: 'profiles/manage', action: 'request_fill', profileId, reason: 'card', origin },
        { endpoint: 'profiles/manage', action: 'assistance_status', profileId, requestId },
    ]);
});

test('CLI reports uncertain fill status using only allowlisted issue codes', async (t) => {
    const cwd = await temp(t);
    const requestId = randomUUID();
    const base = { profileId, requestId, status: 'pending', expiresAt: 123 };
    const status = (extra) =>
        execute(['fill-status', '--id', profileId, '--request', requestId], {
            cwd,
            request: async () => ({ ...base, ...extra }),
        });
    assert.deepEqual(await status({ writing: true }), { ...base, writing: true });
    assert.deepEqual(await status({ resumedAfterFill: true }), base);
    const done = { status: 'user_done', filled: 3, resumedAfterFill: true };
    assert.deepEqual(await status(done), { ...base, ...done });
    assert.deepEqual(await status({ uncertain: true, issue: 'focus_changed' }), {
        ...base,
        uncertain: true,
        issue: 'focus_changed',
    });
    assert.deepEqual(await status({ uncertain: true, issue: 'untrusted page data' }), {
        ...base,
        uncertain: true,
        issue: 'form_changed',
    });
});

test('CLI JSON and text only report allowlisted fields', async (t) => {
    const cwd = await temp(t);
    for (const cmd of [
        ['list'],
        ['status'],
        ['sessions'],
        ['doctor'],
        ['identities', '--origin', 'https://test.invalid', '--client', 'codex', '--id', profileId],
    ]) {
        let out = '';
        const opts = {
            cwd,
            request: fakeApi,
            write: (s) => {
                out = s;
            },
        };
        assert.equal(await run(cmd, opts), 0);
        assert.ok(out.length > 0 && !out.includes('never displayed'));
        assert.equal(await run([...cmd, '--json'], opts), 0);
        assert.equal(JSON.parse(out).ok, true);
        assert.ok(!out.includes('never displayed'));
    }
});

test('CLI authentication cannot be forwarded to non-loopback endpoints or included in error text', async (t) => {
    const cwd = await temp(t);
    const token = randomUUID();
    for (const base of [
        'https://example.invalid',
        'http://127.0.0.1/t/path',
        'file:///tmp',
        'http://bad@localhost',
        'http://localhost/?x',
    ]) {
        assert.throws(() => createClient({ base, token, fetchImpl: assert.fail }), {
            code: 'INVALID_URL',
        });
    }
    const request = createClient({
        token,
        fetchImpl: async (url, opts) => {
            assert.equal(opts.redirect, 'error');
            assert.equal(opts.headers.Authorization, 'Bearer ' + token);
            assert.ok(!url.includes(token));
            return new Response(token, { status: 403 });
        },
    });
    let output;
    const write = (s) => {
        output = s;
    };
    assert.equal(await run(['doctor', '--json'], { cwd, request, write }), 1);
    assert.equal(JSON.parse(output).error.code, 'AUTH');
    assert.ok(!output.includes(token));
    assert.equal(await run(['doctor', '--token', token], { cwd, write }), 1);
    assert.ok(!output.includes(token));
    assert.equal(await run(['doctor'], { cwd, write, token: '' }), 1);
    assert.ok(output.includes('NO_TOKEN'));
});

test('project-local skill installers support all three layouts and never overwrite changes', async (t) => {
    const cwd = await temp(t);
    for (const [id, prefix] of [
        ['codex', '.agents'],
        ['claude', '.claude'],
        ['other', ''],
    ]) {
        const args = ['install-skill', '--client', id];
        const result = await execute(args, { cwd });
        const folder = path.join(prefix, 'skills', 'cabin');
        assert.equal(result.path, folder);
        const file = path.join(cwd, folder, 'SKILL.md');
        const skill = await fs.readFile(file, 'utf8');
        assert.match(skill, /name: cabin/);
        assert.match(skill, /task context and authorized tools/i);
        assert.match(skill, /Prefer clicking visible.*cabin click REF/i);
        assert.match(skill, /direct fills.*keyboard shortcuts.*batch actions.*background reads/i);
        assert.match(skill, /no authorized source.*can try a Cabin fill/i);
        assert.match(skill, /verification code/i);
        assert.doesNotMatch(skill, /When payment appears/i);
        const links = Array.from(skill.matchAll(/\]\(([^)]+)\)/g), (match) => match[1]);
        const resources = CABIN_SKILL_FILES.filter(
            (name) => !['SKILL.md', 'agents/openai.yaml'].includes(name),
        );
        assert.deepEqual(new Set(links), new Set(resources));
        for (const name of CABIN_SKILL_FILES) {
            const source = await fs.readFile(path.join('skills/cabin', name));
            assert.deepEqual(await fs.readFile(path.join(cwd, folder, name)), source);
        }
        const vault = await fs.readFile(path.join(cwd, folder, 'references/vault.md'), 'utf8');
        assert.match(vault, /cabin fill --kind identity/);
        assert.match(vault, /cabin card-mode/);
        const mcp = await fs.readFile(path.join(cwd, folder, 'references/mcp.md'), 'utf8');
        assert.match(mcp, /isActiveTarget.*switch_active_profile.*activeProfileId/);
        assert.match(mcp, /setActive: false.*wsEndpoint/);
        await fs.writeFile(file, 'Local edit');
        await assert.rejects(execute(args, { cwd }), { code: 'SKILL_EXISTS' });
        assert.equal(await fs.readFile(file, 'utf8'), 'Local edit');
    }
});

test('a missing guide leaves no partial skill and a repaired source can be installed', async (t) => {
    const cwd = await temp(t);
    const root = path.join(cwd, 'source');
    const missing = 'references/vault.md';
    const copy = async (name) => {
        const dest = path.join(root, 'cabin', name);
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.copyFile(path.join('skills/cabin', name), dest);
    };
    for (const name of CABIN_SKILL_FILES) if (name !== missing) await copy(name);
    await assert.rejects(installProjectSkill(cwd, 'codex', root), { code: 'ENOENT' });
    await assert.rejects(fs.stat(path.join(cwd, '.agents/skills/cabin')), { code: 'ENOENT' });
    await copy(missing);
    assert.ok((await installProjectSkill(cwd, 'codex', root)).installed);
});

test('card-mode is profile-bound, read-only and returns only the required mode', async (t) => {
    const cwd = await temp(t);
    await bindProject(cwd, profileId);
    const request = async (path, data) => {
        assert.equal(path, 'profiles/manage');
        assert.deepEqual(data, { action: 'card_mode', profileId });
        return { profileId, fillMode: 'focused', items: ['private'] };
    };
    const query = (...args) => execute(['card-mode', ...args], { cwd, request });
    assert.deepEqual(await query(), { profileId, fillMode: 'focused' });
    await assert.rejects(query('--mode', 'form'), { code: 'INVALID_INPUT' });
    for (const response of [
        { profileId, fillMode: 'any' },
        { profileId: randomUUID(), fillMode: 'form' },
    ]) {
        await assert.rejects(execute(['card-mode'], { cwd, request: async () => response }), {
            code: 'INVALID_RESPONSE',
        });
    }
});

test('fill-check allows only status metadata and fill can label the Pi client', async (t) => {
    const cwd = await temp(t);
    await bindProject(cwd, profileId);
    const origin = 'https://shop.example.invalid';
    const args = ['--kind', 'card', '--origin', origin];
    const calls = [];
    const request = async (path, data) => {
        calls.push({ path, ...data });
        return data.action === 'fill_check'
            ? {
                  profileId,
                  status: 'ready',
                  embedded: true,
                  origin,
                  items: ['private'],
                  fields: ['private'],
              }
            : { profileId, status: 'pending', expiresAt: 100, requestId: randomUUID() };
    };
    assert.deepEqual(await execute(['fill-check', ...args], { cwd, request }), {
        profileId,
        status: 'ready',
        embedded: true,
    });
    assert.equal(
        (await execute(['fill', ...args, '--client', 'pi'], { cwd, request })).status,
        'pending',
    );
    assert.deepEqual(calls, [
        { path: 'profiles/manage', profileId, action: 'fill_check', reason: 'card', origin },
        {
            path: 'profiles/manage',
            profileId,
            action: 'request_fill',
            reason: 'card',
            origin,
            clientId: 'pi',
        },
    ]);
    await assert.rejects(execute(['fill', ...args, '--client', 'invalid-label'], { cwd, request }));
    await assert.rejects(
        execute(['fill-check', ...args, '--selector', 'private'], { cwd, request }),
    );
    assert.equal(calls.length, 2);
});

test('CLI validates field positions locally and omits them from both receipts', async (t) => {
    const cwd = await temp(t);
    const args = ['--id', profileId, '--origin', 'https://shop.example.invalid', '--kind'];
    const cardHints = { cardNumber: [0, 0], expiry: [1, 0] };
    let calls = 0;
    const request = async (_path, body) => {
        calls++;
        assert.deepEqual(body.cardHints, cardHints);
        return body.action === 'fill_check'
            ? { profileId, status: 'ready', embedded: true, cardHints }
            : { profileId, status: 'pending', expiresAt: 150, requestId: randomUUID(), cardHints };
    };
    for (const command of ['fill', 'fill-check']) {
        const run = (kind, hints) =>
            execute([command, ...args, kind, '--card-hints', hints], { cwd, request });
        await assert.rejects(run('card', '{'), { code: 'INVALID_INPUT' });
        await assert.rejects(run('card', '{"selector":"input"}'), { code: 'INVALID_INPUT' });
        await assert.rejects(run('identity', JSON.stringify(cardHints)), { code: 'INVALID_INPUT' });
        const result = await run('card', JSON.stringify(cardHints));
        assert.equal(result.cardHints, undefined);
    }
    assert.equal(calls, 2);
});

test('CLI reports only known preflight issues in check results and fill errors', async (t) => {
    const cwd = await temp(t);
    const args = ['--id', profileId, '--kind', 'card', '--origin', 'https://shop.example.invalid'];
    const marker = 'private-page-data';
    for (const [status, code, raw, expected] of [
        ['ambiguous', 'FILL_AMBIGUOUS', 'multiple_tabs', 'multiple_tabs'],
        ['unsupported', 'FILL_UNSUPPORTED', 'cross_origin_action', 'cross_origin_action'],
        ['unsupported', 'FILL_UNSUPPORTED', marker],
        ['ambiguous', 'FILL_AMBIGUOUS', ['multiple_tabs']],
        ['unsupported', 'FILL_UNSUPPORTED', { detail: marker }],
        ['unsupported', 'FILL_UNSUPPORTED', 'cross_origin_action\n' + marker],
    ]) {
        const request = createClient({
            token: randomUUID(),
            fetchImpl: async (_, { body }) => {
                const details = { issue: raw, selector: marker };
                if (JSON.parse(body).action === 'fill_check')
                    return Response.json({ ok: true, data: { profileId, status, ...details } });
                return Response.json(
                    { ok: false, error: { code, message: marker, details } },
                    { status: 409 },
                );
            },
        });
        let output;
        const opts = {
            cwd,
            request,
            write: (line) => {
                output = line;
            },
        };
        assert.equal(await run(['fill-check', ...args, '--json'], opts), 0);
        assert.deepEqual(JSON.parse(output).data, {
            profileId,
            status,
            ...(expected ? { issue: expected } : {}),
        });
        assert.equal(await run(['fill', ...args, '--json'], opts), 1);
        const { error } = JSON.parse(output);
        assert.equal(error.code, code);
        assert.deepEqual(error.details, expected ? { issue: expected } : undefined);
        assert.ok(!output.includes(marker));
        assert.equal(await run(['fill', ...args], opts), 1);
        assert.ok(output.includes(code) && !output.includes(marker));
        if (expected) assert.ok(output.includes(expected));
    }
});
