import { randomUUID } from 'node:crypto';
import { assertBrowserUse, assertLaunchUnchanged, browserControl, hasProfileProxy } from '../domain/browserControl.js';
import { requestedUpgrade, sameStream } from '../domain/kernelUpdates.js';
import { isProfileRunningLocally } from '../drivers/profileLock.js';
import { createKernelSnapshot, removeKernelSnapshot, restoreKernelSnapshot } from '../drivers/kernelSnapshot.js';

// A failed filesystem operation must not expose local paths to IPC or logs.
function failure(error) {
    return error?.code ? new Error('无法完成内核升级文件操作，请检查空间、文件占用和访问权限') : error;
}

export class KernelUpgradeService {
    constructor({ repository, kernelService, settingsRepository, running, closeTrial, ensureProxy,
        checkLocal = isProfileRunningLocally }) {
        this.repo = repository;
        this.kernels = kernelService;
        this.settings = settingsRepository;
        this.running = running;
        this.closeTrial = closeTrial;
        this.ensureProxy = ensureProxy;
        this.checkLocal = checkLocal;
        this.busy = new Map();
        // Avoid concurrent large cold copies competing for the same free space.
        this.copyQueue = Promise.resolve();
    }

    async assertIdle(profile) {
        this.repo.assertKernelDataOwner(profile);
        if (this.running(profile.id) || (await this.checkLocal(profile.dataDir)).running) {
            throw new Error('环境仍在使用中，请关闭浏览器后重试');
        }
    }

    async cleanup(profile, state) {
        if (!state.garbage) return state;
        if (state.garbage === state.rollback?.token || state.garbage === state.operation?.token) {
            throw new Error('恢复点仍被引用，无法清理');
        }
        this.repo.assertKernelDataOwner(profile);
        await removeKernelSnapshot(profile, state.garbage);
        const next = { ...state, garbage: undefined };
        this.repo.commitKernelState(profile.id, profile.kernelId, next);
        return next;
    }

    async finish(profile, state, nextId, policy = undefined) {
        this.repo.commitKernelState(profile.id, profile.kernelId, state, nextId, policy);
        // The binding and recovery point are already durable. Failed cleanup
        // stays recorded, is retried, and blocks creating another copy.
        if (state.garbage) {
            try { await this.cleanup({ ...profile, kernelId: nextId }, state); }
            catch { /* cleanupPending remains visible until the next retry */ }
        }
    }

    async recover(profile, state) {
        const op = state.operation;
        const manual = op.kind === 'rollback';
        if (profile.kernelId !== (manual ? op.to : op.from) || !browserControl(op.provider).repository) {
            throw new Error('当前环境与恢复记录不符，已停止启动');
        }
        await this.assertIdle(profile);
        if (op.phase !== 'copying') {
            await restoreKernelSnapshot(profile, op, phase => {
                this.repo.commitKernelState(profile.id, profile.kernelId,
                    { ...state, operation: { ...op, phase } });
            }, () => this.assertIdle(profile));
        }
        await this.finish(profile, {
            ...state, pending: undefined, operation: undefined, garbage: op.token,
            rollback: manual ? undefined : state.rollback,
            failed: manual ? undefined : op.releaseId || op.to, deferred: undefined,
        }, op.from, manual ? 'pinned' : undefined);
    }

    // Destructive actions use the version and timestamp displayed in the
    // confirmation dialog so a stale window cannot undo a later upgrade.
    async manageSnapshot(id, action, expected) {
        if (this.busy.has(id)) throw new Error('内核正在变更，请稍后再试');
        const profile = this.repo.findActiveById(id);
        const state = this.repo.getKernelState(id);
        const point = state.rollback;
        if (!profile || state.operation || !point || expected.from !== point.from ||
            expected.to !== point.to || expected.at !== point.at || !['rollback', 'discard'].includes(action)) {
            throw new Error('恢复点已变更，请刷新后重试');
        }
        this.busy.set(id, point.from);
        try {
            await this.assertIdle(profile);
            const clean = await this.cleanup(profile, state);
            if (action === 'discard') {
                await this.finish(profile, { ...clean, rollback: undefined, garbage: point.token }, profile.kernelId);
                return;
            }
            if (profile.kernelId !== point.to) throw new Error('请先切回恢复点对应的内核版本');
            const previous = await this.kernels.verifyForLaunch(point.from);
            if (previous.provider !== point.provider) throw new Error('恢复版本的发行方不匹配');
            // Keep the original binding until the complete cold copy is back.
            // The first durable checkpoint is written before the first rename.
            await this.recover(profile, { ...clean, operation: { ...point, phase: 'trial', kind: 'rollback' } });
        } catch (error) {
            throw failure(error);
        } finally {
            this.busy.delete(id);
        }
    }

    async launch(id, options, start) {
        if (this.busy.has(id)) throw new Error('环境正在恢复，请稍后再试');
        const profile = this.repo.findActiveById(id);
        if (!profile || this.running(id) || (!profile.recoveryRequired && !profile.cleanupPending &&
            (!profile.kernelId || (!profile.pendingKernelId && profile.kernelUpdatePolicy !== 'auto')))) {
            return start();
        }
        const state = this.repo.getKernelState(id);
        this.busy.set(id, profile.kernelId);
        try {
            if (state.operation) {
                await this.recover(profile, state);
                // Never open a browser with a version the caller was not expecting.
                throw new Error('已恢复上次中断前的环境，请确认版本后重新启动');
            }
            let clean = state;
            if (state.garbage) {
                try { clean = await this.cleanup(profile, state); }
                catch { /* No further snapshots while space is unreclaimed. */ }
            }
            if (!profile.kernelId) return await start();
            const releases = this.kernels.getManagedReleases();
            const current = this.kernels.getReleaseForKernel(this.kernels.getKernel(profile.kernelId), releases) ||
                this.kernels.describeBinding(profile.kernelId);
            // Resolve local registration IDs through the trusted inventory.
            // The canonical release ID controls ordering and retry suppression.
            const pending = profile.pendingKernelId;
            const local = pending && !releases.some(item => item.id === pending)
                ? this.kernels.getReleaseForKernel(this.kernels.getKernel(pending), releases) : null;
            const target = requestedUpgrade(local ? { ...profile, pendingKernelId: local.id } : profile, current, releases);
            if (!target) return await start();
            if (clean.garbage) throw new Error('上次快照尚未清理，请检查磁盘或文件占用后重试');
            const binding = pending || this.kernels.preferredInstallation(target);
            this.busy.set(id, binding);
            return await this.trial(profile, clean, current, target, binding, options, start);
        } catch (error) {
            throw failure(error);
        } finally {
            this.busy.delete(id);
        }
    }

    async trial(profile, state, current, target, binding, options, start) {
        const { id, kernelId } = profile;
        const global = this.settings.getSettings().globalProxy;
        const useProxy = hasProfileProxy(profile, global?.enabled);
        assertBrowserUse(browserControl(target.provider, target), {
            proxyConfigured: useProxy, automation: Boolean(options?.automation),
        });
        const checkCurrent = () => {
            assertLaunchUnchanged(profile, this.repo.findActiveById(id),
                global, this.settings.getSettings().globalProxy);
            const live = this.kernels.getManagedReleases().find(item => item.id === target.id);
            if (!live?.installable || live.sha256 !== target.sha256 || (!profile.pendingKernelId && !live.recommended)) {
                throw new Error('启动期间内核准入状态已变更，请重新检查版本');
            }
        };
        await this.assertIdle(profile);
        const point = { token: randomUUID(), provider: target.provider, from: kernelId, to: binding, releaseId: target.id };
        const checkpoint = phase => this.repo.commitKernelState(id, kernelId, {
            ...state, operation: { ...point, kind: 'upgrade', phase },
        });
        let started = false;
        try {
            // An explicitly selected successor can rescue data from a revoked
            // build. Never launch the revoked binary, including on rollback.
            if (!current.revoked) await this.kernels.verifyForLaunch(kernelId);
            if (binding === target.id) await this.kernels.ensureUpgradeInstalled(target, async () => {
                const address = profile.proxyId ? await this.ensureProxy(profile.proxyId, id)
                    : profile.proxy || (global?.enabled ? global.address : undefined);
                checkCurrent();
                if (useProxy && !address?.trim()) throw new Error('无法使用环境代理，已取消内核下载');
                return address;
            });
            const installed = this.kernels.getReleaseForKernel(this.kernels.getKernel(binding));
            if (installed?.id !== target.id || !sameStream(current, installed)) {
                throw new Error('目标内核与已选版本不符');
            }
            await this.kernels.verifyForLaunch(binding);
            const copy = this.copyQueue.then(async () => {
                await this.assertIdle(profile);
                checkCurrent();
                point.at = new Date().toISOString();
                checkpoint('copying');
                return createKernelSnapshot(profile, point);
            });
            this.copyQueue = copy.then(() => {}, () => {});
            Object.assign(point, await copy);
            await this.assertIdle(profile);
            checkCurrent();
            checkpoint('trial');
            started = true;
            if (!await start(binding) || !this.running(id, binding)) {
                throw new Error('新版本未通过启动检查');
            }
            checkCurrent();
            await this.finish(profile, {
                ...state, pending: undefined, failed: undefined, deferred: undefined,
                rollback: point, garbage: state.rollback?.token,
            }, binding);
            return true;
        } catch (error) {
            if (started && this.running(id, binding)) await this.closeTrial(id);
            const live = this.repo.getKernelState(id);
            if (live.operation) await this.recover(profile, live);
            else this.repo.commitKernelState(id, kernelId, { ...state, failed: target.id, pending: undefined });
            throw failure(error);
        }
    }
}
