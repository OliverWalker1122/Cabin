1. **Fail-Closed 零泄露（第一原则）**：绑定代理时宁可连不上也绝不回退直连，强制阻断 QUIC/UDP、WebRTC 与本地 DNS 泄露，代理断开即切断对应 CDP 会话。
2. **Local-First 本地优先**：所有环境、指纹种子和代理配置仅存本机、零云端同步；凭据必须经系统密钥库加密，日志、接口与代码仓库严禁泄露明文或真实数据。
3. **AI-First**：以 Skill 和本机 CLI 为桌面首选入口，Agent 在授权范围内优先利用任务上下文、原环境和已有工具。用户指定 Cabin 填写，或必要资料缺失且没有已知来源时，可按需使用保险库。需要本人授权、网站要求本人操作或确实受阻时再交接。内置 MCP 与 REST 共用环境管理及协助服务，网页操作由标准客户端经 Guarded CDP 完成。外部自动化默认关闭，网络接口仅监听 `127.0.0.1`。详见[接入架构](docs/architecture_zh.md#5-本地自动化与-guarded-cdp)。
4. **纯原生隐匿**：`fingerprint-chromium` 默认仅用原生 CLI 参数、`Preferences` 与底层 CDP，不默认注入 JS 原型 Hook 或未打包扩展。
5. **向后兼容**：不破坏已有本地 SQLite、`electron-store` 与浏览器数据，变更必须兼容迁移并容忍历史字段；架构分层、界面与验收细则见 `docs/`。

## Windows 浏览器测试防锁定（强制）

Windows Chromium 在全新用户目录中可能用空密码调用 `LogonUser`，多次启动会累积登录失败并锁定本机账户。以下要求适用于正式测试、临时排查、一次性脚本、无头模式和从 WSL 调用 Windows 浏览器。

- **保留真实浏览器验收。** 临时复现先用 `npm run test:probe -- --slot=1 --repeat=2`。需要写场景时在 `scripts/browser-probe.mjs` 中复用 `openTestBrowser(1)` 或 `openTestBrowser(2)`，在同一进程内新建隔离 context 和页面，结束时在 `finally` 调用 `close()`。只允许这两个固定诊断目录，禁止使用真实用户配置。
- 正式测试走 `npm run test:e2e`、`npm run test:ui`、`npm run test:frames` 等受监督入口。验证首次启动或多环境隔离时仍可使用受保护的独立测试目录。真实代理和指定环境按原有授权范围使用。
- **禁止绕开监督器。** 不得直接执行浏览器、调用 Playwright/Puppeteer/Selenium 启动 Windows 浏览器、用 `spawn` 或内联脚本自建新 profile，也不得伪造许可、关闭钩子或通过其他 shell 重试。仅使用 Autofill 开关不够。WSL 只有实际运行 Linux 原生浏览器才走 Linux 路径。
- 监督器须在工作进程启动前检查风险，逐次授权并在每次启动前后复查。Windows 测试配置须在启动前验证 `Local State` 非空密码缓存和两个 Autofill 开关。遇到锁定、失败计数异常、必需检查不可用或配置无效立即停止 Windows 浏览器启动，报告原因。禁止尝试密码、改锁定策略、删除或覆盖用户的 `Local State`。可继续其他不受影响的测试，分别报告实际运行平台。
- 项目 `.codex/hooks.json` 注册 `PreToolUse` 防误启检查。首次使用或钩子定义变更后，由用户在 Codex 的 `/hooks` 审阅并信任。即使客户端未加载钩子，也必须遵守上述规则。
