/**
 * Pure Network Interface Classification & Ranking Policy (Layer 0, Zero I/O).
 *
 * Classifies host network interfaces into physical adapters vs. virtual/TUN adapters
 * so the "Direct" bound-adapter outbound never tricks users into binding onto
 * Mihomo/Clash/sing-box TUN, Tailscale, VMware, or Hyper-V virtual adapters.
 */

const VIRTUAL_NAME_PATTERNS = [
    /^lo\d*$/i,
    /loopback/i,
    /\b(?:wintun|utun\d*|tun\d*|tap\d*)\b/i,
    /\b(?:mihomo|clash|meta\s*tunnel|sing-?box|v2ray|xray|nekoray|flclash|hiddify)\b/i,
    /\b(?:tailscale|wireguard|wg\d*|zerotier|zt[a-z0-9]+|openvpn|nordlynx|proton|mullvad|warp|cloudflarewarp)\b/i,
    /\b(?:vethernet|hyper-v|wsl|vmware|vmnet\d*|virtualbox|vboxnet\d*|docker\d*|br-[a-f0-9]+|veth[a-z0-9]*|virbr\d*|podman|kube|cni\d*|hamachi|radmin)\b/i,
    /^bridge\d*$/i,
    /^awdl\d*$/i,
    /^llw\d*$/i,
    /^anpi\d*$/i,
    /^ap\d+$/i,
];

const VIRTUAL_DESCRIPTION_PATTERNS = [
    /meta\s*tunnel/i,
    /wintun/i,
    /tailscale/i,
    /wireguard/i,
    /hyper-v/i,
    /vmware/i,
    /virtualbox/i,
    /virtual\s+(?:ethernet|adapter|network|switch|miniport)/i,
    /tap-windows|openvpn|zerotier|radmin|hamachi|vpn|tunnel|loopback|wan\s+miniport|bluetooth/i,
    /microsoft\s+wi-fi\s+direct/i,
];

/**
 * Determine whether a network interface looks like a virtual or TUN adapter.
 *
 * @param {{ name?: string, description?: string, virtual?: boolean }} iface
 * @returns {boolean}
 */
export function isLikelyVirtualInterface(iface) {
    if (!iface || typeof iface !== 'object') return true;
    if (iface.virtual === true) return true;
    const name = typeof iface.name === 'string' ? iface.name.trim() : '';
    const desc =
        typeof iface.description === 'string' ? iface.description.trim() : '';
    if (!name) return true;
    if (VIRTUAL_NAME_PATTERNS.some((re) => re.test(name))) {
        return true;
    }
    if (desc && VIRTUAL_DESCRIPTION_PATTERNS.some((re) => re.test(desc))) {
        return true;
    }
    return false;
}

/**
 * Normalize, classify, deduplicate, and rank host network interfaces for UI selection.
 * Physical online adapters with IPv4 + default route come first and receive `recommended: true`.
 *
 * @param {Array<{
 *   name: string,
 *   description?: string,
 *   virtual?: boolean,
 *   isUp?: boolean,
 *   hasIpv4?: boolean,
 *   hasIpv6?: boolean,
 *   hasDefaultRoute?: boolean,
 * }>} rawList
 */
export function normalizeAndRankNetworkInterfaces(rawList) {
    if (!Array.isArray(rawList)) return [];

    /** @type {Map<string, any>} */
    const merged = new Map();
    for (const item of rawList) {
        if (!item || typeof item !== 'object') continue;
        const name = typeof item.name === 'string' ? item.name.trim() : '';
        if (!name || name.length > 128) continue;

        const prev = merged.get(name);
        const description =
            typeof item.description === 'string' && item.description.trim()
                ? item.description.trim()
                : prev?.description || '';
        const explicitVirtual =
            typeof item.virtual === 'boolean'
                ? item.virtual
                : prev?.virtual;
        const isUp = Boolean(item.isUp || prev?.isUp);
        const hasIpv4 = Boolean(item.hasIpv4 || prev?.hasIpv4);
        const hasIpv6 = Boolean(item.hasIpv6 || prev?.hasIpv6);
        const hasDefaultRoute = Boolean(
            item.hasDefaultRoute || prev?.hasDefaultRoute,
        );

        merged.set(name, {
            name,
            description,
            virtual: explicitVirtual,
            isUp,
            hasIpv4,
            hasIpv6,
            hasDefaultRoute,
        });
    }

    const entries = Array.from(merged.values()).map((entry) => {
        const isVirtual = isLikelyVirtualInterface(entry);
        const isPhysical = !isVirtual;
        return {
            name: entry.name,
            description: entry.description,
            isPhysical,
            isUp: entry.isUp,
            hasIpv4: entry.hasIpv4,
            hasIpv6: entry.hasIpv6,
            hasDefaultRoute: entry.hasDefaultRoute,
            recommended: false,
        };
    });

    const score = (item) => {
        let s = 0;
        if (item.isPhysical) s += 1000;
        if (item.isUp) s += 200;
        if (item.hasDefaultRoute) s += 100;
        if (item.hasIpv4) s += 50;
        if (item.hasIpv6) s += 10;
        return s;
    };

    entries.sort((a, b) => {
        const diff = score(b) - score(a);
        if (diff !== 0) return diff;
        return a.name.localeCompare(b.name, 'zh-CN');
    });

    const bestPhysical = entries.find(
        (item) => item.isPhysical && item.isUp && (item.hasIpv4 || item.hasIpv6),
    );
    if (bestPhysical) {
        bestPhysical.recommended = true;
    }

    return entries;
}
