# Cabin 项目 Agent 指引

Cabin 是 Electron + React 桌面应用，使用 SQLite、electron-store 和 Fluent UI。项目指引只在本文件维护；`CLAUDE.md` 导入本文件。

## 开发命令

在仓库根目录使用 npm，Node.js 版本与 `.github/workflows/ci.yml` 保持一致。

| 命令                               | 用途                                     |
| ---------------------------------- | ---------------------------------------- |
| `npm ci`                           | 按锁文件安装依赖                         |
| `npm run dev`                      | 启动开发环境                             |
| `npm run ci`                       | 准备测试组件、Lint、类型检查、单测和构建 |
| `node --test tests/<name>.test.js` | 运行指定单测                             |

离线测试设置 `SKIP_DOTENV=true`、`DOTENV_CONFIG_PATH=/dev/null`，使用临时目录和合成数据。仓库目前没有 `format` 脚本；沿用所在文件的格式，避免无关重排。

## 代码放置与约定

- 后端新增业务逻辑用 JavaScript：纯规则放 `electron/domain/`，存储放 `repositories/`，系统与网络 I/O 放 `drivers/`，编排放 `services/`；`ipc/`、`transport/` 适配入口，`main.ts` 负责组装。依赖方向由 `tests/architectureLayering.test.js` 检查。
- 前端使用现有 React/TypeScript 结构。组件、hooks 和 contexts 通过 `src/services/` 调用 IPC，不直接访问 `window.electronAPI`。
- 使用现有 Fluent UI 组件和主题 token。用户可见文字同时提供中英文，通过 `useI18n()` 的 `t(zh, en)` 或 `tr(zh, en)`；主进程依据 `settings.locale`。只翻译“全部环境”的显示文字，保留内部值 `'用户分组'`。
- SQLite 和 electron-store 的变更须兼容已有数据；目录迁移不得删除原浏览器资料。启动路径避免同步目录扫描、重复解密和冗余网络探测。

## 安全边界

- 不读取、输出或提交 `.env`、密钥文件及真实用户数据。提交和测试仅使用公开示例或合成数据；日志、API 和 MCP 输出必须脱敏。
- 新保存的代理凭据与 API Token 必须加密；系统密钥库不可用时拒绝写入，不能回退明文。
- 绑定代理的环境在启动、恢复和断线后均须 Fail-Closed，不能回退直连或绕过 DNS、WebRTC、QUIC 防护。REST、MCP 和桌面入口遵守同一规则。
- 外部自动化默认关闭，仅监听 `127.0.0.1`，保留 Host 校验、Origin 拒绝和私有调试端口。指纹内核默认不注入 JS 原型补丁或加载未打包扩展。详细约束见[架构文档](docs/architecture_zh.md)。

## 变更验证与交付

- 代码变更运行 `npm run ci`；代理、内核、CDP、指纹或启动变更追加 `npm run test:e2e -- --require-kernel`；界面、弹窗或状态流转变更追加 `npm run test:ui`。
- 首次引导或配置目录迁移变更追加 `npm run test:settings`。仅修改文档时检查内容、链接和格式。
- 报告实际执行的检查及跳过项；只有本次确实运行两种内核时才报告双内核通过。
- 提交前检查暂存内容；推送前核对实际远端、目标引用及将公开的新增历史，排除真实凭据、个人路径和用户数据。
- 正式安装包由 GitHub Actions 构建和上传；发版门禁及外网测试条件见[验收与发布要求](docs/verification_zh.md#验收与发布要求)。

更多背景：[贡献指南](CONTRIBUTING.md)、[开发规范](docs/development_zh.md)、[产品定位](docs/product_zh.md)。
