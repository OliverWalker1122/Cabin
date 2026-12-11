<div align="center">

<img src="assets/icon.png" alt="Cabin" width="72" />

# Cabin

**专为 AI Agent 打造的开源本地指纹浏览器**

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

**Cabin** 是一款开源、本地优先（Local-First）的**指纹浏览器（防关联多账号浏览器）**，专为多账号隔离与 **AI Agent** 自动化设计。每个账号拥有独立本地目录、持久化 C++ 级硬件指纹（或系统官方 Chrome）及 Fail-Closed 代理隧道——既可手动操作，也能通过内置 **MCP + Guarded CDP** 让 AI Agent 共享同一个已登录会话。

<p align="center">
  <img src="docs/images/overview-zh.png" alt="Cabin 工作台总览" width="100%" />
</p>

## 核心特色

- **双引擎纯原生防关联**：按环境选用**防关联浏览器**（`fingerprint-chromium`，独立 32-bit C++ 确定性指纹，**默认零 JS Hook、零扩展**）或**标准 Chrome**（系统官方 Google Chrome）。
- **Fail-Closed 零泄露代理**：内置 `sing-box`，支持 HTTP/HTTPS/SOCKS5/VLESS/VMess/Trojan/SS/Hysteria2/TUIC 及 Clash YAML/JSON 导入；强制阻断 QUIC/UDP、WebRTC 与本地 DNS 泄露，代理断线绝不回退直连并立即切断 CDP。
- **控制面 + Guarded CDP 解耦**：内置 **MCP**（HTTP/stdio）与 **REST** 负责环境生命周期、换 IP 与 Cookie；页面交互交给标准 `@playwright/mcp`、`chrome-devtools-mcp`、Playwright 或 Puppeteer。
- **反检测与多 Agent 隔离**：拦截外部覆盖指纹/时区/语言及新建空白无痕上下文，网关自动将点击/滚轮/输入整形为真人贝塞尔轨迹与击键节奏，并执行原子级单会话占用隔离（冲突时在接口与应用日志同步返回 `409 PROFILE_BUSY`）。
- **100% 本地优先**：零云端同步、Cabin 本体零遥测；凭据经系统密钥链（`safeStorage`）加密，支持 `.mcbackup`（`scrypt + AES-256-GCM`）离线备份，自动化默认关闭且仅监听 `127.0.0.1`，组件经 SHA-256 校验。

```text
AI Agent（Claude Code / Cursor / Codex / Windsurf / Cline / Playwright）
  ├── 控制面 ──► Cabin 内置 MCP（/mcp、stdio）· REST（/api/v1/*）
  └── 数据面 ──► @playwright/mcp · chrome-devtools-mcp · connectOverCDP
                             ▼
            Cabin Guarded CDP（127.0.0.1:18922 · 密钥鉴权 · 拟人化输入）
                             ▼
       独立指纹环境（fingerprint-chromium / Chrome）──► Fail-Closed sing-box 代理隧道
```

## 安装

- **桌面安装包（推荐）**：前往 [GitHub Releases](https://github.com/OliverWalker1122/Cabin/releases) 下载最新发行版（`Windows .exe`、`Linux .AppImage / .deb`、`macOS Apple Silicon .dmg / .zip`；`main` 分支未发布改动将于下一版本打包），可用 `sha256sum -c SHA256SUMS.txt` 或 `gh attestation verify <file> --repo OliverWalker1122/Cabin` 校验完整性。
  > macOS 包仅面向 Apple Silicon（`arm64`），采用 **ad-hoc 签名、未经 Apple 公证**，仅做构建与签名校验、未做实机验收；首次打开如被拦截，请按 [Apple“仍要打开”指引](https://support.apple.com/en-us/102445)放行。
- **从源码运行**（需 Git + Node.js `22.23.4`）：
  ```bash
  git clone https://github.com/OliverWalker1122/Cabin.git && cd Cabin && npm ci && npm run dev
  ```
- **首次启动引导**：确认**数据目录**（可先改为非系统盘如 `D:\CabinData`），再点击**安装推荐组件**下载经 SHA-256 校验的 `sing-box` 与 `fingerprint-chromium`（也可稍后在**设置 → 组件**管理）。

## 手动使用

1. **添加代理**（直连可跳过）：进入**代理 → 添加代理**（或**批量导入**），粘贴分享链接、Clash YAML/JSON 或 `host:port:user:pass`，保存并检测出口 IP。
2. **新建环境**：进入**环境 → 新建环境**，填写名称（**创建数量**最多 50，支持按顺序轮询分配代理），选择**防关联浏览器**或**标准 Chrome**，绑定代理后点击**创建环境**。
3. **启动并登录**：点击**启动**。时区默认自动对齐代理出口（语言默认 `en-US`，可在**查看详情**修改），启动前自动安全自检，Cookie 与指纹跨重启持续保留在本机。
4. **日常工具**：运行中可在**查看详情**免扩展导入/导出 JSON 或 Netscape Cookie；工具栏支持窗口平铺；`··· → 拟人输入` 支持模拟真人打字；**设置 → 常规**支持 `.mcbackup` 加密备份与数据目录切换。

## AI Agent 接入

1. **开启本地服务**：进入**设置 → 自动化与 MCP**，打开**启用本地 CDP 与 MCP**（仅监听 `127.0.0.1:18922` 并校验访问密钥，建议保持开启**CDP 自动拟人化输入**），点击**测试连接**确认就绪。
2. **一键复制配置**：展开**快速接入**，选择 **Playwright MCP**、**DevTools MCP** 或 **CDP 脚本**，点击**复制完整接入**（复制含配置块与 AI 编排规则的 Markdown 并自动填入本地密钥；请仅将配置块写入本地客户端配置——Claude Code/Cursor/Windsurf/Cline 用 JSON，Codex 用对应 TOML——切勿泄露，随时可点**重置密钥**吊销旧连接）。
3. **粘贴到 AI 客户端或脚本**：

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
   （偏好 `chrome-devtools-mcp@1.14.0` 可在快速接入切到 **DevTools MCP** 标签，已默认禁用 `--no-usage-statistics --no-performance-crux`；仅支持 stdio 的客户端可运行 `node scripts/mcp-stdio.mjs` 并传入 `MULTICHROME_API_URL` 与 `MULTICHROME_API_TOKEN`。）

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

4. **内置 MCP 工具**：提供 `list_profiles`、`start_profile`、`stop_profile`、`switch_active_profile`、`manage_profile`（创建、克隆、换 IP、清缓存、导入/导出 Cookie）及 `multichrome://playbook`、`multichrome://diagnostics`，支持 AI Agent 自主排障与闭环执行。

## 测试与验证

| 层级 | 命令 | 范围 |
| :--- | :--- | :--- |
| **L1 单测与 V8 覆盖率** | `npm test` · `npm run test:coverage` | 领域策略、代理、MCP/REST 与 CDP Guard 契约（徽章同步自 `main` 分支 Ubuntu CI） |
| **L2 安全对抗 E2E** | `npm run test:e2e` | 双引擎离线代理隔离、断网零直连、WebRTC 防泄露与 `lies=0` 反 Hook |
| **L3 桌面与 MCP** | `npm run test:ui` · `npm run test:ui -- --desktop-only` | 完整桌面 GUI + 真实 Playwright/DevTools MCP 与 CDP 客户端（`--desktop-only` 仅跑桌面 GUI 子集） |
| **L4 外网真站抽检** | `npm run audit:live -- --proxy="<代理名>"` | 按需双引擎抽检 CreepJS、BrowserScan、BrowserLeaks 与 PixelScan |

本地运行 `npm run ci` 执行完整检查与构建。历史桌面验证记录（`0.18.2`）：Windows x64（`39/39`）、Linux x64 WSL2（`26/26`）、macOS Apple Silicon（仅构建/ARM64/签名校验）；最新 `main` 校验以 GitHub Actions 为准。详见[验证文档](docs/verification_zh.md)。

## 文档与社区

- **文档**：[架构设计](docs/architecture_zh.md) · [产品定位](docs/product_zh.md) · [验证记录](docs/verification_zh.md) · [路线图](ROADMAP_ZH.md) · [更新日志](CHANGELOG.md) · [开发与打包](docs/development_zh.md) · [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md)
- **社区**：[LINUX DO](https://linux.do/)

## 许可证

采用 **GNU AGPL v3.0（`AGPL-3.0-only`）与商业授权双许可**（个人及遵循 AGPL-3.0 的开源使用免费；闭源分发或商业集成需商业授权）。Cabin 名称与图标保留商标权；可选组件 `sing-box` 与 `fingerprint-chromium` 遵循各自上游许可证。[LICENSE](LICENSE) · [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)

Cabin 是独立开源项目，与 Google LLC 无关。Google Chrome 是 Google LLC 的商标。
