import React from 'react';
import { Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import {
    ChevronLeftRegular,
    ChevronRightRegular,
    LocalLanguageRegular,
    PanelLeftContractRegular,
    PanelLeftExpandRegular,
    SearchRegular,
    WeatherMoonRegular,
    WeatherSunnyRegular,
} from '@fluentui/react-icons';
import '../../theme/windowChrome.css';
import AppBrandIcon from '../common/AppBrandIcon';
import { ThemeMode } from '../../types';
import { useI18n } from '../../i18n';
import { systemApi } from '../../services';

interface TitleBarProps {
    themeMode: ThemeMode;
    isDark: boolean;
    onToggleTheme: () => void;
    canGoBack: boolean;
    canGoForward: boolean;
    onBack: () => void;
    onForward: () => void;
    collapsed: boolean;
    onToggleCollapsed: () => void;
    runningCount: number;
    singboxReady: boolean;
    onOpenSettings: () => void;
    onSearch: () => void;
}

const useStyles = makeStyles({
    root: {
        height: '40px',
        minHeight: '40px',
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        whiteSpace: 'nowrap',
        backgroundColor: 'transparent',
        color: tokens.colorNeutralForeground1,
        paddingLeft: '20px',
        // The overlay reports its usable width in CSS pixels, including display scaling.
        paddingRight: 'calc(100% - env(titlebar-area-x, 0px) - env(titlebar-area-width, calc(100% - 138px)) + 8px)',
        userSelect: 'none',
    },
    rootMac: {
        paddingLeft: '78px',
        paddingRight: '14px',
    },
    rootLinux: {
        height: '38px',
        minHeight: '38px',
        paddingRight: '14px',
        borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    },
    left: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        flexShrink: 0,
    },
    brand: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        '::after': {
            content: '""',
            width: '1px',
            height: '16px',
            marginLeft: '4px',
            backgroundColor: tokens.colorNeutralStroke2,
        },
    },
    appName: {
        fontSize: tokens.fontSizeBase200,
        fontWeight: 600,
        color: tokens.colorNeutralForeground1,
        letterSpacing: '-0.01em',
        whiteSpace: 'nowrap',
    },
    right: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        flexShrink: 0,
    },
    iconBtn: {
        width: '28px',
        height: '28px',
        borderRadius: tokens.borderRadiusMedium,
        border: '1px solid transparent',
        backgroundColor: 'transparent',
        color: 'var(--shell-foreground-muted)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        padding: 0,
        fontSize: '15px',
        transitionProperty: 'background-color, color, border-color',
        transitionDuration: '120ms',
        '&:hover': {
            backgroundColor: tokens.colorSubtleBackgroundHover,
            color: tokens.colorNeutralForeground1,
        },
        '&:focus-visible': {
            outline: `2px solid ${tokens.colorStrokeFocus2}`,
            outlineOffset: '-1px',
        },
    },
    navigation: { display: 'flex', alignItems: 'center', gap: '2px' },
    historyButton: {
        ':disabled': {
            color: tokens.colorNeutralForegroundDisabled,
            backgroundColor: 'transparent',
            cursor: 'default',
        },
    },
    sidebarToggle: { fontSize: '18px' },
    compactAction: {
        width: 'auto',
        padding: '0 7px',
        gap: '5px',
        fontFamily: 'inherit',
        fontSize: tokens.fontSizeBase200,
    },
    runningStatus: {
        paddingRight: '6px',
        color: 'var(--shell-foreground-muted)',
        fontSize: tokens.fontSizeBase200,
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        fontVariantNumeric: 'tabular-nums',
    },
    dot: {
        width: '7px',
        height: '7px',
        borderRadius: '999px',
        flexShrink: 0,
    },
    dotGreen: {
        backgroundColor: tokens.colorPaletteGreenForeground1,
    },
    dotAmber: {
        backgroundColor: tokens.colorPaletteMarigoldForeground1,
    },
});

const TitleBar: React.FC<TitleBarProps> = ({
    themeMode,
    isDark,
    onToggleTheme,
    collapsed,
    onToggleCollapsed,
    canGoBack,
    canGoForward,
    onBack,
    onForward,
    runningCount,
    singboxReady,
    onOpenSettings,
    onSearch,
}) => {
    const styles = useStyles();
    const { isEn, setLocale, t } = useI18n();
    const platform = systemApi.getPlatform() || 'win32';
    const isMac = platform === 'darwin';
    const isLinux = platform === 'linux';

    const sidebarLabel = collapsed ? t('展开导航栏', 'Expand sidebar') : t('收起导航栏', 'Collapse sidebar');
    const themeLabel =
        themeMode === 'system'
            ? isEn
                ? `Following system (${isDark ? 'Dark' : 'Light'}), click to toggle`
                : `当前跟随系统（${isDark ? '深色' : '浅色'}），点击切换`
            : isDark
              ? t('深色模式，点击切换浅色', 'Dark mode, click for light')
              : t('浅色模式，点击切换深色', 'Light mode, click for dark');

    const langLabel = isEn
        ? 'Switch language to Chinese (简体中文)'
        : '切换界面语言为英文 (English)';

    return (
        <header
            className={mergeClasses(
                styles.root,
                'mc-shell-chrome',
                isMac && styles.rootMac,
                isLinux && styles.rootLinux,
                !isLinux && 'win11-drag',
            )}
            aria-label={t('应用顶栏', 'Application title bar')}
        >
            <div className={styles.left}>
                <div className={styles.brand}>
                    <AppBrandIcon size={20} />
                    <span className={styles.appName}>Cabin</span>
                </div>
                <div
                    className={mergeClasses(styles.navigation, 'win11-no-drag')}
                    role="group"
                    aria-label={t('导航控件', 'Navigation controls')}
                >
                    <Tooltip content={sidebarLabel} relationship="label">
                        <button
                            type="button"
                            className={mergeClasses(styles.iconBtn, styles.sidebarToggle)}
                            aria-label={sidebarLabel}
                            aria-expanded={!collapsed}
                            aria-controls="main-navigation"
                            onClick={onToggleCollapsed}
                        >
                            {collapsed ? <PanelLeftExpandRegular /> : <PanelLeftContractRegular />}
                        </button>
                    </Tooltip>
                    <button
                        type="button"
                        className={mergeClasses(styles.iconBtn, styles.historyButton)}
                        title={t('后退', 'Back')}
                        aria-label={t('后退', 'Back')}
                        disabled={!canGoBack}
                        onClick={onBack}
                    >
                        <ChevronLeftRegular />
                    </button>
                    <button
                        type="button"
                        className={mergeClasses(styles.iconBtn, styles.historyButton)}
                        title={t('前进', 'Forward')}
                        aria-label={t('前进', 'Forward')}
                        disabled={!canGoForward}
                        onClick={onForward}
                    >
                        <ChevronRightRegular />
                    </button>
                    <button type="button" className={styles.iconBtn} onClick={onSearch}
                        title={t('搜索与命令','Search & commands')+(isMac?' (⌘K)':' (Ctrl+K)')}
                        aria-label={t('搜索与命令','Search & commands')} aria-keyshortcuts={isMac?'Meta+k':'Control+k'}>
                        <SearchRegular />
                    </button>
                </div>
            </div>

            <div className={mergeClasses(styles.right, 'win11-no-drag')}>
                {runningCount > 0 && (
                    <span
                        className={styles.runningStatus}
                        title={t(
                            '当前运行中的浏览器环境数量',
                            'Number of running browser profiles',
                        )}
                    >
                        <span className={mergeClasses(styles.dot, styles.dotGreen)} />
                        <span>
                            {isEn
                                ? `${runningCount} running`
                                : `${runningCount} 个运行中`}
                        </span>
                    </span>
                )}

                {!singboxReady && (
                    <Tooltip
                        content={t(
                            '点击前往设置页一键下载官方 sing-box 代理核心',
                            'Click to open Settings and download the official sing-box proxy core',
                        )}
                        relationship="label"
                    >
                        <button
                            type="button"
                            className={mergeClasses(styles.iconBtn, styles.compactAction)}
                            onClick={onOpenSettings}
                        >
                            <span
                                className={mergeClasses(styles.dot, styles.dotAmber)}
                            />
                            <span>{t('安装 sing-box', 'Install sing-box')}</span>
                        </button>
                    </Tooltip>
                )}

                <Tooltip content={langLabel} relationship="label">
                    <button
                        type="button"
                        className={mergeClasses(styles.iconBtn, styles.compactAction)}
                        aria-label={langLabel}
                        onClick={() => void setLocale(isEn ? 'zh-CN' : 'en-US')}
                    >
                        <LocalLanguageRegular style={{ fontSize: '14px' }} />
                        <span>{isEn ? 'EN' : '中'}</span>
                    </button>
                </Tooltip>

                <Tooltip content={themeLabel} relationship="label">
                    <button
                        type="button"
                        className={styles.iconBtn}
                        aria-label={themeLabel}
                        onClick={onToggleTheme}
                    >
                        {isDark ? <WeatherSunnyRegular /> : <WeatherMoonRegular />}
                    </button>
                </Tooltip>
            </div>
        </header>
    );
};

export default TitleBar;
