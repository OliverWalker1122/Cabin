<div align="center">

<img src="assets/icon.png" alt="Cabin" width="72" />

# Cabin

**开源、本地优先的多账号浏览器管理器**

[![CI](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml/badge.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml)
[![Release](https://github.com/OliverWalker1122/Cabin/actions/workflows/release.yml/badge.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/release.yml)
[![Tests](https://raw.githubusercontent.com/OliverWalker1122/Cabin/badges/tests.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml)
[![Coverage](https://raw.githubusercontent.com/OliverWalker1122/Cabin/badges/coverage.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml)
[![GitHub Release](https://img.shields.io/github/v/release/OliverWalker1122/Cabin?label=release&color=0969da)](https://github.com/OliverWalker1122/Cabin/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue.svg)](https://github.com/OliverWalker1122/Cabin/releases)
[![License](https://img.shields.io/badge/license-AGPL--3.0%20%7C%20Commercial-orange.svg)](LICENSE)

[English](README.md) · 简体中文

[核心特色](#核心特色) · [安装](#安装) · [手动使用](#手动使用) · [AI Agent 接入](#ai-agent-接入) · [测试与验证](#测试与验证) · [许可证](#许可证)

</div>

---

**Cabin** 为每个账号保留一套独立的浏览器环境。你可以自己操作，也可以让 Pi、Codex、Claude Code 或其他可信客户端接手指定环境。更换 Agent 时，浏览器资料和授权仍由你掌握。

**v0.23 候选版本** · [快速上手](docs/quickstart_zh.md) · [保险库](docs/vault_zh.md) · [无桌面 Linux](docs/headless_zh.md) · [开发与验收记录](docs/v0.20-0.23_zh.md)

[观看 60 秒英文演示](site/cabin-lab.mp4)。三个合成账号打开同一地址，只有一份只读报告遇到临时错误。保留其他结果，重读该报告后汇总 24 条待复核记录。源码目录执行 `npm run demo:lab` 即可打开测试站，无需真实账号。

<p align="center">
  <img src="docs/images/overview-zh.png" alt="Cabin 工作台总览" width="100%" />
</p>

## 核心特色

- **日常管理**。按 Ctrl+K 或 ⌘K 搜索环境、标签和命令。按分组启动、检查环境、创建快捷方式、预览并导入 Chrome 书签与部分显示偏好，查看内存与磁盘用量。
- **AI 工作台**。环境列表显示连接的 Agent、待处理请求与代理出口。同一出口 IP 出现在多个运行节点时会提醒。打开右侧工作台可同时预览四个环境，点开任意画面可定位原窗口或确认接管。接管期间该环境的 Agent 连接会断开，退出接管后可重连。见[预览与接管](docs/architecture_zh.md#工作台预览与人工接管)。
- **[批量迁移](docs/profile-import_zh.md)**。从「新建环境」旁的菜单导入 CSV、TSV、JSON 或兼容的 AdsPower、比特浏览器资料。先预览，再创建新环境。原有账号登录状态、密码和指纹不会随之迁入。
- **本地保险库**。系统密钥库和主密码共同保护身份、登录资料和信用卡。标准网页可在桌面核对后填写。安全码默认不保存，可单独选择本机加密保存。便携备份排除安全码和授权。
- **AI 接入**。桌面首选 Skill 和本机授权。已有脚本可沿用 MCP、REST 和 Guarded CDP。项目可绑定固定环境，可互换任务可选空闲池。遇到 `409 PROFILE_BUSY` 时保留指定环境。
- **网络和浏览器**。每个环境可选系统 Chrome 或 `fingerprint-chromium`。桌面版可用受管 sing-box 代理、HTTPS 订阅、批量测速和失效提醒。绑定代理断线时阻断对应会话，禁止回退直连。
- **运行模式**。桌面自动化默认关闭，只监听本机。静默启动按需创建主窗口。Linux 还可以用独立的 Node.js 服务管理专用直连环境。

**Agent 先使用任务上下文和已授权的工具。** 例如，地址由项目提供，验证码由已有工具处理，Agent 就可以继续。需要的联系资料或卡片没有已知来源时，可以尝试 Cabin。只有需要本人授权、必须本人操作或确实受阻时才请你介入。

```text
Pi / Codex / Claude Code
  └─ Cabin Skill → 本机 CLI → Cabin 桌面授权
      ├─ 环境管理与协助 → 本机 REST → 环境服务
      ├─ 网页操作 → 内置 Playwright → Guarded CDP → 原浏览器环境
      └─ 可选的保险库填写 → 核对授权与来源 → 本机写入
```

[AI-First 产品原则](docs/product_zh.md#ai-first-的产品原则) · [接入架构和协议分工](docs/architecture_zh.md#5-本地自动化与-guarded-cdp)

## 安装

- **桌面安装包（推荐）**：前往 [GitHub Releases](https://github.com/OliverWalker1122/Cabin/releases) 下载最新发行版（`Windows .exe`、`Linux .AppImage / .deb`、`macOS Apple Silicon .dmg / .zip`；`main` 分支未发布改动将于下一版本打包），可用 `sha256sum -c SHA256SUMS.txt` 或 `gh attestation verify <file> --repo OliverWalker1122/Cabin` 校验完整性。
  > macOS 包仅面向 Apple Silicon（`arm64`），采用 **ad-hoc 签名、未经 Apple 公证**，仅做构建与签名校验、未做实机验收；首次打开如被拦截，请按 [Apple“仍要打开”指引](https://support.apple.com/en-us/102445)放行。
- **从源码运行**（需 Git + Node.js `22.23.4`）：
  ```bash
  git clone https://github.com/OliverWalker1122/Cabin.git && cd Cabin && npm ci && npm run dev
  ```
- **首次启动引导**可设置数据目录并准备 `sing-box`。当前没有推荐的指纹内核。在 **设置 → 组件** 手动安装后，按环境绑定版本。Windows 和 Linux x64 可预览 Camouwolf（代理和 Guarded CDP）及 Camoucat（仅限无代理桌面使用，无 CDP）。两者各自保存浏览数据。历史版 148 保留兼容。修改默认版本只影响新建环境。详见[内核评估与验证结果](docs/kernel-evaluation_zh.md)。
- **[按环境升级](docs/kernel-evaluation_zh.md#一个环境如何升级和回滚)** 支持提醒确认、自动跟随推荐版、固定版本。安装或修改默认版本不会更换已有环境。升级成功后保留一个本地恢复点，回滚时同时还原旧版和当时的浏览器数据。

## 手动使用

1. **添加代理**（直连可跳过）：进入**代理 → 添加代理**（或**批量导入**），粘贴分享链接、Clash YAML/JSON 或 `host:port:user:pass`，保存并检测出口 IP。
2. **新建环境**：进入**环境 → 新建环境**，填写名称（**创建数量**最多 50，支持按顺序轮询分配代理），选择**防关联浏览器**或**标准 Chrome**，绑定代理后点击**创建环境**。
3. **启动并登录**：点击**启动**。时区默认自动对齐代理出口（语言默认 `en-US`，可在**查看详情**修改），启动前自动安全自检，Cookie 与指纹跨重启持续保留在本机。
4. **日常工具**：运行中可在**查看详情**免扩展导入/导出 JSON 或 Netscape Cookie；工具栏支持窗口平铺；`··· → 拟人输入` 支持模拟真人打字；**设置 → 常规**支持 `.mcbackup` 加密备份与数据目录切换。

## AI Agent 接入

在 **AI 接入 → 快速接入** 开启本机服务，复制 `npx skills add` 命令到 PowerShell 或终端，选择 Pi、Codex 或 Claude Code。重新加载 Skill 后直接说“用 Cabin 打开我的工作环境”。在桌面核对项目和授权范围，无需复制密钥。可随时撤销。详见[快速入门](docs/quickstart_zh.md)。

**按需使用[保险库](docs/vault_zh.md)**。如果明确想用 Cabin 填卡，可以说“用保险库填写当前结账页，填好后等我检查”。你选择整表填写或逐项定位。每次真实填卡都要在桌面核对商户、收卡方和字段。默认由你离开卡片页后恢复连接，也可在本次确认时允许核实填写后自动交还控制权。恢复后，连接该环境的工具可能看到页面里的卡片信息。填写不包含提交或支付授权。

### 高级接入与旧版客户端

<details>
<summary>已有 MCP 客户端或自写脚本时展开。使用桌面 Skill 可跳过。</summary>

1. 在 **AI 接入 → 高级设置** 打开 **启用本地 CDP 与 MCP**，点击 **测试连接**。服务默认在 `127.0.0.1:18922` 校验访问密钥。
2. 展开 **客户端配置**。在 **Playwright MCP** 或 **DevTools MCP** 下点击 **复制配置** 可获得 JSON。在 **CDP 脚本** 下点击 **复制脚本** 可获得 JavaScript。启用鉴权时复制内容包含密钥，请仅在受信任的本机客户端使用，勿粘贴到对话中。
3. 将配置写入本机客户端，或按下例调整脚本。

   **MCP 客户端**（默认槽单任务配置，适用 Claude Code、Cursor、Windsurf、Cline；Codex 请改写为 TOML）：
   ```json
   {
     "mcpServers": {
       "cabin": { "url": "http://127.0.0.1:18922/t/<ACCESS_TOKEN>/mcp" },
       "playwright": {
         "command": "npx",
         "args": ["-y", "@playwright/mcp@0.0.86", "--cdp-endpoint", "ws://127.0.0.1:18922/t/<ACCESS_TOKEN>/devtools/browser"]
       }
     }
   }
   ```
   **DevTools MCP** 使用 `chrome-devtools-mcp@1.14.0`，附带 `--no-usage-statistics --no-performance-crux`。仅支持 stdio 的客户端可运行 `node scripts/mcp-stdio.mjs` 并传入 `MULTICHROME_API_URL` 与 `MULTICHROME_API_TOKEN`。

   **Playwright / CDP 脚本**（多环境并发推荐，需先安装 `npm i playwright`）：
   ```javascript
   import { chromium } from 'playwright';
   const token = process.env.CABIN_TOKEN;
   const res = await fetch('http://127.0.0.1:18922/api/v1/profiles/start', {
     method: 'POST',
     headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
     body: JSON.stringify({ name: 'Profile-1' }),
   });
   if (!res.ok) throw new Error(await res.text());
   const { data } = await res.json();
   const browser = await chromium.connectOverCDP(data.wsEndpoint, { headers: { Authorization: `Bearer ${token}` } });
   const page = browser.contexts()[0].pages()[0] || (await browser.contexts()[0].newPage());
   ```
   （并发场景务必连接各环境专属 `wsEndpoint` 并复用 `browser.contexts()[0]`，不要调用 `newContext()`；任务结束断开 CDP 即可让环境立即回归空闲。）

4. **内置 MCP 工具**。环境管理使用 `list_profiles`、`start_profile`、`stop_profile`、`switch_active_profile` 和 `manage_profile`。最后一项也处理普通资料授权、填写申请与交接状态。页面操作由外部浏览器客户端承担。Agent 操作流程由 [Cabin Skill](skills/cabin/SKILL.md) 统一维护，运行诊断见 `multichrome://diagnostics`。

</details>

## 测试与验证

| 层级 | 命令 | 范围 |
| :--- | :--- | :--- |
| **L1 单测与 V8 覆盖率** | `npm test` · `npm run test:coverage` | 领域策略、代理、MCP/REST 与 CDP Guard 契约（徽章同步自 `main` 分支 Ubuntu CI） |
| **L2 安全对抗 E2E** | `npm run test:e2e` | 双引擎离线代理隔离、断网零直连、WebRTC 防泄露与 `lies=0` 反 Hook |
| **L3 桌面与 MCP** | `npm run test:ui` · `npm run test:ui -- --desktop-only` | 完整桌面 GUI + 真实 Playwright/DevTools MCP 与 CDP 客户端（`--desktop-only` 仅跑桌面 GUI 子集） |
| **L4 外网真站抽检** | `npm run audit:live -- --proxy="<代理名>"` | 按需双引擎抽检 CreepJS、BrowserScan、BrowserLeaks 与 PixelScan |
| **L5 本地业务验收** | `npm run test:lab` · `npm run test:service` | 桌面授权、验证、测试卡和回执中断恢复。Linux 服务验收三环境报告与重启持久化。 |

本地运行 `npm run ci` 执行检查、单测和构建。应用运行测试请按[验证文档](docs/verification_zh.md)分别执行。各平台实测、未验证项目和已知限制见 [v0.23 验收记录](docs/v0.20-0.23_zh.md)。

## 文档与社区

- **文档**：[架构设计](docs/architecture_zh.md) · [产品定位](docs/product_zh.md) · [验证记录](docs/verification_zh.md) · [路线图](ROADMAP_ZH.md) · [更新日志](CHANGELOG.md) · [开发与打包](docs/development_zh.md) · [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md)
- **社区**：[LINUX DO](https://linux.do/)

## 许可证

采用 **GNU AGPL v3.0（`AGPL-3.0-only`）与商业授权双许可**（个人及遵循 AGPL-3.0 的开源使用免费；闭源分发或商业集成需商业授权）。Cabin 名称与图标保留商标权；可选组件 `sing-box` 与 `fingerprint-chromium` 遵循各自上游许可证。[LICENSE](LICENSE) · [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)

Cabin 是独立开源项目，与 Google LLC 无关。Google Chrome 是 Google LLC 的商标。
