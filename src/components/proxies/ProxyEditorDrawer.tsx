import React, { useEffect, useRef, useState } from 'react';
import {
    Button,
    Checkbox,
    DrawerBody,
    DrawerFooter,
    DrawerHeader,
    DrawerHeaderTitle,
    Field,
    Input,
    MessageBar,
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
    ArrowClockwiseRegular,
    ChevronDownRegular,
    ChevronRightRegular,
    DismissRegular,
} from '@fluentui/react-icons';
import {
    DirectDnsPreset,
    NetworkInterfaceOption,
    ProxyCoreInfo,
    ProxyEditorState,
    SimpleProxyInput,
} from '../../types';
import {
    PROXY_JSON_EXAMPLE,
    PROXY_YAML_EXAMPLE,
    createEmptyProxyEditor,
    extractSuggestedProxyName,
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
    jsonInput: {
        fontFamily: tokens.fontFamilyMonospace,
        fontSize: 'var(--mc-font-size-meta)',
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
    const [directAdvancedOpen, setDirectAdvancedOpen] = useState(false);
    const [showVirtualInterfaces, setShowVirtualInterfaces] = useState(false);
    const editorOpen = editor !== null;
    const editorId = editor?.id;
    useEffect(() => {
        if (formError) errorRef.current?.focus();
    }, [formError]);
    useEffect(() => {
        if (!editorOpen) {
            setDirectAdvancedOpen(false);
            setShowVirtualInterfaces(false);
            nameTouchedRef.current = false;
        } else {
            nameTouchedRef.current = Boolean(editorId);
        }
    }, [editorOpen, editorId]);

    const applySuggestedName = (
        nextEditor: ProxyEditorState,
        text: string,
        mode: 'line' | 'json' | 'yaml',
    ): ProxyEditorState => {
        if (!nextEditor.id && !nameTouchedRef.current) {
            const suggested = extractSuggestedProxyName(text, mode);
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
        !visibleInterfaces.some((item) => item.name === editor.interfaceName);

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
                    {editor?.id
                        ? t('编辑代理配置', 'Edit Proxy')
                        : t('添加代理', 'Add Proxy')}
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
                            <MessageBar ref={errorRef} tabIndex={-1} intent="error" layout="multiline">
                                <MessageBarBody>
                                    {isEn
                                        ? `${formError} (Your unsaved input is preserved — adjust and retry.)`
                                        : `${formError}（当前编辑内容已保留，修正后可直接重新校验保存）`}
                                </MessageBarBody>
                            </MessageBar>
                        )}

                        <Field label={t('代理名称', 'Proxy Name')} required>
                            <Input
                                required
                                maxLength={80}
                                value={editor.name}
                                placeholder={t(
                                    '例如：美国住宅、香港专线',
                                    'e.g., US Residential, HK Direct',
                                )}
                                autoComplete="off"
                                onChange={(_, data) => {
                                    nameTouchedRef.current = true;
                                    onChange({ ...editor, name: data.value });
                                }}
                            />
                        </Field>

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
                                            '切换方式会保留本次输入，保存时仅使用当前方式。',
                                            'Switching modes keeps your draft in this editor. Only the active mode is saved.',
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
                                <Tab value="line" disabled={!!busy}>
                                    {t('一行代理', 'Single Line')}
                                </Tab>
                                <Tab value="simple" disabled={!!busy}>
                                    {t('手动表单', 'Manual Form')}
                                </Tab>
                                <Tab value="direct" disabled={!!busy}>
                                    {t('直连', 'Direct')}
                                </Tab>
                                <Tab value="json" disabled={!!busy}>
                                    JSON
                                </Tab>
                                <Tab value="yaml" disabled={!!busy}>
                                    YAML
                                </Tab>
                            </TabList>
                        </Field>

                        {editor.mode === 'line' && (
                            <Field
                                label={
                                    <span
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '5px',
                                        }}
                                    >
                                        {t('代理地址', 'Proxy Line')}
                                        <InfoTip
                                            content={t(
                                                '支持 http://、https://、socks5://、服务器:端口(:用户名:密码)，vless://、vmess://、trojan://、ss://、hy2://、tuic:// 分享链接，以及单行 Clash YAML 节点（- {name: ...}）；高级协议自动转为 sing-box 配置并加密保存',
                                                'Supports http://, https://, socks5://, host:port(:user:pass), vless://, vmess://, trojan://, ss://, hy2://, tuic:// share URIs, and single-line Clash YAML nodes (- {name: ...}); auto-converted to encrypted sing-box config.',
                                            )}
                                        />
                                    </span>
                                }
                                required
                            >
                                <Input
                                    required
                                    value={editor.line}
                                    placeholder={t(
                                        'http://用户名:密码@服务器:端口',
                                        'http://user:pass@host:port',
                                    )}
                                    autoComplete="off"
                                    spellCheck={false}
                                    onChange={(_, data) =>
                                        onChange(
                                            applySuggestedName(
                                                {
                                                    ...editor,
                                                    line: data.value,
                                                },
                                                data.value,
                                                'line',
                                            ),
                                        )
                                    }
                                />
                            </Field>
                        )}

                        {editor.mode === 'simple' && (
                            <>
                                <Field label={t('协议', 'Protocol')} required>
                                    <Select
                                        value={editor.protocol}
                                        onChange={(_, data) =>
                                            onChange({
                                                ...editor,
                                                protocol: data.value as SimpleProxyInput['protocol'],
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
                                                onChange({ ...editor, host: data.value })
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
                                                onChange({ ...editor, port: data.value })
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
                                            onChange({ ...editor, username: data.value })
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
                                            onChange({ ...editor, password: data.value })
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
                                                clearCredentials: Boolean(data.checked),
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
                                                    '直接绑定所选物理网卡出网，绕过系统 TUN 代理并使用绑定的加密 DNS（DoH）解析域名，确保整页与第三方风控出口一致。若该网卡断开或更换，对应环境会自动阻断连接，不会回退到系统 TUN。',
                                                    'Binds outbound traffic directly to the selected physical adapter, bypassing system TUN proxies with adapter-bound encrypted DNS (DoH) for exit consistency. If the adapter disconnects or changes, traffic fails closed without falling back to system TUN.',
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
                                            required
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
                                        icon={
                                            directAdvancedOpen ? (
                                                <ChevronDownRegular />
                                            ) : (
                                                <ChevronRightRegular />
                                            )
                                        }
                                        style={{ paddingLeft: 0 }}
                                        onClick={() =>
                                            setDirectAdvancedOpen((v) => !v)
                                        }
                                    >
                                        {t('高级选项', 'Advanced Options')}
                                    </Button>

                                    {directAdvancedOpen && (
                                        <div
                                            style={{
                                                display: 'flex',
                                                flexDirection: 'column',
                                                gap: '10px',
                                                marginTop: '8px',
                                                paddingLeft: '4px',
                                            }}
                                        >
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
                                                checked={editor.preferIpv4}
                                                disabled={!!busy}
                                                label={t(
                                                    '仅使用 IPv4（屏蔽 IPv6 出口，防止暴露公网 IPv6）',
                                                    'IPv4 only (block IPv6 outbound to avoid public IPv6 exposure)',
                                                )}
                                                onChange={(_, data) =>
                                                    onChange({
                                                        ...editor,
                                                        preferIpv4: Boolean(
                                                            data.checked,
                                                        ),
                                                    })
                                                }
                                            />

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
                            </>
                        )}

                        {editor.mode === 'json' && (
                            <Field
                                label={
                                    <span
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '5px',
                                        }}
                                    >
                                        {t('代理配置 (JSON)', 'Proxy Config (JSON)')}
                                        <InfoTip
                                            content={t(
                                                '支持 sing-box 出口对象或配置片段，也支持直接粘贴 Clash、Mihomo 节点 JSON 或 YAML（自动转为 sing-box 配置）；保存前自动校验并加密存储',
                                                'Accepts a sing-box outbound or snippet, or a Clash and Mihomo proxy in JSON or YAML (auto-converted to sing-box); validated and encrypted locally before saving.',
                                            )}
                                        />
                                    </span>
                                }
                                required
                            >
                                <Textarea
                                    required
                                    rows={14}
                                    resize="vertical"
                                    textarea={{
                                        className: styles.jsonInput,
                                        spellCheck: false,
                                    }}
                                    value={editor.config}
                                    placeholder={PROXY_JSON_EXAMPLE}
                                    onChange={(_, data) =>
                                        onChange(
                                            applySuggestedName(
                                                {
                                                    ...editor,
                                                    config: data.value,
                                                },
                                                data.value,
                                                'json',
                                            ),
                                        )
                                    }
                                />
                            </Field>
                        )}

                        {editor.mode === 'yaml' && (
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
                                            '代理配置 (Clash YAML)',
                                            'Proxy Config (Clash YAML)',
                                        )}
                                        <InfoTip
                                            content={t(
                                                '直接粘贴 Clash 或 Mihomo 节点 YAML（支持块格式、单行 {name: ...} 及单节点 proxies 片段，覆盖 VLESS、VMess、Trojan、Shadowsocks、Hysteria2、TUIC、HTTP、HTTPS 与 SOCKS5）；保存前自动转换为 sing-box 配置并校验加密存储',
                                                'Paste a Clash or Mihomo proxy node in YAML (supports block YAML, single-line {name: ...}, and single-node proxies snippets for VLESS, VMess, Trojan, Shadowsocks, Hysteria2, TUIC, HTTP, HTTPS, and SOCKS5); auto-converted to sing-box, validated, and stored encrypted.',
                                            )}
                                        />
                                    </span>
                                }
                                required
                            >
                                <Textarea
                                    required
                                    rows={14}
                                    resize="vertical"
                                    textarea={{
                                        className: styles.jsonInput,
                                        spellCheck: false,
                                    }}
                                    value={editor.config}
                                    placeholder={PROXY_YAML_EXAMPLE}
                                    onChange={(_, data) =>
                                        onChange(
                                            applySuggestedName(
                                                {
                                                    ...editor,
                                                    config: data.value,
                                                },
                                                data.value,
                                                'yaml',
                                            ),
                                        )
                                    }
                                />
                            </Field>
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
                        <Button appearance="secondary" disabled={!!busy} onClick={onClose}>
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
