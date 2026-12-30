# Your first browser task with Cabin

[简体中文](quickstart_zh.md) · [Local vault](vault.md) · [Headless Linux](headless.md)

This guide targets the v0.23 candidate. The three-minute setup is a usability goal for a machine with the required browser and components already installed.

## Connect Pi, Codex or Claude Code

1. Verify the intended profile, for example `Lab North`. Enable **AI access → Get started → Allow local AI access**. This is off by default.
2. Choose **Copy install command** and run the generated `npx skills add` command in your terminal (PowerShell on Windows). You need Node.js and npx. The first invocation may download the skills installer. Select your clients and review any overwrite prompts. The skill and Node script come from this installation. No key is copied. Repeat to update the local copy.
3. Reload skills. Try “Use Cabin to open Lab North, list its tabs, then disconnect and leave the browser running.” Review the project path and scope in Cabin. The default covers only the requested profile or listing. All profiles includes future profiles. The request expires in two minutes. Closing the dialog or pressing Escape denies access. Remembered grants survive restarts. Listing alone does not grant page control. Using Cabin for a real card fill needs separate approval.
4. Revoke grants under **Get started → Local permissions**. Disconnecting in **Sessions** releases one connection. Use **Projects** for a pinned profile or an offline project installation. Existing API keys are managed in **Advanced**.

Trust extends to the local OS account. Grants are scoped to the resolved project path, a self-reported client label and the chosen profile or scope. Another program running under your OS account could reuse a grant. Use trusted projects only. A Windows desktop needs a Windows Node process and a local project directory, including when invoking node.exe from WSL.

### When does the owner step in?

Once connected, the agent uses supplied details, the current profile and authorized tools first. For example, it can use a billing address from the project and let an existing email tool handle verification. Cabin has no built-in service for retrieving verification codes.

If required information has no known source, the agent can try the Vault. You can also explicitly request a Cabin fill. Participating forms can use [preauthorized contact fields](vault.md#preauthorize-identity-fields-for-participating-sites). Desktop-reviewed fills and real cards need confirmation. When the site requires your action or the task cannot otherwise proceed, the agent keeps the page open for you. See [product principles](product.md#ai-first-product-principles).

### Desktop commands

Run from the same project and replace the path with the installed skill's script. The source tree works too.

```sh
node skills/cabin/scripts/cabin.mjs --client pi start "Lab North"
node skills/cabin/scripts/cabin.mjs --client pi tabs
node skills/cabin/scripts/cabin.mjs --client pi snapshot
node skills/cabin/scripts/cabin.mjs --client pi disconnect
```

Use `tab TAB` to select an existing tab. Use current element references with `click REF`, `fill REF TEXT`, `select REF LABEL` or `focus REF`. Navigation uses `goto URL`, `press Enter` and `scroll down`. Page text can contain personal information. For payment forms inspect only empty controls with `snapshot --structure`. Keep private values out of arguments.

### Optional Vault fills

Here `cabin` stands for the desktop script above with `--client pi`. When using Cabin as the source, choose the relevant path.

| Needed data | Desktop command |
| --- | --- |
| Contact details | `cabin fill --kind identity --origin https://shop.example.org` requests desktop review |
| Card | Run `cabin card-mode` on the original profile. **Vault → AI card fill mode** sets the only allowed mode. For `form`, use `cabin card --mode form --origin https://shop.example.org`. For `focused`, use `cabin focus REF` on the empty number, then `cabin card --mode focused --origin https://shop.example.org` |

Replace the example site with the top-level address bar origin. While pending, poll only `cabin fill-status --request UUID`. After `user_done`, if `remaining` has entries, focus each approved field and pass its label to `cabin fill-field --request UUID --placeholder 'LABEL'`. Use `cabin cancel-fill --request UUID` to revoke unused permission. A fill never authorizes submission. See the [Vault guide](vault.md).

## Advanced CLI and existing key-based clients

Use Node.js 22.16 or newer. Here `cabin` stands for `node /absolute/path/to/cli/cabin.mjs`. Choose a source checkout, `dist/standalone` from `npm run build:service`, or `resources/standalone` from the desktop installation. Keep the whole standalone directory together. From the checkout, try `npm run cabin -- --help`.

Supply `MULTICHROME_API_TOKEN` locally using your trusted secret manager. Optional `MULTICHROME_API_URL` defaults to `http://127.0.0.1:18922`. Keep secrets out of command arguments, project files and examples. Run only the commands you need, from the project root. Replace the whole `<UUID>` placeholder with the ID returned by `list` or `create`.

```sh
cabin doctor --json
cabin list --json
cabin create --name "Lab North" --group Lab
cabin install-skill --client codex
cabin bind --id <UUID>
cabin start --json
cabin sessions
cabin status --json
cabin identities --origin https://portal.example.org --client codex --json
cabin stop
cabin unbind --id <UUID>
```

- `bind` writes a version and UUID to `.cabin-profile.json`. Use `--project DIR` to choose another directory. Nested commands inherit the binding up to the nearest repository root or home directory. Exclude the file locally from version control. To remove a binding, specify the exact ID and run `unbind` in the folder containing that file. The profile and browser data stay intact.
- `cabin mcp` reads the binding on startup. Restart the client after changing it. The stdio bridge pins profile actions to that ID. Global HTTP MCP, REST and direct CDP clients do not read project files. This helps prevent accidental profile substitutions. Clients sharing a key still need to trust each other.
- On `PROFILE_BUSY` wait for the requested identity. Only for interchangeable tasks in an unbound project, `cabin start --pool QA --json` selects a healthy, running, idle profile without pending assistance. Use the local bearer header with the profile-specific endpoint. Reuse the default browser context.
- The offline `install-skill` targets `codex`, `claude` and `other` install to `.agents/skills/cabin`, `.claude/skills/cabin` and `skills/cabin` respectively. Local edits are preserved. See the [Codex](https://developers.openai.com/codex/skills/) and [Claude Code](https://code.claude.com/docs/en/skills) guides for client discovery.
- Configure Windows and WSL clients separately. Try loopback with mirrored networking. Under NAT you can invoke Windows `node.exe` from WSL using a Windows-accessible CLI path. Check the working directory and the local client's secret configuration. Keep the listener on loopback.
- `NO_TOKEN` means the local client lacks a key. For `AUTH` check the stored key. For `OFFLINE` check the service and port. For `PROFILE_MISMATCH` inspect the project binding. For `VAULT_LOCKED` unlock Cabin's desktop vault. Share only the error code and safe reproduction steps.

## Reproduce the 60-second demo

Run `npm run demo:lab` from the checkout or in the extracted standalone package. Keep that process open. It prints a local origin. Use three disposable profiles and give your client that origin plus this prompt.

> Use separate Cabin profiles North, West and East. Visit /demo/north, /demo/west and /demo/east respectively to prepare synthetic sign-ins. Visit /demo/report in parallel, check the workspace names and total the items to review. Reload only a read-only report that returns 503, at most once. Report results and retries by workspace.

Expect North 12, West 7 and East 5, for a total of 24. West fails once per lab process. Stop the server with Ctrl+C. On Linux, `npm run test:service` also checks independent sessions and persistence across restarts. [Watch the demo](../site/cabin-lab.mp4).

## Daily desktop controls

- Press Ctrl+K or ⌘K. Search by name, tag, group, proxy or command. Select a profile to launch it, view details, create a desktop shortcut or check its health. Select a group to review and launch stopped profiles. Search for “disk” to compare resource usage.
- Choose **Import from Chrome**. Select an external `Default` or `Profile 1` directory. Review counts and confirm within two minutes to create a separate system Chrome profile. Cabin copies eligible HTTP and HTTPS bookmarks and up to three display preferences. URLs with credentials, query strings or fragments are skipped. Titles and paths may contain private information. History, passwords, payment details, sessions and extensions stay in the original directory.
- Under **Proxies → Subscriptions**, enter an HTTPS feed address. The desktop encrypts feed addresses and node payloads using OS storage. Choose manual refresh or intervals of 1, 6, 12, 24 or 168 hours. Supported inputs include the existing node list formats, Base64 lists, Clash feeds and accepted sing-box configurations. Each download is limited to 2 MiB and 500 parsed entries. Redirects are refused. Downloads use the local app's network, independent of profile proxies.
- Filter by subscription and sort by protocol or latency. Use the batch test to check nodes. Missing endpoints retain their bindings and show a warning. Changes to running nodes are deferred. Stop using them and refresh again. Removing a subscription retains its nodes. Download or validation failures preserve the last successful result.
