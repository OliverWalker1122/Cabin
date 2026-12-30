// Render only the three named fixtures from verify-headless. Nothing here
// captures the user's desktop, arbitrary pages, bearer, origins or real data.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const chapters = [
    [0, 'The prompt', 'Ask your agent to summarize three reports and flag any retries.'],
    [
        8,
        'Saved sessions',
        'Each profile has its own signed-in session on the same local test site.',
    ],
    [
        17,
        'Parallel start',
        'The CLI restarts three profiles. A local MCP client lists them and Playwright opens their reports.',
    ],
    [
        26,
        'One report URL',
        'The same address returns different results. North and East are ready. West returns HTTP 503.',
    ],
    [36, 'One retry', 'Reload the read-only report in West once. Its profile stays the same.'],
    [
        44,
        'The result',
        'North has 12 items, West has 7 and East has 5. Together they have 24 items to review.',
    ],
    [
        53,
        'Try it locally',
        'Run npm run demo:lab in the Cabin source checkout to try the synthetic workspaces.',
    ],
];
const stamp = (t) =>
    '00:' +
    String(Math.floor(t / 60)).padStart(2, '0') +
    ':' +
    String(t % 60).padStart(2, '0') +
    '.000';

// This function runs in a blank, isolated browser page. The film uses captures
// from the immediately preceding test and timings from the same run.
function draw({ index, t }) {
    const { reports, captures, launchMs, readyMs, chapters } = window.demo;
    const stage = document.querySelector('.stage');
    const pad = (n) => String(n).padStart(2, '0');
    document.querySelector('#chapter').textContent =
        pad(index + 1) + '   /   ' + chapters[index][1].toUpperCase();
    document.querySelector('.track').innerHTML = chapters
        .map((_, i) => '<i class="' + (i <= index ? 'active' : '') + '"></i>')
        .join('');
    const colors = ['#036958', '#c97833', '#346fb0'];
    const names = ['North', 'West', 'East'];
    const enter = (delay = 0, duration = 0.5) =>
        1 - (1 - Math.max(0, Math.min((t - delay) / duration, 1))) ** 3;
    const rise = (delay = 0) =>
        'opacity:' +
        enter(delay) +
        ';transform:translateY(' +
        Math.round(23 * (1 - enter(delay))) +
        'px)';
    const card = (i, which, detail, bad = false, delay = 0) => {
        const name = reports[i].name;
        const src = bad ? captures.error : captures[which][name];
        return (
            '<div class="shell" style="' +
            rise(delay) +
            '"><div class="window"><span><b style="background:' +
            colors[i] +
            '"></b>' +
            names[i] +
            '</span><span>Profile ' +
            pad(i + 1) +
            '</span></div>' +
            '<div class="frame"><img alt="" src="' +
            src +
            '"></div><div class="status ' +
            (bad ? 'warn' : '') +
            '">' +
            detail +
            '</div></div>'
        );
    };
    let html = '';
    if (index === 0) {
        const prompt =
            'Open the North, West and East reports. Total the items that need review and tell me which reports needed a retry.';
        html =
            '<h1>Three accounts.<br>One <b>browser task.</b></h1>' +
            '<p class="sub">Use your own agent with the browser profiles you already have.</p>' +
            '<div class="dark prompt"><div class="label">Example prompt for Codex</div><p>' +
            prompt.slice(0, Math.max(0, Math.floor((t - 0.7) * 29))) +
            '<span class="cursor">▏</span></p></div>';
    } else if (index === 1) {
        html =
            '<h2>Keep each account in its own profile.</h2><p class="sub">These three local workspaces are already signed in.</p>' +
            '<div class="grid">' +
            reports
                .map((_, i) => card(i, 'ready', 'Session saved', false, 0.45 + i * 0.45))
                .join('') +
            '</div>';
    } else if (index === 2) {
        const rows = [
            ['$ cabin doctor', 0],
            ['✓ Loopback API ready · ' + readyMs + ' ms', 0.55],
            ['$ cabin list', 1.25],
            ['  north    west    east', 1.7],
            ['$ cabin start --id &lt;profile-id&gt;', 2.45],
            ['✓ North    Connected', 3.3],
            ['✓ West     Connected', 3.65],
            ['✓ East     Connected', 4],
            ['3 started in ' + launchMs + ' ms', 4.7],
        ];
        html =
            '<div class="pair"><div><h2>Reopen all three <b>in parallel.</b></h2>' +
            '<p class="sub">The CLI starts each saved profile by ID. Playwright connects to each through its own endpoint.</p>' +
            '<code>3 profiles · 3 connections</code></div>' +
            '<div class="terminal"><div class="label">Run summary · local host</div>' +
            rows
                .map(
                    ([row, start], i) =>
                        '<p class="' +
                        (row.startsWith('$') ? '' : 'live') +
                        ([2, 4, 8].includes(i) ? ' space' : '') +
                        '" style="' +
                        rise(start) +
                        '">' +
                        row +
                        '</p>',
                )
                .join('') +
            '</div></div>';
    } else if (index === 3) {
        html =
            '<h2>Open the same URL in every profile.</h2><p class="sub">Each workspace serves its own report at <b>/demo/report</b>.</p>' +
            '<div class="grid">' +
            reports
                .map(({ count, recovered }, i) =>
                    card(
                        i,
                        'reports',
                        recovered ? '503 · Retry needed' : count + ' items · Ready',
                        recovered,
                        i * 0.5 + 0.2,
                    ),
                )
                .join('') +
            '</div>';
    } else if (index === 4) {
        const retry = t >= 3.2;
        html =
            '<div class="pair"><div><h2>Retry <b>West</b> once.</h2>' +
            '<p class="sub">The report is read-only. Reload the same page and keep the two completed reports.</p>' +
            '<code>' +
            (retry ? '7 items recovered' : 'Waiting for West…') +
            '</code></div>' +
            card(
                1,
                'reports',
                retry ? '200 · Report restored' : '503 · Temporarily unavailable',
                !retry,
                retry ? 3.2 : 0.1,
            ) +
            '</div>';
    } else if (index === 5) {
        const total = reports.reduce((sum, r) => sum + r.count, 0);
        html =
            '<h2>One report, with the retry recorded.</h2><p class="sub">All three workspace names matched their original profiles.</p>' +
            '<div class="lines">' +
            reports
                .map(
                    ({ count, recovered }, i) =>
                        '<div class="line"><strong>' +
                        names[i] +
                        ' studio</strong><div class="meter"><div style="width:' +
                        (100 * enter(0.35 + i * 0.36, 1.05) * count) / 12 +
                        '%;background:' +
                        colors[i] +
                        '"></div></div><span class="outcome">' +
                        (recovered ? '1 retry' : 'First try') +
                        '</span><span class="units">' +
                        count +
                        '</span></div>',
                )
                .join('') +
            '</div>' +
            '<div class="metric" style="' +
            rise(2.15) +
            '">Total items to review<span class="total">' +
            total +
            '</span></div>';
    } else {
        html =
            '<div class="end"><h1>Try it on <b>localhost.</b></h1><p class="sub">Start the fixture from the Cabin checkout. Use three test profiles.</p>' +
            '<div class="dark"><code>npm run demo:lab</code><p class="mono">Open each studio once, then visit /demo/report in all three.</p></div>' +
            '<p class="sub">github.com/OliverWalker1122/Cabin</p></div>';
    }
    stage.style.opacity = index ? Math.max(0.08, enter(0, 0.28)) : 1;
    stage.innerHTML = html;
    return Promise.all([...document.images].map((image) => image.decode())).then(() => undefined);
}

export async function renderFilm(tab, run) {
    const stage = await tab.context().newPage();
    const out = fileURLToPath(new URL('../site/cabin-lab', import.meta.url));
    const tmp = out + '.rendering.mp4';
    const template = await readFile(new URL('./lab-demo.html', import.meta.url), 'utf8');
    // Capture the complete document independent of the system viewport.
    await stage.setContent(template);
    const size = await stage.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.scrollHeight,
    ]);
    if (size[0] !== 1440 || size[1] !== 810) throw new Error('Unexpected layout');
    await stage.evaluate(
        (payload) => {
            window.demo = payload;
        },
        { ...run, chapters },
    );
    const encoder = spawn(
        '/usr/bin/ffmpeg',
        [
            '-hide_banner',
            '-loglevel',
            'error',
            '-y',
            '-f',
            'image2pipe',
            '-framerate',
            '24',
            '-vcodec',
            'png',
            '-i',
            '-',
            '-an',
            '-c:v',
            'libx264',
            '-threads',
            '4',
            '-preset',
            'medium',
            '-crf',
            '17',
            '-pix_fmt',
            'yuv420p',
            '-movflags',
            '+faststart',
            tmp,
        ],
        { stdio: ['pipe', 'ignore', 'ignore'], env: { PATH: '/usr/bin:/bin' } },
    );
    const finished = once(encoder, 'close');
    encoder.stdin.on('error', () => {});
    const send = async (buffer) => {
        if (encoder.stdin.destroyed) throw new Error('Encoder stopped');
        if (!encoder.stdin.write(buffer)) await once(encoder.stdin, 'drain');
    };
    let subs = 'WEBVTT\n\n';
    try {
        for (const [index, [start, chapter, subtitle]] of chapters.entries()) {
            const end = chapters[index + 1]?.[0] ?? 60;
            subs += stamp(start) + ' --> ' + stamp(end) + '\n' + subtitle + '\n\n';
            console.log('Cabin Lab · ' + chapter);
            // Repeat identical hold frames without repeated screenshots.
            const active = [5, 2.25, 5.5, 2, 4, 3, 0.45][index];
            let buffer;
            for (let i = 0; i < (end - start) * 24; i++) {
                const t = i / 24;
                if (t <= active && (index !== 4 || t < 1 || t >= 3.2)) {
                    await stage.evaluate(draw, { index, t });
                    buffer = await stage.screenshot({
                        type: 'png',
                        fullPage: true,
                        timeout: 10000,
                    });
                    if (buffer.readUInt32BE(16) !== 1440 || buffer.readUInt32BE(20) !== 810)
                        throw new Error('Unexpected screenshot size');
                    if (index === 1 && i === 48) await writeFile(out + '.png', buffer);
                }
                await send(buffer);
            }
        }
        encoder.stdin.end();
        if ((await finished)[0] !== 0) throw new Error('Video encoding failed');
        await rename(tmp, out + '.mp4');
        await writeFile(out + '.en.vtt', subs);
    } finally {
        encoder.stdin.destroy();
        if (encoder.exitCode === null && !encoder.signalCode) encoder.kill();
        await stage.close().catch(() => {});
        await rm(tmp, { force: true });
    }
}
