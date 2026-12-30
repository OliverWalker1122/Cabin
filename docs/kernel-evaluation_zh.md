# Cabin 浏览器内核升级与多内核评估

上游资料核对日期为 2026-12-30，接入与隔离测试更新至 2026-12-31（台北时间）。内置清单区分历史兼容、待评估、手动预览和正式推荐。桌面验收使用临时目录，未更改用户的默认内核和已有环境。

## 选型结论

**安全优先，安全审查通过后再比较指纹反跟踪效果。** 现阶段不自研内核，Cabin 的开发重点是通用接入接口。受管指纹内核只考虑已开源的具体版本。开源、来源可验证、安全更新及时、运行行为符合要求是四个独立问题。当前没有版本完成全部审查。**Moltskin 159 已排除**，不进入安装清单、下载列表或后续接入计划。下文保留原包取证记录。

| 版本 | 内核修改是否开源 | Cabin 处理 |
| --- | --- | --- |
| adryfish `158.0.8127.107` | **尚未公开**。作者计划随自己的 159 版公开补丁。 | 暂不收录。等实际补丁出现后重新核对。 |
| adryfish `150.0.7871.186`、`148.0.7778.215` | **已公开**。两个版本均可查对应的指纹补丁。 | 仅作历史兼容性对照。现有 148 不自动切换，新增敏感环境不建议选用。 |
| Camouwolf `158.0.8127.36-2` | 有固定提交的 [Chromium 补丁](https://github.com/CamouBrowser/camouwolf/tree/32558390972ebcb2cd4fae069a4cb668204508ef/browser/patches)及逐包构建证明。 | Windows 和 Linux x64 手动预览，支持代理和 Guarded CDP。 |
| Camoucat `159.0-beta.54` | 有固定提交的 [Firefox 补丁](https://github.com/daijro/camoucat/tree/a8198082e98b9772a6ae0f62a99922d45285a3e8/browser/patches)及逐包构建证明。 | Windows 和 Linux x64 手动预览，仅限无代理桌面交互。托管、手动和全局代理均会阻止启动，不提供 CDP。 |

**试用方式**　在「设置 → 组件 → 防关联浏览器」选择具体版本。安装或导入只登记文件，在新建环境或已关闭环境的详情中指定「绑定内核」并保存后才使用。优先新建空白测试环境。Camouwolf 和 Camoucat 在环境目录下分别使用 `.cabin-camouwolf` 和 `.cabin-camoucat`。切换发行方后需要单独登录，切回原内核可继续使用旧数据。每个目录都在同一本机用户权限下，目录分开不能阻止恶意程序读取其他文件。

正式桌面继续支持系统 Chrome。新环境优先使用及时更新的官方安装。审核一项受管指纹内核时，须同时核实具体源码、构建链、安装文件和实际运行行为。未来的系统 Edge 也应与受管指纹内核分列，不能凭底层采用 [Chromium](https://www.chromium.org/chromium-projects/) 就把整个发行版标成开源。

## 公开补丁与下载包的关系

浏览器分支通常只维护差异。固定 Chromium 或 Firefox 的上游提交，按顺序应用补丁，再加上新增文件、构建脚本、依赖和编译选项，就可以描述待编译的代码。无需在每个仓库重复存放整份上游源码。应确认所有影响成品的修改都可取得、有适用的开源许可，并检查构建时是否引入另一个无法核验的预编译组件。

| 要回答的问题 | 可以采用的证据 | 证据的局限 |
| --- | --- | --- |
| 收到的是哪个包 | 对实际下载文件计算 SHA-256，与 Cabin 事先审核并固定的值对照 | 同一发布者可以同时更新包和网页上的校验值。摘要不能说明编译输入。 |
| 谁发布或签署了它 | 验证 [Windows Authenticode](https://learn.microsoft.com/en-us/windows-hardware/drivers/install/authenticode) 等平台签名并匹配预期发布者 | 签名覆盖指定文件，不能说明源码内容及所有依赖。 |
| 哪个流程为这个包作证 | 验证[构建来源证明](https://docs.github.com/en/actions/concepts/security/artifact-attestations)，将产物摘要、仓库、提交、工作流和构建身份与预期值逐一比对 | 需要审查工作流是否实际编译了该版本，是否使用外部产物。签名只为证明中列出的事实背书。 |
| 能否由审查过的源码得到同一产物 | 独立环境按固定输入重新构建，按[可复现构建](https://reproducible-builds.org/docs/definition/)标准逐字节比对 | 若签名或时间戳造成差异，应预先定义并核验签名前产物到最终包的关系。只比对部分文件时，不能宣称整包复现。 |
| 使用它是否可接受 | 审查原生差异、依赖和安全更新记录，用隔离环境验证实际读写、外联及退出行为 | 即使成功复现，源码也可能含不安全逻辑。抽样测试无法排除所有隐藏行为。 |

对 Cabin 而言，最敏感的环节是浏览器处理已登录页面、Cookie 和表单输入的时刻。[Chromium 的沙箱](https://chromium.googlesource.com/chromium/src/+/main/docs/design/sandbox.md)有明确的进程边界。若浏览器本身不可信，凭据在磁盘上加密、代理不回退直连，都不能排除数据被浏览器经允许的网络连接发出。安全审查应覆盖进程权限、跨环境读取、联网目标、更新机制和证书验证。

## Windows x64 原包核验

### 历史取证记录（含已排除的 Moltskin）

在 Windows 上读取三个官方 ZIP 的完整字节，先核对 SHA-256，再用 .NET `PEReader` 只读检查包内 `chrome.exe` 和 `chrome.dll` 的 PE 证书表。148 还与 [Cabin 内置清单](../electron/domain/kernelManifest.json)比对，Moltskin 与[独立内核目录](https://github.com/yushui2022/Moltskin-Browser/blob/v1.0.21/chromium/kernels_catalog.json)比对。

| 独立包 | 实际字节数 | 实算 SHA-256（均与发布记录相符） |
| --- | ---: | --- |
| [adryfish 148.0.7778.215](https://github.com/adryfish/fingerprint-chromium/releases/tag/148.0.7778.215) | 189,767,686 | `9ef3f471b7a6641b4224532522b29141ce3746e27d55788d88e2fd951f362579` |
| [adryfish 150.0.7871.186](https://github.com/adryfish/fingerprint-chromium/releases/tag/150.0.7871.186) | 193,743,241 | `4d549c326e51ebbabf562fd365eb5380d9d4a81200da2c60f075c688d9a77e03` |
| [Moltskin 159.0.8154.113 v120](https://github.com/yushui2022/Moltskin-Browser/releases/tag/chromium-kernels) | 211,512,915 | `18ca60b624756e1455c66652b6c91a06a709815c010d42b8b8d24e5cba412014` |

三个包中这两个文件的证书表大小和偏移均为零，包内未见 `.cat` 文件。即这六个 PE 文件没有内嵌签名。未排查包外的[目录签名](https://learn.microsoft.com/en-us/windows/win32/secbp/understanding-pe-signatures)，结果不能推及其他安装器或其他平台。缺少签名也不能据此判定有恶意代码。

以三个实算摘要查询 GitHub 的存储库构建证明接口，均返回 404。[adryfish](https://github.com/adryfish/fingerprint-chromium/attestations) 和 [Moltskin](https://github.com/yushui2022/Moltskin-Browser/attestations) 的公开证明页也都为空。本次没有取得能把这些 ZIP 绑定到指定源码和工作流的证明。上游若使用其他证明渠道，可另行核实。

### Camouwolf 与 Camoucat

**维护关系和发布信任分开判断。** [CamouBrowser 官网](https://camoubrowser.com/)同时列出两款浏览器，明确 Camoucat 原名 Camoufox。[Camoucore 仓库](https://github.com/CamouBrowser/camoucore)说明两款启动器共用基础库。更直接的证据是两份构建证明所指的合并提交，[Camouwolf 3255839](https://github.com/CamouBrowser/camouwolf/commit/32558390972ebcb2cd4fae069a4cb668204508ef) 和 [Camoucat a819808](https://github.com/daijro/camoucat/commit/a8198082e98b9772a6ae0f62a99922d45285a3e8) 均将 `JWriter20` 列为作者。可以确认共同品牌与共同维护者，无法据此推断完整人员、发布权限或签名密钥相同。Cabin 按各自仓库与产物单独核验。

在 WSL Ubuntu 22.04 中下载并核验两个 **Windows x64** ZIP，使用 GitHub CLI 2.103.0 验证 [SLSA 构建来源证明](https://slsa.dev/spec/v1.2/verifying-artifacts/)。两份证明验签通过，实际字节摘要、签名声明中的文件名和摘要、上游仓库、预期工作流、源码提交与签署流程提交均匹配。两次签署均来自 GitHub 托管的运行器。

| 独立包 | 实际字节数 | 实算 SHA-256 | 来源证明与发布任务 |
| --- | ---: | --- | --- |
| [Camouwolf 158.0.8127.36-2](https://github.com/CamouBrowser/camouwolf/releases/tag/v158.0.8127.36-2) | 1,813,670,958 | `91157e661b4bdfcbbcea7fedf0114a32b7063cfab9a2035a98d2cbb01646511e` | [证明 87613971](https://github.com/CamouBrowser/camouwolf/attestations/87613971) · [任务 51989477909](https://github.com/CamouBrowser/camouwolf/actions/runs/51989477909) |
| [Camoucat 159.0-beta.54](https://github.com/daijro/camoucat/releases/tag/v159.0-beta.54) | 1,751,958,610 | `4270fb37df48e0c42b9bb9e01bd091f9660cbdb518575dc184c1c106aae1be20` | [证明 87666642](https://github.com/daijro/camoucat/attestations/87666642) · [任务 52191299252](https://github.com/daijro/camoucat/actions/runs/52191299252) |

两次任务均有成功的 Windows x64 构建和发布步骤。查看 [Camouwolf 发布流程](https://github.com/CamouBrowser/camouwolf/blob/32558390972ebcb2cd4fae069a4cb668204508ef/.github/workflows/release.yml#L245-L296)与 [Camoucat 发布流程](https://github.com/daijro/camoucat/blob/a8198082e98b9772a6ae0f62a99922d45285a3e8/.github/workflows/release.yml#L439-L507)可见，发布任务先取得构建产物，再为其出具证明。两次 `sign-windows` 任务均跳过，未另验这两包内各文件的 Authenticode。两个 ZIP 的目录分别列出 9 个、39 个 DLL。本节只记录 Windows ZIP。Linux 结果单列于下文。尚未独立重建或逐一验证工具链、依赖和中间产物。

<details>
<summary>复核这两份原包的命令</summary>

以下命令只读取指定 ZIP 并验证证明。两个发布流程均从 `refs/heads/main` 运行，命令另行限定了完整提交。每次升级应重新审核提交和实际工作流，不能从待验证的证明中直接照取所有预期值。参数说明见 [GitHub CLI](https://cli.github.com/manual/gh_attestation_verify)。

```sh
gh attestation verify camouwolf-158.0.8127.36-2-win.x86_64.zip \
  --repo CamouBrowser/camouwolf \
  --signer-workflow CamouBrowser/camouwolf/.github/workflows/release.yml \
  --source-digest 32558390972ebcb2cd4fae069a4cb668204508ef \
  --signer-digest 32558390972ebcb2cd4fae069a4cb668204508ef \
  --source-ref refs/heads/main --deny-self-hosted-runners \
  --predicate-type https://slsa.dev/provenance/v1 --format json

gh attestation verify camoucat-159.0-beta.54-win.x86_64.zip \
  --repo daijro/camoucat \
  --signer-workflow daijro/camoucat/.github/workflows/release.yml \
  --source-digest a8198082e98b9772a6ae0f62a99922d45285a3e8 \
  --signer-digest a8198082e98b9772a6ae0f62a99922d45285a3e8 \
  --source-ref refs/heads/main --deny-self-hosted-runners \
  --predicate-type https://slsa.dev/provenance/v1 --format json
```

核对返回的 `verificationResult.statement.subject` 中同一条记录的 `name` 和 `digest.sha256`。本次两份声明分别覆盖 13 和 6 个对象，其中各有一个与所核验的 Windows x64 原包完全匹配。

</details>

### 仅核对发布元数据的其他候选

按发布页登记的 Windows x64 归档摘要查询，[Fury Core 0.11.1](https://github.com/furyteamtop/fury-antidetect-browser/releases/tag/v0.11.1)、[AliasMode Chromium 159.0.8154.34 build 1](https://github.com/aliasmode/aliasmode-chromium/releases/tag/v159.0.8154.34-aliasmode.1) 与 [AliasMode Firefox 159.0-beta.43 r1](https://github.com/aliasmode/aliasmode-firefox/releases/tag/aliasmode-runtime-159.0-beta.43-r1) 均未在对应仓库查到匹配的 GitHub 构建证明。没有下载这三份归档。即使工作流文件中写有出具证明的步骤，也要核对目标包实际获得的证明。

### 安全更新需另查

Camouwolf 的[上游基线](https://github.com/CamouBrowser/camouwolf/blob/v158.0.8127.36-2/browser/upstream.sh)为 `158.0.8127.36`，Google 随后在 [158.0.8127.107/.108](https://chromereleases.googleblog.com/2026/12/stable-channel-update-for-desktop.html) 和 [159.0.8154.112/.113](https://chromereleases.googleblog.com/2026/12/stable-channel-update-for-desktop_01147941507.html) 发布了安全修复。Camoucat 的[上游基线](https://github.com/daijro/camoucat/blob/v159.0-beta.54/browser/upstream.sh)为 Firefox `159.0`，Mozilla 后续发布了 [159.0.1 高危修复](https://www.mozilla.org/en-US/security/advisories/mfsa2026-123/)和[更多安全更新](https://www.mozilla.org/en-US/security/advisories/)。

核验时应逐项确认后续安全修复是否适用于该分支，若适用，检查是否已升级或回移修复。发布日期新、主版本号相同、构建验签成功均不能替代这项检查。本次未完成修复覆盖审计，不据此断言任一分支存在某个具体漏洞。

## 当前接入与核验结果

[受控清单](../electron/domain/kernelManifest.json)记录了以下组合的归档大小与 SHA-256、主程序入口及摘要、解压后文件树摘要。[逐包复核脚本](../scripts/verify-kernel-package.mjs)已对下列全部七个包执行。表中条目数含包内相对链接，按浏览器运行根目录计算。Windows、Linux 和 macOS 的结论不能互用。

| 发行版 | Windows x64 | Linux x64 | macOS arm64 | GitHub 构建来源 |
| --- | --- | --- | --- | --- |
| adryfish 148.0.7778.215 | 76 项，已运行 | 673 项，只核文件 | 464 项，只核 DMG 内应用包 | 未取得，仅保留历史兼容 |
| Camouwolf 158.0.8127.36-2 | 2,079 项，桌面启动与 CDP | 2,087 项，离线 CDP 及 Guarded CDP | 未收录 | Windows 和 Linux 都已验签 |
| Camoucat 159.0-beta.54 | 2,350 项，桌面启动与 Juggler | 2,330 项，离线 Juggler 和 BiDi | 未收录 | Windows 和 Linux 都已验签 |

上游 [Camouwolf 的授权说明](https://github.com/CamouBrowser/camouwolf/blob/v158.0.8127.36-2/LICENSE.md)单独限制随包字体的再分发。源码许可不自动涵盖这些文件。Cabin 不打包或镜像这些浏览器。

### 桌面适配验收

[Windows 受监督测试](../scripts/verify-desktop-kernel.mjs)按原包导入、绑定、打开本机测试页、关闭、重启、读取先前保存的网页数据、复核文件树的顺序运行。Camouwolf 先通过本机模拟 HTTP 代理访问，再保持目标服务器可达并关闭代理。导航报错，目标直连次数为零。Camoucat 使用无代理回环测试页。两者都核对法语、台北时区和页面可见核心数。代理拒绝和桌面专用限制在 Camoucat 创建进程前验证。受监督启动通过本机账户计数检查，本次没有 Windows Security 事件日志审计。这里不包含公网网站或真实代理验收。

[原生配置](../electron/domain/camouConfig.js)只发送已适配的字段。两个发行方都使用自己的语言、时区与窗口选项。Camoucat 和 Linux Camouwolf 的测试页可读到设定的 6 核。Windows Camouwolf 测得主机核心数，保留该行为，界面如实标注。adryfish 的种子、平台、品牌和开关不直接套用。这组测试不能证明指纹具有唯一性、稳定性或反跟踪能力。

[设置页验收](../scripts/verify-configuration-settings.mjs)还覆盖真实原包导入、全局代理冲突阻止创建且保留原设置、文件篡改检测与同版本修复。Windows 双引擎 L2 通过 31/31，UI 通过 46/46，其中原生前台交接子项因应用未持有前台而跳过。嵌套框架与授权测试通过。

[复用测试](../scripts/preview-fixture.mjs)用一个固定环境先运行 Camouwolf，再切换到 Camoucat，随后不提供压缩包切回 Camouwolf，移除测试原包后再次复用 Camoucat。环境目录始终只有一个，每个发行方保留一份安装，重测时复核文件树。原生数据按发行方隔离。每轮只接受本轮生成的页面回执和存储标记，旧标签页不能让新用例误判通过。测试盘与固定诊断槽的设置见[本机验收说明](verification_zh.md#windows-本机浏览器测试)。

### Linux 断网实验

在 WSL Ubuntu 22.04 x64 内运行原生 Linux 浏览器。每次先核对已解压的文件树，随后由 [Bubblewrap 测试脚本](../scripts/verify-linux-kernel.mjs)隔离文件系统和网络。浏览器只有合成资料和回环网络。未加载实际用户目录、桌面凭据、外部代理或外网网站。

三个组合均完成导航、标题读取、PNG 截图和点击。先启动未绑定代理的浏览器，确认能直达目标，解析不存在的测试域名时能观察到 DNS 请求。再用全新浏览器经模拟 HTTP 代理访问两个不同的测试域名，停止代理后重复导航，要求访问失败且目标收不到直连请求。下表只统计绑定代理的阶段，DNS 接收器在独立网络空间中向本地查询返回 NXDOMAIN。

| Linux x64 实际组合 | HTTP 代理请求 | 绑定后及断线后的目标直连 | 本机名无映射时的 DNS | 加入隔离 hosts 映射后 |
| --- | ---: | ---: | --- | --- |
| Camouwolf / CDP | 2 | 0 | 0 | 0 |
| Camoucat / Playwright Juggler | 2 | 0 | 2 次本机名 A 查询 | 0 |
| Camoucat / WebDriver BiDi | 2 | 0 | 2 次本机名 A 查询 | 0 |

**Camouwolf 另通过了一轮受保护连接测试。** 在同一隔离条件下启动第三个浏览器，使用 Cabin 的[托管代理参数](../electron/domain/managedProxyArgs.js)和[真实 CDP 中继](../electron/transport/cdpGuardRelay.js)。无授权和并发占用分别返回 401 和 409，新建隐身上下文被拦截。截图与框架内点击成功。模拟人工接管后断开连接，接管期间拒绝重连，释放后恢复原标签页。模拟代理异常通知后断开会话，再连接返回 503。这一轮新增 1 个代理请求，合计 3 个，未观察到目标直连和 UDP。环境注册、接管状态和代理健康通知由测试提供，未验证完整桌面启动、真实故障检测和长期运行。

**Camoucat 在没有本机名映射时未通过零泄露要求。** 两种协议均查找合成主机名 `cabin-lab`。未观察到被访问域名的本地解析。只改变沙箱的 `/etc/hosts` 后查询消失，不能要求用户修改系统 hosts 来换取安全性。对 Juggler、BiDi 分别用 `strace -k` 复核回环 DNS 连接，两次查询的调用栈都经过随包的 `libnspr4.so` 和系统 `gethostbyname_r`。可对照 [Mozilla NSPR 的主机名查询实现](https://github.com/mozilla/gecko-dev/blob/master/nsprpub/pr/src/misc/prnetdb.c#L547-L604)。调用栈没有给出更上层组件，尚不能确认具体触发点。测试未覆盖公网出口、完整 WebRTC、QUIC、全部后台联网、跨环境读取、长期运行与反跟踪效果。

另以 `--desktop` 在隔离的 Linux 环境执行实际 [Juggler 管道适配器](../electron/drivers/camoucat.js)，两次无代理启动验证配置和持久化。此测试的代理阶段仍由实验用 Playwright 驱动执行。加 `--map-hostname` 的对照只改沙箱内的映射，不能据此开放代理。

### 桌面行为

| 环节 | 已实现的行为 |
| --- | --- |
| 版本来源 | [清单策略](../electron/domain/kernelPolicy.js)按发行方、版本、修订、操作系统和架构选包。源码公开是准入条件。API 返回顺序不能改变准入状态。没有推荐版本时，首次引导跳过指纹内核。 |
| 安装与启用 | [内核服务](../electron/services/kernelService.js)在解压前检查归档大小和摘要，解压到独立目录并校验运行文件树，最后原子更新安装清单。安装只登记。未知压缩包拒绝解压，未识别的本地 Chromium 程序只能登记，不能设为默认或启动。 |
| 环境绑定 | [环境仓库](../electron/repositories/environmentRepository.ts)保留 `browserEngine`，以 `kernelId` 固定发行版。旧指纹环境首次迁移沿用原默认 ID。没有默认时保留未绑定状态。默认更换只影响之后创建且未指定版本的指纹环境。克隆、备份、恢复、回收站保留引用。 |
| 启动与修复 | [启动适配器](../electron/drivers/browserAdapter.js)在启动前按内置摘要复核入口及[文件树](../electron/drivers/kernelIntegrity.js)，覆盖文件内容、相对路径和链接目标。组件页也可主动校验。校验失败时保留绑定，停止相关环境后重新导入同一发行版，可在新目录恢复且保留原目录，也可在详情中明确改选。仍被引用的版本不能移除。校验不涵盖系统动态库、文件权限和校验后到执行前的并发替换。 |
| 控制接口 | [能力表](../electron/domain/browserControl.js)选择协议。系统 Chrome、adryfish 和 Camouwolf 使用 Guarded CDP。Camoucat 只向桌面提供私有 Juggler 管道，不开调试端口，不把连接交给 CLI、REST 或 MCP，也不会回退到其他浏览器。[BiDi 适配实验](../electron/drivers/browserPage.js)仍限离线测试。 |
| 发布证明 | 维护者用 GitHub CLI 校验签名并[检查声明](../electron/domain/kernelProvenance.js)。客户端使用内置记录和已经验签的[独立版本清单](browser-catalog_zh.md)，启动时不依赖在线查询。在「设置 → 组件」展开浏览器详情，可打开对应提交的源码补丁和已有的构建证明，或复制归档 SHA-256。维护者仍要保护 Cabin 发布物和本机安装目录。 |

## 一个环境如何升级和回滚

**安装包全局复用，升级决定归每个环境。** 每个可用构建由发行方、上游版本、包修订、平台和架构一起确定。Cabin 保存环境实际绑定的 `kernelId`，另存升级策略和待升级目标。安装第二个版本、更改默认内核或更改新建策略，都不会改写已有环境。

```text
Cabin 内置规则 + 独立签名清单 ── 来源、准入、推荐、撤销
                ↓
        本机共享的版本库 ── 每个构建只安装一次
                ↓
        环境选择内核和策略 ── 运行中继续用当前版本
                ↓
        下次启动前核验 → 冷备份 → 试启动 → 就绪后提交绑定
                                      └→ 失败时恢复原数据和绑定
```

| 用户选择 | 当前 A 版，同一内核有推荐 B 版时 |
| --- | --- |
| 提醒确认（默认） | 环境列表显示可升级。确认后安排在下次启动尝试 B。 |
| 自动跟随推荐版 | 下一次启动时检查并按需安装 B。不会自动切换品牌、内核家族或控制协议。 |
| 固定版本 | 继续使用 A。仍可明确选择一次升级，成功后固定在 B。 |

在「设置 → 组件」选择新环境默认值。在创建窗口或环境详情中单独选择策略。列表勾选多个环境后可批量改策略、安排推荐版或取消已安排的升级。批量操作跳过运行中、恢复中和不适用的环境。主动选择同一发行方的新版本也会经过相同的备份和试启动流程。跨品牌切换单独处理，Camouwolf 和 Camoucat 各用自己的原生目录。

- **推荐范围。** [升级规则](../electron/domain/kernelUpdates.js)仅接受同一仓库、发行方、家族、平台和架构下严格更新的构建。自动推荐不允许原有代理、CDP 或核心数配置能力退化。预览版不会自动升级到另一预览版。没有推荐包时保持原绑定。在「设置 → 组件」检查版本可独立刷新签名清单，也可开启定期联网检查。上游新包只进入候选，须按平台核准后发布。旧版被撤销时保留绑定与数据，禁止再次启动。用户可明确选择同品牌的已核准新版，先备份再试启动。
- **升级前。** [升级服务](../electron/services/kernelUpgradeService.js)检查环境目录归属、进程占用、安装完整性和代理要求。[冷备份](../electron/drivers/kernelSnapshot.js)位于环境自己的 `.cabin-kernel-snapshots` 目录，使用同一磁盘，仅复制本次涉及的原生浏览器数据。空间不足会停止升级。常规启动不复制数据。
- **对用户的影响。** 环境 ID、指纹种子、分组、代理绑定保持不变。浏览器会继续使用自己的登录和站点数据，但版本变化可能改变实际指纹或触发网站重新登录。试启动需要控制通道就绪，适用的代理安全检查也须通过。失败后停止本次启动，不自动重试同一个失败版本。
- **恢复。** 同一环境最多保留最近一次成功升级前的恢复点。升级中断时会先恢复，浏览器仍占用目录或副本校验不符时停止。手动回滚需确认，恢复旧内核和匹配的旧数据并切换到固定策略。恢复点之后的登录、书签和浏览记录会丢失。只能同时恢复对应数据，不能直接让旧版读取新版目录。恢复点属于本机，配置备份和克隆只保留内核 ID 与策略。
- **清理。** 组件页按引用保护当前、待升级、恢复中、可回滚及回收站中的版本。清理闲置旧版需确认，且仅处理已安装同源推荐替代版本的托管下载。新旧文件均要复核，默认项和外部导入目录不参加批量清理。

## 上游版本与平台

下表保留调研过的 Chromium 独立归档和排除项，实际可安装版本以上方选型表与受控清单为准。平台以发布资产为准，空缺表示当次发布未见对应包。未见表中版本提供 Windows 或 Linux 原生 ARM64 包。

| 来源 | Windows x64 | Linux x64 | macOS | 源码与维护证据 |
| --- | --- | --- | --- | --- |
| [adryfish 148.0.7778.215](https://api.github.com/repos/adryfish/fingerprint-chromium/releases/tags/148.0.7778.215)，6 月 21 日 | ZIP | TAR.XZ | DMG，文件名未标架构 | [标签含补丁](https://github.com/adryfish/fingerprint-chromium/tree/148.0.7778.215/patches)。Cabin 三个包的文件名、字节数及摘要均与发布记录一致。 |
| [adryfish 150.0.7871.186](https://api.github.com/repos/adryfish/fingerprint-chromium/releases/tags/150.0.7871.186)，10 月 2 日 | ZIP | TAR.XZ | 缺 | [标签含补丁](https://github.com/adryfish/fingerprint-chromium/tree/150.0.7871.186/patches)。 |
| [adryfish 158.0.8127.107](https://api.github.com/repos/adryfish/fingerprint-chromium/releases/tags/158.0.8127.107)，12 月 26 日 | ZIP | TAR.XZ | 缺 | 核对时为[最新正式发布](https://github.com/adryfish/fingerprint-chromium/releases/tag/158.0.8127.107)。[当时标签指向的源码树](https://github.com/adryfish/fingerprint-chromium/tree/4e9b3600fc028d58cca60a75be33caf4335732ef)只有许可证、两份说明和一张图片。 |
| [Moltskin v1.0.21](https://github.com/yushui2022/Moltskin-Browser/releases/tag/v1.0.21) 指定的 159.0.8154.113，修订 v120 | ZIP | TAR.GZ | ARM64 与 x64 各一份 TAR.GZ | [版本目录](https://github.com/yushui2022/Moltskin-Browser/blob/v1.0.21/chromium/kernels_catalog.json)中该修订的四个文件名和 SHA-256 与[独立内核发布记录](https://api.github.com/repos/yushui2022/Moltskin-Browser/releases/tags/chromium-kernels)对应。 |

### adryfish 158 为何暂不收录

adryfish 基于 Ungoogled Chromium。[上游说明](https://github.com/adryfish/fingerprint-chromium/blob/158.0.8127.107/README-ZH.md#从源码构建)写明当前版先发二进制、下一版再发补丁，下载表将 158 源码标为随 159 发布。这里的 159 指 adryfish 自己的版本。Moltskin 发布 159 不会改变 adryfish 的源码状态。

核对时，158 标签指向 `4e9b360`，[文件列表](https://api.github.com/repos/adryfish/fingerprint-chromium/git/trees/4e9b3600fc028d58cca60a75be33caf4335732ef?recursive=1)只有 `LICENSE`、`README-ZH.md`、`README.md` 和 `qqgroup.png`。作为对照，[150 的指纹补丁](https://github.com/adryfish/fingerprint-chromium/tree/81d2916326a6757f08e2078ea22070f0a4bbbca0/patches/extra/fingerprint)和 [148 的指纹补丁](https://github.com/adryfish/fingerprint-chromium/tree/13b89eae304123f0710f2d33fd0816a2f61d7ffc/patches/extra/fingerprint)均可查。按[发布历史](https://github.com/adryfish/fingerprint-chromium/releases)，最近两次发版间隔都接近三个月。重新审核时应记录届时的提交和日期，不按预计天数或发布顺序自动放行。

**延迟公开会影响溯源。** [148 的 Windows ZIP](https://github.com/adryfish/fingerprint-chromium/releases/tag/148.0.7778.215) 于 6 月 21 日上传，当前标签所指的[提交](https://github.com/adryfish/fingerprint-chromium/commit/13b89eae304123f0710f2d33fd0816a2f61d7ffc)日期为 9 月 28 日。[150 的 Windows ZIP](https://github.com/adryfish/fingerprint-chromium/releases/tag/150.0.7871.186) 于 10 月 2 日上传，对应[提交](https://github.com/adryfish/fingerprint-chromium/commit/81d2916326a6757f08e2078ea22070f0a4bbbca0)日期为 12 月 26 日。日期取自 GitHub 资产创建时间与 Git 提交时间。这个时间差符合延迟公开策略，既不能证明代码被替换，也不能证明事后公开的源码就是当时的构建输入。

<details>
<summary>历史调研 · Moltskin 159 已排除</summary>

### Moltskin 159 公开到了哪一层

1. **源码已公开。** [v1.0.21 的基线](https://github.com/yushui2022/Moltskin-Browser/blob/v1.0.21/chromium/upstream.json)与 [Chromium 官方 159.0.8154.113 标签](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.113)均指向 `d5259508ce27`。Moltskin 提交 `12c6a17` 公开了 [10 组 Chromium 补丁](https://github.com/yushui2022/Moltskin-Browser/tree/12c6a17884ab90de55889757483751b16888134f/chromium/patches)、[1 个 V8 补丁](https://github.com/yushui2022/Moltskin-Browser/tree/v1.0.21/chromium/patches/v8)和[构建方法](https://github.com/yushui2022/Moltskin-Browser/blob/v1.0.21/chromium/README.md)。逐份检查了补丁格式，11 份文件均含代码变更，未做完整代码审计。
2. **桌面版构建记录可部分核对。** [v1.0.21 构建清单](https://github.com/yushui2022/Moltskin-Browser/releases/download/v1.0.21/build-manifest.json)对应 macOS ARM64 桌面包。逐份计算的 10 个 Chromium 补丁及 `args.gn` 的 SHA-256 均与清单相符。清单没有单列 V8 补丁摘要，也没有覆盖四个独立内核包。
3. **独立包还缺逐包的源码对应证据。** [12 月 28 日的目录](https://github.com/yushui2022/Moltskin-Browser/blob/412759f411d6a411b77077e128d4df0fc777fbf6/chromium/kernels_catalog.json)已列出 Windows x64、Linux x64 和 macOS ARM64 的 `v120`。随后上游[修改了 0001 和 0002 两份补丁](https://github.com/yushui2022/Moltskin-Browser/commit/af99f970a1264e5b6b74c81acfab83676812de30)，[v1.0.21 目录](https://github.com/yushui2022/Moltskin-Browser/blob/v1.0.21/chromium/kernels_catalog.json)仍保留这三个包原来的摘要，macOS x64 则是后续新增。两版补丁都能查到。仅凭 `v120` 和下载摘要，无法确定每个包实际编入了哪次修改。接入前应逐包核对构建提交、补丁和产物摘要。

### Moltskin 的使用与许可边界

**Moltskin** 将[桌面应用](https://github.com/yushui2022/Moltskin-Browser/releases/tag/v1.0.21)与[独立浏览器](https://github.com/yushui2022/Moltskin-Browser/releases/tag/chromium-kernels)分开发行。[独立使用说明](https://github.com/yushui2022/Moltskin-Browser/blob/v1.0.21/docs/i18n/KERNEL_STANDALONE.zh-CN.md)表明可由外部程序直接启动，不要求安装对方桌面端或运行其后台服务。Cabin 可继续管理进程和网络。供应方参数、可执行文件布局、CDP 行为和本地数据兼容性仍需独立验证。

[维护目标](https://github.com/yushui2022/Moltskin-Browser/blob/v1.0.21/chromium/UPSTREAM_SLA.md)中的 72 小时和 7 天分别针对紧急及常规安全更新的变基与草拟变更，二进制发布另有验证和排期。实际达成率、构建可复现性与后续版本的平台覆盖均待持续核实。

[Moltskin LICENSE](https://github.com/yushui2022/Moltskin-Browser/blob/v1.0.21/LICENSE) 为 MIT。[NOTICE](https://github.com/yushui2022/Moltskin-Browser/blob/v1.0.21/NOTICE) 将项目源码与 Chromium 的 BSD-3-Clause、第三方许可分列。[商标说明](https://github.com/yushui2022/Moltskin-Browser/blob/v1.0.21/TRADEMARK.md)允许如实说明来源，另有名称、图标与背书限制。试点建议从上游按需获取。若未来镜像、改包或随安装包分发，应单独核对实际归档内的版权、第三方声明、品牌和分发要求。本评估未对成品再分发作许可结论。

</details>

## 通用接口和生产开放条件

同一套环境管理接口应能处理 Chromium 和 Firefox。调用方指定环境和需要的能力，Cabin 解析具体发行版，再选择对应的启动方式和控制协议。例如，能打开一个环境，并不保证该环境也能接受现有的 CDP 客户端。

| 职责 | Cabin 统一管理 | 适配器提供 |
| --- | --- | --- |
| 识别与安装 | 记录内核家族、上游、版本、修订、系统、架构和源码证据，校验归档，按环境绑定 | 包布局、可执行文件入口、版本探测和支持平台 |
| 启动与退出 | 分配隔离数据目录，检查目录占用和兼容性，统一管理进程、代理及断线处置 | 将环境配置转换成该发行版支持的原生参数和偏好设置，声明无法满足的要求 |
| 网页控制 | 管理授权、会话独占、暂停、撤销和断开。按能力开放页面操作、预览和人工接管 | 声明可用协议及能力，提供相应会话操作。仅支持 CDP 的调用方遇到不兼容内核时收到明确错误 |

- **Chromium 系。** adryfish 使用现有原生参数与 [Guarded CDP](architecture_zh.md#5-本地自动化与-guarded-cdp)。Camouwolf 通过原生配置接口启动，沿用 Guarded CDP。[Edge](https://learn.microsoft.com/en-us/microsoft-edge/devtools-protocol-chromium/index) 尚未接入。
- **Firefox / Gecko 系。** [Firefox 141 起移除了 CDP 支持](https://source.firefox.dev/docs/remote/Prefs.html)，原生远程控制可评估 WebDriver BiDi。第三方分支应以实际协议为准。例如 [Camoucat（原 Camoufox）v159.0-beta.54](https://github.com/daijro/camoucat/releases/tag/v159.0-beta.54) 公开了 [Firefox 补丁](https://github.com/daijro/camoucat/tree/v159.0-beta.54/browser/patches)及 [MPL-2.0 许可](https://github.com/daijro/camoucat/blob/v159.0-beta.54/LICENSE)，其 [Playwright 驱动使用 Juggler](https://github.com/daijro/camoucat/blob/v159.0-beta.54/README.md)。在这版 Linux 包还实测了[原生 BiDi 会话](https://developer.mozilla.org/en-US/docs/Web/WebDriver/How_to/Create_BiDi_connection)。同一分支可以支持多个协议，并不意味着普通 Firefox 自带 Juggler。
- **所有家族共用安全要求。** 绑定代理时，无法保证禁用直连回退、阻断 QUIC/UDP、WebRTC 和本地 DNS 泄露，就拒绝启动。代理异常立即阻断流量并断开该环境的控制会话。原始调试端口仅供 Cabin 内部使用。新协议接入授权和断线保护前，不对外开放相应控制功能。禁止静默改用其他内核或用脚本注入补齐缺失能力。

### 为什么 Firefox 移除了 CDP

Firefox 最初为 Puppeteer 等工具实现了部分 CDP 命令。Mozilla 说明，[并行维护多个协议会分散开发资源](https://hacks.mozilla.org/2023/12/puppeteer-webdriver-bidi/)。为集中支持跨浏览器标准 WebDriver BiDi，Firefox 团队在 [141 版移除实验性的 CDP 实现](https://fxdx.dev/cdp-retirement-in-firefox/)。Firefox 仍可自动化。

[WebDriver Classic](https://developer.mozilla.org/en-US/docs/Web/WebDriver) 通过 HTTP 请求和响应执行命令，Firefox 常搭配 [geckodriver](https://firefox-source-docs.mozilla.org/testing/geckodriver/)。WebDriver BiDi 用 WebSocket 收发命令和事件。Playwright 的 Firefox 适配还可使用支持 Juggler 的专用构建。端口和传输层相同也无法保证命令、页面标识、事件与权限含义相同。例如，Cabin 的 CDP 中继会拦截新建隐身上下文，BiDi 的上下文管理需要单独实现并验证这一约束。

## 下一步

1. **复核 Camouwolf 的代理和权限边界。** 继续验证真实出口、代理故障检测、会话撤销、扩展、预览和人工接管。调查 Windows 核心数差异，不通过禁用沙箱或注入代码更改结果。
2. **定位 Camoucat 的本机名查询。** 在不改宿主网络配置的条件下证明 DNS、WebRTC、UDP 和断线保护有效，再开放代理。BiDi 或 Juggler 要先通过与 Guarded CDP 同等的授权、独占、撤销和恢复测试，再开放给外部客户端。
3. **持续审查而不追求零漏洞。** 分别维护包的来源、引入的补丁、已知问题、隔离能力和安全更新记录。未完成安全验收前不做默认推荐，之后再比较反跟踪效果。
4. **从隔离的测试环境开始。** 试点使用合成资料。不同家族使用独立数据目录，禁止不同版本同时访问同一目录。生产切换前退出相关进程，并在本机保留可恢复的旧版本数据。回退时同时恢复匹配的内核和旧数据，不能假定新版本写过的目录可由旧版本安全读取。[Chromium 数据目录说明](https://chromium.googlesource.com/chromium/src/+/main/docs/user_data_dir.md)和 [Chrome 企业版降级说明](https://support.google.com/chrome/a/answer/7125792?hl=en)可作风险参考，具体行为仍需各发行版实测。

## 推荐前的验证清单

- [ ] **开源准入**。验证仅有说明和许可的标签、来源未知的本地包都不会误标为开源。同一修订号下的补丁集发生变化时，验证不会复用其他包的构建结论。
- [ ] **构建来源**。按平台将每个下载包绑定到预期仓库、源码提交和构建流程。验证其他仓库、其他工作流、不同提交或不同产物的证明均不可替代。上游没有可信证明时，可从审查过的固定源码自行构建并签署实际分发物，或独立复现上游产物。自行编译第三方代码不需要维护自己的内核分支。
- [ ] **启动前完整性**。在可信的安装清单中覆盖主程序、动态库及可加载组件，验证单独替换文件、增添异常组件、清单路径变化和活动记录失效时的处理。避免只依赖安装目录旁可一起修改的摘要，校验失败时停止该次启动，保留原绑定供修复。
- [ ] **清单和安装**。覆盖旧配置、同版本不同修订、不支持的架构、错误摘要、安装中断与文件丢失。核实包内可执行文件、平台签名和系统依赖。失败时保留可用的旧安装及环境绑定。
- [ ] **环境与数据**。用合成资料验证启动、退出、重启、设置保存、环境复制、目录迁移及恢复。确认单环境切换不影响其他环境，已绑定内核不能被误删。
- [ ] **代理及自动化**。逐协议复测代理故障时阻断直连与断开对应会话、连接与重连、跨框架表单、保险库确认和预览暂停。验证不支持的能力明确拒绝，旧 CDP 客户端不被转到不兼容的环境。每项记录真实供应方、修订、操作系统和架构。
- [ ] **敏感数据与联网**。只用合成资料，在隔离环境中从浏览器外部观测冷启动、空闲、表单填写、重启、更新和退出时的外联与文件访问。检查未知上传、额外下载、跨环境读取、权限扩大和沙箱状态。记录未覆盖的加密流量和触发条件，不把一次无异常当成长期保证。
- [x] **回归与推荐解耦**。[Windows 验收](../.github/actions/verify-windows/action.yml)明确指定历史 148 回归样本，不从推荐列表推断。新增候选逐平台验证。遵循[测试规范](verification_zh.md)及 [Windows 防锁定规则](../AGENTS.md)，仅通过受监督入口运行 Windows 浏览器。
- [ ] **平台与维护**。Windows、Linux、macOS 各架构独立记录结果。对每次发布核对基线、补丁公开情况和安全更新时差。缺少实机记录、供应方撤包或摘要变化时暂停该组合的推荐，保留其他已验证组合。
