# Cabin product direction

[简体中文](product_zh.md) · [Product roadmap](../ROADMAP.md)

Cabin is an open-source, local-first browser profile manager. Users keep their profiles, sign-ins and approvals while choosing their browser, network and local agent. Changing clients does not require rebuilding a workspace.

## AI-first product principles

**The agent runs the task. Cabin preserves the browser session and enforces access decisions.** Choosing a profile identifies the account and session. The task determines where to get the information it needs.

| Situation | What the agent does | When the owner is needed |
| --- | --- | --- |
| The task supplies contacts or the account already has a usable payment method | Use the requested source within the existing authorization and keep completed work | A form appearing on screen requires no prompt by itself |
| An authorized tool handles verification codes | Let that tool complete the step for this account and continue from its result | The site requires personal action or the existing workflow cannot finish |
| Required contact or card details have no known source | Consider a Cabin fill, or request a Vault fill when explicitly asked | Participating sites can use valid grants for approved contact fields. Desktop-reviewed fills and real cards require confirmation for this request |
| The task is blocked | Preserve the original profile, page and results. Explain just the outstanding step | Resume in the same profile after the owner intervenes |

For example, a project supplies a billing address and an authorized email tool handles verification. Only the card is missing. The agent can complete the first two steps and consider a Cabin request for the card. An existing payment method may already cover that step. **Filling a form, authorizing submission and receiving a site response are separate events.**

These are [Skill](../skills/cabin/SKILL.md) instructions for the agent. Cabin does not request a fill just because a field appears or provide its own email or SMS code retrieval service. See the [access architecture](architecture.md#5-local-automation-and-guarded-cdp) and [Vault guide](vault.md).

## Who we build for

| User | Outcome |
| --- | --- |
| Pi, Codex, Claude Code and browser script users | Issue a request from a familiar client. Pin a project profile, request permitted fields and take over the window when needed. |
| Someone using several AI accounts | Give personal and work accounts identifiable profiles, reopen the right session tomorrow, and see which one needs a fresh sign-in. |
| TikTok, social media and store operators | See which client or shop is active and which proxy is bound to it. Keep results attributable to the right account when delegating work to AI. |
| Self-hosting developers | Run independent direct Chrome profiles on Linux without a desktop and verify multi-profile workflows with [CLI and MCP](headless.md). |

Consider an operator asking an AI client to summarize pending orders from shops A and B. The operator selects two profiles. The client reads each shop in its own session and labels the results by shop. If B requires re-authentication, the run should clearly report that B's session expired while still returning the result for A, leaving the next step to the connected client. This is a design and acceptance scenario. The connected client implements the shop-specific steps.

The [one-minute demo](../site/cabin-lab.mp4) uses three local synthetic workspaces. Each visits the same URL and receives its own report. Only one needs a retry. Follow the [quickstart](quickstart.md) to reproduce it.

## Why an operator would choose Cabin

| Advantage | What exists | What someone can check |
| --- | --- | --- |
| Open source and local storage | The app is open source under `AGPL-3.0-only` (with commercial dual-licensing available). It stores profiles locally and the user enables external automation. Optional components have their own sources and licenses. | Match a download to its source revision, checksum and available build attestation. Review what page data an external AI client receives before connecting it. [Security policy](../SECURITY.md) |
| Account isolation that survives repeated use | Each profile has its own browser data directory. Bound proxies restrict direct fallback. Concurrent sessions are coordinated transparently under the hood. | Save different state for two accounts on a test page, restart and check both. Disconnect a test proxy and observe the client and receiving endpoint. Read results by OS, browser version and scenario in [verification](verification.md). |
| The same profile for manual work and AI | The desktop offers a Skill and local grants. Existing scripts can keep using REST, MCP and Guarded CDP. | Verify the original session and account. Disconnect the client and check that the browser stays open. [Architecture](architecture.md) |

Operators can choose system Chrome or fingerprint Chromium. Both belong to the Chromium family. Consistency means honoring the operator's settings: for example, a US shop can be managed using Chinese browser language settings. An observed network exit, a policy check and a third-party site's reading are different kinds of evidence.

## How we prioritize

Prioritize the steps that keep someone from finishing a task: creating a first proxy-bound profile for manual use, migrating an existing profile and running its script, or operating on a self-hosted Linux server over SSH. Evaluate first-task completion, itemized migration results and voluntary repeat use. See the [roadmap](../ROADMAP.md) for platform acceptance and planned work.
