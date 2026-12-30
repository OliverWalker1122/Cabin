import { assertBrowserUse, browserControl, isKernelId } from '../electron/domain/browserControl.js';

// A version-specific L4 audit must not silently test the global default or
// allocate a second browser profile. Only the supervised preview cache is used.
export function parseLiveBuild(args, { envs, proxies, autoProxiesCount, viaMcp, engines }) {
    const values = args.filter(arg => arg === '--kernel-id' || arg.startsWith('--kernel-id='));
    if (!values.length) return null;
    const id = values[0].slice('--kernel-id='.length);
    if (values.length !== 1 || !isKernelId(id)) throw new Error('请指定唯一、完整的内核 ID');
    if (!viaMcp || envs.length || proxies.length + autoProxiesCount !== 1 ||
        !engines.includes('fingerprint-chromium')) {
        throw new Error('按版本验收仅支持一个代理、预览测试环境和受保护的 MCP 通道');
    }
    return id;
}

export function requireLiveBuild(kernels, id) {
    const build = kernels.getBoundKernel(id);
    if (!build || build.id !== id) throw new Error('测试目录缺少指定内核，请先完成该版本的桌面预览验收');
    assertBrowserUse(browserControl(build.provider, build), { automation: true, proxyConfigured: true });
    return build;
}

export function requireIdleFixture(profiles, build) {
    const [profile] = profiles;
    if (profiles.length !== 1 || profile.name !== 'Preview fixture' || profile.groupName !== 'E2E' ||
        profile.browserEngine !== 'fingerprint-chromium' || profile.isRunning || profile.proxyId ||
        profile.pendingKernelId || profile.recoveryRequired || profile.cleanupPending ||
        profile.failedKernelId || profile.deferredKernelId) {
        throw new Error('请先完成桌面预览验收并关闭测试窗口');
    }
    if (profile.kernelId !== build.id) throw new Error('预览测试环境绑定了其他版本，请先用指定版本完成桌面预览验收');
    return profile;
}
