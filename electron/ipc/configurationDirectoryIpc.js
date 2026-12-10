export function registerConfigurationDirectoryIpc({
    ipcMain,
    directoryManager,
    canRestart,
    restart,
    isEnglishLocale,
}) {
    ipcMain.handle('settings:change-config-dir', async (_, target) => {
        const en = isEnglishLocale();
        if (!canRestart())
            throw new Error(
                en
                    ? 'Stop all profiles and component downloads before changing the configuration directory.'
                    : '请先停止所有浏览器环境和组件下载，再更改配置文件目录。',
            );
        let directory;
        try {
            directory = directoryManager.validateTarget(target);
        } catch {
            throw new Error(
                en
                    ? 'Choose an empty writable folder outside the current configuration directory.'
                    : '请选择可写的空文件夹，且不能与当前配置目录互相包含。',
            );
        }
        setImmediate(() => void restart(directory));
        return true;
    });
}
