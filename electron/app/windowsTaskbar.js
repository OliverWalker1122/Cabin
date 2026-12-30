export const WINDOWS_DEV_APP_ID = 'com.multichrome.app.dev';

// npm start and the Vite dev server both run the unbranded electron.exe.
// Give Explorer the project icon even when Windows toast registration creates
// an Electron shortcut for this AppID. Leave installed app metadata alone.
export function configureDevelopmentTaskbar(win, app, icon, runtime = process) {
    if (runtime.platform !== 'win32' || app.isPackaged) return;
    win.setAppDetails({
        appId: WINDOWS_DEV_APP_ID,
        appIconPath: icon,
        appIconIndex: 0,
        relaunchCommand: `"${runtime.execPath}" "${app.getAppPath()}"`,
        relaunchDisplayName: 'Cabin',
    });
}
