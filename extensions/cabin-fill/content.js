/* global chrome */
(() => {
    'use strict';
    if (window.top !== window) return;
    const zh = navigator.language.toLowerCase().startsWith('zh');
    const contact = new Set([
        'name',
        'given-name',
        'family-name',
        'tel',
        'email',
        'organization',
        'address-line1',
        'street-address',
        'address-line2',
        'address-level1',
        'address-level2',
        'postal-code',
        'country',
        'country-name',
    ]);
    const payment = new Set([
        'cc-name',
        'cc-given-name',
        'cc-family-name',
        'cc-number',
        'cc-exp',
        'cc-exp-year',
        'cc-exp-month',
        'cc-csc',
    ]);
    let layer;
    let firstButton;
    let generation = 0;
    let timeout;
    const hide = () => {
        generation++;
        clearTimeout(timeout);
        layer?.remove();
        layer = undefined;
        firstButton = undefined;
    };
    const send = (message) => chrome.runtime.sendMessage(message).catch(() => null);
    const show = async (event) => {
        const input = event.target;
        if (
            !event.isTrusted ||
            !(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) ||
            !input.form ||
            input.disabled ||
            input.readOnly ||
            input.matches(':disabled') ||
            !input.getClientRects().length ||
            (input.checkVisibility &&
                !input.checkVisibility({ opacityProperty: true, visibilityProperty: true })) ||
            document.hidden
        )
            return;
        const token = input.getAttribute('autocomplete')?.trim().toLowerCase().split(/\s+/).pop();
        const kind = payment.has(token)
            ? 'card'
            : contact.has(token) && input.type !== 'password'
              ? 'identity'
              : null;
        if (!kind) return;
        hide();
        const version = generation;
        const result = await send({ action: 'list', kind });
        if (
            version !== generation ||
            document.activeElement !== input ||
            document.hidden ||
            !result?.candidates?.length ||
            !input.isConnected
        )
            return;
        const bounds = input.getBoundingClientRect();
        const width = Math.min(310, Math.max(0, window.innerWidth - 20));
        const above =
            window.innerHeight - bounds.bottom < 180 &&
            bounds.top > window.innerHeight - bounds.bottom;
        const space = Math.floor((above ? bounds.top : window.innerHeight - bounds.bottom) - 14);
        if (width < 150 || space < 72) return;
        layer = document.createElement('div');
        layer.setAttribute('data-cabin-suggestions', '');
        const root = layer.attachShadow({ mode: 'closed' });
        layer.style.cssText =
            'all:initial!important;position:fixed!important;z-index:2147483647!important;width:' +
            width +
            'px!important;left:' +
            Math.max(10, Math.min(window.innerWidth - width - 10, bounds.left)) +
            'px!important;' +
            (above
                ? 'bottom:' + (window.innerHeight - bounds.top + 5)
                : 'top:' + (bounds.bottom + 5)) +
            'px!important';
        const style = document.createElement('style');
        style.textContent = `
            section{font:14px/1.4 system-ui,sans-serif;box-sizing:border-box;border-radius:12px;
                box-shadow:0 6px 24px #18242121;padding:6px;border:1px solid #d1dcd8;background:#fff;overflow:auto}
            header{padding:4px 8px;color:#296561;font-weight:650;font-size:12px}
            button{width:100%;text-align:left;display:flex;align-items:center;gap:8px;border:0;background:transparent;
                border-radius:7px;padding:10px 8px;color:#1e2d32;font:inherit;cursor:pointer}
            span{flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
            small{letter-spacing:.04em;font-variant-numeric:tabular-nums}
            button:hover,button:focus-visible{background:#e5f4f0;color:#064941;outline:0}
            @media(prefers-color-scheme:dark){
                section{background:#1e2426;border-color:#495255}header{color:#90d4c2}button{color:#f2f5f4}
                button:hover,button:focus-visible{background:#244940;color:white}
            }
            @media(forced-colors:active){button:focus-visible{outline:1px solid Highlight}}
        `;
        const menu = document.createElement('section');
        menu.style.maxHeight = Math.min(300, space) + 'px';
        const heading = document.createElement('header');
        heading.textContent = zh ? 'Cabin · 在桌面确认填写' : 'Cabin · Confirm on desktop';
        menu.append(heading);
        for (const item of result.candidates) {
            const button = document.createElement('button');
            button.type = 'button';
            const label = document.createElement('span');
            label.textContent = result.locked ? (zh ? '打开保险库' : 'Open vault') : item.title;
            button.append(label);
            if (item.last4) {
                const suffix = document.createElement('small');
                suffix.textContent = '•••• ' + item.last4;
                button.append(suffix);
            }
            button.addEventListener('click', (click) => {
                if (!click.isTrusted || version !== generation || !document.hasFocus()) return;
                click.preventDefault();
                click.stopPropagation();
                hide();
                void send({ action: 'select', kind, handle: item.handle });
            });
            firstButton ??= button;
            menu.append(button);
        }
        root.append(style, menu);
        document.documentElement.append(layer);
        timeout = setTimeout(hide, 40000);
    };
    document.addEventListener(
        'focusin',
        (event) => {
            if (event.target === layer) return;
            hide();
            void show(event);
        },
        true,
    );
    document.addEventListener(
        'pointerdown',
        (event) => {
            if (event.target === layer) return;
            if (document.activeElement === event.target) void show(event);
            else hide();
        },
        true,
    );
    document.addEventListener(
        'keydown',
        (event) => {
            if (event.key === 'Escape') hide();
            else if (event.key === 'ArrowDown' && layer && event.target !== layer) {
                event.preventDefault();
                firstButton?.focus();
            }
        },
        true,
    );
    document.addEventListener('input', hide, true);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('resize', hide);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    window.addEventListener('pagehide', hide);
})();
