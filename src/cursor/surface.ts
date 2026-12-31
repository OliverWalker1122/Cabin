import { CursorMotion, imageBox, type CursorPoint } from './motion';
import './surface.css';

// Only mounted in Cabin's own renderer or its sandboxed transparent window.
// Incoming points never cause a React render or a synchronous layout read.
export function createCursorSurface(root: HTMLElement, img?: HTMLImageElement, tile = false) {
    root.classList.add('cb-cursor-layer');
    root.innerHTML = `<span class="cb-pointer-pulse"></span>
        <span class="cb-pointer-position">
          <span class="cb-pointer-halo"></span>
          <svg viewBox="0 0 34 38" class="cb-pointer-arrow" aria-hidden="true">
            <path d="M3 3L30 20 18 21 12 33Z" fill="#693dea" stroke="#fff" stroke-width="2.6" stroke-linejoin="round"/>
          </svg>
          <span class="cb-pointer-label"></span>
          <span class="cb-pointer-wheel"></span>
        </span>`;
    const cursor = root.querySelector<HTMLElement>('.cb-pointer-position')!;
    const arrow = root.querySelector<SVGElement>('.cb-pointer-arrow')!;
    const chip = root.querySelector<HTMLElement>('.cb-pointer-label')!;
    const pulse = root.querySelector<HTMLElement>('.cb-pointer-pulse')!;
    const wheel = root.querySelector<HTMLElement>('.cb-pointer-wheel')!;
    const motion = new CursorMotion();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let idle = 0;
    let wheelTimer = 0;
    let box: ReturnType<typeof imageBox>;
    let lastSize = '';
    let wheelKey = '';
    let press: Animation | undefined;
    let ripple: Animation | undefined;
    let active = false;

    function schedule() {
        if (active && !frame) frame = requestAnimationFrame(paint);
    }

    function resize() {
        const width = root.clientWidth;
        const height = root.clientHeight;
        box = imageBox(
            width,
            height,
            img ? img.naturalWidth : width,
            img ? img.naturalHeight : height,
            tile,
        );
        root.classList.toggle('cb-cursor-small', tile && width < 270);
        root.classList.toggle('cb-cursor-tile', tile);
        schedule();
    }
    function imageReady() {
        const size = img?.naturalWidth + '/' + img?.naturalHeight;
        if (lastSize === size) return;
        lastSize = size;
        resize();
    }
    const observer = new ResizeObserver(resize);
    observer.observe(root);
    img?.addEventListener('load', imageReady);
    imageReady();

    function cue(p: CursorPoint) {
        if (!box) return;
        if (p.kind === 'down') {
            pulse.style.left = box.x + p.x * box.w + 'px';
            pulse.style.top = box.y + p.y * box.h + 'px';
            ripple?.cancel();
            press?.cancel();
            ripple = pulse.animate(
                [
                    { transform: 'scale(' + (reduced.matches ? 1 : 0.3) + ')', opacity: 1 },
                    { transform: 'scale(1)', opacity: 0 },
                ],
                { duration: 420, easing: 'ease-out' },
            );
            if (!reduced.matches) {
                press = arrow.animate(
                    [
                        { transform: 'scale(1)' },
                        { transform: 'scale(.76)', offset: 0.38 },
                        { transform: 'scale(1)' },
                    ],
                    { duration: 190, easing: 'ease-out' },
                );
            }
            cursor.classList.add('cb-pointer-down');
        } else if (p.kind === 'up') cursor.classList.remove('cb-pointer-down');
        else if (p.kind === 'wheel' && p.direction) {
            if (wheelKey !== p.direction) {
                wheelKey = p.direction;
                wheel.textContent = { up: '↑', down: '↓', left: '←', right: '→' }[p.direction];
            }
            clearTimeout(wheelTimer);
            wheelTimer = window.setTimeout(() => {
                wheel.textContent = wheelKey = '';
            }, 340);
        }
    }

    function paint(now: number) {
        frame = 0;
        const { position, pending, events } = motion.frame(now);
        if (pending) schedule();
        if (!box || !position) return;
        const x = box.x + position.x * box.w;
        const y = box.y + position.y * box.h;
        const outside = x < 0 || y < 0 || x > box.width || y > box.height;
        cursor.hidden = outside;
        if (!outside) {
            cursor.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
            if (chip.textContent !== position.label) chip.textContent = position.label;
            cursor.classList.toggle('cb-pointer-left', x > box.width - (tile ? 73 : 107));
            cursor.classList.toggle('cb-pointer-above', y > box.height - (tile ? 36 : 54));
            cursor.classList.toggle('cb-pointer-top', y < 24);
            cursor.classList.toggle('cb-pointer-edge-x', x > box.width - (tile ? 22 : 32));
            cursor.classList.toggle('cb-pointer-edge-y', y > box.height - (tile ? 25 : 36));
        }
        for (const event of events) cue(event);
        root.classList.add('cb-cursor-lit');
    }

    function clear() {
        active = false;
        cancelAnimationFrame(frame);
        frame = 0;
        clearTimeout(idle);
        clearTimeout(wheelTimer);
        motion.reset();
        ripple?.cancel();
        press?.cancel();
        wheel.textContent = wheelKey = '';
        chip.textContent = '';
        cursor.classList.remove('cb-pointer-down');
        root.classList.remove('cb-cursor-lit', 'cb-cursor-fade');
    }

    function push(points: CursorPoint[]) {
        if (!points.length) return clear();
        active = true;
        root.classList.remove('cb-cursor-fade');
        motion.push(points, performance.now(), reduced.matches);
        schedule();
        clearTimeout(idle);
        idle = window.setTimeout(() => {
            root.classList.add('cb-cursor-fade');
            idle = window.setTimeout(clear, 170);
        }, 2000);
    }

    function dispose() {
        clear();
        observer.disconnect();
        img?.removeEventListener('load', imageReady);
        root.replaceChildren();
    }

    return { push, dispose };
}
