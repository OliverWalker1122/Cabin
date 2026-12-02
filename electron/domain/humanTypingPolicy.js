import crypto from 'node:crypto';

export const MAX_HUMAN_TYPING_LENGTH = 8000;

export const HUMAN_TYPING_SPEED_PROFILES = {
    careful: {
        minFlightMs: 75,
        maxFlightMs: 185,
        minDwellMs: 38,
        maxDwellMs: 92,
        punctuationPauseMinMs: 140,
        punctuationPauseMaxMs: 320,
    },
    normal: {
        minFlightMs: 38,
        maxFlightMs: 118,
        minDwellMs: 26,
        maxDwellMs: 68,
        punctuationPauseMinMs: 90,
        punctuationPauseMaxMs: 220,
    },
    fast: {
        minFlightMs: 16,
        maxFlightMs: 54,
        minDwellMs: 14,
        maxDwellMs: 38,
        punctuationPauseMinMs: 45,
        punctuationPauseMaxMs: 110,
    },
};

/**
 * US QWERTY physical key mapping for printable ASCII characters (0x20..0x7E).
 * Maps each character to `{ code, key, unmodified, keyCode, shift }`.
 */
const US_PRINTABLE_KEY_MAP = new Map([
    [' ', { code: 'Space', key: ' ', unmodified: ' ', keyCode: 32, shift: false }],
    ['!', { code: 'Digit1', key: '!', unmodified: '1', keyCode: 49, shift: true }],
    ['"', { code: 'Quote', key: '"', unmodified: "'", keyCode: 222, shift: true }],
    ['#', { code: 'Digit3', key: '#', unmodified: '3', keyCode: 51, shift: true }],
    ['$', { code: 'Digit4', key: '$', unmodified: '4', keyCode: 52, shift: true }],
    ['%', { code: 'Digit5', key: '%', unmodified: '5', keyCode: 53, shift: true }],
    ['&', { code: 'Digit7', key: '&', unmodified: '7', keyCode: 55, shift: true }],
    ["'", { code: 'Quote', key: "'", unmodified: "'", keyCode: 222, shift: false }],
    ['(', { code: 'Digit9', key: '(', unmodified: '9', keyCode: 57, shift: true }],
    [')', { code: 'Digit0', key: ')', unmodified: '0', keyCode: 48, shift: true }],
    ['*', { code: 'Digit8', key: '*', unmodified: '8', keyCode: 56, shift: true }],
    ['+', { code: 'Equal', key: '+', unmodified: '=', keyCode: 187, shift: true }],
    [',', { code: 'Comma', key: ',', unmodified: ',', keyCode: 188, shift: false }],
    ['-', { code: 'Minus', key: '-', unmodified: '-', keyCode: 189, shift: false }],
    ['.', { code: 'Period', key: '.', unmodified: '.', keyCode: 190, shift: false }],
    ['/', { code: 'Slash', key: '/', unmodified: '/', keyCode: 191, shift: false }],
    [':', { code: 'Semicolon', key: ':', unmodified: ';', keyCode: 186, shift: true }],
    [';', { code: 'Semicolon', key: ';', unmodified: ';', keyCode: 186, shift: false }],
    ['<', { code: 'Comma', key: '<', unmodified: ',', keyCode: 188, shift: true }],
    ['=', { code: 'Equal', key: '=', unmodified: '=', keyCode: 187, shift: false }],
    ['>', { code: 'Period', key: '>', unmodified: '.', keyCode: 190, shift: true }],
    ['?', { code: 'Slash', key: '?', unmodified: '/', keyCode: 191, shift: true }],
    ['@', { code: 'Digit2', key: '@', unmodified: '2', keyCode: 50, shift: true }],
    ['[', { code: 'BracketLeft', key: '[', unmodified: '[', keyCode: 219, shift: false }],
    ['\\', { code: 'Backslash', key: '\\', unmodified: '\\', keyCode: 220, shift: false }],
    [']', { code: 'BracketRight', key: ']', unmodified: ']', keyCode: 221, shift: false }],
    ['^', { code: 'Digit6', key: '^', unmodified: '6', keyCode: 54, shift: true }],
    ['_', { code: 'Minus', key: '_', unmodified: '-', keyCode: 189, shift: true }],
    ['`', { code: 'Backquote', key: '`', unmodified: '`', keyCode: 192, shift: false }],
    ['{', { code: 'BracketLeft', key: '{', unmodified: '[', keyCode: 219, shift: true }],
    ['|', { code: 'Backslash', key: '|', unmodified: '\\', keyCode: 220, shift: true }],
    ['}', { code: 'BracketRight', key: '}', unmodified: ']', keyCode: 221, shift: true }],
    ['~', { code: 'Backquote', key: '~', unmodified: '`', keyCode: 192, shift: true }],
]);

for (let digit = 0; digit <= 9; digit += 1) {
    const ch = String(digit);
    US_PRINTABLE_KEY_MAP.set(ch, {
        code: `Digit${ch}`,
        key: ch,
        unmodified: ch,
        keyCode: 48 + digit,
        shift: false,
    });
}

for (let idx = 0; idx < 26; idx += 1) {
    const upper = String.fromCharCode(65 + idx);
    const lower = String.fromCharCode(97 + idx);
    const code = `Key${upper}`;
    const keyCode = 65 + idx;
    US_PRINTABLE_KEY_MAP.set(lower, {
        code,
        key: lower,
        unmodified: lower,
        keyCode,
        shift: false,
    });
    US_PRINTABLE_KEY_MAP.set(upper, {
        code,
        key: upper,
        unmodified: lower,
        keyCode,
        shift: true,
    });
}

const PAUSE_BOUNDARY_CHARS = new Set([
    '.',
    ',',
    ';',
    ':',
    '!',
    '?',
    '@',
    '\n',
    '\t',
    '。',
    '，',
    '；',
    '：',
    '！',
    '？',
]);

function defaultRandomInt(minInclusive, maxInclusive) {
    if (maxInclusive <= minInclusive) return minInclusive;
    return crypto.randomInt(minInclusive, maxInclusive + 1);
}

/**
 * Split input text into user-perceived grapheme clusters safely (handles surrogate pairs / ZWJ emojis),
 * normalizing CRLF (`\r\n`) and lone CR (`\r`) to `\n`.
 *
 * @param {string} rawText
 * @returns {string[]}
 */
export function segmentTextToGraphemes(rawText) {
    if (typeof rawText !== 'string' || rawText.length === 0) {
        return [];
    }
    const normalized = rawText.replace(/\r\n?/g, '\n');
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
        const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
        const out = [];
        for (const entry of segmenter.segment(normalized)) {
            out.push(entry.segment);
        }
        return out;
    }
    return Array.from(normalized);
}

/**
 * Resolve a single character or grapheme into a US physical key descriptor or IME text insertion.
 *
 * @param {string} grapheme
 */
export function resolveUsKeyboardKeySpec(grapheme) {
    if (grapheme === '\n') {
        return {
            kind: /** @type {'control-key'} */ ('control-key'),
            code: 'Enter',
            key: 'Enter',
            text: '\r',
            unmodified: '\r',
            keyCode: 13,
            shift: false,
        };
    }
    if (grapheme === '\t') {
        return {
            kind: /** @type {'control-key'} */ ('control-key'),
            code: 'Tab',
            key: 'Tab',
            text: '',
            unmodified: '',
            keyCode: 9,
            shift: false,
        };
    }
    const mapped = US_PRINTABLE_KEY_MAP.get(grapheme);
    if (mapped) {
        return {
            kind: /** @type {'key'} */ ('key'),
            code: mapped.code,
            key: mapped.key,
            text: grapheme,
            unmodified: mapped.unmodified,
            keyCode: mapped.keyCode,
            shift: mapped.shift,
        };
    }
    return {
        kind: /** @type {'insert-text'} */ ('insert-text'),
        text: grapheme,
    };
}

/**
 * Validate and normalize options for extensionless CDP human typing.
 * Never embeds user text in error messages to avoid leaking secrets into logs.
 *
 * @param {unknown} raw
 */
export function normalizeHumanTypingOptions(raw) {
    if (!raw || typeof raw !== 'object') {
        throw new Error('拟人输入参数无效');
    }
    const input = /** @type {Record<string, unknown>} */ (raw);
    if (typeof input.text !== 'string' || input.text.length === 0) {
        throw new Error('请输入要发送的文本内容');
    }
    if (input.text.length > MAX_HUMAN_TYPING_LENGTH) {
        throw new Error(`单次拟人输入长度不能超过 ${MAX_HUMAN_TYPING_LENGTH} 个字符`);
    }

    const speed =
        input.speed === 'careful' || input.speed === 'fast' || input.speed === 'normal'
            ? input.speed
            : 'normal';
    const startDelaySecondsRaw =
        input.startDelaySeconds === undefined ? 0 : Number(input.startDelaySeconds);
    const startDelaySeconds =
        Number.isFinite(startDelaySecondsRaw) && startDelaySecondsRaw >= 0
            ? Math.min(10, Math.round(startDelaySecondsRaw))
            : 0;
    const pressEnterAfter = Boolean(input.pressEnterAfter);

    return {
        text: input.text,
        speed,
        startDelayMs: startDelaySeconds * 1000,
        pressEnterAfter,
    };
}

/**
 * Build a deterministic-structure human typing execution plan with randomized dwell & flight timings
 * (zero Clipboard `paste` events, 100% native CDP `Input` events).
 *
 * @param {unknown} rawOptions
 * @param {(min: number, max: number) => number} [randInt]
 */
export function buildHumanTypingPlan(rawOptions, randInt = defaultRandomInt) {
    const options = normalizeHumanTypingOptions(rawOptions);
    const profile = HUMAN_TYPING_SPEED_PROFILES[options.speed];
    const graphemes = segmentTextToGraphemes(options.text);
    if (options.pressEnterAfter) {
        graphemes.push('\n');
    }

    const steps = [];
    let prevShift = false;

    for (let i = 0; i < graphemes.length; i += 1) {
        const g = graphemes[i];
        const spec = resolveUsKeyboardKeySpec(g);

        // Two-sample averaged jitter gives a bell-shaped human cadence rather than flat uniform noise
        const baseFlight = Math.round(
            (randInt(profile.minFlightMs, profile.maxFlightMs) +
                randInt(profile.minFlightMs, profile.maxFlightMs)) /
                2,
        );
        const prevChar = i > 0 ? graphemes[i - 1] : '';
        const boundaryPause =
            i > 0 && PAUSE_BOUNDARY_CHARS.has(prevChar)
                ? randInt(
                      profile.punctuationPauseMinMs,
                      profile.punctuationPauseMaxMs,
                  )
                : 0;
        const shiftTransitionMs =
            spec.kind !== 'insert-text' && Boolean(spec.shift) !== prevShift && i > 0
                ? randInt(12, 34)
                : 0;

        const delayBeforeMs = i === 0 ? 0 : baseFlight + boundaryPause + shiftTransitionMs;
        const dwellMs =
            spec.kind === 'insert-text'
                ? 0
                : randInt(profile.minDwellMs, profile.maxDwellMs);

        prevShift = spec.kind !== 'insert-text' ? Boolean(spec.shift) : false;

        steps.push({
            spec,
            delayBeforeMs,
            dwellMs,
        });
    }

    const estimatedDurationMs =
        options.startDelayMs +
        steps.reduce((acc, s) => acc + s.delayBeforeMs + s.dwellMs, 0);

    return {
        speed: options.speed,
        startDelayMs: options.startDelayMs,
        pressEnterAfter: options.pressEnterAfter,
        characterCount: options.pressEnterAfter
            ? Math.max(0, graphemes.length - 1)
            : graphemes.length,
        steps,
        estimatedDurationMs,
    };
}

/**
 * Check whether a character or key name triggers a natural human boundary pause.
 *
 * @param {string} ch
 * @returns {boolean}
 */
export function isPauseBoundaryChar(ch) {
    if (ch === 'Enter' || ch === '\r') return true;
    if (ch === 'Tab') return true;
    return PAUSE_BOUNDARY_CHARS.has(ch);
}

/**
 * Build an adaptive CDP human typing plan for Guarded CDP `Input.insertText` interception,
 * automatically scaling cadence if needed so long single-field fills never exceed client action timeouts
 * (e.g. `@playwright/mcp` 5000ms default timeout).
 *
 * @param {{ text: string, speed?: 'careful' | 'normal' | 'fast', maxBudgetMs?: number }} input
 * @param {(min: number, max: number) => number} [randInt]
 */
export function buildAdaptiveCdpTypingPlan(input, randInt = defaultRandomInt) {
    const requestedSpeed =
        input.speed === 'careful' || input.speed === 'fast' || input.speed === 'normal'
            ? input.speed
            : 'normal';
    const maxBudgetMs =
        Number.isFinite(input.maxBudgetMs) && Number(input.maxBudgetMs) >= 400
            ? Math.round(Number(input.maxBudgetMs))
            : 3000;

    let plan = buildHumanTypingPlan(
        { text: input.text, speed: requestedSpeed, startDelaySeconds: 0, pressEnterAfter: false },
        randInt,
    );

    if (plan.estimatedDurationMs > maxBudgetMs && requestedSpeed !== 'fast') {
        plan = buildHumanTypingPlan(
            { text: input.text, speed: 'fast', startDelaySeconds: 0, pressEnterAfter: false },
            randInt,
        );
    }

    if (plan.estimatedDurationMs > maxBudgetMs && plan.estimatedDurationMs > 0) {
        const ratio = maxBudgetMs / plan.estimatedDurationMs;
        const scaledSteps = plan.steps.map((step, index) => {
            const delayBeforeMs =
                index === 0 ? 0 : Math.max(6, Math.round(step.delayBeforeMs * ratio));
            const dwellMs =
                step.spec.kind === 'insert-text'
                    ? 0
                    : Math.max(5, Math.round(step.dwellMs * ratio));
            return {
                spec: step.spec,
                delayBeforeMs,
                dwellMs,
            };
        });
        const estimatedDurationMs = scaledSteps.reduce(
            (acc, s) => acc + s.delayBeforeMs + s.dwellMs,
            0,
        );
        return {
            ...plan,
            steps: scaledSteps,
            estimatedDurationMs,
        };
    }

    return plan;
}

/**
 * Compute adaptive Dwell or Flight delay (ms) when shaping zero-delay rapid-fire `Input.dispatchKeyEvent`
 * or single-character `Input.insertText` streams (such as `chrome-devtools-mcp` Puppeteer `fill()`/`type_text`
 * or Playwright `pressSequentially` with `delay: 0`).
 *
 * Uses both character streak and elapsed burst budget so 40..99-char Puppeteer `fill()` calls stay
 * comfortably inside `chrome-devtools-mcp`'s `5000 + 10*len` ms action timeout while preserving
 * non-zero natural human dwell & flight variance on every keystroke.
 *
 * Returns `0` when the caller already paced the event naturally (`elapsedMs >= threshold`).
 *
 * @param {{
 *   phase: 'dwell' | 'flight',
 *   elapsedMs: number,
 *   streakCount?: number,
 *   burstElapsedMs?: number,
 *   maxBurstBudgetMs?: number,
 *   afterPauseBoundary?: boolean,
 *   speed?: 'careful' | 'normal' | 'fast',
 * }} params
 * @param {(min: number, max: number) => number} [randInt]
 * @returns {number}
 */
export function computeCdpKeyPacingDelayMs(params, randInt = defaultRandomInt) {
    if (params.elapsedMs === Infinity) return 0;
    const elapsed = Number.isFinite(params.elapsedMs) ? Math.max(0, params.elapsedMs) : 0;
    const streak = Number.isFinite(params.streakCount) ? Math.max(0, params.streakCount) : 0;
    const burstElapsed = Number.isFinite(params.burstElapsedMs)
        ? Math.max(0, params.burstElapsedMs)
        : 0;
    const maxBudget =
        Number.isFinite(params.maxBurstBudgetMs) && Number(params.maxBurstBudgetMs) >= 800
            ? Number(params.maxBurstBudgetMs)
            : 4600;

    const baseSpeed =
        params.speed === 'careful' || params.speed === 'fast' || params.speed === 'normal'
            ? params.speed
            : 'normal';

    // Three-tier natural pacing for single-field streams:
    //  1) Normal human cadence for typical short/medium fields (0..17 chars & < 2100ms)
    //  2) Skilled touch-typing cadence for medium-long fields (18+ chars or >= 2100ms)
    //  3) Adaptive timeout-guard compression only for very long single fields (>= 3200ms)
    const inDeepBudgetGuard = burstElapsed >= Math.max(3600, maxBudget * 0.82);
    const inBudgetGuard = inDeepBudgetGuard || burstElapsed >= Math.max(3100, maxBudget * 0.68);
    const shouldAccelerate =
        inBudgetGuard || burstElapsed >= 2100 || streak >= 18;
    const effectiveSpeed =
        shouldAccelerate && baseSpeed !== 'fast' ? 'fast' : baseSpeed;
    const profile = HUMAN_TYPING_SPEED_PROFILES[effectiveSpeed];

    if (params.phase === 'dwell') {
        if (elapsed >= 18) return 0;
        const targetDwell = inDeepBudgetGuard
            ? randInt(9, 15)
            : inBudgetGuard
              ? randInt(12, 20)
              : shouldAccelerate && baseSpeed !== 'fast'
                ? randInt(18, 38)
                : randInt(profile.minDwellMs, profile.maxDwellMs);
        return Math.max(0, targetDwell - Math.round(elapsed));
    }

    // phase === 'flight'
    if (elapsed >= 25) return 0;
    if (inDeepBudgetGuard) {
        const compactFlight = randInt(9, 16);
        const compactPause = params.afterPauseBoundary ? randInt(8, 16) : 0;
        return Math.max(0, compactFlight + compactPause - Math.round(elapsed));
    }
    if (inBudgetGuard) {
        const guardFlight = randInt(13, 22);
        const guardPause = params.afterPauseBoundary ? randInt(14, 28) : 0;
        return Math.max(0, guardFlight + guardPause - Math.round(elapsed));
    }
    const baseFlight = Math.round(
        (randInt(profile.minFlightMs, profile.maxFlightMs) +
            randInt(profile.minFlightMs, profile.maxFlightMs)) /
            2,
    );
    const pauseExtra = params.afterPauseBoundary
        ? shouldAccelerate
            ? randInt(
                  Math.round(profile.punctuationPauseMinMs * 0.7),
                  Math.round(profile.punctuationPauseMaxMs * 0.7),
              )
            : randInt(profile.punctuationPauseMinMs, profile.punctuationPauseMaxMs)
        : 0;
    return Math.max(0, baseFlight + pauseExtra - Math.round(elapsed));
}
