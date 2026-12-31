import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/cursor/motion.ts', import.meta.url), 'utf8');
const exports = {};
vm.runInNewContext(
    ts.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText,
    { exports },
);
const { CursorMotion, imageBox } = exports;
const point = (t, kind = 'move') => ({ x: t / 960, y: 0.5, label: 'Pi', kind, time: 38000 + t });

for (const hz of [60, 90, 120, 144, 165, 240]) {
    test('cursor advances on the ' + hz + ' Hz display clock without extrapolating', () => {
        const motion = new CursorMotion();
        const xs = [];
        let sent = 0;
        for (let frame = 0; frame < hz; ++frame) {
            const now = (1000 * frame) / hz;
            while (sent <= 960 && sent <= now) {
                motion.push([point(sent)], sent, false);
                sent += 12;
            }
            const { position } = motion.frame(now);
            if (!position) continue;
            const expected = Math.min(1, (now - 24) / 960);
            assert.ok(Math.abs(position.x - expected) < 0.0001);
            assert.equal(position.y, 0.5);
            xs.push(position.x);
        }
        assert.ok(new Set(xs).size >= Math.floor(0.94 * hz));
        const end = motion.frame(1200);
        assert.equal(end.position.x, 1);
        assert.equal(end.pending, false);
        motion.reset();
        assert.equal(motion.frame(1201).position, undefined);
    });
}

test('a renderer stall preserves click order, drops old movement and lands at the last real point', () => {
    const motion = new CursorMotion();
    motion.push(
        [point(0), point(540), point(560, 'down'), point(560, 'up'), point(570)],
        900,
        false,
    );
    const frame = motion.frame(950);
    assert.deepEqual(
        Array.from(frame.events, (e) => e.kind),
        ['down', 'up'],
    );
    assert.equal(frame.position.x, 570 / 960);
    assert.equal(motion.frame(1000).events.length, 0);
    assert.equal(frame.pending, false);
    motion.push([point(920)], 1200, false);
    assert.equal(motion.frame(1201).position, undefined);
    assert.equal(motion.frame(1225).position.x, 920 / 960);
});

test('reduced motion renders the latest point on the very next frame', () => {
    const motion = new CursorMotion();
    motion.push([point(2), point(17), point(18, 'wheel')], 40, true);
    const frame = motion.frame(40);
    assert.equal(frame.position.x, 18 / 960);
    assert.equal(frame.events[0].kind, 'wheel');
    assert.equal(frame.pending, false);
});

test('thumbnail crop, viewer letterboxing, resize and 1:1 display share the correct hotspot', () => {
    assert.equal(imageBox(0, 100, 100, 100, false), undefined);
    assert.deepEqual(
        { ...imageBox(200, 100, 600, 200, true) },
        { x: -50, y: 0, w: 300, h: 100, width: 200, height: 100 },
    );
    assert.deepEqual(
        { ...imageBox(200, 100, 300, 300, true) },
        { x: 0, y: 0, w: 200, h: 200, width: 200, height: 100 },
    );
    assert.deepEqual(
        { ...imageBox(800, 600, 3200, 1200, false) },
        { x: 0, y: 150, w: 800, h: 300, width: 800, height: 600 },
    );
    assert.deepEqual(
        { ...imageBox(1720, 720, 3440, 1440, false) },
        { x: 0, y: 0, w: 1720, h: 720, width: 1720, height: 720 },
    );
});
