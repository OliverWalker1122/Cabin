import fs from 'fs';
import { BrowserWindow, screen, shell, type IpcMain } from 'electron';
import log from 'electron-log';
import {
    computeDefaultMainWindowBounds,
    normalizeDisplayList,
    resolveTargetDisplayWorkArea,
} from '../domain/windowTiling.js';
import type { EnvironmentService } from '../services/environmentService.js';
import type { SettingsManager } from '../repositories/settingsRepository.js';
import type { ProxyCoordinator } from '../services/proxyCoordinator.js';
import {
    sanitizeBatchActionPayload,
    sanitizeBatchCreatePayload,
    sanitizeCreateEnvironmentOptions,
    sanitizeHumanTypingPayload,
    sanitizeUpdateEnvironmentPayload,
    validateId,
    validateString,
} from './validators.js';

export interface EnvironmentIpcDeps {
    ipcMain: IpcMain;
    getMainWindow?: () => BrowserWindow | null;
    chromeManager: EnvironmentService;
    settingsManager: SettingsManager;
    proxyIntegration: ProxyCoordinator;
    recordAudit?: (event: Record<string, unknown>) => void;
    flashWindowHighlight?: (
        bounds: {
            left: number;
            top: number;
            width: number;
            height: number;
            windowState?: string;
        } | null,
        label: string,
    ) => boolean;
}

export function registerEnvironmentIpc({
    ipcMain,
    getMainWindow,
    chromeManager,
    settingsManager,
    proxyIntegration,
    recordAudit,
    flashWindowHighlight,
}: EnvironmentIpcDeps): void {
    const resolveProfileName = (id: string, fallback?: string): string | undefined => {
        if (fallback && fallback.trim()) return fallback.trim();
        try {
            return chromeManager.getActiveEnvironment(id)?.name || undefined;
        } catch {
            return undefined;
        }
    };

    const auditProfile = (
        level: 'info' | 'warn' | 'error',
        action: string,
        message: string,
        meta: {
            profileId?: string;
            profileName?: string;
            durationMs?: number;
            outcome?: 'ok' | 'error' | 'blocked' | 'skipped';
            details?: Record<string, unknown>;
        } = {},
    ) => {
        if (typeof recordAudit !== 'function') return;
        try {
            const profileName =
                meta.profileName ||
                (meta.profileId ? resolveProfileName(meta.profileId) : undefined);
            recordAudit({
                level,
                category: 'profile',
                actor: 'manual',
                action,
                message: profileName ? `[${profileName}] ${message}` : message,
                profileId: meta.profileId,
                profileName,
                durationMs: meta.durationMs,
                outcome: meta.outcome || (level === 'error' ? 'error' : 'ok'),
                details: meta.details,
            });
        } catch {
            // ignore audit sink error
        }
    };
    ipcMain.handle('get-chrome-environments', async () => {
        try {
            return await chromeManager.getAllEnvironments();
        } catch (error) {
            log.error('获取Chrome环境失败:', error);
            throw error;
        }
    });

    ipcMain.handle(
        'create-chrome-environment',
        async (
            _,
            name: unknown,
            groupName: unknown,
            notes: unknown = '',
            options: unknown = undefined,
        ) => {
            try {
                const validName = validateString(name, '环境名称');
                const validGroupName = validateString(groupName, '分组名称');
                const validNotes = typeof notes === 'string' ? notes : '';
                const validOptions = sanitizeCreateEnvironmentOptions(
                    options,
                    settingsManager.getSettings().fingerprint,
                );
                const created = await chromeManager.createEnvironment(
                    validName,
                    validGroupName,
                    validNotes,
                    validOptions,
                );
                auditProfile('info', 'profile.create', '手动创建环境', {
                    profileId: created.id,
                    profileName: created.name,
                    details: {
                        groupName: created.groupName,
                        browserEngine: created.browserEngine,
                        hasProxy: Boolean(created.proxyId || created.proxy),
                    },
                });
                return created;
            } catch (error) {
                log.error('创建Chrome环境失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle(
        'clone-chrome-environment',
        async (_, id: unknown, customName: unknown = undefined) => {
            try {
                const validId = validateId(id);
                const validName =
                    typeof customName === 'string' && customName.trim()
                        ? customName.trim()
                        : undefined;
                const cloned = await chromeManager.cloneEnvironment(
                    validId,
                    validName,
                );
                auditProfile('info', 'profile.clone', '手动克隆环境', {
                    profileId: cloned.id,
                    profileName: cloned.name,
                    details: { sourceProfileId: validId },
                });
                return cloned;
            } catch (error) {
                log.error('克隆Chrome环境失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle(
        'check-environment-launch-consistency',
        async (_, id: unknown) => {
            try {
                const validId = validateId(id);
                return await chromeManager.checkLaunchConsistency(validId);
            } catch (error) {
                log.error('启动前一致性校验失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle('inspect-environment-health', async (_, id: unknown) => {
        const startedAt = Date.now();
        let validId = '';
        try {
            validId = validateId(id);
            const report = await proxyIntegration.runLaunch(() =>
                chromeManager.inspectEnvironmentHealth(validId),
            );
            auditProfile('info', 'profile.health_check', '手动执行环境健康自检', {
                profileId: validId,
                durationMs: Date.now() - startedAt,
                details: {
                    overallStatus: (report as { overallStatus?: string })
                        ?.overallStatus,
                },
            });
            return report;
        } catch (error) {
            if (validId) {
                auditProfile('error', 'profile.health_check', '手动健康自检失败', {
                    profileId: validId,
                    durationMs: Date.now() - startedAt,
                    outcome: 'error',
                    details: {
                        error:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    },
                });
            }
            log.error('环境健康自检失败:', error);
            throw error;
        }
    });

    ipcMain.handle('get-running-resource-stats', async () => {
        try {
            return await chromeManager.getRunningResourceStats();
        } catch (error) {
            log.error('获取运行环境资源统计失败:', error);
            return {
                totalMemoryBytes: 0,
                totalProcesses: 0,
                environments: {},
            };
        }
    });

    ipcMain.handle('close-all-chrome-environments', async () => {
        try {
            const result = await chromeManager.closeAllEnvironments();
            auditProfile('info', 'profile.stop_all', '手动关闭全部运行中的环境', {
                details:
                    result && typeof result === 'object'
                        ? (result as Record<string, unknown>)
                        : undefined,
            });
            return result;
        } catch (error) {
            log.error('关闭全部运行环境失败:', error);
            throw error;
        }
    });

    ipcMain.handle(
        'open-url-in-environment',
        async (_, id: unknown, url: unknown) => {
            try {
                const validId = validateId(id);
                const validUrl = validateString(url, '页面地址');
                const res = await chromeManager.openUrlInEnvironment(
                    validId,
                    validUrl,
                );
                auditProfile(
                    'info',
                    'profile.open_url',
                    `手动在环境中打开页面 ${validUrl}`,
                    { profileId: validId },
                );
                return res;
            } catch (error) {
                log.error('在环境中打开页面失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle('get-environment-storage', async (_, id: unknown) => {
        try {
            const validId = validateId(id);
            return await chromeManager.getEnvironmentStorageStats(validId);
        } catch (error) {
            log.error('统计环境磁盘占用失败:', error);
            throw error;
        }
    });

    ipcMain.handle('clear-environment-cache', async (_, id: unknown) => {
        try {
            const validId = validateId(id);
            const res = await chromeManager.clearEnvironmentCache(validId);
            auditProfile('info', 'profile.clear_cache', '手动清理环境缓存', {
                profileId: validId,
                details:
                    res && typeof res === 'object'
                        ? (res as Record<string, unknown>)
                        : undefined,
            });
            return res;
        } catch (error) {
            log.error('清理环境缓存失败:', error);
            throw error;
        }
    });

    ipcMain.handle('open-environment-data-dir', async (_, id: unknown) => {
        try {
            const validId = validateId(id);
            const dataDir = chromeManager.getEnvironmentDataDir(validId);
            fs.mkdirSync(dataDir, { recursive: true });
            const errMsg = await shell.openPath(dataDir);
            if (errMsg) {
                throw new Error(errMsg);
            }
            return true;
        } catch (error) {
            log.error('打开环境数据目录失败:', error);
            throw error;
        }
    });

    ipcMain.handle(
        'regenerate-environment-fingerprint',
        async (_, id: unknown) => {
            try {
                const validId = validateId(id);
                const updated = await chromeManager.regenerateFingerprint(
                    validId,
                );
                auditProfile(
                    'info',
                    'profile.regenerate_fingerprint',
                    '手动重新生成环境指纹种子',
                    {
                        profileId: validId,
                        profileName: updated?.name,
                    },
                );
                return updated;
            } catch (error) {
                log.error('重新生成环境指纹失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle('launch-chrome-environment', async (_, id: unknown) => {
        const startedAt = Date.now();
        let validId = '';
        try {
            validId = validateId(id);
            log.info(`收到启动Chrome环境请求，环境ID: ${validId}`);
            const launched = await proxyIntegration.runForProfile(validId, () =>
                chromeManager.launchEnvironment(validId),
            );
            auditProfile(
                launched ? 'info' : 'warn',
                'profile.launch',
                launched ? '手动启动环境成功' : '手动启动环境未成功',
                {
                    profileId: validId,
                    durationMs: Date.now() - startedAt,
                    outcome: launched ? 'ok' : 'error',
                },
            );
            return launched;
        } catch (error) {
            if (validId) {
                auditProfile('error', 'profile.launch', '手动启动环境失败', {
                    profileId: validId,
                    durationMs: Date.now() - startedAt,
                    outcome: 'error',
                    details: {
                        error:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    },
                });
            }
            log.error('启动Chrome环境失败:', error);
            throw error;
        }
    });

    ipcMain.handle('close-chrome-environment', async (_, id: unknown) => {
        const startedAt = Date.now();
        let validId = '';
        try {
            validId = validateId(id);
            const closed = await proxyIntegration.runForProfile(validId, () =>
                chromeManager.closeEnvironment(validId),
            );
            auditProfile('info', 'profile.stop', '手动关闭环境', {
                profileId: validId,
                durationMs: Date.now() - startedAt,
                details: { closed: Boolean(closed) },
            });
            return closed;
        } catch (error) {
            if (validId) {
                auditProfile('error', 'profile.stop', '手动关闭环境失败', {
                    profileId: validId,
                    durationMs: Date.now() - startedAt,
                    outcome: 'error',
                    details: {
                        error:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    },
                });
            }
            log.error('关闭Chrome环境失败:', error);
            throw error;
        }
    });

    ipcMain.handle('delete-chrome-environment', async (_, id: unknown) => {
        try {
            const validId = validateId(id);
            const profileName = resolveProfileName(validId);
            const result = await proxyIntegration.run(() =>
                chromeManager.deleteEnvironment(validId),
            );
            auditProfile('info', 'profile.delete', '手动移入回收站', {
                profileId: validId,
                profileName,
            });
            return result;
        } catch (error) {
            log.error('删除Chrome环境失败:', error);
            throw error;
        }
    });

    ipcMain.handle('get-deleted-environments', async () => {
        try {
            return await chromeManager.getDeletedEnvironments();
        } catch (error) {
            log.error('获取回收站环境失败:', error);
            throw error;
        }
    });

    ipcMain.handle('restore-chrome-environment', async (_, id: unknown) => {
        try {
            const validId = validateId(id);
            const restored = await chromeManager.restoreEnvironment(validId);
            auditProfile('info', 'profile.restore', '手动从回收站恢复环境', {
                profileId: validId,
                profileName: resolveProfileName(validId),
            });
            return restored;
        } catch (error) {
            log.error('恢复Chrome环境失败:', error);
            throw error;
        }
    });

    ipcMain.handle('permanently-delete-environment', async (_, id: unknown) => {
        try {
            const validId = validateId(id);
            const result = await proxyIntegration.run(() =>
                chromeManager.permanentlyDeleteEnvironment(validId),
            );
            auditProfile(
                'warn',
                'profile.delete_permanent',
                '手动永久删除环境',
                { profileId: validId },
            );
            return result;
        } catch (error) {
            log.error('永久删除环境失败:', error);
            throw error;
        }
    });

    ipcMain.handle('cleanup-trash', async () => {
        try {
            return await proxyIntegration.run(() =>
                chromeManager.cleanupTrash(),
            );
        } catch (error) {
            log.error('清空回收站失败:', error);
            throw error;
        }
    });

    ipcMain.handle(
        'update-chrome-environment',
        async (_, id: unknown, data: unknown) => {
            try {
                const validId = validateId(id);
                const validData = sanitizeUpdateEnvironmentPayload(
                    data,
                    settingsManager.getSettings().fingerprint,
                );
                const updated = await proxyIntegration.run(async () => {
                    await proxyIntegration.validateBinding(validId, validData);
                    return chromeManager.updateEnvironment(validId, validData);
                });
                const changedFields = Object.keys(validData || {});
                auditProfile(
                    'info',
                    'profile.update',
                    `手动更新环境配置（${changedFields.join(', ') || '基础字段'}）`,
                    {
                        profileId: validId,
                        profileName: updated?.name,
                        details: { fields: changedFields },
                    },
                );
                return updated;
            } catch (error) {
                log.error('更新Chrome环境失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle('get-empty-groups', async () => {
        try {
            return await chromeManager.getEmptyGroups();
        } catch (error) {
            log.error('获取空分组失败:', error);
            throw error;
        }
    });

    ipcMain.handle(
        'rename-group',
        async (_, oldName: unknown, newName: unknown) => {
            try {
                const validOldName = validateString(oldName, '原分组名称');
                const validNewName = validateString(newName, '新分组名称');
                return await chromeManager.renameGroup(
                    validOldName,
                    validNewName,
                );
            } catch (error) {
                log.error('重命名分组失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle(
        'delete-group',
        async (_, groupName: unknown, options: unknown = undefined) => {
            try {
                const validGroupName = validateString(groupName, '分组名称');
                const rawOptions =
                    options && typeof options === 'object'
                        ? (options as Record<string, unknown>)
                        : {};
                const action =
                    rawOptions.action === 'trash' ? 'trash' : 'move';
                const targetGroup =
                    typeof rawOptions.targetGroup === 'string'
                        ? rawOptions.targetGroup
                        : undefined;
                return await proxyIntegration.run(() =>
                    chromeManager.deleteGroup(validGroupName, {
                        action,
                        targetGroup,
                    }),
                );
            } catch (error) {
                log.error('删除分组失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle('delete-empty-group', async (_, groupName: unknown) => {
        try {
            const validGroupName = validateString(groupName, '分组名称');
            return await chromeManager.deleteEmptyGroup(validGroupName);
        } catch (error) {
            log.error('删除空分组失败:', error);
            throw error;
        }
    });

    ipcMain.handle(
        'batch-create-environments',
        async (_, payload: unknown) => {
            try {
                const validPayload = sanitizeBatchCreatePayload(
                    payload,
                    settingsManager.getSettings().fingerprint,
                );
                return await chromeManager.batchCreateEnvironments(
                    validPayload,
                );
            } catch (error) {
                log.error('批量创建环境失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle(
        'batch-action-environments',
        async (_, payload: unknown) => {
            try {
                const validPayload = sanitizeBatchActionPayload(payload);
                return await proxyIntegration.run(() =>
                    chromeManager.batchActionEnvironments(validPayload),
                );
            } catch (error) {
                log.error('批量操作环境失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle(
        'export-environment-cookies',
        async (_, id: unknown, format: unknown = 'json') => {
            try {
                const validId = validateId(id);
                const safeFormat = format === 'netscape' ? 'netscape' : 'json';
                const exported = await chromeManager.exportEnvironmentCookies(
                    validId,
                    safeFormat,
                );
                auditProfile(
                    'info',
                    'profile.export_cookies',
                    `手动导出 Cookie（${exported.count} 条，${exported.format}）`,
                    {
                        profileId: validId,
                        details: {
                            count: exported.count,
                            format: exported.format,
                        },
                    },
                );
                return exported;
            } catch (error) {
                log.error('导出环境 Cookie 失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle(
        'import-environment-cookies',
        async (_, id: unknown, rawText: unknown) => {
            try {
                const validId = validateId(id);
                const validText = validateString(rawText, 'Cookie 内容');
                const imported = await chromeManager.importEnvironmentCookies(
                    validId,
                    validText,
                );
                auditProfile(
                    'info',
                    'profile.import_cookies',
                    `手动导入 Cookie（${imported.importedCount} 条）`,
                    {
                        profileId: validId,
                        details: { importedCount: imported.importedCount },
                    },
                );
                return imported;
            } catch (error) {
                log.error('导入环境 Cookie 失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle(
        'type-human-text-in-environment',
        async (_, id: unknown, rawOptions: unknown) => {
            const startedAt = Date.now();
            let validId = '';
            try {
                validId = validateId(id);
                const validOptions = sanitizeHumanTypingPayload(rawOptions);
                const res = await chromeManager.typeHumanTextInEnvironment(
                    validId,
                    validOptions,
                );
                auditProfile(
                    'info',
                    'profile.human_typing',
                    `手动触发零扩展拟人输入（${validOptions.text.length} 字符，速度 ${validOptions.speed}）`,
                    {
                        profileId: validId,
                        durationMs: Date.now() - startedAt,
                        details: {
                            charLength: validOptions.text.length,
                            speed: validOptions.speed,
                        },
                    },
                );
                return res;
            } catch (error) {
                if (validId) {
                    auditProfile(
                        'error',
                        'profile.human_typing',
                        '手动触发零扩展拟人输入失败',
                        {
                            profileId: validId,
                            durationMs: Date.now() - startedAt,
                            outcome: 'error',
                            details: {
                                error:
                                    error instanceof Error
                                        ? error.message
                                        : 'unknown error',
                            },
                        },
                    );
                }
                log.error(
                    '执行零扩展拟人输入失败:',
                    error instanceof Error ? error.message : 'unknown error',
                );
                throw error;
            }
        },
    );

    ipcMain.handle(
        'cancel-human-typing-in-environment',
        async (_, id: unknown) => {
            try {
                const validId = validateId(id);
                return chromeManager.cancelHumanTypingInEnvironment(validId);
            } catch (error) {
                log.error('停止拟人输入失败:', error);
                throw error;
            }
        },
    );

    let isConsoleDocked = false;
    let savedNormalBounds: {
        x: number;
        y: number;
        width: number;
        height: number;
    } | null = null;

    const NORMAL_MAIN_MIN_WIDTH = 740;
    const NORMAL_MAIN_MIN_HEIGHT = 540;

    const applyMainWindowBounds = (
        mainWin: BrowserWindow,
        targetBounds: { x: number; y: number; width: number; height: number },
        dockedNarrow = false,
    ) => {
        if (mainWin.isDestroyed()) return;
        if (mainWin.isMinimized()) {
            mainWin.restore();
        }
        if (mainWin.isMaximized()) {
            mainWin.unmaximize();
        }
        if (dockedNarrow) {
            mainWin.setMinimumSize(
                Math.min(380, Math.max(320, targetBounds.width)),
                Math.min(NORMAL_MAIN_MIN_HEIGHT, Math.max(420, targetBounds.height)),
            );
            mainWin.setBounds(targetBounds);
        } else {
            mainWin.setBounds(targetBounds);
            mainWin.setMinimumSize(
                NORMAL_MAIN_MIN_WIDTH,
                NORMAL_MAIN_MIN_HEIGHT,
            );
        }
        mainWin.focus();
    };

    ipcMain.handle('get-available-displays', () => {
        try {
            const primary = screen.getPrimaryDisplay();
            return normalizeDisplayList(screen.getAllDisplays(), primary?.id);
        } catch (error) {
            log.error('读取显示器列表失败:', error);
            return [];
        }
    });

    ipcMain.handle(
        'tile-chrome-windows',
        async (_, rawOptions: unknown = undefined) => {
            try {
                const mainWin =
                    (getMainWindow ? getMainWindow() : null) ||
                    BrowserWindow.getAllWindows().find(
                        (win) => !win.isDestroyed() && win.isFocusable(),
                    ) ||
                    null;
                const primaryDisplay = screen.getPrimaryDisplay();
                const consoleDisplay = mainWin
                    ? screen.getDisplayMatching(mainWin.getBounds())
                    : primaryDisplay;
                const consoleWorkArea = consoleDisplay.workArea;

                const opts =
                    rawOptions && typeof rawOptions === 'object'
                        ? (rawOptions as {
                              mode?: unknown;
                              envIds?: unknown;
                              displayId?: unknown;
                          })
                        : {};
                const mode =
                    typeof opts.mode === 'string' ? opts.mode : 'grid';

                if (mode === 'reset-app-window') {
                    const defaultBounds =
                        computeDefaultMainWindowBounds(consoleWorkArea);
                    if (mainWin) {
                        applyMainWindowBounds(mainWin, defaultBounds, false);
                    }
                    isConsoleDocked = false;
                    savedNormalBounds = null;
                    return {
                        mode: 'reset-app-window',
                        tiledCount: 0,
                        consoleBounds: defaultBounds,
                        consoleDocked: false,
                    };
                }

                const normalizedDisplays = normalizeDisplayList(
                    screen.getAllDisplays(),
                    primaryDisplay?.id,
                );
                const resolvedDisplay = resolveTargetDisplayWorkArea(
                    normalizedDisplays,
                    {
                        requestedDisplayId: opts.displayId,
                        consoleDisplayId: consoleDisplay?.id ?? null,
                        fallbackWorkArea: consoleWorkArea,
                    },
                );
                const targetWorkArea = resolvedDisplay.workArea;
                // When targeting a secondary monitor, arrange full-screen grid on that monitor without shrinking console on primary!
                const effectiveMode =
                    resolvedDisplay.isExternalDisplay && mode === 'split-grid'
                        ? 'grid'
                        : mode;

                const envIds = Array.isArray(opts.envIds)
                    ? opts.envIds
                          .filter(
                              (item): item is string =>
                                  typeof item === 'string' &&
                                  item.trim().length > 0,
                          )
                          .map((item) => validateId(item))
                    : undefined;

                const res = await chromeManager.arrangeRunningWindows(
                    targetWorkArea,
                    {
                        mode: effectiveMode,
                        envIds,
                    },
                );

                if (
                    !resolvedDisplay.isExternalDisplay &&
                    res.consoleBounds &&
                    mainWin &&
                    !mainWin.isDestroyed()
                ) {
                    if (!isConsoleDocked && !mainWin.isMaximized()) {
                        savedNormalBounds = mainWin.getBounds();
                    }
                    applyMainWindowBounds(mainWin, res.consoleBounds, true);
                    isConsoleDocked = true;
                } else if (
                    !resolvedDisplay.isExternalDisplay &&
                    isConsoleDocked &&
                    mainWin &&
                    !mainWin.isDestroyed() &&
                    (mode === 'grid' || mode === 'stack' || mode === 'cascade')
                ) {
                    const fallbackBounds =
                        savedNormalBounds ||
                        computeDefaultMainWindowBounds(consoleWorkArea);
                    applyMainWindowBounds(mainWin, fallbackBounds, false);
                    isConsoleDocked = false;
                    savedNormalBounds = null;
                }

                return {
                    ...res,
                    displayId: resolvedDisplay.displayId,
                    consoleDocked: isConsoleDocked,
                };
            } catch (error) {
                log.error('排列浏览器窗口失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle(
        'focus-chrome-environment-window',
        async (_, id: unknown, rawOptions: unknown = undefined) => {
            try {
                const validId = validateId(id);
                const highlightOnly = Boolean(
                    rawOptions &&
                        typeof rawOptions === 'object' &&
                        (rawOptions as { highlightOnly?: unknown })
                            .highlightOnly === true,
                );
                const result = await chromeManager.focusEnvironmentWindow(
                    validId,
                    { highlightOnly },
                );
                if (result.bounds && flashWindowHighlight) {
                    flashWindowHighlight(result.bounds, result.label);
                }
                return result.focused;
            } catch (error) {
                log.error('定位浏览器窗口失败:', error);
                throw error;
            }
        },
    );

    ipcMain.handle(
        'clear-environment-checkpoint',
        async (_, id: unknown) => {
            try {
                const validId = validateId(id);
                const res = chromeManager.clearEnvironmentCheckpoint(validId);
                auditProfile(
                    'info',
                    'profile.clear_checkpoint',
                    '手动清除环境人工接管检查点',
                    { profileId: validId },
                );
                return res;
            } catch (error) {
                log.error('清除环境异常标记失败:', error);
                throw error;
            }
        },
    );
}
