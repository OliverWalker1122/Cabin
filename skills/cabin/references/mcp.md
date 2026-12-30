# Existing MCP or REST integration

Use the configured client for this session. Keep its key in the client or secret store. A refusal applies across transports. A standalone Linux service has no desktop pairing or Vault.

## Select and connect

1. Use `list_profiles` with `view: "summary"`. Check the project's `.cabin-profile.json` binding or the configured API CLI's `status --json`. A binding pins the exact profile ID. Resolve a missing, conflicting or busy identity before continuing.
2. To list available profiles, filter by `group` and `status: "idle"`. For example, use `{"view":"summary","group":"QA","status":"idle"}` to inspect QA without starting a session. Use a pool for interchangeable work only when permitted in an unbound project. A named account stays on its original profile.
3. Call `start_profile` with `profileId`, `background: true` and `setActive: false`. Use the returned per-profile guarded endpoint with the configured bearer header and optional `X-Cabin-Client` label. Keep keys out of URLs and logs.
4. Use the existing CDP client for pages. With Playwright, attach to the existing default context. Keep one client per profile. Disconnect when finished, leaving the browser open unless asked to close it.

REST clients use the same operations via `GET /api/v1/profiles?view=summary`, `POST /api/v1/profiles/start` and `POST /api/v1/profiles/manage`. The following actions use `manage_profile` or that manage route.

## Existing identity grants

For a participating site with a preauthorized identity, call `identity_catalog` with the original `profileId`, exact site `origin` and `clientId`. Match the agreed alias. Send `use_identity` with the same scope, its `grantId` and only the required `fields`. Check the count. A missing or ambiguous grant needs clarification. A one-use grant cannot be replayed.

Cards and desktop-reviewed contact fills use the Vault workflow in the skill index. Card details never come from the identity catalog.

## Manual handoff

When the site needs the owner or the task is blocked, preserve the page. Send only `action: "request_assistance"`, the original `profileId` and `reason: "blocked"`. For manual entry use the matching reason (`identity`, `login` or `card`). This does not open the Vault picker.

Pause page control and capture. Poll `assistance_status` with the original `profileId` and returned `requestId` every 15 seconds. Resume on `user_done` and check the outcome. Stop on decline or expiry. Ordinary progress needs no handoff.
