# Testing & Platform Verification

English · [简体中文](verification_zh.md)

Cabin uses a four-tier verification pyramid covering pure domain rules, offline anti-leak & anti-detection E2E, full Electron UI flows, and live external fingerprint checker audits.

## 1. Four-Layer Verification Suite

On Windows, L2, L3 and L4 run directly via the npm commands below on both local developer machines and GitHub-hosted Windows VMs without creating extra Windows accounts or VMs. Before spawning a fresh profile on Windows, the launcher merges Chromium's two Autofill test switches (`AutofillAiWalletPrivatePasses`, `AutofillAmbientAutofill`) and atomically seeds `Local State` (`os_password_blank = false` plus `os_password_last_changed`) only when no `Local State` file exists yet, preventing blank-password `LogonUserW` probes while preserving device reauthentication and existing browser data. On GitHub-hosted Windows VMs (or elevated local sessions with logon failure and account management auditing enabled), the supervisor also records every browser PID and checks the Windows Security log between starts and at suite completion, blocking remaining starts on any matched `4625` or test-account `4740`. [Chromium issue](https://issues.chromium.org/issues/541310282) · [Chromium 148 cache logic](https://chromium.googlesource.com/chromium/src/+/refs/tags/148.0.7778.215/chrome/browser/password_manager/password_manager_util_win.cc)

| Layer | Command | Scope & Responsibilities |
| :--- | :--- | :--- |
| **L1 Unit and integration tests** | `npm test`, `npm run test:coverage` | Checks domain policies, credential recovery, proxy behavior and protocol contracts. See the current CI results for counts and coverage. |
| **L2 Core Security & Local Anti-Detection E2E** | `npm run test:e2e` | Runs offline with local proxy fixtures. Uses local mock proxies and leak traps across both `fingerprint-chromium` and official Google Chrome: verifies exclusive proxy routing, fail-closed zero direct leaks on disconnect, WebRTC zero-leak, cross-`iframe` prototype anti-hook (`lies=0`), same-session and cross-restart Canvas / Audio / DOMRect determinism, and default Google Search persistence. |
| **L3 Desktop and MCP clients** | `npm run test:ui` | Exercises windows, settings, batch actions and local clients with an isolated data directory. Reports the scenario IDs that passed. |
| **L4 Live External Dual-Engine Audit** | `npm run audit:live -- --proxy="<ProxyName>"` or `--env="<ProfileName>"` | Manual on-demand audit (excluded from offline CI). Passing `--proxy` creates isolated ephemeral profiles to **separately audit the C++ Privacy Kernel (`fingerprint-chromium`) and System Chrome (`system-chrome`)** (`--engine=both\|fingerprint-chromium\|system-chrome`) through a real proxy against third-party fingerprint checkers. |

For a custom data directory, put its absolute path on one UTF-8 line in the checkout's `.tmp/e2e-data-dir.txt`. L2 selects the executable from that directory's kernel manifest and creates test profiles in a temporary directory. Pass `--kernel=<executable>` for a one-run override. Use `npm run test:e2e -- --require-kernel` to fail if the fingerprint kernel cannot be located.

After building, run `npm run test:settings` to verify first-run unified data-folder selection, component setup, download failure recovery, the default safety setting, default point-only directory switching (no copying), non-overwriting switching to an existing Cabin folder, and optional full copy migration with profile/kernel relocation and encrypted token recovery. This test uses temporary directories and simulated downloads without downloading real components or modifying existing user configuration.

## Verification and release requirements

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

## 3. CI & Automated Releases

- **Continuous Integration ([ci.yml](../.github/workflows/ci.yml))**: Every push or pull request targeting `main` runs type checks, linting, verified sing-box preparation, unit and integration tests with V8 coverage, a build and desktop GUI checks on Windows and Linux. Each run reports its coverage in the Actions job summary. macOS is built and architecture-checked in Release; CI does not allocate an additional macOS test runner.
- **Release Pipeline ([release.yml](../.github/workflows/release.yml))**: Pushing a `v*` tag matching `package.json` (`git tag -a v0.19.2 -m "Cabin v0.19.2" && git push origin v0.19.2`) runs pre-release checks, builds Windows (`.exe`), macOS (`.dmg` / `.zip`), and Linux (`.AppImage` / `.deb`) installers in parallel, generates `SHA256SUMS.txt` + SLSA build provenance attestations, and publishes to GitHub Releases.

After the Windows and Linux jobs finish, each platform that passed its build and installed GUI checks is published; a failed platform is omitted. This stage does not wait for macOS. macOS DMG and ZIP packages are added after successful packaging, ARM64 checks of the application and SQLite binaries, and artifact validation. Both the Intel cross-build and ARM64 fallback perform these checks; neither launches a native GUI acceptance job. The release notes explicitly label macOS as build/architecture checked without native runtime acceptance. Publishers serialize their updates to preserve all existing installers and merge `SHA256SUMS.txt`; a retry cannot replace an installer with different bytes. Build success is not evidence that macOS launch, permissions or keychain behavior passed runtime testing. Failed platform jobs remain visible in Actions.

Installer uploads run only in GitHub Actions, never from a local machine. If an older tag's publisher was blocked by another platform, dispatch [Resume verified release](../.github/workflows/resume-release.yml) on the main branch with the tag and original Release run ID. The workflow checks the repository, tag commit, source workflow and pre-release verification, then requires installed GUI acceptance for Windows/Linux and successful packaging, ARM64 verification and artifact upload for macOS. A cancelled historical macOS GUI job does not block an otherwise eligible build. Only eligible, unexpired original Actions artifacts are published. Recovery does not move the tag, build locally, or claim the recovery operation as a new build provenance attestation; its job summary links to the source build.


Starting with 0.19.2, macOS builds use explicit ad-hoc signatures. `node scripts/verify-mac-package.mjs release` verifies signatures, Electron entitlements and version in the application, extracted ZIP and read-only mounted DMG before upload; recovery requires this check too. It runs on the build host without launching the GUI. Ad-hoc signing provides neither Apple developer identity nor notarization; first launch may still require [Apple’s Open Anyway flow](https://support.apple.com/en-us/102445).

## Desktop GUI verification

Run `npm run test:ui -- --desktop-only` against a local build in a desktop session. This group opens the Cabin Electron window with a temporary profile and exercises navigation, keyboard focus, groups, proxy import, settings dialogs and palette persistence. Some scenarios seed data using IPC. The language switch also checks which control is under the pointer and sends mouse press and release events. The full Windows `npm run test:ui` suite also exercises external browser windows and MCP clients.

Pull requests and the main branch run desktop checks on Windows and Ubuntu x64. Ubuntu uses Xvfb, a window manager and a temporary keyring. macOS GUI checks can be run manually in a suitable desktop session but are not a release gate. The [roadmap](../ROADMAP.md) covers server acceptance without a desktop session.

Release jobs open the candidate application on Windows after installing NSIS and on Ubuntu after installing the DEB. Run `node scripts/verify-packaged-gui.mjs <absolute path to the application executable>`. Playwright fills the New Profile form, selects a palette, quits, relaunches and checks both settings. The Linux AppImage receives build coverage only. macOS DMG and ZIP packages receive build and architecture checks without installation or GUI execution.

Local verification on 2026-12-01 passed all 39 checks in the Windows x64 desktop and client suite. The packaged Windows executable passed the create-and-relaunch test. On WSL2 Ubuntu 22.04 x64, native Linux Electron passed 26/26 desktop scenarios under Xvfb with Openbox and a temporary keyring. Cabin extracted from the locally built DEB also passed the create-and-relaunch test. The hosted macOS job and system-wide installation via NSIS or DEB were outside this local run.

## Local client verification

During the Cabin 0.18.2 rename on 2026-12-01, the Windows offline L2 suite ran both system Chrome and fingerprint Chromium (29/29 checks). The Windows desktop and MCP suite passed 39/39 scenarios with isolated test profiles. The external site observations above are from the separate November 30 run. The rename verification ran on Windows.

The Windows UI suite pins MCP SDK 1.32.2, Playwright MCP 0.0.86 and Chrome DevTools MCP 1.14.0. The SDK exercises HTTP and stdio, enumerates five tools and requests a profile summary. Both page clients and standard CDP scripts connect to a profile-specific endpoint and verify humanized keyboard and pointer input shaping on local fixture tabs. See E2E-12 in the current run.

Windows packaging also starts the unpacked stdio entry point with Node and verifies tool discovery. The offline Electron suite uses a temporary SQLite database, settings store and synthetic proxy addresses to exercise legacy reads, encryption on explicit save, storage outages, restore rollback and retry.
