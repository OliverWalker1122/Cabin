<div align="center">

<img src="assets/icon.png" alt="Cabin’s two space capsules" width="72" />

# Cabin

**Open-Source, Local-First Fingerprint Browser Built for Any AI Agent**

English · [简体中文](README_ZH.md)

[Why Cabin](#why-cabin) · [Install](#install-and-first-run-setup) · [Manual Guide](#manual-usage-guide) · [Connect Any AI Agent](#connect-any-ai-agent) · [Verification](#security-and-platform-verification)

</div>

**Cabin is an open-source, local-first fingerprint (anti-detect) browser engineered so any AI Agent can safely operate isolated accounts.**

Give every account — AI service accounts, TikTok or social media accounts, cross-border storefronts, or research personas — its own isolated profile directory, persistent C++-level hardware fingerprint (or official Google Chrome), and fail-closed proxy tunnel. Use any profile manually yourself, or connect **any MCP/CDP-compatible AI Agent** (Claude Code, Cursor, Codex, Windsurf, Cline, Playwright/Puppeteer, or your own agent) to the **exact same logged-in session** — with zero cloud sync and zero vendor lock-in.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png" />
    <img src="docs/images/overview-light.png" alt="Cabin desktop workspace showing isolated profiles, bound proxies, and running browser sessions" width="100%" />
  </picture>
</p>

---

## Why Cabin

| Pillar | What Cabin Delivers |
| :--- | :--- |
| **Dual-Engine Fingerprint Isolation & Native Stealth** | Choose per profile between **`fingerprint-chromium` (Privacy Browser)** — an independent 32-bit deterministic seed isolating Canvas, WebGL, Audio, Fonts, ClientRects, and hardware concurrency natively in C++ with **zero JS prototype hooks and zero unpacked extensions** — or **Official Google Chrome (Standard Chrome)** with isolated `user-data-dir` and native CDP emulation for high-trust primary accounts. |
| **Fail-Closed Zero-Leak Proxy Engine** | Powered by on-demand `sing-box` supporting **HTTP, HTTPS, SOCKS5, VLESS, VMess, Trojan, Shadowsocks, Hysteria2, and TUIC**, plus one-paste **Clash / Mihomo YAML & JSON** and batch import. If a bound proxy fails before launch or mid-session, **traffic stops immediately with zero direct fallback** and the profile’s CDP session is severed. Hard locks block **QUIC/UDP bypass**, **WebRTC non-proxied UDP**, and **local DNS leaks**. |
| **Plug In Any AI Agent (Open Standards)** | Clean **Control Plane + Data Plane** design: Cabin’s built-in **MCP Server** (Streamable HTTP + stdio) and **Local REST API** manage profiles, leases, IP rotation, cookies, and diagnostics, while **Guarded CDP** lets any standard page client (`@playwright/mcp`, `chrome-devtools-mcp`, Playwright, Puppeteer, or custom agents) drive pages. No proprietary agent lock-in. |
| **Guarded CDP & Multi-Agent Governance** | Automatically blocks external overrides of User-Agent, timezone, locale, geolocation, viewport, or blank incognito contexts (`Target.createBrowserContext`). Shapes automated clicks, scrolling, and typing into **natural Bezier curves and human keystroke cadence** at the CDP gateway. Exclusive **profile leases** prevent concurrent agents from colliding (`409 PROFILE_LEASED`), and background launches avoid stealing OS focus. |
| **Humans & AI Share the Same Session** | Sign in manually once and let AI reuse that persistent session — or jump into any running window when a site shows CAPTCHA or 2FA. Includes bulk profile creation (up to 50 with sequential proxy assignment), groups/tags/favorites, window grid tiling, extensionless JSON/Netscape cookie transfer, manual **Type as Human**, cache cleanup without losing cookies, and 7-day rolling JSONL audit logs. |
| **100% Local-First & Verifiable** | Zero cloud sync, zero telemetry, zero subscription lock-in. Profiles, seeds, proxies, and kernels stay in a folder you choose. Credentials and tokens are encrypted via OS keychain (`safeStorage`); offline `.mcbackup` uses `scrypt + AES-256-GCM`; external automation is **off by default** and listens strictly on `127.0.0.1`; optional components verify official GitHub Release SHA-256 digests. |

### How Any AI Agent Connects

```text
Any AI Agent (Claude Code / Cursor / Codex / Windsurf / Cline / Custom Script)
   ├── Control Plane ──► Cabin Built-in MCP (/mcp or stdio) · REST (/api/v1/*)
   │                     list / start / stop / switch / leases / rotate IP / cookies
   └── Data Plane    ──► Standard Page Client (@playwright/mcp · chrome-devtools-mcp · Playwright)
                                  │
                                  ▼
                    Cabin Guarded CDP Gateway (127.0.0.1:18922, Token Auth)
                    • Blocks fingerprint/locale overrides & incognito contexts
                    • Shapes humanized mouse curves & keystroke cadence
                    • Cuts CDP session immediately if bound proxy drops
                                  │
                                  ▼
             Isolated Fingerprint Profiles (fingerprint-chromium / Official Chrome)
                    └── Dedicated Fail-Closed sing-box Tunnel (Zero Direct Fallback)
```

---

## Install and First-Run Setup

### Option 1: Download Desktop Installer (Recommended)

Download the latest release (`0.19.2`) from **[GitHub Releases](https://github.com/OliverWalker1122/Cabin/releases)** (`Windows x64 .exe`, `Linux x64 .AppImage / .deb`, `macOS Apple Silicon .dmg / .zip`). See the [changelog](CHANGELOG.md#0192---2026-12-11) for release details.

<details>
<summary><strong>macOS Apple Silicon installation note (ad-hoc signed, not notarized)</strong></summary>

- Version `0.19.2` fixes skipped macOS code signing and verifies signature integrity inside both DMG and ZIP packages.
- macOS packages target Apple Silicon (`arm64`) and use ad-hoc signatures **without Apple notarization**. Replace the old app in `Applications`.
- If macOS blocks an unverified developer on first launch, follow [Apple’s Open Anyway instructions](https://support.apple.com/en-us/102445) for the trusted GitHub download. Signature integrity checks do not replace native runtime testing.

</details>

### Option 2: Run from Source

Requires **Git** and **Node.js `22.23.4`** (the version used in CI):

```bash
git clone https://github.com/OliverWalker1122/Cabin.git
cd Cabin
npm ci
npm run dev
```

### First-Run Guided Setup

When you launch Cabin for the first time, the welcome wizard walks you through two quick steps:

1. **Confirm Your Data Directory**: Fresh installations default to a unified `Cabin` folder (`%APPDATA%\Cabin` on Windows). Click **Change Folder** if you want to keep all settings, profiles, and browser kernels on another drive (for example `D:\CabinData`) before downloading components. Uninstalling or moving the app never touches your data folder.
2. **Install Recommended Components**: Click **Install Recommended Components** to download `sing-box` (proxy engine) and `fingerprint-chromium` (C++ fingerprint kernel). Both provide official GitHub links to verify their sources and are SHA-256 verified before extraction.
   - You can also click **Install Later**, and manage components or set a custom Google Chrome executable path anytime under **Settings → Components**.

---

## Manual Usage Guide

Follow these steps to create and run your first isolated fingerprint profile by hand.

### Step 1: Add & Verify a Proxy *(optional — skip for direct connection)*

1. Open **Proxies** in the left sidebar and click **Add Proxy** (or **Batch Import** for multiple nodes).
2. Paste any supported format:
   - Single or multi-line share URIs (`vless://`, `vmess://`, `trojan://`, `ss://`, `hy2://`, `tuic://`, `socks5://`, `http://`, `https://`)
   - **Clash / Mihomo YAML or JSON** node configs, or native `sing-box` outbound JSON
   - Plain `host:port` or `host:port:user:pass` lines
3. Save the proxy, then run an exit check to verify connectivity and inspect its exit IP and country.

### Step 2: Create a Fingerprint Profile

1. Open **Profiles** in the left sidebar and click **New Profile**.
2. Fill in the basics:
   - **Profile Name**: Give the account a clear label (for example `US-Shop-01` or `AI-Work-01`). *Tip: increase **Quantity** (up to 50) to batch-create profiles and choose **Sequential Proxy Assignment**.*
   - **Browser**: Pick **Privacy Browser** (`fingerprint-chromium`, automatic independent 32-bit C++ fingerprint seed) for multi-account anti-correlation, or **Standard Chrome** for official Google Chrome on primary accounts.
   - **Proxy**: Bind a proxy from Step 1, choose **Direct (Bypass TUN)**, or use **Global Default**. Cabin warns you immediately if another profile already shares that proxy IP.
   - **Group**: Select or type a group name (plus optional tags and notes).
3. Click **Create**.

### Step 3: Check Regional Coherence & Launch

1. *(Optional)* Double-click the profile (or open `···` → **Details**) to review or customize its timezone, language, startup URL, or fingerprint seed:
   - Leave **Timezone** blank to automatically align with the proxy exit country before launch.
   - **Language** defaults to `en-US` and can be customized independently (for example, keeping Chinese UI while operating a US proxy).
2. Click **Launch**. Pre-launch safety checks (enabled by default on fresh installations) verify proxy exit IP, timezone/language alignment, WebRTC & DNS leak locks, and kernel readiness before opening the window.
3. Sign in to your accounts. Next time you launch this profile, Cabin restores the exact same local cookies, site storage, and hardware fingerprint.

### Step 4: Everyday Multi-Account Tools

- **Import / Export Cookies (Zero Extensions)**: While a profile is running, open **Details** to import or export JSON or Netscape HTTP cookies directly via native CDP.
- **Window Grid Tiling & Focus**: Arrange multiple running profiles cleanly on screen from the toolbar, or click **Locate** on any row to bring that account window to the front.
- **Type as Human**: Open `···` → **Type as Human** on a running profile to type text with natural keystroke cadence when paste is restricted.
- **Appearance**: Switch between the default **Monochrome** palette and the **Cabin** capsule palette (both with light and dark modes) in **Settings → General**.

---

## Connect Any AI Agent

Cabin lets **any** MCP-compatible AI Agent or CDP automation script reuse the exact isolated profiles you manage in Cabin — safely, with fingerprint protection, humanized input, and fail-closed proxy enforcement.

### Step 1: Enable Cabin’s Local MCP & Guarded CDP Service

1. Go to **Settings → Automation & MCP**.
2. Turn on **Enable Local CDP & MCP**. Cabin begins listening strictly on `http://127.0.0.1:18922` (port is configurable) and enforces a random, OS-keychain-encrypted access token.
3. Keep **Humanize CDP Input** enabled so automated clicks, scrolls, and typing are transparently shaped at the gateway.
4. *(Optional)* Turn on **Launch Silently in Tray at Login** if you want Cabin running in the background (`--tray`) whenever your AI agents need it.
5. Click **Test connection** and confirm the status reports: *Listening, authentication and five tools verified*.

### Step 2: Copy Ready-to-Paste Setup (Fastest — 1 Click)

1. On the same page, find **Quick Connect** and click **Expand**.
2. Choose the tab matching your workflow:
   - **Playwright MCP** — combines `cabin` MCP + official `@playwright/mcp`
   - **DevTools MCP** — combines `cabin` MCP + official `chrome-devtools-mcp`
   - **CDP Script** — ready-to-run Node.js REST + Playwright code
3. Click **Copy Complete Setup**. This copies the connection config **with your active access token filled in** together with Cabin’s AI orchestration playbook.

> **Security notice**: The copied snippet contains your local access token. Only share it with trusted local AI clients. You can revoke existing sessions anytime via the token menu → **Reset token**.

### Step 3: Plug Into Your AI Agent or Script

#### Method A: MCP AI Agents (Claude Code, Cursor, Codex, Windsurf, Cline, etc.)

Paste the `mcpServers` JSON from **Quick Connect** into your AI client’s MCP configuration. Cabin’s built-in MCP handles profile lifecycle while `@playwright/mcp` (or `chrome-devtools-mcp`) drives web pages over Cabin’s Guarded CDP:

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

*Prefer `chrome-devtools-mcp`? Select the **DevTools MCP** tab in Quick Connect to generate the equivalent `chrome-devtools-mcp@1.14.0` config with `--wsEndpoint=...`.*

<details>
<summary><strong>Using a stdio-only MCP client?</strong></summary>

If your MCP client only supports `command`/`args` stdio servers (and not Streamable HTTP URLs), point it at Cabin’s stdio bridge (`scripts/mcp-stdio.mjs` when running from source, or the `stdioBridgePath` returned by `GET /api/v1/status` in packaged builds):

```json
{
  "mcpServers": {
    "cabin": {
      "command": "node",
      "args": ["<PATH_TO_CABIN_STDIO_BRIDGE>"],
      "env": {
        "MULTICHROME_API_URL": "http://127.0.0.1:18922",
        "MULTICHROME_API_TOKEN": "<ACCESS_TOKEN>"
      }
    }
  }
}
```

</details>

#### Method B: Playwright, Puppeteer, or Custom AI Agents (REST + Guarded CDP)

Call Cabin’s local REST API to start a profile (optionally with a concurrency lease) and attach directly to its **profile-scoped** Guarded CDP WebSocket — ideal for parallel multi-account agents or migrating existing automation scripts:

```javascript
import { chromium } from 'playwright';

const token = process.env.CABIN_TOKEN; // Copy from Settings → Automation & MCP
const res = await fetch('http://127.0.0.1:18922/api/v1/profiles/start', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  },
  body: JSON.stringify({
    name: 'Profile-1',
    leaseOwner: 'agent-1', // Optional: prevents concurrent agents from colliding
  }),
});
const { data } = await res.json();

// Attach to this profile's dedicated Guarded CDP WebSocket
const browser = await chromium.connectOverCDP(data.wsEndpoint, {
  headers: { Authorization: `Bearer ${token}` },
});

// Always reuse the default persistent context (preserves login state & fingerprint)
const context = browser.contexts()[0];
const page = context.pages()[0] || (await context.newPage());
await page.goto('https://example.com');
```

**Migrating an existing Playwright/Puppeteer script**:
1. Replace `chromium.launch()` with `chromium.connectOverCDP(data.wsEndpoint, ...)`.
2. Reuse `browser.contexts()[0]` instead of creating a fresh `browser.newContext()` (Cabin blocks blank incognito contexts so your persistent cookies and fingerprint stay intact).

### Step 4: Run Your First AI Task & Human Handoff

Try prompting your connected AI Agent (Claude Code, Cursor, Codex, etc.):

> *"Check my idle Cabin profiles, start `US-Shop-01` with lease `worker-1`, open the orders page and summarize pending orders. If you hit a CAPTCHA or 2FA prompt, stop and flag a checkpoint so I can solve it manually; otherwise release the lease when finished."*

- **When CAPTCHA / 2FA appears**: The agent pauses and calls `manage_profile(action="flag_checkpoint")`. Click **Locate** next to that profile in Cabin, complete verification manually in the real browser window, clear the flag (`···` → **Clear Status Flag**), and let the agent continue.
- **When multiple profiles run simultaneously**: Each profile has its own `wsEndpoint` for parallel CDP scripts; for fixed-port MCP clients, the AI uses `switch_active_profile` (or you select **Target Profile** in **Settings → Automation & MCP**).

#### Built-in MCP Tools & Resources Reference

| Tool / Resource | Purpose |
| :--- | :--- |
| `list_profiles` | Discover profiles filtered by `status` (`idle`, `running`, `stopped`, `attention`), `name`, `group`, `tag`, or `query`. |
| `start_profile` | Launch a profile silently in background (`background: true`) with fail-closed proxy, optional `leaseOwner`, and return its Guarded CDP endpoint. |
| `stop_profile` | Close a profile (verifying `leaseOwner`) and optionally clear disk cache while keeping cookies intact. |
| `switch_active_profile` | Switch which running profile is bound to the default shared CDP slot. |
| `manage_profile` | Lifecycle & governance actions: `create`, `clone`, `rotate_ip`, `clear_cache`, `export_cookies`, `import_cookies`, `acquire_lease`, `release_lease`, `flag_checkpoint`, `clear_checkpoint`. |
| `multichrome://playbook` | Built-in orchestration rules for AI agents (leasing, trusted input, error recovery). |
| `multichrome://diagnostics` | Live Guarded CDP sessions, stalled commands, disconnect reasons, and sanitized runtime warnings. |
| `multichrome://status` · `multichrome://profiles` | Current automation service status and sanitized profile summaries. |

For the full control-plane, Guarded CDP, and REST specification, see [Architecture & Automation](docs/architecture.md).

---

## Storage, Backups & Server Usage

- **Flexible Data Directory & Legacy Upgrades**: Under **Settings → General → Storage → Data Directory → Change Folder**, you can reconnect an existing Cabin data folder without overwriting files, or switch to an empty folder (point-only by default, or optionally copy settings, encrypted proxies, profiles, and components while keeping the original as a backup). Upgrades continue reading legacy `multichrome` settings, and **Merge Config Here** consolidates split legacy configs into the current data directory without moving profiles or kernels or overwriting conflicts.
- **Encrypted Offline Backups (`.mcbackup`)**: Under **Settings → General**, export or restore password-protected `.mcbackup` files (`scrypt + AES-256-GCM`) covering settings, encrypted proxies, profile metadata, and 32-bit fingerprint seeds. Full external Chromium profile directory import is on the [roadmap](ROADMAP.md).
- **Server / Background Mode**: On Linux hosts with a graphical session, `cabin --tray` starts with the main window hidden. A headless Linux service that runs over SSH without a display is tracked on the [server roadmap](ROADMAP.md).

---

## Security and Platform Verification

External automation is off by default and binds strictly to `127.0.0.1` with token authentication and loopback `Host`/`Origin` validation. When a bound proxy fails, Cabin blocks the profile’s connection to prevent direct fallback and closes affected CDP sessions. See [Architecture](docs/architecture.md) and [Verification](docs/verification.md) for reproducible checks.

The table below preserves the dated `0.18.2` desktop verification record; current `0.19.2` build and package checks are recorded in GitHub Actions.

| Platform | Recorded desktop verification for 0.18.2 |
| :--- | :--- |
| Windows x64 | All 39 desktop and client scenarios passed. The packaged executable also created a profile and restored it after relaunch. |
| Linux x64 | Native Linux Electron passed 26 desktop scenarios on WSL2 Ubuntu 22.04 using Xvfb and Openbox. The app extracted from the DEB also passed the create-and-relaunch check. |
| macOS on Apple Silicon | No native runtime acceptance is recorded. Releases verify build, ARM64 architecture, and ad-hoc signature integrity without allocating an additional GUI test runner. |

For repeatable local verification, `npm run ci` runs lint, type checks, unit/integration tests, and build. In a desktop session, `npm run test:ui -- --desktop-only` opens the real Electron window and exercises navigation, profile management, and settings. See [Test commands and results](docs/verification.md).

---

## Community & Project Docs

- **Community**: [LINUX DO](https://linux.do/)
- **Docs**: [Product scope](docs/product.md) · [Architecture](docs/architecture.md) · [Verification](docs/verification.md) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)
- **Contribute**: [Development & packaging](docs/development.md) · [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md)

## License

Cabin is dual-licensed under the **GNU AGPL v3.0 (`AGPL-3.0-only`)** and a **Commercial License**. Personal and open-source use is free under AGPL-3.0; closed-source distribution, proprietary SaaS/platform integration, or AGPL exemption requires a commercial license. The Cabin name and capsule logo remain reserved trademarks. Optional components such as `sing-box` and `fingerprint-chromium` retain their upstream licenses. [License](LICENSE) · [Commercial License & Trademarks](COMMERCIAL-LICENSE.md)
