# Testing & Platform Verification

English · [简体中文](verification_zh.md)

Cabin uses five verification layers for domain logic, offline browser security, desktop clients, optional external observations and reproducible business workflows.

## 1. Five verification layers

On Windows, L2, L3 and L4 run directly via the npm commands below on both local developer machines and GitHub-hosted Windows VMs without creating extra Windows accounts or VMs. Before spawning a fresh profile on Windows, the launcher merges Chromium's two Autofill test switches (`AutofillAiWalletPrivatePasses`, `AutofillAmbientAutofill`) and atomically seeds `Local State` (`os_password_blank = false` plus `os_password_last_changed`) only when no `Local State` file exists yet, preventing blank-password `LogonUserW` probes while preserving device reauthentication and existing browser data. On GitHub-hosted Windows VMs (or elevated local sessions with logon failure and account management auditing enabled), the supervisor also records every browser PID and checks the Windows Security log between starts and at suite completion, blocking remaining starts on any matched `4625` or test-account `4740`. [Chromium issue](https://issues.chromium.org/issues/541310282) · [Chromium 148 cache logic](https://chromium.googlesource.com/chromium/src/+/refs/tags/148.0.7778.215/chrome/browser/password_manager/password_manager_util_win.cc)

| Layer | Command | Scope & Responsibilities |
| :--- | :--- | :--- |
| **L1 Unit and integration tests** | `npm test`, `npm run test:coverage` | Checks domain policies, credential recovery, proxy behavior and protocol contracts. See the current CI results for counts and coverage. |
| **L2 Core Security & Local Anti-Detection E2E** | `npm run test:e2e` | Runs offline with local proxy fixtures. Uses local mock proxies and leak traps across both `fingerprint-chromium` and official Google Chrome: verifies exclusive proxy routing, fail-closed zero direct leaks on disconnect, WebRTC zero-leak, cross-`iframe` prototype anti-hook (`lies=0`), same-session and cross-restart Canvas / Audio / DOMRect determinism, and default Google Search persistence. |
| **L3 Desktop and MCP clients** | `npm run test:ui` | Exercises windows, settings, batch actions and local clients with an isolated data directory. Reports the scenario IDs that passed. |
| **L4 Live External Dual-Engine Audit** | `npm run audit:live -- --proxy="<ProxyName>"` or `--env="<ProfileName>"` | Manual on-demand audit (excluded from offline CI). Passing `--proxy` creates isolated ephemeral profiles to **separately audit the C++ Privacy Kernel (`fingerprint-chromium`) and System Chrome (`system-chrome`)** (`--engine=both\|fingerprint-chromium\|system-chrome`) through a real proxy against third-party fingerprint checkers. |
| **L5 Local business workflows** | `npm run test:lab` and `npm run test:service` | Require a working desktop keychain for grants, a sandbox card and interrupted-receipt recovery. Independently verify three synthetic sessions, a read-only retry and restart on headless Linux. |

For a custom data directory, put its absolute path on one UTF-8 line in the checkout's `.tmp/e2e-data-dir.txt`. L2 selects the executable from that directory's kernel manifest and creates test profiles in a temporary directory. Pass `--kernel=<executable>` for a one-run override. Use `npm run test:e2e -- --require-kernel` to fail if the fingerprint kernel cannot be located.

After building, run `npm run test:settings` to verify first-run unified data-folder selection, component setup, download failure recovery, the default safety setting, default point-only directory switching (no copying), non-overwriting switching to an existing Cabin folder, and optional full copy migration with profile/kernel relocation and encrypted token recovery. This test uses temporary directories and simulated downloads without downloading real components or modifying existing user configuration.

### Profile updates and rollback

- `node --test tests/kernelUpdates.test.js tests/kernelUpdateStorage.test.js` checks policy selection, revisions, migration, recycle-bin references, cleanup races, snapshot integrity, startup failure and interrupted rollback with synthetic builds, text files and in-memory SQLite.
- `npm run test:settings` changes the new-profile default in the desktop UI and reuses the data migration fixture to check existing policies, private state and persistence after relocation.
- The preview checks below exercise real launches, storage reuse, busy-profile exclusion and preview update restrictions. Testing a real upgrade requires two admitted builds of the same distribution. A restart or a switch to another provider cannot establish data compatibility between releases.

### Verifying a specific browser build

Use the complete ID when a provider has multiple builds, for example `npm run test:e2e -- --no-build --preview=camouwolf-158.0.8127.36-2-win32-x64`. With the verified cache in place, `npm run test:settings -- --reuse-preview=camouwolf` exercises the new profile, details and multi-select policy controls without extracting another archive or starting a browser.

For an authorized live check, `npm run audit:live -- --kernel-id=<build-id> --proxy="<authorized proxy name>"` requires the same closed preview fixture already bound to that build, with no pending upgrade. It verifies the package and requires proxy support and Guarded CDP. It rejects named user profiles, multiple proxies and direct CDP. Live sites can write site data to this fixture. Report live and simulated results separately.

After building, use `npm run test:settings -- --browser-archive="<absolute path to catalog archive>"` with the original upstream file name. The test substitutes the OS file picker and exercises import, default preservation, selection in profile details, patch and attestation links and removal protection. It adds a file to the disposable installation, checks detection through the Verify files button and reinstalls the same version while preserving the old directory and profile pin. It does not launch the imported build. For Camoucat, the test also enables a global proxy in the fixture, checks that profile creation is disabled and verifies that the proxy remains configured. Windows L2 also clears the disposable default and launches two independently pinned profiles.

For a desktop preview, build first and use `npm run test:e2e -- --no-build --preview-archive="<absolute path to catalog ZIP>"`. Use the supervised entry point on Windows. Import each original Windows x64 archive once. Repeat with `npm run test:e2e -- --no-build --preview=camouwolf` or `--preview=camoucat`. Both providers share one Cabin test environment with separate native data directories. Reuse rechecks the installed tree and any supplied ZIP. The test starts the browser twice and checks language, time zone, CPU count and a per-run storage value on a local page. Camouwolf uses a mock HTTP proxy. The target stays reachable when the proxy stops. The navigation must fail with zero direct requests. Camoucat rejects manual and global proxies and CDP requests before spawning. Its desktop session runs over a private pipe without a proxy. Without a configured drive, preview packages and the test environment persist in `.tmp/browser-tests` under the project.

For candidate evaluation, first check the original archive name, size, SHA-256 and provenance against the [catalog](../electron/domain/kernelManifest.json). Extract into an isolated directory. Set `ARCHIVE` to the original archive and `ENTRY` to the extracted executable. The package verifier uses a configured GitHub CLI to check candidate provenance and verifies extracted files without executing them. Specify the target OS and architecture explicitly for cross-platform checks. Legacy version 148 reports unavailable provenance.

```sh
node scripts/verify-kernel-package.mjs --platform linux --arch x64 --archive "$ARCHIVE" --executable "$ENTRY"
node scripts/verify-linux-kernel.mjs --provider camouwolf --root "$WOLF_ROOT" --inspect-dns
node scripts/verify-linux-kernel.mjs --provider camoucat --root "$CAT_ROOT" --inspect-dns
node scripts/verify-linux-kernel.mjs --provider camoucat --root "$CAT_ROOT" --inspect-dns --bidi
```

The last three commands require native Linux x64 with unprivileged user namespaces, Node.js 22 or later, project dependencies, Bubblewrap, util-linux and iproute2. Run as an ordinary user. Each root is the directory containing the corresponding executable. Browsers run with loopback-only networking and no inherited capabilities. Isolation failures abort the test. The optional DNS receiver runs inside the disposable network namespace.

Add `--desktop` to the Camoucat command to check persistence across two launches of the desktop pipe driver in the direct phase. The proxy phase still uses the experimental driver. Run `--bidi` separately.

Add `--guarded` to the Camouwolf command for a separate check of the real Guarded CDP relay in the same isolated network. It must reject unauthorized and concurrent connections, block incognito contexts, support frame input, restore the same tab after handoff and revoke access on a simulated proxy failure notification.

The runner tests page operations, a direct control, a mock proxy and proxy shutdown. `--inspect-dns` counts local queries by category. Without it, only kernel UDP counters are checked for this part. Camoucat currently fails with an unmapped hostname. Run again with `--map-hostname` for comparison. Keep both results. The latter changes only the sandbox hosts file. See the [test matrix in Chinese](kernel-evaluation_zh.md#linux-断网实验).

## Verification and release requirements

### Local Windows browser tests

To select a local test drive, write a drive letter such as `E:` in the ignored `.cabin-test-drive.local` at the project root. Windows supervision places temporary files in `E:\CabinBrowserTests\session` and keeps the shared profile and verified installs in the adjacent `preview-win32-x64` directory. An unavailable drive, redirected directory, leftover session or insufficient free space stops the run. Archive tests require 12 GiB free and other tests require 2 GiB. The parent removes the session after the worker exits. First-run, isolation and tamper-repair tests still use separate supervised temporary data.

Run `npm run test:probe -- --slot=1 --repeat=2` to verify real Chrome interaction twice. Diagnostics reuse `slot-1` and `slot-2` under the test drive’s `CabinBrowserTests\probes` directory or the default `~/.cache/cabin-browser-tests/<platform>/`. With `--repeat` each iteration opens and closes an isolated context in the same process and slot. The browser closes after the last iteration. Use supervised L2 tests for clean-profile coverage. Keep personal data out of the test directories.

Without Security log access the supervisor checks account status before the suite, before and after each launch and at completion. A locked account, a nonzero bad-password count or an unavailable status stops browser testing. Inspect status with `powershell.exe -NoProfile -File scripts/windows-browser-audit.ps1 -Mode Account`. Sampling cannot establish the source of a failure or certify zero security events.

In a trusted Codex project, use `/hooks` to review the `PreToolUse` command in `.codex/hooks.json` and its script `scripts/guard-browser-command.mjs` before enabling it. It checks common launch commands and directly invoked project scripts. Other terminals, external processes and dynamically constructed commands can fall outside its coverage.

- Run `npm run ci` for ordinary code changes. It prepares the test sing-box binary, runs lint, type checking and L1, and builds the application. Isolate offline tests with `SKIP_DOTENV=true`, `DOTENV_CONFIG_PATH=/dev/null`, temporary user directories and synthetic settings.
- Add L2 for proxy, kernel, CDP, fingerprint or launch changes. Add L3 for core UI, dialog and state changes. For dual-engine acceptance, pass `--require-kernel` and verify that the report includes actual checks for both engines. Label a system-Chrome-only run accordingly.
- Run L4 over a real managed proxy for kernel or sing-box upgrades, changes to WebRTC, language, timezone or fingerprint policies, or full release acceptance. Use `npm run audit:live -- --auto-proxies=1 --engine=both` to test two temporary profiles through the same available proxy. Record observations, load failures and `CAPTCHA/Challenge` per engine and site. Stop checking a site when challenged. A page with no reported metrics is inconclusive. Omit actual proxy names, exit addresses, credentials and profile identifiers from reports.
- Before tagging a release, check both READMEs and the relevant docs. After the final code, version or documentation edit, rerun base CI, L2, L3 and applicable L4. Record each result and tag only after the applicable gates pass. List challenges separately from passes. Review the outgoing history before pushing. After pushing a tag, check CI, Windows, macOS and Linux builds, and the assets on the GitHub Release.

## 2. Live dual-engine observations

On 2026-11-30, the 5-tool MCP control plane launched two temporary profiles simultaneously on Windows through one managed TUIC proxy (`America/Los_Angeles`). The table lists the metrics observed on each page during that run.

| Site | C++ fingerprint kernel 148.0.7778.215 | System Chrome 158.0.8127.37 |
| --- | --- | --- |
| CreepJS | 0 Lies, 0 Trash, Headless 0%, Stealth 0% | 0 Lies, 0 Trash, Headless 0%, Stealth 0% |
| BrowserScan | Authenticity 100%, Bot: NoDetection, WebRTC disabled | Authenticity 100%, Bot: NoDetection, WebRTC disabled |
| BrowserLeaks WebRTC | Site reported No Leak | Site reported No Leak |
| PixelScan | Site reported inconsistent (`masking=detected, automation=none, proxy=none`) | Site reported consistent (`masking=none, automation=none, proxy=none`) |

The table records eight observations on Windows with one proxy. The masking result is specific to PixelScan and these two browser builds. Other sites report different metrics. Record challenges separately and repeat the checks for other OS versions, proxies and browser builds.

## Signed browser catalog

Run `node --test tests/browserCatalog.test.js tests/kernelUpdates.test.js` for offline signature, admission, replay, revocation, expiry and profile recovery checks. The bundled production roots must reject the synthetic test certificates. Run `npm run catalog -- check` for local review records and `npm run catalog -- audit --bundled` for public upstream evidence. The latter checks metadata and provenance without fetching complete archives. Use the [publication guide](browser-catalog_zh.md) for supervised runtime tests and verification after a real publication.

## 3. CI & Automated Releases

- **Continuous Integration ([ci.yml](../.github/workflows/ci.yml))**: Every push or pull request targeting `main` runs type checks, linting, verified sing-box preparation, unit and integration tests with V8 coverage, a build and desktop GUI checks on Windows and Linux. Each run reports its coverage in the Actions job summary. macOS is built and architecture-checked in Release; CI does not allocate an additional macOS test runner.
- **Release Pipeline ([release.yml](../.github/workflows/release.yml))**: Pushing a `v*` tag matching `package.json` (`git tag -a v0.19.2 -m "Cabin v0.19.2" && git push origin v0.19.2`) runs pre-release checks, builds Windows (`.exe`), macOS (`.dmg` / `.zip`), and Linux (`.AppImage` / `.deb`) installers in parallel, generates `SHA256SUMS.txt` + SLSA build provenance attestations, and publishes to GitHub Releases.

After the Windows and Linux jobs finish, each platform that passed its build and installed GUI checks is published; a failed platform is omitted. This stage does not wait for macOS. macOS DMG and ZIP packages are added after successful packaging, ARM64 checks of the application and SQLite binaries, and artifact validation. Both the Intel cross-build and ARM64 fallback perform these checks; neither launches a native GUI acceptance job. The release notes explicitly label macOS as build/architecture checked without native runtime acceptance. Publishers serialize their updates to preserve all existing installers and merge `SHA256SUMS.txt`; a retry cannot replace an installer with different bytes. Build success is not evidence that macOS launch, permissions or keychain behavior passed runtime testing. Failed platform jobs remain visible in Actions.

Installer uploads run only in GitHub Actions, never from a local machine. If an older tag's publisher was blocked by another platform, dispatch [Resume verified release](../.github/workflows/resume-release.yml) on the main branch with the tag and original Release run ID. The workflow checks the repository, tag commit, source workflow and pre-release verification, then requires installed GUI acceptance for Windows/Linux and successful packaging, ARM64 verification and artifact upload for macOS. A cancelled historical macOS GUI job does not block an otherwise eligible build. Only eligible, unexpired original Actions artifacts are published. Recovery does not move the tag, build locally, or claim the recovery operation as a new build provenance attestation; its job summary links to the source build.


Starting with 0.19.2, macOS builds use explicit ad-hoc signatures. `node scripts/verify-mac-package.mjs release` verifies signatures, Electron entitlements and version in the application, extracted ZIP and read-only mounted DMG before upload; recovery requires this check too. It runs on the build host without launching the GUI. Ad-hoc signing provides neither Apple developer identity nor notarization; first launch may still require [Apple’s Open Anyway flow](https://support.apple.com/en-us/102445).

## v0.23 candidate verification

Run `npm run ci`, `npm run test:settings`, `npm run test:e2e -- --require-kernel --no-build` and `npm run test:lab` sequentially. The lab includes the full desktop suite and requires `LAB-01` with a working keychain. A secure refusal on a host without a keychain does not count as a lab pass.

| Scenario | Observable outcome |
| --- | --- |
| `LAB-01` | Scoped grants, five approved fields, client isolation, a simulated payment, a lost response, a single submission and revocation. Test DOM replacement, unlocking, declining, MCP and CLI fill requests, separate names, five expiry layouts, optional saved or one-time codes, and individual billing fields. `test:lab` also opts a temporary standard Chrome profile into inline suggestions and verifies no write before confirmation. |
| `npm run test:frames` | One supervised Chrome launch in fixed `slot-1` with intercepted synthetic HTTPS fixtures and a temporary MCP server. Covers the Skill pipe, desktop pairing, profile-scoped Playwright connection, CLI and MCP mode queries, rejection of mismatches, whole-form and focused fills, and automatic handback. Also covers nested and sibling payment frames, React formatting, focus changes, position suggestions, manual selection, desktop confirmation UI (simulated IPC), interrupted writes, guarded CDP suspension and recovery, and redacted audit data. After building use `npm run test:frames -- --built` to exercise the compiled main-process code. No real checkout. |
| `ACCESS-01` | CLI checks, project binding and a Playwright connection with a synthetic client label. Disconnect leaves the browser open. |
| `ACCESS-02` | Desktop checks that Get started offers the key-free Skill install command and Advanced previews masked JavaScript and two parseable client JSON configurations. The test leaves the token hidden and the clipboard untouched. |
| `UX-09` | A clean install uses Cabin and **List only**. Star a profile, enable **Cards and list**, then reload and check view, favorite and shortcut preferences. Check that Cabin, Pro Blue and Monochrome persist across reloads and render in light and dark modes. |
| `E2E-15` | Check the title bar, Back and Forward keyboard order, sidebar collapse and expansion, status bar and logs. The Cabin mark and search move together between the sidebar and title bar. |
| `WORKSPACE-01` | Search by keyboard and button, reach the Chrome profile folder picker, inspect disk usage and reject an insecure subscription URL. This covers the Chrome migration entry point. Table imports have separate checks below. |
| `E2E-21` | `npm run test:tray` checks zero windows on silent startup, wake, renderer disposal, continued MCP tool discovery and a second wake. |
| Standalone | Run `npm run build:service` then `npm run test:service` on Linux. See [deployment and benchmarks](headless.md). |

Use `npm run demo:lab` to start the interactive fixtures. With FFmpeg installed on Linux, `npm run demo:film` rebuilds the 60-second replay from test captures and command summaries. The demo uses only synthetic workspaces. See the [candidate test record](v0.20-0.23_zh.md).

## Workbench and profile import

After `npm run build` or `npm run ci`, run the supervised probe separately from other browser suites.

```bash
npm run test:probe -- --slot=1 --repeat=2 --preview --workbench-ui --screenshots
```

Both runs share one browser process and the fixed `slot-1` directory. Each run opens a fresh isolated context and closes it after the checks. The browser closes after the final run. The four preview tiles use synthetic profile data.

On a Windows desktop, wait for that run to finish and use `npm run test:probe -- --slot=1 --repeat=1 --preview-minimized`. This reuses the supervised slot with a native minimized window and a disposable context. When Chrome reports tab selection, a blank tab is opened in the background of the same window. The probe changes a local page's color, decodes the center pixels in both views and checks that the window stays minimized with no takeover or disconnect request. It then checks navigation, restore, re-minimization and concealment. A restored window can stay covered, reported as `document=hidden` and `preview=background`. Only the diagnostic window changes state.

`--workbench-ui --screenshots` also saves `workspace-background.png`, `workspace-background-viewer.png` and `workspace-professional-background.png` to check the timestamp and disabled control button on synthetic frames. Run `node --test tests/livePreview.test.js tests/liveWorkbench.test.js` for tab changes during capture, ambiguous URLs, late replies, restored visibility, renderer backpressure and private holds. Run `npm run test:ui -- --desktop-only --workbench-only` separately to verify the Electron bridge, workbench toggle and empty state before creating any profiles.

Add `--hidpi` to check the UI at 200% scaling in the same test profile. The 1920 × 1080 Pro Blue workspace and dock layouts then produce 3840 × 2160 PNGs. The probe checks the overview ratios before and after selecting a group, toolbar alignment, and number visibility in forced colors.

**AI cursor checks** run serially with synthetic content and the same diagnostic slot.

- `node --test tests/aiCursor.test.js tests/cursorMotion.test.js` covers target isolation, disconnects, private states and interpolation with simulated 60, 90, 120, 144, 165 and 240 Hz clocks.
- The `--preview` probe above exercises real Guarded CDP movement, press, release and scroll. The `--workbench-ui --screenshots` probe saves `workspace-cursor-tiles.png` and `workspace-cursor-viewer.png`.
- On a Windows desktop run `npm run test:probe -- --slot=1 --repeat=1 --preview-minimized --cursor-window`. The probe briefly raises the fixture matched by process ID and window bounds. It switches between two tabs, verifies that the old cursor is hidden, switches back, maximizes, restores and minimizes the window again.
- After `npm run build`, run `npm run test:probe -- --slot=1 --repeat=1 --cursor-desktop` to check the isolated Cabin desktop over that browser with the workbench closed and open. This checks window order, arrow pixels in the test overlay only, preview delivery and disconnect cleanup. For legacy coverage, add `--legacy-fixture=directory` pointing to an unpacked Windows Chromium 148.0.7778.215 build under the project's `.tmp`. The entire build must match the bundled catalog.
- Run `npm run test:settings -- --cursor` to test the overlay on the isolated Windows Electron fixture. It checks native click-through, z-order, placement, idle fade and settings. The two-second timing sample measures display callbacks independently of browser video throughput.

| Check | What it exercises | Boundary |
| --- | --- | --- |
| [Live preview](../scripts/verify-live-workbench.mjs) · `--preview` | Real Chrome on a local test page. Check JPEG updates, read-only input rejection, clicks, text, Backspace and scrolling. Takeover disconnects a real Guarded CDP test client. Both routes reject new connections with 409 until release, then the original profile accepts reconnection. Switch tabs to invalidate old input. Block frames during a protected write and require manual resume. | The test simulates proxy loss. It does not start four browsers, use an external proxy or enter card data. |
| [Renderer](../scripts/verify-workbench-ui.mjs) · `--workbench-ui` | Load `dist/renderer` with synthetic profiles, frames and desktop IPC. Check navigation labels, group collapse, the dock's right edge and sidebar persistence at 1340 × 820. Verify keyboard toggling and focus return at 1024 × 720. Show four previews, hide one during card review, check the layout at 1200 × 768, take and release control, then pause preview. In the import dialog, assign a managed proxy and verify the submitted row numbers and proxy ID exclude the duplicate. | The probe does not open Electron, invoke the native picker or write profiles. `--screenshots` saves synthetic UI captures under `.tmp/ui-screenshots/workspace-*.png`. |

Review the list screenshots for status, AI clients and proxy exits. Distinguish profiles sharing one proxy from different proxies with the same detected exit IP. Check that actions remain accessible with the workbench open.

The two quality checks measure different stages. Neither measures end-to-end performance on a live website.

- `--preview` uses an animated local page in the fixed slot and a simulated 3440 × 1440 display at 125% scaling. Check the JPEG headers from Chrome for proportional tile downscaling and full-size read-only frames. Report the receive rate and average frame size.
- `--workbench-ui` uses synthetic IPC. Check that ultrawide and narrow pages fill equal tiles and that the viewer keeps the entire image. Send 36 frames and count completed decodes and images still available at the next animation frame. Verify clicks in blank margins are ignored, then test clicks and scrolling after panning at actual size. Compare `workspace-mixed.png`, `workspace-viewer.png` and `workspace-pixels.png`.

Run `node --test tests/profileImport.test.js tests/profileImportIpc.test.js` for the parser and main-process handlers. These tests use temporary files, a simulated picker and in-memory profile services. Cover UTF-8 CSV, TSV and JSON, including AdsPower and BitBrowser mappings, the 4 MiB and 500-row limits, exclusion of sensitive columns, duplicate names, unavailable proxies, partial failures and single-use previews that expire after ten minutes.

For a desktop spot check, use the CSV template with synthetic rows in an isolated test workspace. Verify the native picker and cancellation. Check that a selected row requiring a proxy cannot be imported unbound. A row that needs no binding uses the global network default when left unassigned. Compare created profiles with the preview exclusions, unchecked rows and any failures. Preview the file again before retrying failed rows.

## Desktop GUI verification

`VAULT-01` checks the AI fill mode selector and its persistence after locking and unlocking. It also exercises creation, masked lists, field reveal, editing, locking, deletion, reload and a compact dark window in a temporary profile. Linux without a supported keyring checks secure refusal only. The full suite adds `VAULT-02` for MCP and REST handoff status, desktop acknowledgements, declines and idle discovery on a running local profile. Ordinary waits do not trigger a prompt. An explicit `blocked` request keeps the profile open. Run `npm run test:settings` to verify vault migration and unlock after restart. These tests do not create external accounts.

Run `npm run test:ui -- --desktop-only` against a local build in a desktop session. This group opens the Cabin Electron window with a temporary profile and exercises navigation, keyboard focus, groups, proxy import, settings dialogs and palette persistence. Some scenarios seed data using IPC. The language switch also checks which control is under the pointer and sends mouse press and release events. The full Windows `npm run test:ui` suite also exercises external browser windows and MCP clients.

`WORKBENCH-01` checks the toggle, in-memory JPEG decoding and the desktop IPC response for a stopped profile without starting external Chrome. The probes above cover the multi-window layout and live single-profile takeover separately.

Pull requests and the main branch run desktop checks on Windows and Ubuntu x64. Ubuntu uses Xvfb, a window manager and a temporary keyring. macOS GUI checks can be run manually in a suitable desktop session but are not a release gate. See [headless Linux](headless.md) for service checks without a desktop session.

Release jobs open the candidate application on Windows after installing NSIS and on Ubuntu after installing the DEB. Run `node scripts/verify-packaged-gui.mjs <absolute path to the application executable>`. Playwright fills the New Profile form, selects a palette, quits, relaunches and checks both settings. The Linux AppImage receives build coverage only. macOS DMG and ZIP packages receive build and architecture checks without installation or GUI execution.

Local verification on 2026-12-01 passed all 39 checks in the Windows x64 desktop and client suite. The packaged Windows executable passed the create-and-relaunch test. On WSL2 Ubuntu 22.04 x64, native Linux Electron passed 26/26 desktop scenarios under Xvfb with Openbox and a temporary keyring. Cabin extracted from the locally built DEB also passed the create-and-relaunch test. The hosted macOS job and system-wide installation via NSIS or DEB were outside this local run.

## Local client verification

During the Cabin 0.18.2 rename on 2026-12-01, the Windows offline L2 suite ran both system Chrome and fingerprint Chromium (29/29 checks). The Windows desktop and MCP suite passed 39/39 scenarios with isolated test profiles. The external site observations above are from the separate November 30 run. The rename verification ran on Windows.

The Windows UI suite pins MCP SDK 1.32.2, Playwright MCP 0.0.86 and Chrome DevTools MCP 1.14.0. The SDK exercises HTTP and stdio, enumerates five tools and requests a profile summary. Both page clients and standard CDP scripts connect to a profile-specific endpoint and verify humanized keyboard and pointer input shaping on local fixture tabs. See E2E-12 in the current run.

Windows packaging also starts the unpacked stdio entry point with Node and verifies tool discovery. The offline Electron suite uses a temporary SQLite database, settings store and synthetic proxy addresses to exercise legacy reads, encryption on explicit save, storage outages, restore rollback and retry.
