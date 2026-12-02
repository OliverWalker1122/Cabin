/**
 * Host Network Interface Discovery Driver (Layer 1).
 *
 * Uses zero-cost `os.networkInterfaces()` for instant Fail-Closed liveness checks
 * and augments interface metadata on Windows via a short-timeout PowerShell query
 * so physical NICs (e.g., Realtek 2.5GbE) are cleanly separated from TUN/VM virtual adapters.
 */
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { normalizeAndRankNetworkInterfaces } from '../domain/networkInterfacePolicy.js';

const execFileAsync = promisify(execFile);

/**
 * Snapshot currently active non-internal interfaces via `os.networkInterfaces()`.
 * Zero child process cost (< 1ms).
 */
export function collectOsNetworkInterfaces(
    readNetworkInterfaces = os.networkInterfaces,
) {
    const raw = readNetworkInterfaces() || {};
    const list = [];
    for (const [name, addresses] of Object.entries(raw)) {
        if (!Array.isArray(addresses)) continue;
        let hasIpv4 = false;
        let hasIpv6 = false;
        for (const addr of addresses) {
            if (!addr || addr.internal) continue;
            const fam = String(addr.family);
            if (fam === 'IPv4' || fam === '4') hasIpv4 = true;
            if (fam === 'IPv6' || fam === '6') hasIpv6 = true;
        }
        if (!hasIpv4 && !hasIpv6) continue;
        list.push({
            name,
            isUp: true,
            hasIpv4,
            hasIpv6,
        });
    }
    return list;
}

/**
 * Fast, synchronous-grade Fail-Closed check verifying that a bound adapter name
 * currently exists and holds at least one non-internal IP address.
 *
 * @param {string} interfaceName
 * @param {() => Record<string, any>} [readNetworkInterfaces]
 * @returns {boolean}
 */
export function isHostInterfaceAvailable(
    interfaceName,
    readNetworkInterfaces = os.networkInterfaces,
) {
    if (typeof interfaceName !== 'string' || !interfaceName.trim()) {
        return false;
    }
    const target = interfaceName.trim();
    const raw = readNetworkInterfaces() || {};
    const addresses = raw[target];
    if (!Array.isArray(addresses)) {
        return false;
    }
    return addresses.some((addr) => addr && !addr.internal && Boolean(addr.address));
}

async function queryWindowsAdapterMetadata(timeoutMs = 2500) {
    if (process.platform !== 'win32') return [];
    const script = [
        '$ErrorActionPreference = "SilentlyContinue"',
        '$routes = @(Get-NetRoute -AddressFamily IPv4 | Where-Object { $_.DestinationPrefix -eq "0.0.0.0/0" } | Select-Object -ExpandProperty InterfaceAlias -Unique)',
        '$adapters = @(Get-NetAdapter | ForEach-Object {',
        '  [PSCustomObject]@{',
        '    name = $_.Name',
        '    description = $_.InterfaceDescription',
        '    virtual = [bool]$_.Virtual',
        '    isUp = ($_.Status -eq "Up")',
        '    hasDefaultRoute = ($routes -contains $_.Name)',
        '  }',
        '})',
        '$adapters | ConvertTo-Json -Compress',
    ].join('; ');

    try {
        const { stdout } = await execFileAsync(
            'powershell.exe',
            [
                '-NoLogo',
                '-NoProfile',
                '-NonInteractive',
                '-Command',
                `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${script}`,
            ],
            {
                windowsHide: true,
                timeout: timeoutMs,
                maxBuffer: 256 * 1024,
            },
        );
        const trimmed = (stdout || '').trim();
        if (!trimmed) return [];
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
        return [];
    }
}

/**
 * List and rank host network interfaces (physical online adapters first).
 * Never exposes MAC addresses or private IP addresses.
 */
export async function listHostNetworkInterfaces({
    readNetworkInterfaces = os.networkInterfaces,
    queryWindowsMetadata = queryWindowsAdapterMetadata,
} = {}) {
    const osList = collectOsNetworkInterfaces(readNetworkInterfaces);
    const winMeta =
        process.platform === 'win32'
            ? await queryWindowsMetadata().catch(() => [])
            : [];
    return normalizeAndRankNetworkInterfaces([...winMeta, ...osList]);
}
