# 架构与核心机制（Architecture）

[English](architecture.md) · 简体中文

本文档说明 Cabin 的浏览器与代理隔离机制、本地自动化接口以及代码目录结构。

## 1. 安全分级双引擎

每个环境使用独立的浏览器数据目录，可选择以下两种基于 Chromium 的浏览器实现。

| 引擎 | 适用场景 | 核心机制 |
| :--- | :--- | :--- |
| **Google 官方 Chrome（`system-chrome`）** | 高安全要求的敏感业务与主账号 | 直接调用宿主机官方签名 Chrome，具备完整的官方安全更新链路；通过独立 `user-data-dir`、代理隔离与 CDP Emulation（时区/语言/地理位置）实现环境隔离 |
| **C++ 指纹内核（`fingerprint-chromium`）** | 需要硬件与渲染层指纹隔离的多环境场景 | 为每个环境持久化独立 32-bit 确定性种子，在浏览器 C++ 原生层完成 Canvas / WebGL / Audio / Fonts / ClientRects / 硬件参数隔离；默认采用**纯原生零扩展模式**（不自动加载未打包扩展，不注入 JS 原型链 Hook），并自动将 Ungoogled Chromium 默认搜索引擎从 `No Search` 调整为 Google 搜索 |

## 2. Fail-Closed 代理防泄露机制

托管代理由按需下载的 `SagerNet/sing-box` 驱动，支持 HTTP、HTTPS、SOCKS5、VLESS、VMess、Trojan、Shadowsocks、Hysteria2 与 TUIC 协议。为避免网络波动时暴露本机真实 IP，系统在浏览器与代理两层实施 Fail-Closed 约束：

- **禁止直连回退**：托管代理配置中不包含 `direct` 出口回退规则；上游断开或进程异常退出时直接阻断流量。
- **阻断 UDP / QUIC 绕过**：启动参数强制注入 `--disable-quic`，并在浏览器 `Preferences` 中锁定 WebRTC 策略为 `disable_non_proxied_udp`。
- **远程 DNS 解析**：域名解析经由代理隧道在远端完成，避免本地 DNS 泄露。
- **凭据加密与审计**：代理配置中的敏感凭据通过 Electron `safeStorage` 加密存储；应用底部日志面板实时展示代理外联目标域名，后台运行日志默认做脱敏处理。

## 3. 环境一致性与健康自检

- **单飞自动对齐**：未手动指定时区时，启动前复用单飞 HTTPS `CONNECT` 出口探测自动匹配对应 IANA 时区（同步覆盖页面主线程与 Dedicated/Shared Web Worker，并内置国家默认时区兜底）；语言默认使用纯净 `en-US`，可选开启「跟随代理出口地区自动匹配语言」；地理位置（Geolocation）支持按需启用覆盖。
- **启动前防呆护栏**：启动前自动核验内核就绪状态、绑定代理状态以及时区/语言与出口地区的一致性；发现冲突时提供一键自动对齐修复。
- **启动前安全检查**：新安装默认开启，已有用户的开关选择保留。每次启动前自动完成代理与出口 IP、时区/Geolocation、语言策略、WebRTC & DNS 防泄露、内核状态五项核验，确认后再决定是否继续启动。

## 4. 供应链安全与 SHA-256 校验

- 首次打开引导用户安装托管代理和指纹内核，用户也可以选择稍后安装。
- `sing-box` 与 `fingerprint-chromium` 均由用户在应用「设置 → 组件」内按需下载，仅允许通过 HTTPS 访问 GitHub 官方域名白名单，并在解压前强制比对 GitHub Release 官方 SHA-256 摘要；校验不通过将立即中止并清理临时文件。
- 所有下载的内核统一存放于 `<数据目录>/kernels/`，与环境数据 `<数据目录>/environments/` 保持同一目录树，便于整体备份与迁移。

## 5. 本地自动化与 Guarded CDP

桌面应用提供可选的本地自动化服务，默认关闭。启用后仅监听回环地址 `127.0.0.1`，默认端口为 `18922`。`--tray` 允许桌面应用驻留系统托盘，用户仍可打开窗口查看运行状态、接管环境。

| 职责 | 入口 | 行为 |
| --- | --- | --- |
| 环境管理（控制面） | REST `/api/v1/profiles` 系列端点、内置 MCP（`POST /mcp` 或 stdio 桥接） | 共用环境服务。MCP 提供 `list_profiles`、`start_profile`、`stop_profile`、`switch_active_profile`、`manage_profile`。编排说明由资源 `multichrome://playbook` 提供。 |
| 页面操作（数据面） | 环境专属的 CDP 发现地址与 WebSocket | Playwright 或 Puppeteer 脚本可直接连接。使用 MCP 的客户端可另接官方 Playwright MCP 或 Chrome DevTools MCP 操作页面。标准发现端点包括 `/json/version` 和 `/json/list`。 |

- **无感并发协调与双向报错诊断**。Cabin 在底层自动完成多 Agent 并发隔离：桌面端与自动化端共用 `ProxyCoordinator` 串行化单环境启停；活跃 CDP 会话、进行中的启停操作及异常绑定代理都会将环境自动排除出 `status=idle`；`cdpGuardRelay` 在握手前同步执行原子单会话占用校验。若环境已被其他会话占用，竞争方的 `start_profile`、未传 `force: true` 的 `stop_profile` 或 CDP 升级连接均会立即返回 `409 PROFILE_BUSY`，并同步写入应用审计日志与接口/CDP 响应。启动其他环境时会自动保护当前活跃默认槽（包括桌面手动启动单环境时的隐式默认槽）。CDP 断开后运行中的环境立即回归 `idle`，调用 `stop_profile` 则用于关闭浏览器进程——全程无需用户感知租约，也不设置强制人工接管的阻断环节。
- **会话保护**。客户端复用环境的默认上下文 `browser.contexts()[0]`。网关拦截 `Target.createBrowserContext` 及会覆盖既有语言、时区、地理位置、视口或 UA 配置的指令。启用输入整形时，网关按 CDP 会话顺序调度键盘、鼠标和滚轮事件。绑定代理断线时，网关关闭对应连接并中止排队操作。具体命令与转发逻辑见[协议策略](../electron/domain/cdpGuardPolicy.js)和[中继实现](../electron/transport/cdpGuardRelay.js)。
- **访问边界**。浏览器使用私有随机高端口。外部客户端通过网关选择目标环境，响应隐藏内部端口。HTTP 请求及 WebSocket 升级均校验回环 `Host`，拒绝含 `Origin` 的请求。环境摘要和错误信息对凭据及路径脱敏。已验证的客户端版本、平台和场景见[验收记录](verification_zh.md)。

## 6. 多协议单行与批量代理 URI 导入

- **统一多协议 URI 解析**：在保留基础 `http://`、`https://`、`socks5://` 及 `host:port[:user:pass]` 单行与批量格式完全兼容的同时，支持直接解析标准单行及批量分享链接，覆盖 `vless://`、`vmess://`、`trojan://`、`ss://`、`hy2://`（含 `hysteria2://`）与 `tuic://`（含 TLS / Reality / uTLS / 常见传输层参数）。
- **命名、查重与安全落盘**：批量导入支持显式命名（`名称 | URI`）与 URI `#remark` 片段自动提取，生成稳定的端点查重键；高级 URI 经 `sing-box` 配置规范化与校验（严禁生成 `direct` 回退出口）后，全程经 `safeStorage` 加密存储，避免明文节点或凭据落盘。

## 7. 本地端到端加密备份（`scrypt + AES-256-GCM`）与原生 CDP 工具集

- **离线加密迁移包（[encryptedBackup.js](../electron/domain/encryptedBackup.js) + [backupService.js](../electron/services/backupService.js)）**：使用用户输入密码通过随机 16 字节盐的 `scrypt` 密钥派生与 `AES-256-GCM` 认证加密，将便携设置、重新加密后的托管代理配置及环境元数据与 32-bit 指纹种子打包为 `.mcbackup` 本地归档；有意剔除体积庞大的浏览器缓存与 User Data，全程零云端依赖。
- **Cookie、文本输入与窗口布局**。私有 CDP 会话支持导入导出 JSON 与 Netscape Cookie（含 `#HttpOnly_`），也支持通过 `Input.dispatchKeyEvent` / `Input.insertText` 向焦点表单逐字输入。输入期间绑定代理断开会中止操作。平铺功能依据目标显示器的可用工作区计算窗口位置，再调用 `Browser.setWindowBounds` 排列窗口。实现见 [Cookie 编解码](../electron/domain/cookieCodec.js)、[输入策略](../electron/domain/humanTypingPolicy.js)和[窗口布局](../electron/domain/windowTiling.js)。

## 8. 自底向上纵向分层架构（Bottom-Up Vertical Layering）

主进程（`electron/`）与渲染层（`src/`）均遵循**严格单向依赖原则（上层依赖下层，下层对上层零感知）**，并由 [architectureLayering.test.js](../tests/architectureLayering.test.js) 在 CI 中自动校验，防止跨层穿透与架构退化。新增模块包括纯域层的 `encryptedBackup.js`、`cookieCodec.js`、`bulkEnvironmentPolicy.js`、`windowTiling.js`、`proxyRotationPolicy.js`、`supportBundle.js` 与 `updateAssetPolicy.js`，驱动层的 `proxyRotationClient.js`，以及服务层的 `backupService.js`；完整目录分层说明参见英文主文档 [architecture.md](architecture.md)。
