/** Read both current preferences and earlier desktop palette names. */
export function normalizeThemePalette(value) {
    if (value === 'neutral' || value === 'professional') return value;
    if (value === 'cabin' || value === 'blue' || value === 'sage') return 'cabin';
    return undefined;
}

/** Match the renderer shell before its first paint and when the appearance changes. */
export function getNativeWindowColors(platform, isDark, palette, forcedColors) {
    const name = normalizeThemePalette(palette) ?? 'cabin';
    const native = {
        cabin: isDark ? ['#0f2122', '#eff9f1'] : ['#fafaf4', '#0f3034'],
        professional: isDark ? ['#0e182b', '#eef4ff'] : ['#ffffff', '#142747'],
        neutral: [
            platform === 'linux' ? (isDark ? '#181818' : '#f3f3f3') : '#00000000',
            isDark ? '#e8e8e8' : '#1b1b1b',
        ],
    };
    const [backgroundColor, symbolColor] = native[name];

    return {
        backgroundColor: forcedColors?.background ?? backgroundColor,
        titleBarOverlay: {
            color: '#00000000',
            symbolColor: forcedColors?.foreground ?? symbolColor,
            height: 40,
        },
    };
}
