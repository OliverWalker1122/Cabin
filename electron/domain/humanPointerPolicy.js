import crypto from 'node:crypto';

function defaultRandomInt(minInclusive, maxInclusive) {
    if (maxInclusive <= minInclusive) return minInclusive;
    return crypto.randomInt(minInclusive, maxInclusive + 1);
}

function roundCoord(value) {
    return Math.round(value * 100) / 100;
}

/**
 * Compute subtle sub-pixel / 1px target micro-jitter so repeated automated clicks
 * on the same element center do not produce identical `.0` / `.5` coordinates,
 * while staying within `[-1.25, +1.25]` px so tiny checkboxes/icons are never missed.
 *
 * @param {number} x
 * @param {number} y
 * @param {(min: number, max: number) => number} [randInt]
 */
export function computeSafeClickJitterPoint(x, y, randInt = defaultRandomInt) {
    const rawX = Number.isFinite(x) ? x : 0;
    const rawY = Number.isFinite(y) ? y : 0;
    // Pick non-zero tenths in [-125, +125] / 100 px
    let dx = randInt(-125, 125) / 100;
    let dy = randInt(-125, 125) / 100;
    if (dx === 0) dx = 0.35;
    if (dy === 0) dy = -0.35;
    return {
        x: roundCoord(Math.max(1, rawX + dx)),
        y: roundCoord(Math.max(1, rawY + dy)),
    };
}

/**
 * Pick a realistic randomized initial viewport cursor position for a new CDP session
 * so sessions never start from an identical hard-coded coordinate.
 *
 * @param {(min: number, max: number) => number} [randInt]
 */
export function pickInitialCursorPoint(randInt = defaultRandomInt) {
    return {
        x: randInt(220, 360),
        y: randInt(180, 280),
    };
}

/**
 * Sample a brief pointer settling delay (ms) when micro-adjusting onto a jittered click point.
 *
 * @param {(min: number, max: number) => number} [randInt]
 */
export function computeHumanPointerSettleMs(randInt = defaultRandomInt) {
    return randInt(6, 14);
}

/**
 * Sample a brief human visual-confirmation pause (ms) between cursor arrival
 * and mouse button press. Skips pause on double/triple clicks so OS multi-click
 * windows never expire, and skips when the caller already paused naturally.
 *
 * @param {{ clickCount?: number, elapsedSinceMoveMs?: number }} [options]
 * @param {(min: number, max: number) => number} [randInt]
 */
export function computeHumanPreClickPauseMs(
    options = {},
    randInt = defaultRandomInt,
) {
    const clickCount = Number(options.clickCount) || 1;
    if (clickCount >= 2) return 0;

    const elapsed = Number.isFinite(options.elapsedSinceMoveMs)
        ? Math.max(0, Number(options.elapsedSinceMoveMs))
        : 0;
    if (elapsed >= 24) return 0;

    const target = Math.round((randInt(18, 52) + randInt(18, 52)) / 2);
    return Math.max(0, target - Math.round(elapsed));
}

/**
 * Sample human mouse button press-to-release dwell duration (ms).
 * Uses shorter dwell on double/triple clicks so OS double-click thresholds always succeed.
 *
 * @param {{ clickCount?: number, elapsedMs?: number }} [options]
 * @param {(min: number, max: number) => number} [randInt]
 */
export function computeHumanClickDwellMs(
    options = {},
    randInt = defaultRandomInt,
) {
    const elapsed = Number.isFinite(options.elapsedMs)
        ? Math.max(0, Number(options.elapsedMs))
        : 0;
    if (elapsed >= 20) return 0;

    const clickCount = Number(options.clickCount) || 1;
    const target =
        clickCount >= 2
            ? randInt(18, 36)
            : Math.round((randInt(32, 78) + randInt(32, 78)) / 2);
    return Math.max(0, target - Math.round(elapsed));
}

/**
 * Generate a natural curved cubic-Bezier mouse approach trajectory from `(fromX, fromY)`
 * to `(toX, toY)` with Fitts's-Law ease-in-out timing, realistic 60-120Hz sampling density,
 * subtle mid-flight micro-tremor, and exact convergence on `(toX, toY)`.
 *
 * Returns an empty array if the cursor is already within 24px of the target.
 *
 * @param {{
 *   fromX: number,
 *   fromY: number,
 *   toX: number,
 *   toY: number,
 * }} input
 * @param {(min: number, max: number) => number} [randInt]
 * @returns {Array<{ x: number, y: number, delayBeforeMs: number }>}
 */
export function buildHumanMouseApproachSteps(
    input,
    randInt = defaultRandomInt,
) {
    const x0 = Number.isFinite(input.fromX) ? input.fromX : 0;
    const y0 = Number.isFinite(input.fromY) ? input.fromY : 0;
    const x3 = Number.isFinite(input.toX) ? input.toX : 0;
    const y3 = Number.isFinite(input.toY) ? input.toY : 0;

    const dx = x3 - x0;
    const dy = y3 - y0;
    const distance = Math.hypot(dx, dy);
    if (distance < 24) {
        return [];
    }

    const stepCount =
        distance < 100
            ? 5
            : distance < 260
              ? 8
              : distance < 520
                ? 11
                : distance < 850
                  ? 14
                  : 17;

    // Perpendicular slight arc offset (4%..11% of distance, capped at 46px)
    const nx = -dy / distance;
    const ny = dx / distance;
    const sign = randInt(0, 1) === 0 ? -1 : 1;
    const arcMag = Math.min(46, distance * (randInt(4, 11) / 100)) * sign;

    const x1 = x0 + dx * 0.28 + nx * arcMag;
    const y1 = y0 + dy * 0.28 + ny * arcMag;
    const x2 = x0 + dx * 0.74 + nx * (arcMag * 0.42);
    const y2 = y0 + dy * 0.74 + ny * (arcMag * 0.42);

    const steps = [];
    for (let i = 1; i <= stepCount; i += 1) {
        const linearT = i / stepCount;
        // Smoothstep ease-in-out curve: faster in middle, decelerating near target
        const t = linearT * linearT * (3 - 2 * linearT);
        const u = 1 - t;
        const bx =
            u * u * u * x0 +
            3 * u * u * t * x1 +
            3 * u * t * t * x2 +
            t * t * t * x3;
        const by =
            u * u * u * y0 +
            3 * u * u * t * y1 +
            3 * u * t * t * y2 +
            t * t * t * y3;

        const isFinal = i === stepCount;
        // Subtle mid-flight hand tremor (+/-0.4px), zeroed at exact target landing
        const tremor = isFinal ? 0 : randInt(-40, 40) / 100;
        const px = isFinal ? roundCoord(x3) : roundCoord(bx + nx * tremor);
        const py = isFinal ? roundCoord(y3) : roundCoord(by + ny * tremor);
        // Fitts's-Law terminal deceleration: slightly longer cadence on final 2 frames
        const delayBeforeMs =
            i >= stepCount - 1 ? randInt(10, 20) : randInt(8, 16);
        steps.push({ x: px, y: py, delayBeforeMs });
    }

    return steps;
}

/**
 * Split a single large instant `mouseWheel` jump into 3..4 decaying momentum wheel frames
 * whose `deltaX` and `deltaY` sum to the exact original scroll deltas.
 *
 * @param {{
 *   deltaX?: number,
 *   deltaY?: number,
 * }} input
 * @param {(min: number, max: number) => number} [randInt]
 * @returns {Array<{ deltaX: number, deltaY: number, delayBeforeMs: number }>}
 */
export function buildHumanWheelSteps(input, randInt = defaultRandomInt) {
    const totalX = Number.isFinite(input.deltaX) ? Number(input.deltaX) : 0;
    const totalY = Number.isFinite(input.deltaY) ? Number(input.deltaY) : 0;
    const mag = Math.hypot(totalX, totalY);

    if (mag < 100) {
        return [{ deltaX: totalX, deltaY: totalY, delayBeforeMs: 0 }];
    }

    const weights = mag >= 360 ? [0.38, 0.3, 0.2, 0.12] : [0.46, 0.34, 0.2];
    const steps = [];
    let usedX = 0;
    let usedY = 0;

    for (let i = 0; i < weights.length; i += 1) {
        const isLast = i === weights.length - 1;
        const dx = isLast ? totalX - usedX : Math.round(totalX * weights[i]);
        const dy = isLast ? totalY - usedY : Math.round(totalY * weights[i]);
        usedX += dx;
        usedY += dy;
        steps.push({
            deltaX: dx,
            deltaY: dy,
            delayBeforeMs: i === 0 ? 0 : randInt(12, 24),
        });
    }

    return steps;
}
