import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { openTestBrowser } from './guarded-test-browser.mjs';

const { values } = parseArgs({ options: {
    slot: { type: 'string', default: '1' },
    repeat: { type: 'string', default: '1' },
} });
if (!/^[12]$/.test(values.slot) || !/^[123]$/.test(values.repeat)) {
    throw new Error('Expected --slot=1|2 and --repeat=1|2|3');
}
for (let run = 1; run <= Number(values.repeat); run++) {
    const { browser, close } = await openTestBrowser(Number(values.slot));
    try {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        const page = await context.newPage();
        await page.setContent('<button onclick="this.textContent=42">Run</button>');
        await page.getByRole('button').click({ timeout: 5000 });
        assert.equal(await page.textContent('button'), '42');
        await context.close();
        console.log(`[probe] ${process.platform} Chrome ${browser.version()} slot=${values.slot} run=${run} passed`);
    } finally {
        await close();
    }
}
