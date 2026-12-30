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
    const manage = tab === 'cdpCode' ? 'POST /api/v1/profiles/manage' : 'manage_profile';
    const assistance = isZh
        ? [
              '6. 优先使用任务上下文和已授权的工具。已有资料、付款方式或验证码处理流程能完成这一步时，直接继续。缺少必要的联系资料或卡片且没有已知来源时，可以尝试 Cabin 填写。用户指定来源时按其要求处理。',
              '若选用已获授权的 Cabin 身份资料，网站已适配时可用 ' +
                  manage +
                  ' 传 action=identity_catalog、profileId、origin 和 clientId。核对别名后用相同范围、action=use_identity、grantId 和最少的 fields 填写。只检查填写数量，不回读、不截图、不自动提交，失败不重试。避免用环境池替换指定身份。',
              '7. 若选择由 Cabin 桌面确认填写，可用 ' + manage +
                  '，只申请一次 action=request_fill，传原 profileId、地址栏顶层 origin（仅协议、域名、端口）。信用卡用 reason=card，联系资料用 reason=identity。即使有嵌套支付框也用商户来源，勿改申请身份或查 identity_catalog 找卡。可用 clientId=pi、codex、claude 或 other 标注客户端。已含表单预检，单独诊断可用 action=fill_check（不传 clientId）。本人确认本次填写，Cabin 只填不提交。勿提取私密文件或传卡片信息、选择器、页面内容。',
              '仅在选用 Cabin 填卡时，定位卡片字段前先用 ' + manage + '，仅传 action=card_mode 和原 profileId。只用返回的 fillMode，方式不符就停止。fillMode=form 时整表填写。非标准或分开的空白支付框可在申请前仅检查结构，给 fill_check 和 request_fill 附上相同的 cardHints。位置从 0 开始，逐层列出 iframe 序号，最后一项是所在文档全部 input、select、textarea 的合计序号（含隐藏控件）。不读取值，不截图，不猜测。无法核实位置时保留页面。',
              '逐项模式 fillMode=focused 先用 CDP 聚焦空卡号框，申请时加 placeholder={{CABIN:CARD_NUM}}，不传 cardHints。占位符只传给 Cabin，绝不输入网页。本人明确授权后，user_done 且 remaining 非空时重连原环境，在 2 分钟内逐项聚焦对应空框，每次只传 action=fill_field、原 profileId、requestId 和 remaining 中的一个 placeholder。CARD_EXP 或分开的 CARD_EXP_M、CARD_EXP_Y，安全码用 CARD_CVC。remaining 清空后结束。无法继续时用 action=cancel_fill 和原两个 ID 撤销剩余许可。失败不重试，不切换模式。',
              'pending 表示仍在保护页面。writing=true 表示正在填写，uncertain=true 表示已确认但填写结果未核实。此时报告 issue 提醒本人核对，勿催促选卡、重试或恢复连接。',
              'pending 且有 filled 时，已完成填写，尚未交回控制权。只提醒本人一次，核对并离开敏感页面后点 Cabin「已处理，继续」。保持本轮运行，每 15 秒查原申请状态，等到 user_done、declined 或 expired。不要以等待聊天回复代替轮询。',
              '若 user_done 且 resumedAfterFill=true，本人已选择填好后自动交还，立即重连原环境，不再等本人点继续。卡片页可能仍打开，严禁截图、读取敏感字段或重新填写。仅执行本人另行授权的后续动作，回执本身不授权提交或支付。',
              '8. 在授权范围内正常操作，不用上报进度。仅在无法继续或网站要求本人操作时，保留原页面并用 ' +
                  manage +
                  '，只传 action=request_assistance、原 profileId 和 reason=blocked。填卡受阻时先看 error.details.issue。需要手动填写时沿用原类别，reason 可选 identity、login 或 card，不传 origin 或 clientId。',
              'busy 或 ASSISTANCE_PENDING 等本人完成或拒绝旧申请，不重复申请。真实填卡会暂停当前环境的 CDP。pending 时即使收到 filled 也要暂停页面操作、录屏、读取和截图，仅用 action=assistance_status、原 profileId 和 requestId 查询。user_done 后才重连原环境复核结果，declined 或 expired 停止。不要读取保险库、剪贴板或敏感字段，不索取卡号、密码或验证码。',
          ].join('\n')
        : [
              '6. Use the task context and authorized tools first. Continue with supplied details, a configured payment method or an authorized verification flow when available. Cabin fills are optional when required contact or card details have no known source. Follow any source specified by the user.',
              'For preauthorized Cabin contacts on a participating site, use ' +
                  manage +
                  ' with action=identity_catalog, profileId, origin and clientId. Check the alias. Request action=use_identity with the same scope, grantId and minimal fields. Check the count only. Do not read back, capture, submit or retry. Never substitute a pool for a specified profile.',
              '7. For optional Cabin desktop review, use ' + manage +
                  ' with action=request_fill once, original profileId, top-level address bar origin (no path or query) and reason=card for a card or reason=identity for contact details. Keep the merchant origin even for embedded payment frames. Optional clientId is pi, codex, claude or other. Never switch to identity or identity_catalog to find a card. The request includes a check. Optional action=fill_check uses the same scope without clientId. Never extract private files or pass card data, selectors or page content. The user approves locally. Cabin fills only. Submission needs separate user authorization.',
              'For a Cabin card fill, before locating fields use ' + manage + ' with only action=card_mode and the original profileId. Use only the returned fillMode and stop on mismatch. For fillMode=form fill the whole form. For empty nonstandard or split card fields, inspect structure alone before handoff. Optional cardHints on fill_check and request_fill use the same zero-based iframe indices followed by the control index among all input, select and textarea elements, including hidden ones. Never read values, capture or guess. Preserve the page if positions are uncertain.',
              'For fillMode=focused first focus the empty number with CDP. Add placeholder={{CABIN:CARD_NUM}} to the request, omit cardHints. Send placeholders only to Cabin, never type them into the site. After explicit approval, on user_done with nonempty remaining reconnect to the same profile. Within two minutes focus each approved empty field and send only action=fill_field, original profileId, requestId and one placeholder from remaining. Use CARD_EXP or separate CARD_EXP_M and CARD_EXP_Y, and CARD_CVC for security code. Stop when remaining is empty. If blocked revoke unused fields with action=cancel_fill and both IDs. Never retry or switch modes on failure.',
              'While pending, writing=true means filling is in progress. With uncertain=true the owner already approved but filling was not confirmed. Report the fixed issue code and wait for manual review. Never request another card, retry or reconnect.',
              'For pending with filled, tell the owner once to review the site, leave the sensitive page and click Cabin “Done, resume”. Keep this turn active and poll the original request every 15 seconds until user_done, declined or expired. Do not wait for a chat reply instead of polling.',
              'On user_done with resumedAfterFill=true, reconnect to the same profile immediately. No further resume click is needed. The card page may still be open. Never capture, read back or refill it. Continue only separately authorized actions. The receipt never authorizes submission or payment.',
              '8. Continue authorized steps without reporting progress. Only when stuck or when the site requires the account holder, keep the page open and use ' +
                  manage +
                  ' with only action=request_assistance, original profileId and reason=blocked. Check error.details.issue on fill refusal. For manual entry use the original category (identity, login or card). Omit origin and clientId.',
              'On busy or ASSISTANCE_PENDING wait for the owner to finish or decline the previous request. Card review pauses CDP. While pending, even with a filled count, suspend all page actions, recording, snapshots and reads. Poll only action=assistance_status with the original profileId and requestId. Only after user_done reconnect to the same profile and verify the outcome. Stop on declined or expired. Never access the vault, clipboard or sensitive fields, or ask for card numbers, passwords or codes.',
          ].join('\n');

    if (tab === 'cdpCode') {
        return isZh
            ? [
                  '# Cabin AI-First 自动化编排规则（REST + Guarded CDP）',
                  '',
                  `- 控制面基地址：\`${baseUrl}\`（所有请求携带 \`Authorization: Bearer <ACCESS_TOKEN>\`）`,
                  '1. 用 `GET /api/v1/profiles?status=idle` 查找空闲环境。如果指定环境返回 `409 PROFILE_BUSY`，保留目标并等它空闲。',
                  '2. 后台静默启动：调用 `POST /api/v1/profiles/start`，传入 `{ "name": "<环境名>" }`；默认后台静默启动不抢焦点，且自动保护其他活跃默认槽会话。',
                  '3. 连接专属受保护端点：多任务并发时始终使用返回的 `data.wsEndpoint` 调用 `chromium.connectOverCDP`，并复用 `browser.contexts()[0]` 登录态（禁止新建无痕上下文）。键鼠与滚轮操作由网关自动拟人化整形。',
                  '4. 工具断连时先检查 `error.details` 和 `GET /api/v1/diagnostics`。不要因验证、拒绝或提交结果不明而换环境、换 IP、重启、导入 Cookie 或重新提交。',
                  '5. 任务完成后断开 CDP。等待本人操作时保留原有页面和浏览器。',
                  assistance,
              ].join('\n')
            : [
                  '# Cabin AI-First Agent Playbook (REST + Guarded CDP)',
                  '',
                  `- Control plane base URL: \`${baseUrl}\` (pass \`Authorization: Bearer <ACCESS_TOKEN>\` on every request).`,
                  '1. Use `GET /api/v1/profiles?status=idle` to find available profiles. On `409 PROFILE_BUSY` wait for a specifically requested profile to become idle.',
                  '2. Launch silently: call `POST /api/v1/profiles/start` with `{ "name": "<ProfileName>" }`. Launches in background without stealing OS focus or disrupting an active default-slot session.',
                  '3. Attach to profile-scoped Guarded CDP: for parallel tasks, always connect to `data.wsEndpoint` via `chromium.connectOverCDP` and reuse `browser.contexts()[0]` (never create incognito contexts). Keyboard, mouse, and wheel inputs are humanized automatically.',
                  '4. Inspect `error.details` and `GET /api/v1/diagnostics` on tool failures. Never switch profiles, rotate IPs, import cookies, restart or resubmit because of verification, rejection or an unknown submission result.',
                  '5. Disconnect CDP when finished. Keep the browser and original page open while waiting for the user.',
                  assistance,
              ].join('\n');
    }

    const pageMcpLabel =
        tab === 'devtoolsMcp' ? 'chrome-devtools' : 'playwright';

    return isZh
        ? [
              `# Cabin AI-First 自动化编排规则（cabin MCP + ${pageMcpLabel} MCP）`,
              '',
              '1. 用 `list_profiles(status="idle")` 查找空闲环境，或按 `name` 查找指定环境。指定环境返回 `409 PROFILE_BUSY` 时保留目标并等它空闲。',
              '2. 后台无感启动：调用 `start_profile(name="<环境名>")`；默认后台启动不抢夺系统焦点，也不会踢断其他正在运行的默认槽会话。',
              `3. 页面交互：固定默认槽配置（\`/devtools/browser\`）适用于单任务串行，切换目标时调用 \`switch_active_profile\`，随后使用 \`${pageMcpLabel}\` MCP 执行网页浏览、点击与填表；多 Agent 并发请各自连接 \`start_profile\` 返回的环境专属 \`wsEndpoint\`。Guarded CDP 网关会自动完成指纹保护与键鼠拟人化整形，严禁用 \`evaluate_script\` 强行调 \`el.click()\` 或伪造 \`MouseEvent 与 KeyboardEvent\`（会绕过整形且留下 \`isTrusted=false\`）；超过 100 字符的输入请改用 \`type_text\` 或分段输入。`,
              '4. 工具断连时先检查 `error.details` 和 `multichrome://diagnostics`。保留指定环境和页面。不要因验证、拒绝或提交结果不明而换环境、换 IP、重启、导入 Cookie 或重新提交。',
              '5. 任务完成后断开页面 MCP 的 CDP 连接。等待本人操作时保留原有页面和浏览器。',
              assistance,
          ].join('\n')
        : [
              `# Cabin AI-First Agent Playbook (cabin MCP + ${pageMcpLabel} MCP)`,
              '',
              '1. Use `list_profiles(status="idle")` or a specific `name`. On `409 PROFILE_BUSY` wait for a specifically requested profile to become idle.',
              '2. Launch in background: call `start_profile(name="<ProfileName>")` (launches without stealing OS focus and preserves an active default-slot session).',
              `3. Drive pages safely: the fixed default-slot \`/devtools/browser\` MCP config is for sequential single-task usage (call \`switch_active_profile\` before switching targets); for parallel agents, connect each task to the profile-scoped \`wsEndpoint\` returned by \`start_profile\`. Use \`${pageMcpLabel}\` MCP for navigation, clicks, and forms (Guarded CDP automatically protects fingerprints and humanizes keyboard, pointer, and wheel actions). Avoid \`evaluate_script\` \`el.click()\` or synthetic \`MouseEvent or KeyboardEvent\` dispatch (\`isTrusted=false\`); for >= 100-char fields, use \`type_text\` or chunked input.`,
              '4. Inspect `error.details` and `multichrome://diagnostics` on tool failures. Keep the original profile and page. Never switch profiles, rotate IPs, import cookies, restart or resubmit because of verification, rejection or an unknown submission result.',
              '5. Disconnect the page CDP session when finished. Keep the browser and original page open while waiting for the user.',
              assistance,
          ].join('\n');
}
