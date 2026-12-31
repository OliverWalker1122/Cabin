import assert from 'node:assert/strict';
import test from 'node:test';
import { getNativeWindowColors, normalizeThemePalette } from '../electron/domain/themePalette.js';

test('Pro Blue is opt-in and leaves existing palette preferences intact', () => {
    assert.equal(normalizeThemePalette('professional'), 'professional');
    assert.equal(normalizeThemePalette('neutral'), 'neutral');
    assert.equal(normalizeThemePalette('blue'), 'cabin');
    assert.equal(normalizeThemePalette('sage'), 'cabin');
    assert.equal(normalizeThemePalette('unknown'), undefined);
    for (const platform of ['win32', 'darwin', 'linux']) {
        for (const dark of [true, false]) {
            const colors = getNativeWindowColors(platform, dark, 'professional');
            assert.equal(colors.backgroundColor, dark ? '#0e182b' : '#ffffff');
            assert.equal(colors.titleBarOverlay.symbolColor, dark ? '#eef4ff' : '#142747');
        }
    }
});

test('Cabin follows the warm and dark surfaces in native window chrome, including legacy palettes', () => {
    for (const dark of [false, true]) {
        for (const palette of [undefined, 'cabin', 'blue', 'sage']) {
            const colors = getNativeWindowColors('win32', dark, palette);
            assert.equal(colors.backgroundColor, dark ? '#0f2122' : '#fafaf4');
            assert.equal(colors.titleBarOverlay.symbolColor, dark ? '#eff9f1' : '#0f3034');
            assert.equal(colors.titleBarOverlay.height, 40);
        }
    }
    assert.equal(getNativeWindowColors('darwin', false, 'cabin').backgroundColor, '#fafaf4');
    assert.equal(getNativeWindowColors('linux', false, 'cabin').backgroundColor, '#fafaf4');
});

test('native neutral colors follow display mode and Windows contrast themes take precedence', () => {
    assert.equal(
        getNativeWindowColors('win32', false, 'neutral').titleBarOverlay.symbolColor,
        '#1b1b1b',
    );
    assert.equal(
        getNativeWindowColors('win32', true, 'neutral').titleBarOverlay.symbolColor,
        '#e8e8e8',
    );
    assert.equal(getNativeWindowColors('darwin', false, 'neutral').backgroundColor, '#00000000');
    assert.equal(getNativeWindowColors('linux', false, 'neutral').backgroundColor, '#f3f3f3');
    const system = { background: '#012345', foreground: '#fedcba' };
    for (const palette of ['cabin', 'professional', 'neutral']) {
        const native = getNativeWindowColors('win32', false, palette, system);
        assert.equal(native.backgroundColor, system.background);
        assert.equal(native.titleBarOverlay.symbolColor, system.foreground);
    }
});
