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

### 环境升级与回滚

- `node --test tests/kernelUpdates.test.js tests/kernelUpdateStorage.test.js` 使用模拟发行包、普通文本目录和内存 SQLite，验证策略选择、修订号、旧数据库迁移、回收站引用、并发清理、快照完整性、就绪失败、恢复中断和手动回滚。不会启动浏览器。
- `npm run test:settings` 通过桌面设置页切换新环境的升级策略，重用目录迁移测试的同一条环境记录，检查已有策略、私有状态保护与迁移后的持久化。
- 下面的预览验收验证真实包启动、复用数据、运行中跳过批量修改和预览版不会自动升级。实际同源升级仍需两个通过准入的同源构建。单版本重启、跨品牌切换和模拟文件测试都不能替代这一项。

### 按具体内核复核

同一发行方有多个可用版本时，`--preview` 必须传完整 ID，例如 `npm run test:e2e -- --no-build --preview=camouwolf-158.0.8127.36-2-win32-x64`。已有核验缓存时，可用 `npm run test:settings -- --reuse-preview=camouwolf` 原地读取安装目录，验证新建、详情和批量升级策略，不重复解压或启动内核。

经授权进行 L4 外网验收时，`npm run audit:live -- --kernel-id=<完整构建ID> --proxy="<已授权的代理名>"` 只使用上述预览目录的同一环境。它必须已绑定该版本、处于关闭状态且无待办升级。命令核验构建并要求代理和 Guarded CDP 均受支持，拒绝切换到默认内核、用户环境、多代理或直接调试模式。检测站会在此测试环境写入站点数据。外网结果须与本地模拟测试分别记录。

在完成构建后，`npm run test:settings -- --browser-archive="<受控归档绝对路径>"` 可进一步验证真实包的本地导入、默认项保持、界面选版、补丁及构建证明链接和删除保护。测试还向隔离目录写入额外文件，检查手动校验能否发现异常、重新导入同版本后能否保留环境绑定和旧目录。使用上游原文件名。只模拟系统文件选择框，不启动导入的程序。导入 Camoucat 时，还会启用测试用全局代理，检查新建环境的按钮是否禁用，以及原代理设置是否保留。Windows 双引擎 L2 还会清空临时默认设置，确认两个环境都能使用各自绑定的同一版本。

验证桌面预览版时，先按项目流程完成构建，再运行 `npm run test:e2e -- --no-build --preview-archive="<受控 ZIP 绝对路径>"`。Windows 必须从此监督入口启动。每个 Windows x64 版本首次导入一次。重测用 `npm run test:e2e -- --no-build --preview=camouwolf` 或 `--preview=camoucat`。两者共用一个固定的 Cabin 测试环境，按发行方分开原生数据。复用时重新校验内核文件，若再次指定 ZIP 也会校验原包。测试连续启动两次，核对本机测试页的语言、时区、核心数及本轮唯一的存储值。Camouwolf 使用本机模拟 HTTP 代理，随后保持目标服务器在线并切断代理，要求导航失败且目标直连次数为零。Camoucat 在进程创建前分别拒绝手动代理、全局代理和 CDP 请求，只在无代理时通过私有管道操作。未指定测试盘时，预览安装和环境放在项目的 `.tmp/browser-tests` 中。测试不会使用个人浏览器配置。

以下是维护者对具体版本的独立检查。先核对[受控清单](../electron/domain/kernelManifest.json)中的文件名、大小、SHA-256 与来源，再在隔离目录中解压。`ARCHIVE` 和 `ENTRY` 分别指向上游归档和已解压的入口。第一条命令调用已配置的 GitHub CLI（`gh attestation verify`）核验候选包，随后复核文件树，不会启动浏览器。按目标平台选择 `--platform`、`--arch`，历史 148 会明确报告没有取得构建来源证明。

```sh
node scripts/verify-kernel-package.mjs --platform linux --arch x64 --archive "$ARCHIVE" --executable "$ENTRY"
node scripts/verify-linux-kernel.mjs --provider camouwolf --root "$WOLF_ROOT" --inspect-dns
node scripts/verify-linux-kernel.mjs --provider camoucat --root "$CAT_ROOT" --inspect-dns
node scripts/verify-linux-kernel.mjs --provider camoucat --root "$CAT_ROOT" --inspect-dns --bidi
```

后三条仅适用于支持非特权用户命名空间的原生 Linux x64。以普通用户运行，需要 Node.js 22 或更高版本、项目依赖、Bubblewrap、util-linux 和 iproute2。`WOLF_ROOT` 与 `CAT_ROOT` 各自指向与相应主程序同级的目录。浏览器在无外网的独立沙箱内，工作进程会检查回环网络及权限。未通过时终止测试，不回退到宿主网络。DNS 接收器只存在于临时网络空间内。

Camoucat 命令可加 `--desktop`，用实际桌面管道在无代理阶段验证两次启动和存储。代理阶段仍用实验驱动，不能由这项测试推断桌面可以使用代理。不要与 `--bidi` 同用。

Camouwolf 命令可加 `--guarded`，在同一隔离网络中另测真实 Guarded CDP 中继。要求拒绝未授权和并发连接、拦截隐身上下文、支持框架内操作、接管后恢复同一标签页，并在收到模拟代理故障通知后撤销连接和阻止重连。

验收依次验证页面操作、无代理对照、模拟代理和切断代理后的行为。`--inspect-dns` 按类别报告本地解析，省略时只检查 UDP 计数。Camoucat 当前在本机名未映射时应报失败。为验证原因，可另加 `--map-hostname` 对比，映射只写入沙箱。两次结果均须保留，不能用后者覆盖原始失败。详见[分平台记录](kernel-evaluation_zh.md#linux-断网实验)。

## 验收与发布要求

### Windows 本机浏览器测试

可在仓库根目录的 `.cabin-test-drive.local` 写一个盘符，例如 `E:`。该文件仅在本机使用，不纳入 Git。Windows 监督器将临时文件放到 `E:\CabinBrowserTests\session`，固定预览环境与安装位于同级的 `preview-win32-x64`。检测不到指定盘、目录被重定向、上次清理未完成或空间不足时中止，不切换磁盘。带原包的验收预留 12 GiB，普通测试预留 2 GiB。父进程等测试退出后清理临时目录，保留固定配置和已校验的安装。首次运行、隔离与篡改修复等需要空白数据的用例仍使用受保护的独立目录。

用 `npm run test:probe -- --slot=1 --repeat=2` 在真实 Chrome 里连续验证两次页面交互。固定诊断槽是 `probes\slot-1` 和 `probes\slot-2`。未指定测试盘时沿用 `~/.cache/cabin-browser-tests/<平台>/`。`--repeat` 在同一进程和诊断槽内逐轮创建、关闭隔离的浏览器上下文，全部结束后再关闭浏览器。需要验证全新配置时使用受监督的 L2 套件。不要删除已有用户配置或把个人数据放入测试目录。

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

## 浏览器签名清单验收

- `node --test tests/browserCatalog.test.js tests/kernelUpdates.test.js` 用隔离信任根检验签名、工作流、准入、旧序号、缓存丢失、撤销和试启动恢复。样本使用合成文件哈希，生产信任根必须拒绝它。
- `npm run catalog -- check` 离线检查待发布计划和逐包记录。联网运行 `npm run catalog -- audit --bundled` 复核已纳入清单且有证明的公开构建，无需重新下载归档。来源核验与系统实机验收分别记录。
- 在受监督的 `npm run test:settings -- --reuse-preview=camouwolf` 验证初始内置清单和联网开关。使用已有测试安装时，按[独立发布说明](browser-catalog_zh.md)复用同一环境。生产签名及发布后的首次在线刷新另行验收。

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
| `UX-09` | 新安装默认使用 Cabin 配色和「仅列表」。星标环境后开启「卡片和列表」，重载核对视图、星标和快捷方式的展开状态。分别检查 Cabin、蓝白专业版和黑白灰的浅色、深色显示与配色持久化。 |
| `E2E-15` | 检查标题栏、后退与前进的键盘顺序、侧栏收起与展开、状态栏和日志。Cabin 图标和搜索入口随侧栏状态在侧栏与标题栏之间移动。 |
| `WORKSPACE-01` | 通过快捷键和按钮打开搜索，进入 Chrome 个人资料文件夹选择入口，检查磁盘统计和非 HTTPS 订阅拦截。该场景覆盖 Chrome 迁移入口，表格导入另见下文。 |
| `E2E-21` | `npm run test:tray` 可单独复现。静默开机零窗口，唤醒后出现窗口，关闭后释放渲染器，MCP 五项工具仍在，再次唤醒成功。 |
| 独立服务 | 在 Linux 上执行 `npm run build:service`、`npm run test:service`。见[部署与基准](headless_zh.md)。 |

可用 `npm run demo:lab` 启动交互测试站。Linux 上安装 FFmpeg 后可用 `npm run demo:film` 从头生成一分钟英文演示和字幕。该视频使用真实测试站截图和命令执行摘要。所有账号均为合成样例。[分平台实测和限制](v0.20-0.23_zh.md)。

## 工作台与环境导入

执行 `npm run build` 或 `npm run ci` 后，单独运行以下受监督的诊断命令，与其他浏览器套件串行执行。

```bash
npm run test:probe -- --slot=1 --repeat=2 --preview --workbench-ui --screenshots
```

两轮共用一个浏览器进程和固定目录 `slot-1`。每轮新建一个隔离上下文，检查后关闭该上下文，全部结束后再关闭浏览器。截图中的四个预览窗口使用四组模拟环境数据。

在有桌面的 Windows 上，等上一条命令结束后，运行 `npm run test:probe -- --slot=1 --repeat=1 --preview-minimized`。它复用同一受监督目录，以原生最小化窗口和独立测试上下文验证后台预览。内核能报告选中状态时，同一窗口另开一个后台空白标签。测试改变本地网页颜色，解码缩略图和放大图的中心像素，确认窗口保持最小化、不能接管且未调用断开 AI 的接口。再检查跨页导航、还原、再次最小化和隐私遮挡。若还原后窗口仍被遮挡，日志会记录 `document=hidden` 和 `preview=background`。测试只改变诊断窗口的状态。

`--workbench-ui --screenshots` 另存 `workspace-background.png`、`workspace-background-viewer.png` 和 `workspace-professional-background.png`，用于核对模拟画面的“后台”时间标记和接管按钮。运行 `node --test tests/livePreview.test.js tests/liveWorkbench.test.js`，检查取图时切页、重复网址、延迟回包、恢复可见、渲染限流和保护期间清图。单独执行 `npm run test:ui -- --desktop-only --workbench-only` 可在尚未创建环境时验证 Electron 通信、工作台开关和空状态。

加上 `--hidpi` 可在同一个测试目录中按 200% 缩放检查界面。蓝白专业版的环境首页和工作台使用 1920 × 1080 的布局，此时导出 3840 × 2160 的 PNG。检查分组前后概览条的占比、工具栏对齐和高对比度下的数字显示。

**AI 光标验收** 使用同一个固定槽，以下命令串行执行。页面与鼠标输入均使用测试数据。

- `node --test tests/aiCursor.test.js tests/cursorMotion.test.js` 检查目标隔离、断连和隐私保护，以及 60、90、120、144、165、240 Hz 模拟时钟下的插值。
- 上面的 `--preview` 通过真实 Guarded CDP 验证移动轨迹、按下、松开和滚动。`--workbench-ui --screenshots` 生成 `workspace-cursor-tiles.png` 与 `workspace-cursor-viewer.png`。
- Windows 桌面可运行 `npm run test:probe -- --slot=1 --repeat=1 --preview-minimized --cursor-window`。按进程号和窗口边界找到测试窗口，短暂置顶。检查双标签切换时隐藏旧光标、切回后重新定位、最大化、还原和再次最小化。
- 执行 `npm run build` 后运行 `npm run test:probe -- --slot=1 --repeat=1 --cursor-desktop`。在同一个诊断窗口上叠加隔离的 Cabin 桌面光标，分别关闭和打开工作台，核对透明层的窗口顺序、指针像素、预览投递和断连隐藏。像素检查只针对测试透明层。要验证旧内核，可在命令后加 `--legacy-fixture=目录名`，目录为项目 `.tmp` 下解压的 Windows Chromium 148.0.7778.215，须通过内置清单的完整校验。
- `npm run test:settings -- --cursor` 在隔离的 Windows Electron 测试窗口上核对显示层、穿透、层叠顺序、定位、淡出和设置开关。记录两秒内的渲染回调与显示器刷新率。这项测量不代表网页视频帧率。

| 检查 | 覆盖范围 | 验收边界 |
| --- | --- | --- |
| [真实预览](../scripts/verify-live-workbench.mjs) · `--preview` | 在真实 Chrome 的本地测试页验证 JPEG 画面、只读、接管后的点击、文字、退格和滚动。接管断开真实的 Guarded CDP 测试客户端，默认槽和环境专属连接均返回 409，释放后原环境可重连。切换标签页后拒绝旧输入。模拟敏感写入期间停止传图，结束后手动恢复。 | 代理掉线由测试模拟。没有启动四个浏览器、使用外部代理或输入卡片资料。 |
| [渲染层](../scripts/verify-workbench-ui.mjs) · `--workbench-ui` | 加载 `dist/renderer`，模拟环境、预览画面和桌面 IPC。检查 1340 × 820 下导航名称、分组折叠、右栏贴边和左栏宽度持久化，1024 × 720 下键盘开关和焦点返回。展示四个预览，模拟填卡审核时隐藏其中一个。检查 1200 × 768 布局、接管与释放、暂停预览。导入时指定受管代理，核对提交的行号和代理 ID，确认跳过重名行。 | 不启动 Electron，不打开原生文件选择器，也不写入环境。`--screenshots` 将模拟界面截图保存到 `.tmp/ui-screenshots/workspace-*.png`。 |

核对列表截图中的状态、AI 客户端和代理出口。区分多个环境「共用」一个代理和不同代理检测到「同 IP」，检查展开工作台后行操作是否仍然可用。

两项画质测试分开计量，结果不能直接当作实际网站的端到端帧率。

- `--preview` 使用固定槽里的本地动态页，模拟 125% 缩放的 3440 × 1440 显示器。读取 Chrome 返回的 JPEG 帧头，检查缩略图等比缩小、只读大图恢复原始尺寸，报告接收帧率和平均帧大小。
- `--workbench-ui` 使用模拟 IPC，检查超宽和窄窗口的缩略图等宽铺满，放大时保留整张画面。向界面连续发送 36 帧，记录解码完成和下一次界面刷新时仍可用的帧数。核验适配模式忽略留白点击、原始像素模式平移后的点击和滚轮。对照 `workspace-mixed.png`、`workspace-viewer.png` 和 `workspace-pixels.png`。

执行 `node --test tests/profileImport.test.js tests/profileImportIpc.test.js` 检查解析器和主进程处理程序。测试使用临时文件、模拟选择器和内存中的环境服务，覆盖 UTF-8 CSV、TSV、JSON、AdsPower 与比特浏览器字段映射、4 MiB 和 500 行上限、敏感列过滤、重名、代理不可用、部分失败，以及预览凭据的一次性和 10 分钟有效期。

桌面抽查时，在隔离测试工作区使用填有模拟数据的 CSV 模板，验证系统文件选择器和取消操作。选中的行需要代理时，未绑定前应无法导入。无需绑定且未指定代理的行使用全局默认网络。将实际创建数量与预览跳过、未勾选及创建失败的行数逐项核对。重试失败行前重新预览文件。

## 桌面 GUI 验收

`VAULT-01` 用临时目录和合成资料验证 AI 填卡方式切换与重新解锁后的保留，以及本地保险库的创建、录入、脱敏、单字段查看、编辑、锁定、删除与重载，包括深色小窗口。Linux 缺少受支持的系统密钥库时仅验证拒绝使用。完整套件的 `VAULT-02` 用本机运行的浏览器环境验证 MCP 与 REST 交接、桌面确认、拒绝和空闲列表恢复。普通等待不触发交接。`blocked` 请求会保留原环境并通知本人。运行 `npm run test:settings` 另验数据目录复制和重启解锁。以上均不代表外部网站账号注册成功。

在有显示会话的本地构建上运行 `npm run test:ui -- --desktop-only`。该组以临时用户目录打开 Cabin 的 Electron 主窗口，检查导航和键盘焦点、分组、代理导入、设置弹窗及主题持久化。部分场景通过 IPC 准备测试数据，语言切换还会命中真实按钮并发送鼠标按下与松开事件。Windows 的 `npm run test:ui` 继续覆盖外部浏览器窗口与 MCP 客户端。

`WORKBENCH-01` 在该窗口验证工作台开关、内存 JPEG 加载和真实 IPC 对未运行环境的响应。测试不启动外部 Chrome。多窗口布局与单环境实机控制分别按上面的工作台场景核验。

PR 和主分支 CI 在 Windows 和 Ubuntu x64 运行桌面检查。Ubuntu 使用 Xvfb、窗口管理器和临时密钥环。macOS GUI 检查可在合适的桌面会话中手动执行，但不再作为发布门槛。无桌面服务器的验收见[Linux 独立服务](headless_zh.md)。

发布前在 Windows 静默安装 NSIS、在 Ubuntu 安装 DEB，然后打开候选安装包中的程序。运行 `node scripts/verify-packaged-gui.mjs <应用可执行文件的绝对路径>`，由 Playwright 在实际窗口填写新建环境表单、保存配色、退出并重启，检查两项设置。Linux AppImage 在这个流程中仅构建；macOS DMG 和 ZIP 仅做构建与架构校验，不安装或执行 GUI。

2026-12-01 本地复验。Windows x64 完整桌面与客户端套件通过 39/39，打包后的可执行文件通过创建环境和重启持久化测试。WSL2 Ubuntu 22.04 x64 使用 Linux 原生 Electron、Xvfb、Openbox 和临时密钥环，桌面场景通过 26/26。自本次构建的 DEB 解包运行 Cabin，同样通过创建环境和重启持久化测试。本次未执行托管 macOS 验收，也未走系统级 NSIS 或 DEB 安装。

## 本地客户端验收

2026-12-01，Cabin 0.18.2 在 Windows 上完成离线验收。L2 实际启动系统 Chrome 和指纹 Chromium，29/29 项通过；桌面与 MCP 套件使用隔离测试环境，39/39 个场景通过。上表外网站点的数据来自 11 月 30 日的独立抽检。这次更名验收仅在 Windows 上执行。

Windows 界面套件使用固定版本的 MCP SDK 1.32.2、Playwright MCP 0.0.86 和 Chrome DevTools MCP 1.14.0。SDK 连接 HTTP 和 stdio、枚举五个基建工具并请求环境摘要。两个页面客户端与标准 CDP 脚本连接环境专属地址，并在本地测试标签页上实测键鼠拟人化整形。检查本次运行的 E2E-12 结果。

Windows 打包还会用 Node 启动解包后的 stdio 入口并枚举工具。离线 Electron 套件使用临时 SQLite 数据库、设置存储和虚构代理地址，验收旧配置读取、主动保存加密、密钥库不可用、恢复回滚与重试。
