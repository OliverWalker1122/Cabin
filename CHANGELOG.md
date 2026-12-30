# Changelog

This file records Cabin releases and earlier MultiChrome history.

## [Unreleased]

### Changed

- The [Cabin Skill](skills/cabin/SKILL.md) now carries the agent workflow. Advanced client setup copies plain JSON or JavaScript. MCP initialization omits `instructions` and the old playbook URI returns a migration notice.
- MCP fill receipts now match REST. Clients that used the former `nextStep` text can follow the [handoff states](skills/cabin/references/vault.md#wait-for-the-handback) using `status`, `remaining` and `resumedAfterFill`. A `filled` count alone does not return control.

## [0.23.0] - 2026-12-12

This local release candidate combines the v0.20 through v0.23 milestones. It has not been published.

### Added

- Store identities, logins and credit cards in the local vault. A passphrase and the system keychain protect the data. Individual fields hide on blur. Card security codes are opt-in and require a fresh password check to reveal. Portable backups omit grants and codes. Bitwarden and 1Password have reserved provider slots.
- Request an identity or card fill with `manage_profile` and `request_fill`, or `cabin fill`. Review the site and fields in Cabin. Use saved or one-time codes only with explicit approval. Support combined, split and month-input expiration dates. Website submission stays separate.
- Offer optional inline suggestions in standard Chrome. They reuse the same desktop confirmation. Ordinary identity grants remain available on participating sites.
- Keep normal site checks in the existing agent session. Request a `blocked` handoff when stuck. Automatic checks no longer turn into a prompt after a timer.
- Connect the Cabin CLI, Codex or Claude Code project skill, pin a project to a profile, and disconnect individual clients from AI Access without stopping the browser.
- Manage encrypted proxy subscriptions, schedule refreshes, flag missing nodes, sort by protocol or latency, find profiles, launch groups and review local resource use.
- Preview selected bookmarks and display preferences from Chrome before importing to a new profile. Create shortcuts for individual profiles.
- Run an independent Node.js service on headless Linux for system Chrome profiles without a managed proxy. The [standalone package](docs/standalone.md) includes a local lab and both client skills.
- Reproduce the [three-profile report](docs/quickstart.md) with a recoverable read error or run the multi-step lab with synthetic identity and payment data. See the [one-minute demo](site/cabin-lab.mp4).

### Changed

- Silent startup defers the main window. Closing to the tray releases its renderer and keeps the enabled local service running.
- Ship renderer dependencies in Vite output with license notices. This removes duplicate UI libraries from the desktop application archive.

## [0.19.3] - 2026-12-11

### Changed

- Coordinate AI concurrency internally through active CDP sessions and profile lifecycle operations. Remove user-facing leases and mandatory manual handoff checkpoints; disconnecting a CDP client returns the profile to idle without closing its browser.
- Refresh the English and Chinese READMEs with concise AI Agent setup instructions, profile-specific CDP endpoints for parallel work, and clearer client configuration and platform verification limits.

### Fixed

- Atomically reserve profiles during CDP connection establishment and reject conflicting clients with PROFILE_BUSY. Preserve an occupied default CDP slot when another profile starts, and exclude profiles with pending lifecycle operations or unhealthy bound proxies from idle discovery.
- Reject stopping an occupied profile unless force: true is explicitly requested, and report automation failures consistently through REST/MCP/CDP responses and application audit logs.
- Disable usage statistics and CrUX collection in generated Chrome DevTools MCP configurations.
- Restore live test and coverage badges while preventing stale workflow results from overwriting them. Treat missing results, cancelled tests and missing badge artifacts explicitly rather than reporting success.
- Update desktop, MCP client and governance regression coverage for automatic occupancy and connection cleanup.

### Compatibility

- Legacy leaseOwner, leaseTtlSeconds and forceLease request arguments are no longer accepted. Clients should use idle discovery and active CDP sessions; stop_profile supports force: true when deliberate termination is required.
- macOS packages remain ad-hoc signed and are not Apple-notarized. Release checks verify ARM64 architecture, signatures and distributable integrity; native M3/Tahoe GUI acceptance is not claimed.

### 中文说明

- AI 并发协调改由 CDP 会话和环境生命周期内部管理，移除用户可见的租约与强制人工交接步骤；断开 CDP 后环境恢复空闲，浏览器可以继续运行。
- CDP 连接建立期间原子占用环境，冲突返回 PROFILE_BUSY；保护已占用的默认槽，并从空闲列表排除启动、关闭中及代理异常的环境。
- 停止仍有活跃会话的环境需显式传入 force: true；完善 REST、MCP、CDP 的错误返回与应用审计日志。
- DevTools MCP 接入配置默认关闭使用统计和 CrUX 查询；更新双语接入指南、并发端点示例及桌面/MCP 回归测试。
- 恢复实时测试与覆盖率徽章，阻止旧流水线覆盖新结果，明确标记无结果、测试取消及产物缺失。
- 兼容性提示：不再接受旧 leaseOwner、leaseTtlSeconds、forceLease 请求参数，客户端请改用空闲环境查询和 CDP 会话占用机制。
- macOS 继续采用 ad-hoc 签名，未经过 Apple 公证；发布检查覆盖 ARM64、签名与安装包完整性，不宣称已完成 M3/Tahoe 实机 GUI 验收。

## [0.19.2] - 2026-12-11

### Fixed

- Explicitly ad-hoc sign macOS ARM64 applications and native modules instead of silently skipping code signing. Keep Hardened Runtime with the Electron JIT and library-loading entitlements required by ad-hoc builds.
- Verify strict signature integrity, embedded entitlements and version in the application, extracted ZIP and mounted DMG before uploading macOS artifacts. Recovery also requires this verification, so older unsigned artifacts cannot pass the new macOS release gate.

### macOS installation

- Replace the previous application in Applications with the new `Cabin.app`. These packages are **ad-hoc signed, not Apple-notarized**; if macOS blocks an unverified developer, use **System Settings → Privacy & Security → Open Anyway** for the trusted GitHub download, as described in [Apple's instructions](https://support.apple.com/en-us/102445).
- Package verification runs on the existing build host. No additional native GUI test runner is required, and no M3/Tahoe runtime acceptance is claimed.

### 中文说明

- 修复 macOS 打包时完全跳过代码签名的问题，显式使用 ad-hoc 签名，并保留 Electron 运行所需的 JIT 与动态库权限。
- 发布前检查应用本体、ZIP 解包内容及 DMG 挂载内容的签名完整性、权限和版本；补发也要求通过该检查，避免再次发布未签名的旧包。
- 将新版 `Cabin.app` 拖入“应用程序”并替换旧版。本版本有 ad-hoc 签名，**未经过 Apple 公证**；若提示无法验证开发者，可按 Apple 指引在“系统设置 → 隐私与安全 → 仍要打开”中允许可信来源的应用。
- 校验在现有构建机执行，不额外申请 GUI 测试机，也不宣称已在 M3/Tahoe 上完成运行验收。

## [0.19.1] - 2026-12-11

### Added

- Choose the data directory during first-run setup before installing `sing-box` and `fingerprint-chromium`, with a suggested location beside installations on a non-system drive.
- Show official component source links and allow a custom executable path for an installed Google Chrome.
- Merge legacy settings into the existing browser data directory on request, without moving profiles or kernels; preserve the original configuration and refuse to overwrite conflicting files.

### Changed

- Unify storage controls under **Settings → General → Data Directory**. Changing to an empty folder defaults to switching the directory pointer without copying existing data. Copying settings, encrypted proxies, profiles and components is a separate, explicit option that keeps the source as a backup.
- Reconnect an existing Cabin directory without copying its contents, preserving legacy configurations that point to a separate data directory. Relocate managed profile and kernel paths when a complete data directory has been moved, while retaining external custom paths.
- Publish verified Windows and Linux installers independently of macOS availability. Upload installers only through GitHub Actions; Windows/Linux retain installation and GUI checks. The macOS follow-up uses build and ARM64 architecture checks without an additional native GUI runner, and explicitly labels that limit in the release notes.

### Fixed

- Prevent storage action labels from wrapping and remove the inactive save button from General settings.
- Preserve encrypted configuration and browser data during directory changes, reject unsafe or unrelated destination directories, and wait for initial page targets in concurrent-window UI checks.

### 中文说明

- 首次启动即可选择数据目录，再安装浏览器内核和 `sing-box`；组件设置增加官方来源链接与系统 Chrome 自定义路径。
- 更改为空目录时，默认仅改目录指向、不复制现有文件；只有主动选择“复制当前数据”才会复制，原目录保留作备份。已有 Cabin 目录可直接接回，兼容旧版配置与数据分盘存放。
- 支持主动将旧配置合并到当前数据目录，不搬动已有浏览器环境和内核，不覆盖冲突文件；整目录换盘后自动重定位受管路径，并修复“打开旧目录”等按钮换行。
- 正式安装包由 GitHub Actions 构建和上传；Windows/Linux 保留安装后 GUI 验收。macOS 补发改为通过构建与 ARM64 架构校验后发布，不再额外申请原生 GUI 测试机，发布说明明确标注未做实机运行验收。

## [0.19.0] - 2026-12-08

### Added

- Import supported Clash YAML configurations directly from the clipboard, alongside share links and JSON, through a unified two-tab proxy editor.
- Add a built-in direct connection and per-proxy outbound IP stack selection, with IPv4-preferred exit discovery.
- Unify docked and dialog log views with profile and proxy filtering, a proxy traffic console, and clearer connection diagnostics.
- Add profile name filtering to `list_profiles` and structured MCP/REST errors with Guarded CDP stall diagnostics.

### Fixed

- Measure exit probe latency using one request round trip after TLS setup.
- Include sanitized target, endpoint, stage, and elapsed time in proxy and CDP timeout diagnostics, and correct sing-box log severity classification.
- Pipeline guarded pointer trajectories and prevent Windows browser occlusion throttling from stalling background automation.
- Preserve proxy attribution in audit logs and improve direct-connection badge readability.
- Exclude direct connections when automatically selecting managed proxies for live release verification.

## [0.18.2] - 2026-12-01

### Added

- Rename the application to Cabin and introduce a two-capsule app icon on Windows, macOS and Linux.
- Add a 7-day rolling unified JSONL audit log system (`cabin-YYYY-MM-DD.jsonl`) covering application, profile lifecycle, MCP/REST/Guarded CDP automation, and bound managed proxy events, with automatic per-profile timeline filtering and history inspection in the desktop UI.
- Choose between the default monochrome palette and Cabin’s capsule colors in either light or dark mode. The Cabin title bar and sidebar share the icon’s navy, with cyan selection marks and orange favorites.
- Place the Cabin name and icon at the left edge of the title bar. Click Profiles to expand or collapse its groups, and use a consistent text size for navigation and the status bar.
- Unify English UI, documentation, and automation copy on "Profile" to align desktop workflows with the MCP and REST profile APIs, and automate GitHub Release notes extraction from `CHANGELOG.md`.
- License Cabin under `AGPL-3.0-only` with commercial dual-licensing and trademark retention (`LICENSE` and `COMMERCIAL-LICENSE.md`).
- Document the product direction, the three onboarding paths and platform acceptance criteria. Earlier MultiChrome entries below retain their original version numbers.

### Fixed

- Prevent false "data path changed" restart notices when saving settings under a custom data directory.
- Preserve audit log timestamps and sanitized metadata when exporting diagnostic support bundles.
- Reply immediately with a JSON-RPC error instead of hanging CDP clients if an upstream error or timeout occurs during guarded synthetic pointer, wheel, or typing steps.

## [1.8.2] - 2026-12-01

Includes the changes listed under 1.8.1.

### Added

- Add a direct outbound option that binds to a selected physical network adapter, with an IPv4-only option.

### Fixed

- Enforce IPv4-only routing for direct outbounds and reject IPv6 catch-all rules in that mode.
- Reset Guarded CDP typing cadence between fields, cap key bursts, and align the pointer landing with the requested click target.

---

## [1.8.1] - 2026-11-30

### Added

- **Automatic Clash & Mihomo Proxy JSON Conversion**: Pasting Clash or Mihomo proxy node JSON directly into the Proxy Editor (`JSON` mode) or Batch Import (single node, array, `{ "proxies": [...] }`, `{ "outbounds": [...] }`, or NDJSON lines) now automatically converts supported protocols (`vless`, `vmess`, `trojan`, `ss`/`shadowsocks`, `hysteria2`/`hy2`, `tuic` v5, `http`/`https`, `socks5`) and common transports (`tcp`, `ws` with early data / `v2ray-http-upgrade`, `grpc`, `h2`, `http`, `httpupgrade`, `smux`, Reality + uTLS, `obfs` / `v2ray-plugin`, Hysteria2 port hopping) into canonical `sing-box` outbounds before `sing-box check` and encrypted persistence.
- **Fail-Closed Validation & Redacted Diagnostics for Clash Imports**: Strictly rejects `direct`, chained `dialer-proxy` nodes, unsupported `socks5` + TLS, legacy TUIC v4 `token`, unsupported transports, and `shadow-tls` plugins without echoing credentials, UUIDs, or keys in validation or batch error output, while keeping native `sing-box` outbounds and config snippets untouched.

### Changed

- **Unified Win11 Typography Hierarchy & Surface Materials**: Standardized page titles (`23px`), environment/proxy names (`15px`), body (`14px`), and secondary metadata (`13px`) via `--mc-font-size-*` tokens, paired a translucent title bar and navigation shell with opaque workspace/card surfaces and solid reduced-transparency fallbacks, and refreshed the Minimal palette accent scale.

### Fixed

- **Batch Launch Auto-Tile vs. Manual Window Layout Race**: Serialized window arrangement requests with manual layout revision tracking so explicit layouts (such as `split-grid`) take precedence over in-flight or delayed batch-launch auto-tile retries.

---

## [1.8.0] - 2026-11-30

### Added

- **AI-First Dual-Plane Gateway (5-Tool Infrastructure MCP + 1:1 Symmetric REST)**: Added the 5th high-cohesion MCP tool `manage_profile` (`create`, `clone`, `rotate_ip`, `clear_cache`, `export_cookies`, `import_cookies`, `acquire_lease`, `release_lease`, `flag_checkpoint`, `clear_checkpoint`), `list_profiles` `idle` and `attention` pool filters, `stop_profile(clearCache=true)`, `multichrome://playbook` MCP resource, and symmetric `/api/v1/profiles/*` REST endpoints.
- **Guarded CDP Keyboard, Pointer & Wheel Humanization**: Unified dual-mode keyboard pacing (`Input.insertText` expansion + zero-delay `Input.dispatchKeyEvent` pacing), cubic-Bezier mouse approach trajectories, `±1.25px` click micro-jitter, human click dwell (`32~78ms`), and momentum wheel splitting across `Playwright MCP`, `DevTools MCP`, and standard `CDP` scripts (zero extensions, zero `paste` events, zero JS hooks).
- **Extensionless Desktop `Type as Human` & PixelScan Sub-Card Diagnostics**: Added desktop native CDP human typing (`Tab` field traversal, 3 cadence speeds, mid-stream abort) and granular PixelScan sub-card breakdown in live audits.
- **Multi-Agent Concurrency Leases, Risk Checkpoints & AI Playbook**: Added atomic profile leases (`leaseOwner` enforced across both Control Plane and Guarded CDP Data Plane with `409 PROFILE_LEASED`), structured risk checkpoints (`rate_limited` auto-clearing on `rotate_ip`, `auth_expired` auto-clearing on `import_cookies`, plus live row badges and one-click clear), and a token-free `Copy AI Playbook` action in Quick Connect.
- **Background No-Focus-Steal Runtime, `--tray` Silent Daemon & Multi-Display Tiling**: Automated profile launches default to background mode without stealing OS foreground focus; active AI sessions on the default slot are protected from collisions; running rows display live `AI Active` badges; closing the console while the automation server is listening minimizes to tray; `--tray` boots silently into the system tray with optional login auto-start; window arrangement supports targeting secondary displays without shrinking the primary console.

---

## [1.7.1] - 2026-11-27

### Fixed

- Seed non-blank Windows password status in fresh profile `Local State` files and merge Chromium's Autofill test switches so multi-profile launches and local browser tests do not trigger blank-password `LogonUser` probes or account lockouts, while keeping Windows Security log `4625`/`4740` verification in CI.
- Park restored HTTP(S) tabs onto `about:blank` before awaiting Blink `Emulation` acknowledgements, raise cold-start startup gate budgets, and retry initial C++ kernel default Google Search setup so cold Windows launches and session restores complete without timezone leaks or timeouts.
- Desktop release checks now observe the selected browser window directly. The test verifies that selecting a row and opening its details leave the window minimized, and that Locate restores it.
- The Apple Silicon release build now uses the standard macOS 26 ARM64 runner.

---

## [1.7.0] - 2026-11-27

### Added

- Star frequently used environments and open them from the Favorites view or workspace cards.
- Use Back and Forward to revisit workspace views, and choose a workspace color palette in Settings.

### Changed

- Select an environment with a single click. Use the dedicated Locate action to bring its running browser to the front.

### Fixed

- Apply proxy tunnel timeouts during CONNECT and TLS handshakes so idle, established tunnels stay open. Removed redundant proxy probes during startup.

---

## [1.6.2] - 2026-11-26

### Added
- **Expandable Component Details & Config Folder Shortcut**: Added expandable component path, manifest, and status details in `Settings -> Components`, plus a quick `Open Config Folder` action in `Settings -> General`.

### Changed
- **Client-Agnostic Quick Connect Panel**: Streamlined `Settings -> Automation & MCP -> Quick Connect` into three side-by-side tabs (`CDP Script`, `DevTools MCP`, `Playwright MCP`) that output universal `mcpServers` JSON (bundling HTTP profile management with standard CDP page control) instead of client-specific CLI commands.

### Fixed
- **Chromium 148 DBSC & Proxy Tunnel Stability**: Preserved native `DeviceBoundSessions` (DBSC) while adding a zero-MITM `CONNECT`/DBSC stall watchdog, `sing-box` dialer and keep-alive timeouts, and non-poisoning loopback EOF / upstream `403` log handling so persistent sessions stay responsive without deadlocks or spurious upstream-error teardowns.
- **Health Check Proxy Isolation & Auto-Attach Filtering**: Excluded the target profile when evaluating active proxy usage during health checks, filtered `service_worker` targets from CDP auto-attach to prevent unnecessary pauses, and removed the inner scrollbar in `EnvironmentHealthDialog` so all check items display directly.
- **Zero Layout Shift on Profile Start & Stop**: Fixed the environment table action column width, kept the page header invariant by placing inline live memory telemetry and running-window actions on the toolbar row, bounded running-row memory line height, and compacted the Details panel Locate button to eliminate UI jumps when launching and closing profiles.

---

## [1.6.1] - 2026-11-25

### Fixed
- **Update Check Fallback Under GitHub API Rate Limits**: Automatically fall back from `api.github.com/repos/.../releases/latest` to the official `github.com/.../releases/latest` redirect plus `SHA256SUMS.txt` when anonymous API requests hit `HTTP 403`/`429` rate limits, keeping both in-app update checks and verified installer downloads working without extra endpoints or credentials.
- **Windows Installer SHA-256 Verification Matching**: Normalized spaces vs. dots (`MultiChrome Setup <ver>.exe` vs. GitHub's uploaded `MultiChrome.Setup.<ver>.exe`) when resolving digests in `SHA256SUMS.txt`.
- **Windows Permanent-Delete Lockfile Release**: Waited for Chrome `lockfile` release after force-killing and ensured lingering profile processes are cleared before deleting trashed profile directories and SQLite rows, preventing `EBUSY` deletion failures.

---

## [1.6.0] - 2026-11-25

### Added
- **Runtime & Toolchain Upgrade**: Upgraded to Electron `44.11.6`, Node.js `22.23.4` (CI & Release), `better-sqlite3` `13.2.0` (N-API), and `electron-builder` `26.18.0`, with pinned local MCP client verification (`@modelcontextprotocol/sdk` `1.32.2`, `@playwright/mcp` `0.0.86`, `chrome-devtools-mcp` `1.14.0`) wired into Windows CI, Release, and packaged `stdio` bridge checks.
- **Password-Encrypted Local Backup & Migration (`.mcbackup`)**: Export and restore portable settings, re-encrypted managed proxies, and browser profile metadata + persistent 32-bit fingerprint seeds locally using `scrypt` + `AES-256-GCM` authenticated encryption (`Settings -> General -> Encrypted Backup`), with destination writability checks, directory collision rollback, and safe retry. Zero cloud storage.
- **Native Extensionless CDP Cookie Import & Export**: Transfer browser cookies in JSON or Netscape HTTP Cookie format over MultiChrome's private loopback CDP connection (`Storage.getCookies` / `Storage.setCookies`) directly from each environment's action menu without injecting any browser extension.
- **Multi-Select Batch Operations & Bulk Profile Creation**:
  - Bulk-create up to 50 numbered profiles with unique 32-bit fingerprint seeds and optional sequential or single proxy assignment (`Create Environment -> Bulk Create`).
  - Select multiple profiles to batch launch, stop, move groups, bind proxies, add tags, or move to Trash, plus multi-select batch proxy removal and full-keyboard navigation across virtualized mixed-density environment lists (`Home` / `End` / arrow focus).
- **Multi-Window Workspace Layouts & Native Foreground Window Locating**: Unified `Window Layout` dropdown supporting zero-gap DWM-compensated seamless grid tiling, console-beside-browsers split tiling, uniform-size stacking, diagonal cascade, minimize or restore all, one-click main app window size restoration (`1340×820` default with zero-running fallback button), native `--window-name` taskbar identification, in-process Win32 foreground handoff (`AllowSetForegroundWindow` + CDP activation, zero external shell/WScript subprocesses), and a 1.2s non-focusable click-through highlight beacon overlay with profile name badge (zero webpage DOM injection).
- **Encrypted Token Authentication & Version-Aware Discovery for Local CDP & MCP**: Protected `/mcp`, `/json/*`, `/devtools/*`, and `/api/v1/*` with an OS `safeStorage`-encrypted 256-bit random access token verified via constant-time SHA-256 (`Authorization: Bearer <token>` and `/t/<token>/...` path capability URLs for `@playwright/mcp` & `chrome-devtools-mcp`), per-launch dedicated `profileCdpEndpoint` / `wsEndpoint`, strict selector validation, `server/discover` protocol negotiation, screenshot-safe UI masking, and live token reset that disconnects active sessions.
- **Proxy IP Rotation Webhook URL & Legacy Address Encryption**: Store an encrypted per-proxy rotation webhook URL, trigger IP rotation from Proxy Details or Proxies table, automatically force-refresh exit IP and region metadata, and encrypt legacy manual/fallback proxy addresses on explicit save while refusing plaintext writes when OS secure storage is unavailable.
- **Zero-State Onboarding Card, Sanitized Support Diagnostics & Verified Installer Download**:
  - Actionable 3-step empty-state onboarding card guiding new users to engine setup, proxy creation, and their first isolated profile.
  - Export sanitized JSON support diagnostics (`Settings -> About -> Export Diagnostics`) with OS, SQLite integrity, engine status, redacted proxy summaries, and recent logs.
  - Direct in-app verified update installer download (`Settings -> About -> Download Installer`) verified against `SHA256SUMS.txt` before saving.
- **Visual Brand Refresh & Storefront**:
  - Original pure solid two-color flat icon (`#1877F2` + `#FFFFFF`) across Windows `.ico`, macOS `.icns`, Linux `.png`, tray, title bar, and GitHub social preview, with an explicit non-affiliation notice for Google LLC trademarks.
  - Real synthetic dark/light/Chinese screenshots (`docs/images/`), static landing page (`site/index.html` + GitHub Pages deployment), and CI main-process TypeScript type checking (`electron/tsconfig.json`).
- **Release Supply-Chain & Runner Hardening**:
  - Added SLSA build provenance attestations (`actions/attest-build-provenance@v2`) and Node 24-native GitHub Actions workflows across Windows, macOS (`macos-latest`), and Linux release pipelines.

### Fixed
- Guarded corrupt historical proxy payload decoding in `ProxyService.save` when updating legacy records, and added database/filesystem collision checks when reserving profile directories.
- Hardened cold automation token restoration so unavailable secure storage never overwrites an existing encrypted token record.
- Hardened live L4 PixelScan auditing to read explicit single/two-line consistency verdicts and stop immediately on active human-verification challenges without exposing page contents.
- Ensured global single-term bilingual UI copy consistency (`uiCopyPolicy.test.js`) with zero slash-paired labels across `src/` and `electron/`.

---

## [1.5.0] - 2026-11-23

### Added
- **Default English Locale & Optional Simplified Chinese**: Switched default first-run UI and primary README/docs to English (`en-US`) with instant one-click Simplified Chinese (`zh-CN`) switching.
- **Standard Guarded CDP Pass-Through & Minimal 4-Tool Profile MCP**: Opt-in `127.0.0.1` loopback automation endpoint (`18922`) with DNS-rebinding protection (`Host` allowlist + `Origin` block), external override absorption, incognito context blocking, fail-closed proxy-drop CDP disconnect, Streamable HTTP `/mcp`, and `stdio` bridge (`list_profiles`, `start_profile`, `stop_profile`, `switch_active_profile`).
- **Multi-Protocol Share-URI Import**: Direct single-line and batch import for `vless://`, `vmess://`, `trojan://`, `ss://`, `hy2://`, `hysteria2://`, and `tuic://` URIs alongside `http`/`https`/`socks5`.
- **Single-Flight Exit Geo Probing & Dual-Engine Live Audit (`npm run audit:live`)**: Pre-launch HTTPS `CONNECT` exit probing with timezone fallback and separate live external auditing across `fingerprint-chromium` and `system-chrome`.
