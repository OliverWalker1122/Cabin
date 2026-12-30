import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { createMcpHandler } from '../electron/transport/mcpServer.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const PROBE_PAGE_HTML = `<!doctype html>
<html><body style="margin:12px">
<div><input id="probe" aria-label="HumanProbeInput" type="text" autocomplete="off" /></div>
<div style="margin-top:14px"><button id="probeBtn" aria-label="HumanProbeBtn" type="button" style="padding:8px 16px">HumanProbeBtn</button></div>
<div style="height:2400px"></div>
<script>
  window.__resetProbe = () => {
    const el = document.getElementById('probe');
    el.value = '';
    window.__probe = {
      paste: 0,
      untrusted: 0,
      keyDowns: 0,
      maxDwell: 0,
      maxFlight: 0,
      lastActionAt: 0,
      downAt: {},
      mouseMoves: 0,
      clicks: 0,
      clickDwell: 0,
      mouseDownAt: 0,
      wheelEvents: 0,
      wheelDeltaY: 0,
    };
    el.focus();
  };
  window.__resetProbe();
  document.addEventListener('paste', (e) => {
    window.__probe.paste += 1;
    if (!e.isTrusted) window.__probe.untrusted += 1;
  }, true);
  document.addEventListener('mousemove', (e) => {
    if (!e.isTrusted) window.__probe.untrusted += 1;
    window.__probe.mouseMoves += 1;
  }, true);
  document.addEventListener('mousedown', (e) => {
    if (!e.isTrusted) window.__probe.untrusted += 1;
    window.__probe.mouseDownAt = performance.now();
  }, true);
  document.addEventListener('mouseup', (e) => {
    if (!e.isTrusted) window.__probe.untrusted += 1;
    if (window.__probe.mouseDownAt > 0) {
      window.__probe.clickDwell = Math.max(
        window.__probe.clickDwell,
        performance.now() - window.__probe.mouseDownAt,
      );
    }
  }, true);
  document.addEventListener('wheel', (e) => {
    if (!e.isTrusted) window.__probe.untrusted += 1;
    window.__probe.wheelEvents += 1;
    window.__probe.wheelDeltaY += e.deltaY;
  }, { capture: true, passive: true });
  document.getElementById('probeBtn').addEventListener('click', (e) => {
    if (!e.isTrusted) window.__probe.untrusted += 1;
    window.__probe.clicks += 1;
  });
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) window.__probe.untrusted += 1;
    if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
    const now = performance.now();
    if (window.__probe.lastActionAt > 0) {
      window.__probe.maxFlight = Math.max(window.__probe.maxFlight, now - window.__probe.lastActionAt);
    }
    window.__probe.lastActionAt = now;
    window.__probe.downAt[e.code || e.key] = now;
    window.__probe.keyDowns += 1;
  }, true);
  document.addEventListener('keyup', (e) => {
    if (!e.isTrusted) window.__probe.untrusted += 1;
    if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
    const start = window.__probe.downAt[e.code || e.key];
    if (start) {
      window.__probe.maxDwell = Math.max(window.__probe.maxDwell, performance.now() - start);
    }
  }, true);
</script>
</body></html>`;

async function verify(label, transport, check) {
    const client = new Client({ name: 'multichrome-offline-verification', version: '1' });
    try {
        await client.connect(transport);
        await check(client);
    } catch (err) {
        // Transport errors may include the temporary fixture's authenticated URL; preserve only safe reason.
        const detail = err instanceof Error ? err.message.replace(/\/t\/[^/\s]+/g, '/t/[REDACTED]') : '';
        throw new Error(label + ' client verification failed' + (detail ? `: ${detail}` : ''));
    } finally {
        await client.close().catch(() => {});
    }
}

function assertHumanizedProbe(label, snapshot, expectedValue, { expectClick = false } = {}) {
    const clickOk = !expectClick || (
        snapshot?.clicks >= 1 &&
        snapshot?.mouseMoves >= 2 &&
        snapshot?.clickDwell >= 14
    );
    if (
        !snapshot ||
        snapshot.value !== expectedValue ||
        snapshot.paste !== 0 ||
        snapshot.untrusted !== 0 ||
        snapshot.keyDowns < expectedValue.length ||
        snapshot.maxDwell < 8 ||
        snapshot.maxFlight < 10 ||
        !clickOk
    ) {
        throw new Error(
            `${label} humanization check failed: ${JSON.stringify(snapshot)}`,
        );
    }
}

export async function verifyMcpClients({ port, token, profileId, bridgePath, projectRoot, tempRoot }) {
    const origin = 'http://127.0.0.1:' + port;
    const ws = 'ws://127.0.0.1:' + port + '/t/' + encodeURIComponent(token) + '/devtools/browser/' + profileId;
    const stdio = (args, env = {}) => new StdioClientTransport({
        command: process.execPath, cwd: tempRoot, args, env, stderr: 'ignore',
    });
    const checkTools = async client => {
        const list = await client.listTools();
        if (list.tools.length !== 5) throw new Error('Unexpected tools');
        const response = await client.callTool({ name: 'list_profiles', arguments: { view: 'summary', limit: 1 } });
        if (response.isError || response.structuredContent?.profiles?.length !== 1) throw new Error('Missing profile');
    };
    await verify('HTTP', new StreamableHTTPClientTransport(new URL('/mcp', origin), {
        requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }), checkTools);
    await verify('stdio', stdio([bridgePath], { MULTICHROME_API_URL: origin, MULTICHROME_API_TOKEN: token }), checkTools);

    const probeServer = http.createServer((_, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(PROBE_PAGE_HTML);
    });
    probeServer.listen(0, '127.0.0.1');
    await once(probeServer, 'listening');
    const probeUrl = `http://127.0.0.1:${probeServer.address().port}/probe`;

    const waitForProfileIdle = async (timeoutMs = 5000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            const res = await fetch(`${origin}/api/v1/profiles?status=idle`, {
                headers: { Authorization: `Bearer ${token}` },
            }).catch(() => null);
            if (res?.ok) {
                const payload = await res.json().catch(() => null);
                const list = payload?.data?.profiles || [];
                if (list.some((item) => item.id === profileId)) {
                    return;
                }
            }
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error(`Timed out waiting for profile ${profileId} to return to idle between CDP clients`);
    };

    const withProbePage = async (fn, { createIfMissing = false } = {}) => {
        await waitForProfileIdle();
        const browser = await chromium.connectOverCDP(ws);
        try {
            const context = browser.contexts()[0];
            let page = context.pages().find((p) => p.url().startsWith(probeUrl));
            if (!page) {
                if (!createIfMissing) {
                    throw new Error(`Probe page ${probeUrl} not found`);
                }
                page = await context.newPage();
                await page.goto(probeUrl, { waitUntil: 'domcontentloaded' });
            }
            await page.bringToFront();
            return await fn(page);
        } finally {
            await browser.close().catch(() => {});
            await waitForProfileIdle().catch(() => {});
        }
    };

    try {
        // 1. Verify Quick-Connect Tab 1: CDP Script (`chromium.connectOverCDP` click + fill + pressSequentially)
        await withProbePage(
            async (probePage) => {
                await probePage.mouse.move(340, 260);
                await probePage.evaluate(() => window.__resetProbe());
                await probePage.locator('#probeBtn').click();
                await probePage.mouse.wheel(0, 420);
                await probePage.locator('#probe').fill('CdpFill');
                const cdpFillProbe = await probePage.evaluate(() => ({
                    value: document.getElementById('probe').value,
                    ...window.__probe,
                }));
                assertHumanizedProbe('CDP Script click + fill()', cdpFillProbe, 'CdpFill', { expectClick: true });
                if (cdpFillProbe.wheelEvents < 3 || Math.round(cdpFillProbe.wheelDeltaY) !== 420) {
                    throw new Error(`CDP Script momentum wheel check failed: ${JSON.stringify(cdpFillProbe)}`);
                }
                await probePage.evaluate(() => window.scrollTo(0, 0));

                await probePage.evaluate(() => window.__resetProbe());
                await probePage.locator('#probe').pressSequentially('CdpSeq');
                const cdpSeqProbe = await probePage.evaluate(() => ({
                    value: document.getElementById('probe').value,
                    ...window.__probe,
                }));
                assertHumanizedProbe('CDP Script pressSequentially()', cdpSeqProbe, 'CdpSeq');

                // Reset probe before disconnecting so Playwright MCP owns the sole CDP session
                await probePage.evaluate(() => window.__resetProbe());
            },
            { createIfMissing: true },
        );

        const binaries = path.join(projectRoot, 'node_modules');

        // 2. Verify Quick-Connect Tab 3: Playwright MCP (`@playwright/mcp` `browser_click` + `browser_type` over Guarded CDP)
        await verify(
            'Playwright MCP',
            stdio([path.join(binaries, '@playwright/mcp/cli.js'), '--cdp-endpoint', ws]),
            async client => {
                const listed = await client.listTools();
                if (!listed.tools.some(tool => tool.name === 'browser_tabs')) {
                    throw new Error('Missing browser_tabs tool');
                }
                const tabRes = await client.callTool({ name: 'browser_tabs', arguments: { action: 'list' } });
                if (tabRes.isError || !tabRes.content?.length) {
                    throw new Error('Could not list local tabs');
                }
                const tabText = (tabRes.content || []).map(item => item.text || '').join('\n');
                const probeTabLine = tabText.split('\n').find(line => line.includes('/probe'));
                const tabIdxMatch = probeTabLine?.match(/^\s*-\s*(\d+):/);
                if (tabIdxMatch) {
                    await client.callTool({
                        name: 'browser_tabs',
                        arguments: { action: 'select', index: Number(tabIdxMatch[1]) },
                    });
                }
                const snapRes = await client.callTool({ name: 'browser_snapshot', arguments: {} });
                const snapText = (snapRes.content || []).map(item => item.text || '').join('\n');
                const btnMatch = snapText.match(/HumanProbeBtn[^\n]*\[ref=([^\]]+)\]/);
                const btnTarget = btnMatch ? btnMatch[1] : '#probeBtn';
                const clickRes = await client.callTool({
                    name: 'browser_click',
                    arguments: {
                        element: 'HumanProbeBtn',
                        target: btnTarget,
                    },
                });
                if (clickRes.isError) {
                    throw new Error('browser_click returned error');
                }
                const postClickText = (clickRes.content || []).map(item => item.text || '').join('\n') || snapText;
                const refMatch = postClickText.match(/HumanProbeInput[^\n]*\[ref=([^\]]+)\]/);
                const target = refMatch ? refMatch[1] : '#probe';
                const typeRes = await client.callTool({
                    name: 'browser_type',
                    arguments: {
                        element: 'HumanProbeInput',
                        target,
                        text: 'PwMcp',
                    },
                });
                if (typeRes.isError) {
                    throw new Error('browser_type returned error');
                }
            },
        );
        const pwMcpProbe = await withProbePage(async (probePage) => {
            const snapshot = await probePage.evaluate(() => ({
                value: document.getElementById('probe').value,
                ...window.__probe,
            }));
            await probePage.evaluate(() => window.__resetProbe());
            return snapshot;
        });
        assertHumanizedProbe('Playwright MCP browser_click + browser_type', pwMcpProbe, 'PwMcp', { expectClick: true });

        // 3. Verify Quick-Connect Tab 2: Chrome DevTools MCP (`chrome-devtools-mcp` `click` + `fill` over Guarded CDP)
        await verify(
            'Chrome DevTools MCP',
            stdio([
                path.join(binaries, 'chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js'),
                '--wsEndpoint=' + ws,
                '--no-usage-statistics',
                '--no-performance-crux',
            ]),
            async client => {
                const listed = await client.listTools();
                if (!listed.tools.some(tool => tool.name === 'list_pages')) {
                    throw new Error('Missing list_pages tool');
                }
                const pagesRes = await client.callTool({ name: 'list_pages', arguments: {} });
                if (pagesRes.isError || !pagesRes.content?.length) {
                    throw new Error('Could not list local pages');
                }
                const structuredPages = pagesRes.structuredContent?.pages || [];
                const structuredMatch = structuredPages.find(p => String(p?.url || '').includes('/probe'));
                const pagesText = (pagesRes.content || []).map(item => item.text || '').join('\n');
                const probePageLine = pagesText.split('\n').find(line => line.includes('/probe'));
                const pageId =
                    typeof structuredMatch?.id === 'number'
                        ? structuredMatch.id
                        : probePageLine?.match(/^\s*(\d+):/)
                          ? Number(probePageLine.match(/^\s*(\d+):/)[1])
                          : null;
                if (pageId !== null) {
                    await client.callTool({
                        name: 'select_page',
                        arguments: { pageId },
                    });
                }
                const pageArg = pageId !== null ? { pageId } : {};
                const snapRes = await client.callTool({
                    name: 'take_snapshot',
                    arguments: { verbose: true, ...pageArg },
                });
                const snapText = (snapRes.content || []).map(item => item.text || '').join('\n');
                const btnUidMatch = snapText.match(/uid=([^\s]+)[^\n]*HumanProbeBtn/);
                const uidMatch = snapText.match(/uid=([^\s]+)[^\n]*HumanProbeInput/);
                if (!uidMatch || !btnUidMatch) {
                    const safePreview = snapText.replace(/https?:\/\/[^\s)]+/g, '[URL]').slice(0, 240);
                    throw new Error(`Could not find probe uids in DevTools MCP snapshot (pageId=${pageId}, snap=${safePreview})`);
                }
                const clickRes = await client.callTool({
                    name: 'click',
                    arguments: {
                        uid: btnUidMatch[1],
                        ...pageArg,
                    },
                });
                if (clickRes.isError) {
                    throw new Error('DevTools MCP click returned error');
                }
                const fillRes = await client.callTool({
                    name: 'fill',
                    arguments: {
                        uid: uidMatch[1],
                        value: 'DtMcp',
                        ...pageArg,
                    },
                });
                if (fillRes.isError) {
                    throw new Error('DevTools MCP fill returned error');
                }
            },
        );
        const dtMcpProbe = await withProbePage(async (probePage) => {
            const snapshot = await probePage.evaluate(() => ({
                value: document.getElementById('probe').value,
                ...window.__probe,
            }));
            await probePage.close().catch(() => {});
            return snapshot;
        });
        assertHumanizedProbe('Chrome DevTools MCP click + fill', dtMcpProbe, 'DtMcp', { expectClick: true });
    } finally {
        probeServer.closeAllConnections();
        await new Promise(resolve => probeServer.close(resolve));
    }
}

/** Exercise the exact unpacked entry point an external Node process uses. */
export async function verifyPackagedBridge(resources) {
    const handler = createMcpHandler({ backend: {} });
    const server = http.createServer(async (request, response) => {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const payload = await handler.handlePayload(JSON.parse(Buffer.concat(chunks).toString()));
        response.writeHead(payload ? 200 : 202, { 'Content-Type': 'application/json' });
        response.end(payload ? JSON.stringify(payload) : undefined);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
        const entry = path.join(resources, 'app.asar.unpacked', 'dist/electron/transport/mcpStdioBridge.js');
        await verify('Packaged stdio', new StdioClientTransport({
            command: process.execPath, args: [entry], stderr: 'ignore',
            env: { MULTICHROME_API_URL: 'http://127.0.0.1:' + server.address().port, MULTICHROME_API_TOKEN: '' },
        }), async client => {
            if ((await client.listTools()).tools.length !== 5) throw new Error('Packaged tool discovery failed');
        });
        const cli = path.join(resources, 'standalone', 'cli', 'cabin.mjs');
        await verify(
            'Packaged standalone CLI',
            new StdioClientTransport({
                command: process.execPath,
                args: [cli, 'mcp'],
                cwd: resources,
                stderr: 'ignore',
                env: {
                    MULTICHROME_API_URL: 'http://127.0.0.1:' + server.address().port,
                    MULTICHROME_API_TOKEN: '',
                },
            }),
            async (client) => {
                if ((await client.listTools()).tools.length !== 5)
                    throw new Error('Standalone tool discovery failed');
            },
        );
    } finally {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
}
