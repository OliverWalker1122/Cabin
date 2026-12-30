import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { camouWindowArgs } from '../domain/camouConfig.js';

// Desktop-only Juggler transport. There is no public socket, general command
// dispatch API, script evaluation, context creation or remote profile access.
export function geckoArguments(directory, fingerprint) {
    return [
        '-no-remote', '-wait-for-browser', '-foreground', '-profile', directory, '-juggler-pipe',
        ...camouWindowArgs('camoucat', fingerprint), 'about:blank',
    ];
}

export function connectJuggler(child, timeoutMs = 20000) {
    const writer = child.stdio[3];
    const reader = child.stdio[4];
    if (!reader || !writer) throw new Error('Camoucat 控制通道不可用');
    const pending = new Map();
    const pages = new Map();
    const waiting = new Map();
    let counter = 0;
    let ended = false;
    let tail = '';
    function stop() {
        if (ended) return;
        ended = true;
        for (const entry of [...pending.values(), ...waiting.values()]) {
            clearTimeout(entry.timer);
            entry.reject(new Error('Camoucat 控制通道已断开'));
        }
        waiting.clear();
        pending.clear();
        pages.clear();
        writer?.destroy();
        reader?.destroy();
        tail = '';
    }
    child.once('error', stop);
    child.once('exit', stop);
    writer.on('error', stop);
    reader.on('error', stop);
    reader.once('end', stop);
    reader.once('close', stop);

    function frameReady(page) {
        const request = waiting.get(page.id);
        if (!request || !page.frameId) return;
        clearTimeout(request.timer);
        waiting.delete(page.id);
        request.resolve(page);
    }
    function receive(message) {
        if (message.id !== undefined) {
            const request = pending.get(message.id);
            if (!request || request.sessionId !== message.sessionId) return;
            pending.delete(message.id);
            clearTimeout(request.timer);
            if (message.error) request.reject(new Error('Camoucat 控制命令未完成'));
            else request.resolve(message.result);
            return;
        }
        const { method, params, sessionId } = message;
        if (method === 'Browser.attachedToTarget' && params?.targetInfo?.type === 'page' &&
            !params.targetInfo.browserContextId && params.sessionId && params.targetInfo.targetId) {
            pages.set(params.sessionId, { id: params.targetInfo.targetId, sessionId: params.sessionId });
        } else if (method === 'Browser.detachedFromTarget') {
            const page = pages.get(params.sessionId);
            const request = page && waiting.get(page.id);
            if (request) {
                clearTimeout(request.timer);
                waiting.delete(page.id);
                request.reject(new Error('Camoucat 控制命令未完成'));
            }
            pages.delete(params.sessionId);
        } else if (method === 'Page.frameAttached' && !params.parentFrameId) {
            const page = pages.get(sessionId);
            if (page) {
                page.frameId = params.frameId;
                frameReady(page);
            }
        }
    }
    reader.setEncoding('utf8');
    reader.on('data', chunk => {
        if (ended) return;
        const messages = (tail + chunk).split('\0');
        tail = messages.pop();
        if (tail.length > 16 * 1024 * 1024) return stop();
        for (const raw of messages) {
            if (!raw) continue;
            if (raw.length > 16 * 1024 * 1024) return stop();
            try {
                receive(JSON.parse(raw));
            } catch {
                return stop();
            }
        }
    });
    function wait(map, key, sessionId, ms = timeoutMs) {
        if (map.has(key)) return Promise.reject(new Error('Camoucat 控制命令未完成'));
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                map.delete(key);
                reject(new Error('Camoucat 控制通道超时'));
            }, ms);
            map.set(key, { resolve, reject, timer, sessionId });
        });
    }
    function send(method, params = {}, sessionId = undefined, ms = timeoutMs) {
        if (ended) return Promise.reject(new Error('Camoucat 控制通道已断开'));
        const id = ++counter;
        const response = wait(pending, id, sessionId, ms);
        try {
            writer.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
        } catch {
            stop();
        }
        return response;
    }
    return {
        async ready() {
            await send('Browser.enable', { attachToDefaultContext: true });
            const info = await send('Browser.getInfo');
            if (!/^Firefox\/\d+/.test(info?.version)) throw new Error('无法确认 Camoucat 控制通道');
        },
        async openUrl(url) {
            const parsed = new URL(url);
            if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
                throw new Error('仅支持 HTTP 或 HTTPS 链接');
            }
            const { targetId } = await send('Browser.newPage');
            if (!targetId || ended) throw new Error('Camoucat 控制通道不可用');
            const ready = wait(waiting, targetId);
            const current = [...pages.values()].find(page => page.id === targetId);
            if (current) frameReady(current);
            const { frameId, sessionId } = await ready;
            await send('Page.navigate', { frameId, url: parsed.href }, sessionId);
            return true;
        },
        async requestClose() {
            if (!ended) await send('Browser.close', {}, undefined, 5000).catch(() => {});
            stop();
        },
    };
}

// Two private pipes convey commands and replies on descriptors 3 and 4.
// The browser exits when the parent pipe disappears, including on a crash.
export async function launchCamoucat({ executablePath, directory, fingerprint, variables, permit, startupUrl }) {
    const args = geckoArguments(directory, fingerprint);
    const start = argv => spawn(executablePath, argv, {
        env: variables, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
    });
    const child = permit ? permit.spawn(args, start) : start(args);
    const finished = () => child.exitCode !== null || child.signalCode !== null;
    const exit = once(child, 'exit').catch(() => {});
    let control;
    try {
        control = connectJuggler(child);
    } catch (error) {
        if (!finished()) child.kill();
        throw error;
    }
    let closing;
    async function close() {
        if (closing) return closing;
        closing = (async () => {
            if (finished()) return;
            await control.requestClose();
            if (finished()) return;
            const timer = setTimeout(() => {
                if (!finished()) child.kill();
            }, 5000);
            const timeout = AbortSignal.timeout(10000);
            try {
                await once(child, 'exit', { signal: timeout });
            } finally {
                clearTimeout(timer);
            }
        })();
        return closing;
    }
    try {
        await control.ready();
        if (startupUrl) await control.openUrl(startupUrl);
        if (finished()) throw new Error('Camoucat 进程已退出');
        return { pid: child.pid, close, exit, openUrl: control.openUrl };
    } catch (error) {
        const status = child.exitCode;
        await close().catch(() => {});
        if (status !== null) throw new Error('Camoucat 进程在就绪前退出 (' + status + ')');
        throw error;
    }
}
