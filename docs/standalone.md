# Cabin CLI & local lab

[中文说明](#中文说明) · [Quickstart](https://github.com/OliverWalker1122/Cabin/blob/main/docs/quickstart.md) · [Headless Linux](https://github.com/OliverWalker1122/Cabin/blob/main/docs/headless.md)

For desktop tasks, **AI access → Get started** installs the Skill and its local script, `skills/cabin/scripts/cabin.mjs`. The script uses desktop approval. The separate `cli/cabin.mjs` client below uses the loopback API. A Linux service without the desktop has no pairing dialog or Vault.

Keep the extracted directory together. Node.js 22.16 or later is required. No npm install is needed. Run the following commands from the package directory.

```sh
node cli/cabin.mjs --help
node scripts/cabin-lab.mjs
```

The lab runs on a random loopback port and prints its address. Open the printed URL to try the synthetic reports. Press Ctrl+C when finished. The lab is independent of the browser service.

**Connect to Cabin Desktop.** Enable automation in AI Access. Give the local client `MULTICHROME_API_TOKEN` through its private settings. The default URL is `http://127.0.0.1:18922`. Use `MULTICHROME_API_URL` to select a different local port. Keep tokens out of commands and project files.

```sh
node cli/cabin.mjs doctor --json
node cli/cabin.mjs list
node cli/cabin.mjs install-skill --client codex --project /path/to/project
```

For Claude Code use `--client claude`. Start `node /absolute/path/to/cli/cabin.mjs mcp` in the project for stdio access. A project binding needs its own `.cabin-profile.json`. Run `bind --id` with the intended profile UUID in that project, then restart the client.

**Request a desktop fill.** Leave one visible checkout tab in the intended profile. Use the top-level merchant origin, without a path or query. `fill` includes a structural check. Use `fill-check` alone to diagnose without opening the desktop dialog. For embedded forms review both merchant and payment recipient in Cabin. Poll only the status while `pending`, even after a field count appears. `user_done` allows a result check. No payment is authorized. Substitute the actual UUIDs and origin. For contact information use `--kind identity`.

```sh
node cli/cabin.mjs fill-check --kind card --origin https://checkout.example.org --id PROFILE_UUID --json
node cli/cabin.mjs fill --kind card --origin https://checkout.example.org --id PROFILE_UUID --client pi --json
node cli/cabin.mjs fill-status --request REQUEST_UUID --id PROFILE_UUID --json
```

**Run without Electron.** Use Linux as a regular user with sandboxed Chrome. Supply a random `MULTICHROME_API_TOKEN` of the form `mc_live_` followed by 32 base64url characters from a secure random generator. Pass it privately to the service and the client. Use a new, private, empty data directory. Desktop profiles, proxy settings and the desktop vault are unavailable in this mode.

```sh
node cli/cabin.mjs service --directory "$HOME/.local/share/cabin-demo" \
  --browser /usr/bin/google-chrome --port 18922 --max-running 3
```

Leave the service running and call `doctor` from another terminal. Ctrl+C stops the service and its browsers. Reuse the same data directory to reopen the profiles.

## 中文说明

[接入教程](https://github.com/OliverWalker1122/Cabin/blob/main/docs/quickstart_zh.md) · [Linux 部署](https://github.com/OliverWalker1122/Cabin/blob/main/docs/headless_zh.md)

桌面用户可从 **AI 接入 → 快速接入** 安装 Skill。随附脚本 `skills/cabin/scripts/cabin.mjs` 通过桌面授权使用。下文的 `cli/cabin.mjs` 是单独的回环 API 客户端。无桌面的 Linux 独立服务不提供配对弹窗和保险库。

保留解压后的目录结构，使用 Node.js 22.16 以上版本，无需安装 npm 依赖。上面的命令均从解压目录执行。

1. `node cli/cabin.mjs --help` 可查看可用命令。`node scripts/cabin-lab.mjs` 启动独立的合成演示站，打开它打印的本机地址即可试用。按 Ctrl+C 关闭。
2. 连接桌面端时，在「AI 接入」开启本地服务，通过客户端私有配置提供 `MULTICHROME_API_TOKEN`。默认地址是 `http://127.0.0.1:18922`，改用其他本机端口时设置 `MULTICHROME_API_URL`。先运行 `doctor`，再用 `list` 核对环境。
3. 用 `install-skill` 将操作说明安装到指定项目。Codex 选 `codex`，Claude Code 选 `claude`。在项目目录使用 `bind --id` 和目标环境 UUID 绑定，重启该项目的 `cabin mcp` 后生效。项目文件中不应保存密钥。
4. 连接桌面端后，保持当前结账页可见。用上面的 `fill` 命令向 Cabin 申请填卡，传原环境 ID 和准确的网站来源。由你在桌面选卡、确认字段。`pending` 期间只运行 `fill-status` 查询，已填数量不代表允许继续。离开敏感页面后点「已处理，继续」。填写不等于提交或付款。
5. 无桌面服务仅支持 Linux 普通用户和启用沙箱的 Chrome。为服务和客户端安全提供同一个本机随机访问密钥。先阅读部署教程，用新建的私有空目录运行上面的 `service` 命令。只支持未绑定代理的环境，不复用桌面数据和保险库。按 Ctrl+C 停止服务，重开时指定同一目录即可。
