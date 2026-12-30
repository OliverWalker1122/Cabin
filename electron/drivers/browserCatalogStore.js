import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
    assertCatalogSuccessor, CATALOG_CLOCK_SKEW, CATALOG_MAX_BYTES, CATALOG_URL, catalogTime,
} from '../domain/browserCatalog.js';
import { loadKernelManifest } from '../domain/kernelPolicy.js';
import { verifyBrowserCatalog } from './browserCatalogSignature.js';
import { fetchOfficialGitHubText } from './githubProxyTransport.js';

const checkpoint = /^v1-([1-9]\d{0,15})-([0-9a-f]{64})\.json$/;

const pointer = 'accepted-v1';

function parseCheckpoint(name) {
    const match = checkpoint.exec(name);
    return match && { name, sequence: Number(match[1]), digest: match[2] };
}

function snapshots(directory) {
    let names;
    try {
        names = fs.readdirSync(directory);
    } catch (error) {
        if (error?.code === 'ENOENT') return { files: [] };
        throw error;
    }
    const files = names.map(parseCheckpoint).filter(Boolean).sort((a, b) => b.sequence - a.sequence);
    let pin;
    if (names.includes(pointer)) {
        const file = path.join(directory, pointer);
        const stat = fs.lstatSync(file);
        if (stat.isFile() && stat.size <= 128) pin = parseCheckpoint(fs.readFileSync(file, 'utf8'));
    }
    const newest = files[0];
    const latest = pin && (!newest || pin.sequence >= newest.sequence) ? pin : newest;
    const invalid = Boolean((names.includes(pointer) || newest) &&
        (!pin || pin.name !== latest.name || files[1]?.sequence === latest.sequence));
    return { files, latest, invalid };
}

function replaceFile(directory, name, text) {
    const staging = path.join(directory, randomUUID() + '.tmp');
    try {
        fs.writeFileSync(staging, text, { flag: 'wx', mode: 0o600, flush: true });
        fs.renameSync(staging, path.join(directory, name));
    } finally {
        fs.rmSync(staging, { force: true });
    }
}

// A separate high-water mark survives a lost snapshot. Require the pinned
// sequence, digest AND a valid signed file before using it on a new launch.
export class BrowserCatalogStore {
    constructor(directory, { fetchText = fetchOfficialGitHubText, now = Date.now, verifier = undefined } = {}) {
        this.verifier = verifier;
        this.directory = directory;
        this.fetchText = fetchText;
        this.now = now;
    }

    read() {
        if (this.state) return this.state;
        let latest;
        try {
            const disk = snapshots(this.directory);
            latest = disk.latest;
            if (disk.invalid) throw new Error();
            if (!latest) return this.state = { source: 'bundled' };
            const file = path.join(this.directory, latest.name);
            const stat = fs.lstatSync(file);
            if (!stat.isFile() || stat.size > CATALOG_MAX_BYTES) throw new Error();
            const catalog = verifyBrowserCatalog(fs.readFileSync(file, 'utf8'), this.verifier);
            if (catalog.sequence !== latest.sequence || catalog.digest !== latest.digest) throw new Error();
            return this.state = { source: 'verified', catalog };
        } catch {
            return this.state = { source: 'invalid', latest };
        }
    }

    snapshot() {
        const { source, catalog } = this.read();
        if (source === 'invalid') {
            return {
                status: { source }, canInstall: false,
                manifest: { ...loadKernelManifest(), fingerprintChromium: {}, browsers: [] },
            };
        }
        if (!catalog) return { status: { source }, canInstall: true, manifest: loadKernelManifest() };
        const { manifest, sequence, issuedAt, expiresAt } = catalog;
        const now = this.now();
        const expired = catalogTime(expiresAt) <= now || catalogTime(issuedAt) > now + CATALOG_CLOCK_SKEW;
        return {
            status: { source: expired ? 'expired' : source, sequence, issuedAt, expiresAt },
            canInstall: !expired,
            // Keep revocations and launch evidence for existing installations even offline.
            manifest: expired ? { ...manifest, suspendRecommendations: true } : manifest,
        };
    }

    async refresh(proxyAddress) {
        let text;
        try {
            if (proxyAddress !== undefined && !proxyAddress?.trim()) throw new Error();
            text = await this.fetchText(CATALOG_URL, {
                proxyAddress, maxBytes: CATALOG_MAX_BYTES, timeoutMs: 15000,
                signal: AbortSignal.timeout(20000),
            });
        } catch {
            throw new Error('无法下载浏览器版本清单，已保留本机清单');
        }
        const next = verifyBrowserCatalog(text, this.verifier);
        // No await between checking the current sequence and the atomic commit.
        const state = this.read();
        assertCatalogSuccessor(next, state.catalog, this.now());
        try {
            const { files, latest, invalid } = snapshots(this.directory);
            const prior = latest || state.latest;
            if (prior && (next.sequence < prior.sequence ||
                (next.sequence === prior.sequence && next.digest !== prior.digest))) throw new Error();
            const name = 'v1-' + next.sequence + '-' + next.digest + '.json';
            if (invalid || state.catalog?.digest !== next.digest || prior?.name !== name ||
                !files.some(file => file.name === name)) {
                fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
                replaceFile(this.directory, name, text);
                replaceFile(this.directory, pointer, name);
            }
            this.state = { source: 'verified', catalog: next };
            for (const old of files) {
                if (old.sequence < next.sequence) {
                    try { fs.unlinkSync(path.join(this.directory, old.name)); }
                    catch { /* Extra older snapshots are never selected. */ }
                }
            }
        } catch {
            throw new Error('浏览器版本清单缓存写入失败或版本冲突，已保留本机清单');
        }
    }
}
