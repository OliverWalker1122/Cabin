import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    Badge,
    Button,
    Checkbox,
    DrawerBody,
    DrawerFooter,
    DrawerHeader,
    DrawerHeaderTitle,
    Field,
    Input,
    MessageBar,
    MessageBarActions,
    MessageBarBody,
    OverlayDrawer,
    Select,
    Tab,
    TabList,
    Textarea,
    Tooltip,
    makeStyles,
    tokens,
} from '@fluentui/react-components';
import {
    AddRegular,
    ArrowClockwiseRegular,
    ArrowImportRegular,
    ChevronDownRegular,
    ChevronRightRegular,
    DismissRegular,
} from '@fluentui/react-icons';
import {
    DirectDnsPreset,
    NetworkInterfaceOption,
    ProxyCoreInfo,
    ProxyEditorState,
    ProxyIpVersion,
    SimpleProxyInput,
} from '../../types';
import {
    PROXY_JSON_EXAMPLE,
    PROXY_PASTE_PLACEHOLDER,
    PROXY_PASTE_PLACEHOLDER_EN,
    PROXY_YAML_EXAMPLE,
    createEmptyProxyEditor,
    detectPasteProxyFormat,
    extractSuggestedProxyName,
    formatIpVersionLabel,
} from '../../utils/proxyEditor';
import { useI18n } from '../../i18n';
import InfoTip from '../common/InfoTip';

export type { ProxyEditorState };
export { PROXY_JSON_EXAMPLE, PROXY_YAML_EXAMPLE, createEmptyProxyEditor };

interface ProxyEditorDrawerProps {
    editor: ProxyEditorState | null;
    onChange: (next: ProxyEditorState) => void;
    onSwitchMode: (mode: ProxyEditorState['mode']) => Promise<void>;
    onSubmit: (event: React.FormEvent) => Promise<void>;
    onClose: () => void;
    onTransferToBatch?: (text: string) => void;
    onAddCustomDirect?: () => void;
    formError: string;
    busy: string;
    coreInfo: ProxyCoreInfo | null;
    networkInterfaces: NetworkInterfaceOption[];
    loadingInterfaces: boolean;
    onRefreshNetworkInterfaces: () => void;
}

const useStyles = makeStyles({
    drawer: {
        width: 'min(540px, 94vw)',
    },
    form: {
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        paddingBottom: '12px',
    },
    rowTwo: {
        display: 'grid',
        gridTemplateColumns: '1fr 120px',
        gap: '10px',
    },
    help: {
        margin: 0,
        fontSize: 'var(--mc-font-size-meta)',
        lineHeight: '1.55',
        color: tokens.colorNeutralForeground3,
    },
    codeInput: {
        fontFamily: tokens.fontFamilyMonospace,
        fontSize: 'var(--mc-font-size-meta)',
    },
    detectRow: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        marginTop: '6px',
        minHeight: '22px',
    },
    advancedPanel: {
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        marginTop: '8px',
        paddingLeft: '4px',
    },
    footer: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        width: '100%',
        gap: '8px',
        borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
        paddingTop: '12px',
    },
});

const ProxyEditorDrawer: React.FC<ProxyEditorDrawerProps> = ({
    editor,
    onChange,
    onSwitchMode,
    onSubmit,
    onClose,
    onTransferToBatch,
    onAddCustomDirect,
    formError,
    busy,
    coreInfo,
    networkInterfaces,
    loadingInterfaces,
    onRefreshNetworkInterfaces,
}) => {
    const styles = useStyles();
    const { isEn, t } = useI18n();
    const formRef = useRef<HTMLFormElement>(null);
    const errorRef = useRef<HTMLDivElement>(null);
    const nameTouchedRef = useRef(false);
    const [advancedOpen, setAdvancedOpen] = useState(false);
    const [showVirtualInterfaces, setShowVirtualInterfaces] = useState(false);

    const editorOpen = editor !== null;
    const editorId = editor?.id;
    const editorMode = editor?.mode;
    const editorIsBuiltin = Boolean(editor?.isBuiltin);

    useEffect(() => {
        if (formError) errorRef.current?.focus();
    }, [formError]);

    useEffect(() => {
        if (!editorOpen) {
            setAdvancedOpen(false);
            setShowVirtualInterfaces(false);
            nameTouchedRef.current = false;
        } else {
            nameTouchedRef.current = Boolean(editorId || editorIsBuiltin);
            setAdvancedOpen(
                editorMode !== 'direct' &&
                    Boolean(editor?.ipVersion && editor.ipVersion !== 'dual'),
            );
        }
    }, [editorOpen, editorId, editorIsBuiltin, editorMode]); // eslint-disable-line react-hooks/exhaustive-deps

    const pasteDetection = useMemo(
        () =>
            editor?.mode === 'paste'
                ? detectPasteProxyFormat(editor.config)
                : { kind: 'empty' as const },
        [editor?.mode, editor?.config],
    );

    const detectedBadgeText = useMemo(() => {
        if (pasteDetection.kind === 'empty' || pasteDetection.kind === 'batch') {
            return '';
        }
        const proto = pasteDetection.protocol
            ? ` · ${pasteDetection.protocol}`
            : '';
        if (pasteDetection.kind === 'clash-yaml') {
            return t(`已识别：Clash YAML${proto}`, `Detected: Clash YAML${proto}`);
        }
        if (pasteDetection.kind === 'clash-json') {
            return t(`已识别：Clash JSON${proto}`, `Detected: Clash JSON${proto}`);
        }
        if (pasteDetection.kind === 'singbox-json') {
            return t(
                `已识别：sing-box JSON${proto}`,
                `Detected: sing-box JSON${proto}`,
            );
        }
        if (pasteDetection.kind === 'uri') {
            return t(
                `已识别：${pasteDetection.protocol || ''} 分享链接`.replace(
                    '： ',
                    '：',
                ),
                `Detected: ${pasteDetection.protocol || ''} share URI`.replace(
                    ':  ',
                    ': ',
                ),
            );
        }
        if (pasteDetection.kind === 'simple') {
            return t(
                `已识别：${pasteDetection.protocol || 'HTTP'} 代理地址`,
                `Detected: ${pasteDetection.protocol || 'HTTP'} proxy line`,
            );
        }
        return '';
    }, [pasteDetection, t]);

    const applySuggestedName = (
        nextEditor: ProxyEditorState,
        text: string,
    ): ProxyEditorState => {
        if (!nextEditor.id && !nameTouchedRef.current) {
            const suggested = extractSuggestedProxyName(text, 'paste');
            if (suggested) {
                return { ...nextEditor, name: suggested };
            }
        }
        return nextEditor;
    };

    const visibleInterfaces = networkInterfaces.filter(
        (item) => showVirtualInterfaces || item.isPhysical,
    );
    const savedMissingInterface =
        editor?.mode === 'direct' &&
        editor.interfaceName &&
        editor.interfaceName !== 'auto' &&
        !visibleInterfaces.some((item) => item.name === editor.interfaceName);

    const drawerTitle =
        editor?.mode === 'direct'
            ? editor.isBuiltin
                ? t('本机直连设置', 'Direct Connection Settings')
                : editor.id
                  ? t('编辑直连代理', 'Edit Direct Proxy')
                  : t('新增指定网卡直连', 'Add Adapter-Bound Direct')
            : editor?.id
              ? t('编辑代理配置', 'Edit Proxy')
              : t('添加代理', 'Add Proxy');

    return (
        <OverlayDrawer
            position="end"
            open={editor !== null}
            modalType="modal"
            className={styles.drawer}
            onOpenChange={(_, data) => {
                if (!data.open && !busy) onClose();
            }}
        >
            <DrawerHeader>
                <DrawerHeaderTitle
                    action={
                        <Button
                            appearance="subtle"
                            aria-label={t('关闭编辑面板', 'Close editor')}
                            icon={<DismissRegular />}
                            disabled={!!busy}
                            onClick={onClose}
                        />
                    }
                >
                    {drawerTitle}
                </DrawerHeaderTitle>
            </DrawerHeader>

            <DrawerBody>
                {editor && (
                    <form
                        ref={formRef}
                        className={styles.form}
                        onSubmit={(event) => void onSubmit(event)}
                    >
                        {coreInfo && !coreInfo.available && (
                            <MessageBar intent="error" layout="multiline">
                                <MessageBarBody>
                                    {t(
                                        'sing-box 不可用。请前往“设置 → 组件”安装后再保存。',
                                        'sing-box core is unavailable. Install it in Settings to validate and save proxies.',
                                    )}
                                </MessageBarBody>
                            </MessageBar>
                        )}

                        {formError && (
                            <MessageBar
                                ref={errorRef}
                                tabIndex={-1}
                                intent="error"
                                layout="multiline"
                            >
                                <MessageBarBody>
                                    {isEn
                                        ? `${formError} (Your unsaved input is preserved — adjust and retry.)`
                                        : `${formError}（当前编辑内容已保留，修正后可直接重新校验保存）`}
                                </MessageBarBody>
                            </MessageBar>
                        )}

                        {!editor.isBuiltin && (
                            <Field label={t('代理名称', 'Proxy Name')} required>
                                <Input
                                    required
                                    maxLength={80}
                                    value={editor.name}
                                    placeholder={
                                        editor.mode === 'direct'
                                            ? t(
                                                  '例如：电信宽带、联通直连',
                                                  'e.g., Fiber Direct, USB Modem',
                                              )
                                            : t(
                                                  '例如：美国住宅、香港专线',
                                                  'e.g., US Residential, HK Direct',
                                              )
                                    }
                                    autoComplete="off"
                                    onChange={(_, data) => {
                                        nameTouchedRef.current = true;
                                        onChange({ ...editor, name: data.value });
                                    }}
                                />
                            </Field>
                        )}

                        {editor.mode !== 'direct' && (
                            <Field
                                label={
                                    <span
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '5px',
                                        }}
                                    >
                                        {t('配置方式', 'Input Mode')}
                                        <InfoTip
                                            content={t(
                                                '粘贴配置会自动识别主流协议链接、Clash YAML 与 sing-box JSON；切换方式会保留草稿，保存时仅使用当前方式。',
                                                'Paste Config auto-detects share URIs, Clash YAML, and sing-box JSON. Switching modes keeps your draft and saves only the active mode.',
                                            )}
                                        />
                                    </span>
                                }
                            >
                                <TabList
                                    aria-label={t('代理配置方式', 'Proxy input mode')}
                                    size="small"
                                    selectedValue={editor.mode}
                                    onTabSelect={(_, data) =>
                                        void onSwitchMode(
                                            data.value as ProxyEditorState['mode'],
                                        )
                                    }
                                >
                                    <Tab value="paste" disabled={!!busy}>
                                        {t('粘贴配置', 'Paste Config')}
                                    </Tab>
                                    <Tab value="simple" disabled={!!busy}>
                                        {t('手动填写', 'Manual Form')}
                                    </Tab>
                                </TabList>
                            </Field>
                        )}

                        {editor.mode === 'paste' && (
                            <Field
                                label={
                                    <span
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '5px',
                                        }}
                                    >
                                        {t('代理配置', 'Proxy Config')}
                                        <InfoTip
                                            content={t(
                                                '自动识别 http://、https://、socks5://、主机:端口(:账号:密码)，vless://、vmess://、trojan://、ss://、hy2://、tuic:// 分享链接，以及 Clash、Mihomo YAML（块格式或单行流式）与 sing-box JSON；保存前自动校验并加密存储',
                                                'Auto-detects http://, https://, socks5://, host:port(:user:pass), vless://, vmess://, trojan://, ss://, hy2://, tuic:// share URIs, plus Clash and Mihomo YAML (block or flow) and sing-box JSON; validated and encrypted locally.',
                                            )}
                                        />
                                    </span>
                                }
                                required
                            >
                                <Textarea
                                    required
                                    rows={11}
                                    resize="vertical"
                                    textarea={{
                                        className: styles.codeInput,
                                        spellCheck: false,
                                    }}
                                    value={editor.config}
                                    placeholder={
                                        isEn
                                            ? PROXY_PASTE_PLACEHOLDER_EN
                                            : PROXY_PASTE_PLACEHOLDER
                                    }
                                    onChange={(_, data) =>
                                        onChange(
                                            applySuggestedName(
                                                {
                                                    ...editor,
                                                    config: data.value,
                                                },
                                                data.value,
                                            ),
                                        )
                                    }
                                />

                                {pasteDetection.kind === 'batch' && (
                                    <MessageBar
                                        intent="info"
                                        layout="multiline"
                                        style={{ marginTop: '8px' }}
                                    >
                                        <MessageBarBody>
                                            {isEn
                                                ? `Detected ${pasteDetection.count || 'multiple'} proxy entries. Use Batch Import to add them all at once.`
                                                : `检测到 ${pasteDetection.count || '多'} 条代理配置，可直接转到「批量导入」一次导入。`}
                                        </MessageBarBody>
                                        {onTransferToBatch && (
                                            <MessageBarActions>
                                                <Button
                                                    size="small"
                                                    appearance="primary"
                                                    icon={<ArrowImportRegular />}
                                                    disabled={!!busy}
                                                    onClick={() =>
                                                        onTransferToBatch(
                                                            editor.config,
                                                        )
                                                    }
                                                >
                                                    {t(
                                                        '转到批量导入',
                                                        'Batch Import',
                                                    )}
                                                </Button>
                                            </MessageBarActions>
                                        )}
                                    </MessageBar>
                                )}

                                {detectedBadgeText && (
                                    <div className={styles.detectRow}>
                                        <Badge
                                            size="small"
                                            appearance="tint"
                                            color="informative"
                                        >
                                            {detectedBadgeText}
                                        </Badge>
                                    </div>
                                )}
                            </Field>
                        )}

                        {editor.mode === 'simple' && (
                            <>
                                <Field
                                    label={
                                        <span
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                            }}
                                        >
                                            {t('协议', 'Protocol')}
                                            <InfoTip
                                                content={t(
                                                    '适合分字段填写 HTTP、HTTPS 或 SOCKS5 代理（密码含特殊字符时无需手动转义）；VLESS、VMess、Trojan、Shadowsocks、Hysteria2、TUIC 请直接切到「粘贴配置」导入。',
                                                    'Best for entering HTTP, HTTPS, or SOCKS5 fields separately without URL-escaping passwords. For VLESS, VMess, Trojan, Shadowsocks, Hysteria2, or TUIC, use Paste Config.',
                                                )}
                                            />
                                        </span>
                                    }
                                    required
                                >
                                    <Select
                                        value={editor.protocol}
                                        onChange={(_, data) =>
                                            onChange({
                                                ...editor,
                                                protocol:
                                                    data.value as SimpleProxyInput['protocol'],
                                            })
                                        }
                                    >
                                        <option value="http">HTTP</option>
                                        <option value="https">HTTPS</option>
                                        <option value="socks5">SOCKS5</option>
                                    </Select>
                                </Field>

                                <div className={styles.rowTwo}>
                                    <Field label={t('服务器地址', 'Host')} required>
                                        <Input
                                            required
                                            value={editor.host}
                                            placeholder={t(
                                                'proxy.example.com 或 IP',
                                                'proxy.example.com or IP',
                                            )}
                                            autoComplete="off"
                                            spellCheck={false}
                                            onChange={(_, data) =>
                                                onChange({
                                                    ...editor,
                                                    host: data.value,
                                                })
                                            }
                                        />
                                    </Field>
                                    <Field label={t('端口', 'Port')} required>
                                        <Input
                                            required
                                            type="number"
                                            min={1}
                                            max={65535}
                                            step={1}
                                            value={editor.port}
                                            placeholder="8080"
                                            onChange={(_, data) =>
                                                onChange({
                                                    ...editor,
                                                    port: data.value,
                                                })
                                            }
                                        />
                                    </Field>
                                </div>

                                <Field label={t('用户名（可选）', 'Username (Optional)')}>
                                    <Input
                                        disabled={editor.clearCredentials}
                                        value={editor.username}
                                        autoComplete="off"
                                        spellCheck={false}
                                        onChange={(_, data) =>
                                            onChange({
                                                ...editor,
                                                username: data.value,
                                            })
                                        }
                                    />
                                </Field>

                                <Field label={t('密码（可选）', 'Password (Optional)')}>
                                    <Input
                                        type="password"
                                        disabled={editor.clearCredentials}
                                        value={editor.password}
                                        placeholder={
                                            editor.hasPassword
                                                ? t(
                                                      '已保存密码，留空保持不变',
                                                      'Password saved — leave blank to keep',
                                                  )
                                                : t('输入代理密码', 'Enter proxy password')
                                        }
                                        autoComplete="new-password"
                                        onChange={(_, data) =>
                                            onChange({
                                                ...editor,
                                                password: data.value,
                                            })
                                        }
                                    />
                                </Field>

                                {editor.id && (
                                    <Checkbox
                                        checked={editor.clearCredentials}
                                        label={t(
                                            '清除用户名和密码，改为无需认证',
                                            'Clear username and password (no auth)',
                                        )}
                                        onChange={(_, data) =>
                                            onChange({
                                                ...editor,
                                                clearCredentials: Boolean(
                                                    data.checked,
                                                ),
                                                password: '',
                                            })
                                        }
                                    />
                                )}
                            </>
                        )}

                        {editor.mode === 'direct' && (
                            <>
                                <Field
                                    label={
                                        <span
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                            }}
                                        >
                                            {t('绑定网卡', 'Bound Network Adapter')}
                                            <InfoTip
                                                content={t(
                                                    '直接绑定所选物理网卡出网，绕过系统 TUN 代理并使用绑定的加密 DNS（DoH）解析域名；自动模式会在启动时锁定当下在线的推荐物理网卡。运行期间若该网卡断开或更换，会自动阻断连接，不会回退到系统 TUN。',
                                                    'Binds outbound traffic directly to a physical adapter to bypass system TUN proxies with adapter-bound DoH. Auto mode locks the active physical adapter at launch. Disconnects fail closed without falling back to TUN.',
                                                )}
                                            />
                                        </span>
                                    }
                                    required
                                >
                                    <div
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '8px',
                                        }}
                                    >
                                        <Select
                                            required={!editor.isBuiltin}
                                            style={{ flex: 1 }}
                                            value={editor.interfaceName}
                                            disabled={!!busy}
                                            onChange={(_, data) =>
                                                onChange({
                                                    ...editor,
                                                    interfaceName: data.value,
                                                })
                                            }
                                        >
                                            {editor.isBuiltin ? (
                                                <option value="auto">
                                                    {t(
                                                        '自动选择推荐物理网卡（推荐）',
                                                        'Auto-select recommended physical adapter (Recommended)',
                                                    )}
                                                </option>
                                            ) : (
                                                <option value="">
                                                    {loadingInterfaces
                                                        ? t(
                                                              '正在读取本机网卡…',
                                                              'Detecting network adapters…',
                                                          )
                                                        : t(
                                                              '请选择物理网卡',
                                                              'Select a physical adapter',
                                                          )}
                                                </option>
                                            )}
                                            {savedMissingInterface && (
                                                <option
                                                    value={editor.interfaceName}
                                                >
                                                    {isEn
                                                        ? `${editor.interfaceName} (Disconnected)`
                                                        : `${editor.interfaceName}（当前已断开）`}
                                                </option>
                                            )}
                                            {visibleInterfaces.map((iface) => {
                                                const tags = [
                                                    iface.recommended
                                                        ? t('推荐', 'Recommended')
                                                        : '',
                                                    !iface.isPhysical
                                                        ? t('虚拟网卡', 'Virtual')
                                                        : '',
                                                    !iface.isUp
                                                        ? t('未连接', 'Offline')
                                                        : '',
                                                    iface.description || '',
                                                ].filter(Boolean);
                                                const label =
                                                    tags.length > 0
                                                        ? `${iface.name}（${tags.join(' · ')}）`
                                                        : iface.name;
                                                return (
                                                    <option
                                                        key={iface.name}
                                                        value={iface.name}
                                                    >
                                                        {isEn && tags.length > 0
                                                            ? `${iface.name} (${tags.join(' · ')})`
                                                            : label}
                                                    </option>
                                                );
                                            })}
                                        </Select>
                                        <Tooltip
                                            content={t(
                                                '刷新本机网卡列表',
                                                'Refresh network adapters',
                                            )}
                                            relationship="label"
                                        >
                                            <Button
                                                appearance="subtle"
                                                icon={<ArrowClockwiseRegular />}
                                                disabled={
                                                    !!busy || loadingInterfaces
                                                }
                                                aria-label={t(
                                                    '刷新本机网卡列表',
                                                    'Refresh network adapters',
                                                )}
                                                onClick={
                                                    onRefreshNetworkInterfaces
                                                }
                                            />
                                        </Tooltip>
                                    </div>
                                </Field>

                                <div>
                                    <Button
                                        appearance="transparent"
                                        size="small"
                                        aria-expanded={advancedOpen}
                                        icon={
                                            advancedOpen ? (
                                                <ChevronDownRegular />
                                            ) : (
                                                <ChevronRightRegular />
                                            )
                                        }
                                        style={{ paddingLeft: 0 }}
                                        onClick={() =>
                                            setAdvancedOpen((v) => !v)
                                        }
                                    >
                                        {t('高级选项', 'Advanced Options')}
                                    </Button>

                                    {advancedOpen && (
                                        <div className={styles.advancedPanel}>
                                            <Field
                                                label={
                                                    <span
                                                        style={{
                                                            display:
                                                                'inline-flex',
                                                            alignItems:
                                                                'center',
                                                            gap: '5px',
                                                        }}
                                                    >
                                                        {t(
                                                            '出口 IP 协议',
                                                            'Outbound IP Stack',
                                                        )}
                                                        <InfoTip
                                                            content={t(
                                                                '直连默认仅使用 IPv4 以防止暴露家庭宽带的公网 IPv6；可按需切换为双栈或仅 IPv6。',
                                                                'Direct defaults to IPv4-only to avoid exposing a public IPv6 address; switch to dual-stack or IPv6-only if needed.',
                                                            )}
                                                        />
                                                    </span>
                                                }
                                            >
                                                <Select
                                                    value={editor.ipVersion}
                                                    disabled={!!busy}
                                                    onChange={(_, data) => {
                                                        const nextIp =
                                                            data.value as ProxyIpVersion;
                                                        onChange({
                                                            ...editor,
                                                            ipVersion: nextIp,
                                                            preferIpv4:
                                                                nextIp ===
                                                                'ipv4',
                                                        });
                                                    }}
                                                >
                                                    <option value="ipv4">
                                                        {t(
                                                            '仅 IPv4（推荐，屏蔽 IPv6 出口）',
                                                            'IPv4 Only (Recommended, block IPv6)',
                                                        )}
                                                    </option>
                                                    <option value="dual">
                                                        {t(
                                                            '双栈（优先 IPv4）',
                                                            'Dual-stack (Prefer IPv4)',
                                                        )}
                                                    </option>
                                                    <option value="ipv6">
                                                        {t(
                                                            '仅 IPv6（屏蔽 IPv4 出口）',
                                                            'IPv6 Only (Block IPv4)',
                                                        )}
                                                    </option>
                                                </Select>
                                            </Field>

                                            <Field
                                                label={
                                                    <span
                                                        style={{
                                                            display:
                                                                'inline-flex',
                                                            alignItems:
                                                                'center',
                                                            gap: '5px',
                                                        }}
                                                    >
                                                        {t(
                                                            '加密 DNS（DoH）',
                                                            'Encrypted DNS (DoH)',
                                                        )}
                                                        <InfoTip
                                                            content={t(
                                                                '把域名查询装进加密 HTTPS 请求并绑定当前网卡发出，绕过系统 TUN 的 53 端口劫持与假 IP。国内宽带直连推荐阿里或腾讯 DoH。',
                                                                'Sends DNS lookups over HTTPS bound to this adapter to bypass system TUN DNS hijacking and Fake-IP.',
                                                            )}
                                                        />
                                                    </span>
                                                }
                                            >
                                                <Select
                                                    value={editor.dnsPreset}
                                                    disabled={!!busy}
                                                    onChange={(_, data) =>
                                                        onChange({
                                                            ...editor,
                                                            dnsPreset:
                                                                data.value as DirectDnsPreset,
                                                        })
                                                    }
                                                >
                                                    <option value="alidns">
                                                        {t(
                                                            '阿里 DoH（223.5.5.5 · 国内直连推荐）',
                                                            'AliDNS DoH (223.5.5.5 · CN Recommended)',
                                                        )}
                                                    </option>
                                                    <option value="dnspod">
                                                        {t(
                                                            '腾讯 DoH（1.12.12.12）',
                                                            'DNSPod DoH (1.12.12.12)',
                                                        )}
                                                    </option>
                                                    <option value="cloudflare">
                                                        Cloudflare DoH (1.1.1.1)
                                                    </option>
                                                    <option value="google">
                                                        Google DoH (8.8.8.8)
                                                    </option>
                                                </Select>
                                            </Field>

                                            <Checkbox
                                                checked={showVirtualInterfaces}
                                                disabled={!!busy}
                                                label={t(
                                                    '在下拉框中显示虚拟网卡',
                                                    'Show virtual adapters in selector',
                                                )}
                                                onChange={(_, data) =>
                                                    setShowVirtualInterfaces(
                                                        Boolean(data.checked),
                                                    )
                                                }
                                            />
                                        </div>
                                    )}
                                </div>

                                {editor.isBuiltin && onAddCustomDirect && (
                                    <div
                                        style={{
                                            paddingTop: '4px',
                                            borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
                                        }}
                                    >
                                        <Button
                                            appearance="subtle"
                                            size="small"
                                            icon={<AddRegular />}
                                            disabled={!!busy}
                                            onClick={onAddCustomDirect}
                                        >
                                            {t(
                                                '新增指定网卡直连',
                                                'Add another adapter-bound direct',
                                            )}
                                        </Button>
                                    </div>
                                )}
                            </>
                        )}

                        <p className={styles.help}>
                            {editor.mode === 'direct'
                                ? t(
                                      '直连模式直接绑定所选网卡出网，不会经过系统 TUN；分配给环境后下次启动自动生效，网卡断开时自动阻断连接。',
                                      'Direct mode binds outbound traffic to the selected adapter without using system TUN; disconnects fail closed.',
                                  )
                                : t(
                                      '认证信息加密存储在应用数据目录，升级时保留；分配给环境后下次启动浏览器自动生效。',
                                      'Credentials are stored encrypted in the app data directory and take effect on next browser launch.',
                                  )}
                        </p>

                        {editor.mode !== 'direct' && (
                            <>
                                <Field
                                    label={
                                        <span
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                            }}
                                        >
                                            {t(
                                                '换 IP 链接（可选）',
                                                'Rotation URL (Optional)',
                                            )}
                                            <InfoTip
                                                content={t(
                                                    '填写移动或轮换住宅代理供应商提供的换 IP API 链接，可在代理详情一键触发并刷新出口信息',
                                                    'Optional provider webhook URL for 4G mobile or rotating residential proxies to rotate exit IP on demand.',
                                                )}
                                            />
                                        </span>
                                    }
                                >
                                    <Input
                                        type="url"
                                        value={editor.rotationUrl}
                                        placeholder="https://api.provider.example/rotate?token=..."
                                        autoComplete="off"
                                        spellCheck={false}
                                        onChange={(_, data) =>
                                            onChange({
                                                ...editor,
                                                rotationUrl: data.value,
                                            })
                                        }
                                    />
                                </Field>

                                <div>
                                    <div
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '8px',
                                        }}
                                    >
                                        <Button
                                            appearance="transparent"
                                            size="small"
                                            aria-expanded={advancedOpen}
                                            icon={
                                                advancedOpen ? (
                                                    <ChevronDownRegular />
                                                ) : (
                                                    <ChevronRightRegular />
                                                )
                                            }
                                            style={{ paddingLeft: 0 }}
                                            onClick={() =>
                                                setAdvancedOpen((v) => !v)
                                            }
                                        >
                                            {t('高级选项', 'Advanced Options')}
                                        </Button>
                                        {editor.ipVersion !== 'dual' && (
                                            <Badge
                                                size="small"
                                                appearance="tint"
                                                color="informative"
                                            >
                                                {formatIpVersionLabel(
                                                    editor.ipVersion,
                                                    t,
                                                )}
                                            </Badge>
                                        )}
                                    </div>

                                    {advancedOpen && (
                                        <div className={styles.advancedPanel}>
                                            <Field
                                                label={
                                                    <span
                                                        style={{
                                                            display:
                                                                'inline-flex',
                                                            alignItems:
                                                                'center',
                                                            gap: '5px',
                                                        }}
                                                    >
                                                        {t(
                                                            '出口 IP 协议',
                                                            'Outbound IP Stack',
                                                        )}
                                                        <InfoTip
                                                            content={t(
                                                                '默认「双栈」将域名直接交给代理节点解析，兼容节点自带分流；选择「仅 IPv4」或「仅 IPv6」时，会通过代理隧道内的加密 DoH 解析对应协议记录并阻断另一协议（无本地 DNS 泄露）。',
                                                                'Default Dual-stack forwards hostnames directly to the proxy server. IPv4 Only or IPv6 Only resolves via encrypted DoH inside the proxy tunnel (no local DNS leak) and blocks the other IP family.',
                                                            )}
                                                        />
                                                    </span>
                                                }
                                            >
                                                <Select
                                                    value={editor.ipVersion}
                                                    disabled={!!busy}
                                                    onChange={(_, data) =>
                                                        onChange({
                                                            ...editor,
                                                            ipVersion:
                                                                data.value as ProxyIpVersion,
                                                        })
                                                    }
                                                >
                                                    <option value="dual">
                                                        {t(
                                                            '双栈（默认，跟随节点）',
                                                            'Dual-stack (Default)',
                                                        )}
                                                    </option>
                                                    <option value="ipv4">
                                                        {t(
                                                            '仅 IPv4（屏蔽 IPv6 出口）',
                                                            'IPv4 Only (Block IPv6)',
                                                        )}
                                                    </option>
                                                    <option value="ipv6">
                                                        {t(
                                                            '仅 IPv6（屏蔽 IPv4 出口）',
                                                            'IPv6 Only (Block IPv4)',
                                                        )}
                                                    </option>
                                                </Select>
                                            </Field>
                                        </div>
                                    )}
                                </div>
                            </>
                        )}
                    </form>
                )}
            </DrawerBody>

            <DrawerFooter>
                <div className={styles.footer}>
                    <span className={styles.help}>
                        {busy === 'save'
                            ? t('正在执行 sing-box 校验…', 'Validating with sing-box…')
                            : t('保存前自动校验配置', 'Auto-validated before saving')}
                    </span>
                    <div style={{ display: 'flex', gap: '8px' }}>
                        <Button
                            appearance="secondary"
                            disabled={!!busy}
                            onClick={onClose}
                        >
                            {t('取消', 'Cancel')}
                        </Button>
                        <Button
                            appearance="primary"
                            disabled={!!busy || coreInfo?.available === false}
                            onClick={() => formRef.current?.requestSubmit()}
                        >
                            {busy === 'save'
                                ? t('校验并保存中…', 'Validating & Saving…')
                                : t('校验并保存', 'Validate & Save')}
                        </Button>
                    </div>
                </div>
            </DrawerFooter>
        </OverlayDrawer>
    );
};

export default ProxyEditorDrawer;
