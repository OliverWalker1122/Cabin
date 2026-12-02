# Cabin Roadmap

English · [简体中文](ROADMAP_ZH.md)

Cabin serves people who keep several AI service accounts separate and operators who manage TikTok accounts or online stores. Each account gets a persistent browser profile. Users can work in it manually or choose which profile an AI uses for a task.

## Where the three user journeys stand

| User journey | Available today | Work ahead |
| --- | --- | --- |
| Start using a profile manually | The desktop app offers first-profile onboarding, proxy import and exit checks, profile creation, regional settings and pre-launch checks. Each profile can use system Chrome or the customized fingerprint-chromium build. Both are based on Chromium. | Connect proxy setup to the first browser launch in one flow. Show page-observed values, conflicts and how to fix them together. |
| Bring an existing profile and script | Running profiles accept JSON or Netscape cookies. Encrypted backups cover settings, proxies, profile metadata and seeds. Existing CDP clients can attach to a profile-specific endpoint. Playwright can reuse the existing browser context. | Add an import path for browser data from external Chromium profiles. Publish compatibility by data type, browser version and how the script starts its browser. |
| Run on a server | Linux desktop packages, local REST/MCP, Guarded CDP and desktop tray mode are available. | Demonstrate installation, initial configuration, task execution, restart recovery and uninstall on a Linux host without a desktop. Publish reproducible results. |

See the [changelog](CHANGELOG.md) for shipped features and the [verification records](docs/verification.md) for existing scenarios, versions and external observations.

## Delivery order and acceptance criteria

### 1. Help a first-time user open a profile manually with their own proxy

- [ ] Guide the user through creating or importing a proxy, checking its exit, choosing a browser, creating the profile and opening it. Start with required fields and recommended values. Show how to retry a failed step and explain the cause.
- [ ] Let the user check the exit region, timezone, language and permitted geolocation inside the profile. Distinguish configured values from page observations. Surface manual overrides, unchecked fields and conflicts, with a way to correct and recheck them.
- [ ] Sign in to a synthetic test site with two different roles in separate profiles. Close and reopen each profile and verify the roles persist. Interrupt a bound proxy before launch and during the session. Compare browser, client and test server observations to confirm that access stops without a direct fallback.

### 2. Import an existing profile safely and reconnect the user's script

- [ ] Offer a read-only preview for Chromium profiles on the published compatibility list. Copy the selected data to a new isolated directory after confirmation. Detect an active source profile, incompatible browser versions and OS-bound credentials. Preview transferable items and accounts that may need a fresh sign-in. Allow retry after failure.
- [ ] Use synthetic profiles to test bookmarks, cookies, site storage and sign-in state separately. Compare results before and after import and verify the source directory stays intact. Report skipped or unrecoverable items, their causes and the available next steps.
- [ ] Provide minimal examples for external CDP and Playwright clients covering endpoint discovery, attaching and reuse of the existing context. Demonstrate both a script that already attaches to a browser and the changes needed for a script that launches its own browser or creates a new context.
- [ ] Run a read-only task on two imported accounts and report results per account. Test competing tasks on one profile, a lost proxy and a challenge requiring a person. Pause and hand off when a human verification challenge appears.

### 3. Run the same task on Linux without a desktop

- [ ] Provide noninteractive installation, initialization and service management. Support profile setup, service start, status and shutdown from a terminal. Keep automation opt-in and bound to loopback when enabled.
- [ ] Install from scratch on a clean Linux host without a desktop. Record the browser build, architecture, system dependencies and display backend. Identify native headless runs and runs that require a virtual display separately.
- [ ] Start a chosen profile locally over REST or MCP and complete the test-site task over CDP. Verify profile reuse after restarting, conflict reporting on concurrent access and session termination without a direct connection when the bound proxy fails. Record process cleanup after shutdown and the path for human handoff.

## Evidence for each platform

For each release, link the installers to the source revision, SHA-256 checksums, available build provenance and test results. Use synthetic accounts and test proxies in published reproductions and redact exported reports. Explain what stays on the user's machine and who receives data when external AI or network diagnostics are enabled.

| Test environment | User journey and evidence |
| --- | --- |
| Windows desktop | Start from a released installer and verify guided setup, two persistent profiles, profile import, a standard script connection and failure recovery. |
| macOS desktop | Record first launch, permissions and system keychain behavior for each shipped architecture. Run the same desktop tasks. |
| Linux desktop | Record distribution, architecture and display session. Run the same desktop tasks from a packaged installation. |
| Linux without a desktop | Exercise the third user journey on a separate clean server. Record restart, disconnection and process cleanup results. |

Report passed, failed, untested and human handoff outcomes by platform, architecture, browser build and version, automation client and scenario. Track build and packaging results separately. Report both Chromium builds as tested only when both actually launched and completed the task.

## Later candidates

- [ ] **Cross-device synchronization safeguards.** Evaluate concurrent writes on asynchronous WebDAV or Syncthing folders. Test conflict detection and recovery under network loss and delayed synchronization before defining supported workflows.
- [ ] **First-use profile preparation.** Retain user-selected site preparation as a candidate. Prioritize checking reachability, the active account and any steps that require manual sign-in. Let the user review results and stop the task.
