# 开发与构建指南（Development）

[English](development.md) · 简体中文

## 环境要求

- Node.js 22.23.4（与 CI 一致）
- npm 9+
- Git

## 本地开发

```bash
git clone https://github.com/OliverWalker1122/Cabin.git
cd Cabin

# 安装依赖
npm install

# 启动 Vite 前端热更新 + Electron 开发模式
npm run dev
```

## 修改 AI 接入时

先确认[产品原则](product_zh.md#ai-first-的产品原则)和[运行时调用路径](architecture_zh.md#5-本地自动化与-guarded-cdp)。Agent 根据任务已有信息选择资料来源。需要程序保证的权限、来源核对、会话占用和写入条件由主进程执行。

| 改动 | 一起检查 |
| --- | --- |
| Agent 的说明和示例 | 只在 [Skill 及其参考文档](../skills/cabin/SKILL.md) 维护。用同一表单分别验证资料已提供、来源未知和需要本人介入三种情形 |
| 接口和客户端配置 | [MCP](../electron/transport/mcpServer.js) 描述工具契约并返回服务状态。[高级设置](../src/utils/automationSnippets.ts) 生成可直接使用的 JSON 或 JavaScript。两处均不附带 Agent 操作流程 |
| 新增桌面命令 | 区分 Skill 脚本和独立 API 客户端。环境操作复用控制服务，网页操作沿用指定环境的 Guarded CDP。检查项目绑定、授权范围和撤销 |
| 填写与交接 | 分别验证浏览器授权、普通字段授权、单次审核、交还控制和提交权限。保留 `pending` 且已有 `filled` 的场景，避免误判完成 |

修改说明后，可先运行 `node --test tests/cli.test.js tests/automationSnippets.test.js tests/mcpServer.test.js`。这组测试核对分发内容和接口文案。真实模型是否采用建议要另行观察。Skill 以副本安装，仓库或安装包更新后，已有客户端需要同步并重载副本。

## 常用校验命令

```bash
# TypeScript 类型检查
npm run check

# ESLint 代码规范检查
npm run lint

# L1 单元测试、集成测试与分层架构检查
npm test

# 完整生产构建（Vite 渲染进程 + Electron 主进程）
npm run build
```

如需在本地完整运行 `tests/singboxCore.test.js` 中的真实代理核心集成测试，可先临时拉取经 SHA-256 校验的测试用 `sing-box` 二进制（该目录已被 `.gitignore` 忽略，不会进入仓库或安装包）：

```bash
npm run prepare:singbox
npm test
```

## 端到端与真站抽检

```bash
# L2 离线端到端回归（双引擎 Fail-Closed + 反检测对抗）
npm run test:e2e

# 可选：指定外部本地代理执行 L2 线上模式（数据隔离在临时目录，结束后自动清理）
npm run test:e2e -- --live --proxy-a=http://127.0.0.1:10808 --proxy-b=http://127.0.0.1:10809

# L3 界面主流程冒烟测试（独立临时 userData；附加 -- --screenshots 可输出浅深主页对比截图）
npm run test:ui

# L4 外网真站双内核指纹抽检（手动按需执行，不进 CI；--proxy 默认分别实测 C++ 隐私内核与系统 Chrome 内核）
npm run audit:live -- --proxy="MyProxy"
npm run audit:live -- --env="Profile-1"
```

## v0.23 本地验收

先执行 `npm run ci`。构建会生成渲染层、主进程和带有运行说明与许可证的 `dist/standalone`。只需 CLI 时可以单独执行 `npm run build:service`。分发时复制整个目录，运行端使用 Node.js 22.16 或更新版本。

| 入口 | 前提与检查范围 |
| --- | --- |
| `npm run test:frames -- --built` | 单个固定诊断环境，验证桌面 CLI、MCP、REST、两种填卡方式和交接。详见[验证范围](verification_zh.md)。 |
| `npm run test:settings` | 临时桌面配置、目录复制和重启。 |
| `npm run test:tray` | 单独验证托盘冷启动、唤醒、关闭释放和再次唤醒。 |
| `npm run test:lab` | 完整桌面、系统密钥库和 Chrome。要求 L5 实际执行，无法使用密钥库时会失败。可附加 `-- --screenshots`。 |
| `npm run demo:lab` | 启动仅含合成资料的本机站点。也可以从独立包运行。 |
| `npm run test:service` | Linux 普通用户和沙箱可用的 Chrome，无需桌面。支持 `-- /path/to/chrome`。 |
| `npm run demo:film` | 在 Linux 运行服务验收并重新录制演示，需要 FFmpeg。会覆盖 `site/` 中以 `cabin-lab` 开头的演示文件。 |

使用临时身份、临时浏览器和模拟站点。禁止将真实代理订阅、账户资料或本机访问密钥放入样例或截图。验收口径见[实施与验收记录](v0.20-0.23_zh.md)。

## 本地打包安装包

在执行打包前请先运行 `npm run build`：

```bash
npm run build

# 按目标平台打包（产物输出至 release/ 目录）
npm run package:win    # Windows x64 NSIS 安装包
npm run package:mac    # macOS .dmg / .zip
npm run package:linux  # Linux .AppImage / .deb
```

## 桌面界面规范

| 场景 | 实现约定 |
| --- | --- |
| 字体与表面 | 页标题 20px，环境和代理名称与正文同为 14px，名称用字重强调。导航、状态栏与辅助文字统一为 13px，使用 `--mc-font-size-*` 与 Fluent 字体 token。标题栏、侧栏、主工作区和卡片使用实色。详情抽屉可使用半透明与背景模糊。降低透明度时改用不透明抽屉并关闭模糊，强制颜色模式采用系统表面色。 |
| 配色与导航 | 默认黑白灰。Cabin 沿用双舱图标的配色比例。浅色以海军蓝标题栏和侧栏包围舱白工作区，深色使用分层蓝底。舷窗青标示导航选中态，橙色强调收藏；状态和告警使用各自的语义色。两套配色均支持浅色、深色和跟随系统。应用图标和名称排在导航按钮之前。主导航固定在上方。环境页下方的筛选区独立滚动，常用快捷方式和分组分别记住展开状态。窄栏使用浮层选组。 |
| 材质与间距 | 复用 [Win11 主题](../src/theme/win11Theme.ts) 和[语义颜色](../src/theme/semanticColors.css)。外壳、工作区、卡片分别使用 `--glass-shell`、`--glass-workspace`、`--glass-card`。标准卡片圆角 14px、内边距 16px 18px，边框为 1px `--glass-border`，阴影用 `--glass-shadow`。卡片内最多一层 `--glass-card-inner`（圆角 8–10px），小标签用 `--glass-pill`。 |
| 颜色与状态 | 分区图标用 24×24px、圆角 7px；装饰图标通过 `getToneStyle` 跟随配色，用户标签使用 `getTagStyle`。在浅色、深色和强制颜色模式下检查可读性。成功、警告、失败和中性状态用 Fluent `Badge` 的 tint 样式，同时保留文字。 |
| 设置与说明 | 普通设置行最小高度 34px，左侧标签、右侧控件，使用 1px `colorNeutralStroke2` 分隔。原理、路径和参数放进 [InfoTip](../src/components/common/InfoTip.tsx)，避免同一说明同时出现在副标题和提示中。高级设置和接入示例默认折叠，右侧显示摘要，展开按钮同步更新 `aria-expanded`。 |
| 文案与操作 | 每个按钮和标题表达一个动作，例如“健康自检”或“导入本地文件”。协议名、参数和算法名放入提示或示例。避免用斜杠堆叠近义词。保留一个清晰的主要操作，次要操作用 subtle 按钮、带提示及可访问名称的图标，或更多菜单。即时生效的设置页仅在有待保存改动时显示保存动作。 |
| 布局与输入 | 代码示例放在单层内卡片，使用 `white-space: pre-wrap` 换行。窄窗口下检查操作列、弹窗与抽屉是否完整可用。保留可见键盘焦点，页签支持方向键、Home 和 End。过渡使用 100–140ms，并尊重 `prefers-reduced-motion`。 |

## 贡献约定

- 应用默认语言为英文（`en-US`），支持一键切换简体中文（`zh-CN`）。所有新增或修改的用户可见文案需同时提供中英双语（渲染层使用 `useI18n()`，主进程读取 `settings.locale`）。
- 提交与推送前请核查变更，避免包含真实代理节点、凭据、本地路径用户名或用户数据文件（详见 [CONTRIBUTING.md](../CONTRIBUTING.md)）。
