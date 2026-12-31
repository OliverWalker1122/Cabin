# Development & Packaging Guide

English · [简体中文](development_zh.md)

## Prerequisites

- Node.js 22.23.4 (the version used by CI)
- npm 9+
- Git

## Local Development

```bash
git clone https://github.com/OliverWalker1122/Cabin.git
cd Cabin

# Install dependencies
npm install

# Start Vite HMR renderer + Electron main process in development mode
npm run dev
```

## Changing agent access

Start with the [product principles](product.md#ai-first-product-principles) and [runtime paths](architecture.md#5-local-automation-and-guarded-cdp). The agent chooses a source using the task context. The main process enforces permissions, origin checks, session ownership and write conditions.

| Change | Check together |
| --- | --- |
| Agent instructions and examples | Maintain workflows only in the [Skill and its references](../skills/cabin/SKILL.md). Cover the same form with existing details, a missing source and a need for personal action |
| Interfaces and client setup | [MCP](../electron/transport/mcpServer.js) describes tool contracts and returns service state. [Advanced settings](../src/utils/automationSnippets.ts) generates valid JSON or JavaScript. Keep agent workflows out of both |
| Desktop commands | Distinguish the Skill script from the standalone API client. Reuse the control services for profile operations and profile-specific Guarded CDP for page actions. Check binding, access scope and revocation |
| Fills and handoff | Check browser access, identity grants, one-time review, return of control and authorization to submit separately. Include a `pending` response with a `filled` count |

Run `node --test tests/cli.test.js tests/automationSnippets.test.js tests/mcpServer.test.js` to check distributed guidance and client instructions. A live model's choices require separate observation. Installed Skills are copies. Refresh and reload them to pick up changes.

## Verification Commands

```bash
# TypeScript type-checking
npm run check

# ESLint checks
npm run lint

# L1 unit, integration & architecture layering tests
npm test

# Production build (Vite renderer + Electron main process)
npm run build
```

To run the real `sing-box` integration tests in `tests/singboxCore.test.js` locally, download a SHA-256-verified test `sing-box` binary first (gitignored and excluded from release installers):

```bash
npm run prepare:singbox
npm test
```

## End-to-End & Live External Audits

```bash
# L2 offline E2E regression (dual-engine fail-closed routing + anti-detection checks)
npm run test:e2e

# Optional: run L2 against live local proxies (uses an isolated temp directory cleaned up on exit)
npm run test:e2e -- --live --proxy-a=http://127.0.0.1:10808 --proxy-b=http://127.0.0.1:10809

# L3 UI smoke suite (isolated temp userData; append -- --screenshots to capture light/dark home screenshots)
npm run test:ui

# L4 live external dual-engine fingerprint audit (manual on demand, excluded from CI)
npm run audit:live -- --proxy="MyProxy"
npm run audit:live -- --env="Profile-1"
```

## Local verification for v0.23

Run `npm run ci` first. A full build includes the renderer, main process and `dist/standalone` with instructions and license notices. Use `npm run build:service` for a CLI-only build. Distribute the whole directory and run it with Node.js 22.16 or later.

| Command | Prerequisites and checks |
| --- | --- |
| `npm run test:probe -- --slot=1 --repeat=2 --preview --workbench-ui --screenshots` | Build first. Two sequential runs reuse one diagnostic profile. Each uses real Chrome for local preview and input, then loads the built renderer with simulated desktop IPC for the workbench and profile import. See [test boundaries](verification.md#workbench-and-profile-import). |
| `npm run test:frames -- --built` | One fixed diagnostic profile for the desktop CLI, MCP, REST, both card modes and handback. See [verification](verification.md). |
| `npm run test:settings` | Temporary desktop settings, directory copy and restart. |
| `npm run test:tray` | Silent startup, activation, renderer release and reactivation. |
| `npm run test:lab` | Full desktop, system keychain and Chrome. This requires L5 to run and fails if the keychain is unavailable. Append `-- --screenshots` for fixture screenshots. |
| `npm run demo:lab` | Starts a synthetic fixture on loopback. Also available in the standalone package. |
| `npm run test:service` | Linux regular user and sandboxed Chrome. No display required. Append `-- /path/to/chrome` to specify the browser. |
| `npm run demo:film` | Runs service verification on Linux and regenerates the `site/cabin-lab` demo assets using FFmpeg. |

Use disposable profiles, synthetic identities and the local lab. Keep real proxy subscriptions, account data and local keys out of examples and screenshots. See [verification](verification.md) and [Linux deployment](headless.md).

## Building Platform Installers

Run `npm run build` before packaging:

```bash
npm run build

# Package for target OS (artifacts output to release/)
npm run package:win    # Windows x64 NSIS installer
npm run package:mac    # macOS .dmg / .zip
npm run package:linux  # Linux .AppImage / .deb
```

## Desktop UI conventions

| Area | Implementation |
| --- | --- |
| Typography and surfaces | Use the `--mc-font-size-*` and Fluent type tokens for page titles (20px), names and body text (14px), and navigation, status and secondary text (13px). Use weight to distinguish names. The title bar, navigation, workspace and cards use solid surfaces. Details drawers can use translucency and backdrop blur. Reduced transparency uses opaque drawers without blur. Forced colors use system surfaces. |
| Palette | Choose Cabin, Pro Blue (`professional`) or Monochrome (`neutral`) in Settings → General → Appearance → Color palette. Cabin keeps its default warm white and teal surfaces. Pro Blue pairs a blue astronaut scene with white or navy surfaces. Its segmented bars show each count as a share of all profiles in the current view. Narrow panes hide the illustration to keep the figures legible. All three palettes support light, dark and system modes. Earlier `blue` and `sage` values still map to `cabin`. |
| Navigation | Keep one left sidebar toggle, Back, Forward and the current section in the title bar. Move the orbital capsule mark and search to the title bar when collapsed. Select groups from a flyout in the rail. Remember the sidebar state separately for regular and narrow windows. Keep the All Profiles label stable across pages. Selecting it clears the group and favorites filters. Back and Forward restore previous filters. |
| Groups | Keep primary navigation fixed while groups scroll independently. Align the right and down chevrons for profile groups and favorite shortcuts. Both start collapsed and remember their own state. Collapsing groups hides all child rows and keeps the current filter and page title. |
| Profile list | Start in **List only**. Make favorite cards optional under **View** and persist the preference. Keep status, proxy exit and AI session distinct. A shared proxy counts profiles. A duplicate IP counts distinct proxies reporting the same exit. At narrow widths, preserve row actions and provide a way to inspect hidden details. |
| AI workbench | Place the toggle at the right edge of the profile toolbar. The open panel sits flush against the window's right edge. Its header replaces the toggle. Click the icon, title or × to close. Keep the left sidebar width unchanged. Show up to four running profiles per page, with assistance and recent activity alongside them. Previews start read-only. Confirm before taking control. Clear sensitive frames and require separate confirmation to restore a concealed preview. |
| Profile import | Have the main process select and parse the file. The renderer submits only the preview ticket, selected row numbers and optional managed proxy IDs. Block selected rows that still require a proxy. Count preview exclusions, unchecked rows and creation failures separately. |
| Materials and spacing | Reuse the [Win11 theme](../src/theme/win11Theme.ts) and [semantic colors](../src/theme/semanticColors.css). Use `--glass-shell`, `--glass-workspace` and `--glass-card` for their respective surfaces. Standard cards use a 14px radius, 16px 18px padding, a 1px `--glass-border` and `--glass-shadow`. Allow one inner surface with `--glass-card-inner` and an 8–10px radius. Use `--glass-pill` for chips. |
| Color and status | Use 24×24px section icons with a 7px radius. Use `getToneStyle` for palette-aware decoration and `getTagStyle` for user tags. Check light, dark and forced-colors modes. Use tinted Fluent badges with text for success, warning, failure and neutral states. |
| Settings and help | Give ordinary settings rows a minimum height of 34px, a label on the left, a control on the right and a 1px `colorNeutralStroke2` divider. Put technical details in [InfoTip](../src/components/common/InfoTip.tsx). Keep advanced settings and connection examples collapsed initially, show a summary and update `aria-expanded` on the toggle. |
| Copy and actions | Give each title or button a single purpose, such as “Health check” or “Import local file”. Put protocol and algorithm details in help text or examples. Avoid slash-separated synonyms. Use a clear primary action and subtle buttons, accessible labeled icon buttons with tooltips, or an overflow menu for secondary actions. Show Save on immediate-effect tabs only when a draft has changes. |
| Layout and input | Show code in a single inner surface with `white-space: pre-wrap`. Verify action columns, dialogs and drawers at narrow widths. Keep keyboard focus visible and support arrows, Home and End on tabs. Use 100–140ms transitions and respect `prefers-reduced-motion`. |

## Contributor Notes

- The application defaults to English (`en-US`) and supports Simplified Chinese (`zh-CN`). All user-facing strings must provide both languages (`useI18n()` in the renderer and `settings.locale` in the main process).
- Before committing or pushing, verify that diffs contain no real proxy URIs/IPs, credentials, local OS usernames, or browser profile data (see [CONTRIBUTING.md](../CONTRIBUTING.md)).
