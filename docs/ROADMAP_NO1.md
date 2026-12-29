# AstraShell 终极全量体检与「登顶行业第一」总清单

> **审计范围（100% 源码实测，零猜测）**：完整逐文件核验 `electron/`（17 文件）、`src/core/`（24 文件）、`src/components/`（25 文件）、`src/styles/`（16 文件）、`scripts/`（5 文件）与 `package.json`。
>
> **对标标准**：不仅对标 **FinalShell Pro**，同时拉齐并超越 **Xshell / MobaXterm / WindTerm / Termius / Tabby / Warp / Cursor**，覆盖「底层协议、性能、可靠性、交互细节、安全合规、AI 原生能力」全部维度——**这是封口总表，不再挤牙膏**。

---

## 第一部分：已实锤的 19 个源码级 Bug 与暗伤（必须优先修复）

这些问题不是“缺功能”，而是**现有代码里真实存在的逻辑缺陷或交互冲突**，直接影响口碑与专业用户留存：

| # | 严重度 | 位置 | 真实问题 |
|---|---|---|---|
| 1 | **P0 致命** | [App.tsx](../src/App.tsx#L78-L107) | 全局快捷键在捕获阶段拦截且显式放行了 `.xterm-helper-textarea`，导致 **Windows/Linux 下 `Ctrl+K/B/J/F/W/N/T` 全部被软件劫持**，bash / readline / vim / tmux / nano 无法使用常用控制键。 |
| 2 | **P0 致命** | [tunnels.ts](../electron/tunnels.ts#L138) & [connection.ts](../electron/connection.ts#L305-L332) | **远程转发（`-R`）在 SSH 断线自动重连后彻底假死**：重连未触发 `onClosed` 清理旧记录，重连后 `autoStart` 命中 `map.has(rule.id)` 直接跳过，导致界面显示“运行中”但远程端口实际未重新 `forwardIn`。 |
| 3 | **P0 致命** | [local-shell.ts](../electron/local-shell.ts#L127-L199) | Windows 本地终端用 JS 管道模拟：`Ctrl+C` 只清空前端缓冲区**根本杀不掉正在跑的命令**；左右方向键 `\x1b[C` 会掉进字符循环直接打出字面量 `[C`；`Tab` 补全永远只读启动目录不会跟随 `cd`；且全平台无 `local:resize`。 |
| 4 | **P0 高危** | [beginner.ts](../src/core/beginner.ts#L132-L160) | AI 风险拦截正则存在绕过漏洞：`sed -i`、`echo ... > /etc/nginx/nginx.conf`、`tee /etc/...`、`python -c`、`sh -c`、`iptables -F`、`userdel` 会被误判为 `safe`，在 `ask` 模式下也会免确认直接执行。 |
| 5 | **P1 严重** | [files.ts](../electron/files.ts#L70) | 删除目录直接调 `sftp.rmdir`，**SFTP 里根本删不了任何非空文件夹**。 |
| 6 | **P1 严重** | [files.ts](../electron/files.ts#L89-L101) & [transfers.ts](../electron/transfers.ts#L191-L196) | 在线保存与覆盖上传强依赖 `posix-rename@openssh.com` 且强制同 uid/gid，**在非 OpenSSH 服务器（Windows/嵌入式/部分堡垒机）或同组共享可写文件上直接报错失败**。 |
| 7 | **P1 严重** | [metrics.ts](../electron/metrics.ts#L19-L33) & [connection.ts](../electron/connection.ts#L472) | macOS 监控代码是**死代码**（`connection.ts:472` 直接拒绝 `os === 'mac'`）；且其中 `vm_stat` 按 `4096` 字节算页大小，在 **Apple Silicon（16KB 页）上内存结果缩小 4 倍**。 |
| 8 | **P1 严重** | [connection.ts](../electron/connection.ts#L487) | 监控输出硬限 `16384` 字节；K8s / Docker 容器节点网卡或挂载点稍多就会直接炸出 `监控数据过长` 导致监控永久瘫痪。 |
| 9 | **P1 严重** | [tunnels.ts](../electron/tunnels.ts#L44) | 动态转发 SOCKS5 握手遇到 TCP 分包到达时直接断开合法连接，且无握手超时与缓冲区上限。 |
| 10 | **P1 严重** | [known-hosts.ts](../electron/known-hosts.ts#L35) | 每个 `host:port` 只存 **1 条** 指纹；同一台服务器在 RSA / ECDSA / Ed25519 主机密钥间协商变化时会误报中间人攻击并阻断连接。 |
| 11 | **P1 严重** | [llm-protocol.ts](../src/core/llm-protocol.ts#L229-L231) & [ai-agent.ts](../src/core/ai-agent.ts#L397-L403) | OpenAI Chat 解析 `<think>` 后把思考链直接丢弃；`runAgentLoop` 未向前端回传 `reasoning`，导致推理模型的思考过程完全不可见。 |
| 12 | **P1 中等** | [workspace.ts](../src/core/workspace.ts#L185) | `Host.favorite` 另存在独立 `localStorage`，**导出 JSON 和 WebDAV/`.astrasync` 加密同步都会丢失收藏状态**。 |
| 13 | **P1 中等** | [CommandBar.tsx](../src/components/CommandBar.tsx#L50-L51) | 路径补全里当输入含 `/` 时 `base` 被截为空字符串，导致过滤失效返回全部文件；且切换会话读取历史未传 bridge token。 |
| 14 | **P1 中等** | [Drawer.tsx](../src/components/Drawer.tsx#L432) & [Palette.tsx](../src/components/Palette.tsx#L41) | 快捷命令的 `{param}` 参数弹窗只在 `CommandBar` 自动补全时生效，在抽屉点「插入」或命令面板点选会直接把原始 `{param}` 粘贴进终端。 |
| 15 | **P1 中等** | [Drawer.tsx](../src/components/Drawer.tsx#L44) & [files.ts](../electron/files.ts#L45) | SFTP 点击符号链接（symlink）永远当目录 `cd`，且 `read()` 用 `lstat` 判断 `isFile()`，**指向文本文件的软链接无法打开/编辑**。 |
| 16 | **P2 性能** | [GorkOrb.tsx](../src/components/GorkOrb.tsx#L249-L330) | AI 面板打开后 `requestAnimationFrame` **每秒 60 次无限触发 React 重渲染**（哪怕完全静止、不在眩晕态、甚至窗口最小化 `document.hidden` 时也在空转耗电）。 |
| 17 | **P2 样式** | [assistant.css](../src/styles/assistant.css#L189) vs [controls.css](../src/styles/controls.css#L113) | CSS 优先级冲突导致 AI 生成过程中的**红色“停止”按钮被覆盖成黑白单色**；另 [Resizer.tsx](../src/components/Resizer.tsx#L8-L19) 拖拽上限 440px 与渲染上限 420px 不一致会回弹。 |
| 18 | **P2 逻辑** | [ai-agent.ts](../src/core/ai-agent.ts#L25-L60) & [types.ts](../src/core/types.ts#L20) | 残留死代码：`WORKSPACE_TOOLS` / `connect_ssh` 未被主流程使用但报错文案仍提及它；`TunnelRule.autoReconnect` 落盘了但后端从未读取；`transfers.ts` 限速窗口按单任务独立计算而非全局总限速。 |
| 19 | **P2 体验** | [workspace.ts](../src/core/workspace.ts#L1665-L1668) & [ProviderDialog.tsx](../src/components/ProviderDialog.tsx#L148-L153) | 同一对话线程内切换模型或切换标签页会**静默丢弃前文上下文**（不提示用户）；预设模型保存强制校验 `/models` 列表，导致不暴露 `/models` 或使用别名模型的接口无法保存。 |

---

## 第二部分：10 大子系统全量差距总清单（事无巨细，终极封口）

### 模块 1：底层协议、认证与网络（对标 FinalShell Pro / Xshell / MobaXterm / Termius）
1. **多协议扩展**：
   - **Windows RDP 远程桌面**（内置连接、分辨率自适应、剪贴板、本地磁盘映射）——对标 FinalShell 最大硬缺口。
   - **VNC**、**Telnet**、**串口 Serial/COM**（嵌入式/网络设备调试）、**FTP/FTPS**。
   - **Mosh（弱网漫游防断）** 与 **弱网加速（KCP / UDP 隧道加速）**——对标 FinalShell Pro 跨境加速王牌。
2. **SSH 协议深度补齐**：
   - **SSH Agent 转发（`ForwardAgent`）** 与自定义 Agent 通道（Pageant、1Password、KeePassXC、WSL Agent 桥）。
   - **X11 转发**（及外置/内置 X Server 对接）。
   - **加密算法 / KEX / HMAC / 主机密钥策略配置** + **SSH Zlib 传输压缩**（兼容老旧 Cisco/Huawei 交换机、老 CentOS，或强制 FIPS 安全算法）。
   - **硬件密钥与证书**：FIDO2 / YubiKey（`sk-ed25519`）、PKCS#11、OpenSSH 证书（`CertificateFile` / `-cert.pub`）；密钥生成支持 RSA/ECDSA/Ed25519 与自定义注释/长度（并修复 `-N passphrase` 暴露在命令行参数的问题）。
   - **可配置 Keepalive 与超时**：按全局/单主机自定义心跳间隔、最大丢包次数、连接超时、自动重连策略；支持通过跳板机探测（`probeSsh` 补齐 `chain`）。
   - **`~/.ssh/config` 完整解析**：支持 `Include`、`Host *` 通配默认值、`Match`、自动将 `ProxyJump` 绑定为 `jumpHostId`、完整支持 `ProxyCommand`（`ssh -W`、`nc`/`ncat`/`socat`、`cloudflared`、`aws ssm`）、`LocalForward`/`RemoteForward`/`DynamicForward`、`IdentityAgent`。
   - **`~/.ssh/known_hosts` 互通**：单主机多算法指纹存储、导入/双向同步 `~/.ssh/known_hosts`、支持 hashed hostnames 与 `@cert-authority`。
   - **代理增强**：SOCKS4/4a、HTTPS 代理、系统代理/PAC 自动感知、NTLM/Kerberos 鉴权、**OS 加密持久化代理密码**（目前每次重连都要手输）、IPv6 Zone ID（`fe80::1%eth0`）。
   - **原生态 Zmodem 协议引擎**：在 SSH PTY 流内实现真正的 `rz`/`sz` 帧收发（适配禁用 SFTP 的堡垒机、嵌套 `ssh`/`su`/`docker exec`）。

### 模块 2：本地终端（对标 WindTerm / Tabby / Windows Terminal）
1. **真正的 Windows ConPTY**（解决 `vim`/`htop`/`fzf`/`less`/Claude Code/Codex TUI、真 `Ctrl+C` 信号中断、PSReadLine、原生 Tab 补全、全平台 `TIOCSWINSZ` 窗口 resize）。
   - *注：需在「零 `.node` 原生模块」与「内置独立 ConPTY helper 可执行文件或可信签名 native bridge」之间做明确架构决策。*
2. **全量本机 Shell 自动发现与自定义 Profile**：
   - Windows 自动识别 **PowerShell 7 (`pwsh.exe`)**、**Git Bash**、**MSYS2**、**Cygwin**、**NuShell**、**每一个独立 WSL 发行版（`wsl -l -q`）**。
   - macOS/Linux 读取 `/etc/shells` 与 Homebrew 路径（`/opt/homebrew/bin/fish` 等）。
   - 支持自定义启动目录、启动参数、环境变量、加载用户 Profile（不再强制 `-NoProfile`）。
3. **关闭窗口保护**：检查活跃本地终端会话与正在运行的前台任务。

### 模块 3：终端核心体验与生产力（对标 Warp / WindTerm / Xshell / Tabby）
1. **GPU 渲染加速**：引入 `@xterm/addon-webgl`（自动降级 Canvas/DOM），应对海量日志刷屏（如 `tail -f` / 编译输出）不掉帧。
2. **排版与字形**：
   - 支持 **编程连字（Ligatures）** 开关（解除 `terminal.css:18` 写死禁用）。
   - 升级 **Unicode 15 / ZWJ Emoji 宽字符**（`@xterm/addon-unicode-graphemes`）。
   - 真正打包/加载 JetBrains Mono + 系统本机字体枚举选择器 + 默认优秀中文字体回退链。
   - 可配置 Scrollback 回滚行数（1万 ~ 50万行 / 无限）。
3. **终端内 Cursor 级交互**：
   - **终端光标跟随式实时命令补全弹窗**（像 WindTerm / Fig / Warp：结合远程 Shell 历史、常用子命令词库、远程文件系统路径实时下拉补全，且可随时隐藏底部 CommandBar 释放终端面积）。
   - **OSC 133 Shell 集成与 Warp 风格命令块（Command Blocks）**：每条命令独立成块、显示退出码/耗时、一键复制整块命令/输出、**失败退出码直接浮现「AI 一键排错」按钮**。
   - **智能可点击链接**：URL 支持 macOS `Cmd+Click` / Win `Ctrl+Click`（带悬浮提示），并新增**终端内远程文件路径 / `file:line:col` 直接 Ctrl+点击在编辑器中定位打开**。
4. **搜索、高亮与自动化**：
   - `Ctrl+F` 搜索补齐 **正则表达式（Regex）** 与 **全词匹配（Whole Word）** 开关。
   - **用户自定义关键字高亮规则集**（不限大小写、支持正则、自定义前景/背景色、按主机/日志类型切换方案，并解决跨 TCP 分片截断匹配问题）。
   - **触发器（Triggers / Expect 自动应答）**：终端输出匹配正则时自动回复文本、发桌面通知、播提示音、高亮或触发 AI 排查。
   - **输入宏录制与回放（Macros）**。
5. **分屏、标签页与录制**：
   - **任意递归二叉树分屏**（支持嵌套横竖任意拆、任意格子自由拖拽比例、关闭单格不破坏其余分屏、支持直接对同一主机新建同屏分栏）。
   - **标签页增强**：拖出成独立窗口、拖入直接分屏、固定标签（Pin）、颜色标记、重命名、关闭其他/右侧、后台新输出/响铃红点提示。
   - **广播模式显性化**：支持「一键广播到当前所有可见分屏」「全选/分组广播」，开启实时键盘广播时在所有受控终端外框给出醒目的红/橙警戒边框防止误删库。
   - **专业会话日志录制**：支持自动落盘流式写入（突破 2MB 内存上限、崩溃不丢）、逐行时间戳、原始 ANSI / HTML / **asciinema `.cast` 回放录制**。

### 模块 4：SFTP 文件管理与在线编辑器（对标 FinalShell / Xftp / Termius / VS Code Remote）
1. **视图与拖拽**：
   - **双栏文件管理器视图**（本地目录 ↔ 远程目录，或主机 A ↔ 主机 B 并排拖拽）。
   - **系统级双向拖拽**：补齐 `webContents.startDrag`（从远程拖出文件到 Windows 桌面/资源管理器）以及远程目录间拖拽移动。
2. **高速与可靠传输引擎**：
   - 改用 `ssh2` 并发流水线分片传输（`fastGet`/`fastPut`）+ **多文件并发传输队列池**，大幅拉升跨境高延迟线路吞吐。
   - 修复限速器为**全局共享带宽上限**；补齐传输**暂停/继续**、断线重连**自动重试续传**、**MD5/SHA-256 校验**、传输保留 `mtime`（`utimes`）、`tar-over-SSH` 小文件海量目录极速打包同步。
   - 跨服务器中转（Relay）支持**文件夹、多选批量、断点续传、覆盖策略**。
3. **目录同步升级**：
   - 支持 **双向同步 / 远程→本地 / 镜像删除（`--delete`）**、可视化**目录级 Diff 预览树**、**`.gitignore` / 自定义 Glob 排除规则**（跳过 `node_modules`/`.git`）、**本地文件改动实时监听自动上传（Watch Mode）**。
4. **文件操作完整度**：
   - 递归删除非空目录（安全二次确认）、递归 `chmod -R` + **可视 `rwx` 勾选矩阵**、**`chown`/`chgrp` 图形修改**、文件列表显示真实用户名/组名（解析 `longname` 而非纯数字 `uid`）。
   - 完整符号链接支持（展示 `readlink` 目标、创建软链、编辑/下载指向文件的软链、同步时可选跟随或保留软链）。
   - **非 OpenSSH 服务器兼容**（无 `posix-rename` 时自动安全降级写入）与 **10 万级超大目录分页/流式加载**。
   - **用户自定义目录书签/收藏夹**（按主机持久化，取代写死 7 个目录）、批量重命名支持**正则/大小写转换/撤销/单次刷新**。
   - 完整压缩解压支持（`.zip`/`.tar`/`.tar.gz`/`.tar.bz2`/`.tar.xz`/`.tar.zst`/`.7z`、多选压缩、**不解压预览压缩包内容**）。
   - 跨平台远程搜索（兼容 BusyBox / macOS / Windows SSH、支持正则/文件大小/修改时间筛选）。
5. **编辑器与文件预览革命**：
   - **打破 1MB 限制**：大文件分片只读浏览、专用**流式 `tail -f` 日志查看器**（高亮/过滤/暂停滚动）。
   - **多模态文件预览**：远程图片预览、PDF 预览、音频/视频预览、**二进制 Hex 十六进制查看器**。
   - **多标签独立编辑器 + 完整语言高亮**（补齐 YAML、Markdown、CSS、Go、Rust、C/C++、SQL、Dockerfile）+ **编码切换（UTF-8 / GBK / GB18030 / Shift-JIS）**。
   - **外置编辑器联调**：右键「用 VS Code / 系统默认程序打开」，保存时自动监听回传远程服务器。
   - **Diff 增强**：支持**同一主机两文件对比**、**本地 vs 远程对比**、词级行内高亮、可交互合并应用差异。

### 模块 5：隧道与网络转发
1. 修复 `-R` 断线重连假死与未启用的 `autoReconnect`。
2. 修复 SOCKS5 分包握手 Bug，补齐 **SOCKS5 用户名/密码鉴权**（绑定 `0.0.0.0` 安全必备）、**UDP Associate**、**HTTP/HTTPS 代理隧道**、`-N` 无 Shell 纯隧道连接、端口 `0` 动态分配与 `bindAddress` 精确分发。
3. 增加**单隧道实时上下行吞吐速率、累计流量、当前活跃连接列表与一键端口连通性检测**。

### 模块 6：系统监控与图形化运维中心（全面压制 FinalShell）
1. **全平台监控引擎重构**：
   - 修复 macOS 死代码与 Apple Silicon 16KB 页大小计算，补齐 macOS 网卡/磁盘/uptime/进程采集。
   - 适配 **Alpine/BusyBox、OpenWrt、FreeBSD、Windows OpenSSH Server**，并兼容 LVM(`dm-*`)/RAID(`md*`)/ZRAM。
   - 容器 cgroup v1/v2 感知（在 Docker/K8s 容器内准确显示容器配额而非宿主机总量）。
   - 改为**单条持久化流式采集会话**（不再每 2 秒起 12 个子进程），彻底移除 16KB 截断上限（过滤冗余 `veth` 虚拟接口或动态扩容）。
2. **监控深度与多机运维墙**：
   - **多主机聚合监控墙（Dashboard Wall）**：一屏同时看所有在线服务器的 CPU/内存/负载/网络/告警状态，后台会话支持轻量低频采样。
   - **硬件与容器深度指标**：**GPU 监控（NVIDIA/AMD 显存/算力/温度/功耗）**、CPU/主板温度与硬盘 **SMART 健康度**、容器级资源占比。
   - **监控持久化、导出与主动告警**：历史数据落盘回看、导出 CSV/JSON/图表 PNG、用户自定义告警阈值 + 系统桌面通知/声音提醒。
3. **全套图形化运维面板补齐**：
   - **Docker / Docker Compose 面板**（容器启停/重建/日志流/一键进 shell/镜像/卷/网络）。
   - **Kubernetes 轻量面板**（Context/Namespace/Pod 日志与 exec/Deployment 扩缩容）。
   - **Cron 定时任务可视化编辑器**（含表达式自然语言解释与下次执行时间预览）。
   - **防火墙面板**（`ufw` / `firewalld` / `iptables` / `nftables` 规则增删改查）。
   - **用户与权限 / 软件包管理（apt/yum/dnf/apk）面板**。
   - **现有面板增强**：
     - `systemd` 扩展至 `.timer`/`.socket`/`.target`、内置 **Unit 文件查看/编辑 + `daemon-reload`**、`journalctl -f` 实时流与级别/时间过滤、非 root `sudo` 提权流程。
     - 进程面板增加 **进程树（PPID 层级）**、杀进程树、`renice` 优先级、`lsof` 打开文件/环境变量/FD 查看、暂停刷新。
     - 网络面板增加 **全部活跃 TCP/UDP 连接（ESTABLISHED/TIME_WAIT）**、**MTR 实时丢包路由追踪**、按进程实时网速、TCP 端口探活、路由/ARP 表。

### 模块 7：主机资产管理与跨端同步
1. **无限级嵌套文件夹树** + 拖拽排序/归类 + 分组一键全部连接/批量编辑（批量改端口/密码/代理/跳板机）。
2. **主机元数据丰富化**：多标签（Tags，如 `prod`/`hk`/`k8s`）、颜色角标、Markdown 备注、最近连接时间与**最近连接列表**。
3. **随时呼出的快速连接与历史**：命令面板支持直接输入 `user@host:port` 秒连 + 快捷连接历史记录。
4. **单主机级独立覆盖配置**：每台主机可单独设置启动自动执行命令、环境变量、终端主题/配色（例如生产库自动红顶栏警戒！）、字符编码、Keepalive、X11/Agent 转发。
5. **全竞品无痛迁移导入**：在现有 AstraShell/SSH Config/CSV/Xshell/MobaXterm 基础上，补齐 **FinalShell 原生配置保留多级目录**、**SecureCRT**、**PuTTY（`.reg`/注册表）**、**Termius**、**Tabby**，导入时完整保留文件夹层级与跳板机关系。
6. **企业级端到端加密同步**：支持 **WebDAV / S3 / Git 仓库 / GitHub Gist**，支持**自动定时同步**、WebDAV 凭据 OS 加密存储、**基于版本/ETag 的双向三方合并与冲突解决**、删除同步（Tombstones），且同步范围覆盖偏好设置、自定义主题、收藏夹与记忆。

### 模块 8：AI 原生运维与记忆系统（打造「全行业无法复制的代差壁垒」）
1. **AI 对话体验全面达到 Cursor / Warp 顶级水准**：
   - **全协议真流式输出（SSE Streaming）**：逐字实时打字机渲染，彻底告别干等 30 秒白屏。
   - **思考链可视化**：修复并完整展示 DeepSeek R1 / OpenAI o-series / Claude Thinking / Gemini Thinking 的可折叠思考过程。
   - **富交互代码块**：Markdown 代码块支持**语法高亮、语言角标、一键复制、一键在终端执行、一键填入命令栏、一键存为快捷命令**；修复超链接不可点击问题。
   - **终端内 `Ctrl+I` 呼出 AI**：不用切侧边栏，直接在终端光标处用自然语言生成/解释命令并回车执行。
   - **多模态输入**：支持粘贴/拖拽报错截图、一键附加当前终端屏幕或日志文件。
   - **模型生态与成本透明**：本地模型（**Ollama / LM Studio / vLLM / llama.cpp**）零配置端口自动发现与模型列表拉取；真实 Token 消耗与费用统计仪表盘；自定义 System Prompt / 运维角色模板 / Skills 开关；线程重命名、全文搜索、归档与导出 Markdown；模型/主机切换时显式保留上下文摘要而非静默截断。
2. **AI 运维能力“真·全能闭环”**：
   - **Diff 审批 + 局部补丁工具（`edit_file`）**：改配置前弹窗展示并排/统一 Diff，不再盲目覆盖整文件。
   - **高危操作自动快照 + 一键回滚（Undo）**：AI 修改配置文件、权限或服务前自动备份（本地影子副本或远端快照），出问题点一下直接还原。
   - **AI 接管全部剩余能力**：补齐 SFTP 上传/下载/同步/跨机中转/递归搜索工具、**监控历史时序异常根因分析工具**、**PTY Expect 交互工具**（自动处理 `sudo` 密码提示、交互式安装向导，且绝不泄露密码给模型）。
   - **多机并发编排（AI Fleet Ops）**：一句话同时巡检/变更 10 台服务器，支持灰度/金丝雀分批执行，自动汇总对比报表。
   - **子 Agent 过程透明化**（实时展示委派步骤与审计日志）+ **定时 Runbook / 自动化巡检剧本**。
   - **外部 MCP 全量对齐**：把内置 AI 的全部新工具（ops/tunnels/sftp/hosts/snippets/memory）、流式进度通知、stdout 截断标志、持久化审计日志、全主流客户端（含 Windsurf/Cline/Codex 内联表）全部拉齐。
3. **下一代记忆与运维知识库**：
   - **严格作用域隔离**：`hostId` / `group` / `global` 物理隔离，彻底杜绝测试机记忆污染生产机。
   - **混合检索（关键词 BM25 + 语义检索）**：按当前问题与当前主机精准召回相关记忆，而不是简单按时间倒序硬塞 3600 字。
   - **完整记忆管理 UI**：搜索、手动新增/编辑、导入导出、纳入加密同步、自动过期与实时状态核验去伪。
   - **资产拓扑图与 SOP 知识库**：自动绘制跳板机/服务依赖拓扑，将排障成功记录一键沉淀为可复用 SOP 剧本。

### 模块 9：桌面工程、安全性与企业级交付（决定“像不像商业顶级软件”）
1. **快捷键与国际化**：
   - 全量快捷键可自定义、冲突检测、终端透传策略（区分聚焦终端 vs 界面）；命令面板升级**模糊匹配（Fuzzy Search）**并覆盖切标签/开面板/启本地壳/换主题/快速连。
   - 完整 **i18n 多语言架构**（简体中文 / English / 繁體中文等），冲击全球第一而非仅限中文圈。
2. **窗口、托盘与持久化**：
   - **多窗口支持** & 标签拖出为独立窗口。
   - **窗口尺寸/位置/最大化状态记忆** + **工作区会话恢复**（重启还原打开的标签、分屏布局、SFTP 目录）。
   - **系统托盘（最小化/关闭到托盘）**、**全局呼出热键（Quake 下拉终端模式）**、**绿色便携模式**（exe 同级目录存放数据）、注册 `ssh://`/`sftp://` 系统协议与命令行参数启动。
3. **安全与合规再上一层楼**：
   - **软件锁屏（主密码 / Windows Hello / Touch ID）+ 闲置自动锁屏**。
   - Linux 无桌面密钥环时的主密码加密库降级方案；修复 `ai-bridge.json` 明文 token 在 Windows 下的 ACL 保护。
   - **受控发布工程（Windows x64）**：Windows x64 NSIS 安装包 + 便携 ZIP、CycloneDX SBOM、运行时依赖清单、`SHA256SUMS.txt` 与 GitHub 构建溯源证明（`gh attestation verify`）；应用内手动检查、SHA-256 校验下载与手动启动安装（绝不自动更新）；Windows Authenticode 代码签名在路线图中但不承诺日期。

### 模块 10：视觉质感、动画性能与细节打磨
1. **消灭性能浪费**：`GorkOrb.tsx` 改为按需驱动（静止/隐藏窗口/非动画态时 0fps 零重渲染，仅在鼠标移动、眨眼、拖转、思考、眩晕时唤醒 RAF），并提供**紧凑/隐藏开关**与独立 SVG `<defs>` ID。
2. **极速冷启动**：`Splash.tsx` 缩短默认时长至 ~1.6s 或提供「跳过开屏动画」开关，改用 `localStorage` 冷却（短时间重启不再重复播放 3.9 秒动画），版本号动态读取 `package.json`，并补齐浅色主题无缝过渡（无黑闪白）。
3. **样式架构收口**：统一 `tokens.css`/`base.css`/`workbench.css` 双套 CSS 变量，修复所有浅色主题硬编码暗色与优先级冲突；**释放超宽屏宽度限制**（AI/监控侧栏支持拖宽至 50% 视口或独立弹窗，表格与代码块不再憋屈在 420px 内）；补齐 `aria-live`、`aria-expanded` 与键盘无障碍操作。

---

## 第三部分：五大终极护城河（决定「无懈可击、天下第一」的隐形战场）

> 功能清单都可以被抄袭；真正让 AstraShell 坐稳全球第一、令竞品望尘莫及的，是下面这 5 条**工程深度、安全信任与生态壁垒**：

### 护城河 1：极端真实环境的“绝对稳”（运维工具的生死线）
- **7×24 小时挂机零泄漏**：建立长时驻留压测（24h+ 持续会话 + 高频监控采样 + 反复开闭标签与分屏），确保主进程与渲染进程堆内存与 RSS 收敛平稳、零事件监听器泄漏（IPC / Socket / xterm / RAF）。
- **极限吞吐防假死**：单次终端瞬间刷出 **100 万行日志 / 500MB 输出**（如 `cat huge.log`、`find /`）时，背压机制 + WebGL 渲染必须确保 UI 主线程 60fps 可点击、可 `Ctrl+C` 中断、不 OOM 崩溃。
- **弱网 / 休眠 / 切网全链路无感自愈**：电脑休眠唤醒（`powerMonitor` `suspend`/`resume`）、切换 Wi-Fi、VPN 闪断后，多条并发 SSH 会话 + 本地/远程/动态隧道 + 进行中的 SFTP 传输队列均能按依赖顺序自动探测并丝滑恢复，绝不假死。
- **奇葩环境全实机兼容矩阵**：建立自动化 Docker / QEMU / 模拟 SSH 测试矩阵，覆盖 **老旧 CentOS 6（老加密算法）、Alpine/BusyBox、OpenWrt、FreeBSD、macOS (Intel & Apple Silicon)、Windows OpenSSH Server、Cisco/华为/华三网络设备、JumpServer / Teleport 堡垒机、非标准 Shell 提示符（fish/csh/tcsh/xonsh）**。

### 护城河 2：性能与体量极致压榨（正面抹平 Electron 先天短板）
- **冷启动 `< 1 秒` 直达可用终端**：首屏仅加载核心 Shell 骨架，重型模块（CodeMirror 6、Markdown 解析、图表、AI 引擎、设置面板、导入器）全部路由级/交互级动态懒加载；默认提供极速跳过开屏模式。
- **闲置零 CPU / 零 GPU 占用**：无输入/窗口最小化/失去焦点时，彻底暂停非必要动画循环（修复 `GorkOrb` 60fps 空转）与后台非活跃会话高频轮询，做到挂机 10 个空闲连接 CPU < 1%。
- **内存与包体治理**：清理冗余字体子集与未用依赖，控制单会话常驻内存开销，让中重度性能党（对标 C++ 写的 WindTerm ~80MB 内存）挑不出硬伤。

### 护城河 3：企业级安全信任背书（让运维敢放心交出生产 root）
- **可验证发行信任链（Windows x64）**：当前构建未签名，发布物全量提供可验证 SHA-256 校验、CycloneDX SBOM、运行时依赖清单与 GitHub Artifact Attestations 构建溯源证明；Windows Authenticode 代码签名在路线图中且不承诺日期。
- **零遥测可验证承诺**：除用户主动配置的 SSH 目标、LLM API 与同步服务器外，**零后台埋点、零未经许可外联**，保持严格 CSP 与 Electron Fuses 完整性校验，并提供**纯离线 / 私有局域网模型（Ollama/vLLM）完整运行模式**。
- **纵深凭据防护**：软件主密码 / 生物识别锁屏（Windows Hello / Touch ID）+ 闲置自动锁屏 + 严格私钥/口令内存清零 + 生产环境主机红标警戒 + 写操作自动快照一键回滚 + 审计日志落盘防篡改。

### 护城河 4：可扩展插件与 AI Skill 开放生态
- **开放插件架构**：设计沙箱化插件 API（主题包、协议插件、运维面板插件如阿里云/AWS/腾讯云/宝塔/数据库客户端、关键字高亮方案、自定义快捷键包）。
- **AI Skill & Runbook 共享生态**：将运维排障剧本（Runbook / SOP）、自定义 System Prompt、领域 Skill 标准化为可导入/导出/一键分享的声明式包，结合 AstraShell 已领先行业的 **MCP 双向桥接**（既当 MCP Server 给 Cursor/Claude/Codex 操控，也能接入外部 MCP Server 扩展自身工具链），让社区持续放大壁垒。

### 护城河 5：团队协作与长期演进
- **当前客户端范围**：桌面端聚焦 **Windows x64**（远程 SSH/SFTP 支持 Linux / macOS / Windows 主机），不承诺其他桌面端或移动端发布时间。
- **团队与企业协作**：支持团队共享主机资产库、分组与标签权限控制（**RBAC**）、凭据零知识加密共享、操作录像与 AI 变更审计归档。

---

## 第四部分：冲击「行业第一」的五阶段落地路线图（Phase 0 → Phase 4）

| 阶段 | 目标定位 | 核心交付 | 验收硬指标 |
|---|---|---|---|
| **Phase 0：零缺陷止血** | 清零全部 19 个已实锤源码 Bug，守住口碑底线 | 修复快捷键劫持、`-R` 重连假死、SFTP 删非空目录与非 OpenSSH 兼容、`detectRisk` 绕过、macOS/16KB 监控、SOCKS5 分包、多指纹 KnownHosts、GorkOrb 60fps 空转、CSS 停止按钮、收藏同步、CommandBar/Snippet 参数弹窗等全部 19 项。 | 全部 19 项均有自动化单测/E2E 回归用例覆盖，`0 fail`。 |
| **Phase 1：全面碾压 FinalShell Pro** | 补齐所有核心运维生产力与性能短板 | **WebGL 终端 + 光标跟随实时补全 + OSC 133 命令块 + 任意递归分屏 + `ForwardAgent`**；**SFTP 双栏 + 并发高速传输 + 双向/监听自动同步 + 外置编辑器 + 大文件/流式日志/图片/Hex 预览**；**多机监控墙 + Docker/Cron/防火墙面板 + 全系统监控适配**；**多级文件夹树 + 生产红标 + 主密码锁屏 + Windows 真 ConPTY 本地终端**。 | 跨洲 SFTP 吞吐提升 ≥3×；百万行刷屏不卡顿；全常用 Linux/macOS/Alpine 监控 100% 正常。 |
| **Phase 2：AI 运维代差封神** | 做成全球最强 AI-Native 运维工作台 | **全协议真流式 + 思考链展示 + 代码块一键执行 + 终端 `Ctrl+I`**；**Diff 预览补丁 + 自动快照一键回滚 + 多机 AI 舰队编排 + 监控时序根因分析 + PTY Expect**；**作用域物理隔离 + 混合语义记忆 + 拓扑图/SOP 剧本 + 全量 MCP 双向对齐**。 | 首字延迟 <1.5s；所有写操作可 Diff 预览且可 1 键回滚；零跨主机记忆串台。 |
| **Phase 3：信任链与受控分发（Windows x64）** | 建立可验证发行与手动更新通道 | **GitHub Artifact Attestations 构建溯源 + CycloneDX SBOM + 运行时依赖清单 + WinGet/Scoop 仓库内清单草稿 + 应用内手动下载校验安装（绝不自动更新）+ 全仓统一未签名/Windows x64 口径**。 | `gh attestation verify` 验证发布资产；SBOM 随 release 发布；双平台 CI 全绿。 |
| **Phase 4：终极护城河与生态演进** | 建立稳定性、生态与审计壁垒 | **长时稳定性与压测 + 冷启动/内存优化 + 零遥测可验证审计 + 沙箱插件/AI Skill + MCP 生态（代码签名在路线图中且不承诺日期）**。 | 压测零泄漏；空闲资源收敛；插件/Skill 架构开放可用。 |

---

## 第五部分：给接力工程师（GPT / Codex / Agent）的架构红线与交付铁律

> 本节用于跨 Agent 无缝接力攻坚，动工前必须严格遵守，严禁为了赶功能破坏既有安全与质量基线。

### 1. 代码库结构与核心入口
- **工作区根目录**为 [AstraShell 仓库根目录](../)，即包含 `package.json` 的目录。
- **主进程（Electron）**：`electron/main.ts`（IPC/窗口）、`connection.ts`（SSH/跳板机/重连）、`files.ts` & `transfers.ts`（SFTP/续传/同步）、`tunnels.ts`（-L/-R/-D）、`metrics.ts`（监控采样）、`local-shell.ts`（本地终端）、`credential-store.ts`（OS 密钥库）、`known-hosts.ts`（主机信任）、`llm-service.ts`（模型网关）、`mcp.ts` & `agent-api.ts`（外部 MCP/HTTP 桥）。
- **核心逻辑（Renderer）**：`src/core/workspace.ts`（全局状态机与 AI 控制器）、`session.ts`（xterm 与单会话管理）、`ai-agent.ts` & `ai-app-control.ts` & `ai-memory.ts` & `ai-suggestions.ts`（AI 闭环）、`llm-protocol.ts`（4 协议适配）、`highlight.ts`、`sftp-tools.ts`、`sync-crypto.ts`。
- **界面组件与样式**：`src/components/*`、`src/styles/*`（注意 `src/main.tsx` 的 CSS 加载顺序与优先级收口）。

### 2. 不可违背的安全红线
1. **Electron 隔离不可放宽**：必须保持 `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`、`webSecurity: true`、严格 CSP（`script-src 'self'`）及 Electron Fuses（`RunAsNode: false`、`OnlyLoadAppFromAsar: true`、`EnableEmbeddedAsarIntegrityValidation: true`）。
2. **IPC 来源强校验**：`electron/main.ts` 的 `allowed(event)` 严格校对 `event.senderFrame.url === home`，**不得随意给主页面 URL 追加 query/hash 导致校验失效**。
3. **凭据零暴露原则**：密码、私钥明文、API Key 永远只保存在主进程 OS 加密存储（`CredentialStore`），**绝不允许进入 renderer 状态、`localStorage`、日志、或任何发送给 LLM 的 prompt/tool 输出中**。
4. **打包白名单纪律**：`scripts/package.mjs` 强制校验 `app.asar` 不含测试、`.env`、`.map`、`.pem`；若 Phase 1/3 经用户明确批准引入 Windows ConPTY/RDP 原生 helper，必须以显式白名单 + 签名校验方式接入，不得破坏原有安全校验逻辑。

### 3. 每阶段交付的强制验证命令（Windows PowerShell 5.1）
每次完成一个子任务或阶段，必须全部跑通以下验证（**严禁跳过、严禁伪造测试数据**）：
```powershell
# 在当前仓库任一子目录运行
$repoRoot = git rev-parse --show-toplevel
if ($LASTEXITCODE -ne 0) { throw '请在 AstraShell 仓库内运行' }
Set-Location -LiteralPath $repoRoot
npm.cmd run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm.cmd run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node --import tsx --test tests/*.test.ts; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$env:CI = '1'; npx.cmd playwright test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
# 桌面端 E2E（如配置了本地 venv-ssh）
$env:PYTHON = (Resolve-Path -LiteralPath '.cache\venv-ssh\Scripts\python.exe').Path
npm.cmd run test:desktop; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
# 便携版打包（避免与用户运行中的旧 EXE 锁目录冲突，可通过 ASTRA_PACK_OUT 指定输出目录）
$env:ASTRA_PACK_OUT = 'artifacts\0.2.8-next'
npm.cmd run pack
```

