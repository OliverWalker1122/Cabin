import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Exercise the actual migration and statements with an in-memory SQLite DB.
// The desktop's native module is compiled for Electron, not the test runner.
function environmentRepository(t, prepare = () => {}) {
    const file = new URL('../electron/repositories/environmentRepository.ts', import.meta.url);
    const load = createRequire(file);
    const database = new DatabaseSync(':memory:');
    t.after(() => database.close());
    prepare(database);
    database.pragma = sql => database.exec('PRAGMA ' + sql);
    database.transaction = callback => (...args) => {
        database.exec('BEGIN');
        try {
            const result = callback(...args);
            database.exec('COMMIT');
            return result;
        } catch (error) {
            database.exec('ROLLBACK');
            throw error;
        }
    };
    const imports = {
        'better-sqlite3': function Database() { return database; },
        'electron-store': class Store {},
        'electron-log': { info() {}, warn: message => assert.fail(message), error: message => assert.fail(message) },
        './groupRepository.js': {},
    };
    const exports = {};
    vm.runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
    } }).outputText, {
        exports,
        require: name => imports[name] || load(name),
    });
    return { database, repo: new exports.EnvironmentRepository({ appDataPath: 'synthetic', proxyAddresses: {} }) };
}

test('pre-policy rows migrate to notify, keep exact versions, and remain independently editable', t => {
    const { repo, database } = environmentRepository(t, db => db.exec(
        "CREATE TABLE environments (id TEXT PRIMARY KEY, dataDir TEXT, browserEngine TEXT, kernelId TEXT, lastUsed TEXT);" +
        "INSERT INTO environments VALUES ('a','fixture-a','fingerprint-chromium','a-v1',NULL);" +
        "INSERT INTO environments VALUES ('b','fixture-b','fingerprint-chromium',NULL,NULL);",
    ));
    repo.pinLegacyKernels('default-v1');
    assert.equal(repo.findActiveById('a').kernelUpdatePolicy, 'notify');
    assert.equal(repo.findActiveById('a').kernelId, 'a-v1');
    assert.equal(repo.findActiveById('b').kernelId, 'default-v1');
    repo.update('a', { kernelUpdatePolicy: 'pinned', kernelState: '{"pending":"forged"}' }, {}, false);
    assert.equal(repo.findActiveById('a').kernelUpdatePolicy, 'pinned');
    assert.equal(repo.findActiveById('a').pendingKernelId, undefined);
    assert.equal(repo.findActiveById('b').kernelUpdatePolicy, 'notify');
    database.exec("UPDATE environments SET kernelUpdatePolicy = 'future' WHERE id='b'");
    assert.equal(repo.findActiveById('b').kernelUpdatePolicy, 'notify');
    assert.throws(() => repo.update('a', { kernelUpdatePolicy: 'invalid' }, {}, false), /无效/);
});

test('current, pending, trial, rollback and trashed versions remain protected and private', t => {
    const { repo, database } = environmentRepository(t);
    const id = randomUUID();
    repo.insert({ id, name: 'Upgrade fixture', groupName: 'Test', notes: '', tags: [],
        dataDir: 'fixture', browserEngine: 'fingerprint-chromium', kernelId: 'v1', kernelUpdatePolicy: 'auto',
        fingerprintConfig: { seed: 11 }, createdAt: 'now', lastUsed: 'now' });
    assert.equal(repo.findActiveById(id).kernelUpdatePolicy, 'auto');
    assert.throws(() => repo.transaction(() => {
        repo.commitKernelState(id, 'v1', { pending: 'v2' });
        repo.commitKernelState('missing', 'v1', { pending: 'v2' });
    }));
    assert.equal(repo.countKernelReferences('v2'), 0);
    repo.commitKernelState(id, 'v1', { pending: 'v2' });
    assert.equal(repo.countKernelReferences('v1'), 1);
    assert.equal(repo.countKernelReferences('v2'), 1);
    assert.equal(repo.countKernelReferences('other'), 0);
    const point = { token: randomUUID(), provider: 'camouwolf', from: 'v1', to: 'v2', digest: '0'.repeat(64), at: 'now' };
    repo.commitKernelState(id, 'v1', { operation: { ...point, kind: 'upgrade', phase: 'trial' } });
    assert.equal(repo.findActiveById(id).recoveryRequired, true);
    assert.equal(repo.countKernelReferences('v2'), 1);
    repo.commitKernelState(id, 'v1', { rollback: point }, 'v2');
    assert.throws(() => repo.commitKernelState(id, 'v1', {}, 'v3'), /绑定/);
    const saved = repo.findActiveById(id);
    assert.equal(saved.kernelId, 'v2');
    assert.equal(saved.rollbackKernelId, 'v1');
    assert.equal(saved.kernelState, undefined);
    assert.ok(!JSON.stringify(saved).includes(point.token));
    assert.equal(repo.countKernelReferences('v1'), 1);
    assert.equal(repo.countKernelReferences('v2'), 1);
    repo.softDelete(id);
    assert.equal(repo.countKernelReferences('v1'), 1);
    assert.equal(repo.countKernelReferences('v2'), 1);
    assert.throws(() => repo.commitKernelState(id, 'v2', {}, 'v1'));
    repo.restore(id);
    repo.commitKernelState(id, 'v2', {}, 'v1', 'pinned');
    assert.equal(repo.countKernelReferences('v2'), 0);
    assert.equal(repo.findActiveById(id).kernelUpdatePolicy, 'pinned');
    database.exec("UPDATE environments SET kernelState = 'corrupt'");
    assert.equal(repo.findActiveById(id).recoveryRequired, true);
    assert.throws(() => repo.getKernelState(id));
    assert.equal(repo.countKernelReferences('unrelated'), 1, 'unknown references must prevent destructive removal');
});
