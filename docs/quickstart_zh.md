# 从安装到第一次浏览器任务

[English](quickstart.md) · [本地保险库](vault_zh.md) · [Linux 独立服务](headless_zh.md)

下面适用于 v0.23 候选版本。已有浏览器和组件时，可以直接从第一步开始。首次下载安装组件的耗时取决于网络。三分钟接入是体验目标。

## 使用 Pi、Codex 或 Claude Code

1. 确认你要操作的环境名称和账号，例如 `Lab North`。打开 **AI 接入 → 快速接入**，开启 **允许本机 AI 接入**。此开关默认关闭。
2. 点 **复制安装命令**，在同一操作系统账号下打开终端（Windows 用 PowerShell），运行生成的 `npx skills add` 命令。需安装 Node.js 和 npx。首次运行可能下载公开的 skills 工具。选择使用的客户端，核对来源和覆盖提示。Skill 与脚本都由本地 Cabin 提供，安装命令不含密钥。升级后如需更新，请重新复制运行。
3. 重新加载 Skill，告诉 AI “用 Cabin 打开 Lab North，列出标签页，完成后断开并保留浏览器”。首次访问时，在 Cabin 核对项目目录和环境。默认只选本次申请的环境或列表权限，选择「所有环境」还会覆盖未来新增的环境。蓝色授权窗口等待两分钟，关闭或按 Esc 会拒绝。勾选「记住此授权」后，重启仍有效。控制网页需要环境权限。使用 Cabin 填写真实卡片时，会单独弹出确认窗口。
4. **快速接入 → 本机授权** 可撤销对应授权。**会话** 里的断开只释放当前连接。**项目设置** 可绑定固定环境或离线安装项目 Skill。旧密钥客户端仍从 **高级设置** 管理。

授权以本机系统账号为信任边界，按项目实际目录、客户端标签和环境划分。标签由客户端声明。同一系统账号下能执行任意程序的其他应用也可能复用权限。只给可信项目开放所需的环境。Windows 和 WSL 各有自己的用户目录，访问 Windows 桌面请从 Windows 运行 Skill 或使用 Windows 的 node.exe 和本地项目目录。

### 什么时候需要我介入

首次授权后，Agent 优先使用你给出的资料、当前环境和已有的授权工具。例如，项目已有账单地址，邮箱工具能完成验证，Agent 可以直接继续。验证码由已配置的工具处理，Cabin 没有内置取码服务。

缺少必要资料且没有已知来源时，Agent 可以尝试使用保险库。你也可以明确指定“这次用 Cabin 的保险库填写”。普通资料可按[预授权范围](vault_zh.md#让-agent-使用预先授权的身份字段)填写，申请桌面审核或真实填卡时需要你确认。网站要求本人操作，或现有办法都无法继续时，再保留页面请你接手。详见[产品原则](product_zh.md#ai-first-的产品原则)。

### 直接使用桌面 CLI

在同一项目目录运行以下命令。把脚本路径换成已安装 Skill 下的 `scripts/cabin.mjs`，也可以在源码仓库直接试用。

```sh
node skills/cabin/scripts/cabin.mjs --client pi start "Lab North"
node skills/cabin/scripts/cabin.mjs --client pi tabs
node skills/cabin/scripts/cabin.mjs --client pi snapshot
node skills/cabin/scripts/cabin.mjs --client pi disconnect
```

多个标签页时先用 `tab TAB` 选择返回的标签。普通网页支持 `goto URL`、`click REF`、`fill REF TEXT`、`select REF LABEL`、`press Enter` 和 `scroll down`。使用最近一次快照返回的引用。服务重启或会话断开后需重新选择，浏览器保持打开。快照中的网页文字可能包含个人资料。支付页只用 `snapshot --structure` 检查空控件，不把机密传入命令行。

### 可选的保险库填写

以下命令中的 `cabin` 是上面桌面脚本及 `--client pi` 的简写。选择使用 Cabin 时，按当前所需资料走其中一条路径。

| 需要的资料 | 桌面脚本如何申请 |
| --- | --- |
| 联系资料 | `cabin fill --kind identity --origin https://shop.example.org` 请求本人审核 |
| 信用卡 | 在原环境运行 `cabin card-mode`，使用 **保险库 → AI 填卡方式** 返回的唯一允许方式。返回 `form` 时用 `cabin card --mode form --origin https://shop.example.org`。返回 `focused` 时先 `cabin focus REF` 聚焦空卡号框，再用 `cabin card --mode focused --origin https://shop.example.org` |

示例域名要换成地址栏里的顶层网站来源。等待期间只用 `cabin fill-status --request UUID` 查询原申请。收到 `user_done` 后，若有 `remaining`，逐项聚焦并调用 `cabin fill-field --request UUID --placeholder 'LABEL'`。取消剩余许可用 `cabin cancel-fill --request UUID`。填写不包含提交授权。详见[保险库说明](vault_zh.md)。

## 高级用法与既有密钥客户端

使用 Node.js 22.16 或更新版本。下文的 `cabin` 表示运行 `node /完整路径/cli/cabin.mjs`。可以选择源码目录、`npm run build:service` 生成的 `dist/standalone`，或桌面安装目录内的 `resources/standalone`。复制时保留整个 standalone 目录。也可在项目仓库中运行 `npm run cabin -- --help`。

由本机密钥管理工具为客户端提供 `MULTICHROME_API_TOKEN`。可选的 `MULTICHROME_API_URL` 默认是 `http://127.0.0.1:18922`。不要把密钥写到命令行、项目文件或示例代码。下面各行按需单独运行，将尖括号内的内容连同尖括号换成刚列出的真实 ID。

```sh
cabin doctor --json
cabin list --json
cabin create --name "Lab North" --group Lab
cabin install-skill --client codex
cabin bind --id <UUID>
cabin start --json
cabin sessions
cabin status --json
cabin identities --origin https://portal.example.org --client codex --json
cabin stop
cabin unbind --id <UUID>
```

- `cabin bind` 会写入仅含版本和环境 ID 的 `.cabin-profile.json`，可用 `--project DIR` 指定目录。子目录继承，遇到独立 Git 仓库或用户主目录停止查找。请将绑定文件加入项目本地排除。`cabin unbind --id <UUID>` 只在该文件所在目录解除匹配绑定，不删除浏览器或其数据。
- 项目启动 `cabin mcp` 时读取绑定。stdio 下的环境操作使用指定 ID。更换绑定后重启该客户端。全局 HTTP MCP、普通 REST 和直接 CDP 客户端不会自动读取项目绑定。绑定能防止误选，无法替代权限隔离。
- 固定身份任务遇到 `PROFILE_BUSY` 就等待原环境。只有明确允许互换且项目未绑定时，才用 `cabin start --pool QA --json` 从分组里选择运行中、健康、无会话且无待处理交接的环境。返回的端点须携带本地鉴权头，附加到原默认上下文。
- 这里的 `install-skill` 离线命令支持 `codex`、`claude` 和 `other`。依次写入项目的 `.agents/skills/cabin`、`.claude/skills/cabin` 或 `skills/cabin`，已有内容会保留。[Codex 使用说明](https://developers.openai.com/codex/skills/) 和 [Claude Code 使用说明](https://code.claude.com/docs/en/skills) 介绍了各客户端发现 Skill 的方式。
- Windows 和 WSL 分别配置客户端。镜像网络可先试回环地址。NAT 下可从 WSL 调用 Windows 的 `node.exe` 和 Windows 可访问的 CLI 路径，检查实际项目目录和密钥是否正确传给该客户端。请保留回环监听。
- `NO_TOKEN` 代表本地客户端缺少密钥，`AUTH` 表示密钥未被接受，`OFFLINE` 先检查开关和端口，`PROFILE_MISMATCH` 先检查项目绑定，`VAULT_LOCKED` 回桌面解锁。诊断报告只需错误码和可复现的步骤。

## 复现三账号演示

在仓库目录或解压后的 standalone 目录运行 `npm run demo:lab` 并保持进程运行。只使用隔离的测试环境。服务会打印本机回环地址，退出可按 Ctrl+C。让本地客户端使用同一地址执行以下任务。

> 请用三个独立的 Cabin 测试环境 North、West、East。先各自打开本站的 /demo/north、/demo/west、/demo/east 来准备模拟登录。再同时打开 /demo/report，核对每个工作区名称，汇总需要复核的条目数。只对返回 503 的只读报告重载一次，分别报告结果和重试次数。

预期 North 为 12，West 为 7，East 为 5，总计 24。West 第一次读取返回 503，其他报告无需重读。每次启动实验站重置一次故障。所有页面仅使用合成数据。无桌面 Linux 下运行 `npm run test:service` 可以自动完成独立环境、重启和报告复查。[观看 60 秒演示](../site/cabin-lab.mp4)。

## 不用 AI 的日常操作

- 按 Ctrl+K 或 ⌘K，搜索名称、标签、分组、代理或操作。选择环境后可启动、打开详情、创建桌面快捷方式或体检。选择分组可确认启动尚未运行的环境。搜索“磁盘”可查看资源占用。
- 搜索“从 Chrome 导入”，选择外部 Chrome 的 `Default` 或 `Profile 1` 目录，检查预览后命名。两分钟内确认会创建独立的系统 Chrome 环境。只导入符合条件的 HTTP 和 HTTPS 书签及三个显示选项。跳过内嵌账号、查询参数或片段的书签。书签标题和路径仍可能包含隐私。登录态、密码、历史、扩展和支付数据不迁移，原目录不改动。
- 在 **代理 → 订阅** 添加 HTTPS 地址。订阅地址和节点使用系统密钥库加密。可手动刷新，或选择每 1、6、12、24、168 小时更新。支持项目已有的节点行、Base64 文本、Clash 和受支持的 sing-box 配置。每次最多 2 MiB、500 个解析条目，不跟随重定向。订阅下载由本机进程发起，独立于浏览器环境代理。
- 用订阅筛选、协议和延迟排序以及已有批量测速检查节点。原节点缺失时保留绑定并告警，运行中节点更新会标为待处理。停止使用后重新刷新。移除订阅保留节点。下载或校验失败会保留上次结果。
