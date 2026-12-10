import fs from 'node:fs';
import path from 'node:path';

/** Validate a user-selected executable without running it. */
export function validateSystemChromePath(
    rawPath,
    { platform = process.platform, locale = 'en-US' } = {},
) {
    const message = (zh, en) => (locale === 'zh-CN' ? zh : en);
    if (
        typeof rawPath !== 'string' ||
        !rawPath.trim() ||
        rawPath.includes('\0')
    ) {
        throw new Error(
            message(
                '请输入 Chrome 可执行文件的绝对路径',
                'Enter an absolute Chrome executable path',
            ),
        );
    }
    let executablePath = rawPath.trim().replace(/^"(.*)"$/, '$1');
    const paths = platform === 'win32' ? path.win32 : path.posix;
    if (!paths.isAbsolute(executablePath)) {
        throw new Error(message('请使用绝对路径', 'Use an absolute path'));
    }
    if (platform === 'darwin' && executablePath.endsWith('.app')) {
        executablePath = paths.join(
            executablePath,
            'Contents',
            'MacOS',
            'Google Chrome',
        );
    }
    if (
        platform === 'win32' &&
        paths.extname(executablePath).toLowerCase() !== '.exe'
    ) {
        throw new Error(
            message(
                '请选择 Chrome 的 .exe 可执行文件',
                'Select a Chrome .exe executable',
            ),
        );
    }
    try {
        if (!fs.statSync(executablePath).isFile()) throw new Error();
        fs.accessSync(
            executablePath,
            platform === 'win32' ? fs.constants.R_OK : fs.constants.X_OK,
        );
    } catch {
        throw new Error(
            message(
                '文件不存在或无法执行，请重新选择 Chrome 可执行文件',
                'File is missing or not executable. Select the Chrome executable again.',
            ),
        );
    }
    return paths.normalize(executablePath);
}
