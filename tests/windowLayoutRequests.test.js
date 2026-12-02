import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const { outputText } = ts.transpileModule(
    readFileSync(new URL('../src/services/environmentApi.ts', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
);

function createFixture(tileWindows) {
    const exports = {};
    const timers = [];
    vm.runInNewContext(outputText, {
        exports,
        require: () => ({ getElectronApi: () => ({ chromeEnvironments: { tileWindows } }) }),
        window: { setTimeout: callback => timers.push(callback) },
    });
    return { api: exports.environmentApi, timers };
}

test('a fully tiled batch leaves no second grid after a manual split', async () => {
    const calls = [];
    const { api, timers } = createFixture(async options => {
        calls.push(options?.mode ?? 'grid');
        return { tiledCount: 3 };
    });
    await api.prepareLaunchAutoTile()(3);
    await api.tileWindows({ mode: 'split-grid' });
    assert.deepEqual(calls, ['grid', 'split-grid']);
    assert.equal(timers.length, 0);
});

test('manual split takes precedence over in-flight and queued batch layouts', async () => {
    const calls = [];
    let finishGrid;
    let gridStarted;
    const started = new Promise(resolve => { gridStarted = resolve; });
    const { api, timers } = createFixture(async options => {
        calls.push(options?.mode ?? 'grid');
        if (!options) {
            gridStarted();
            return new Promise(resolve => { finishGrid = resolve; });
        }
        return { tiledCount: 3 };
    });
    const initial = api.prepareLaunchAutoTile()(3);
    await started;
    const queued = api.prepareLaunchAutoTile()(3);
    const split = api.tileWindows({ mode: 'split-grid' });
    await Promise.resolve();
    assert.deepEqual(calls, ['grid']);
    finishGrid({ tiledCount: 1 });
    await Promise.all([initial, queued, split]);
    assert.deepEqual(calls, ['grid', 'split-grid']);
    assert.equal(timers.length, 0);
});

test('partial batch placement retries unless a manual layout superseded it', async () => {
    for (const superseded of [false, true]) {
        const calls = [];
        const { api, timers } = createFixture(async options => {
            calls.push(options?.mode ?? 'grid');
            return { tiledCount: 1 };
        });
        await api.prepareLaunchAutoTile()(3);
        assert.equal(timers.length, 1);
        if (superseded) await api.tileWindows({ mode: 'split-grid' });
        timers.shift()();
        // Let the queued callback finish without waiting for a real 900ms timer.
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(calls, superseded ? ['grid', 'split-grid'] : ['grid', 'grid']);
        assert.equal(timers.length, 0);
    }
});
