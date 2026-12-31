import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { openTestBrowser } from './guarded-test-browser.mjs';
import { verifyLiveWorkbench, verifyMinimizedPreview } from './verify-live-workbench.mjs';
import { verifyWorkbenchUi } from './verify-workbench-ui.mjs';

const { values } = parseArgs({
    options: {
        slot: { type: 'string', default: '1' },
        repeat: { type: 'string', default: '1' },
        preview: { type: 'boolean', default: false },
        'preview-minimized': { type: 'boolean', default: false },
        'cursor-window': { type: 'boolean', default: false },
        'cursor-desktop': { type: 'boolean', default: false },
        'legacy-fixture': { type: 'string' },
        'workbench-ui': { type: 'boolean', default: false },
        screenshots: { type: 'boolean', default: false },
        hidpi: { type: 'boolean', default: false },
    },
});
if (!/^[12]$/.test(values.slot) || !/^[123]$/.test(values.repeat)) {
    throw new Error('Expected --slot=1|2 and --repeat=1|2|3');
}
const foreground = values['cursor-window'] || values['cursor-desktop'];
if (foreground && process.platform !== 'win32')
    throw new Error('Native cursor probe requires Windows');
// Repeated interactions only need a fresh context. Reuse the supervised
// process and its fixed diagnostic slot across the entire probe.
const minimized = values['preview-minimized'] || foreground;
const { browser, debugPort, pid, close } = await openTestBrowser(Number(values.slot), {
    minimized,
    legacyFixture: values['legacy-fixture'],
});
try {
    for (let run = 1; run <= Number(values.repeat); run++) {
        if (!foreground || values.preview || values['workbench-ui']) {
            const context = await browser.newContext({
                serviceWorkers: 'block',
                deviceScaleFactor: values.hidpi ? 2 : 1,
            });
            try {
                const page = await context.newPage();
                await page.setContent('<button onclick="this.textContent=42">Run</button>');
                await page.getByRole('button').click({ timeout: 5000 });
                assert.equal(await page.textContent('button'), '42');
                if (values.preview) await verifyLiveWorkbench({ page, context, debugPort });
                if (values['workbench-ui']) await verifyWorkbenchUi(page, values.screenshots);
            } finally {
                await context.close();
            }
        }
        if (minimized) {
            await verifyMinimizedPreview({
                browser,
                debugPort,
                pid,
                foreground,
                foregroundOnly: !values['preview-minimized'],
                desktop: values['cursor-desktop'],
            });
        }
        console.log(
            `[probe] ${process.platform} Chrome ${browser.version()} slot=${values.slot} run=${run} passed`,
        );
    }
} finally {
    await close();
}
