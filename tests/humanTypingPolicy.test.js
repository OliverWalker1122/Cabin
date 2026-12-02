import test from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_HUMAN_TYPING_LENGTH,
    buildHumanTypingPlan,
    computeCdpKeyPacingDelayMs,
    normalizeHumanTypingOptions,
    resolveUsKeyboardKeySpec,
    segmentTextToGraphemes,
} from '../electron/domain/humanTypingPolicy.js';

test('segmentTextToGraphemes normalizes CRLF and preserves surrogate-pair and ZWJ graphemes', () => {
    const items = segmentTextToGraphemes('A\r\n中\r🚀👨‍💻');
    assert.deepEqual(items, ['A', '\n', '中', '\n', '🚀', '👨‍💻']);
    assert.deepEqual(segmentTextToGraphemes(''), []);
});

test('resolveUsKeyboardKeySpec maps ASCII keys, Shift symbols, Tab/Enter, and IME graphemes', () => {
    const lowerA = resolveUsKeyboardKeySpec('a');
    assert.deepEqual(lowerA, {
        kind: 'key',
        code: 'KeyA',
        key: 'a',
        text: 'a',
        unmodified: 'a',
        keyCode: 65,
        shift: false,
    });

    const upperA = resolveUsKeyboardKeySpec('A');
    assert.deepEqual(upperA, {
        kind: 'key',
        code: 'KeyA',
        key: 'A',
        text: 'A',
        unmodified: 'a',
        keyCode: 65,
        shift: true,
    });

    const atSign = resolveUsKeyboardKeySpec('@');
    assert.deepEqual(atSign, {
        kind: 'key',
        code: 'Digit2',
        key: '@',
        text: '@',
        unmodified: '2',
        keyCode: 50,
        shift: true,
    });

    const tabKey = resolveUsKeyboardKeySpec('\t');
    assert.equal(tabKey.kind, 'control-key');
    assert.equal(tabKey.code, 'Tab');
    assert.equal(tabKey.keyCode, 9);

    const enterKey = resolveUsKeyboardKeySpec('\n');
    assert.equal(enterKey.kind, 'control-key');
    assert.equal(enterKey.code, 'Enter');
    assert.equal(enterKey.keyCode, 13);

    const cjk = resolveUsKeyboardKeySpec('汉');
    assert.deepEqual(cjk, {
        kind: 'insert-text',
        text: '汉',
    });
});

test('normalizeHumanTypingOptions validates bounds without echoing sensitive input text', () => {
    assert.throws(() => normalizeHumanTypingOptions(null), /参数无效/);
    assert.throws(() => normalizeHumanTypingOptions({ text: '' }), /请输入/);

    const fakeSecret = 'SYNTHETIC_SECRET_TOKEN_' + 'x'.repeat(MAX_HUMAN_TYPING_LENGTH);
    try {
        normalizeHumanTypingOptions({ text: fakeSecret });
        assert.fail('Should reject oversized input');
    } catch (err) {
        assert.equal(err instanceof Error && err.message.includes('SYNTHETIC_SECRET_TOKEN_'), false);
    }

    const normalized = normalizeHumanTypingOptions({
        text: 'Hello',
        speed: 'careful',
        startDelaySeconds: 99,
        pressEnterAfter: 1,
    });
    assert.equal(normalized.speed, 'careful');
    assert.equal(normalized.startDelayMs, 10000);
    assert.equal(normalized.pressEnterAfter, true);
});

test('buildHumanTypingPlan schedules realistic dwell, punctuation pauses, and optional trailing Enter', () => {
    const plan = buildHumanTypingPlan(
        {
            text: 'a.B汉',
            speed: 'normal',
            startDelaySeconds: 2,
            pressEnterAfter: true,
        },
        (min) => min + 5,
    );

    assert.equal(plan.characterCount, 4);
    assert.equal(plan.steps.length, 5);
    assert.equal(plan.startDelayMs, 2000);

    // Step 0 ('a'): zero initial delay before first keystroke, positive dwell
    assert.equal(plan.steps[0].delayBeforeMs, 0);
    assert.ok(plan.steps[0].dwellMs > 0);

    // Step 1 ('.'): standard flight delay
    const normalFlight = plan.steps[1].delayBeforeMs;
    assert.ok(normalFlight >= 38);

    // Step 2 ('B'): follows punctuation '.' AND toggles Shift -> extra pause applied
    assert.ok(plan.steps[2].delayBeforeMs > normalFlight + 90);

    // Step 3 ('汉'): IME insert-text has zero physical key dwell
    assert.equal(plan.steps[3].spec.kind, 'insert-text');
    assert.equal(plan.steps[3].dwellMs, 0);

    // Step 4 (trailing Enter)
    assert.equal(plan.steps[4].spec.kind, 'control-key');
    assert.equal(plan.steps[4].spec.code, 'Enter');
    assert.ok(plan.estimatedDurationMs > 2000);
});

test('computeCdpKeyPacingDelayMs keeps short fields at natural normal cadence while keeping 47-char and 99-char fills within timeout budget', () => {
    const midRand = (min, max) => Math.round((min + max) / 2);

    const simulateBurst = (text) => {
        let totalMs = 0;
        let lastWasPause = false;
        let minDwell = Infinity;
        let minFlight = Infinity;
        for (let i = 0; i < text.length; i += 1) {
            if (i > 0) {
                const flight = computeCdpKeyPacingDelayMs(
                    {
                        phase: 'flight',
                        elapsedMs: 1,
                        streakCount: i,
                        burstElapsedMs: totalMs,
                        afterPauseBoundary: lastWasPause,
                        speed: 'normal',
                    },
                    midRand,
                );
                minFlight = Math.min(minFlight, flight);
                totalMs += flight;
            }
            const dwell = computeCdpKeyPacingDelayMs(
                {
                    phase: 'dwell',
                    elapsedMs: 1,
                    streakCount: i,
                    burstElapsedMs: totalMs,
                    speed: 'normal',
                },
                midRand,
            );
            minDwell = Math.min(minDwell, dwell);
            totalMs += dwell;
            lastWasPause = ['.', ',', '@', ':'].includes(text[i]);
        }
        return { totalMs, minDwell, minFlight };
    };

    // 15-char normal field (name / password / phone) must stay at unhurried normal human speed
    const short15 = simulateBurst('SyntheticUser15');
    assert.ok(
        short15.totalMs >= 1500 && short15.totalMs <= 2400,
        `15-char burst should stay in natural normal range (1500..2400ms), got ${short15.totalMs}ms`,
    );
    assert.ok(short15.minDwell >= 40, `Short field should keep full normal dwell, got ${short15.minDwell}ms`);

    // 47-char address with punctuation: chrome-devtools-mcp fill timeout is 5000 + 47*10 = 5470ms
    const addr47 = simulateBurst('1234.Example,Street@District:Building,Suite0047');
    assert.ok(
        addr47.totalMs >= 2800 && addr47.totalMs < 4600,
        `47-char burst should feel human yet stay well below 5470ms timeout, got ${addr47.totalMs}ms`,
    );
    assert.ok(addr47.minDwell >= 9, `Expected positive human dwell, got ${addr47.minDwell}ms`);
    assert.ok(addr47.minFlight >= 10, `Expected positive human flight, got ${addr47.minFlight}ms`);

    // 99-char long field: chrome-devtools-mcp fill timeout is 5000 + 99*10 = 5990ms
    const long99 = simulateBurst('user.name.synthetic.address,part.two.long.payload:'.repeat(2).slice(0, 99));
    assert.ok(
        long99.totalMs < 5200,
        `99-char burst should stay well below 5990ms timeout, got ${long99.totalMs}ms`,
    );
    assert.ok(long99.minDwell >= 9);
    assert.ok(long99.minFlight >= 10);
});
