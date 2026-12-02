import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildHumanMouseApproachSteps,
    buildHumanWheelSteps,
    computeHumanClickDwellMs,
    computeHumanPointerSettleMs,
    computeHumanPreClickPauseMs,
    computeSafeClickJitterPoint,
    pickInitialCursorPoint,
} from '../electron/domain/humanPointerPolicy.js';
import {
    normalizeDisplayList,
    resolveTargetDisplayWorkArea,
} from '../electron/domain/windowTiling.js';

test('computeSafeClickJitterPoint adds non-zero sub-pixel jitter bounded within 1.25px', () => {
    for (let i = 0; i < 40; i += 1) {
        const pt = computeSafeClickJitterPoint(240, 180);
        assert.ok(Math.abs(pt.x - 240) <= 1.25);
        assert.ok(Math.abs(pt.y - 180) <= 1.25);
        assert.notEqual(pt.x, 240);
        assert.notEqual(pt.y, 180);
    }

    // Zero random roll falls back to safe +/-0.35 sub-pixel offset and clamps >= 1
    const zeroRoll = computeSafeClickJitterPoint(0.2, 0.2, () => 0);
    assert.equal(zeroRoll.x, 1);
    assert.equal(zeroRoll.y, 1);
});

test('computeHumanClickDwellMs distinguishes single click, double click, and pre-paced callers', () => {
    assert.equal(computeHumanClickDwellMs({ elapsedMs: 25 }), 0);

    const singleDwell = computeHumanClickDwellMs(
        { clickCount: 1, elapsedMs: 2 },
        (min, max) => Math.round((min + max) / 2),
    );
    assert.equal(singleDwell, 53);

    const doubleDwell = computeHumanClickDwellMs(
        { clickCount: 2, elapsedMs: 0 },
        (min) => min,
    );
    assert.equal(doubleDwell, 18);
});

test('computeHumanPreClickPauseMs, computeHumanPointerSettleMs, and pickInitialCursorPoint respect human bounds', () => {
    assert.equal(computeHumanPreClickPauseMs({ clickCount: 2, elapsedSinceMoveMs: 0 }), 0);
    assert.equal(computeHumanPreClickPauseMs({ clickCount: 1, elapsedSinceMoveMs: 30 }), 0);

    const singlePause = computeHumanPreClickPauseMs(
        { clickCount: 1, elapsedSinceMoveMs: 2 },
        (min, max) => Math.round((min + max) / 2),
    );
    assert.equal(singlePause, 33);

    const settleMs = computeHumanPointerSettleMs((min) => min);
    assert.equal(settleMs, 6);

    const pt = pickInitialCursorPoint();
    assert.ok(pt.x >= 220 && pt.x <= 360);
    assert.ok(pt.y >= 180 && pt.y <= 280);
});

test('buildHumanMouseApproachSteps skips short hops and generates dense curved cubic-Bezier trajectories with terminal deceleration', () => {
    assert.deepEqual(
        buildHumanMouseApproachSteps({
            fromX: 100,
            fromY: 100,
            toX: 112,
            toY: 108,
        }),
        [],
    );

    const shortSteps = buildHumanMouseApproachSteps(
        { fromX: 20, fromY: 30, toX: 90, toY: 60 },
        (min, max) => max,
    );
    const medSteps = buildHumanMouseApproachSteps(
        { fromX: 20, fromY: 30, toX: 420, toY: 330 },
        (min, max) => max,
    );
    const longSteps = buildHumanMouseApproachSteps(
        { fromX: 20, fromY: 30, toX: 920, toY: 630 },
        (min, max) => max,
    );

    assert.equal(shortSteps.length, 5);
    assert.equal(medSteps.length, 11);
    assert.equal(longSteps.length, 17);
    assert.equal(medSteps[medSteps.length - 1].x, 420);
    assert.equal(medSteps[medSteps.length - 1].y, 330);

    // Midpoint should deviate from exact straight-line colinearity (curved Bezier arc)
    const mid = medSteps[Math.floor(medSteps.length / 2)];
    const crossProduct =
        (mid.x - 20) * (330 - 30) - (mid.y - 30) * (420 - 20);
    assert.notEqual(Math.round(crossProduct), 0);
    assert.ok(medSteps.every((s) => s.delayBeforeMs >= 8));
    // Terminal 2 steps decelerate (max 20ms vs mid-flight max 16ms)
    assert.ok(
        medSteps[medSteps.length - 1].delayBeforeMs >
            medSteps[0].delayBeforeMs,
    );
});

test('buildHumanWheelSteps preserves exact deltaX and deltaY sums across momentum frames', () => {
    const small = buildHumanWheelSteps({ deltaX: 0, deltaY: 60 });
    assert.equal(small.length, 1);
    assert.equal(small[0].deltaY, 60);

    for (const [dx, dy] of [
        [0, 240],
        [0, -533],
        [180, 425],
    ]) {
        const frames = buildHumanWheelSteps({ deltaX: dx, deltaY: dy });
        assert.ok(frames.length >= 3);
        const sumX = frames.reduce((acc, f) => acc + f.deltaX, 0);
        const sumY = frames.reduce((acc, f) => acc + f.deltaY, 0);
        assert.equal(sumX, dx);
        assert.equal(sumY, dy);
        assert.equal(frames[0].delayBeforeMs, 0);
        assert.ok(frames.slice(1).every((f) => f.delayBeforeMs >= 12));
    }
});

test('normalizeDisplayList and resolveTargetDisplayWorkArea resolve external monitors without touching primary console', () => {
    const displays = normalizeDisplayList(
        [
            {
                id: 101,
                label: 'Built-in Retina',
                bounds: { x: 0, y: 0, width: 1920, height: 1080 },
                workArea: { x: 0, y: 0, width: 1920, height: 1040 },
            },
            {
                id: 202,
                label: 'DELL U2723QE',
                bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
                workArea: { x: 1920, y: 0, width: 2560, height: 1400 },
            },
            { id: null, workArea: { x: 0, y: 0, width: 0, height: 0 } },
        ],
        101,
    );

    assert.equal(displays.length, 2);
    assert.equal(displays[0].isPrimary, true);
    assert.equal(displays[1].isPrimary, false);
    assert.equal(displays[1].label, 'DELL U2723QE');

    const secondaryTarget = resolveTargetDisplayWorkArea(displays, {
        requestedDisplayId: 202,
        consoleDisplayId: 101,
        fallbackWorkArea: displays[0].workArea,
    });
    assert.equal(secondaryTarget.displayId, 202);
    assert.equal(secondaryTarget.isExternalDisplay, true);
    assert.deepEqual(secondaryTarget.workArea, {
        x: 1920,
        y: 0,
        width: 2560,
        height: 1400,
    });

    const fallbackTarget = resolveTargetDisplayWorkArea(displays, {
        requestedDisplayId: 999,
        consoleDisplayId: 101,
        fallbackWorkArea: displays[0].workArea,
    });
    assert.equal(fallbackTarget.displayId, 101);
    assert.equal(fallbackTarget.isExternalDisplay, false);
    assert.deepEqual(fallbackTarget.workArea, displays[0].workArea);
});
