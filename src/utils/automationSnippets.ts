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
                  '4. 限流自愈与验证移交：遇到 HTTP 429 限流时调用 `POST /api/v1/profiles/<id>/rotate-ip` 触发换 IP 并重测出口；遇到人机验证或二次核验时严禁硬闯，立即停止操作并调用 `POST /api/v1/profiles/<id>/checkpoint`（`checkpointKind: "captcha"` 或 `"two_factor"`）交由人工处理。',
                  '5. 收尾释放：任务完成后调用 `POST /api/v1/profiles/stop`（传 `leaseOwner`）或 `DELETE /api/v1/profiles/<id>/lease` 归还租约。',
              ].join('\n')
            : [
                  '# Cabin AI-First Agent Playbook (REST + Guarded CDP)',
                  '',
                  `- Control plane base URL: \`${baseUrl}\` (pass \`Authorization: Bearer <ACCESS_TOKEN>\` on every request).`,
                  '1. Pool idle profiles: call `GET /api/v1/profiles?status=idle` to select running profiles with zero active sessions, no lease, and no checkpoint.',
                  '2. Acquire lease & launch silently: call `POST /api/v1/profiles/start` with `{ "name": "<ProfileName>", "leaseOwner": "<agent-id>" }`. Launches in background without stealing OS focus.',
                  '3. Attach to profile-scoped Guarded CDP: connect to `data.wsEndpoint` via `chromium.connectOverCDP` and reuse `browser.contexts()[0]` (never create incognito contexts). Keyboard, mouse, and wheel inputs are humanized automatically.',
                  '4. Self-heal rate limits & hand off CAPTCHAs: on HTTP 429 or soft blocks, call `POST /api/v1/profiles/<id>/rotate-ip`; if gated by a CAPTCHA or 2FA prompt, stop immediately and call `POST /api/v1/profiles/<id>/checkpoint` (`checkpointKind: "captcha"` or `"two_factor"`).',
                  '5. Release cleanly: call `POST /api/v1/profiles/stop` (with `leaseOwner`) or `DELETE /api/v1/profiles/<id>/lease` when finished.',
              ].join('\n');
    }

    const pageMcpLabel =
        tab === 'devtoolsMcp' ? 'chrome-devtools' : 'playwright';

    return isZh
        ? [
              `# Cabin AI-First 自动化编排规则（cabin MCP + ${pageMcpLabel} MCP）`,
              '',
              '1. 查找空闲环境：优先调用 `cabin` 的 `list_profiles(status="idle")`，避免与其他并发 Agent 争抢同一账号。',
              '2. 租约锁定与无感启动：调用 `start_profile(name="<环境名>", leaseOwner="<agent-id>")`；默认后台启动不抢夺系统焦点，也不会踢断其他正在运行的 Agent 会话。',
              `3. 页面交互：需要切换默认槽位时调用 \`switch_active_profile\`，随后使用 \`${pageMcpLabel}\` MCP 执行网页浏览、点击与填表（Guarded CDP 网关会自动完成指纹保护与键鼠拟人化整形）。严禁用 \`evaluate_script\` 强行调 \`el.click()\` 或伪造 \`MouseEvent/KeyboardEvent\`（会绕过整形且留下 \`isTrusted=false\`）；超过 100 字符的输入请改用 \`type_text\` 或分段输入。`,
              '4. 基础设施自愈与风控移交：遇到接口限流时调用 `manage_profile(action="rotate_ip")` 换 IP 自愈；需要更新登录态时调用 `manage_profile(action="import_cookies")`；遇到人机验证或短信验证时立即停手，调用 `manage_profile(action="flag_checkpoint", checkpointKind="captcha")` 标记待处理。',
              '5. 任务收尾：执行完毕后调用 `stop_profile(leaseOwner="<agent-id>")` 或 `manage_profile(action="release_lease")` 释放环境。',
          ].join('\n')
        : [
              `# Cabin AI-First Agent Playbook (cabin MCP + ${pageMcpLabel} MCP)`,
              '',
              '1. Discover ready profiles: call `list_profiles(status="idle")` on `cabin` so concurrent agents never collide on leased or flagged profiles.',
              '2. Lease & launch in background: call `start_profile(name="<ProfileName>", leaseOwner="<agent-id>")` (launches without stealing OS focus and preserves other active sessions).',
              `3. Drive pages safely: call \`switch_active_profile\` when targeting the shared slot, then use \`${pageMcpLabel}\` MCP for navigation, clicks, and forms (Guarded CDP automatically protects fingerprints and humanizes keyboard, pointer, and wheel actions). Avoid \`evaluate_script\` \`el.click()\` or synthetic \`MouseEvent/KeyboardEvent\` dispatch (\`isTrusted=false\`); for >= 100-char fields, use \`type_text\` or chunked input.`,
              '4. Self-heal & hand off: on rate limits, call `manage_profile(action="rotate_ip")`; to refresh sessions, call `manage_profile(action="import_cookies")`; if gated by a CAPTCHA or 2FA challenge, stop immediately and call `manage_profile(action="flag_checkpoint", checkpointKind="captcha")`.',
              '5. Clean up: call `stop_profile(leaseOwner="<agent-id>")` or `manage_profile(action="release_lease")` when done.',
          ].join('\n');
}
