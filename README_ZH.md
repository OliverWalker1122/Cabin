<div align="center">

<img src="assets/icon.png" alt="Cabin 的双太空舱图标" width="72" />

# Cabin

**AI-First · Local-First 开源浏览器**

[English](README.md) · 简体中文

</div>

Cabin 是一款开源、AI 优先（AI-First）、本地优先（Local-First）的浏览器。它把各环境的 Cookie、本地存储和登录状态分别保存在你的电脑上。你可以亲自打开窗口操作，也可以让兼容的 AI 客户端接入同一个会话。每个环境都可以绑定自己的代理。

<p align="center">
  <img src="docs/images/overview-zh.png" alt="Cabin 桌面显示常用环境、各环境绑定的代理和浏览器运行状态" width="100%" />
</p>

## 开始使用 0.19.2

安装 Git 及 CI 使用的 Node.js 22.23.4 后，即可从源码启动。桌面安装包发布后可在 [GitHub Releases](https://github.com/OliverWalker1122/Cabin/releases) 获取。

0.19.2 修复 macOS 打包时跳过代码签名的问题，并校验 DMG 和 ZIP 内应用的签名完整性；包含 0.19.1 的数据目录选择、旧配置合并和组件设置改进。具体变更见[更新日志](CHANGELOG.md#0192---2026-12-11)。下方平台结果保留为 0.18.2 的历史验证记录，本次构建及安装包检查以 GitHub Actions 记录为准。

macOS 安装包适用于 Apple Silicon，采用 ad-hoc 签名，**未经过 Apple 公证**。请替换“应用程序”中的旧版；若提示无法验证开发者，可按 [Apple 的“仍要打开”指引](https://support.apple.com/en-us/102445)允许从官方 GitHub 下载的应用。签名完整性校验不等于实机运行验收。

```bash
git clone https://github.com/OliverWalker1122/Cabin.git
cd Cabin
npm ci
npm run dev
```

首次打开会引导安装 `sing-box` 和 `fingerprint-chromium`，并提供官方 GitHub 链接供核实来源；也可以选择稍后安装。你可以在**设置 → 组件**管理组件，或指定本机 Google Chrome 的可执行文件路径。两种浏览器均使用 Chromium 的 Blink 渲染引擎。桌面默认使用黑白配色，可选的 Cabin 配色取自太空舱图标的深蓝、青蓝和橙色。两套配色都支持浅色和深色外观。

全新安装默认使用 `Cabin` 统一数据目录（Windows 为 `%APPDATA%\Cabin`），首次打开引导即可在下载 `sing-box` 和 `fingerprint-chromium` 前更改到其他盘符（例如 `D:\CabinData`）；升级时继续读取已有 `multichrome` 配置。在**设置 → 常规 → 存储位置 → 数据目录 → 更改目录**中，可直接指向已有 Cabin 数据目录（不复制也不覆盖文件）；若选择空目录，默认仅更改目录指向（不复制现有数据），也可按需勾选复制现有配置、代理、浏览器环境与组件到新目录（保留原目录作为备份）。卸载程序或更换安装目录不会清除用户数据。

若旧版配置与浏览器数据分开存放，可使用“合并配置到此目录”将配置复制到当前数据目录，不搬动已有浏览器环境和内核。旧配置目录保留作备份，目标中存在冲突文件时会拒绝覆盖。

## 手动打开第一个环境

1. 如果账号需要代理，先在**代理**页添加代理并检测出口 IP。使用直连时可直接进入下一步。
2. 点击**新建环境**，取一个便于辨认的名字，选择连接方式。启动前核对时区和语言。时区可跟随代理出口，语言默认是 `en-US`，可以单独调整。新安装默认开启启动前安全检查，已有用户的开关选择会保留。
3. 启动环境并登录账号。下次打开时，Cabin 会使用同一份本地浏览器资料。如果自动操作期间出现人机验证，可以切到该窗口手动完成。

## 迁入已有账号，接入现有脚本

从其他浏览器迁入账号时，可以先创建环境，再导入选定的 Cookie。已有的 Cabin `.mcbackup` 备份可以恢复设置和环境元数据。完整导入外部浏览器的整个 profile 目录及其站点数据已列入[路线图](ROADMAP_ZH.md)。

要复用 Playwright 或 CDP 脚本，先开启本地自动化并启动目标环境，再将该环境受保护的 CDP 地址传给 `chromium.connectOverCDP()` 或其他 CDP 客户端。如果脚本原来会自行启动浏览器，将这一步改为连接现有会话。兼容的 AI 客户端可以通过 Cabin 的 MCP 工具选择、启动和停止环境。具体页面操作由页面客户端执行，发送给模型的页面数据也取决于该客户端。[架构与自动化](docs/architecture_zh.md)

**设置 → 自动化与 MCP → 快速接入**中的“复制完整接入”一次复制当前接入方式的配置、访问密钥和 AI 使用规则。复制内容含本地访问密钥，应仅交给你信任的客户端。

## 在服务器上使用

Cabin 目前以桌面应用运行。在具有图形会话的 Linux 主机上，可以使用 `--tray` 隐藏主窗口并启动应用。在无显示环境中通过 SSH 直接启动的 Linux 服务已列入规划。[服务器路线图](ROADMAP_ZH.md)

## 如何验证

外部自动化默认关闭，开启后仅监听本机回环地址。绑定的代理失效时，Cabin 会阻断该环境的连接，防止回退到直连。源码和验证文档提供了对应机制和复现方法。[架构](docs/architecture_zh.md) · [验证文档](docs/verification_zh.md)

| 平台 | 0.18.2 已记录的桌面验证 |
| --- | --- |
| Windows x64 | 39 个桌面与客户端用例全部通过。打包后的可执行文件也通过了创建环境、退出并重新启动后恢复环境的检查。 |
| Linux x64 | 在 WSL2 的 Ubuntu 22.04 中，原生 Linux Electron 使用 Xvfb 和 Openbox，通过了 26 个桌面用例。从 DEB 解包的应用也通过了创建环境和重启恢复检查。 |
| macOS（Apple Silicon） | 尚无原生运行验收记录。发布时仅做构建和 ARM64 架构校验，不再额外申请 GUI 测试机。 |

`npm run ci` 可运行基础检查、测试和构建。在图形会话中运行 `npm run test:ui -- --desktop-only` 会打开真实的 Electron 窗口，操作导航、环境管理和设置。验证文档记录了测试日期、前置条件、浏览器版本及各类安装包的验证范围。[测试命令与记录](docs/verification_zh.md)

## 社区

[LINUX DO](https://linux.do/)

## 项目文档

- [产品定位](docs/product_zh.md) · [路线图](ROADMAP_ZH.md) · [更新日志](CHANGELOG.md)
- [开发与打包](docs/development_zh.md) · [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md)

Cabin 采用 **GNU AGPL v3.0（`AGPL-3.0-only`）与商业授权双许可**。个人及遵循 AGPL-3.0 的开源使用完全免费；如需闭源分发、闭源集成进商业产品/SaaS 服务，或豁免 AGPL-3.0 开源义务，请联系获取商业授权。Cabin 名称与双太空舱图标保留商标权。可选组件 `sing-box` 和 `fingerprint-chromium` 分别遵循各自的上游许可证。[开源许可证](LICENSE) · [商业授权与商标说明](COMMERCIAL-LICENSE.md)
