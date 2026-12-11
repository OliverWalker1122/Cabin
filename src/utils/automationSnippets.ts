export type SnippetTab = 'cdpCode' | 'devtoolsMcp' | 'playwrightMcp';

export const CHROME_DEVTOOLS_MCP_PACKAGE = 'chrome-devtools-mcp@1.14.0';
export const PLAYWRIGHT_MCP_PACKAGE = '@playwright/mcp@0.0.86';

export interface BuildAutomationSnippetInput {
    port: number;
    tokenSegment: string;
    tab: SnippetTab;
}

export function buildAutomationSnippet({
    port,
    tokenSegment,
    tab,
}: BuildAutomationSnippetInput): string {
    const baseUrl = `http://127.0.0.1:${port}`;
    const hasToken = Boolean(tokenSegment);
    const mcpUrl = hasToken
        ? `${baseUrl}/t/${tokenSegment}/mcp`
        : `${baseUrl}/mcp`;
    const cdpWsUrl = hasToken
        ? `ws://127.0.0.1:${port}/t/${tokenSegment}/devtools/browser`
        : baseUrl;

    if (tab === 'cdpCode') {
        return hasToken
            ? [
                  "import { chromium } from 'playwright';",
                  '',
                  `const token = '${tokenSegment}';`,
                  `const res = await fetch('${baseUrl}/api/v1/profiles/start', {`,
                  "  method: 'POST',",
                  "  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },",
                  "  body: JSON.stringify({ name: 'Profile-1' }),",
                  '});',
                  'if (!res.ok) throw new Error(await res.text());',
                  'const { data } = await res.json();',
                  'const browser = await chromium.connectOverCDP(data.wsEndpoint, {',
                  '  headers: { Authorization: `Bearer ${token}` },',
                  '});',
                  'const context = browser.contexts()[0];',
              ].join('\n')
            : [
                  "import { chromium } from 'playwright';",
                  '',
                  `const res = await fetch('${baseUrl}/api/v1/profiles/start', {`,
                  "  method: 'POST',",
                  "  headers: { 'Content-Type': 'application/json' },",
                  "  body: JSON.stringify({ name: 'Profile-1' }),",
                  '});',
                  'if (!res.ok) throw new Error(await res.text());',
                  'const { data } = await res.json();',
                  'const browser = await chromium.connectOverCDP(data.wsEndpoint);',
                  'const context = browser.contexts()[0];',
              ].join('\n');
    }

    const mcpServers: Record<string, Record<string, unknown>> = {
        cabin: {
            url: mcpUrl,
        },
    };

    if (tab === 'devtoolsMcp') {
        mcpServers['chrome-devtools'] = {
            command: 'npx',
            args: [
                '-y',
                CHROME_DEVTOOLS_MCP_PACKAGE,
                '--no-usage-statistics',
                '--no-performance-crux',
                hasToken
                    ? `--wsEndpoint=${cdpWsUrl}`
                    : `--browserUrl=${baseUrl}`,
            ],
        };
    } else {
        mcpServers.playwright = {
            command: 'npx',
            args: ['-y', PLAYWRIGHT_MCP_PACKAGE, '--cdp-endpoint', cdpWsUrl],
        };
    }

    return JSON.stringify({ mcpServers }, null, 2);
}

export interface BuildAgentPlaybookInput {
    port: number;
    tab: SnippetTab;
    locale?: 'zh-CN' | 'en-US';
}

export function buildAutomationSetup(input: BuildAutomationSnippetInput & { locale?: 'zh-CN' | 'en-US' }): string {
    const heading = input.locale === 'zh-CN' ? '## 接入配置' : '## Connection Configuration';
    const language = input.tab === 'cdpCode' ? 'javascript' : 'json';
    return [
        heading,
        '```' + language,
        buildAutomationSnippet(input),
        '```',
        '',
        buildAgentPlaybook(input),
    ].join('\n');
}

export function buildAgentPlaybook({
    port,
    tab,
    locale = 'en-US',
}: BuildAgentPlaybookInput): string {
    const baseUrl = `http://127.0.0.1:${port}`;
    const isZh = locale === 'zh-CN';

    if (tab === 'cdpCode') {
        return isZh
            ? [
                  '# Cabin AI-First 自动化编排规则（REST + Guarded CDP）',
                  '',
                  `- 控制面基地址：\`${baseUrl}\`（所有请求携带 \`Authorization: Bearer <ACCESS_TOKEN>\`）`,
                  '1. 筛选空闲账号池：调用 `GET /api/v1/profiles?status=idle`，自动排除活跃占用、启停中或代理异常的环境；若启动或建连返回 `409 PROFILE_BUSY`，说明环境已被其他会话占用，重新筛选其他空闲环境即可。',
                  '2. 后台静默启动：调用 `POST /api/v1/profiles/start`，传入 `{ "name": "<环境名>" }`；默认后台静默启动不抢焦点，且自动保护其他活跃默认槽会话。',
                  '3. 连接专属受保护端点：多任务并发时始终使用返回的 `data.wsEndpoint` 调用 `chromium.connectOverCDP`，并复用 `browser.contexts()[0]` 登录态（禁止新建无痕上下文）。键鼠与滚轮操作由网关自动拟人化整形。',
                  '4. 错误诊断与自主恢复：当请求报错、CDP 会话超时或断连时，读取返回中的 `error.details`、`GET /api/v1/profiles?name=<环境名>` 的诊断字段或 `GET /api/v1/diagnostics` 查看卡住的 CDP 指令、断连原因与近期运行告警，再按需调用 `POST /api/v1/profiles/<id>/rotate-ip` 换 IP、导入 Cookie 或重启环境。',
                  '5. 收尾清理：日常任务结束时先调用 `await browser.close()` 断开 CDP 连接，环境会立即回到空闲池；仅需关闭浏览器进程时再调用 `POST /api/v1/profiles/stop`（强制中断活跃会话时传 `force: true`）。',
              ].join('\n')
            : [
                  '# Cabin AI-First Agent Playbook (REST + Guarded CDP)',
                  '',
                  `- Control plane base URL: \`${baseUrl}\` (pass \`Authorization: Bearer <ACCESS_TOKEN>\` on every request).`,
                  '1. Pool idle profiles: call `GET /api/v1/profiles?status=idle` (excludes occupied, mid-lifecycle, or proxy-unhealthy profiles). If launch or CDP connect returns `409 PROFILE_BUSY`, another session owns that profile—re-query `status=idle` and pick another.',
                  '2. Launch silently: call `POST /api/v1/profiles/start` with `{ "name": "<ProfileName>" }`. Launches in background without stealing OS focus or disrupting an active default-slot session.',
                  '3. Attach to profile-scoped Guarded CDP: for parallel tasks, always connect to `data.wsEndpoint` via `chromium.connectOverCDP` and reuse `browser.contexts()[0]` (never create incognito contexts). Keyboard, mouse, and wheel inputs are humanized automatically.',
                  '4. Diagnose errors and recover autonomously: on any API error, CDP disconnect, or stalled command, inspect `error.details`, `GET /api/v1/profiles?name=<ProfileName>` diagnostics, or `GET /api/v1/diagnostics`, then decide whether to call `POST /api/v1/profiles/<id>/rotate-ip`, refresh cookies, reconnect, or restart the profile.',
                  '5. Clean up: call `await browser.close()` when finished to disconnect CDP and return the profile to `idle` immediately; call `POST /api/v1/profiles/stop` only when shutting down the browser process (pass `force: true` only to interrupt an active session).',
              ].join('\n');
    }

    const pageMcpLabel =
        tab === 'devtoolsMcp' ? 'chrome-devtools' : 'playwright';

    return isZh
        ? [
              `# Cabin AI-First 自动化编排规则（cabin MCP + ${pageMcpLabel} MCP）`,
              '',
              '1. 查找空闲环境：优先调用 `cabin` 的 `list_profiles(status="idle")`，或直接按 `name` 查询目标环境，底层自动排除占用中、启停中或代理异常的环境；若遇到 `409 PROFILE_BUSY` 请重选其他空闲环境。',
              '2. 后台无感启动：调用 `start_profile(name="<环境名>")`；默认后台启动不抢夺系统焦点，也不会踢断其他正在运行的默认槽会话。',
              `3. 页面交互：固定默认槽配置（\`/devtools/browser\`）适用于单任务串行，切换目标时调用 \`switch_active_profile\`，随后使用 \`${pageMcpLabel}\` MCP 执行网页浏览、点击与填表；多 Agent 并发请各自连接 \`start_profile\` 返回的环境专属 \`wsEndpoint\`。Guarded CDP 网关会自动完成指纹保护与键鼠拟人化整形，严禁用 \`evaluate_script\` 强行调 \`el.click()\` 或伪造 \`MouseEvent 与 KeyboardEvent\`（会绕过整形且留下 \`isTrusted=false\`）；超过 100 字符的输入请改用 \`type_text\` 或分段输入。`,
              '4. 报错透传与自主恢复：遇到工具报错、CDP 断连或命令长时间无响应时，直接读取返回的 `error.details`、`list_profiles(name="<环境名>", view="detail")` 里的诊断信息或 `multichrome://diagnostics` 资源，根据卡住的 CDP 指令、代理状态与近期错误自行决定换 IP（`manage_profile(action="rotate_ip")`）、导入 Cookie（`import_cookies`）、重连或重启环境。',
              '5. 任务收尾：任务结束后先断开页面 MCP 的 CDP 连接让环境立即回归空闲；仅需关闭浏览器进程时再调用 `stop_profile`（强制中断活跃会话需传 `force: true`）。',
          ].join('\n')
        : [
              `# Cabin AI-First Agent Playbook (cabin MCP + ${pageMcpLabel} MCP)`,
              '',
              '1. Discover ready profiles: call `list_profiles(status="idle")` on `cabin` or query a specific profile by `name` (occupied, mid-lifecycle, and proxy-unhealthy profiles are excluded automatically; if you get `409 PROFILE_BUSY`, pick another idle profile).',
              '2. Launch in background: call `start_profile(name="<ProfileName>")` (launches without stealing OS focus and preserves an active default-slot session).',
              `3. Drive pages safely: the fixed default-slot \`/devtools/browser\` MCP config is for sequential single-task usage (call \`switch_active_profile\` before switching targets); for parallel agents, connect each task to the profile-scoped \`wsEndpoint\` returned by \`start_profile\`. Use \`${pageMcpLabel}\` MCP for navigation, clicks, and forms (Guarded CDP automatically protects fingerprints and humanizes keyboard, pointer, and wheel actions). Avoid \`evaluate_script\` \`el.click()\` or synthetic \`MouseEvent or KeyboardEvent\` dispatch (\`isTrusted=false\`); for >= 100-char fields, use \`type_text\` or chunked input.`,
              '4. Inspect errors and recover autonomously: on tool errors, CDP disconnects, or stalled commands, inspect `error.details`, `list_profiles(name="<ProfileName>", view="detail")` diagnostics, or `multichrome://diagnostics` to see stalled CDP methods and runtime errors, then decide whether to call `manage_profile(action="rotate_ip")`, `import_cookies`, reconnect, or restart the profile.',
              '5. Clean up: disconnect the page CDP session when your task finishes so the profile returns to `idle` immediately; call `stop_profile` only when shutting down the browser process (pass `force: true` only to interrupt an active session).',
          ].join('\n');
}
