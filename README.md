<div align="center">

<img src="assets/icon.png" alt="Cabin" width="72" />

# Cabin

**Open-Source, Local-First Fingerprint Browser for AI Agents**

[![CI](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml/badge.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml)
[![Release](https://github.com/OliverWalker1122/Cabin/actions/workflows/release.yml/badge.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/release.yml)
[![Tests](https://raw.githubusercontent.com/OliverWalker1122/Cabin/badges/tests.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml)
[![Coverage](https://raw.githubusercontent.com/OliverWalker1122/Cabin/badges/coverage.svg)](https://github.com/OliverWalker1122/Cabin/actions/workflows/ci.yml)
[![GitHub Release](https://img.shields.io/github/v/release/OliverWalker1122/Cabin?label=release&color=0969da)](https://github.com/OliverWalker1122/Cabin/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue.svg)](https://github.com/OliverWalker1122/Cabin/releases)
[![License](https://img.shields.io/badge/license-AGPL--3.0%20%7C%20Commercial-orange.svg)](LICENSE)

English · [简体中文](README_ZH.md)

[Features](#features) · [Install](#install) · [Manual Usage](#manual-usage) · [AI Agent Setup](#ai-agent-setup) · [Verification](#verification) · [License](#license)

</div>

---

**Cabin** is an open-source, local-first **fingerprint (anti-detect) browser** built for multi-account isolation and **AI Agent** automation. Each account gets an isolated profile, persistent C++ hardware fingerprint (or official Google Chrome), and fail-closed proxy tunnel on your machine — use it manually or connect your AI Agent over **MCP + Guarded CDP** to share the exact same logged-in session.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png" />
    <img src="docs/images/overview-light.png" alt="Cabin workspace overview" width="100%" />
  </picture>
</p>

## Features

- **Dual-Engine Native Stealth**: Per-profile **`fingerprint-chromium` (Privacy Browser)** with deterministic 32-bit C++ fingerprint isolation (**zero JS hooks, zero extensions**) or **Official Google Chrome (Standard Chrome)**.
- **Fail-Closed Zero-Leak Proxies**: Built-in `sing-box` supporting HTTP/HTTPS/SOCKS5/VLESS/VMess/Trojan/SS/Hysteria2/TUIC and Clash YAML/JSON import. Blocks QUIC/UDP, WebRTC, and local DNS leaks; never falls back to direct and cuts CDP if the proxy drops.
- **Open Control Plane + Guarded CDP**: Built-in **MCP** (HTTP/stdio) and **REST** manage profiles, IP rotation, and cookies; standard **Guarded CDP** lets `@playwright/mcp`, `chrome-devtools-mcp`, Playwright, and Puppeteer drive pages safely.
- **Anti-Detection & Multi-Agent Isolation**: Blocks external fingerprint/locale overrides and incognito contexts, shapes clicks/scrolls/typing into humanized Bezier curves and keystrokes, and enforces atomic single-owner CDP isolation (`409 PROFILE_BUSY` in both API/CDP responses and App Logs).
- **100% Local-First**: Zero cloud sync or Cabin telemetry. OS-keychain (`safeStorage`) credential encryption, `.mcbackup` (`scrypt + AES-256-GCM`) offline backups, loopback-only opt-in automation (`127.0.0.1`), and SHA-256 verified components.

```text
AI Agent (Claude Code / Cursor / Codex / Windsurf / Cline / Playwright)
  ├── Control Plane ──► Cabin MCP (/mcp, stdio) · REST (/api/v1/*)
  └── Data Plane    ──► @playwright/mcp · chrome-devtools-mcp · connectOverCDP
                             ▼
             Cabin Guarded CDP (127.0.0.1:18922 · Token Auth · Humanized Input)
                             ▼
      Isolated Profiles (fingerprint-chromium / Chrome) ──► Fail-Closed sing-box Tunnel
```

## Install

- **Desktop Installer (Recommended)**: Download the latest release from [GitHub Releases](https://github.com/OliverWalker1122/Cabin/releases) (`Windows .exe`, `Linux .AppImage / .deb`, `macOS Apple Silicon .dmg / .zip`; changes on `main` ship in the next release). Verify with `sha256sum -c SHA256SUMS.txt` or `gh attestation verify <file> --repo OliverWalker1122/Cabin`.
  > macOS builds target Apple Silicon (`arm64`), are **ad-hoc signed without Apple notarization**, and have build/signature checks without native runtime acceptance; allow via [Apple’s Open Anyway guide](https://support.apple.com/en-us/102445).
- **Run from Source** (requires Git + Node.js `22.23.4`):
  ```bash
  git clone https://github.com/OliverWalker1122/Cabin.git && cd Cabin && npm ci && npm run dev
  ```
- **First-Run Wizard**: Confirm your **Data Directory** (or pick another drive like `D:\CabinData`), then click **Install Recommended Components** to download SHA-256 verified `sing-box` and `fingerprint-chromium` (or manage later in **Settings → Components**).

## Manual Usage

1. **Add a Proxy** *(optional)*: Go to **Proxies → Add Proxy** (or **Batch Import**), paste share URIs, Clash YAML/JSON, or `host:port:user:pass`, save, and run an exit IP check.
2. **Create a Profile**: Go to **Profiles → New Profile**, enter a name (*set **Quantity** up to 50 for bulk creation with sequential proxies*), choose **Privacy Browser** or **Standard Chrome**, bind a proxy, and click **Create**.
3. **Launch & Sign In**: Click **Launch**. Timezone auto-aligns to the proxy exit (language defaults to `en-US`, configurable in **Details**), pre-launch safety checks run automatically, and cookies/fingerprints persist across restarts.
4. **Daily Tools**: Use **Details** for zero-extension JSON/Netscape Cookie import/export, the toolbar for window grid tiling, `··· → Type as Human` for natural typing, and **Settings → General** for `.mcbackup` encrypted backups or switching data folders.

## AI Agent Setup

1. **Enable Local Service**: Go to **Settings → Automation & MCP**, turn on **Enable Local CDP & MCP** (`127.0.0.1:18922`, token-authenticated; keep **Humanize CDP Input** on), and click **Test connection**.
2. **Copy Config (1 Click)**: Open **Quick Connect → Expand**, pick **Playwright MCP**, **DevTools MCP**, or **CDP Script**, and click **Copy Complete Setup** (copies Markdown with the config block + AI playbook and your live token; paste only the config block into your client's local config — JSON for Claude Code/Cursor/Windsurf/Cline, or TOML equivalents for Codex — keep private and rotate via **Reset token** anytime).
3. **Paste Into Your AI Agent or Script**:

   **MCP Agents** *(single-task default-slot setup for Claude Code, Cursor, Windsurf, Cline; use TOML in Codex)*:
   ```json
   {
     "mcpServers": {
       "cabin": { "url": "http://127.0.0.1:18922/t/<ACCESS_TOKEN>/mcp" },
       "playwright": {
         "command": "npx",
         "args": ["-y", "@playwright/mcp@0.0.86", "--cdp-endpoint", "ws://127.0.0.1:18922/t/<ACCESS_TOKEN>/devtools/browser"]
       }
     }
   }
   ```
   *(Switch to **DevTools MCP** in Quick Connect for `chrome-devtools-mcp@1.14.0` with `--no-usage-statistics --no-performance-crux`; stdio-only clients can run `node scripts/mcp-stdio.mjs` with `MULTICHROME_API_URL` and `MULTICHROME_API_TOKEN`.)*

   **Playwright / CDP Scripts** *(parallel multi-profile isolation; requires `npm i playwright`)*:
   ```javascript
   import { chromium } from 'playwright';
   const token = process.env.CABIN_TOKEN;
   const res = await fetch('http://127.0.0.1:18922/api/v1/profiles/start', {
     method: 'POST',
     headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
     body: JSON.stringify({ name: 'Profile-1' }),
   });
   if (!res.ok) throw new Error(await res.text());
   const { data } = await res.json();
   const browser = await chromium.connectOverCDP(data.wsEndpoint, { headers: { Authorization: `Bearer ${token}` } });
   const page = browser.contexts()[0].pages()[0] || (await browser.contexts()[0].newPage());
   ```
   *(For parallel agents, always connect to each profile's returned `wsEndpoint` and reuse `browser.contexts()[0]` instead of `newContext()`. Disconnect CDP when done to return the profile to `idle`.)*

4. **Built-in MCP Tools**: Use `list_profiles`, `start_profile`, `stop_profile`, `switch_active_profile`, and `manage_profile` (`create`, `clone`, `rotate_ip`, `clear_cache`, `import_cookies`, `export_cookies`), plus `multichrome://playbook` and `multichrome://diagnostics` for autonomous inspection and recovery.

## Verification

| Layer | Command | Scope |
| :--- | :--- | :--- |
| **L1 Unit & V8 Coverage** | `npm test` · `npm run test:coverage` | Domain policies, proxies, MCP/REST & CDP Guard contracts (badges track Ubuntu CI on `main`) |
| **L2 Security E2E** | `npm run test:e2e` | Offline dual-engine proxy isolation, fail-closed zero leak, WebRTC lock, `lies=0` anti-hook |
| **L3 Desktop & MCP** | `npm run test:ui` · `npm run test:ui -- --desktop-only` | Full desktop GUI + live Playwright/DevTools MCP & CDP clients (`--desktop-only` runs the desktop GUI subset) |
| **L4 Live Audit** | `npm run audit:live -- --proxy="<Name>"` | Optional on-demand dual-engine audit on CreepJS, BrowserScan, BrowserLeaks & PixelScan |

Run `npm run ci` locally for lint, type checks, tests, and build. Recorded desktop verification (`0.18.2`): Windows x64 (`39/39`), Linux x64 WSL2 (`26/26`), macOS Apple Silicon (build/ARM64/signature check only); latest `main` checks run in GitHub Actions. See [Verification](docs/verification.md).

## Docs, Community & License

- **Docs**: [Architecture](docs/architecture.md) · [Product](docs/product.md) · [Verification](docs/verification.md) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) · [Development](docs/development.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
- **Community**: [LINUX DO](https://linux.do/)

## License

Dual-licensed under **GNU AGPL v3.0 (`AGPL-3.0-only`)** and a **Commercial License** (free for personal and AGPL-3.0 open-source use; closed-source or proprietary integration requires a commercial license). The Cabin name and logo remain reserved trademarks; optional `sing-box` and `fingerprint-chromium` retain upstream licenses. [LICENSE](LICENSE) · [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)

Cabin is an independent open-source project and is not affiliated with Google LLC. Google Chrome is a trademark of Google LLC.
