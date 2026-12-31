import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile, mkdir } from 'node:fs/promises';

// Production renderer, synthetic desktop IPC. No extra browser, access to a
// real profile, card, network or proxy. CDP streaming is tested separately.
function fixture() {
    const names = [
        'North Studio',
        'Tokyo Design',
        'Cloud Lab',
        'Berlin Lab',
        'West Studio',
        'Paris Review',
        'East Studio',
        'London QA',
        'Sydney Studio',
        'Bay Area',
    ];
    const captions = [
        '北美工作区',
        '产品设计',
        '云服务控制台',
        '德语站点测试',
        '西区数据报表',
        '法语站点测试',
        '东京工作区',
        '英语站点测试',
        '澳洲工作区',
        '北美工作区',
    ];
    const groups = ['工作室', '云服务', '本地化测试', '个人'];
    const events = new Map();
    const emit = (name, value) => {
        for (const handler of events.get(name) || []) handler({}, value);
    };
    const profiles = names.map((name, i) => ({
        id: 'profile-' + i,
        name,
        dataDir: '',
        notes: captions[i],
        tags: [],
        groupName: groups[[0, 0, 1, 2, 0, 2, 0, 2, 1, 3][i]],
        proxyId: 'node-' + i,
        createdAt: new Date(Date.now() - 86_400_000).toISOString(),
        lastUsed: new Date(Date.now() - i * i * 60000).toISOString(),
        isRunning: i < 4,
        activeCdpSessions: i < 2 ? 1 : 0,
    }));
    const proxies = names.map((_, i) => ({
        id: 'node-' + i,
        name: [
            '洛杉矶',
            '东京',
            '新加坡',
            '法兰克福',
            '西雅图',
            '巴黎',
            '大阪',
            '伦敦',
            '悉尼',
            '旧金山',
        ][i],
        mode: 'simple',
        protocol: 'socks5',
        status: i === 4 ? 'error' : 'running',
        host: 'localhost',
        port: 1080 + i,
        hasPassword: false,
        username: '',
        exitInfo: {
            status: 'ready',
            ip: '192.0.2.' + (i === 3 ? 3 : i + 1),
            latencyMs: 31 + i * 9,
            countryCode: ['US', 'JP', 'SG', 'DE', 'US', 'FR', 'JP', 'GB', 'AU', 'US'][i],
            city: [
                '洛杉矶',
                '东京',
                '新加坡',
                '法兰克福',
                '西雅图',
                '巴黎',
                '大阪',
                '伦敦',
                '悉尼',
                '旧金山',
            ][i],
        },
    }));
    const sessions = ['Pi', 'Codex'].map((client, i) => ({
        profileId: profiles[i].id,
        profileName: profiles[i].name,
        client,
        connectedMs: 4000,
        sessionId: 's' + i,
    }));
    let queue = [];
    const pointerListeners = new Set();
    const mock = (window.fixture = {
        commands: [],
        points: [],
        enlarged: false,
        cursor(id, x, y, kind = 'move', epoch = 0) {
            for (const receive of pointerListeners) {
                receive({
                    profileId: 'profile-' + id,
                    watchId: current,
                    generation: 2,
                    inputEpoch: epoch,
                    points: kind
                        ? [
                              {
                                  kind,
                                  x,
                                  y,
                                  time: performance.now(),
                                  label: id ? 'Codex' : 'Pi',
                                  direction: 'down',
                              },
                          ]
                        : [],
                });
            }
        },
        background(on) {
            publish('profile-0', false, 0, on);
        },
        async exerciseViewer() {
            // Simulate the renderer side of a sustained 30 Hz stream. Count
            // successful image decodes separately from the driver's throughput.
            const img = document.querySelector('.cb-viewer-stage img');
            const sent = 36;
            const decoded = new Set();
            const ready = new Set();
            const loaded = () => {
                const url = img.currentSrc;
                img.decode()
                    .then(() => {
                        decoded.add(url);
                        requestAnimationFrame(() => {
                            if (img.currentSrc === url) ready.add(url);
                        });
                    })
                    .catch(() => {});
            };
            visual(0, 1);
            img.addEventListener('load', loaded);
            try {
                const started = performance.now();
                for (let i = 0; i < sent; i++) {
                    publish('profile-0', false, (i + 1) % 2);
                    const remaining = started + ((i + 1) * 1000) / 30 - performance.now();
                    await new Promise((resolve) => setTimeout(resolve, Math.max(0, remaining)));
                }
                const elapsed = performance.now() - started;
                await new Promise((resolve) => setTimeout(resolve, 100));
                return {
                    sent,
                    decoded: decoded.size,
                    ready: ready.size,
                    elapsed,
                    final: ready.has(img.currentSrc),
                };
            } finally {
                img.removeEventListener('load', loaded);
            }
        },
        stopped: 0,
        imported: [],
        selection: null,
        hold() {
            queue = [
                {
                    profileId: 'profile-2',
                    requestId: 'review',
                    reason: 'card',
                    clientId: 'pi',
                    protected: true,
                    origin: 'https://checkout.example.test',
                    source: 'agent',
                    expiresAt: Date.now() + 500000,
                    filled: 3,
                },
            ];
            emit('profile-assistance-changed');
            emit('assistance-activity', { kind: 'assistance.filled', profileId: 'profile-2' });
        },
        clear() {
            queue = [];
            emit('profile-assistance-changed');
        },
        suspend() {
            emit('preview-closed');
        },
        pair() {
            profiles.forEach((profile, i) => {
                profile.isRunning = i < 2;
            });
            emit('chrome-status-changed');
        },
        solo() {
            profiles.forEach((profile, i) => {
                profile.isRunning = i === 0;
            });
            sessions.splice(1);
            emit('chrome-status-changed');
        },
    });
    localStorage.setItem(
        'multichrome.env.favorites',
        JSON.stringify(['profile-0', 'profile-1', 'profile-2']),
    );
    let handler;
    let seq = 0;
    let current;
    const visuals = new Map();
    function visual(i, phase = 0) {
        const key = i + ':' + mock.enlarged + ':' + phase;
        if (visuals.has(key)) return visuals.get(key);
        const { name } = profiles[i];
        const [width, height] = [
            [3440, 1440],
            [1320, 960],
            [1920, 1080],
            [1920, 1080],
        ][i];
        const downscale = mock.enlarged ? 1 : Math.min(1280 / width, 720 / height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(width * downscale);
        canvas.height = Math.round(height * downscale);
        const ctx = canvas.getContext('2d');
        const color = ['#076856', '#5848a2', '#364164', '#99572a'][i];
        ctx.fillStyle = ['#f0f7f0', '#f3f1fa', '#f0f4fb', '#fff5e5'][i];
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const scale = Math.min(canvas.width / 640, canvas.height / 360);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, canvas.width, 66 * scale);
        ctx.translate((canvas.width - 640 * scale) / 2, 0);
        ctx.scale(scale, scale);
        ctx.fillStyle = 'white';
        ctx.font = 'bold 25px sans-serif';
        ctx.fillText(name, 24, 43);
        ctx.font = '17px sans-serif';
        ctx.fillText('LOCAL REPORT', 465, 39);
        ctx.fillStyle = color;
        ctx.font = 'bold 32px sans-serif';
        ctx.fillText(['Weekly overview', 'Board activity', 'Requests', 'Reports'][i], 30, 126);
        for (let j = 0; j < 11; j++) {
            ctx.globalAlpha = 0.42 + j / 18;
            ctx.fillRect(30 + 53 * j, 310, 41, -34 - ((j * 41 + i * 79 + phase * 16) % 110));
        }
        const bytes = Uint8Array.from(atob(canvas.toDataURL('image/jpeg').split(',')[1]), (s) =>
            s.charCodeAt(0),
        );
        visuals.set(key, bytes);
        return bytes;
    }
    const publish = (profileId, controlled, phase = 0, background = false) => {
        const id = Number(profileId.split('-')[1]);
        const hidden = queue.some((r) => r.profileId === profileId);
        handler({
            watchId: current,
            profileId,
            seq: ++seq,
            inputEpoch: 0,
            generation: 2,
            controlled,
            state: hidden ? 'private' : background ? 'background' : 'live',
            capturedAt: background ? Date.now() : undefined,
            jpeg: hidden ? undefined : visual(id, phase),
        });
    };
    window.electronAPI = {
        on(name, fn) {
            if (!events.has(name)) events.set(name, new Set());
            events.get(name).add(fn);
        },
        removeListener(name, fn) {
            events.get(name)?.delete(fn);
        },
        chromeEnvironments: {
            getAll: async () => structuredClone(profiles),
            getEmptyGroups: async () => [],
            focusWindow: async () => true,
        },
        settings: {
            getSettings: async () => ({
                dataPath: 'D:\\Cabin\\Demo',
                theme: 'light',
                locale: 'zh-CN',
                palette: 'cabin',
                initialSetupCompleted: true,
            }),
            saveSettings: async () => true,
        },
        app: {
            platform: 'win32',
            getInfo: async () => ({ version: '0.23.0' }),
            setTheme: async () => true,
        },
        proxies: {
            list: async () => proxies,
            getCoreInfo: async () => ({ version: 'test', available: true }),
        },
        automation: {
            listSessions: async () => structuredClone(sessions),
            cliApproval: async () => null,
        },
        profileAssistance: { pending: async () => queue },
        profileImport: {
            choose: async () => ({
                ok: true,
                source: 'csv',
                ignored: true,
                ticket: 'demo',
                rows: ['Chicago', 'Copenhagen', 'North Studio'].map((name, i) => ({
                    row: i + 2,
                    name,
                    groupName: '设计',
                    tags: ['local'],
                    notes: '',
                    requiresProxy: i === 1,
                    issue: i === 2 ? 'existing' : undefined,
                })),
            }),
            apply: async (_, selection) => {
                mock.imported = selection;
                return { ok: true, created: selection.length, skipped: [] };
            },
            cancel: async () => {},
        },
        preview: {
            onPointer: (cb) => {
                pointerListeners.add(cb);
                return () => pointerListeners.delete(cb);
            },
            onFrame: (cb) => {
                handler = cb;
                return () => {
                    handler = null;
                };
            },
            watch: async (id, ids, enlarged) => {
                current = id;
                mock.enlarged = enlarged;
                ids.forEach((pid) => publish(pid, false));
                return true;
            },
            stop: async () => {
                mock.stopped++;
                return true;
            },
            action: async (req) => {
                mock.commands.push(req.action === 'input' ? req.input.kind : req.action);
                if (req.input?.kind === 'click') mock.points.push([req.input.x, req.input.y]);
                if (req.action !== 'input') publish(req.profileId, req.action === 'claim');
                return true;
            },
        },
    };
}

export async function verifyWorkbenchUi(page, screenshots) {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)));
    const origin = 'https://cabin.example.test';
    const dest = path.resolve('.tmp/ui-screenshots');
    if (screenshots) await mkdir(dest, { recursive: true });
    const capture = async (name) => {
        await page.evaluate(() => document.fonts.ready);
        await page.evaluate(
            () =>
                new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                ),
        );
        if (screenshots)
            await page.screenshot({
                path: path.join(dest, 'workspace-' + name + '.png'),
                animations: 'disabled',
            });
    };
    page.setDefaultTimeout(4500);
    await page.setViewportSize({ width: 1536, height: 954 });
    await page.route(origin + '/**', async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/') {
            const html = await readFile('dist/renderer/index.html', 'utf8');
            return route.fulfill({
                contentType: 'text/html; charset=utf-8',
                body: html.replace(
                    '<body>',
                    '<body><script>(' + fixture.toString() + ')()</script>',
                ),
            });
        }
        if (!/^\/assets\/[a-zA-Z0-9_-]+\.(?:js|css|svg)$/.test(url.pathname)) return route.abort();
        return route.fulfill({ path: path.join('dist/renderer', url.pathname) });
    });
    try {
        await page.goto(origin + '/');
        const btn = (name) => page.getByRole('button', { name, exact: true });
        await btn('AI 工作台').waitFor();
        await page
            .locator('table tbody')
            .getByText('North Studio', { exact: true })
            .first()
            .waitFor();
        await capture('B');
        // Reproduce the desktop layout at the reported size. Click the icons
        // themselves, so a decorative SVG cannot silently replace a control.
        await page.setViewportSize({ width: 1340, height: 820 });
        const sidebar = page.locator('#main-navigation');
        const allProfiles = sidebar.getByRole('button', { name: '全部环境', exact: true });
        const groupToggle = btn('环境分组');
        const workbench = btn('AI 工作台');
        const dock = page.locator('#ai-workbench');
        const checkListFrame = async () => {
            const frame = await page.locator('.mc-env-filters').evaluate((filters) => {
                const tabs = getComputedStyle(filters);
                const tools = getComputedStyle(document.querySelector('.mc-env-tools'));
                return {
                    inset: parseFloat(tabs.paddingLeft),
                    aligned:
                        tabs.paddingLeft === tools.paddingLeft &&
                        tabs.paddingRight === tools.paddingRight,
                    border: tools.borderLeftWidth,
                };
            });
            assert.ok(frame.inset > 0 && frame.aligned && frame.border === '1px');
        };
        const navWidth = async () => (await sidebar.boundingBox()).width;
        const originalWidth = await navWidth();
        const waitForRail = () =>
            page.waitForFunction(
                () => document.querySelector('#main-navigation')?.offsetWidth <= 64,
            );
        const waitForSidebar = () =>
            page.waitForFunction(
                (width) => document.querySelector('#main-navigation')?.offsetWidth === width,
                originalWidth,
            );
        const label = await allProfiles.innerText();
        assert.match(label, /全部环境/);
        assert.ok(originalWidth >= 160);
        await groupToggle.locator('svg').click();
        await sidebar.locator('button[title="工作室"]').click();
        await groupToggle.locator('svg').click();
        assert.equal(await groupToggle.getAttribute('aria-expanded'), 'false');
        assert.equal(await sidebar.locator('button[title="工作室"]').count(), 0);
        assert.equal(await page.locator('main h1').innerText(), '工作室');
        await sidebar.getByRole('button', { name: '代理', exact: true }).click();
        assert.equal(await allProfiles.innerText(), label);
        await allProfiles.click();
        await page.getByRole('heading', { name: '全部环境', exact: true }).waitFor();
        await page.mouse.move(0, 0);
        await capture('desktop');
        const toggle = await workbench.boundingBox();
        const rightInset = 1340 - toggle.x - toggle.width;
        assert.ok(rightInset >= 0 && rightInset < 32);
        await workbench.click();
        await dock.waitFor();
        await checkListFrame();
        assert.equal(await workbench.count(), 0);
        assert.equal(await btn('关闭工作台').getAttribute('aria-expanded'), 'true');
        assert.equal(await navWidth(), originalWidth);
        const panel = await dock.boundingBox();
        assert.ok(Math.abs(panel.x + panel.width - 1340) < 1);
        const close = await dock.locator('.cb-dock-toggle').boundingBox();
        assert.ok(Math.abs(close.y + close.height / 2 - toggle.y - toggle.height / 2) < 3);
        assert.ok(Math.abs(close.x + close.width - 1340) < 1);
        await page.mouse.move(0, 0);
        await capture('desktop-open');
        await btn('收起导航栏').click();
        await waitForRail();
        await page.mouse.move(0, 0);
        await capture('rail');
        await dock.locator('.cb-dock-toggle > svg').first().click();
        await dock.waitFor({ state: 'detached' });
        assert.equal(await workbench.getAttribute('aria-expanded'), 'false');
        await btn('展开导航栏').click();
        await waitForSidebar();
        await page.evaluate(() => window.fixture.pair());
        await btn('浅色模式，点击切换深色').click();
        await workbench.click();
        await page.waitForFunction(() => {
            const images = [...document.querySelectorAll('.cb-tile img')];
            return images.length === 2 && images.every((img) => img.complete && img.naturalWidth);
        });
        const tiles = await page.locator('.cb-tile img').evaluateAll((images) =>
            images.map((img) => ({
                ratio: img.naturalWidth / img.naturalHeight,
                width: img.clientWidth,
                height: img.clientHeight,
                fit: getComputedStyle(img).objectFit,
            })),
        );
        assert.ok(tiles[0].ratio > 2.3 && tiles[1].ratio < 1.5);
        assert.ok(tiles.every((img) => img.fit === 'cover'));
        assert.ok(Math.abs(tiles[0].width - tiles[1].width) <= 1);
        assert.equal(tiles[0].height, tiles[1].height);
        assert.equal(await page.evaluate(() => window.fixture.enlarged), false);
        await page.mouse.move(0, 0);
        await capture('mixed');
        await btn('收起导航栏').click();
        await waitForRail();
        await btn('关闭工作台').click();
        await page.reload();
        await btn('展开导航栏').waitFor();
        await waitForRail();
        await btn('展开导航栏').click();
        await waitForSidebar();
        await page.setViewportSize({ width: 1024, height: 720 });
        await workbench.press('Enter');
        await page.locator('#ai-workbench .cb-dock-toggle:focus').waitFor();
        await page.keyboard.press('Escape');
        await page.locator('main #ai-workbench-toggle:focus').waitFor();
        assert.equal(await dock.count(), 0);
        await page.setViewportSize({ width: 1536, height: 954 });
        const selectNorth = page.getByRole('checkbox', { name: '选择 North Studio', exact: true });
        const stopAll = btn('关闭全部 (4)');
        await stopAll.waitFor();
        await selectNorth.check();
        await btn('批量关闭').waitFor();
        assert.equal(await stopAll.count(), 0);
        await selectNorth.uncheck();
        await stopAll.waitFor();
        await btn('AI 工作台').click();
        await page.waitForFunction(() => document.querySelectorAll('.cb-tile img').length === 4);
        await page.waitForFunction(() =>
            [...document.querySelectorAll('.cb-tile img')].every(
                (image) => image.complete && image.naturalWidth > 0,
            ),
        );
        await capture('live');
        await page.evaluate(() => {
            window.fixture.cursor(0, 0.54, 0.57);
            window.fixture.cursor(1, 0.43, 0.38, 'wheel');
            window.fixture.cursor(2, 0.5, 0.5, 'move', -1);
        });
        await page.waitForFunction(
            () => document.querySelectorAll('.cb-tile .cb-cursor-lit').length === 2,
        );
        assert.equal(
            await page.locator('.cb-tile .cb-cursor-lit .cb-pointer-wheel').last().textContent(),
            '↓',
        );
        await capture('cursor-tiles');
        await page.evaluate(() => window.fixture.cursor(1, 0, 0, null));
        assert.equal(await page.locator('.cb-tile .cb-cursor-lit').count(), 1);
        await page.evaluate(() => window.fixture.background(true));
        const badge = page.locator('.cb-tile[data-preview-state="background"] .cb-background-time');
        await badge.waitFor();
        assert.match(await badge.textContent(), /后台 · \d{2}:\d{2}:\d{2}/);
        assert.equal(await page.locator('.cb-tile img').count(), 4);
        await capture('background');
        await page.evaluate(() => window.fixture.background(false));
        await badge.waitFor({ state: 'detached' });
        await page.evaluate(() => window.fixture.hold());
        await page.locator('.cb-preview-private').waitFor();
        assert.equal(await page.locator('.cb-tile img').count(), 3);
        assert.equal(await page.locator('.cb-assistance-host [role="status"]').count(), 1);
        assert.equal(await page.locator('[aria-label="本人处理"]').count(), 1);
        await capture('C');
        await btn('浅色模式，点击切换深色').click();
        await page.locator('html[data-theme="dark"]').waitFor();
        await page.mouse.move(0, 0);
        await capture('C-dark');
        await btn('深色模式，点击切换浅色').click();
        await page.locator('html[data-theme="light"]').waitFor();
        await page.mouse.move(0, 0);
        await page.setViewportSize({ width: 1200, height: 768 });
        await capture('laptop');
        assert.equal(
            await page.locator('main').evaluate((e) => e.scrollWidth > e.clientWidth + 1),
            false,
        );
        await btn('查看窗口 North Studio').click();
        await btn('1 项待处理').waitFor();
        const stage = page.locator('.cb-viewer-stage');
        await page.locator('.cb-resolution').getByText('3440 × 1440').waitFor();
        assert.equal(await page.evaluate(() => window.fixture.enlarged), true);
        assert.equal(
            await stage.locator('img').evaluate((img) => getComputedStyle(img).objectFit),
            'contain',
        );
        assert.equal(await stage.locator('textarea').count(), 0);
        await page.mouse.move(0, 0);
        await capture('viewer');
        await page.evaluate(() => window.fixture.cursor(0, 0.61, 0.29, 'down'));
        const marker = stage.locator('.cb-pointer-position');
        await marker.locator('.cb-pointer-label').filter({ hasText: 'Pi' }).waitFor();
        const aligned = await stage.evaluate((node) => {
            const picture = node.querySelector('img');
            const box = picture.getBoundingClientRect();
            const pointer = node.querySelector('.cb-pointer-position').getBoundingClientRect();
            const height = (box.width * picture.naturalHeight) / picture.naturalWidth;
            return (
                Math.abs(pointer.x - (box.left + box.width * 0.61)) < 1 &&
                Math.abs(pointer.y - (box.top + (box.height - height) / 2 + height * 0.29)) < 1
            );
        });
        assert.ok(aligned, 'Cursor is not aligned with the letterboxed viewer');
        await page.evaluate(() => window.fixture.cursor(0, 0.61, 0.29, 'up'));
        await capture('cursor-viewer');
        await page.evaluate(() => window.fixture.background(true));
        const stamp = page.locator('.cb-viewer-tools .cb-background-time');
        await stamp.waitFor();
        assert.ok(await btn('人工接管').isDisabled());
        assert.ok(await btn('定位原窗口').isEnabled());
        assert.equal(await stage.locator('textarea').count(), 0);
        assert.equal(await stage.locator('img').count(), 1);
        assert.deepEqual(await page.evaluate(() => window.fixture.commands), []);
        await capture('background-viewer');
        await page.evaluate(() => window.fixture.background(false));
        await stamp.waitFor({ state: 'detached' });
        assert.ok(await btn('人工接管').isEnabled());
        const playback = await page.evaluate(() => window.fixture.exerciseViewer());
        assert.ok(playback.final && playback.ready > 1 && playback.decoded <= playback.sent);
        console.log(
            `[workbench-ui] 3440x1440 synthetic IPC, decoded ${playback.decoded}/${playback.sent}, ready on animation frame ${playback.ready}, ${Math.round(playback.elapsed)} ms`,
        );
        await btn('人工接管').click();
        await btn('确认接管').click();
        const surface = page.locator('.cb-preview-input');
        await surface.waitFor();
        assert.equal(await stage.locator('.cb-cursor-layer').count(), 0);
        // With this ultrawide source there is blank space above the full picture.
        await surface.click({ position: { x: 50, y: 5 } });
        assert.deepEqual(await page.evaluate(() => window.fixture.commands), ['claim']);
        await surface.click();
        await page.keyboard.type('a');
        await page.keyboard.press('Backspace');
        await capture('takeover');
        assert.deepEqual(await page.evaluate(() => window.fixture.commands), [
            'claim',
            'click',
            'text',
            'key',
        ]);
        const [center] = await page.evaluate(() => window.fixture.points);
        assert.ok(center.every((v) => Math.abs(v - 0.5) < 0.005));
        await btn('按原始像素查看').click();
        await btn('适应窗口').waitFor();
        const size = await stage.evaluate((el) => {
            el.scrollTo(440, 260);
            const box = el.querySelector('img').getBoundingClientRect();
            return { width: box.width * devicePixelRatio, height: box.height * devicePixelRatio };
        });
        assert.ok(Math.abs(size.width - 3440) < 1 && Math.abs(size.height - 1440) < 1);
        const box = await stage.boundingBox();
        const x = box.x + 100;
        const y = box.y + 110;
        const image = await stage.locator('img').boundingBox();
        await page.mouse.click(x, y);
        const [, point] = await page.evaluate(() => window.fixture.points);
        assert.ok(Math.abs(point[0] - (x - image.x) / image.width) < 0.002);
        assert.ok(Math.abs(point[1] - (y - image.y) / image.height) < 0.002);
        const offset = () => stage.evaluate((el) => [el.scrollLeft, el.scrollTop]);
        const beforeWheel = await offset();
        await page.mouse.wheel(0, 120);
        await page.waitForFunction(() => window.fixture.commands.at(-1) === 'wheel');
        await capture('pixels');
        assert.deepEqual(await offset(), beforeWheel);
        await btn('适应窗口').click();
        await btn('结束接管').click();
        await btn('返回工作台').click();
        await btn('暂停预览').click();
        await page.waitForFunction(() => document.querySelectorAll('.cb-tile').length === 0);
        assert.ok(await page.evaluate(() => window.fixture.stopped > 0));
        await page.locator('.cb-empty-view button').click();
        await page.evaluate(() => window.fixture.clear());
        await page.evaluate(() => window.fixture.solo());
        await page.waitForFunction(() => document.querySelectorAll('.cb-tile img').length === 1);
        assert.equal(await page.evaluate(() => window.fixture.enlarged), false);
        await btn('查看窗口 North Studio').click();
        await btn('人工接管').click();
        await btn('确认接管').click();
        await surface.waitFor();
        const stops = await page.evaluate(() => window.fixture.stopped);
        await btn('返回工作台').click();
        await page.waitForFunction((n) => window.fixture.stopped > n, stops);
        await page.locator('.cb-tile img').waitFor();
        assert.equal(await page.locator('.cb-tile [data-controlled="true"]').count(), 0);
        await page.evaluate(() => window.fixture.suspend());
        await page.locator('.cb-empty-view button').waitFor();
        assert.equal(await page.locator('.cb-tile img').count(), 0);
        await btn('关闭工作台').click();
        await btn('导入环境').click();
        await page.getByRole('menuitem', { name: /导入环境/ }).click();
        await page.getByTestId('profile-import-choose').click();
        const proxy = page.locator('[data-import-row="3"] select');
        await proxy.selectOption('node-1');
        await capture('import');
        await page.getByTestId('profile-import-submit').click();
        await page.getByTestId('profile-import-result').waitFor();
        const rows = await page.evaluate(() => window.fixture.imported);
        assert.deepEqual(
            rows.map((row) => row.row),
            [2, 3],
        );
        assert.equal(rows[1].proxyId, 'node-1');

        // The blue overview uses the very same scoped counts and filters as Cabin.
        await page.setViewportSize({ width: 1340, height: 820 });
        await page.reload();
        await sidebar.getByRole('button', { name: '设置', exact: true }).click();
        const blue = page.locator('input[name="theme-palette"][value="professional"]');
        await blue.locator('..').click();
        await page.locator('html[data-palette="professional"]').waitFor();
        assert.ok(await blue.isChecked());
        await page.mouse.move(0, 0);
        await capture('professional-settings');
        await page.getByTestId('settings-tab-browser').click();
        const cursorSwitch = page.locator('#settings-ai-cursor');
        assert.ok(await cursorSwitch.isChecked());
        await page.locator('label[for="settings-ai-cursor"]').click();
        assert.equal(await cursorSwitch.isChecked(), false);
        await btn('还原').click();
        assert.ok(await cursorSwitch.isChecked());
        await capture('cursor-settings');
        await allProfiles.click();
        await page.setViewportSize({ width: 1920, height: 1080 });
        const meters = page.locator('html[data-palette="professional"] .mc-env-meter');
        await meters.first().waitFor();
        const scene = page.locator('.mc-env-overview .mc-env-orbit');
        const checkScene = async () => {
            const art = await scene.boundingBox();
            const stat = await meters.last().boundingBox();
            assert.ok(art && stat && art.width >= 180 && stat.x + stat.width < art.x);
        };
        await stopAll.waitFor();
        await checkListFrame();
        await checkScene();
        const tableRows = page.locator('table[aria-label="环境列表"] tbody tr');
        assert.equal(await tableRows.count(), 10);
        const readMeters = () =>
            meters.evaluateAll((nodes) =>
                nodes.map((meter) =>
                    Math.round((100 * meter.firstElementChild.clientWidth) / meter.clientWidth),
                ),
            );
        assert.deepEqual(await readMeters(), [100, 40, 20, 10]);
        await page.locator('.mc-env-overview button[data-status="running"]').click();
        assert.equal(await tableRows.count(), 4);
        await page.locator('.mc-env-overview button[data-status="all"]').click();
        if ((await groupToggle.getAttribute('aria-expanded')) === 'false')
            await groupToggle.click();
        await sidebar.locator('button[title="工作室"]').click();
        assert.deepEqual(await readMeters(), [100, 50, 50, 25]);
        await allProfiles.click();
        await stopAll.waitFor();
        await page.mouse.move(0, 0);
        await capture('professional');
        await btn('AI 工作台').click();
        await page.waitForFunction(() => {
            const previews = [...document.querySelectorAll('.cb-tile img')];
            return (
                previews.length === 4 && previews.every((img) => img.complete && img.naturalWidth)
            );
        });
        await checkListFrame();
        await checkScene();
        await page.mouse.move(0, 0);
        await capture('professional-open');
        await btn('浅色模式，点击切换深色').click();
        await page.locator('html[data-theme="dark"]').waitFor();
        await page.mouse.move(0, 0);
        await capture('professional-dark');
        await page.setViewportSize({ width: 1200, height: 768 });
        await checkListFrame();
        await scene.waitFor({ state: 'hidden' });
        assert.ok(
            await meters.evaluateAll((nodes) =>
                nodes.every((meter) => {
                    const stat = meter.parentElement;
                    return (
                        stat.scrollHeight <= stat.clientHeight &&
                        stat.scrollWidth <= stat.clientWidth
                    );
                }),
            ),
        );
        await page.emulateMedia({ forcedColors: 'active' });
        await meters.first().waitFor({ state: 'hidden' });
        assert.equal(await page.locator('.mc-env-overview strong:visible').count(), 4);
        await page.emulateMedia({ forcedColors: 'none' });
        // One maximized tile matches the common use case of watching a single
        // minimized profile from the Pro Blue desktop.
        await btn('深色模式，点击切换浅色').click();
        await page.locator('html[data-theme="light"]').waitFor();
        await page.setViewportSize({ width: 1340, height: 820 });
        await page.evaluate(() => window.fixture.solo());
        await page.locator('.cb-tile-grid[data-single="true"] img').waitFor();
        await page.evaluate(() => window.fixture.background(true));
        await badge.waitFor();
        await page.mouse.move(0, 0);
        await capture('professional-background');
        assert.deepEqual(errors, []);
        console.log(
            '[workbench-ui] navigation, sidebars, preview, concealment, takeover, migration and Pro Blue passed',
        );
    } catch (error) {
        await capture('error');
        if (errors.length) console.error('Synthetic renderer error', errors.slice(0, 2));
        throw error;
    }
}
