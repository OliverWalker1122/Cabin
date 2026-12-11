<div align="center">

<img src="assets/icon.png" alt="Cabin" width="72" />

# Cabin

**专为任意 AI Agent 打造的开源本地指纹浏览器**

[![CI](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml/badge.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml)
[![Release](https://github.com/OliverWalker1122/Cabin/actions/workflows/release.yml/badge.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/release.yml)
[![Tests](https://raw.githubusercontent.com/OliverWalker1122/Cabin/badges/tests.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml)
[![Coverage](https://raw.githubusercontent.com/OliverWalker1122/Cabin/badges/coverage.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml)
[![GitHub Release](https://img.shields.io/github/v/release/OliverWalker1122/Cabin?label=release&color=0969da)](https://github.com/OliverWalker1122/Cabin/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue.svg)](https://github.com/OliverWalker1122/Cabin/releases)
[![License](https://img.shields.io/badge/license-AGPL--3.0%20%7C%20Commercial-orange.svg)](LICENSE)

[English](README.md) · 简体中文

[简介](#简介) · [核心特色](#核心特色) · [安装](#安装与初始化) · [手动教程](#手动使用教程) · [AI 接入教程](#ai-agent-接入教程) · [测试与覆盖率](#本地测试与覆盖率) · [文档](#文档) · [许可证](#许可证)

</div>

---

## 简介

**Cabin 是一款开源、本地优先（Local-First）的指纹浏览器（防关联多账号浏览器），核心设计是让任意 AI Agent 都能安全接入你的独立账号环境。**

不同于依赖云端同步的传统商业指纹浏览器，也不同于每次冷启动丢登录态、易泄露代理或触发风控的裸跑无头脚本，Cabin 在你的本机为每个账号——AI 服务账号、TikTok/社媒矩阵、跨境电商店铺或测试身份——提供独立的环境目录、持久化 C++ 级设备指纹（或系统官方 Google Chrome）以及 Fail-Closed 代理隧道。日常可以手动打开操作，也可以通过内置 **MCP + Guarded CDP** 让 **任意 AI Agent**（Claude Code、Cursor、Codex、Windsurf、Cline、Playwright/Puppeteer 或自研 Agent）直接接管**同一个已登录会话**——零云端同步，无平台锁定。

<p align="center">
  <img src="docs/images/overview-zh.png" alt="Cabin 桌面工作台展示隔离环境、绑定代理及浏览器运行状态" width="100%" />
</p>

---

## 核心特色

| 核心特色 | 实际能力 |
| :--- | :--- |
| **双引擎防关联 · 纯原生隐匿** | 每个环境可按需选用：**防关联浏览器**（`fingerprint-chromium`）为每个环境分配独立 32-bit 确定性指纹种子，在 C++ 底层隔离 Canvas、WebGL、Audio、字体、ClientRects 与硬件并发数，**默认零 JS 原型 Hook、零未打包扩展**；或选用**标准 Chrome**（系统官方 Google Chrome）搭配独立 `user-data-dir` 与原生 CDP 区域仿真，兼顾重要主号安全性。 |
| **Fail-Closed 零泄露代理隔离** | 内置按需托管的 `sing-box` 代理引擎，支持 **HTTP、HTTPS、SOCKS5、VLESS、VMess、Trojan、Shadowsocks、Hysteria2、TUIC** 及指定网卡直连；支持分享链接、**Clash / Mihomo YAML 与 JSON** 一键粘贴与批量导入。绑定代理失效时**宁可阻断也绝不回退直连**，同步切断对应 CDP 会话，并强制阻断 **QUIC/UDP 绕过**、**WebRTC 真实 IP 泄露**与**本地 DNS 泄露**。 |
| **开放协议，让任意 AI Agent 接入** | 清晰的**控制面 + 数据面**解耦：Cabin 内置 **MCP 服务**（Streamable HTTP + stdio）与 **本地 REST API** 负责环境调度、并发租约、换 IP、Cookie 与诊断；页面操作交给任意标准 **Guarded CDP** 客户端（`@playwright/mcp`、`chrome-devtools-mcp`、Playwright、Puppeteer 或自研脚本），不绑定任何特定 AI 厂商。 |
| **Guarded CDP 防护与多 Agent 治理** | 网关层自动忽略外部自动化脚本覆盖 User-Agent、时区、语言、地理坐标或视口，并拦截新建空白无痕上下文（`Target.createBrowserContext`）；内置**零扩展自动拟人化输入整形**，将瞬时点击、滚动与填表转化为自然贝塞尔轨迹与真人击键节奏；支持独占**环境租约**（防多 Agent 并发撞号，冲突返回 `409 PROFILE_LEASED`）与后台静默启动不抢焦点。 |
| **人工与 AI 共享同一持久会话** | 先手动登录一次，AI 即可复用同一个持久登录态；AI 执行过程中遇到验证码或二次验证（2FA）会自动暂停并标记待处理，人工直接切入该窗口完成验证后交回 AI。同时提供批量创建（单次最多 50 个并按顺序轮询分配代理）、分组/标签/常用收藏、窗口网格平铺、零扩展 JSON/Netscape Cookie 导入导出、手动「拟人输入」、保留 Cookie 清缓存及 7 天滚动 JSONL 审计日志。 |
| **100% 本地优先 · 可审计验证** | 零云端同步、零遥测、无按席位订阅。环境数据、指纹种子、代理配置与内核全部保存在你指定的本地目录；代理凭据与自动化访问密钥经系统密钥链（`safeStorage`）加密保存；支持 `scrypt + AES-256-GCM` 离线加密备份（`.mcbackup`）；外部自动化默认关闭且仅监听 `127.0.0.1`；可选组件经官方 GitHub Release SHA-256 校验后安装。 |

### 架构一览

```text
任意 AI Agent（Claude Code / Cursor / Codex / Windsurf / Cline / 自研脚本）
   ├── 控制面 ──► Cabin 内置 MCP（/mcp 或 stdio）· 本地 REST（/api/v1/*）
   │              列出/启动/停止/切换环境 · 并发租约 · 代理换 IP · 导入导出 Cookie
   └── 数据面 ──► 标准页面控制端（@playwright/mcp · chrome-devtools-mcp · Playwright）
                                 │
                                 ▼
                  Cabin Guarded CDP 守卫网关（127.0.0.1:18922，密钥鉴权）
                  • 拦截指纹/时区/语言覆盖指令，禁止新建空白无痕上下文
                  • 自动将键鼠与滚轮操作整形为真人轨迹与击键节奏
                  • 绑定代理断开时立即切断对应 CDP 会话，绝不泄露本机 IP
                                 │
                                 ▼
              独立隔离的指纹浏览器环境（fingerprint-chromium / 标准 Chrome）
                  └── 专属 Fail-Closed sing-box 代理隧道（禁止回退直连）
```

---

## 安装与初始化

### 下载桌面安装包（推荐）

前往 **[GitHub Releases](https://github.com/OliverWalker1122/Cabin/releases)** 下载最新版本（`0.19.2`）安装包（`Windows x64 .exe`、`Linux x64 .AppImage / .deb`、`macOS Apple Silicon .dmg / .zip`）。版本变更见 [更新日志](CHANGELOG.md#0192---2026-12-11)。

可通过 Release 附带的 `SHA256SUMS.txt` 与 GitHub SLSA 构建溯源证明校验下载产物完整性：

```bash
sha256sum -c SHA256SUMS.txt
gh attestation verify <downloaded-installer> --repo OliverWalker1122/Cabin
```

<details>
<summary><strong>macOS（Apple Silicon）安装说明（ad-hoc 签名，未经 Apple 公证）</strong></summary>

- `0.19.2` 修复了 macOS 打包跳过代码签名的问题，并对 DMG 与 ZIP 内应用的签名完整性做了校验。
- macOS 安装包适用于 Apple Silicon（`arm64`），采用 ad-hoc 签名、**未经过 Apple 公证**。升级时请将新版 `Cabin.app` 拖入「应用程序」替换旧版。
- 若首次打开提示“无法验证开发者”，请按 [Apple 官方“仍要打开”指引](https://support.apple.com/en-us/102445)放行来自官方 GitHub 下载的应用。签名完整性校验不等于实机运行验收。

</details>

### 从源码运行

安装 **Git** 与 **Node.js `22.23.4`**（与 CI 一致）后执行：

```bash
git clone https://github.com/OliverWalker1122/Cabin.git
cd Cabin
npm ci
npm run dev
```

### 首次启动两步完成准备

首次打开 Cabin 会弹出引导向导：

1. **确认数据目录**：全新安装默认使用统一 `Cabin` 数据目录（Windows 为 `%APPDATA%\Cabin`）。点击**更改目录**即可在下载组件前将其改到非系统盘（例如 `D:\CabinData`）。后续卸载或更换安装路径都不会影响数据目录。
2. **安装推荐组件**：点击**安装推荐组件**，按需下载 `sing-box`（代理引擎）与 `fingerprint-chromium`（C++ 指纹内核）。下载前会展示官方 GitHub 来源链接，解压前强制校验 SHA-256。
   - 也可点击**稍后安装**，日后随时在**设置 → 组件**中安装、更新或指定本机 Google Chrome 路径。

---

## 手动使用教程

下面按顺序带你从零启动第一个独立防关联指纹环境。

### 第 1 步：添加并检测代理（使用直连可跳过）

1. 在左侧导航栏进入**代理**，点击**添加代理**（多条节点点击**批量导入**）。
2. 直接粘贴任意支持的代理格式：
   - 单行或多行分享链接（`vless://`、`vmess://`、`trojan://`、`ss://`、`hy2://`、`tuic://`、`socks5://`、`http://`、`https://`）
   - **Clash / Mihomo YAML 或 JSON** 配置片段，或原生 `sing-box` outbound JSON
   - 常见 `host:port` 或 `host:port:user:pass` 格式
3. 保存后执行连接检测，确认节点连通并查看出口 IP 与所属国家/地区。

### 第 2 步：新建指纹环境

1. 在左侧进入**环境**，点击右上角**新建环境**。
2. 填写基础信息：
   - **环境名称**：取一个清晰易辨的名字（例如 `美国店铺-01`、`AI工作号-01`）。提示：调整**创建数量**（最多 50）可批量创建，并在代理下拉中选择**按顺序轮询分配代理**。
   - **浏览器**：多账号防关联选**防关联浏览器**（`fingerprint-chromium`，自动生成独立 32-bit C++ 指纹种子）；重要主号可选**标准 Chrome**（系统官方 Google Chrome）。
   - **代理**：绑定第 1 步添加的代理，或选择**本机直连（绕过系统 TUN）** / **全局默认**。如果该代理已被其他环境占用，Cabin 会主动发出防关联提醒。
   - **分组**：选择或直接输入新分组名（可按需补充标签与备注）。
3. 点击**创建环境**。

### 第 3 步：核对区域参数并启动

1. （可选）双击环境行（或点击 `···` → **查看详情**）检查或调整指纹种子、时区、语言与启动页：
   - **时区**留空时，启动前会自动探测代理出口并对齐对应 IANA 时区。
   - **语言**默认 `en-US`，可独立设置（例如操作美国店铺时保留中文界面）。
2. 点击**启动**。全新安装默认开启启动前安全自检，会在打开窗口前核验代理出口 IP、时区/语言一致性、WebRTC 与 DNS 防泄露锁及内核状态。
3. 在弹出的浏览器窗口中登录目标账号。之后每次打开该环境，Cookie、本地存储与硬件指纹都会持续保留在本机。

### 第 4 步：常用多账号工具与数据管理

- **免扩展导入 / 导出 Cookie**：环境运行中打开**查看详情**，即可通过底层 CDP 导入或导出 JSON / Netscape 格式 Cookie，无需安装第三方扩展。（从外部 Chromium 完整导入整个 Profile 目录已列入[路线图](ROADMAP_ZH.md)。）
- **窗口平铺与一键定位**：同时打开多个账号时，可用工具栏一键网格平铺窗口，或在列表点击**定位**把对应账号窗口切到最前。
- **拟人输入**：在运行中环境的 `···` 菜单点击**拟人输入**，可将文本按真人击键节奏输入到页面焦点处（适合禁止粘贴的场景）。
- **数据目录、旧版合并与离线加密备份**：在**设置 → 常规**中可导出/恢复密码保护的 `.mcbackup`（`scrypt + AES-256-GCM`），自由切换或接回已有**数据目录**（空目录默认仅改指向，也可勾选复制并保留原目录作备份）；升级兼容旧版 `multichrome` 配置，支持**合并配置到此目录**而不搬动环境或内核。同页可切换默认黑白配色或 Cabin 太空舱配色（均支持浅色/深色）。

---

## AI Agent 接入教程

通过以下 4 步，你可以把 **Claude Code、Cursor、Codex、Windsurf、Cline** 或任意 **Playwright / Puppeteer / 自研 Agent** 接到 Cabin，让 AI 直接在你的独立指纹环境中工作。

### 第 1 步：开启本地自动化与 MCP 服务

1. 进入**设置 → 自动化与 MCP**。
2. 打开**启用本地 CDP 与 MCP**。服务仅监听本机回环地址 `http://127.0.0.1:18922`（端口可改），并默认启用系统密钥链加密保护的随机访问密钥。
3. 建议保持开启**CDP 自动拟人化输入**，让网关自动将 AI 的点击、滚动与输入整形为自然的人类节奏。
4. （可选）开启**开机静默驻留托盘**（`--tray`），让 Cabin 在后台常驻，随时响应 AI 调用。
5. 点击**测试连接**，确认显示「监听、鉴权和五项工具发现成功」。

### 第 2 步：一键复制完整接入配置（最快方式）

1. 在同一页面找到**快速接入**卡片，点击**展开**。
2. 按你的使用方式切换标签：
   - **Playwright MCP** — 组合 `cabin` MCP + 官方 `@playwright/mcp`
   - **DevTools MCP** — 组合 `cabin` MCP + 官方 `chrome-devtools-mcp`
   - **CDP 脚本** — 可直接运行的 Node.js REST + Playwright 代码
3. 点击**复制完整接入**。Cabin 会一次性复制**已自动填入真实访问密钥的接入配置**以及配套的 **AI 自动化编排规则**。

> **安全提醒**：复制内容包含你的本地访问密钥，仅应粘贴到你信任的本地 AI 客户端。如需吊销旧连接，随时点击密钥右侧菜单 → **重置密钥**。

### 第 3 步：粘贴到你的 AI 客户端或脚本中

#### 方式 A：接入 MCP AI Agent（Claude Code、Cursor、Codex、Windsurf、Cline 等）

将「快速接入」生成的 `mcpServers` JSON 粘贴到客户端的 MCP 配置文件中（`cabin` 负责环境调度，`playwright` 或 `chrome-devtools` 负责页面交互并走 Cabin Guarded CDP）：

```json
{
  "mcpServers": {
    "cabin": {
      "url": "http://127.0.0.1:18922/t/<ACCESS_TOKEN>/mcp"
    },
    "playwright": {
      "command": "npx",
      "args": [
        "-y",
        "@playwright/mcp@0.0.86",
        "--cdp-endpoint",
        "ws://127.0.0.1:18922/t/<ACCESS_TOKEN>/devtools/browser"
      ]
    }
  }
}
```

提示：如果偏好使用 `chrome-devtools-mcp`，在「快速接入」中切换到 **DevTools MCP** 标签即可生成对应的 `chrome-devtools-mcp@1.14.0`（`--wsEndpoint=...`）配置。

<details>
<summary><strong>使用仅支持 stdio 的 MCP 客户端？</strong></summary>

如果你的客户端暂不支持 Streamable HTTP URL，可通过 Cabin 内置的 stdio 桥接脚本接入（源码运行使用 `scripts/mcp-stdio.mjs`，安装包路径可通过 `GET /api/v1/status` 返回的 `stdioBridgePath` 获取）：

```json
{
  "mcpServers": {
    "cabin": {
      "command": "node",
      "args": ["<CABIN_STDIO_BRIDGE_PATH>"],
      "env": {
        "MULTICHROME_API_URL": "http://127.0.0.1:18922",
        "MULTICHROME_API_TOKEN": "<ACCESS_TOKEN>"
      }
    }
  }
}
```

</details>

#### 方式 B：接入 Playwright / Puppeteer / 自研 AI Agent（REST + Guarded CDP）

通过本地 REST API 启动指定环境并获取其**环境专属**的 Guarded CDP 地址，适合多账号并发执行或迁移已有脚本：

```javascript
import { chromium } from 'playwright';

const token = process.env.CABIN_TOKEN; // 在「设置 → 自动化与 MCP」中复制
const res = await fetch('http://127.0.0.1:18922/api/v1/profiles/start', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  },
  body: JSON.stringify({
    name: 'Profile-1',
    leaseOwner: 'agent-1', // 可选：并发租约锁，避免多 Agent 抢同一账号
  }),
});
const { data } = await res.json();

// 连接到该环境专属的 Guarded CDP WebSocket
const browser = await chromium.connectOverCDP(data.wsEndpoint, {
  headers: { Authorization: `Bearer ${token}` },
});

// 务必复用默认上下文（保留本地登录态与防关联指纹）
const context = browser.contexts()[0];
const page = context.pages()[0] || (await context.newPage());
await page.goto('https://example.com');
```

**迁移已有脚本只需两步**：
1. 把原本的 `chromium.launch()` 改为 `chromium.connectOverCDP(data.wsEndpoint, ...)`。
2. 复用 `browser.contexts()[0]`，不要再调用 `browser.newContext()`（Cabin 会拦截空白无痕上下文以保护登录态与指纹）。

### 第 4 步：下达第一个 AI 任务与人机协作

配置完成后，直接在 Claude Code / Cursor / Codex 中输入类似指令即可开始：

> “查看我当前空闲的 Cabin 环境，以租约 `worker-1` 启动 `美国店铺-01`，打开订单页汇总待处理订单。如果遇到人机验证或二次验证，请立即停止并标记待处理等我手动处理；完成后释放租约。”

- **遇到人机验证 / 2FA 自动交人工**：AI 会暂停操作并调用 `manage_profile(action="flag_checkpoint")`。你在 Cabin 列表中点击该环境的**定位**，在真实浏览器窗口里手动通过验证，再点 `···` → **清除待处理标记**即可让 AI 继续。
- **多环境同时运行**：脚本可分别连接各自环境的 `wsEndpoint` 并行操作；固定端口 MCP 客户端可通过 `switch_active_profile` 切换目标，或在**设置 → 自动化与 MCP → 当前调试环境**手动指定。

#### 内置 MCP 工具与资源速查

| 工具 / 资源 | 用途说明 |
| :--- | :--- |
| `list_profiles` | 按 `status`（`idle` / `running` / `stopped` / `attention`）、`name`、`group`、`tag`、`query` 筛选环境。 |
| `start_profile` | 后台静默启动环境（`background: true`），启用 Fail-Closed 代理并支持申请 `leaseOwner` 独占租约，返回受保护 CDP 地址。 |
| `stop_profile` | 关闭目标环境（校验租约归属），可选在关闭后清理磁盘缓存并保留 Cookie。 |
| `switch_active_profile` | 切换默认共享 CDP 端口所指向的运行中环境。 |
| `manage_profile` | 环境基建与治理操作：`create`、`clone`、`rotate_ip`（代理换 IP）、`clear_cache`、`export_cookies`、`import_cookies`、`acquire_lease`、`release_lease`、`flag_checkpoint`、`clear_checkpoint`。 |
| `multichrome://playbook` | 给 AI Agent 读取的编排规则（租约、可信键鼠交互、错误自恢复）。 |
| `multichrome://diagnostics` | 实时查看活跃 Guarded CDP 会话、卡住的指令、断连原因与脱敏运行告警。 |
| `multichrome://status` · `multichrome://profiles` | 查询当前自动化服务状态与脱敏环境列表。 |

---

## 本地测试与覆盖率

Cabin 提供四层验证体系，内置原生 Node.js V8 代码覆盖率统计（`npm run test:coverage`）与桌面/MCP 端到端回归（详见 [docs/verification_zh.md](docs/verification_zh.md)）：

| 层级 | 命令 | 覆盖与验证范围 |
| :--- | :--- | :--- |
| **L1 单元与集成测试（含 V8 覆盖率）** | `npm test` · `npm run test:coverage` | 验证领域策略、凭据恢复、代理配置、MCP/REST 与 CDP Guard 契约。主分支 CI 自动更新顶部测试通过率与覆盖率徽章。 |
| **L2 核心安全与本地对抗 E2E** | `npm run test:e2e` | 离线覆盖 `fingerprint-chromium` 与系统 Chrome 双引擎：独立代理路由、断网 Fail-Closed 零直连泄露、WebRTC 防泄露、反 Hook（`lies=0`）与指纹确定性。 |
| **L3 桌面与 MCP 客户端** | `npm run test:ui`（`-- --desktop-only`） | 在隔离数据目录中启动真实 Electron 窗口，验证页面交互、设置、批量操作及 `@playwright/mcp` / `chrome-devtools-mcp` / CDP 接入。 |
| **L4 外网真站双内核抽检** | `npm run audit:live -- --proxy="<代理名>"` | 按需手动运行，通过真实代理分别实测双引擎在 CreepJS、BrowserScan、BrowserLeaks WebRTC 与 PixelScan 的表现。 |

外部自动化默认关闭，开启后仅监听 `127.0.0.1` 并强制校验访问密钥与回环 `Host`/`Origin`。本地可运行 `npm run ci` 执行完整 Lint、类型检查、单测与构建。

| 平台 | 0.18.2 已记录的桌面验证（`0.19.2` 构建与安装包校验以 Actions 为准） |
| :--- | :--- |
| Windows x64 | 39 个桌面与客户端用例全部通过；打包可执行文件通过创建环境与重启恢复检查。 |
| Linux x64 | WSL2 Ubuntu 22.04（Xvfb + Openbox）下通过 26 个桌面用例；DEB 解包应用通过创建与重启恢复检查。 |
| macOS（Apple Silicon） | 尚无原生运行验收记录；发布时校验构建、ARM64 架构与 ad-hoc 签名完整性，不额外申请 GUI 测试机。 |

---

## 文档

- [产品定位](docs/product_zh.md) — 目标用户、典型场景与产品原则
- [架构与核心机制](docs/architecture_zh.md) — 双引擎设计、Fail-Closed 代理策略、Guarded CDP、REST/MCP 控制面与分层结构
- [测试体系与平台核验](docs/verification_zh.md) — 四层测试说明、外网检测观测与自动发布流程
- [功能路线图](ROADMAP_ZH.md) — 当前进度、外部 Profile 迁入与无桌面 Linux 服务器规划（有图形会话的 Linux 当前可使用 `--tray` 后台运行）
- [更新日志](CHANGELOG.md) — 版本发布历史（`0.19.2` 及历史版本）
- [开发与构建指南](docs/development_zh.md) — 本地开发、测试命令与三端打包说明
- [安全策略](SECURITY.md) — 安全模型与漏洞反馈方式
- **社区**：[LINUX DO](https://linux.do/)

## 参与贡献

欢迎提交 Issue、功能建议与 Pull Request。贡献前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)，并确认本地 `npm run ci` 全部通过。

## 许可证

Cabin 采用 **GNU AGPL v3.0（`AGPL-3.0-only`）与商业授权双许可**。个人及遵循 AGPL-3.0 的开源使用完全免费；如需闭源分发、闭源集成进商业产品/SaaS 服务，或豁免 AGPL-3.0 开源义务，请联系获取商业授权。Cabin 名称与双太空舱图标保留商标权。可选组件 `sing-box` 和 `fingerprint-chromium` 分别遵循各自的上游许可证。[开源许可证](LICENSE) · [商业授权与商标说明](COMMERCIAL-LICENSE.md)

Cabin 是独立的开源项目，与 Google LLC 不存在隶属、认可或赞助关系。Google Chrome 是 Google LLC 的商标。
