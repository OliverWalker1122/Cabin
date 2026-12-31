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
    10: '#091f20', 20: '#0f3034', 30: '#103936', 40: '#104138',
    50: '#0c493e', 60: '#065347', 70: '#005e4f', 80: '#006957',
    90: '#16816a', 100: '#43a182', 110: '#68bf9e', 120: '#91deb9',
    130: '#afeccc', 140: '#c7f0d9', 150: '#dcf3e6', 160: '#f0f8f0',
};

const professional: BrandVariants = {
    10: '#081934', 20: '#142747', 30: '#102f65', 40: '#14397e',
    50: '#164298', 60: '#194cb4', 70: '#1c52d1', 80: '#245bea',
    90: '#3b71f1', 100: '#5a88f5', 110: '#79a2fb', 120: '#9abdff',
    130: '#b6d1ff', 140: '#d1e2ff', 150: '#e8f0ff', 160: '#f3f7ff',
};

const brands = { neutral: monochrome, cabin, professional };
export const paletteNames = {
    cabin: ['Cabin', 'Cabin'],
    professional: ['蓝白专业版', 'Pro Blue'],
    neutral: ['黑白灰', 'Monochrome'],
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
    colorNeutralBackground1: '#fffffc',
    colorNeutralBackground2: '#fafaf4',
    colorNeutralBackground3: '#f0f3ec',
    colorNeutralBackground4: '#e8efe6',
    colorNeutralBackground1Hover: '#f0f8f0',
    colorNeutralBackground1Pressed: '#e2f1e5',
    colorSubtleBackgroundHover: '#e9f0e6',
    colorSubtleBackgroundPressed: '#dcedde',
    colorNeutralForeground1: cabin[20],
    colorNeutralForeground2: '#415d5b',
    colorNeutralForeground3: '#506966',
    colorNeutralForegroundOnBrand: '#ffffff',
    colorNeutralStroke1: '#cbd7cb',
    colorNeutralStroke1Hover: '#8ca69c',
    colorNeutralStroke1Pressed: '#638d82',
    colorNeutralStroke2: '#dde4da',
    colorBrandForeground1: cabin[80],
    colorBrandForeground2: cabin[80],
    colorPaletteGreenForeground1: '#007254',
    colorPaletteMarigoldForeground2: '#934911',
};

const cabinDarkSurfaces: Partial<Theme> = {
    colorNeutralBackground1: '#192f2e',
    colorNeutralBackground2: '#142827',
    colorNeutralBackground3: '#213b37',
    colorNeutralBackground4: '#29433f',
    colorNeutralBackgroundDisabled: '#1a322f',
    colorNeutralBackground1Hover: '#203e38',
    colorNeutralBackground1Pressed: '#294941',
    colorSubtleBackgroundHover: '#1d3934',
    colorSubtleBackgroundPressed: '#27463f',
    colorNeutralForeground1: '#eff9f1',
    colorNeutralForeground2: '#c4dcd1',
    colorNeutralForeground3: '#a4beb5',
    colorNeutralStroke1: '#46675f',
    colorNeutralStroke1Hover: '#6c9686',
    colorNeutralStroke1Pressed: '#95b9aa',
    colorNeutralStroke2: '#324f48',
};

const professionalLightSurfaces: Partial<Theme> = {
    colorNeutralBackground1: '#ffffff',
    colorNeutralBackground2: '#f7f9fd',
    colorNeutralBackground3: '#f1f5fb',
    colorNeutralBackground4: '#e9eff9',
    colorNeutralBackground1Hover: '#f5f8ff',
    colorNeutralBackground1Pressed: '#e6eeff',
    colorSubtleBackgroundHover: '#edf3fe',
    colorSubtleBackgroundPressed: '#dfeaff',
    colorNeutralForeground1: professional[20],
    colorNeutralForeground2: '#354969',
    colorNeutralForeground3: '#526684',
    colorNeutralForegroundOnBrand: '#ffffff',
    colorNeutralStroke1: '#cbd7ea',
    colorNeutralStroke1Hover: '#8da8d3',
    colorNeutralStroke1Pressed: '#567ebd',
    colorNeutralStroke2: '#dfe7f3',
    colorBrandForeground1: professional[70],
    colorBrandForeground2: professional[70],
    colorPaletteGreenForeground1: '#007758',
    colorPaletteMarigoldForeground2: '#965008',
};

const professionalDarkSurfaces: Partial<Theme> = {
    colorNeutralBackground1: '#172640',
    colorNeutralBackground2: '#122039',
    colorNeutralBackground3: '#1c2f4d',
    colorNeutralBackground4: '#253b5c',
    colorNeutralBackgroundDisabled: '#1b2a40',
    colorNeutralBackground1Hover: '#1e3455',
    colorNeutralBackground1Pressed: '#284368',
    colorSubtleBackgroundHover: '#203450',
    colorSubtleBackgroundPressed: '#29486f',
    colorNeutralForeground1: '#eef4ff',
    colorNeutralForeground2: '#d2e1f7',
    colorNeutralForeground3: '#aabedb',
    colorNeutralStroke1: '#445c7e',
    colorNeutralStroke1Hover: '#7393bb',
    colorNeutralStroke1Pressed: '#98b6dc',
    colorNeutralStroke2: '#314562',
};

const selectionColors = {
    neutral: { light: '#e9e9e9', dark: '#383838' },
    cabin: { light: cabin[150], dark: '#21483e' },
    professional: { light: professional[150], dark: '#213f70' },
};

export function getWindowTheme(palette: ThemePalette, dark: boolean): Theme {
    const brand = brands[palette];
    const selected = selectionColors[palette][dark ? 'dark' : 'light'];
    return {
        ...(dark ? createDarkTheme(brand) : createLightTheme(brand)),
        ...sharedBase,
        ...(dark ? darkBase : lightBase),
        ...(palette === 'cabin' && (dark ? cabinDarkSurfaces : cabinLightSurfaces)),
        ...(palette === 'professional' && (dark ? professionalDarkSurfaces : professionalLightSurfaces)),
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
