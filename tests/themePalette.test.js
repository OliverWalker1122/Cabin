import assert from 'node:assert/strict';
import test from 'node:test';
import { getNativeWindowColors } from '../electron/domain/themePalette.js';

test('Cabin has a dark native backdrop and light caption symbols in both display modes', () => {
    for (const dark of [false, true]) {
        for (const palette of ['cabin', 'blue', 'sage']) {
            const colors = getNativeWindowColors('win32', dark, palette);
            assert.equal(colors.backgroundColor, '#101f40');
            assert.equal(colors.titleBarOverlay.symbolColor, '#f2f7fa');
        }
    }
    assert.equal(getNativeWindowColors('darwin', false, 'cabin').backgroundColor, '#101f40');
    assert.equal(getNativeWindowColors('linux', false, 'cabin').backgroundColor, '#101f40');
});

test('native neutral colors follow display mode and Windows contrast themes take precedence', () => {
    assert.equal(getNativeWindowColors('win32', false, 'neutral').titleBarOverlay.symbolColor, '#1b1b1b');
    assert.equal(getNativeWindowColors('win32', true, 'neutral').titleBarOverlay.symbolColor, '#e8e8e8');
    assert.equal(getNativeWindowColors('darwin', false, 'neutral').backgroundColor, '#00000000');
    assert.equal(getNativeWindowColors('linux', false, 'neutral').backgroundColor, '#f3f3f3');
    const system = { background: '#012345', foreground: '#fedcba' };
    const native = getNativeWindowColors('win32', false, 'cabin', system);
    assert.equal(native.backgroundColor, system.background);
    assert.equal(native.titleBarOverlay.symbolColor, system.foreground);
});
