import {
    isSameDirectory,
    suggestUnifiedDataDirectory,
} from '../domain/storagePathPolicy.js';

function formatStorageTargetError(error, en) {
    const code =
        typeof error?.message === 'string' && error.message
            ? error.message
            : typeof error?.code === 'string'
              ? error.code
              : '';
    if (code === 'install-directory') {
        return en
            ? 'Data folder cannot be inside the Cabin installation folder to prevent data loss during updates or uninstall. Choose a separate folder.'
            : '数据目录不能放在程序安装目录内，避免覆盖更新或卸载时丢失数据，请选择独立文件夹。';
    }
    if (code === 'root-directory') {
        return en
            ? 'Cannot use a drive root directly. Choose or create a subfolder such as D:\\CabinData.'
            : '不能直接选择磁盘根目录，请在该磁盘下新建或选择一个子文件夹（例如 D:\\CabinData）。';
    }
    if (code === 'overlapping-directory') {
        return en
            ? 'Choose a different folder that does not overlap the current directory.'
            : '请选择与当前目录不重叠的其他文件夹。';
    }
    if (code === 'directory-not-empty') {
        return en
            ? 'Selected folder is not empty and does not contain Cabin data. Choose an empty folder or an existing Cabin data folder.'
            : '所选文件夹不为空且不是已有 Cabin 数据目录，请选择空文件夹或已有 Cabin 数据目录。';
    }
    return en
        ? 'Choose an empty writable folder or an existing Cabin data folder outside the current directory.'
        : '请选择有写入权限的空文件夹或已有 Cabin 数据目录，且不能与当前目录重叠。';
}

export function registerConfigurationDirectoryIpc({
    ipcMain,
    directoryManager,
    canRestart,
    restart,
    isEnglishLocale,
    getDataPath,
    getConfigDirectory,
    appDataPath = '',
    execPath = '',
    isPackaged = false,
}) {
    ipcMain.handle('settings:get-storage-info', () => {
        const configDirectory = getConfigDirectory();
        const dataDirectory = getDataPath() || configDirectory;
        return {
            dataDirectory,
            configDirectory,
            isUnified: isSameDirectory(dataDirectory, configDirectory),
            recommendedDirectory: suggestUnifiedDataDirectory({
                execPath,
                appDataPath,
                currentDirectory: configDirectory,
                isPackaged,
            }),
        };
    });

    ipcMain.handle(
        'settings:inspect-storage-target',
        (_, target, options = undefined) => {
            const en = isEnglishLocale();
            const allowCreate = Boolean(
                options && typeof options === 'object' && options.allowCreate,
            );
            try {
                const inspected = directoryManager.inspectTarget(target, {
                    allowCreate,
                    sourceDataDirectory: getDataPath(),
                });
                return {
                    targetPath: inspected.target,
                    mode: inspected.mode,
                    exists: inspected.exists,
                };
            } catch (error) {
                throw new Error(formatStorageTargetError(error, en));
            }
        },
    );

    ipcMain.handle(
        'settings:change-config-dir',
        async (_, target, options = undefined) => {
            const en = isEnglishLocale();
            if (!canRestart()) {
                throw new Error(
                    en
                        ? 'Stop all profiles and component downloads before changing the data directory.'
                        : '请先停止所有浏览器环境和组件下载，再更改数据目录。',
                );
            }
            const allowCreate = Boolean(
                options && typeof options === 'object' && options.allowCreate,
            );
            const copyData = Boolean(
                options && typeof options === 'object' && options.copyData,
            );
            const sourceDataDirectory = getDataPath();
            let inspected;
            try {
                inspected = directoryManager.inspectTarget(target, {
                    allowCreate,
                    sourceDataDirectory,
                });
            } catch (error) {
                throw new Error(formatStorageTargetError(error, en));
            }
            setImmediate(
                () =>
                    void restart({
                        target: inspected.target,
                        allowCreate,
                        copyData,
                        sourceDataDirectory,
                    }),
            );
            return true;
        },
    );
}
