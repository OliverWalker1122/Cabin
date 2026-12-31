import { createCursorSurface } from './surface';
import type { CursorPoint } from './motion';

const display = createCursorSurface(document.getElementById('cursor')!);
const bridge = (
    window as Window & {
        cabinCursor?: { subscribe: (receive: (points: CursorPoint[]) => void) => void };
    }
).cabinCursor;
bridge?.subscribe(display.push);
window.addEventListener('pagehide', display.dispose, { once: true });
