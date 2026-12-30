# 无桌面 Linux 上的 Cabin

[English](headless.md) · [CLI 和项目绑定](quickstart_zh.md) · [验收记录](v0.20-0.23_zh.md)

**适用场景**是同一台 Linux 主机上的本地脚本或 MCP 客户端需要可重复打开的系统 Chrome 环境。使用独立的 Node.js 进程和 Chrome 原生 [Headless 模式](https://developer.chrome.com/docs/chromium/headless)，无需 Electron、桌面会话或虚拟显示。

| 项目 | 桌面版 | 独立服务 |
| --- | --- | --- |
| 数据 | 现有本地配置、环境目录和系统密钥库 | 新建专用目录及独立的环境清单 |
| 浏览器 | 系统 Chrome 或按需安装的 Chromium | 仅接受系统 Chrome 模式，需可执行的 Linux Chrome 或兼容 Chromium |
| 网络 | 可绑定受管代理 | 仅支持未绑定的直连测试环境，拒绝带代理配置的创建请求 |
| 管理 | 图形界面、CLI、REST、MCP | CLI、REST、MCP，可启动、停止、列出和切换环境 |
| 保险库与交接 | 本地保险库和桌面通知 | 无桌面保险库、身份填写和本人交接 |

**请勿把桌面目录交给独立服务。** 原有的登录状态和代理不会自动迁移。需要绑定代理时请使用桌面版。独立服务不接受其他引擎、启动网址或桌面专属管理动作。

## 准备目录和运行环境

使用普通 Linux 用户、Node.js 22.16 或更新版本、可启用原生沙箱的 Chrome，以及本机可用的浏览器运行库。先在构建机安装项目依赖并运行 `npm run build:service`，将整个 `dist/standalone` 目录复制到目标机。也可解压对应版本的独立包。目录内有 CLI、Skill 和许可证。运行端无需再次安装 npm 依赖。

在**同一个私有终端**逐步执行下面的命令。把示例路径换成本机路径。关闭命令跟踪。示例在本机临时生成一次随机访问密钥，交给当前终端和子进程，适合短时验证。长期运行时请由自己的进程管理器安全注入密钥，并通过服务管理器结束进程。不要在命令参数、聊天、仓库或日志中保存密钥。

```sh
cd /path/to/standalone
CLI="$PWD/cli/cabin.mjs"
export MULTICHROME_API_TOKEN="$(node -p "'mc_live_' + require('node:crypto').randomBytes(24).toString('base64url')")"
export MULTICHROME_API_URL=http://127.0.0.1:18922
node "$CLI" service --directory "$HOME/.local/share/cabin-demo" \
  --browser /usr/bin/google-chrome --port 18922 --max-running 3 &
service_pid=$!
```

看到 `Cabin service ready` 后继续。首个数据目录必须为空，Linux 用户应拥有该目录且权限为 `0700`。不存在时服务会创建。避免部署在共享或同步目录。若主机已有桌面实例，请同时改动服务端口和本地客户端地址。只允许回环连接。`--max-running` 接受 1 到 32，默认 8。

先创建环境，再把完整的 `<UUID>` 换成实际返回的 ID。最后三行关闭本次演示并清理临时环境变量。停止服务会关闭其管理的浏览器，保留本地资料，下次对同一目录执行相同服务命令即可复用。

```sh
node "$CLI" doctor --json
node "$CLI" create --name North --group Lab
node "$CLI" list --json
node "$CLI" start --id <UUID> --json
node "$CLI" sessions
node "$CLI" stop --id <UUID>
kill -TERM "$service_pid"
wait "$service_pid"
unset MULTICHROME_API_TOKEN MULTICHROME_API_URL
```

## 客户端和排错

- 在运行服务的主机上启动 `node "$CLI" mcp`，让本地客户端提供相同的密钥和地址。启动环境得到专属 `wsEndpoint`，页面客户端用 Bearer 头连接并复用已有浏览器上下文。不要将服务公开到局域网或公网。
- `CAPACITY` 表示达到并发上限。请先确认哪些环境可停止。`LAUNCH_FAILED` 时检查 Chrome 路径、系统依赖、用户权限及沙箱支持。`UNSUPPORTED_OPERATION` 表示该功能需要桌面版。避免用关闭沙箱、改为 root 或绕过代理要求来解决错误。
- 环境清单写入 `cabin-profiles.json`。服务通过独占目录锁拒绝同一目录的第二个进程。浏览器保存在各自的用户目录，权限和备份由部署者负责。服务不会把访问密钥放进浏览器子进程。

## 自检和基准

源代码仓库执行 `npm run build:service` 后，在 Linux 运行 `npm run test:service`，或 `npm run test:service -- /path/to/chrome`。使用临时目录和随机密钥，核对无密钥拒绝访问、CLI 与 stdio MCP、独立登录状态、并行报告、单次读请求恢复、关闭、重启和本地状态。只访问本机测试页面。

从源码目录调用 `npm run test:service -- --package /path/to/standalone` 可验收已解压的本地构建。测试会直接运行该目录的 CLI 和实验站代码，只选择自己构建或已验证来源的安装包。另会检查三种客户端的 Skill 是否能安装到临时项目，并核对说明与许可证文件。

输出的 `readyMs` 是启动服务至监听就绪的时间。`launchMs` 包含通过 CLI 并发打开三个预先准备的环境，截止到得到三个受保护端点。`mainRssBytes` 只测 Node 主进程。不能据此推算所有 Chrome 进程占用、首次安装用时或线上站点耗时。
