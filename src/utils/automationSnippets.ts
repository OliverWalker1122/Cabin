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
                  '1. 筛选空闲账号池：调用 `GET /api/v1/profiles?status=idle`，仅选取运行中、无活跃连接、未租用且无异常标记的环境。',
                  '2. 原子租约与后台启动：调用 `POST /api/v1/profiles/start`，传入 `{ "name": "<环境名>", "leaseOwner": "<agent-id>" }`；默认后台静默启动不抢焦点，且自动保护其他活跃会话。',
                  '3. 连接专属受保护端点：使用返回的 `data.wsEndpoint` 调用 `chromium.connectOverCDP`，始终复用 `browser.contexts()[0]` 登录态（禁止新建无痕上下文）。键鼠与滚轮操作由网关自动拟人化整形。',
                  '4. 错误诊断与自主恢复：当请求报错、CDP 会话超时或断连时，读取返回中的 `error.details`、`GET /api/v1/profiles?name=<环境名>` 的诊断字段或 `GET /api/v1/diagnostics` 查看卡住的 CDP 指令、断连原因与近期运行告警，再按需调用 `POST /api/v1/profiles/<id>/rotate-ip` 换 IP、导入 Cookie 或重启环境。',
                  '5. 收尾释放：任务完成后调用 `POST /api/v1/profiles/stop`（传 `leaseOwner`）或 `DELETE /api/v1/profiles/<id>/lease` 归还租约。',
              ].join('\n')
            : [
                  '# Cabin AI-First Agent Playbook (REST + Guarded CDP)',
                  '',
                  `- Control plane base URL: \`${baseUrl}\` (pass \`Authorization: Bearer <ACCESS_TOKEN>\` on every request).`,
                  '1. Pool idle profiles: call `GET /api/v1/profiles?status=idle` to select running profiles with zero active sessions, no lease, and no checkpoint.',
                  '2. Acquire lease & launch silently: call `POST /api/v1/profiles/start` with `{ "name": "<ProfileName>", "leaseOwner": "<agent-id>" }`. Launches in background without stealing OS focus.',
                  '3. Attach to profile-scoped Guarded CDP: connect to `data.wsEndpoint` via `chromium.connectOverCDP` and reuse `browser.contexts()[0]` (never create incognito contexts). Keyboard, mouse, and wheel inputs are humanized automatically.',
                  '4. Diagnose errors and recover autonomously: on any API error, CDP disconnect, or stalled command, inspect `error.details`, `GET /api/v1/profiles?name=<ProfileName>` diagnostics, or `GET /api/v1/diagnostics`, then decide whether to call `POST /api/v1/profiles/<id>/rotate-ip`, refresh cookies, reconnect, or restart the profile.',
                  '5. Release cleanly: call `POST /api/v1/profiles/stop` (with `leaseOwner`) or `DELETE /api/v1/profiles/<id>/lease` when finished.',
              ].join('\n');
    }

    const pageMcpLabel =
        tab === 'devtoolsMcp' ? 'chrome-devtools' : 'playwright';

    return isZh
        ? [
              `# Cabin AI-First 自动化编排规则（cabin MCP + ${pageMcpLabel} MCP）`,
              '',
              '1. 查找空闲环境：优先调用 `cabin` 的 `list_profiles(status="idle")`，或直接按 `name` 查询目标环境，避免与其他并发 Agent 争抢同一账号。',
              '2. 租约锁定与无感启动：调用 `start_profile(name="<环境名>", leaseOwner="<agent-id>")`；默认后台启动不抢夺系统焦点，也不会踢断其他正在运行的 Agent 会话。',
              `3. 页面交互：需要切换默认槽位时调用 \`switch_active_profile\`，随后使用 \`${pageMcpLabel}\` MCP 执行网页浏览、点击与填表（Guarded CDP 网关会自动完成指纹保护与键鼠拟人化整形）。严禁用 \`evaluate_script\` 强行调 \`el.click()\` 或伪造 \`MouseEvent 与 KeyboardEvent\`（会绕过整形且留下 \`isTrusted=false\`）；超过 100 字符的输入请改用 \`type_text\` 或分段输入。`,
              '4. 报错透传与自主恢复：遇到工具报错、CDP 断连或命令长时间无响应时，直接读取返回的 `error.details`、`list_profiles(name="<环境名>", view="detail")` 里的诊断信息或 `multichrome://diagnostics` 资源，根据卡住的 CDP 指令、代理状态与近期错误自行决定换 IP（`manage_profile(action="rotate_ip")`）、导入 Cookie（`import_cookies`）、重连或重启环境。',
              '5. 任务收尾：执行完毕后调用 `stop_profile(leaseOwner="<agent-id>")` 或 `manage_profile(action="release_lease")` 释放环境。',
          ].join('\n')
        : [
              `# Cabin AI-First Agent Playbook (cabin MCP + ${pageMcpLabel} MCP)`,
              '',
              '1. Discover ready profiles: call `list_profiles(status="idle")` on `cabin` or query a specific profile by `name` so concurrent agents never collide on leased profiles.',
              '2. Lease & launch in background: call `start_profile(name="<ProfileName>", leaseOwner="<agent-id>")` (launches without stealing OS focus and preserves other active sessions).',
              `3. Drive pages safely: call \`switch_active_profile\` when targeting the shared slot, then use \`${pageMcpLabel}\` MCP for navigation, clicks, and forms (Guarded CDP automatically protects fingerprints and humanizes keyboard, pointer, and wheel actions). Avoid \`evaluate_script\` \`el.click()\` or synthetic \`MouseEvent or KeyboardEvent\` dispatch (\`isTrusted=false\`); for >= 100-char fields, use \`type_text\` or chunked input.`,
              '4. Inspect errors and recover autonomously: on tool errors, CDP disconnects, or stalled commands, inspect `error.details`, `list_profiles(name="<ProfileName>", view="detail")` diagnostics, or `multichrome://diagnostics` to see stalled CDP methods and runtime errors, then decide whether to call `manage_profile(action="rotate_ip")`, `import_cookies`, reconnect, or restart the profile.',
              '5. Clean up: call `stop_profile(leaseOwner="<agent-id>")` or `manage_profile(action="release_lease")` when done.',
          ].join('\n');
}
