# Security Policy

## Security Architecture & Trust Boundaries

Cabin is designed as a **local-first** desktop application:

- **Zero Cloud Sync**: Cabin stores profiles and managed proxy settings on the device. Browsing contacts the selected sites and proxy. Connected AI clients handle any page data they request according to their own configuration.
- **Credential Protection**: Managed proxy configurations and credentials are encrypted with OS-backed Electron `safeStorage`. Plaintext fallback is rejected when OS secure storage is unavailable.
- **Fail-Closed Proxy Isolation**: Managed and manual proxy profiles disable QUIC, lock WebRTC non-proxied UDP policies (via CLI flags and Chromium `Preferences`), force remote DNS resolution, and reject `direct` proxy fallbacks.
- **Log Redaction**: Application logs and proxy logs redact credentials, tokens, URLs with embedded secrets, and query parameters before entering in-memory buffers.

## Supply-Chain Verification for Third-Party Components

Cabin does **not** bundle third-party binaries (`sing-box` or `fingerprint-chromium`) in source control or release installers. Instead, users download them on demand inside **Settings**:

1. **Official GitHub Allowlist**: Automated downloads strictly enforce HTTPS and allow only official GitHub hosts (`github.com`, `api.github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`) across all redirects.
2. **Mandatory SHA-256 Integrity Check**: Every download is verified against its official GitHub Release `sha256` digest before extraction. Any mismatch immediately aborts installation and removes temporary files.
3. **Self-Compiled / Local Import Support**: Users who prefer full build provenance can compile `sing-box` or `fingerprint-chromium` from source and import the local binary directly in Settings.

## Recommended Engine Tiering

- **Official Google Chrome** (`system-chrome`): Strongly recommended for security-sensitive workflows, enterprise/banking accounts, and primary accounts due to Google code signing and fastest zero-day security patching.
- **C++ Anti-Fingerprint Kernel** (`fingerprint-chromium`): Intended for multi-account anti-correlation workflows. Prefer releases marked **Source Auditable** (whose upstream patch tags are already published on GitHub) or self-compiled builds, and monitor outbound hostnames via the built-in proxy log panel.

## Local Automation & MCP Control-Plane Boundary

- Local automation is **disabled by default**. The [desktop Skill](skills/cabin/SKILL.md) uses a local pipe and a desktop approval scoped to the resolved project directory, client label and requested profile or listing. An all-profiles grant includes future profiles. The OS account is the trust boundary. A client label is self-reported, so another process under the same account may reuse a matching grant.
- Project binding selects a profile. It grants no permissions. Remembered desktop approvals, separately configured API keys and Vault grants have distinct scopes. Disconnecting a session leaves the profile open. Revoke the relevant grant to remove future access.
- [Vault requests](docs/vault.md) use local checks and approval. During real card review, Cabin suspends Guarded CDP for that profile. A verified fill can return control automatically with explicit permission for that request. The receiving site and clients regaining page access may see filled values. A fill receipt conveys no authority to submit or pay. See [access architecture](docs/architecture.md#5-local-automation-and-guarded-cdp).
- When enabled by the user, the server binds strictly to loopback (`127.0.0.1`), validates `Host` against an explicit loopback allowlist, rejects all requests carrying a browser `Origin` header (`403`) to prevent cross-site requests and DNS rebinding, hides internal Chrome debug ports, blocks incognito context creation, and drops active CDP connections immediately if a bound proxy stops.

## Reporting a Vulnerability

If you discover a security issue (such as an IP/DNS/WebRTC leak, credential exposure, or download verification bypass):

- Please avoid posting exploitable details publicly in issues before a fix is available.
- Open a private security advisory via GitHub Security Advisories on this repository, or report reproducible non-sensitive findings via [GitHub Issues](https://github.com/OliverWalker1122/Cabin/issues).
