import {
    createDarkTheme,
    createLightTheme,
    type BrandVariants,
    type Theme,
} from '@fluentui/react-components';

import type { ThemePalette } from '../types';

const monochrome: BrandVariants = {
    10: '#111111', 20: '#1c1c1c', 30: '#252525', 40: '#2a2a2a',
    50: '#303030', 60: '#373737', 70: '#404040', 80: '#484848',
    90: '#626262', 100: '#787878', 110: '#959595', 120: '#b8b8b8',
    130: '#cecece', 140: '#dedede', 150: '#ececec', 160: '#f5f5f5',
};

const cabin: BrandVariants = {
    10: '#101f40', 20: '#132747', 30: '#162e4e', 40: '#183454',
    50: '#1b395c', 60: '#1e3e64', 70: '#21426b', 80: '#234671',
    90: '#355a85', 100: '#537b9f', 110: '#8dc7dd', 120: '#71d6e3',
    130: '#acdbe9', 140: '#bfebf0', 150: '#dbeef3', 160: '#f2f7fa',
};

const brands = { neutral: monochrome, cabin };
export const paletteNames = {
    neutral: ['黑白灰', 'Monochrome'],
    cabin: ['Cabin', 'Cabin'],
} as const;

const sharedBase: Partial<Theme> = {
    fontFamilyBase: 'var(--mc-font-ui)',
    fontFamilyMonospace:
        "'JetBrains Mono', 'Cascadia Mono', 'Cascadia Code', 'SFMono-Regular', 'Consolas', monospace",
    fontFamilyNumeric: 'var(--mc-font-ui)',
    fontSizeBase200: 'var(--mc-font-size-meta)',
    lineHeightBase200: '18px',
    borderRadiusMedium: '8px',
    borderRadiusLarge: '12px',
    borderRadiusXLarge: '16px',
};

const lightBase: Partial<Theme> = {
    colorNeutralBackground1: '#ffffff',
    colorNeutralBackground1Hover: '#f7f7f7',
    colorNeutralBackground1Pressed: '#e9e9e9',
    colorNeutralBackground2: '#fafafa',
    colorNeutralBackground3: '#f2f2f2',
    colorNeutralBackground4: '#e9e9e9',
    colorNeutralForeground1: '#202020',
    colorNeutralForeground2: '#464646',
    colorNeutralForeground3: '#585858',
    colorNeutralStroke1: '#d4d4d4',
    colorNeutralStroke2: '#e5e5e5',
    colorSubtleBackgroundHover: '#eeeeee',
    colorSubtleBackgroundPressed: '#e4e4e4',
    colorPaletteGreenForeground1: '#107454',
    colorPaletteMarigoldForeground2: '#80561e',
};

const darkBase: Partial<Theme> = {
    colorNeutralBackground1: '#252525',
    colorNeutralBackground2: '#222222',
    colorNeutralBackground3: '#2d2d2d',
    colorNeutralBackground4: '#363636',
    colorNeutralBackground1Hover: '#303030',
    colorNeutralBackground1Pressed: '#393939',
    colorNeutralForeground1: '#f4f4f4',
    colorNeutralForeground2: '#cecece',
    colorNeutralForeground3: '#b5b5b5',
    colorNeutralStroke1: '#555555',
    colorNeutralStroke2: '#404040',
    colorSubtleBackgroundHover: '#333333',
    colorSubtleBackgroundPressed: '#3d3d3d',
    colorPaletteGreenForeground1: '#70dab1',
};

const cabinLightSurfaces: Partial<Theme> = {
    colorNeutralBackground2: '#edf3f7',
    colorNeutralBackground1Hover: '#edf3f7',
    colorNeutralBackground1Pressed: '#dce8f1',
    colorNeutralForeground1: '#183454',
    colorNeutralForeground2: '#36526b',
    colorNeutralForeground3: '#486176',
    colorNeutralForegroundOnBrand: '#f2f7fa',
    colorNeutralStroke1: '#b6c7d4',
    colorNeutralStroke2: '#d5e0e8',
};

const cabinDarkSurfaces: Partial<Theme> = {
    colorNeutralBackground1: '#1b314d',
    colorNeutralBackground2: '#182d48',
    colorNeutralBackground3: '#203548',
    colorNeutralBackground4: '#273f52',
    colorNeutralBackgroundDisabled: '#1d2f3f',
    colorNeutralBackground1Hover: '#23394b',
    colorNeutralBackground1Pressed: '#2b4559',
    colorSubtleBackgroundHover: '#23394b',
    colorSubtleBackgroundPressed: '#2b4559',
    colorNeutralStroke1: '#6b8598',
    colorNeutralStroke1Hover: '#91a7b7',
    colorNeutralStroke1Pressed: '#acc1cf',
    colorNeutralStroke2: '#3d5669',
};

const selectionColors = {
    neutral: { light: '#e9e9e9', dark: '#383838' },
    cabin: { light: '#dceaf3', dark: '#243f5a' },
};

export function getWindowTheme(palette: ThemePalette, dark: boolean): Theme {
    const brand = brands[palette];
    const selected = selectionColors[palette][dark ? 'dark' : 'light'];
    return {
        ...(dark ? createDarkTheme(brand) : createLightTheme(brand)),
        ...sharedBase,
        ...(dark ? darkBase : lightBase),
        ...(palette === 'cabin' && (dark ? cabinDarkSurfaces : cabinLightSurfaces)),
        colorNeutralBackground1Selected: selected,
        colorSubtleBackgroundSelected: selected,
        colorBrandBackground2: selected,
        ...(dark && {
            colorBrandBackground: brand[120],
            colorBrandBackgroundHover: brand[130],
            colorBrandBackgroundPressed: brand[110],
            colorNeutralForegroundOnBrand: brand[10],
            colorCompoundBrandForeground1: brand[120],
            colorBrandForeground1: brand[120],
            colorBrandForegroundLink: brand[120],
            colorBrandForegroundLinkHover: brand[130],
            colorBrandForegroundLinkPressed: brand[120],
            colorBrandForegroundLinkSelected: brand[130],
            colorBrandForeground2: brand[130],
        }),
    };
}
