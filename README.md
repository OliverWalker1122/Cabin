<div align="center">

<img src="assets/icon.png" alt="Cabin’s two space capsules" width="72" />

# Cabin

**AI-First, Local-First Browser**

English · [简体中文](README_ZH.md)

</div>

Cabin is an open-source, AI-first, local-first browser. It keeps cookies, local storage and sign-ins in a separate profile on your computer. Open the profile yourself, or give a compatible AI client access to that same session. Each profile can use its own proxy.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png" />
    <img src="docs/images/overview-light.png" alt="The Cabin desktop shows favorite profiles, their proxies and which browsers are running" width="100%" />
  </picture>
</p>

## Get started with 0.19.2

You can run this version from source with Git and Node.js 22.23.4, the version used in CI. Published installers will appear on [GitHub Releases](https://github.com/OliverWalker1122/Cabin/releases).

Version 0.19.2 fixes skipped macOS code signing and verifies the signed application inside both DMG and ZIP packages. It includes 0.19.1's data directory controls, legacy configuration merging and component settings. See the [changelog](CHANGELOG.md#0192---2026-12-11). The platform results below remain the dated 0.18.2 verification record; current build and package checks are recorded in GitHub Actions.

macOS packages target Apple Silicon and use ad-hoc signatures, **without Apple notarization**. Replace the old app in Applications. If macOS blocks an unverified developer, follow [Apple's Open Anyway instructions](https://support.apple.com/en-us/102445) for the trusted GitHub download. Signature integrity checks do not replace native runtime testing.

```bash
git clone https://github.com/OliverWalker1122/Cabin.git
cd Cabin
npm ci
npm run dev
```

The first launch guides you through installing `sing-box` and `fingerprint-chromium`, with official GitHub links to verify their sources. You can also install later. Use **Settings → Components** to manage components or specify the executable path of an installed Google Chrome. Both browsers use Chromium’s Blink rendering engine. The desktop defaults to Monochrome. The optional Cabin palette takes its navy, cyan and orange from the capsule icon. Both palettes support light and dark appearance.

Fresh installations default to a `Cabin` data directory (`%APPDATA%\Cabin` on Windows) and let you point to another folder—such as a non-system drive like `D:\CabinData`—during first-run setup before downloading `sing-box` and `fingerprint-chromium`. Upgrades continue reading existing `multichrome` settings. Under **Settings → General → Storage → Data Directory → Change Folder**, you can switch directly to an existing Cabin data folder without overwriting it, or choose an empty folder and decide whether to point to it without copying files (default) or optionally copy your existing settings, proxies, profiles, and components while keeping the original as a backup. Uninstalling the application or changing its installation directory does not touch your data folder.

If legacy settings and browser data are stored separately, **Merge Config Here** copies configuration into the current data directory without moving profiles or kernels. The old configuration remains as a backup, and conflicting destination files are not overwritten.

## Open your first profile

1. If the account needs a proxy, add it under **Proxies** and check its exit IP. For a direct connection, go straight to the next step.
2. Choose **New Profile**, give it a recognizable name and select its connection. Check the time zone and language before starting. The time zone can follow the proxy exit. The language defaults to `en-US` and can be changed separately. Pre-launch safety checks are enabled for fresh installations; existing preferences are preserved.
3. Launch the profile and sign in. The next time you open it, Cabin uses the same local profile. If a site asks for human verification during an automated task, take over in its browser window.

## Bring an existing account or script

For an account from another browser, create a profile and import the cookies you choose. A Cabin `.mcbackup` restores Cabin settings and profile metadata. Importing an entire browser profile directory, including its stored site data, is on the [roadmap](ROADMAP.md).

To reuse a Playwright or CDP script, enable local automation, start the profile and pass its protected CDP endpoint to `chromium.connectOverCDP()` or another CDP client. A script that currently launches its own browser needs to attach at that step. A compatible AI client can use Cabin’s MCP tools to select, start and stop profiles. Its page client handles interactions and determines which page data reaches the model. [Architecture and automation](docs/architecture.md)

Under **Settings → Automation & MCP → Quick Setup**, **Copy Complete Setup** copies the selected connection configuration, access token and AI instructions together. The copied content contains a local access token and should only be given to a trusted client.

## Use Cabin on a server

Cabin currently runs as a desktop app. On a Linux host with a graphical session, `--tray` starts it with the main window hidden. A Linux service that starts directly over SSH on a host without a display is planned. [Server roadmap](ROADMAP.md)

## What you can verify

External automation is off by default and listens on the loopback interface when enabled. When a bound proxy fails, Cabin blocks the profile’s connection to prevent direct fallback. The source and verification guide describe how to check these behaviors. [Architecture](docs/architecture.md) · [Verification](docs/verification.md)

| Platform | Recorded desktop verification for 0.18.2 |
| --- | --- |
| Windows x64 | All 39 desktop and client scenarios passed. The packaged executable also created a profile and restored it after relaunch. |
| Linux x64 | Native Linux Electron passed 26 desktop scenarios on WSL2 Ubuntu 22.04 using Xvfb and Openbox. The app extracted from the DEB also passed the create-and-relaunch check. |
| macOS on Apple Silicon | No native runtime acceptance is recorded. Releases check the build and ARM64 architecture without allocating an additional GUI test runner. |

For repeatable checks, `npm run ci` runs the base suite and build. In a desktop session, `npm run test:ui -- --desktop-only` opens the real Electron window and exercises navigation, profile management and settings. The verification guide documents the dates, prerequisites, covered browser builds and package-installation checks. [Test commands and results](docs/verification.md)

## Community

[LINUX DO](https://linux.do/)

## Project

- [Product scope](docs/product.md) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)
- [Development and packaging](docs/development.md) · [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md)

Cabin is dual-licensed under the **GNU AGPL v3.0 (`AGPL-3.0-only`)** and a **Commercial License**. Personal and open-source use is free under AGPL-3.0; closed-source distribution, proprietary SaaS/platform integration, or AGPL exemption requires a commercial license. The Cabin name and capsule logo remain reserved trademarks. Optional components such as `sing-box` and `fingerprint-chromium` retain their upstream licenses. [License](LICENSE) · [Commercial License & Trademarks](COMMERCIAL-LICENSE.md)
