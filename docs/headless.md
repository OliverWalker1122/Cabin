# Run Cabin on headless Linux

[简体中文](headless_zh.md) · [CLI and project binding](quickstart.md) · [Acceptance notes](v0.20-0.23_zh.md)

Run a local browser service for scripts and MCP clients on one Linux host. The service uses Node.js and Chrome's native [Headless mode](https://developer.chrome.com/docs/chromium/headless). It does not require Electron, a desktop or a virtual display.

| Capability | Desktop | Standalone service |
| --- | --- | --- |
| Data | Existing settings, profiles and OS keychain | Separate directory with its own profile registry |
| Browser | System Chrome or optional Chromium build | System Chrome mode with an executable Linux Chrome or compatible Chromium |
| Network | Optional managed proxy | Independent direct profiles only. Proxy-bound requests are rejected |
| Controls | GUI, CLI, REST and MCP | CLI, REST and MCP for creating, listing, starting, stopping and switching profiles |
| Identity and assistance | Desktop vault and notifications | Unavailable |

Use a **new dedicated directory**. Sign-ins and proxy settings from the desktop are not transferred. Use the desktop for managed routing. The standalone service rejects other engines, custom startup URLs and desktop-only management actions.

## Start a private instance

Use an unprivileged Linux account, Node.js 22.16 or newer, Chrome with a working native sandbox, and your distribution's Chrome runtime libraries. On the build machine, install project dependencies and run `npm run build:service`. Copy the complete `dist/standalone` directory to the target host or extract the standalone archive. It includes the CLI, skill and licenses. The target needs no npm install.

Run the following steps in **one private shell** without shell tracing. Use your actual paths. This example generates an ephemeral key locally for a short session. In a long-running installation, inject a protected key through your own process manager and use its service controls. Keep keys out of command arguments, chat, logs and source control.

```sh
cd /path/to/standalone
CLI="$PWD/cli/cabin.mjs"
export MULTICHROME_API_TOKEN="$(node -p "'mc_live_' + require('node:crypto').randomBytes(24).toString('base64url')")"
export MULTICHROME_API_URL=http://127.0.0.1:18922
node "$CLI" service --directory "$HOME/.local/share/cabin-demo" \
  --browser /usr/bin/google-chrome --port 18922 --max-running 3 &
service_pid=$!
```

Wait for `Cabin service ready`. The service creates a new directory if necessary. Use an empty directory owned by the service user with mode `0700`. Keep it on a private local filesystem. If the desktop already uses port 18922, adjust both the port and client URL. The server binds to loopback. `--max-running` accepts 1 to 32 and defaults to 8.

Create a profile first. Replace the entire `<UUID>` placeholder with its actual ID. The final three commands stop this sample instance and remove the short-lived client settings. Stopping the service closes managed browsers. Run it again against the same directory to reuse their state.

```sh
node "$CLI" doctor --json
node "$CLI" create --name North --group Lab
node "$CLI" list --json
node "$CLI" start --id <UUID> --json
node "$CLI" sessions
node "$CLI" stop --id <UUID>
kill -TERM "$service_pid"
wait "$service_pid"
unset MULTICHROME_API_TOKEN MULTICHROME_API_URL
```

## Clients and troubleshooting

- Start `node "$CLI" mcp` on the same host with the matching local URL and key. Start a profile and connect a standard browser client to the returned profile-specific `wsEndpoint` using the bearer header. Reuse the original default context. Keep the listener private.
- `CAPACITY` means the browser limit has been reached. Check which profiles can be stopped. For `LAUNCH_FAILED` check the Chrome executable, shared libraries, account permissions and native sandbox. `UNSUPPORTED_OPERATION` means the operation needs the desktop. Keep the sandbox enabled and use a non-root user.
- The registry is `cabin-profiles.json`. A directory lock blocks a second service on the same data. Each browser has its own persistent directory. Protect the host and its backups accordingly. The launcher does not pass the service key to the Chrome process.

## Reproduce the benchmark

From the source checkout, run `npm run build:service` followed by `npm run test:service` on Linux. To choose another browser use `npm run test:service -- /path/to/chrome`. Each test uses a temporary directory, random key and local synthetic site. It checks unauthenticated refusal, CLI and stdio MCP, separate sign-ins, parallel reports, one read-only retry, shutdown and restoration.

Use `npm run test:service -- --package /path/to/standalone` from the checkout to verify an extracted build. This executes the selected CLI and lab, so choose a package you built or verified. Checks include installation of all three project skill layouts and the presence of the instructions and licenses.

`readyMs` measures process start to listener readiness. `launchMs` measures three concurrent CLI starts on prepared profiles, ending when all three guarded endpoints are available. `mainRssBytes` covers only the Node process. Chrome process memory, installation and real network latency are separate.
