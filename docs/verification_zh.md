# 测试体系与平台核验（Verification）

[English](verification.md) · 简体中文

Cabin 使用五层验证，分别覆盖单元与集成、离线浏览器安全、桌面和客户端、真实外站抽检、可复现的业务流程。

## 1. 五层测试结构

| 层级 | 命令 | 定位与覆盖范围 |
| :--- | :--- | :--- |
| **L1 单元与集成测试** | `npm test`、`npm run test:coverage` | 验证领域策略、凭据恢复、代理和协议。测试及覆盖率以当前 CI 输出为准。 |
| **L2 核心安全与本地对抗 E2E** | `npm run test:e2e` | 使用本地模拟代理与泄露探针，覆盖 `fingerprint-chromium` 与官方 Chrome 双引擎：验证代理独占路由、断网 Fail-Closed 零直连泄露、WebRTC 零泄露、跨 `iframe` 原型链反 Hook（`lies=0`）、Canvas / Audio / DOMRect 同会话与跨重启确定性、以及默认 Google 搜索持久化。 |
| **L3 桌面与 MCP 客户端** | `npm run test:ui` | 使用隔离用户目录，验证窗口、设置、批量操作和本地客户端。按实际通过的场景 ID 统计结果。 |
| **L4 外网检测站抽检** | `npm run audit:live -- --proxy="<代理名>"` 或 `--env="<环境名>"` | 手动按需执行（不进入离线 CI）。使用 `--proxy` 时默认创建隔离临时环境，**分别实测 C++ 隐私指纹内核（`fingerprint-chromium`）与系统 Chrome 内核（`system-chrome`）**（可通过 `--engine=both\|fingerprint-chromium\|system-chrome` 指定），经由真实代理访问主流第三方检测站点复核真实表现。 |
| **L5 本地业务验收** | `npm run test:lab` 和 `npm run test:service` | 前者要求系统密钥库和桌面浏览器，验证授权、测试卡、回执中断恢复及工具响应。后者在无桌面 Linux 验证三个独立测试账号、服务重启和单次只读重试。 |

使用自定义数据目录时，在当前工程的 `.tmp/e2e-data-dir.txt` 中写入该目录的绝对路径（单行 UTF-8）。L2 从该目录的内核清单选取可执行文件，测试环境继续使用临时目录。单次运行可用 `--kernel=<可执行文件>` 覆盖选择。使用 `npm run test:e2e -- --require-kernel` 可在未发现指纹内核时立即报错。

构建后可运行 `npm run test:settings` 验证首次引导更改统一数据目录、组件安装与失败重试、默认安全开关、默认仅改指向切换（不复制数据）、无覆盖切换到已有 Cabin 目录，以及可选全量复制迁移（含浏览器环境与内核自动重定位及加密密钥恢复）。该测试使用临时目录和模拟组件下载，不会下载真实组件或修改现有用户配置。

## 验收与发布要求

### Windows 本机浏览器测试

用 `npm run test:probe -- --slot=1 --repeat=2` 在真实 Chrome 里连续验证两次页面交互。诊断配置固定在 `~/.cache/cabin-browser-tests/<平台>/slot-1` 和 `slot-2`。每次测试使用独立的浏览器上下文，结束时关闭自己启动的浏览器。需要验证全新配置时使用受监督的 L2 套件。不要删除已有用户配置或把个人数据放入测试目录。

本机无法读取 Security 审计时，监督器会在运行测试前、每次许可前后和结束时只读检查账户。发现账户已锁定、错误密码计数非零或状态无法确认时，会阻断浏览器测试。可运行 `powershell.exe -NoProfile -File scripts/windows-browser-audit.ps1 -Mode Account` 查看状态。计数采样无法确定失败来源，不能当作零事件审计报告。

在受信任的项目中打开 Codex 的 `/hooks`，审阅 `.codex/hooks.json` 里的 `PreToolUse` 命令及 `scripts/guard-browser-command.mjs` 后启用。它检查常见的直接启动命令和显式调用的项目脚本。它不接管系统中的其他终端、外部程序或动态生成的间接命令。

Windows 的 L2、L3 和 L4 直接通过表中的 npm 命令在本机或 GitHub 托管 Windows VM 上运行，无需新建额外系统账户或安装本地虚拟机。Windows 启动器在拉起全新的浏览器目录前，会自动合并 Chromium 上游的两个自动填充开关（`AutofillAiWalletPrivatePasses`、`AutofillAmbientAutofill`），并仅在 `Local State` 尚未存在时排他写入 `os_password_blank = false` 与 `os_password_last_changed` 缓存字段，在保留设备重认证要求与不触碰已有浏览器数据的前提下阻断空密码 `LogonUserW` 探测。在 GitHub 托管 Windows VM（或已开启登录失败审计且具备 Security 日志读取权限的本机会话）中，监督器还会逐个记录浏览器 PID 并实时核查安全日志；一旦发现与浏览器 PID 匹配的 `4625` 或当前账户 `4740`，立即熔断剩余启动。[Chromium 缺陷记录](https://issues.chromium.org/issues/541310282) · [148 缓存逻辑](https://chromium.googlesource.com/chromium/src/+/refs/tags/148.0.7778.215/chrome/browser/password_manager/password_manager_util_win.cc)

- 常规代码变更运行 `npm run ci`，包含准备测试用 sing-box、Lint、类型检查、L1 和完整构建。离线测试启用 `SKIP_DOTENV=true` 与 `DOTENV_CONFIG_PATH=/dev/null`；使用临时用户目录和合成配置。
- 代理、内核、CDP、指纹或启动行为变更追加 L2；核心界面、弹窗或状态流转变更追加 L3。需要双内核验收时使用 `--require-kernel`，并在报告中核对两种引擎各自的实际检查。仅有系统 Chrome 结果时标为单内核。
- 更换内核或 sing-box、修改 WebRTC、语言、时区或指纹策略，或执行完整发版验收时，在真实受管代理下运行 L4。可用 `npm run audit:live -- --auto-proxies=1 --engine=both` 让两个临时环境共用一个可用代理。按内核和站点分别记录观测值、加载失败或 `CAPTCHA/Challenge`；遇到验证停止该站点检查。页面仅加载或未返回指标时记为未判定。报告中排除真实代理名、出口 IP、凭据和环境标识。
- 打标签前核对中英文 README 和相关文档，并在最后一次代码、版本或文档改动后重跑基础 CI、L2、L3 及适用的 L4。按项记录结果，适用门禁通过后再打标签。外站验证拦截单列，不能计为通过。推送前审查实际将发布的提交历史。推送标签后检查 CI、Windows、macOS、Linux 打包任务和 GitHub Release 产物。

## 2. 外网双内核抽检记录

2026-11-30 在 Windows 上通过 5 工具 MCP 控制面同时启动两个临时环境，共用一个受管 TUIC 代理（时区自动对齐 `America/Los_Angeles`）。表格记录本次页面可读取的指标。

| 站点 | C++ 指纹内核 148.0.7778.215 | 系统 Chrome 158.0.8127.37 |
| --- | --- | --- |
| CreepJS | 0 Lies，0 Trash，Headless 0%，Stealth 0% | 0 Lies，0 Trash，Headless 0%，Stealth 0% |
| BrowserScan | 真实性 100%，Bot 未检出，WebRTC 显示 disabled | 真实性 100%，Bot 未检出，WebRTC 显示 disabled |
| BrowserLeaks WebRTC | 站点报告 No Leak | 站点报告 No Leak |
| PixelScan | 站点报告 inconsistent（`masking=detected, automation=none, proxy=none`） | 站点报告 consistent（`masking=none, automation=none, proxy=none`） |

表中八组观测均来自同一台 Windows 机器和一条代理。掩蔽判定来自 PixelScan，每个站点报告的指标以表格为准。其他系统、代理与浏览器版本需分别验证；遇到人机验证单列为 CAPTCHA/Challenge。

## 3. 自动化构建与发布

- **CI 流水线（[ci.yml](../.github/workflows/ci.yml)）**：每次向 `main` 推送或提交 PR 时，会在 Windows 和 Linux 上做类型检查、lint、sing-box 下载校验、带 V8 覆盖率的单元与集成测试、构建和桌面 GUI 检查。覆盖率见该次 Actions 任务摘要。macOS 在 Release 中执行构建与架构校验，CI 不再额外申请 macOS 测试机。
- **Release 流水线（[release.yml](../.github/workflows/release.yml)）**：推送与 `package.json` 版本号一致的 `v*` 标签（如 `git tag -a v0.19.2 -m "Cabin v0.19.2" && git push origin v0.19.2`）后，自动完成发布前校验，并行构建 Windows (`.exe`)、macOS (`.dmg` / `.zip`)、Linux (`.AppImage` / `.deb`) 安装包，生成 `SHA256SUMS.txt` 与 SLSA 构建溯源证明并发布到 GitHub Releases.

Windows 和 Linux 两项任务结束后，发布其中构建及安装后 GUI 验收通过的平台，未通过的平台暂不发布。此阶段不等待 macOS。macOS 的 DMG 和 ZIP 在打包成功、应用及 SQLite 二进制通过 ARM64 架构检查、产物校验通过后补发；Intel 交叉构建和 ARM64 备用构建均执行这些检查，不再额外启动原生 GUI 验收任务。发布说明明确标注 macOS“仅构建与架构校验，未做实机运行验收”。发布任务串行更新，保留已有安装包并合并 `SHA256SUMS.txt`；重试不得用不同内容替换已发布的同名安装包。构建成功不代表 macOS 启动、权限或密钥库行为已经过运行测试，失败的平台任务继续在 Actions 中明确显示。

安装包上传仅在 GitHub Actions 中执行，不从本地手动上传。若旧标签的发布任务被其他平台阻塞，可在主分支触发 [Resume verified release](../.github/workflows/resume-release.yml)，提供标签及原 Release run ID。工作流核对仓库、标签提交、原流水线与发布前校验；Windows/Linux 仍须通过安装后 GUI 验收，macOS 须通过打包、ARM64 架构检查和产物上传。历史 macOS GUI 任务取消不再阻止符合上述条件的构建补发。只发布符合要求且尚未过期的原始 Actions 产物，不移动标签、不在本机构建，也不把恢复操作声明为一次新的构建溯源；源构建链接保留在任务摘要中。


从 0.19.2 起，macOS 构建显式使用 ad-hoc 签名，并通过 `node scripts/verify-mac-package.mjs release` 校验应用本体、ZIP 解包内容和只读挂载的 DMG 中的签名、Electron 权限与版本；该检查是上传与补发的必需步骤。构建机即可执行这些检查，不启动应用 GUI。ad-hoc 签名不提供 Apple 开发者身份认证，也不等于公证；首次打开仍可能需要按 [Apple 指引](https://support.apple.com/en-us/102445)在“隐私与安全”中允许打开。

## v0.23 候选版复验

从源码依次执行 `npm run ci`、`npm run test:settings`、`npm run test:e2e -- --require-kernel --no-build` 和 `npm run test:lab`。桌面测试应串行运行，使用系统 Chrome 和临时数据目录。`test:lab` 包含完整桌面测试并要求 `LAB-01`，缺少系统密钥库时不能把拒绝使用计为业务验收成功。

| 案例 | 要验证的结果 |
| --- | --- |
| `LAB-01` | 验证原有授权、五个普通字段、客户端隔离、沙箱卡、回执丢失后仅一次网络提交及撤销。新增标准表单的预览替换拒绝、应用内解锁和拒绝、MCP 与 CLI 申请、分开的姓与名、五种有效期、可选本机安全码和单次码、账单字段逐项勾选、跨来源支付框的收卡方许可与关键字识别。`test:lab` 还在临时标准 Chrome 环境启用并点选扩展候选，确认前不写入。 |
| `npm run test:frames` | 监督器只启动一次固定 `slot-1`，使用本机合成 HTTPS 页面和临时 MCP 服务。覆盖 Skill 脚本的本机管道、桌面配对、环境专属 Playwright 连接、CLI 与 MCP 的填卡方式查询、方式冲突拒绝、整表填写、逐项定位和自动交还。另验嵌套和分离支付框、React 格式化、焦点变化、位置清单、手动点选、桌面确认界面（模拟 IPC）、中断保护、暂停与恢复受管 CDP 及审计脱敏。构建后可用 `npm run test:frames -- --built` 检查编译后的主进程代码。无真实支付。 |
| `ACCESS-01` | 通过真实 CLI 调用、项目绑定和带合成客户端标签的 Playwright 检查会话。断开该连接后浏览器继续运行。 |
| `ACCESS-02` | 桌面验证快速接入只提供无密钥的 Skill 安装命令，高级设置显示脱敏的 JavaScript 和两种可解析的客户端 JSON。检查预览时不读取密钥、不写系统剪贴板。 |
| `WORKSPACE-01` | 搜索、导入预览入口、磁盘统计、订阅校验。迁移文件过滤、冲突与快捷方式由单测另验。 |
| `E2E-21` | `npm run test:tray` 可单独复现。静默开机零窗口，唤醒后出现窗口，关闭后释放渲染器，MCP 五项工具仍在，再次唤醒成功。 |
| 独立服务 | 在 Linux 上执行 `npm run build:service`、`npm run test:service`。见[部署与基准](headless_zh.md)。 |

可用 `npm run demo:lab` 启动交互测试站。Linux 上安装 FFmpeg 后可用 `npm run demo:film` 从头生成一分钟英文演示和字幕。该视频使用真实测试站截图和命令执行摘要。所有账号均为合成样例。[分平台实测和限制](v0.20-0.23_zh.md)。

## 桌面 GUI 验收

`VAULT-01` 用临时目录和合成资料验证 AI 填卡方式切换与重新解锁后的保留，以及本地保险库的创建、录入、脱敏、单字段查看、编辑、锁定、删除与重载，包括深色小窗口。Linux 缺少受支持的系统密钥库时仅验证拒绝使用。完整套件的 `VAULT-02` 用本机运行的浏览器环境验证 MCP 与 REST 交接、桌面确认、拒绝和空闲列表恢复。普通等待不触发交接。`blocked` 请求会保留原环境并通知本人。运行 `npm run test:settings` 另验数据目录复制和重启解锁。以上均不代表外部网站账号注册成功。

在有显示会话的本地构建上运行 `npm run test:ui -- --desktop-only`。该组以临时用户目录打开 Cabin 的 Electron 主窗口，检查导航和键盘焦点、分组、代理导入、设置弹窗及主题持久化。部分场景通过 IPC 准备测试数据，语言切换还会命中真实按钮并发送鼠标按下与松开事件。Windows 的 `npm run test:ui` 继续覆盖外部浏览器窗口与 MCP 客户端。

PR 和主分支 CI 在 Windows 和 Ubuntu x64 运行桌面检查。Ubuntu 使用 Xvfb、窗口管理器和临时密钥环。macOS GUI 检查可在合适的桌面会话中手动执行，但不再作为发布门槛。无桌面服务器的验收见[Linux 独立服务](headless_zh.md)。

发布前在 Windows 静默安装 NSIS、在 Ubuntu 安装 DEB，然后打开候选安装包中的程序。运行 `node scripts/verify-packaged-gui.mjs <应用可执行文件的绝对路径>`，由 Playwright 在实际窗口填写新建环境表单、保存配色、退出并重启，检查两项设置。Linux AppImage 在这个流程中仅构建；macOS DMG 和 ZIP 仅做构建与架构校验，不安装或执行 GUI。

2026-12-01 本地复验。Windows x64 完整桌面与客户端套件通过 39/39，打包后的可执行文件通过创建环境和重启持久化测试。WSL2 Ubuntu 22.04 x64 使用 Linux 原生 Electron、Xvfb、Openbox 和临时密钥环，桌面场景通过 26/26。自本次构建的 DEB 解包运行 Cabin，同样通过创建环境和重启持久化测试。本次未执行托管 macOS 验收，也未走系统级 NSIS 或 DEB 安装。

## 本地客户端验收

2026-12-01，Cabin 0.18.2 在 Windows 上完成离线验收。L2 实际启动系统 Chrome 和指纹 Chromium，29/29 项通过；桌面与 MCP 套件使用隔离测试环境，39/39 个场景通过。上表外网站点的数据来自 11 月 30 日的独立抽检。这次更名验收仅在 Windows 上执行。

Windows 界面套件使用固定版本的 MCP SDK 1.32.2、Playwright MCP 0.0.86 和 Chrome DevTools MCP 1.14.0。SDK 连接 HTTP 和 stdio、枚举五个基建工具并请求环境摘要。两个页面客户端与标准 CDP 脚本连接环境专属地址，并在本地测试标签页上实测键鼠拟人化整形。检查本次运行的 E2E-12 结果。

Windows 打包还会用 Node 启动解包后的 stdio 入口并枚举工具。离线 Electron 套件使用临时 SQLite 数据库、设置存储和虚构代理地址，验收旧配置读取、主动保存加密、密钥库不可用、恢复回滚与重试。
