# Cabin product direction

[简体中文](product_zh.md) · [Product roadmap](../ROADMAP.md)

Cabin is an open-source, AI-first, local-first browser for people who work with several accounts. Each AI service account, client's social account or shop can have its own persistent browser profile. An operator can open a profile by hand or connect an existing script or AI client to that specific profile.

## Who we build for

| User | Outcome |
| --- | --- |
| Someone using several AI accounts | Give personal and work accounts identifiable profiles, reopen the right session tomorrow, and see which one needs a fresh sign-in. |
| TikTok, social media and store operators | See which client or shop is active and which proxy is bound to it. Keep results attributable to the right account when delegating work to AI. |
| Those same users with existing automation or a server | Bring existing profiles and scripts and eventually run the same task on their own Linux server. The roadmap tracks migration and server support separately. |

Consider an operator asking an AI client to summarize pending orders from shops A and B. The operator selects two profiles. The client reads each shop in its own session and labels the results by shop. If B requires re-authentication, the run should clearly report that B's session expired while still returning the result for A, leaving the next step to the connected client. This is a design and acceptance scenario. The connected client implements the shop-specific steps.

## Why an operator would choose Cabin

| Advantage | What exists | What someone can check |
| --- | --- | --- |
| Open source and local storage | The app is open source under `AGPL-3.0-only` (with commercial dual-licensing available). It stores profiles locally and the user enables external automation. Optional components have their own sources and licenses. | Match a download to its source revision, checksum and available build attestation. Review what page data an external AI client receives before connecting it. [Security policy](../SECURITY.md) |
| Account isolation that survives repeated use | Each profile has its own browser data directory. Bound proxies restrict direct fallback. Concurrent sessions are coordinated transparently under the hood. | Save different state for two accounts on a test page, restart and check both. Disconnect a test proxy and observe the client and receiving endpoint. Read results by OS, browser version and scenario in [verification](verification.md). |
| The same profile for manual work and AI | Authorized local clients can attach to a persistent profile through guarded CDP. MCP and REST handle profiles while the connected client operates the page. | Attach an existing script, reuse the default browser context and verify its identity. Inspect live diagnostics on disconnect or proxy errors. [Architecture](architecture.md) |

Operators can choose system Chrome or fingerprint Chromium. Both belong to the Chromium family. Consistency means honoring the operator's settings: for example, a US shop can be managed using Chinese browser language settings. An observed network exit, a policy check and a third-party site's reading are different kinds of evidence.

## How we prioritize

Prioritize the steps that keep someone from finishing a task: creating a first proxy-bound profile for manual use, migrating an existing profile and running its script, or operating on a self-hosted Linux server over SSH. Evaluate first-task completion, itemized migration results and voluntary repeat use. See the [roadmap](../ROADMAP.md) for platform acceptance and planned work.
