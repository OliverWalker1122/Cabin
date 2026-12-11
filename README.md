<div align="center">

<img src="assets/icon.png" alt="Cabin" width="72" />

# Cabin

**Open-Source, Local-First Fingerprint Browser Built for Any AI Agent**

[![CI](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml/badge.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml)
[![Release](https://github.com/OliverWalker1122/Cabin/actions/workflows/release.yml/badge.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/release.yml)
[![Tests](https://raw.githubusercontent.com/OliverWalker1122/Cabin/badges/tests.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml)
[![Coverage](https://raw.githubusercontent.com/OliverWalker1122/Cabin/badges/coverage.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml)
[![GitHub Release](https://img.shields.io/github/v/release/OliverWalker1122/Cabin?label=release&color=0969da)](https://github.com/OliverWalker1122/Cabin/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue.svg)](https://github.com/OliverWalker1122/Cabin/releases)
[![License](https://img.shields.io/badge/license-AGPL--3.0%20%7C%20Commercial-orange.svg)](LICENSE)

English · [简体中文](README_ZH.md)

[Overview](#overview) · [Features](#features) · [Installation](#installation) · [Manual Usage](#manual-usage) · [AI Agent Integration](#ai-agent-integration) · [Testing](#testing-and-verification) · [Docs](#documentation) · [License](#license)

</div>

---

## Overview

**Cabin is an open-source, local-first fingerprint (anti-detect) browser engineered so any AI Agent can safely operate isolated accounts.**

Unlike cloud-synced manual anti-detect browsers or bare headless scripts (which lose login state, leak proxies, or trip bot checks), Cabin gives every account — AI service accounts, TikTok or social media accounts, cross-border storefronts, or testing personas — its own isolated profile directory, persistent C++-level hardware fingerprint (or official Google Chrome), and fail-closed proxy tunnel on your machine. Open any profile manually yourself, or connect **any MCP/CDP-compatible AI Agent** (Claude Code, Cursor, Codex, Windsurf, Cline, Playwright/Puppeteer, or custom agents) to the **exact same logged-in session** — with zero cloud sync and zero vendor lock-in.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png" />
    <img src="docs/images/overview-light.png" alt="Cabin desktop workspace showing isolated profiles, bound proxies, and running browser sessions" width="100%" />
  </picture>
</p>

---

## Features

| Pillar | What Cabin Delivers |
| :--- | :--- |
| **Dual-Engine Fingerprint Isolation & Native Stealth** | Choose per profile between **`fingerprint-chromium` (Privacy Browser)** — an independent 32-bit deterministic seed isolating Canvas, WebGL, Audio, Fonts, ClientRects, and hardware concurrency natively in C++ with **zero JS prototype hooks and zero unpacked extensions** — or **Official Google Chrome (Standard Chrome)** with isolated `user-data-dir` and native CDP emulation for high-trust primary accounts. |
| **Fail-Closed Zero-Leak Proxy Engine** | Powered by on-demand `sing-box` supporting **HTTP, HTTPS, SOCKS5, VLESS, VMess, Trojan, Shadowsocks, Hysteria2, and TUIC**, plus one-paste **Clash / Mihomo YAML & JSON** and batch import. If a bound proxy fails before launch or mid-session, **traffic stops immediately with zero direct fallback** and the profile’s CDP session is severed. Hard locks block **QUIC/UDP bypass**, **WebRTC non-proxied UDP**, and **local DNS leaks**. |
| **Plug In Any AI Agent (Open Standards)** | Clean **Control Plane + Data Plane** design: Cabin’s built-in **MCP Server** (Streamable HTTP + stdio) and **Local REST API** manage profiles, leases, IP rotation, cookies, and diagnostics, while **Guarded CDP** lets any standard page client (`@playwright/mcp`, `chrome-devtools-mcp`, Playwright, Puppeteer, or custom agents) drive pages without proprietary lock-in. |
| **Guarded CDP & Multi-Agent Governance** | Automatically ignores external overrides of User-Agent, timezone, locale, geolocation, or viewport, and blocks blank incognito contexts (`Target.createBrowserContext`). Shapes automated clicks, scrolling, and typing into **natural Bezier curves and human keystroke cadence** at the gateway. Exclusive **profile leases** prevent concurrent agents from colliding (`409 PROFILE_LEASED`), and background launches avoid stealing OS focus. |
| **Humans & AI Share the Same Session** | Sign in manually once and let AI reuse that persistent session — or jump into any running window when a site shows CAPTCHA or 2FA. Includes bulk creation (up to 50 profiles with sequential proxy assignment), groups/tags/favorites, window grid tiling, extensionless JSON/Netscape cookie transfer, manual **Type as Human**, cache cleanup without losing cookies, and 7-day rolling JSONL audit logs. |
| **100% Local-First & Verifiable** | Zero cloud sync, zero telemetry, zero subscription lock-in. Profiles, seeds, proxies, and kernels stay in a folder you choose. Credentials and tokens are encrypted via OS keychain (`safeStorage`); offline `.mcbackup` uses `scrypt + AES-256-GCM`; external automation is **off by default** and binds strictly to `127.0.0.1`; optional components verify official GitHub Release SHA-256 digests. |

### Architecture at a Glance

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

## Installation

### Prebuilt Desktop Installers (Recommended)

Download the latest release (`0.19.2`) from **[GitHub Releases](https://github.com/OliverWalker1122/Cabin/releases)** (`Windows x64 .exe`, `Linux x64 .AppImage / .deb`, `macOS Apple Silicon .dmg / .zip`). See the [changelog](CHANGELOG.md#0192---2026-12-11) for release details.

Verify release integrity with `SHA256SUMS.txt` and available GitHub SLSA build provenance attestations:

```bash
sha256sum -c SHA256SUMS.txt
gh attestation verify <downloaded-installer> --repo OliverWalker1122/Cabin
```

<details>
<summary><strong>macOS Apple Silicon installation note (ad-hoc signed, not notarized)</strong></summary>

- Version `0.19.2` fixes skipped macOS code signing and verifies signature integrity inside both DMG and ZIP packages.
- macOS packages target Apple Silicon (`arm64`) and use ad-hoc signatures **without Apple notarization**. Replace the old app in `Applications`.
- If macOS blocks an unverified developer on first launch, follow [Apple’s Open Anyway instructions](https://support.apple.com/en-us/102445) for the trusted GitHub download. Signature integrity checks do not replace native runtime testing.

</details>

### Run from Source

Requires **Git** and **Node.js `22.23.4`** (the version used in CI):

```bash
git clone https://github.com/OliverWalker1122/Cabin.git
cd Cabin
npm ci
npm run dev
```

### First-Run Guided Setup

On first launch, Cabin walks you through two steps:

1. **Confirm Your Data Directory**: Fresh installations default to a unified `Cabin` folder (`%APPDATA%\Cabin` on Windows). Click **Change Folder** to store settings, profiles, and browser kernels on another drive (for example `D:\CabinData`) before downloading anything. Uninstalling or moving Cabin never removes your data folder.
2. **Install Recommended Components**: Click **Install Recommended Components** to download `sing-box` (proxy engine) and `fingerprint-chromium` (C++ fingerprint kernel) with official GitHub source links and SHA-256 verification.
   - You can also click **Install Later**, and manage components or configure a custom Google Chrome path anytime under **Settings → Components**.

---

## Manual Usage

Follow these four steps to launch your first isolated fingerprint profile manually.

### Step 1: Add & Verify a Proxy *(optional — skip for direct connection)*

1. Open **Proxies** in the left sidebar and click **Add Proxy** (or **Batch Import** for multiple nodes).
2. Paste any supported format:
   - Single or multi-line share URIs (`vless://`, `vmess://`, `trojan://`, `ss://`, `hy2://`, `tuic://`, `socks5://`, `http://`, `https://`)
   - **Clash / Mihomo YAML or JSON** node configs, or native `sing-box` outbound JSON
   - Plain `host:port` or `host:port:user:pass` lines
3. Save the proxy, then run an exit check to verify reachability and inspect its exit IP and country.

### Step 2: Create a Fingerprint Profile

1. Open **Profiles** in the left sidebar and click **New Profile**.
2. Fill in the profile settings:
   - **Profile Name**: Give the account a clear name (e.g., `US-Shop-01` or `AI-Work-01`). *Tip: increase **Quantity** (up to 50) to batch-create profiles and choose **Sequential Proxy Assignment**.*
   - **Browser**: Pick **Privacy Browser** (`fingerprint-chromium`, automatic independent 32-bit C++ fingerprint seed) for multi-account anti-correlation, or **Standard Chrome** for official Google Chrome on primary accounts.
   - **Proxy**: Bind a proxy from Step 1, pick **Direct (Bypass TUN)**, or use **Global Default**. Cabin warns you immediately if another profile already uses the same proxy IP.
   - **Group**: Select or type a group name (plus optional tags and notes).
3. Click **Create**.

### Step 3: Check Regional Coherence & Launch

1. *(Optional)* Double-click the profile (or open `···` → **Details**) to inspect or customize its timezone, language, startup URL, or fingerprint seed:
   - Leave **Timezone** blank to automatically align with the proxy exit country before launch.
   - **Language** defaults to `en-US` and can be adjusted independently (for example, keeping Chinese UI while operating a US proxy).
2. Click **Launch**. Pre-launch safety checks (enabled on fresh installations) verify proxy exit IP, timezone/language alignment, WebRTC & DNS leak locks, and kernel readiness before opening the browser.
3. Sign in to your accounts. Cookies, local storage, and hardware fingerprint remain bound to this profile across restarts.

### Step 4: Everyday Multi-Account Tools & Data Management

- **Import / Export Cookies (Zero Extensions)**: Open a running profile’s **Details** to import or export JSON or Netscape HTTP cookies directly via native CDP. *(Full external Chromium profile folder import is on the [roadmap](ROADMAP.md).)*
- **Window Grid Tiling & Focus**: Arrange multiple running profiles into clean grids from the toolbar, or click **Locate** on any row to bring that window to the front.
- **Type as Human**: Open `···` → **Type as Human** on a running profile to type text with natural keystroke cadence when pasting is restricted.
- **Portable Data Folder, Upgrades & Encrypted Backups**: Under **Settings → General**, export/restore password-protected `.mcbackup` files (`scrypt + AES-256-GCM`), switch or reconnect a **Data Directory** (point-only by default, with optional copy keeping the original as backup), or click **Merge Config Here** to consolidate split legacy `multichrome` configs without touching profiles or kernels. Switch between Monochrome and Cabin capsule palettes (light & dark) on the same page.

---

## AI Agent Integration

Connect **any** MCP-compatible AI Agent or CDP automation script to Cabin in four steps — reusing your isolated profiles with fingerprint protection, humanized input, and fail-closed proxy enforcement.

### Step 1: Enable Cabin’s Local MCP & Guarded CDP Service

1. Go to **Settings → Automation & MCP**.
2. Switch on **Enable Local CDP & MCP**. Cabin listens strictly on `http://127.0.0.1:18922` (port is configurable) and enforces a random, OS-keychain-encrypted access token.
3. Keep **Humanize CDP Input** enabled so automated clicks, scrolls, and typing are transparently shaped at the gateway.
4. *(Optional)* Turn on **Launch Silently in Tray at Login** (`--tray`) so Cabin stays ready in the background whenever your AI agents need it.
5. Click **Test connection** and confirm the status shows: *Listening, authentication and five tools verified*.

### Step 2: Copy Ready-to-Paste Setup (Fastest — 1 Click)

1. On the same page, open **Quick Connect → Expand**.
2. Choose the tab matching your client:
   - **Playwright MCP** — pairs `cabin` MCP + official `@playwright/mcp`
   - **DevTools MCP** — pairs `cabin` MCP + official `chrome-devtools-mcp`
   - **CDP Script** — ready-to-run Node.js REST + Playwright code
3. Click **Copy Complete Setup**. Cabin copies both the connection config (**with your active access token filled in**) and the AI orchestration playbook.

> **Security notice**: The copied output contains your local access token. Only paste it into trusted local AI clients. Revoke existing sessions anytime via the token menu → **Reset token**.

### Step 3: Paste Into Your AI Agent or Script

#### Method A: MCP AI Agents (Claude Code, Cursor, Codex, Windsurf, Cline, etc.)

Paste the `mcpServers` JSON from **Quick Connect** into your agent’s MCP config. Cabin’s built-in MCP manages profiles while `@playwright/mcp` (or `chrome-devtools-mcp`) drives pages over Cabin’s Guarded CDP:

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

*Prefer `chrome-devtools-mcp`? Pick the **DevTools MCP** tab in Quick Connect to generate the matching `chrome-devtools-mcp@1.14.0` config with `--wsEndpoint=...`.*

<details>
<summary><strong>Using a stdio-only MCP client?</strong></summary>

If your client only supports `command`/`args` stdio servers (not Streamable HTTP URLs), point it at Cabin’s stdio bridge (`scripts/mcp-stdio.mjs` from source, or `stdioBridgePath` from `GET /api/v1/status` in packaged builds):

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

Start a profile via REST to get its **profile-scoped** Guarded CDP WebSocket — ideal for parallel multi-account agents or migrating existing scripts:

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

**Migrating an existing script**:
1. Replace `chromium.launch()` with `chromium.connectOverCDP(data.wsEndpoint, ...)`.
2. Reuse `browser.contexts()[0]` instead of `browser.newContext()` (Cabin blocks blank incognito contexts so your persistent cookies and fingerprint stay intact).

### Step 4: Run Your First AI Task & Human Handoff

Try prompting your connected AI Agent:

> *"List my idle Cabin profiles, start `US-Shop-01` with lease `worker-1`, open the orders page and summarize pending orders. If you hit a CAPTCHA or 2FA prompt, stop and flag a checkpoint so I can solve it manually; otherwise release the lease when finished."*

- **When CAPTCHA / 2FA appears**: The agent pauses and calls `manage_profile(action="flag_checkpoint")`. Click **Locate** next to that profile in Cabin, complete verification manually in the real browser window, click `···` → **Clear Status Flag**, and resume.
- **Multiple profiles in parallel**: Scripts attach to each profile’s own `wsEndpoint`; fixed-port MCP clients call `switch_active_profile` (or you select **Target Profile** in **Settings → Automation & MCP**).

#### Built-in MCP Tools & Resources

| Tool / Resource | Purpose |
| :--- | :--- |
| `list_profiles` | Filter profiles by `status` (`idle`, `running`, `stopped`, `attention`), `name`, `group`, `tag`, or `query`. |
| `start_profile` | Launch silently in background (`background: true`) with fail-closed proxy, optional `leaseOwner`, and return its Guarded CDP endpoint. |
| `stop_profile` | Close a profile (verifying `leaseOwner`) and optionally clear disk cache while keeping cookies intact. |
| `switch_active_profile` | Switch which running profile sits on the default shared CDP slot. |
| `manage_profile` | `create`, `clone`, `rotate_ip`, `clear_cache`, `export_cookies`, `import_cookies`, `acquire_lease`, `release_lease`, `flag_checkpoint`, `clear_checkpoint`. |
| `multichrome://playbook` | Built-in AI orchestration rules (leasing, trusted input, error recovery). |
| `multichrome://diagnostics` | Live Guarded CDP sessions, stalled commands, disconnect reasons, and runtime warnings. |
| `multichrome://status` · `multichrome://profiles` | Current automation service status and sanitized profile summaries. |

---

## Testing and Verification

Cabin uses a four-layer verification suite with native Node.js V8 code coverage (`npm run test:coverage`) and desktop/MCP regression tests (full details in [docs/verification.md](docs/verification.md)):

| Layer | Command | Scope |
| :--- | :--- | :--- |
| **L1 Unit & Integration + V8 Coverage** | `npm test` · `npm run test:coverage` | Domain policies, credential recovery, proxy configs, MCP/REST & CDP Guard contracts. Live pass rate and line coverage badges are published by CI on `main`. |
| **L2 Core Security & Anti-Detection E2E** | `npm run test:e2e` | Offline dual-engine verification (`fingerprint-chromium` + official Chrome): exclusive proxy routing, fail-closed zero direct leaks on disconnect, WebRTC leak block, `lies=0` anti-hook, and deterministic fingerprints. |
| **L3 Desktop & MCP Clients** | `npm run test:ui` (`-- --desktop-only`) | Real Electron UI flows, profile/proxy management, settings, and live `@playwright/mcp` / `chrome-devtools-mcp` / CDP client verification in an isolated data directory. |
| **L4 Live Dual-Engine Audit** | `npm run audit:live -- --proxy="<ProxyName>"` | Optional on-demand audit over a real managed proxy inspecting both engines against CreepJS, BrowserScan, BrowserLeaks WebRTC, and PixelScan. |

External automation is disabled by default and listens strictly on `127.0.0.1` with token auth and `Host`/`Origin` validation. Run `npm run ci` locally for lint, type checks, unit/integration tests, and build.

| Platform | Recorded desktop verification for 0.18.2 *(0.19.2 build/package checks live in Actions)* |
| :--- | :--- |
| Windows x64 | All 39 desktop and client scenarios passed. The packaged executable also passed create-and-relaunch verification. |
| Linux x64 | Native Linux Electron passed 26 desktop scenarios on WSL2 Ubuntu 22.04 (Xvfb + Openbox). Extracted DEB passed create-and-relaunch verification. |
| macOS on Apple Silicon | No native runtime acceptance is recorded. Releases verify build, ARM64 architecture, and ad-hoc signature integrity without an extra GUI test runner. |

---

## Documentation

- [Product Direction](docs/product.md) — Target users, workflows, and design goals
- [Architecture & Core Design](docs/architecture.md) — Dual engines, fail-closed proxy engine, Guarded CDP, REST/MCP control plane, and vertical layering
- [Testing & Platform Verification](docs/verification.md) — Four-layer verification suite, live observations, and CI/release pipeline
- [Roadmap](ROADMAP.md) — Current milestones, external profile migration, and headless Linux server support (`--tray` works on graphical Linux sessions today)
- [Changelog](CHANGELOG.md) — Release history (`0.19.2` and earlier)
- [Development & Packaging](docs/development.md) — Local setup, build scripts, and cross-platform packaging
- [Security Policy](SECURITY.md) — Threat model and vulnerability disclosure
- **Community**: [LINUX DO](https://linux.do/)

## Contributing

Contributions, bug reports, and feature requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and ensure `npm run ci` passes before opening a pull request.

## License

Cabin is dual-licensed under the **GNU AGPL v3.0 (`AGPL-3.0-only`)** and a **Commercial License**. Personal and open-source use is free under AGPL-3.0; closed-source distribution, proprietary SaaS/platform integration, or AGPL exemption requires a commercial license. The Cabin name and capsule logo remain reserved trademarks. Optional components such as `sing-box` and `fingerprint-chromium` retain their upstream licenses. [License](LICENSE) · [Commercial License & Trademarks](COMMERCIAL-LICENSE.md)

Cabin is an independent open-source project and is not affiliated with Google LLC. Google Chrome is a trademark of Google LLC.
