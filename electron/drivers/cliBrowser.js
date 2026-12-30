import { randomBytes } from 'node:crypto';
import { playwrightPage } from './browserPage.js';

function fail(code) {
    throw Object.assign(new Error(code), { code });
}

export function pageOrigin(raw) {
    try {
        const url = new URL(raw);
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password)
            return url.origin;
    } catch {
        /* non-web page */
    }
    return null;
}

export function parsePageCommand([name, ...args]) {
    const ref = /^e[a-f0-9]{12}-\d+$/;
    switch (name) {
        case 'tabs':
        case 'snapshot':
        case 'disconnect':
            if (!args.length) return { name };
            break;
        case 'goto':
            if (args.length === 1 && pageOrigin(args[0]) && args[0].length <= 4096)
                return { name, url: args[0] };
            break;
        case 'tab':
            if (args.length === 1 && /^t[0-9a-f]{12}$/.test(args[0])) return { name, tab: args[0] };
            break;
        case 'focus':
        case 'click':
            if (args.length === 1 && ref.test(args[0])) return { name, ref: args[0] };
            break;
        case 'fill':
        case 'select':
            if (
                args.length === 2 &&
                ref.test(args[0]) &&
                args[1].length <= 4096 &&
                !args[1].includes('{{CABIN:')
            )
                return { name, ref: args[0], text: args[1] };
            break;
        case 'press':
            if (
                args.length === 1 &&
                /^(Enter|Tab|Shift\+Tab|Escape|Backspace|Space|Arrow(Up|Right|Down|Left)|PageUp|PageDown|Home|End)$/.test(
                    args[0],
                )
            )
                return { name, key: args[0] };
            break;
        case 'scroll':
            if (args.length === 1 && ['up', 'down'].includes(args[0]))
                return { name, dy: args[0] === 'down' ? 640 : -640 };
            break;
    }
    fail('INVALID_INPUT');
}

const nonce = () => randomBytes(6).toString('hex');
const controls =
    'input:not([type=hidden]),textarea,select,button,a[href],[contenteditable=true],[role=button],[role=link],[role=checkbox],[role=combobox],[role=radio],[role=tab],[role=option],[role=menuitem],[tabindex="0"]';

// Runs read-only in the page. Do not collect form values, HTML, hrefs, or URL parameters.
function describe(el) {
    const tag = el.localName;
    const input = tag === 'input';
    const type = input ? el.type : tag;
    const tidy = (s) =>
        String(s || '')
            .replace(/(?:\d[ -]?){13,19}/g, '[redacted]')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 120);
    const label = tidy(
        el.getAttribute('aria-label') ||
            el.labels?.[0]?.innerText ||
            el.getAttribute('placeholder') ||
            el.getAttribute('name') ||
            (!input &&
                tag !== 'textarea' &&
                tag !== 'select' &&
                !el.isContentEditable &&
                el.innerText),
    );
    const sensitive =
        (input && ['password', 'file'].includes(type)) ||
        /(?:^|\s)(?:cc-\S+|one-time-code|current-password|new-password)/i.test(
            el.autocomplete || '',
        ) ||
        /card.?number|cv[vnc]|security.?code|password|密码|卡号|安全码/i.test(label);
    return {
        tag,
        type,
        label,
        sensitive: !!sensitive,
        disabled: !!el.disabled,
        ...(tag === 'select'
            ? {
                  options: Array.from(el.options)
                      .slice(0, 50)
                      .map((o) => tidy(o.label)),
              }
            : {}),
    };
}

function visibleText() {
    const walker = document.createTreeWalker(
        document.body || document.documentElement,
        NodeFilter.SHOW_TEXT,
    );
    let text = '',
        n = 0;
    while (walker.nextNode() && text.length < 5000 && ++n <= 3000) {
        const node = walker.currentNode;
        const el = node.parentElement;
        if (
            !el ||
            el.closest(
                'input,textarea,select,script,style,noscript,[contenteditable],[aria-hidden=true]',
            ) ||
            !node.data.trim() ||
            !el.getClientRects().length ||
            getComputedStyle(el).visibility !== 'visible'
        )
            continue;
        text += node.data.trim().slice(0, 600) + ' ';
    }
    return text
        .replace(/(?:\d[ -]?){13,19}/g, '[redacted]')
        .trim()
        .slice(0, 5000);
}

// Only connectOverCDP to the guarded profile route. Never launch a browser,
// create an incognito context or route through the default slot.
export class CliBrowser {
    constructor(connect) {
        this.connect = connect;
        this.refs = new Map();
        this.tabs = new Map();
    }
    currentOrigin() {
        return this.page && !this.page.isClosed() ? pageOrigin(this.page.url()) : null;
    }
    clear() {
        for (const { handle } of this.refs.values()) void handle.dispose().catch(() => {});
        this.refs.clear();
    }
    async close() {
        this.closed = true;
        this.clear();
        this.tabs.clear();
        await this.browser?.close().catch(() => {});
    }
    async attach() {
        if (this.closed) fail('SESSION_ENDED');
        if (this.browser) {
            if (!this.browser.isConnected()) fail('SESSION_ENDED');
            return;
        }
        const browser = await this.connect();
        if (this.closed) {
            await browser.close().catch(() => {});
            fail('SESSION_ENDED');
        }
        this.browser = browser;
        this.context = browser.contexts()[0];
        if (!this.context) fail('NO_TAB');
        browser.once('disconnected', () => {
            this.clear();
            this.tabs.clear();
        });
    }
    async snapshot(page, structureOnly) {
        this.clear();
        // A merchant can finish parsing long before its nested checkout has loaded.
        await page.waitForLoadState('load', { timeout: 3500 }).catch(() => {});
        const prefix = 'e' + nonce() + '-';
        const frames = [];
        let index = 0;
        const url = page.url();
        for (const frame of page.frames().slice(0, 48)) {
            const origin = pageOrigin(frame.url());
            if (!origin) continue;
            const elements = [];
            const text = structureOnly ? '' : await frame.evaluate(visibleText);
            const handles = await frame
                .locator(controls)
                .filter({ visible: true })
                .elementHandles();
            for (const handle of handles) {
                if (index >= 200) {
                    void handle.dispose().catch(() => {});
                    continue;
                }
                const info = await handle.evaluate(describe);
                const ref = prefix + ++index;
                this.refs.set(ref, { handle, info, page, frame, url: frame.url(), top: url });
                const { type, label, disabled, options } = info;
                elements.push({
                    ref,
                    type,
                    label,
                    ...(disabled ? { disabled } : {}),
                    ...(options ? { options } : {}),
                });
            }
            frames.push({ origin, ...(text ? { text } : {}), elements });
            if (index >= 200) break;
        }
        if (page.url() !== url) {
            this.clear();
            fail('STALE_REF');
        }
        return { frames, truncated: index >= 200 || page.frames().length > 48 };
    }
    async perform(action, structureOnly = false) {
        await this.attach();
        const pages = this.context.pages();
        for (const [id, p] of this.tabs) if (!pages.includes(p)) this.tabs.delete(id);
        for (const p of pages)
            if (!Array.from(this.tabs.values()).includes(p)) this.tabs.set('t' + nonce(), p);
        if (action.name === 'tabs')
            return {
                tabs: [...this.tabs].map(([tab, p]) => ({
                    tab,
                    origin: pageOrigin(p.url()),
                    selected: p === this.page,
                })),
            };
        if (action.name === 'tab') {
            this.page = this.tabs.get(action.tab);
            this.clear();
            if (!this.page) fail('NO_TAB');
            return { tab: action.tab, origin: pageOrigin(this.page.url()) };
        }
        if (!this.page && pages.length === 1) this.page = pages[0];
        if (!this.page || this.page.isClosed()) fail(pages.length > 1 ? 'MULTIPLE_TABS' : 'NO_TAB');
        const page = this.page;
        if (action.name === 'goto') {
            this.clear();
            await playwrightPage(page).navigate(action.url);
        } else {
            if (!pageOrigin(page.url())) fail('NOT_WEB_PAGE');
            if (action.name === 'snapshot') return this.snapshot(page, structureOnly);
            if (action.name === 'press') await page.keyboard.press(action.key);
            else if (action.name === 'scroll') await page.mouse.wheel(0, action.dy);
            else {
                const target = this.refs.get(action.ref);
                if (
                    !target ||
                    target.page !== page ||
                    page.url() !== target.top ||
                    target.frame.isDetached() ||
                    target.frame.url() !== target.url
                )
                    fail('STALE_REF');
                const { handle, info } = target;
                const current = await handle.evaluate(describe).catch(() => null);
                if (!current || JSON.stringify(info) !== JSON.stringify(current)) fail('STALE_REF');
                const opts = { timeout: 6000 };
                if (action.name === 'click') await handle.click(opts);
                else if (action.name === 'focus') {
                    await handle.scrollIntoViewIfNeeded(opts);
                    await handle.focus();
                } else if (action.name === 'select')
                    await handle.selectOption({ label: action.text }, opts);
                else if (action.name === 'fill') {
                    if (current.sensitive) fail('SENSITIVE_FIELD');
                    await handle.fill(action.text, opts);
                } else fail('INVALID_INPUT');
            }
        }
        return { done: true, origin: pageOrigin(page.url()) };
    }
}
