import type { ManagedProxy } from '../types';

function address(value?: string) {
    if (!value) return;
    const raw = value.trim();
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(raw)) {
        const octets = raw.split('.').map(Number);
        if (octets.every((o) => o <= 255)) return octets.join('.');
    }
    if (!raw.includes(':') || !/^[0-9a-f:.]+$/i.test(raw)) return;
    try {
        // URL's IPv6 serializer canonicalizes upper case, zeroes and compression.
        const host = new URL('http://[' + raw + ']/').hostname;
        const mapped = /^\[::ffff:([0-9a-f]+):([0-9a-f]+)\]$/.exec(host);
        if (!mapped) return host;
        const hi = parseInt(mapped[1], 16);
        const lo = parseInt(mapped[2], 16);
        return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
    } catch {
        return;
    }
}

// Only compare current successful probes, never endpoint hostnames, stale
// results from stopped nodes, or two environments sharing one managed node.
export function duplicateExitCounts(proxies: ManagedProxy[]): ReadonlyMap<string, number> {
    const groups = new Map<string, Set<string>>();
    for (const { id, status, exitInfo } of proxies) {
        if (status !== 'running' || exitInfo?.status !== 'ready') continue;
        for (const value of [exitInfo.ip, exitInfo.ipv6]) {
            const ip = address(value);
            if (!ip) continue;
            let ids = groups.get(ip);
            if (!ids) groups.set(ip, (ids = new Set()));
            ids.add(id);
        }
    }
    const counts = new Map<string, number>();
    for (const ids of groups.values()) {
        if (ids.size < 2) continue;
        for (const id of ids) counts.set(id, Math.max(counts.get(id) ?? 0, ids.size));
    }
    return counts;
}
