import React, { useMemo, useRef, useState } from 'react';
import type {
    BatchImportProxiesResult,
    ChromeEnvironment,
    ManagedProxy,
    NetworkInterfaceOption,
    ProxyConfigView,
    ProxyEditorState,
    ProxyInput,
    RunStatus,
} from '../types';
import { environmentApi, proxyApi } from '../services';
import { useNotification } from '../contexts/NotificationContext';
import { tr, useI18n } from '../i18n';
import { createEmptyProxyEditor } from '../utils/proxyEditor';
import { useSavedTableValue, useTableSelection } from './useTableWorkspace';
import { useVirtualRows } from './useVirtualRows';

export type ProxySortKey = 'original' | 'name' | 'status' | 'latency' | 'protocol';

function errorMessage(error: unknown): string {
    return error instanceof Error
        ? error.message.replace(
              /^Error invoking remote method '[^']+': (?:Error: )?/,
              '',
          )
        : tr('操作失败，请稍后重试', 'Operation failed. Please try again.');
}

export interface UseProxiesControllerParams {
    proxies: ManagedProxy[];
    environments: ChromeEnvironment[];
    selectedProxyId: string | null;
    onSelectProxy: (id: string | null) => void;
    onToggleDetails: (open?: boolean) => void;
    onRefreshProxies: () => void;
    onEnvironmentChanged: () => Promise<void>;
}

export function useProxiesController({
    proxies,
    environments,
    selectedProxyId,
    onSelectProxy,
    onToggleDetails,
    onRefreshProxies,
    onEnvironmentChanged,
}: UseProxiesControllerParams) {
    const { isEn, t } = useI18n();
    const { showNotification } = useNotification();

    const [search, setSearch] = useState('');
    const [source, setSource] = useState('');
    const [statusFilter, setStatusFilter] = useState<RunStatus>('all');
    const [contextMenu, setContextMenu] = useState<{
        proxy: ManagedProxy;
        x: number;
        y: number;
    } | null>(null);


    const [sortBy, setSortBy] = useSavedTableValue<ProxySortKey>(
        'multichrome.proxy.sortBy',
        'original',
        (value): value is ProxySortKey =>
            ['original', 'name', 'status', 'latency', 'protocol'].includes(value as string),
    );
    const [nameWidth, setNameWidth] = useSavedTableValue(
        'multichrome.proxy.nameWidth',
        280,
        (value): value is number =>
            typeof value === 'number' && value >= 200 && value <= 480,
    );
    const [busy, setBusy] = useState('');
    const [refreshingExitIds, setRefreshingExitIds] = useState<Set<string>>(
        new Set(),
    );
    const exitRequests = useRef(new Set<string>());
    const [editor, setEditor] = useState<ProxyEditorState | null>(null);
    const [networkInterfaces, setNetworkInterfaces] = useState<
        NetworkInterfaceOption[]
    >([]);
    const [loadingInterfaces, setLoadingInterfaces] = useState(false);
    const modeDrafts = useRef<Partial<Record<ProxyEditorState['mode'], ProxyEditorState>>>({});
    const closeEditor = () => {
        modeDrafts.current = {};
        setEditor(null);
    };

    const refreshNetworkInterfaces = async (autoSelectIfEmpty = false) => {
        setLoadingInterfaces(true);
        try {
            const list = await proxyApi.listNetworkInterfaces();
            setNetworkInterfaces(list);
            if (autoSelectIfEmpty) {
                const defaultIface =
                    list.find((item) => item.recommended) ||
                    list.find((item) => item.isPhysical && item.isUp) ||
                    list.find((item) => item.isPhysical);
                if (defaultIface) {
                    setEditor((prev) =>
                        prev && !prev.interfaceName
                            ? { ...prev, interfaceName: defaultIface.name }
                            : prev,
                    );
                }
            }
        } catch {
            // Keep existing interface list if enumeration temporarily fails
        } finally {
            setLoadingInterfaces(false);
        }
    };
    const [formError, setFormError] = useState('');
    const [configProxyId, setConfigProxyId] = useState<string | null>(null);
    const [configView, setConfigView] = useState<ProxyConfigView | null>(null);
    const [configLoading, setConfigLoading] = useState(false);
    const [configError, setConfigError] = useState('');
    const [assignProxy, setAssignProxy] = useState<ManagedProxy | null>(null);
    const [assignEnvironmentId, setAssignEnvironmentId] = useState('');
    const [deleteProxy, setDeleteProxy] = useState<ManagedProxy | null>(null);
    const [selectedProxyIds, setSelectedProxyIds] = useState<Set<string>>(
        new Set(),
    );
    const [batchImportOpen, setBatchImportOpen] = useState(false);
    const [batchText, setBatchText] = useState('');
    const [batchPrefix, setBatchPrefix] = useState(() => tr('代理', 'Proxy'));
    const [batchSkipDuplicates, setBatchSkipDuplicates] = useState(true);
    const [batchResult, setBatchResult] =
        useState<BatchImportProxiesResult | null>(null);
    const [batchChecking, setBatchChecking] = useState<{
        done: number;
        total: number;
    } | null>(null);

    const configRequestRef = useRef(0);

    const filtered = useMemo(() => {
        const keyword = search.trim().toLowerCase();
        const byStatus =
            statusFilter === 'running'
                ? proxies.filter((proxy) => proxy.status === 'running')
                : statusFilter === 'stopped'
                  ? proxies.filter((proxy) => proxy.status !== 'running')
                  : proxies;
        const found = !keyword
            ? byStatus
            : byStatus.filter((proxy) =>
                  [
                      proxy.name,
                      proxy.isBuiltin ? '本机直连' : '',
                      proxy.isBuiltin ? 'Direct (Bypass TUN)' : '',
                      proxy.protocol,
                      proxy.host,
                      proxy.interfaceName,
                      proxy.activeInterfaceName,
                      proxy.localAddress,
                      proxy.exitInfo?.ip,
                      proxy.exitInfo?.ipv6,
                      proxy.exitInfo?.country,
                      proxy.exitInfo?.city,
                  ]
                      .filter(Boolean)
                      .some((field) => field!.toLowerCase().includes(keyword)),
              );
        const matched = source ? found.filter((p) => p.subscriptionId === source) : found;
        if (sortBy === 'original') return matched;
        return [...matched].sort((a, b) => {
            if (Boolean(a.isBuiltin) !== Boolean(b.isBuiltin)) {
                return a.isBuiltin ? -1 : 1;
            }
            if (sortBy === 'protocol' && a.protocol !== b.protocol)
                return a.protocol.localeCompare(b.protocol);
            if (sortBy === 'latency') {
                const ms = (p: ManagedProxy) =>
                    p.exitInfo?.status === 'ready' ? (p.exitInfo.latencyMs ?? Infinity) : Infinity;
                if (ms(a) !== ms(b)) return ms(a) - ms(b);
            }
            if (sortBy === 'status') {
                const order = { running: 0, error: 1, stopped: 2 };
                const difference = order[a.status] - order[b.status];
                if (difference) return difference;
            }
            return a.name.localeCompare(b.name, 'zh-CN');
        });
    }, [proxies, search, statusFilter, sortBy, source]);

    const {
        containerRef: tableWrapRef,
        visibleItems: visibleProxies,
        startIndex,
        topSpacerHeight,
        bottomSpacerHeight,
        isVirtualized,
        scrollToIndex,
    } = useVirtualRows(filtered, {
        rowHeight: 50,
        overscan: 8,
        threshold: 80,
    });
    const { selected: selectedProxy, rowProps } = useTableSelection(
        filtered,
        selectedProxyId,
        onSelectProxy,
        () => onToggleDetails(true),
        scrollToIndex,
    );


    const runningCount = useMemo(
        () => proxies.filter((proxy) => proxy.status === 'running').length,
        [proxies],
    );

    const envBindingsByProxy = useMemo(() => {
        const map = new Map<string, ChromeEnvironment[]>();
        environments.forEach((env) => {
            if (!env.proxyId) return;
            const list = map.get(env.proxyId) || [];
            list.push(env);
            map.set(env.proxyId, list);
        });
        return map;
    }, [environments]);

    const runAction = async (key: string, action: () => Promise<unknown>) => {
        if (busy) return;
        setBusy(key);
        try {
            await action();
            onRefreshProxies();
        } catch (error) {
            showNotification('error', errorMessage(error));
        } finally {
            setBusy('');
        }
    };

    const handleToggleService = (proxy: ManagedProxy) => {
        const running = proxy.status === 'running';
        void runAction(proxy.id, () =>
            running ? proxyApi.stop(proxy.id) : proxyApi.start(proxy.id),
        );
    };

    const refreshExitInfo = async (proxy: ManagedProxy) => {
        if (
            proxy.status !== 'running' ||
            proxy.exitInfo?.status === 'checking' ||
            exitRequests.current.has(proxy.id)
        ) {
            return;
        }
        exitRequests.current.add(proxy.id);
        setRefreshingExitIds(new Set(exitRequests.current));
        try {
            await proxyApi.refreshExitInfo(proxy.id);
        } catch (error) {
            showNotification('error', errorMessage(error));
        } finally {
            exitRequests.current.delete(proxy.id);
            setRefreshingExitIds(new Set(exitRequests.current));
            onRefreshProxies();
        }
    };

    const handleBatchImport = async () => {
        if (!batchText.trim() || busy) return;
        setBusy('batch-import');
        setBatchResult(null);
        try {
            const result = await proxyApi.batchImport({
                text: batchText,
                namePrefix: batchPrefix.trim() || t('代理', 'Proxy'),
                skipDuplicates: batchSkipDuplicates,
            });
            setBatchResult(result);
            onRefreshProxies();
            if (result.imported.length > 0 && result.errors.length === 0) {
                showNotification(
                    'success',
                    isEn
                        ? `Imported ${result.imported.length} proxy(ies)${
                              result.skippedDuplicates.length > 0
                                  ? ` (${result.skippedDuplicates.length} duplicate(s) skipped)`
                                  : ''
                          }`
                        : `成功导入 ${result.imported.length} 个代理${
                              result.skippedDuplicates.length > 0
                                  ? `（已跳过 ${result.skippedDuplicates.length} 个重复项）`
                                  : ''
                          }`,
                );
                if (result.skippedDuplicates.length === 0) {
                    setBatchImportOpen(false);
                    setBatchText('');
                }
            } else if (result.imported.length > 0) {
                showNotification(
                    'warning',
                    isEn
                        ? `Imported ${result.imported.length} proxy(ies), ${result.errors.length} line(s) failed`
                        : `导入 ${result.imported.length} 个代理，${result.errors.length} 行失败`,
                );
            } else if (
                result.skippedDuplicates.length > 0 &&
                result.errors.length === 0
            ) {
                showNotification(
                    'info',
                    isEn
                        ? `All ${result.skippedDuplicates.length} proxy(ies) already exist; none imported`
                        : `全部 ${result.skippedDuplicates.length} 条代理已存在，未重复导入`,
                );
            } else {
                showNotification(
                    'error',
                    t(
                        '未导入任何有效代理，请检查格式',
                        'No valid proxies imported. Please check the format.',
                    ),
                );
            }
        } catch (error) {
            showNotification('error', errorMessage(error));
        } finally {
            setBusy('');
        }
    };

    const handleBatchCheck = async (targets: ManagedProxy[]) => {
        if (busy || batchChecking || targets.length === 0) return;
        setBatchChecking({ done: 0, total: targets.length });
        let okCount = 0;
        let failCount = 0;
        let done = 0;
        const concurrency = 3;
        let cursor = 0;

        const worker = async () => {
            while (cursor < targets.length) {
                const target = targets[cursor++];
                try {
                    if (target.status !== 'running') {
                        await proxyApi.start(target.id);
                    }
                    const exit = await proxyApi.refreshExitInfo(target.id);
                    if (exit?.status === 'ready') okCount += 1;
                    else failCount += 1;
                } catch {
                    failCount += 1;
                } finally {
                    done += 1;
                    setBatchChecking({ done, total: targets.length });
                    onRefreshProxies();
                }
            }
        };

        try {
            await Promise.all(
                Array.from(
                    { length: Math.min(concurrency, targets.length) },
                    () => worker(),
                ),
            );
            showNotification(
                failCount === 0 ? 'success' : 'warning',
                isEn
                    ? `Batch health check done: ${okCount} healthy${failCount > 0 ? `, ${failCount} failed` : ''}`
                    : `批量测活完成：${okCount} 个可用${failCount > 0 ? `，${failCount} 个检测失败` : ''}`,
            );
        } finally {
            setBatchChecking(null);
            onRefreshProxies();
        }
    };

    const openEditor = async (proxy?: ManagedProxy) => {
        if (busy) return;
        modeDrafts.current = {};
        setFormError('');
        if (!proxy) {
            setEditor(createEmptyProxyEditor());
            return;
        }
        setBusy(`edit:${proxy.id}`);
        try {
            const details = await proxyApi.getEditor(proxy.id);
            const isBuiltin = Boolean(proxy.isBuiltin || details.isBuiltin);
            const resolvedIpVersion =
                details.ipVersion ||
                proxy.ipVersion ||
                (details.mode === 'direct'
                    ? details.preferIpv4 === false
                        ? 'dual'
                        : 'ipv4'
                    : 'dual');
            setEditor({
                ...createEmptyProxyEditor(),
                id: proxy.id,
                isBuiltin,
                name: proxy.name,
                mode:
                    details.mode === 'direct'
                        ? 'direct'
                        : details.mode === 'json'
                          ? 'paste'
                          : 'simple',
                protocol:
                    proxy.protocol === 'https' || proxy.protocol === 'socks5'
                        ? proxy.protocol
                        : 'http',
                host: proxy.host,
                port: proxy.port ? String(proxy.port) : '',
                username: proxy.username,
                hasPassword: details.mode === 'simple' && proxy.hasPassword,
                config: details.config || '',
                rotationUrl: details.rotationUrl || '',
                interfaceName:
                    details.interfaceName ||
                    proxy.interfaceName ||
                    (isBuiltin ? 'auto' : ''),
                dnsPreset: details.dnsPreset || proxy.dnsPreset || 'alidns',
                ipVersion: resolvedIpVersion,
                preferIpv4: resolvedIpVersion === 'ipv4',
            });
            if (details.mode === 'direct') {
                void refreshNetworkInterfaces(false);
            }
        } catch (error) {
            showNotification('error', errorMessage(error));
        } finally {
            setBusy('');
        }
    };

    const openNewDirectEditor = () => {
        if (busy) return;
        modeDrafts.current = {};
        setFormError('');
        setEditor({
            ...createEmptyProxyEditor(),
            mode: 'direct',
            isBuiltin: false,
            interfaceName: '',
            dnsPreset: 'alidns',
            ipVersion: 'ipv4',
            preferIpv4: true,
        });
        void refreshNetworkInterfaces(true);
    };

    const transferPasteToBatch = (text: string) => {
        closeEditor();
        setBatchResult(null);
        setBatchText(text);
        setBatchImportOpen(true);
    };

    const switchEditorMode = async (mode: ProxyEditorState['mode']) => {
        if (!editor || busy || editor.mode === mode || editor.mode === 'direct')
            return;
        if (mode === 'direct') return;
        setFormError('');
        modeDrafts.current[editor.mode] = editor;
        const cached = modeDrafts.current[mode];
        const next: ProxyEditorState = {
            ...(cached || createEmptyProxyEditor()),
            id: editor.id,
            isBuiltin: editor.isBuiltin,
            name: editor.name,
            rotationUrl: editor.rotationUrl,
            ipVersion: editor.ipVersion,
            mode,
        };
        if (cached || mode !== 'paste' || !editor.id) {
            setEditor(next);
            return;
        }
        setBusy('convert');
        try {
            const details = await proxyApi.getEditor(editor.id, true);
            setEditor({
                ...next,
                config: details.config || '',
                ipVersion: details.ipVersion || editor.ipVersion,
                rotationUrl: details.rotationUrl || editor.rotationUrl,
            });
        } catch (error) {
            setFormError(errorMessage(error));
        } finally {
            setBusy('');
        }
    };

    const saveProxy = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!editor || busy) return;
        setFormError('');
        setBusy('save');

        let input: ProxyInput;
        const identity = {
            id: editor.id,
            name: editor.name.trim(),
            rotationUrl: editor.rotationUrl.trim(),
            ipVersion: editor.ipVersion,
        };
        if (editor.mode === 'direct') {
            input = {
                id: editor.id,
                name: editor.isBuiltin
                    ? isEn
                        ? 'Direct (Bypass TUN)'
                        : '本机直连'
                    : editor.name.trim(),
                mode: 'direct',
                interfaceName:
                    editor.interfaceName.trim() ||
                    (editor.isBuiltin ? 'auto' : ''),
                dnsPreset: editor.dnsPreset,
                ipVersion: editor.ipVersion,
                preferIpv4: editor.ipVersion === 'ipv4',
            };
        } else if (editor.mode === 'paste') {
            input = {
                ...identity,
                mode: 'paste',
                config: editor.config,
            };
        } else {
            input = {
                ...identity,
                mode: 'simple',
                protocol: editor.protocol,
                host: editor.host.trim(),
                port: Number(editor.port),
                username: editor.clearCredentials ? '' : editor.username,
            };
            if (editor.clearCredentials) {
                input.password = '';
            } else if (!editor.hasPassword || editor.password) {
                input.password = editor.password;
            }
        }

        try {
            const saved = await proxyApi.save(input);
            closeEditor();
            onSelectProxy(saved.id);
            onRefreshProxies();
            showNotification(
                'success',
                t(
                    'sing-box 校验通过，代理配置已保存',
                    'Validated with sing-box and saved proxy config',
                ),
            );
        } catch (error) {
            setFormError(errorMessage(error));
        } finally {
            setBusy('');
        }
    };

    const loadConfig = async (id: string, reveal = false) => {
        const reqId = ++configRequestRef.current;
        setConfigProxyId(id);
        setConfigView(null);
        setConfigError('');
        setConfigLoading(true);
        try {
            const view = await proxyApi.getConfig(id, reveal);
            if (reqId === configRequestRef.current) {
                setConfigView(view);
            }
        } catch (error) {
            if (reqId === configRequestRef.current) {
                setConfigError(errorMessage(error));
            }
        } finally {
            if (reqId === configRequestRef.current) {
                setConfigLoading(false);
            }
        }
    };

    const closeConfig = () => {
        configRequestRef.current += 1;
        setConfigProxyId(null);
        setConfigView(null);
        setConfigError('');
        setConfigLoading(false);
    };

    const copyConfig = async () => {
        if (!configView) return;
        try {
            await navigator.clipboard.writeText(configView.json);
            showNotification(
                'success',
                configView.redacted
                    ? t('已复制脱敏配置', 'Copied redacted config')
                    : t(
                          '已复制完整配置（包含认证信息）',
                          'Copied full config (including credentials)',
                      ),
            );
        } catch {
            showNotification(
                'error',
                t(
                    '无法访问剪贴板，请手动选中复制',
                    'Clipboard unavailable. Please select and copy manually.',
                ),
            );
        }
    };

    const openContextMenu = (event: React.MouseEvent, proxy: ManagedProxy) => {
        event.preventDefault();
        onSelectProxy(proxy.id);
        const row = event.currentTarget as HTMLElement;
        row.focus({ preventScroll: true });
        const bounds = row.getBoundingClientRect();
        const keyboard = event.clientX === 0 && event.clientY === 0;
        setContextMenu({
            proxy,
            x: keyboard ? bounds.left + 8 : event.clientX,
            y: keyboard ? bounds.bottom : event.clientY,
        });
    };

    const startAssignProxy = (proxy: ManagedProxy) => {
        setAssignProxy(proxy);
        setAssignEnvironmentId('');
    };

    const confirmAssignProxy = () => {
        if (!assignProxy || !assignEnvironmentId) return;
        const proxyId = assignProxy.id;
        void runAction('assign', async () => {
            await environmentApi.update(assignEnvironmentId, { proxyId });
            await onEnvironmentChanged();
            setAssignProxy(null);
            showNotification(
                'success',
                t(
                    '已分配代理，下次启动此环境时自动启用',
                    'Proxy assigned — takes effect on next launch',
                ),
            );
        });
    };

    const confirmDeleteProxy = () => {
        if (!deleteProxy) return;
        const targetId = deleteProxy.id;
        void runAction('delete', async () => {
            await proxyApi.remove(targetId);
            if (selectedProxyId === targetId) {
                onSelectProxy(null);
            }
            setDeleteProxy(null);
            showNotification('success', t('代理已删除', 'Proxy deleted'));
        });
    };

    const activeSelectedProxyIds = useMemo(() => {
        const selectable = new Set(
            proxies.filter((p) => !p.isBuiltin).map((p) => p.id),
        );
        return Array.from(selectedProxyIds).filter((id) => selectable.has(id));
    }, [selectedProxyIds, proxies]);

    const toggleSelectProxyId = (id: string) => {
        setSelectedProxyIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const toggleSelectAllFilteredProxies = () => {
        const filteredIds = filtered
            .filter((p) => !p.isBuiltin)
            .map((p) => p.id);
        const allChecked =
            filteredIds.length > 0 &&
            filteredIds.every((id) => selectedProxyIds.has(id));
        setSelectedProxyIds((prev) => {
            const next = new Set(prev);
            filteredIds.forEach((id) => {
                if (allChecked) next.delete(id);
                else next.add(id);
            });
            return next;
        });
    };

    const clearSelectedProxyIds = () => setSelectedProxyIds(new Set());

    const handleBatchRemoveSelected = (ids: string[]) => {
        if (ids.length === 0) return;
        void runAction('batch-remove', async () => {
            const res = await proxyApi.batchRemove(ids);
            const remaining = new Set(res.remainingIds || []);
            setSelectedProxyIds(remaining);
            if (selectedProxyId && ids.includes(selectedProxyId) && !remaining.has(selectedProxyId)) {
                onSelectProxy(null);
            }
            const counts = [isEn ? `Removed ${res.removedCount}` : `已删除 ${res.removedCount} 个代理`];
            if (res.skippedInUseCount) {
                counts.push(isEn ? `${res.skippedInUseCount} active or bound` : `${res.skippedInUseCount} 个正在运行或已绑定`);
            }
            if (res.failedCount) {
                counts.push(isEn ? `${res.failedCount} failed` : `${res.failedCount} 个删除失败`);
            }
            const severity = remaining.size ? (res.removedCount ? 'warning' : 'error') : 'success';
            showNotification(severity, counts.join(isEn ? ', ' : '，'));
        });
    };

    const handleRotateProxyIp = (proxy: ManagedProxy) => {
        void runAction(`rotate:${proxy.id}`, async () => {
            await proxyApi.rotateIp(proxy.id);
            showNotification(
                'success',
                isEn
                    ? `Triggered IP rotation for "${proxy.name}"`
                    : `已触发「${proxy.name}」更换出口 IP`,
            );
        });
    };

    return {
        source,
        setSource,
        search,
        setSearch,
        statusFilter,
        setStatusFilter,
        sortBy,
        setSortBy,
        nameWidth,
        setNameWidth,
        busy,
        refreshingExitIds,
        filtered,
        selectedProxy,
        rowProps,
        tableWrapRef,
        visibleProxies,
        startIndex,
        topSpacerHeight,
        bottomSpacerHeight,
        isVirtualized,
        runningCount,
        envBindingsByProxy,
        handleToggleService,
        refreshExitInfo,
        handleRotateProxyIp,
        selectedProxyIds,
        activeSelectedProxyIds,
        toggleSelectProxyId,
        toggleSelectAllFilteredProxies,
        clearSelectedProxyIds,
        handleBatchRemoveSelected,
        editor,
        setEditor,
        closeEditor,
        networkInterfaces,
        loadingInterfaces,
        refreshNetworkInterfaces,
        formError,
        openEditor,
        openNewDirectEditor,
        transferPasteToBatch,
        switchEditorMode,
        saveProxy,
        configProxyId,
        configView,
        configLoading,
        configError,
        loadConfig,
        closeConfig,
        copyConfig,
        batchImportOpen,
        setBatchImportOpen,
        batchText,
        setBatchText,
        batchPrefix,
        setBatchPrefix,
        batchSkipDuplicates,
        setBatchSkipDuplicates,
        batchResult,
        setBatchResult,
        handleBatchImport,
        batchChecking,
        handleBatchCheck,
        assignProxy,
        setAssignProxy,
        assignEnvironmentId,
        setAssignEnvironmentId,
        startAssignProxy,
        confirmAssignProxy,
        deleteProxy,
        setDeleteProxy,
        confirmDeleteProxy,
        contextMenu,
        setContextMenu,
        openContextMenu,
    };
}
