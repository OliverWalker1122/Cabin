# Cabin Roadmap

English · [简体中文](ROADMAP_ZH.md)

Cabin keeps persistent browser profiles available to their owner and trusted local AI clients. Each identity has a separate session, network selection and approvals. Users can take over at any point.

## v0.20 through v0.23 candidate

[Quickstart](docs/quickstart.md) · [Demo](site/cabin-lab.mp4) · [Verification](docs/verification.md)

| Milestone | Available in this checkout | Limits and next evidence |
| --- | --- | --- |
| v0.20 Vault | [Local vault](docs/vault.md), optional security code storage, scoped contact grants, whole-form and focused fills | Eligible nested payment frames and split fields are supported. Tests use synthetic cards. Live-site compatibility needs separate evidence. Bitwarden and 1Password have reserved interfaces. |
| v0.21 Agent access | [Skill](skills/cabin/SKILL.md), desktop pairing, local CLI, page actions, project binding, idle pools and session controls with [context-first assistance](docs/product.md#ai-first-product-principles) | Measure the three-minute onboarding goal with new users. The OS account is the trust boundary. Clients declare their own labels. |
| v0.22 Everyday profiles | First profile setup, command search, health, shortcuts, group launch, disk summary, proxy subscriptions and batch checks | Chrome import copies eligible bookmarks and selected display preferences. Sign in again. More browser builds need testing. |
| v0.23 Background service | Silent startup, renderer disposal, a [standalone Linux service](docs/headless.md) and a three-profile benchmark | The service has a dedicated registry with direct system Chrome profiles. Clean servers, managed routing and release artifacts need independent verification. |

## Next acceptance goals

### 1. Help a first-time user open a profile manually with their own proxy

- [ ] Guide the user through creating or importing a proxy, checking its exit, choosing a browser, creating the profile and opening it. Start with required fields and recommended values. Show how to retry a failed step and explain the cause.
- [ ] Let the user check the exit region, timezone, language and permitted geolocation inside the profile. Distinguish configured values from page observations. Surface manual overrides, unchecked fields and conflicts, with a way to correct and recheck them.
- [ ] Sign in to a synthetic test site with two different roles in separate profiles. Close and reopen each profile and verify the roles persist. Interrupt a bound proxy before launch and during the session. Compare browser, client and test server observations to confirm that access stops without a direct fallback.

### 2. Import an existing profile safely and reconnect the user's script

- [ ] Offer a read-only preview for Chromium profiles on the published compatibility list. Copy the selected data to a new isolated directory after confirmation. Detect an active source profile, incompatible browser versions and OS-bound credentials. Preview transferable items and accounts that may need a fresh sign-in. Allow retry after failure.
- [ ] Use synthetic profiles to test bookmarks, cookies, site storage and sign-in state separately. Compare results before and after import and verify the source directory stays intact. Report skipped or unrecoverable items, their causes and the available next steps.
- [ ] Provide minimal examples for external CDP and Playwright clients covering endpoint discovery, attaching and reuse of the existing context. Demonstrate both a script that already attaches to a browser and the changes needed for a script that launches its own browser or creates a new context.
- [ ] Run a read-only task on two imported accounts and report results per account. Test concurrent tasks across idle profiles, a lost proxy, and autonomous error inspection via diagnostics.

### 3. Run the same task on Linux without a desktop

- [x] Start an authenticated loopback service, create standalone profiles and check status and shutdown from the terminal.
- [ ] Install from scratch on a clean Linux host without a desktop. Record the browser build, architecture, system dependencies and display backend. Identify native headless runs and runs that require a virtual display separately.
- [x] Use CLI, MCP and CDP with three distinct synthetic sessions at one report URL. Verify restart persistence and one read-only recovery.
- [ ] Exercise concurrent client contention, unexpected host shutdown and loss of a managed route on a dedicated Linux host.

## Evidence for each platform

For each release, link the installers to the source revision, SHA-256 checksums, available build provenance and test results. Use synthetic accounts and test proxies in published reproductions and redact exported reports. Explain what stays on the user's machine and who receives data when external AI or network diagnostics are enabled.

| Test environment | User journey and evidence |
| --- | --- |
| Windows desktop | Start from a released installer and verify guided setup, two persistent profiles, profile import, a standard script connection and failure recovery. |
| macOS desktop | Record first launch, permissions and system keychain behavior for each shipped architecture. Run the same desktop tasks. |
| Linux desktop | Record distribution, architecture and display session. Run the same desktop tasks from a packaged installation. |
| Linux without a desktop | Exercise the third user journey on a separate clean server. Record restart, disconnection and process cleanup results. |

Report passed, failed and untested outcomes by platform, architecture, browser build and version, automation client and scenario. Track build and packaging results separately. Report both Chromium builds as tested only when both actually launched and completed the task.

## Later candidates

- [ ] **Cross-device synchronization safeguards.** Evaluate concurrent writes on asynchronous WebDAV or Syncthing folders. Test conflict detection and recovery under network loss and delayed synchronization before defining supported workflows.
- [ ] **First-use profile preparation.** Retain user-selected site preparation as a candidate. Prioritize checking reachability, the active account and any steps that require manual sign-in. Let the user review results and stop the task.
