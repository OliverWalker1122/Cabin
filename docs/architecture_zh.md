# 架构与核心机制（Architecture）

[English](architecture.md) · 简体中文

本文档说明浏览器隔离、代理、自动化和本地数据的实现。了解 Agent 何时自主执行、何时请本人介入，见[产品原则](product_zh.md#ai-first-的产品原则)。接入可从[第 5 节](#5-本地自动化与-guarded-cdp)读起。

## 1. 浏览器类型与内核家族

每个环境拥有独立的数据目录。`browserEngine` 保留原有两个选项。具体使用哪个发行版和协议，由环境的内核绑定和受控清单共同决定。

| 引擎 | 适用场景 | 核心机制 |
| :--- | :--- | :--- |
| **系统浏览器（`system-chrome`）** | 日常使用，敏感场景优先使用及时更新的官方 Chrome | 隔离 `user-data-dir` 和代理。Windows 在启动时校验 Google 签名的 `chrome.exe` 和版本目录下的 `chrome.dll`。macOS 检查 Chrome 应用包的签名与发布者标识。Linux 检查系统 Chrome 或 Chromium 的属主和目录写权限，不能据此证明发行者身份。 |
| **托管浏览器（`fingerprint-chromium`）** | 需要按环境选择内核和版本 | 历史字段名兼容原客户端。支持 Chromium 和 Gecko 发行版，使用各自的原生配置、数据目录和已验收能力。 |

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

- 首次引导只处理有明确推荐记录的组件。当前没有推荐指纹内核，手动选项包含历史兼容版 148 和[清单](../electron/domain/kernelManifest.json)中 Windows 与 Linux x64 的两款预览版。安装预览版不会将其设为默认。
- [浏览器版本清单](browser-catalog_zh.md)单独签名发布。客户端内置允许的仓库、驱动和签名信任根。联网检查只请求一份公共清单，自动检查默认关闭。通过验签后，下载、启动和升级共用本机缓存。清单不包含环境数据，也不能更改系统 Chrome 或 sing-box。
- 在「设置 → 组件」按需下载。归档须通过 GitHub 官方域名限制、大小和 SHA-256 核对。指纹内核安装在独立目录，成功时原子写入 `<数据目录>/kernels/manifest.json`。登记、选为新环境默认和更换已有环境是三个独立操作。
- [版本策略](../electron/domain/kernelPolicy.js)按发行方、版本、修订、系统和架构选择具体包。源码公开、构建来源、实际文件、功能验收和安全审查分开记录。在「设置 → 组件」展开浏览器详情，可核对特定提交的源码补丁、构建证明和归档摘要。未核验来源的本地文件不允许启动，未匹配清单的压缩包不解压。
- [环境绑定](../electron/services/environmentService.ts)保留 `browserEngine`，由 `kernelId` 固定指纹内核。旧行首次迁移时锁定当时的默认 ID。没有默认时仍保持未绑定。新环境可以指定 ID。运行中不能换核，回收站中的引用也会阻止移除。缺失版本需恢复原包或在详情中改选。组件页可以主动校验文件。发现文件异常后，关闭使用该版本的环境，重新安装相同发行版。新目录校验通过后更新登记，保留原目录和已有绑定。
- [启动适配器](../electron/drivers/browserAdapter.js)复核受管浏览器的入口和安装文件树，使用当前可信清单的摘要，撤销优先于固定版本。每次启动重新检查，同一安装的并发检查共用一次读取。启动前再次确认版本、目录和代理与核验前一致。
- [能力表](../electron/domain/browserControl.js)按发行方选择协议。[原生配置](../electron/domain/camouConfig.js)只传入该版本支持的参数。Camouwolf 通过现有 Guarded CDP 控制。Camoucat 仅允许无代理桌面使用，由[私有 Juggler 管道](../electron/drivers/camoucat.js)完成启动确认、打开链接和关闭，无调试端口。绑定手动、托管或全局代理，或请求 CDP 自动化，都会拦截启动。BiDi 留在隔离测试中。
- 两个预览版分别使用环境下的 `.cabin-camouwolf` 和 `.cabin-camoucat`，拒绝将这些目录重定向到其他位置。切换发行方不迁移登录数据，回到原内核即可使用原目录。独立目录不构成系统级权限隔离。详见[核验证据与边界](kernel-evaluation_zh.md)。
- 已配对的桌面 CLI 可用 `kernels` 查可选 ID。启用本机 API 后，授权客户端也可读取状态中的 `kernels`，通过 `manage_profile` 的 `create` 操作传入 `browserEngine: "fingerprint-chromium"` 和 `kernelId`。带 API 访问权限的 CLI 可用 `node cli/cabin.mjs create --name NAME --kernel ID`。配对权限不因此获得创建权限。独立无桌面服务仍只支持系统 Chrome。

### 版本库与环境升级

同一构建由所有环境共享，环境单独保存当前版本、[升级策略](../electron/domain/kernelUpdates.js)和待升级版本。默认策略只在新建时复制。原有环境迁移为提醒确认。自动跟随只选择同一发行版、同一平台下通过审核且保留所需能力的更新版本，修订号单独比较。

[升级服务](../electron/services/kernelUpgradeService.js)在下次启动前复核占用和可用空间，创建同盘[冷备份](../electron/drivers/kernelSnapshot.js)。新内核进入就绪状态后，SQLite 一次写入版本绑定和恢复点。失败或中断时使用本机操作记录恢复。手动回滚需要确认，会同时恢复旧版本和旧数据，随后固定版本。可移植配置只传递实际绑定和策略。详见[环境升级与回滚](kernel-evaluation_zh.md#一个环境如何升级和回滚)。

## 5. 本地自动化与 Guarded CDP

### 默认入口和调用路径

用户在 Pi、Codex 或 Claude Code 中给出目标。Agent 根据任务上下文决定下一步，Cabin 提供环境、页面操作和按需协助。桌面用户通过 **AI 接入 → 快速接入** 复制一条 `npx skills add` 命令即可安装本地 [Skill](../skills/cabin/SKILL.md) 和[配套脚本](../skills/cabin/scripts/cabin.mjs)。安装命令不含接入密钥。首次使用只需在桌面选择授权范围，日常使用无需另外配置 MCP、REST 或 Playwright。

Agent 的操作偏好和任务流程只在 Skill 及其参考文档中维护。可见的链接和按钮优先点击，直接填写、键盘操作、批量处理和后台读取也可按任务选用。Agent 根据任务按需读取[保险库](../skills/cabin/references/vault.md)、[已有 MCP 或 REST 客户端](../skills/cabin/references/mcp.md)、[故障处理](../skills/cabin/references/troubleshooting.md)或[本机实验室](../skills/cabin/references/lab.md)的说明。项目安装、独立包构建和打包校验共用[文件清单](../electron/drivers/installSkill.js)。

```mermaid
flowchart TD
    A["Pi / Codex / Claude Code"] --> S["Cabin Skill · scripts/cabin.mjs"]
    S -->|本机管道| D["桌面授权与命令分发"]
    D -->|环境与协助| R["REST · /api/v1"]
    D -->|网页操作| P["Playwright"]
    R --> B["共享自动化服务"]
    M["可选内置 MCP · /mcp"] --> B
    B -->|启动或复用| W["指定浏览器环境"]
    B -->|可选填写申请| F["本机审核与私有填写"]
    F -->|确认后写入| W
    P --> G["Guarded CDP"]
    G --> W
```

图中的箭头表示运行时调用方向。以“打开工作环境并列出标签页”为例，`start` 通过管理接口选择并启动或复用环境，`tabs` 由桌面里的 Playwright 读取该环境的标签页。结束时 `disconnect` 释放连接，浏览器继续运行。整个任务不涉及保险库。

### 接口各自负责什么

| 入口 | 谁使用 | 到哪里执行 |
| --- | --- | --- |
| Skill 和桌面 CLI | Agent 阅读说明，用同一项目目录和客户端标签调用 Node 脚本 | 经 [Windows 命名管道或 Unix 域套接字](../electron/transport/cliPipe.js) 进入[桌面授权服务](../electron/services/cliAccess.js)。[主进程](../electron/services/desktopCli.js)持有接入密钥并按命令分发 |
| REST 控制面 | 桌面 CLI 的管理命令、[独立 CLI](../cli/cabin.mjs) 或已有 HTTP 脚本 | [本地 HTTP 服务](../electron/transport/automationServer.js)处理 `/api/v1/*`，负责环境生命周期、会话、诊断和协助申请等。请求交给[自动化服务](../electron/services/automationService.js) |
| 内置 MCP 控制面 | 配置了 MCP 的客户端，可通过 `POST /mcp` 或 [stdio 桥](../electron/transport/mcpStdioBridge.js) 接入 | [MCP 处理器](../electron/transport/mcpServer.js)直接调用与 REST 相同的后端。例如 `manage_profile` 与 `POST /api/v1/profiles/manage` 都调用 `manageProfile`。两种入口可独立使用 |
| Guarded CDP 页面操作 | 桌面内置的 [Playwright 客户端](../electron/drivers/cliBrowser.js)，或外部 Playwright、Puppeteer、DevTools 客户端 | 通过环境专属 WebSocket 和[受管网关](../electron/transport/cdpGuardRelay.js)操作原浏览器上下文。Playwright 是浏览器操作库，CDP 是与 Chromium 通信的协议 |
| 保险库填写 | 已获授权的普通资料请求，或本次经本人确认的填写申请 | 桌面在本机核对来源、字段和权限，使用私有连接写入网页。申请方得到状态、数量等回执，详见[第 9 节](#9-身份授权和工作区) |

内置 MCP 提供 `list_profiles`、`start_profile`、`stop_profile`、`switch_active_profile` 和 `manage_profile`。已有 MCP 客户端若需要点击、滚动和输入，可以另接 Playwright MCP 或 Chrome DevTools MCP，这些工具通过 Guarded CDP 操作网页。运行诊断见 `multichrome://diagnostics`。CDP 发现地址包括 `/json/version` 和 `/json/list`。

MCP 初始化只返回协议版本、能力和服务信息。工具描述说明参数、结果和副作用。填写回执直接返回服务状态，例如 `pending` 可同时带有 `filled`，此时仍在等待交还。旧客户端直接读取已下架的 `multichrome://playbook` 只会得到迁移说明。高级设置复制的内容只有客户端 JSON 或 JavaScript 脚本。授权、暂停连接和写入检查由主进程执行，即使客户端未加载 Skill 也生效。

### 配对、授权和会话

外部自动化默认关闭。启用后，网络服务只监听 `127.0.0.1`，默认端口为 `18922`。本机脚本每次请求在当前系统账号的私有目录创建一次性文件，只写请求摘要。服务关闭后停止接收新命令。

首次申请或超出已有范围时，[授权窗口](../src/components/settings/CliApprovalHost.tsx)显示真实项目目录、客户端标签和申请范围。用户可只授权查看列表、指定环境或所有环境，后者包括将来新建的环境。临时授权随服务关闭失效，记住的授权经系统密钥库加密保存，可单独撤销。主进程只接受原窗口前台主文档的决定。关闭或隐藏窗口、客户端断开、超时或服务停止都会取消待处理的申请。

同一系统账号是信任边界。客户端标签由调用方声明，同账号进程可能复用相同项目和标签下的许可。项目绑定帮助选择环境，不授予权限。高级接口仍使用单独配置的接入密钥。

桌面 CLI 按项目、标签和环境复用连接。空闲 10 分钟、撤销授权或主动断开会释放连接并保留浏览器。每次快照生成新的控件引用，导航或控件替换会让旧引用失效。

- **并发协调**。桌面端与自动化端共用 `ProxyCoordinator` 串行化单环境启停。`status=idle` 仅返回正在运行、代理正常、没有活跃 CDP 会话、启停操作或待处理交接的环境。`cdpGuardRelay` 在握手前执行单会话占用校验。环境已被占用时，竞争方的 `start_profile`、未传 `force: true` 的 `stop_profile` 和 CDP 升级连接都会返回 `409 PROFILE_BUSY` 并写入审计日志。启动其他环境会保护当前活跃默认槽。断开 CDP 保留浏览器，`stop_profile` 用于关闭浏览器进程。
- **可选交接**。[交接服务](../electron/services/profileAssistance.js)在内存记录原环境、原因、请求 ID、时间和处理状态。填写申请还绑定来源与类别，扩展点选时额外绑定本地条目。客户端仅在需要本人时提交请求，并主动暂停浏览器读取。待处理环境退出空闲列表。见[协议](vault_zh.md)。
- **会话保护**。客户端复用环境的默认上下文 `browser.contexts()[0]`。网关拦截 `Target.createBrowserContext` 及会覆盖既有语言、时区、地理位置、视口或 UA 配置的指令。启用输入整形时，网关按 CDP 会话顺序调度键盘、鼠标和滚轮事件。绑定代理断线时，网关关闭对应连接并中止排队操作。具体命令与转发逻辑见[协议策略](../electron/domain/cdpGuardPolicy.js)和[中继实现](../electron/transport/cdpGuardRelay.js)。
- **访问边界**。浏览器使用私有随机高端口。外部客户端通过网关选择目标环境，响应隐藏内部端口。HTTP 请求及 WebSocket 升级均校验回环 `Host`，拒绝含 `Origin` 的请求。环境摘要和错误信息对凭据及路径脱敏。已验证的客户端版本、平台和场景见[验收记录](verification_zh.md)。

## 6. 多协议单行与批量代理 URI 导入

- **统一多协议 URI 解析**：在保留基础 `http://`、`https://`、`socks5://` 及 `host:port[:user:pass]` 单行与批量格式完全兼容的同时，支持直接解析标准单行及批量分享链接，覆盖 `vless://`、`vmess://`、`trojan://`、`ss://`、`hy2://`（含 `hysteria2://`）与 `tuic://`（含 TLS / Reality / uTLS / 常见传输层参数）。
- **命名、查重与安全落盘**：批量导入支持显式命名（`名称 | URI`）与 URI `#remark` 片段自动提取，生成稳定的端点查重键；高级 URI 经 `sing-box` 配置规范化与校验（严禁生成 `direct` 回退出口）后，全程经 `safeStorage` 加密存储，避免明文节点或凭据落盘。

## 7. 本地端到端加密备份（`scrypt + AES-256-GCM`）与原生 CDP 工具集

保险库使用独立的[提供方注册表](../electron/services/vaultService.js)。只有本地提供方已启用，Bitwarden 和 1Password 为预留项。密文通过[专用仓库](../electron/repositories/vaultRepository.js)原子写入，随“复制数据目录”迁移，不加入 `.mcbackup`。主进程只接受可信主框架发起的保险库 IPC。查看单个字段还要求主窗口处于前台。

- **离线加密迁移包（[encryptedBackup.js](../electron/domain/encryptedBackup.js) + [backupService.js](../electron/services/backupService.js)）**：使用用户输入密码通过随机 16 字节盐的 `scrypt` 密钥派生与 `AES-256-GCM` 认证加密，将便携设置、重新加密后的托管代理配置及环境元数据与 32-bit 指纹种子打包为 `.mcbackup` 本地归档；有意剔除体积庞大的浏览器缓存与 User Data，全程零云端依赖。
- **Cookie、文本输入与窗口布局**。私有 CDP 会话支持导入导出 JSON 与 Netscape Cookie（含 `#HttpOnly_`），也支持通过 `Input.dispatchKeyEvent` / `Input.insertText` 向焦点表单逐字输入。输入期间绑定代理断开会中止操作。平铺功能依据目标显示器的可用工作区计算窗口位置，再调用 `Browser.setWindowBounds` 排列窗口。实现见 [Cookie 编解码](../electron/domain/cookieCodec.js)、[输入策略](../electron/domain/humanTypingPolicy.js)和[窗口布局](../electron/domain/windowTiling.js)。

## 8. 自底向上纵向分层架构（Bottom-Up Vertical Layering）

主进程（`electron/`）与渲染层（`src/`）均遵循**严格单向依赖原则（上层依赖下层，下层对上层零感知）**，并由 [architectureLayering.test.js](../tests/architectureLayering.test.js) 在 CI 中自动校验，防止跨层穿透与架构退化。新增模块包括纯域层的 `encryptedBackup.js`、`cookieCodec.js`、`bulkEnvironmentPolicy.js`、`windowTiling.js`、`proxyRotationPolicy.js`、`supportBundle.js` 与 `updateAssetPolicy.js`，驱动层的 `proxyRotationClient.js`，以及服务层的 `backupService.js`；完整目录分层说明参见英文主文档 [architecture.md](architecture.md)。

## 9. 身份授权和工作区

- 只有桌面前台可以创建或撤销[授权](../electron/domain/identityGrants.js)。授权范围包含环境 UUID、网站来源、客户端标签和普通资料字段。标签由调用者提供，共用密钥的客户端互相信任。[身份服务](../electron/services/identityBroker.js)只返回授权元数据或填写数量。一次性授权在尝试前消耗，持续授权在所选值改变后撤销。
- [授权表单驱动](../electron/drivers/consentedForm.js)只向明确接入的页面交付预先批准的身份字段。[桌面填写服务](../electron/services/desktopFill.js)处理 `request_fill` 和手动填写，在[隔离环境](../electron/drivers/standardForm.js)预览标准表单。本人确认时检查站点、同一文档和控件、焦点、保险库版本、请求与时效。安全码默认不保存，查看需验证主密码，填写另行勾选。独立加密备份 `.cav` 排除安全码和授权。
- 资料来源由 Agent 按[产品原则](product_zh.md#ai-first-的产品原则)选择。接入浏览器、允许填写、交还页面控制权和授权提交是不同决定。`fill_check` 只检查结构，`request_fill` 自带预检并申请桌面确认，`request_assistance` 请求人工处理，不会打开选卡流程。
- 选用 Cabin 填卡时，先用 `card-mode` 或 `manage_profile(action=card_mode)` 查询本机所有环境唯一允许的方式。桌面解锁后可更改，Agent 只读。默认 `form` 一次填写核准字段，可附带空白控件位置 `cardHints`。`focused` 由 Agent 逐项聚焦，向 Cabin 发送占位符。占位符不写进网页。[支付框驱动](../electron/drivers/checkoutFrames.js)核对商户、嵌套来源链和收卡方，支持符合条件的分框布局。逐键输入是独立的写入选项。
- 真实卡片审核时，[交接服务](../electron/services/profileAssistance.js)暂停该环境的 Guarded CDP。即使已有 `filled`，处于 `pending` 时也只轮询原申请。默认离开卡片页后由本人恢复。若本次明确允许自动交还且写入已核实，返回 `user_done` 和 `resumedAfterFill=true`。逐项模式需要此许可，卡号填好后按 `remaining` 在两分钟内完成其余授权字段。交还后有页面权限的客户端可能看到已填内容。结果未确认时保留现场，避免重复填写。审计区分申请、批准、写入、未确认、拒绝、恢复和过期。
- [可选扩展](../extensions/cabin-fill/manifest.json)只在标准 Chrome 环境启用。启动管道向该扩展的服务工作线程注册请求通道。[本机候选服务](../electron/services/inlineSuggestions.js)返回别名、卡号后四位和短时句柄。点选只触发桌面预览，不提交。网页及有页面访问权限的客户端仍可能读取填写内容。见[操作说明](vault_zh.md)。
- [订阅服务](../electron/services/proxySubscriptions.js)用系统密钥库保护订阅地址和节点。下载并校验后才通过代理协调器提交。相同端点保留 ID。正在使用的变更标为待更新，来源不再返回的节点标为缺失。停止后重新刷新可应用变更。
- [Chrome 导入](../electron/drivers/chromeMigration.js)只从指定目录读取书签和显示偏好，预览返回计数和短时凭据。确认后写入新目录。[快捷方式](../electron/drivers/profileShortcut.js)用环境 UUID 启动，避免把名称作为命令参数。

### 工作台预览与人工接管

从环境页打开 **AI 工作台** 后，[桌面预览服务](../electron/services/liveWorkbench.js)最多同时订阅四个已运行的浏览器。它通过[本机 CDP](../electron/drivers/livePreview.js)预览各环境最近活动窗口中选中的 HTTP(S) 网页。浏览器内部页面、未选中的标签页或尚未通过代理启动检查的环境不提供预览。画面只经[桌面 IPC](../electron/ipc/liveWorkbenchIpc.js)发给打开工作台的主窗口，不提供 CLI、MCP 或 REST 截图接口。画面仅存内存，慢速渲染时丢弃中间帧。

**最小化浏览器**或窗口被遮挡时，Chrome 可能停止推送画面。[后台预览](../electron/drivers/backgroundPreview.js)优先使用新帧。停流后，缩略图每次更新后等待约 700 毫秒再取图，放大时等待约 250 毫秒，实际间隔还包括渲染和核验时间。界面标注“后台”和最近更新时间。取图不会还原窗口、切换标签或断开 AI。需要人工接管时先点 **定位原窗口**。浏览器恢复可见后自动切回常规预览。最小化 **Cabin 主窗口**、暂停或关闭工作台则停止预览。

后台取图前后会核对最近活动页、文档、浏览器上下文、窗口和选中的标签。若同一上下文有多个相同网址无法唯一对应，或内核没有提供必要信息，工作台会清除画面。旧内核未报告选中状态时，仅在窗口最小化且该上下文恰有一个标签和一个页面时允许后台预览。预览只反映网页渲染结果，无法表示 AI 在其他标签或终端里的操作。

缩略图以 16∶9 等比铺满，保留顶部，必要时裁掉边缘。[预览画质策略](../electron/domain/previewQuality.js)把缩略图视频流限制在 1280 × 720 以内。点开单个窗口后，主进程按 Cabin 所在显示器的物理像素请求高清帧，跨屏移动后会重新匹配。原网页窗口较小时以实际渲染尺寸为准，预览不会改变原窗口或模拟设备。顶部显示收到的图片尺寸。默认等比显示完整画面，点击 **1:1** 可按原始像素查看，超出区域可用滚动条查看。慢速传输优先降低刷新频率。

**AI 光标** 默认开启，可在 **设置 → 浏览器 → 显示 AI 光标** 中关闭并保存。Windows 上，即使工作台已关闭，Agent 操作当前网页时，浏览器原窗口也会显示紫色光标。浏览器最小化后，可在工作台支持的后台预览中查看。其他桌面系统仅在工作台显示。光标旁的名称来自客户端声明或连接类型，仅供辨认。通过脚本更改页面、打字和人工操作不会产生鼠标轨迹。

[观察器](../electron/transport/cursorObserver.js)只从 Guarded CDP 实际转发的鼠标事件取样。[显示服务](../electron/services/aiCursor.js)核对环境进程、标签页和文档，将位置、点击、滚动方向和简称送往本机的对应画面。独立的[动画时钟](../src/cursor/motion.ts)按显示器刷新节奏在相邻样本间插值，约 24 毫秒的缓冲仅影响显示。预览帧率和网页操作不必等待动画。

Windows [透明窗口](../electron/app/cursorOverlay.js)跟随 Chrome 的可见网页区域，允许点击穿透，不抢焦点，不移动系统指针，不往网站注入脚本。无法确认选中标签、多个窗口匹配或内核未提供足够信息时，原窗口不显示光标。闲置约两秒淡出。人工接管、敏感填写、导航、断连和锁屏会清除对应轨迹。

Cabin 优先使用浏览器的 `tabActive` 标记。Chromium 148 等旧内核没有这个标记。多标签时，Cabin 会核对工作台当前可见的实时画面是否来自同一个标签和文档。没有可用的实时画面时，主进程只在已匹配进程和位置的 Chrome 窗口上，将窗口标题与唯一的标签标题做完整比对。标题不写入日志、磁盘，也不发给界面或 Agent。标题有歧义、标签明确处于后台或只剩最小化快照时，不能凭这些信息确认前台标签。

点开画面仍处于只读状态。选择 **人工接管** 并确认后，主进程先占用该环境，再断开对应 Guarded CDP 客户端。若环境正有未完成的操作或协助请求，请先处理。接管支持点击、滚动和基础文字输入。页面导航会使上一页的输入失效。复杂操作可用 **定位原窗口**。结束接管、返回工作台、关闭预览、最小化或锁屏都会释放接管，Agent 需要重连。

保险库填写和身份、登录、卡片协助会隐藏对应画面。即使已把网页交还给 Agent，也要离开敏感页面，再明确恢复预览。工作台不会自动识别网页中自行输入的隐私信息。共享屏幕前可暂停预览。环境列表、授权栏和工作台共享[会话与协助状态](../src/hooks/useWorkspaceActivity.ts)，最近活动只保留本次窗口内的事件类型、时间、客户端标签和环境标识。

[批量迁移](profile-import_zh.md)只创建新环境，预览由本机主窗口发起。不同运行节点返回同一个有效出口地址时，环境和代理列表会标记「同 IP」。多个环境共用同一个节点会单独标记。

## 10. 客户端和独立服务

高级接入的 [独立 CLI](../cli/cabin.mjs) 使用受鉴权的回环 API，与 Skill 随附的桌面脚本入口不同。项目文件只保存版本与环境 UUID。CLI 启动时读取绑定，[stdio 桥](../electron/transport/mcpStdioBridge.js)会拒绝切换到其他环境。全局 HTTP 客户端不读取项目文件。环境池仅用于可互换的任务。详见[接入教程](quickstart_zh.md)。

桌面版 `--tray` 延迟加载主窗口，关闭到托盘时释放渲染进程并锁定保险库。已开启的自动化服务仍由主进程管理。[无桌面服务](../cli/daemon.mjs)在 Linux 直接使用 Node.js，复用控制协议。它使用[独立目录和进程锁](../electron/services/standaloneProfiles.js)，只接受未绑定代理的系统 Chrome 环境，不提供桌面配对、保险库和本机审核弹窗。部署要求和性能口径见[独立服务](headless_zh.md)。
