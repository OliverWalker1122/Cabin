# Architecture & Core Design

English · [简体中文](architecture_zh.md)

This guide covers browser isolation, proxies, automation and local data. See [product principles](product.md#ai-first-product-principles) for when an agent works independently and when the owner steps in. Start with [section 5](#5-local-automation-and-guarded-cdp) for integrations.

## 1. Browser types and engine families

Each profile owns its browser data directory. The two legacy values of `browserEngine` describe how Cabin manages a browser. The selected build determines its engine family and control protocol.

| Engine | Best For | Core Mechanism |
| :--- | :--- | :--- |
| **System browser (`system-chrome`)** | Prefer an up-to-date official Chrome installation for sensitive work | Separate `user-data-dir` and proxy routing per profile. Windows checks the Google signatures on `chrome.exe` and the versioned `chrome.dll`. macOS verifies the Chrome bundle signature and publisher. Linux checks the ownership and permissions of the system Chrome or Chromium installation. Those checks do not establish publisher identity. |
| **Managed browser (`fingerprint-chromium`)** | Choose a build per profile | Retains the original API field for compatibility. Chromium and Gecko distributions use their own native settings, data directories and verified capabilities. |

## 2. Fail-Closed Proxy Leak Prevention

Managed proxies are powered by on-demand `SagerNet/sing-box` binaries supporting HTTP, HTTPS, SOCKS5, VLESS, VMess, Trojan, Shadowsocks, Hysteria2, and TUIC. Both the proxy layer and browser layer enforce fail-closed rules so network hiccups never expose your host IP:

- **No Direct Fallback**: Managed `sing-box` configs reject `direct` outbound fallbacks; traffic drops immediately if the upstream tunnel disconnects or exits.
- **Block UDP / QUIC Bypass**: Launch flags inject `--disable-quic` and lock Chromium `Preferences` WebRTC policy to `disable_non_proxied_udp`.
- **Remote DNS Resolution**: Domain resolution occurs remotely over the proxy tunnel (`--host-resolver-rules=MAP * ~NOTFOUND`) to prevent local DNS leaks.
- **Encrypted Credentials & Live Audit**: Sensitive proxy credentials are encrypted via OS-backed Electron `safeStorage`; the bottom log dock streams outbound target hostnames while redacting secrets.

## 3. Profile Consistency & Health Inspection

- **Single-Flight Geo Alignment**: When timezone is unset, Cabin reuses a single-flight HTTPS `CONNECT` exit probe before browser spawn to match the proxy's IANA timezone (covering both the main thread and Dedicated/Shared Web Workers, with country-level timezone fallback); language defaults to clean `en-US` with optional automatic region matching; geolocation spoofing is available on demand.
- **Pre-Launch Consistency Guard**: Verifies kernel availability, bound proxy state, and timezone/language alignment against the proxy exit country before launch, offering one-click auto-alignment if mismatches are detected.
- **Pre-Launch Safety Check**: Enabled for fresh installations while preserving existing preferences. Verifies proxy exit IP, timezone/geolocation, language policy, WebRTC & DNS leak locks, and kernel status prior to every launch.

## 4. Supply-Chain Security & SHA-256 Verification

- Setup installs only explicitly recommended components. There is currently no recommended fingerprint browser. Version 148 is a manual compatibility option. The [catalog](../electron/domain/kernelManifest.json) offers manual previews of Camouwolf and Camoucat for Windows and Linux x64. Installing a preview leaves the default unchanged.
- A [signed browser catalog](browser-catalog_zh.md) can change availability, recommendations and revocations independently of desktop releases. Cabin pins the allowed repositories, drivers and signing identity. Automatic checks are opt-in. A request fetches the same public file for every profile. The catalog cannot update system Chrome or sing-box.
- Downloads in **Settings → Components** use allowlisted GitHub hosts and check the archive size when available and its pinned SHA-256. Managed browsers are extracted into unique directories. An atomic write to `<dataPath>/kernels/manifest.json` registers each successful install. Changing the default and switching an existing profile are separate actions.
- The [release policy](../electron/domain/kernelPolicy.js) distinguishes provider, version, revision, OS and architecture. Published source, verified build provenance, local integrity, runtime acceptance and security review are separate checks. Expand the browser in Settings → Components to check patches at the pinned commit, available attestations and the expected archive digest. Unknown local executables cannot launch. Unrecognized archives are rejected before extraction.
- [Profiles](../electron/services/environmentService.ts) retain `browserEngine` and pin a specific fingerprint build by `kernelId`. Existing rows capture the previous default once. Profiles with no default stay unbound. Running profiles cannot switch builds. References in the recycle bin also prevent removal. Restore the bound release or explicitly select another build in profile details. Use Verify files in Components to check an installation. If it fails, close the affected profiles and reinstall the same release. Cabin verifies a new directory before updating the record and preserves the previous directory and profile pins.
- The [launch adapter](../electron/drivers/browserAdapter.js) checks the managed executable and its runtime tree against the current trusted catalog on every launch. Revocations take precedence over profile pins. Simultaneous checks of the same installation share the ongoing scan. Cabin rechecks the profile, build and proxy just before spawning the process.
- [Provider capabilities](../electron/domain/browserControl.js) determine the control protocol and [native options](../electron/domain/camouConfig.js). Camouwolf uses Guarded CDP. The desktop uses a [private Juggler pipe](../electron/drivers/camoucat.js) to confirm startup, open links and close Camoucat. It opens no debugging port. Managed, manual and global proxy bindings or requests for CDP automation block Camoucat startup. WebDriver BiDi remains an [offline test](verification.md).
- The previews keep separate data under `.cabin-camouwolf` and `.cabin-camoucat` inside each profile. Redirected directories are rejected. Switching back restores access to the original browser data. The directories share the operating system user's permissions.
- Paired desktop clients can use `kernels` with list access. Authorized API clients can read `kernels` from status and pass `browserEngine: "fingerprint-chromium"` and `kernelId` to the `create` action of `manage_profile`. The API CLI supports `node cli/cabin.mjs create --name NAME --kernel ID`. Desktop pairing grants no additional creation privileges. The standalone headless service continues to accept only system Chrome.

### Build library and profile updates

Profiles share a single installation of each build. Every profile stores its current ID, [update policy](../electron/domain/kernelUpdates.js) and pending target separately. Defaults apply at creation. Existing profiles start in confirmation mode. Automatic updates require a strictly newer reviewed recommendation for the same distribution, platform and architecture without a loss of capabilities. Package revisions are compared separately.

At the next launch the [update service](../electron/services/kernelUpgradeService.js) checks ownership, locks and free space, then saves a [cold copy](../electron/drivers/kernelSnapshot.js) on the same volume. SQLite commits the new binding and restore point together after the browser is ready. Failed or interrupted updates use a private recovery journal. Confirmed rollback restores both the old build and the matching browser data, then pins the build. Portable backups include the selected ID and policy only.

## 5. Local automation and Guarded CDP

### Default desktop workflow

The user sets the goal in Pi, Codex or Claude Code. The agent uses its task context to choose the next step. Cabin supplies the browser profile, page operations and optional assistance. Under **AI access → Get started**, one `npx skills add` command installs the local [Skill](../skills/cabin/SKILL.md) and [Node entry point](../skills/cabin/scripts/cabin.mjs). The command contains no access key. After desktop approval, the agent can work without separate MCP, REST or Playwright configuration.

The Skill and its references are the single source of agent workflows and interaction preferences. Prefer clicks on visible links and buttons when practical. Direct fills, keyboard actions, batch operations and background reads remain available. Agents load the [Vault](../skills/cabin/references/vault.md), [existing MCP or REST client](../skills/cabin/references/mcp.md), [troubleshooting](../skills/cabin/references/troubleshooting.md) or [local Lab](../skills/cabin/references/lab.md) guide when the task calls for it. Project installation, standalone builds and package checks share a [file list](../electron/drivers/installSkill.js).

```mermaid
flowchart TD
    A["Pi / Codex / Claude Code"] --> S["Cabin Skill · scripts/cabin.mjs"]
    S -->|Local IPC| D["Desktop authorization and dispatch"]
    D -->|Profiles and assistance| R["REST · /api/v1"]
    D -->|Page actions| P["Playwright"]
    R --> B["Shared automation services"]
    M["Optional built-in MCP · /mcp"] --> B
    B -->|Start or reuse| W["Selected browser profile"]
    B -->|Optional fill request| F["Local review and private fill"]
    F -->|Write after approval| W
    P --> G["Guarded CDP"]
    G --> W
```

Arrows show runtime calls. For example, to open a work profile and list its tabs, `start` uses the management interface to start or reuse the profile. The desktop Playwright client runs `tabs` in that profile. The agent finishes with `disconnect`, leaving the browser running. This workflow needs no Vault access.

### Interface responsibilities

| Interface | Caller | Execution path |
| --- | --- | --- |
| Skill and desktop CLI | The agent reads the instructions and runs the Node script from the same project with the same client label | A [Windows named pipe or Unix domain socket](../electron/transport/cliPipe.js) delivers commands to the [desktop access service](../electron/services/cliAccess.js). The [main process](../electron/services/desktopCli.js) holds the API key and dispatches commands |
| REST control plane | Desktop management commands, the [standalone CLI](../cli/cabin.mjs) or existing HTTP scripts | The [loopback server](../electron/transport/automationServer.js) routes `/api/v1/*` to the [automation service](../electron/services/automationService.js) for profile lifecycle, sessions, diagnostics and assistance |
| Built-in MCP control plane | Existing MCP clients using `POST /mcp` or the [stdio bridge](../electron/transport/mcpStdioBridge.js) | The [MCP handler](../electron/transport/mcpServer.js) calls the same backend as REST. For example, `manage_profile` and `POST /api/v1/profiles/manage` both call `manageProfile`. Each interface works independently |
| Guarded CDP for page operations | The [desktop Playwright client](../electron/drivers/cliBrowser.js) or an external Playwright, Puppeteer or DevTools client | A profile-specific WebSocket through the [gateway](../electron/transport/cdpGuardRelay.js) reaches the existing browser context. Playwright is a browser automation library. CDP is the protocol used to communicate with Chromium |
| Vault fills | A scoped grant for ordinary fields or an owner-approved request | The desktop checks origins, fields and permissions, then writes over a private connection. The requester receives status and counts. See [section 9](#9-identity-permissions-and-workspace-tools) |

The built-in MCP server provides `list_profiles`, `start_profile`, `stop_profile`, `switch_active_profile` and `manage_profile`. Existing MCP clients can add Playwright MCP or Chrome DevTools MCP to click, scroll and type through Guarded CDP. Runtime diagnostics are available at `multichrome://diagnostics`. CDP discovery includes `/json/version` and `/json/list`.

MCP initialization returns the protocol version, capabilities and server information. Tool descriptions cover parameters, results and side effects. Fill receipts expose the service state directly. For example, `pending` with a `filled` count still means control has yet to return. The retired `multichrome://playbook` URI returns only a migration notice to clients with a cached link. Advanced settings copy only client JSON or JavaScript. The main process enforces permissions, connection suspension and write checks even when a client has no Skill installed.

### Pairing, grants and sessions

External automation is off by default. Once enabled, the network service listens on `127.0.0.1` only, using port `18922` by default. Each local script request creates a single-use file containing only a request digest in the OS user's private directory. Stopping the service ends command intake.

First access or a new scope opens the [approval dialog](../src/components/settings/CliApprovalHost.tsx) with the resolved project directory, client label and requested scope. The owner can grant list access, a specific profile or all profiles including future ones. Temporary grants end with the service. Remembered grants use the system keychain and can be revoked individually. The main process accepts decisions only from the foreground main document of the original window. Hiding or closing it, client disconnection, expiry and service shutdown cancel pending approvals.

The OS account is the trust boundary. Client labels are self-reported. Other programs under that account may reuse a grant for the same project path and label. Project binding selects a profile without granting access. Advanced clients still use separately configured access keys.

The desktop CLI reuses one connection per project, label and profile. Ten minutes of inactivity, revocation or disconnection releases the connection and leaves the browser open. Snapshots issue fresh element references. Navigation and control replacement invalidate old ones.

- **Concurrency.** The desktop and automation services share a `ProxyCoordinator` to serialize profile starts and stops. Discovery with `status=idle` requires a running profile, a healthy proxy if bound, and no active CDP session, pending handoff or lifecycle operation. The relay enforces a single owner before the handshake. Competing `start_profile`, `stop_profile` without `force: true` and CDP upgrades on an occupied profile return `409 PROFILE_BUSY` and generate audit events. Starting a different profile preserves the active default slot. Disconnecting CDP leaves the browser open. Use `stop_profile` for shutdown.
- **Optional handoff.** The [assistance service](../electron/services/profileAssistance.js) holds a profile, reason, ID, timing and status in memory. A fill also binds the origin and category. A selection in the extension pins an entry. The client pauses its session and the profile leaves idle discovery. Only the desktop can complete a request. See the [protocol](vault.md).
- **Session protection.** Reuse the profile's default context (`browser.contexts()[0]`). The gateway intercepts `Target.createBrowserContext` and external commands that override language, timezone, geolocation, viewport or user agent. When input shaping is enabled, it schedules keyboard, pointer and wheel events in order within each CDP session. A bound proxy disconnect closes the affected connection and aborts queued work. See the [CDP policy](../electron/domain/cdpGuardPolicy.js) and [relay](../electron/transport/cdpGuardRelay.js).
- **Access boundary.** The browser uses a private randomized high debugging port. External clients select profiles through the gateway, which hides that port in its responses. HTTP requests and WebSocket upgrades enforce a loopback `Host` allowlist and reject requests carrying an `Origin` header. Profile summaries and errors redact secrets and paths. For tested client versions, platforms and scenarios, see [verification](verification.md).

## 6. Single-Line & Batch Multi-Protocol Proxy URI Import

- **Unified Share-URI Parser**: Alongside `http://`, `https://`, `socks5://`, and `host:port[:user:pass]` lines, directly parses single and multi-line share links for `vless://`, `vmess://`, `trojan://`, `ss://`, `hy2://` (`hysteria2://`), and `tuic://` (including TLS, Reality, uTLS, and common transports).
- **Naming, Deduplication & Encrypted Storage**: Batch import supports explicit `Name | URI` prefixes and `#remark` fragment extraction, computes deterministic endpoint keys to skip duplicates, validates `sing-box` outbound fragments (forbidding `direct`), and encrypts payloads via `safeStorage`.

## 7. Local Encrypted Backup (`scrypt + AES-256-GCM`) & Native CDP Session Tooling

The [vault registry](../electron/services/vaultService.js) enables only the local provider and reserves Bitwarden and 1Password adapters. The [repository](../electron/repositories/vaultRepository.js) atomically writes ciphertext. Directory copy migration includes that file. Ordinary `.mcbackup` archives exclude it. Vault IPC requires the trusted main frame. Viewing a single field also requires a focused desktop window.

- **Offline Migration Bundles ([encryptedBackup.js](../electron/domain/encryptedBackup.js) + [backupService.js](../electron/services/backupService.js))**: Exports portable settings, decrypted-then-re-encrypted managed proxy definitions, and profile metadata + 32-bit fingerprint seeds into password-protected `.mcbackup` JSON envelopes (`v=1`, `scrypt` key derivation with per-export random 16-byte salt, and authenticated `AES-256-GCM` payload encryption). Heavy Chrome cache/User Data folders remain excluded for compact portability; there is zero cloud dependency.
- **Extensionless CDP Cookie Transfer, Human Typing & Window Tiling ([cookieCodec.js](../electron/domain/cookieCodec.js) + [humanTypingPolicy.js](../electron/domain/humanTypingPolicy.js) + [windowTiling.js](../electron/domain/windowTiling.js))**: Cookie import/export supports both JSON arrays and Netscape HTTP Cookie format (including `#HttpOnly_` entries) directly through private browser-level CDP sessions (`Storage.getCookies` / `Storage.setCookies`). Human typing dispatches trusted keystrokes (`Input.dispatchKeyEvent` / `Input.insertText`) with natural dwell/flight jitter and zero clipboard `paste` events, aborting immediately if a bound proxy drops. Window grid tiling computes non-overlapping integer rectangles from the selected display's `workArea` and applies them through `Browser.setWindowBounds`.

## 8. Bottom-Up Vertical Architecture

Both the Electron main process (`electron/`) and React renderer (`src/`) follow a **strict downward dependency DAG (upper layers depend on lower layers; lower layers have zero upward imports)**, mechanically verified in CI by [architectureLayering.test.js](../tests/architectureLayering.test.js):

```text
cabin/
├── skills/cabin/                           # Agent instructions and desktop CLI script
├── cli/                                    # Standalone API client and Linux service entry
├── electron/                               # Main process: 5-layer bottom-up unidirectional DAG
│   ├── domain/                             # [L0 Pure Domain Core] Zero I/O, zero Electron, zero SQLite
│   │   ├── fingerprintProfile.js           #   32-bit persistent fingerprint seed & hardware profile generation
│   │   ├── managedProxyArgs.js             #   Fail-Closed Chromium flags & WebRTC policy locks
│   │   ├── singboxConfig.js                #   sing-box validation, redaction & no-direct config builder
│   │   ├── proxyUriParser.js               #   VLESS/VMess/Trojan/SS/Hy2/TUIC share-URI parser
│   │   ├── proxyBatch.js                   #   Batch proxy line parser & endpoint deduplication
│   │   ├── proxyGeo.js                     #   Exit country, IANA timezone & locale resolution
│   │   ├── proxyRotationPolicy.js          #   Encrypted proxy rotation webhook URL validation
│   │   ├── launchGuard.js                  #   Pre-launch region/timezone/kernel consistency checks
│   │   ├── healthCheck.js                  #   5-dimension leak & fingerprint health evaluator
│   │   ├── environmentTags.js              #   Multi-tag normalization & AND/OR filter matching
│   │   ├── bulkEnvironmentPolicy.js        #   Bulk profile naming, unique seeds & sequential proxy policy
│   │   ├── windowTiling.js                 #   Display workArea grid calculation for running windows
│   │   ├── cookieCodec.js                  #   JSON & Netscape HTTP cookie parsing & serialization
│   │   ├── humanTypingPolicy.js            #   Extensionless CDP human-cadence keystroke planner
│   │   ├── humanPointerPolicy.js           #   Guarded CDP Bezier mouse approach, click dwell & momentum wheel planner
│   │   ├── encryptedBackup.js              #   scrypt + AES-256-GCM .mcbackup sealing & validation
│   │   ├── groupPolicy.js                  #   Group rename & deletion validation rules
│   │   ├── startupUrlPolicy.js             #   Startup URL normalization & session deduplication
│   │   ├── profileTemplatePolicy.js        #   Bookmark merge, extension template & startup URL precedence
│   │   ├── processMetrics.js               #   Process scan parsing, memory aggregation & Memory Saver flags
│   │   ├── automationPolicy.js             #   Loopback security validation & response redaction
│   │   ├── aiRuntimeGovernancePolicy.js    #   Automatic idle-profile evaluation & silent tray launch policy
│   │   ├── cdpGuardPolicy.js               #   CDP override shield & endpoint rewrite rules
│   │   ├── kernelPolicy.js                 #   Mandatory SHA-256 verification & curated release policy
│   │   ├── supportBundle.js                #   Sanitized JSON diagnostics report builder
│   │   ├── updateAssetPolicy.js            #   Platform release asset selection & SHA256SUMS.txt parser
│   │   └── kernelManifest.json             #   Curated upstream release allowlist & SHA-256 digests
│   ├── repositories/                       # [L1a Persistence Repositories] SQLite / safeStorage / electron-store
│   │   ├── environmentRepository.ts        #   SQLite schema, integrity check, safe migrations & profile CRUD
│   │   ├── groupRepository.js              #   Batch group rename/move/trash SQL operations
│   │   ├── proxyRepository.js              #   safeStorage-encrypted proxy records & sanitized summaries
│   │   ├── settingsRepository.ts           #   App preferences (English default), templates & fingerprint defaults
│   │   └── automationConfigRepository.js   #   Local automation control-plane configuration store
│   ├── drivers/                            # [L1b External Process & Protocol Drivers] OS / FS / child_process / net
│   │   ├── singboxCore.js                  #   sing-box process supervisor & sanitized error diagnostics
│   │   ├── cliBrowser.js                   # Playwright page actions and snapshot references
│   │   ├── checkoutFrames.js               # Payment frame checks and origin chain
│   │   ├── cdpManager.ts                   #   CDP WebSocket session, cookies, window bounds & native Emulation
│   │   ├── portAllocator.js                #   Loopback port probing & randomized private debug port pool
│   │   ├── browserProcessScanner.ts        #   Host browser process scanner, memory sampler & force-kill fallback
│   │   ├── proxyStartupGate.js             #   Standard Chrome fail-closed startup hold gate
│   │   ├── proxyProbeClient.js             #   HTTP/HTTPS/SOCKS5 staged Geo & IP probe client
│   │   ├── proxyExitProbe.js               #   Managed loopback HTTPS CONNECT exit & timezone probe
│   │   ├── proxyRotationClient.js          #   HTTPS proxy rotation webhook dispatcher
│   │   ├── githubProxyTransport.js         #   Allowlisted GitHub HTTPS downloader over HTTP/SOCKS5 proxies
│   │   ├── chromeDiscovery.js              #   Cross-platform official Google Chrome executable discovery
│   │   ├── nativePreferences.js            #   Native Chromium Preferences leak-lock & language writer
│   │   ├── extensionPipeLoader.ts          #   --remote-debugging-pipe unpacked extension installer
│   │   ├── profileLock.js                  #   Local profile lock & liveness probe
│   │   ├── profileStorage.js               #   Profile disk usage stats & safe cache cleaner
│   │   └── profileTemplateDriver.js        #   Bookmark sync, extension manifest check & session detector
│   ├── services/                           # [L2 Application Services] Zero BrowserWindow / zero ipcMain / zero SQL
│   │   ├── cliAccess.js                    # Desktop grants and per-project browser sessions
│   │   ├── desktopCli.js                   # Loopback client, Playwright and approval callbacks
│   │   ├── profileAssistance.js            # Request lifecycle and per-profile holds
│   │   ├── desktopFill.js                  # Preview, local approval and verified writing
│   │   ├── environmentService.ts           #   Profile lifecycle, batch ops, clone, groups, trash & health
│   │   ├── browserLaunchService.ts         #   Dual-engine launch, cookies, tiling, single-flight geo & gate
│   │   ├── proxyService.js                 #   Managed sing-box pool, IP rotation, idle/resume & exit probing
│   │   ├── proxyCoordinator.js             #   Proxy mutation & concurrent browser launch mutex coordinator
│   │   ├── backupService.js                #   Encrypted .mcbackup export & restore orchestration
│   │   ├── kernelService.js                #   fingerprint-chromium & sing-box download/extract/import service
│   │   └── automationService.js            #   Active target switching, proxy-drop disconnect & server lifecycle
│   ├── ipc/                                # [L3a Renderer IPC Adapters] 100% of ipcMain.handle routes
│   │   ├── index.ts                        #   Unified IPC registration entry
│   │   ├── validators.ts                   #   UUID, string & settings payload validators
│   │   ├── environmentIpc.ts               #   Profile, batch, cookie, tiling, group & health IPC handlers
│   │   ├── proxyIpc.js                     #   Managed proxy, rotation, batch remove & log IPC handlers
│   │   ├── automationIpc.js                #   Automation control-plane IPC handlers
│   │   └── systemIpc.ts                    #   Settings, backup, diagnostics, component & update IPC handlers
│   ├── transport/                          # [L3b Local Transport] Local pipe, loopback HTTP / WS, MCP, stdio
│   │   ├── cliPipe.js                      # Local desktop CLI transport
│   │   ├── automationServer.js             #   Loopback HTTP / WebSocket server entry
│   │   ├── cdpGuardRelay.js                #   Profile-scoped CDP WebSocket guard relay
│   │   ├── mcpServer.js                    #   Streamable HTTP MCP & 5 profile infrastructure tools
│   │   └── mcpStdioBridge.js               #   stdio MCP bridge adapter
│   ├── app/                                # [L3c Electron Host Shell]
│   │   ├── windowManager.ts                #   Main window, CSP headers, quit confirmation & IPC broadcasts
│   │   ├── trayManager.ts                  #   System tray & bilingual context menu
│   │   └── applicationLogs.js              #   Sanitized in-memory log buffer
│   ├── preload.cjs                         # Sandboxed contextBridge preload API
│   └── main.ts                             # [L4 Composition Root] Dependency injection & graceful shutdown
├── src/                                    # Renderer: 4-layer bottom-up unidirectional DAG
│   ├── types/ utils/ theme/ i18n/          # [L0 Foundation] Contracts, pure helpers, Fluent 2 tokens & i18n
│   ├── components/common/                  # [L0 Primitives] InfoTip, TagEditor, RunStatusFilter, etc.
│   ├── services/                           # [L1 IPC Gateway] Sole layer permitted to call window.electronAPI
│   ├── contexts/ & hooks/                  # [L2 State & Controllers] Providers & workspace filter/sort/batch hooks
│   ├── components/{layout,environments,proxies,settings,vault}/ # [L3 Views] Domain pages, rows, drawers & dialogs
│   └── App.tsx                             # [L3 App Shell]
├── tests/                                  # L1 unit, real sing-box integration & architecture fitness tests
├── scripts/                                # Build helpers, L2 E2E, L3 UI suite, L4 live audit & packaging scripts
├── resources/sing-box/                     # Upstream license notice (no bundled binaries)
└── docs/                                   # English & Chinese architecture, verification & development guides
```

## 9. Identity permissions and workspace tools

- The foreground desktop grants and revokes [permissions](../electron/domain/identityGrants.js) for a profile UUID, origin, client label and ordinary fields. Clients declare their own labels and share trust when using the same key. The [broker](../electron/services/identityBroker.js) returns permission metadata and counts. Single-use grants are consumed before delivery. Editing a selected value revokes the grant.
- The [participating form driver](../electron/drivers/consentedForm.js) accepts preauthorized identity fields. The [desktop service](../electron/services/desktopFill.js) handles `request_fill` and manual fills using an isolated [standard form preview](../electron/drivers/standardForm.js). Approval rechecks the origin, document, controls, focus, vault revision, request and time limit. Saved codes are opt-in and require a master password check to view and explicit approval to fill. Portable `.cav` backups exclude grants and codes.
- Agents choose a source using the [product principles](product.md#ai-first-product-principles). Browser access, filling, returning control and submitting are separate decisions. `fill_check` checks structure alone. `request_fill` includes preflight and requests desktop review. `request_assistance` asks a person to intervene without opening card selection.
- For a Cabin card fill, `card-mode` or `manage_profile(action=card_mode)` reports the one permitted mode across local profiles. Only the desktop can change it with the Vault unlocked. The default `form` mode fills reviewed fields together and accepts optional `cardHints` for empty controls. In `focused` mode the agent focuses each field and sends a placeholder to Cabin, keeping it out of the website. The [payment frame driver](../electron/drivers/checkoutFrames.js) checks the merchant, intermediate origins and recipient, including eligible split-frame layouts. Keystroke input is an independent option.
- The [assistance service](../electron/services/profileAssistance.js) pauses Guarded CDP for the profile during real card review. While `pending`, poll only the original request, even with a `filled` count. By default the owner resumes after leaving the card page. Explicit permission for this request and a verified write can return `user_done` with `resumedAfterFill=true`. Focused mode requires that permission. After the number, the agent has two minutes to complete the approved fields in `remaining`. Clients regaining page access may see filled data. Preserve the page on an uncertain result and avoid repeating a write. The audit distinguishes requests, approvals, writes, uncertain outcomes, denial, resumption and expiry.
- The [optional extension](../extensions/cabin-fill/manifest.json) runs on standard Chrome. The launch pipe binds the request channel only in its service worker. The [suggestion service](../electron/services/inlineSuggestions.js) returns labels, last four digits and short-lived handles. Selecting a suggestion opens desktop review. The site and connected clients may read filled values. See the [vault guide](vault.md).
- The [subscription service](../electron/services/proxySubscriptions.js) encrypts source addresses and nodes with the system keychain. Downloads and validation precede coordinated updates. Endpoints keep their IDs. Changes to active nodes wait for a refresh after use. Missing endpoints remain visible with a warning.
- [Chrome import](../electron/drivers/chromeMigration.js) reads bookmarks and selected display preferences from the chosen profile. Preview returns counts and a short-lived ticket. Confirmation writes to a fresh directory. [Shortcuts](../electron/drivers/profileShortcut.js) use the profile UUID and keep display names out of command arguments.

### Live previews and manual control

Opening **AI workbench** starts up to four subscriptions to running profiles. The [desktop service](../electron/services/liveWorkbench.js) uses a [local CDP driver](../electron/drivers/livePreview.js) for the selected HTTP(S) tab in each profile's most recently active window. Internal browser pages, unselected tabs and profiles that have yet to clear their proxy startup check are excluded. Only the originating main document receives frames via [desktop IPC](../electron/ipc/liveWorkbenchIpc.js). Frames stay in memory and intermediate updates can be dropped. The workbench adds no screenshot endpoint to the CLI, MCP or REST.

Chrome may stop pushing frames when the **browser** is minimized or covered. [Background preview](../electron/drivers/backgroundPreview.js) uses fresh frames when available. When the stream stalls, the next capture starts about 700 ms after the previous tile update or 250 ms in the enlarged viewer. Rendering and validation add to this interval. A background label shows the last update time. Viewing keeps the window in place, the same tab selected and the agent connected. Select **Show window** before taking control. Normal streaming resumes once the page becomes visible. Minimizing **Cabin itself**, pausing or closing the workbench stops the preview.

The driver checks the most recent page, document, browser context, window and selected tab before and after each background capture. Ambiguous matches such as multiple identical URLs in a context clear the preview. On builds without tab selection metadata, a minimized window must have exactly one tab and one page in its context. The image reflects the rendered page. It cannot show an agent's activity on other tabs or in a terminal.

Tiles fill a 16:9 rectangle without stretching. They keep the top of the page and crop edges as needed. The [quality policy](../electron/domain/previewQuality.js) caps tile streams at 1280 × 720. Opening one preview requests detailed frames up to the physical resolution of the monitor containing Cabin. Moving across displays updates that limit. Smaller pages keep their rendered dimensions. The preview never resizes the original window or emulates another device. The toolbar shows the received dimensions. The viewer fits the entire image by default. Select **1:1** for actual pixels and use the scrollbars to see the rest. Larger frames reduce the refresh rate before image quality.

**AI cursor** is on by default. Toggle **Settings → Browser → Show AI cursor** and save. On Windows, the purple pointer follows the agent in the original Chrome window even with the workbench closed. When Chrome is minimized, supported background previews can still display the pointer. Other desktop platforms show it in the workbench only. Client labels are hints. Scripted DOM changes, typing and manual input produce no pointer path.

The [observer](../electron/transport/cursorObserver.js) samples mouse events as Guarded CDP sends them to Chrome. The [display service](../electron/services/aiCursor.js) checks the profile process, target and document. Only positions, actions, scroll direction, times and short client labels go to the corresponding local view. The [renderer](../src/cursor/motion.ts) interpolates real samples on the display frame clock, with a 24 ms display buffer independent of JPEG delivery and browser interaction.

The Windows [transparent overlay](../electron/app/cursorOverlay.js) tracks the visible web content and lets clicks pass through. It does not change focus, move the system mouse or inject scripts into the website. If the selected tab or matching native window is ambiguous, the overlay stays hidden. The cursor fades after about two seconds of inactivity. Takeover, private fills, navigation, disconnect and screen lock clear the relevant trail.

Cabin uses the browser's `tabActive` flag when available. Earlier builds such as Chromium 148 omit it. With multiple tabs, a visible live preview can identify the exact tab and document. Otherwise, the main process checks the caption of the Chrome window with the matching process and bounds against a unique tab title and browser suffix. Titles stay in memory in the main process and are never logged, saved or sent to the renderer or agent by the cursor service. An ambiguous title or a minimized snapshot cannot prove foreground selection. An explicitly inactive tab is always rejected.

An enlarged preview starts read-only. Confirm **Take control** to reserve the profile and disconnect its Guarded CDP clients. Resolve outstanding operations and assistance requests first. Manual control supports clicking, scrolling and basic typing. Navigation invalidates input for the previous document. Use **Show window** for more complex interaction. Releasing control, returning to the grid, closing the view, minimizing the desktop or locking the screen lets agents reconnect.

Vault writes and contact, login or card assistance conceal the corresponding preview. Even after agent handback, leave the private page and explicitly resume the preview. Manually entered private data cannot be detected automatically. Pause previews before sharing your screen. The profile list, approval strip and workbench share [session and assistance state](../src/hooks/useWorkspaceActivity.ts). Recent activity keeps only event type, time, client label and profile ID for this window.

[Batch migration](profile-import.md) previews originate in the local main window and can only create new profiles. The profile and proxy lists flag matching addresses reported by different running nodes separately from several profiles using one node.

## 10. Clients and standalone service

The [standalone CLI](../cli/cabin.mjs) uses the authenticated loopback API. The Skill ships a separate desktop entry point. Project files contain only a version and profile UUID. The CLI loads the binding for the [stdio bridge](../electron/transport/mcpStdioBridge.js) at startup. The bridge rejects attempts to switch profiles. Global HTTP clients have no project context. Pools require explicitly interchangeable work. See the [quickstart](quickstart.md).

Desktop `--tray` defers creating a window. Closing to the tray releases the renderer and locks the vault. The main process keeps any enabled local service available. The Linux [standalone entry point](../cli/daemon.mjs) uses Node.js and reuses the control protocol with a [dedicated directory and process lock](../electron/services/standaloneProfiles.js). It accepts system Chrome profiles without a managed proxy and has no desktop pairing, Vault or approval dialogs. See the [deployment guide](headless.md) for prerequisites and benchmark scope.
