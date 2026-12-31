<div align="center">

<img src="assets/icon.png" alt="Cabin" width="72" />

# Cabin

**Local browser profiles for you and your AI agents**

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

**Cabin** is an open-source, local-first browser profile manager. Give each account a separate, persistent Chrome profile. Work in it yourself or connect Pi, Codex, Claude Code or another trusted local client. Switch agents while keeping your profiles and approvals on your machine.

**v0.23 candidate** · [Quickstart](docs/quickstart.md) · [Local vault](docs/vault.md) · [Headless Linux](docs/headless.md) · [Verification](docs/verification.md)

[Watch the 60-second demo](site/cabin-lab.mp4). Three synthetic accounts open the same report URL. One fails temporarily. Keep the other results, retry the read-only report once and total 24 items for review. Run `npm run demo:lab` in the checkout to try it locally.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png" />
    <img src="docs/images/overview-light.png" alt="Cabin workspace overview" width="100%" />
  </picture>
</p>

## Features

- **Everyday controls.** Press Ctrl+K or ⌘K to search profiles, tags and commands. Launch groups, check profile health, create shortcuts, preview eligible Chrome bookmarks and display preferences, and inspect memory and disk usage.
- **AI workbench.** See connected agents, pending requests and proxy exits in the profile list. Cabin flags matching exit IPs across running nodes. Open the workbench to view up to four live previews, locate a window or take control. Taking control disconnects agents in that profile until you release it. See [live previews and manual control](docs/architecture.md#live-previews-and-manual-control).
- **[Batch migration](docs/profile-import.md).** Use the menu beside New profile to preview CSV, TSV, JSON or compatible AdsPower and BitBrowser metadata. Sign-ins, passwords and fingerprints stay out of newly created profiles.
- **Local identities.** An OS keychain and passphrase protect contacts, logins and cards. Review fills on standard web forms. Device-only card code storage is opt-in. Portable backups omit codes and grants.
- **Agent access.** Start with the desktop Skill and local approval. Existing clients can keep using MCP, REST and Guarded CDP. Pin a specific profile or choose an idle pool for interchangeable work. Keep the requested profile on `409 PROFILE_BUSY`.
- **Networking and browsers.** Choose system Chrome or `fingerprint-chromium` per profile. The desktop supports managed sing-box proxies, encrypted HTTPS subscriptions, batch checks and stale-node warnings. Bound profiles block direct fallback on proxy failure.
- **Run locally.** Automation is off by default and listens on loopback only. Silent startup defers window creation. A separate Node.js service manages dedicated direct profiles on headless Linux.

**The agent uses the task context and authorized tools first.** For example, it can use the project address and an existing verification tool without prompting. If required contact or card details have no known source, it can try Cabin. The owner steps in for approvals, personal action or a genuine blocker.

```text
Pi / Codex / Claude Code
  └─ Cabin Skill → local CLI → Cabin desktop authorization
      ├─ Profiles and assistance → local REST → profile services
      ├─ Page actions → built-in Playwright → Guarded CDP → original profile
      └─ Optional Vault fill → permission and origin checks → local write
```

[AI-first product principles](docs/product.md#ai-first-product-principles) · [Architecture and protocol roles](docs/architecture.md#5-local-automation-and-guarded-cdp)

## Install

- **Desktop Installer (Recommended)**: Download the latest release from [GitHub Releases](https://github.com/OliverWalker1122/Cabin/releases) (`Windows .exe`, `Linux .AppImage / .deb`, `macOS Apple Silicon .dmg / .zip`; changes on `main` ship in the next release). Verify with `sha256sum -c SHA256SUMS.txt` or `gh attestation verify <file> --repo OliverWalker1122/Cabin`.
  > macOS builds target Apple Silicon (`arm64`), are **ad-hoc signed without Apple notarization**, and have build/signature checks without native runtime acceptance; allow via [Apple’s Open Anyway guide](https://support.apple.com/en-us/102445).
- **Run from Source** (requires Git + Node.js `22.23.4`):
  ```bash
  git clone https://github.com/OliverWalker1122/Cabin.git && cd Cabin && npm ci && npm run dev
  ```
- **First run** lets you choose the data folder and prepare `sing-box`. No fingerprint browser is currently recommended. On Windows and Linux x64, **Settings → Components** offers optional previews of Camouwolf (proxy and Guarded CDP) and Camoucat (desktop without a proxy or CDP). Pin the installed build in profile details. Each preview keeps separate browser data. Build 148 remains available for compatibility. Changing the default only affects new profiles. See [browser build verification](docs/architecture.md#4-supply-chain-security--sha-256-verification).
- **[Per-profile updates](docs/architecture.md#build-library-and-profile-updates)** let you confirm updates, follow reviewed recommendations or pin a version. Installing a build or changing the default leaves existing profiles unchanged. Rollback restores the prior build and the matching browser data from one local restore point.

## Manual Usage

1. **Add a Proxy** *(optional)*: Go to **Proxies → Add Proxy** (or **Batch Import**), paste share URIs, Clash YAML/JSON, or `host:port:user:pass`, save, and run an exit IP check.
2. **Create a Profile**: Go to **Profiles → New Profile**, enter a name (*set **Quantity** up to 50 for bulk creation with sequential proxies*), choose **Privacy Browser** or **Standard Chrome**, bind a proxy, and click **Create**.
3. **Launch & Sign In**: Click **Launch**. Timezone auto-aligns to the proxy exit (language defaults to `en-US`, configurable in **Details**), pre-launch safety checks run automatically, and cookies/fingerprints persist across restarts.
4. **Daily Tools**: Use **Details** for zero-extension JSON/Netscape Cookie import/export, the toolbar for window grid tiling, `··· → Type as Human` for natural typing, and **Settings → General** for `.mcbackup` encrypted backups or switching data folders.

## AI Agent Setup

Enable **AI access → Get started**. Copy the local `npx skills add` command into your terminal (PowerShell on Windows) and select Pi, Codex or Claude Code. Reload skills, then ask “Use Cabin to open my Work profile.” Review the project and access scope on the desktop. No key copying is needed. Revoke access at any time. See the [quickstart](docs/quickstart.md).

**Use the [Vault](docs/vault.md) when needed.** To request it explicitly, try “Use the Cabin Vault to fill this checkout and wait for me to review it.” Choose whole-form or focused filling. Each real card fill needs desktop review of the merchant, recipient and fields. By default, leave the card page before resuming. You can also allow automatic handback for this verified fill. Clients regaining access may see card details on the page. A fill does not authorize submission or payment.

### Advanced setup and existing clients

<details>
<summary>Expand for existing MCP clients or custom scripts. Desktop Skill users can skip this section.</summary>

1. Under **AI access → Advanced**, turn on **Enable Local CDP & MCP** and click **Test connection**. The default endpoint is `127.0.0.1:18922` with token authentication.
2. Expand **Client configuration**. Choose **Copy configuration** under **Playwright MCP** or **DevTools MCP** for JSON, or **Copy script** under **CDP Script** for JavaScript. With authentication enabled, the copy includes your access token. Keep it in your trusted local client and out of chats.
3. Save the configuration in your local client or adapt the script below.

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
   **DevTools MCP** uses `chrome-devtools-mcp@1.14.0` with `--no-usage-statistics --no-performance-crux`. Stdio-only clients can run `node scripts/mcp-stdio.mjs` with `MULTICHROME_API_URL` and `MULTICHROME_API_TOKEN`.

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

4. **Built-in MCP tools.** Use `list_profiles`, `start_profile`, `stop_profile`, `switch_active_profile` and `manage_profile`. The last tool also handles identity grants, fill requests and handoff status. External browser clients operate the page. The [Cabin Skill](skills/cabin/SKILL.md) maintains agent workflows. Runtime diagnostics are available at `multichrome://diagnostics`.

</details>

## Verification

| Layer | Command | Scope |
| :--- | :--- | :--- |
| **L1 Unit & V8 Coverage** | `npm test` · `npm run test:coverage` | Domain policies, proxies, MCP/REST & CDP Guard contracts (badges track Ubuntu CI on `main`) |
| **L2 Security E2E** | `npm run test:e2e` | Offline dual-engine proxy isolation, fail-closed zero leak, WebRTC lock, `lies=0` anti-hook |
| **L3 Desktop & MCP** | `npm run test:ui` · `npm run test:ui -- --desktop-only` | Full desktop GUI + live Playwright/DevTools MCP & CDP clients (`--desktop-only` runs the desktop GUI subset) |
| **L4 Live Audit** | `npm run audit:live -- --proxy="<Name>"` | Optional on-demand dual-engine audit on CreepJS, BrowserScan, BrowserLeaks & PixelScan |
| **L5 Local workflows** | `npm run test:lab` · `npm run test:service` | Desktop grants, handoff, sandbox card and lost receipt recovery. Linux service reports across three profiles and restart persistence. |

Use `npm run ci` for lint, type checks, tests and builds. Run desktop and headless checks separately. See [Verification](docs/verification.md) for platform results and limitations.

## Docs, Community & License

- **Docs**: [Architecture](docs/architecture.md) · [Product](docs/product.md) · [Verification](docs/verification.md) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) · [Development](docs/development.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
- **Community**: [LINUX DO](https://linux.do/)

## License

Dual-licensed under **GNU AGPL v3.0 (`AGPL-3.0-only`)** and a **Commercial License** (free for personal and AGPL-3.0 open-source use; closed-source or proprietary integration requires a commercial license). The Cabin name and logo remain reserved trademarks; optional `sing-box` and `fingerprint-chromium` retain upstream licenses. [LICENSE](LICENSE) · [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)

Cabin is an independent open-source project and is not affiliated with Google LLC. Google Chrome is a trademark of Google LLC.
