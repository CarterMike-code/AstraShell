# AstraShell v0.2.8 Release Notes

> **发布口径声明**：本版本为 **本地优先、零后台遥测** 的 Windows x64 开源桌面发行版。所有自动化测试与性能基准均在隔离环境与本地回环 SSH/SFTP 中实测通过；安装包尚未经过商业 Authenticode 代码签名，真实公网主机 / 24 小时挂机 / 可见 GPU 60fps 仍需按实际环境验收。

---

## 核心能力亮点

### 1. 专业 SSH 终端与多窗格工作台
- **xterm.js 6 + WebGL 渲染（自动 DOM 回退）+ Unicode 11 / 编程连字**：支持递归二叉树任意拆分（左右 / 上下 / 四宫格）、标签拖拽分屏、单格关闭保留其余布局与显式确认后的多屏键盘广播。
- **连接安全与高级配置**：支持密码、本机私钥、SSH Agent（含单会话显式 Agent 转发）、1–3 级跳板机、HTTP/SOCKS5 代理、首次指纹核对与变更阻断、生产主机红色警示、每主机独立字符编码/启动命令/心跳/超时/压缩覆盖。
- **会话录制与受控 Expect**：脱敏输出录制（Text / ANSI / HTML / asciinema v2 `.cast`，中流残行与私钥/Bearer 脱敏、背压停录保护）；自定义关键字高亮与受控 Expect 规则（仅预填人工确认弹窗，绝不自动提交）。
- **多窗口与桌面交互**：支持最多 8 个独立窗口几何状态持久化、可选系统托盘最小化（默认关闭）与可选全局 Quake 呼出热键 `Ctrl/Cmd + Shift + `` ` ``（默认关闭）。

### 2. SFTP 文件管理、对比与安全归档
- **双栏 SFTP 与高效操作**：实时路径面包屑、OSC 7 跟随终端、悬停预取、批量选择/下载/删除、远程递归文件名与内容搜索、批量重命名、分块文本/Hex/图片/日志跟踪预览、内置 CodeMirror 6 多编码编辑器（UTF-8 / GB18030 / GBK / Shift-JIS / Windows-1252）。
- **断点续传、目录同步与安全归档**：支持上传/下载/跨机中转断点续传与冲突策略、目录增量同步（显式可选镜像删除预览与二次确认，默认关闭）、安全内存归档预览与解压（`.zip`/`.tar`/`.tgz`/`.tar.gz`/`.tar.zst`/`.tar.br`/`.gz`/`.zst`/`.br`，防路径穿越与压缩炸弹）。

### 3. 实时监控、运维中心与端到端加密同步
- **实时曲线与多机监控墙**：CPU（含 cgroup 配额）、内存、磁盘与分区、磁盘 I/O（含 Linux `dm-*`/`md*`/`zram*` 与 FreeBSD 解析）、按网卡筛选网络吞吐与累计流量、内存 Top 10 进程。
- **图形化运维面板**：systemd 服务管理与按级别轮询 journal 日志、Docker / Compose、Cron 任务解析/编辑/删除（带乐观并发校验）、UFW、用户、软件包、进程发信号与网络诊断。
- **资产迁移与三方加密同步**：支持 OpenSSH / FinalShell / Xshell / MobaXterm / PuTTY / SecureCRT / Tabby / Termius 只读预览导入；AES-256-GCM 本地同步包与 HTTPS WebDAV 漫游支持三方合并、Tombstone 删除传播与冲突策略选择（不含密码与私钥）。

### 4. AI 运维副驾、MCP 桥接与声明式扩展
- **直连四协议大模型与多模态附件**：原生支持 OpenAI Chat / Responses、Anthropic Messages、Google Gemini 四协议流式调用、思考强度调节与多会话管理；支持附加 PNG/JPEG/WebP 截图（≤ 2 MB）与脱敏日志文本（≤ 64 KB），敏感文件自动拦截。
- **可审计、可回滚的运维执行**：文件编辑提供完整 Diff 预览与连接内最近 8 次内存快照撤销；AI SFTP `mkdir`/`rename`/`chmod` 操作支持细粒度一步撤销；内置多机 Fleet Ops & Runbook 编排（支持金丝雀失败熔断与生产/写操作逐项审批）。
- **本地用量统计与作用域隔离记忆**：纯本地 Token 用量与费用估算（零遥测）；作用域隔离的 BM25 + 语义 n-gram 混合记忆，支持脱敏 JSON 导出与防串台导入。
- **外部 MCP 2025 / HTTP 桥接**：仅监听 `127.0.0.1`，提供 16 个受控工具、3 个 Prompt、3 个 Resource、脱敏 JSONL 持久化审计、`notifications/progress` SSE 进度通知与令牌轮换即时吊销旧流。
- **声明式扩展沙箱与全界面双语**：支持零代码执行、零外链的 `theme` / `highlight-pack` / `runbook-skill` 扩展与离线更新清单 SHA-256 校验；支持全界面 `简体中文 / English` 实时切换。

---

## 本机实测性能基准（B-04，隔离隐藏 Electron 45.8.2 + 本地回环 SSH）

| 指标 | 实测结果 | 测试条件与边界说明 |
|---|---|---|
| 冷启动耗时（连续 5 次采样） | **中位数 573 ms**（560 / 568 / 573 / 579 / 1010 ms，均值 658.0 ms） | `tests/stability.mjs`，首次含系统缓存冷热波动，后 4 次稳定 560–579 ms |
| 10 并发会话稳态空闲 CPU | **总计 < 0.09%**（Browser `0.012%` · Tab `0.067%` · GPU `0.005%`） | 10 路回环 SSH + 50 次实时监控采样 + 1 次断连重连，`0` 失败 |
| 10 并发会话内存占用 | 主进程 RSS `117.9 MB`（V8 Heap `10.0 MB`）；渲染进程 `186.6 MB`（JS Heap `11.2 MB`） | `listeners: 20`，`TCPSocketWrap: 10`，无句柄泄漏 |
| 百万行 501 MB 突发输出压测 | **1,000,000 行 / 501.0 MB 用时 8,834 ms**（~56.7 MB/s），`0` 失败 | 压测期间输入派发延迟 `p95 = 8.04 ms / max = 13.62 ms`，压测后内存回落至 `211.3 MB` |
| 前端首屏主包体积 | `493.78 kB`（gzip `168.96 kB`），0 构建告警 | Vite 8 生产构建，`SettingsDialog` / `AiAssistant` / `Editor` / `Operations` / `RunbookDialog` 均已懒分包 |

> 注：无头 Chromium（`--headless --disable-gpu`）将 `requestAnimationFrame` 限制在 1 Hz，可见桌面 GPU 60 fps 帧率、跨洲公网 SFTP 吞吐及 24 小时挂机压测需在对应真实环境中单独验收。

---

## 明确未包含范围（发版边界声明）

为坚持 **零未授权原生 `.node` 模块、零遥测与最小攻击面** 原则，v0.2.8 明确不包含以下能力（规划于后续大版本评估）：
- 原生 RDP / VNC / 串口（Serial/COM）/ KCP-UDP 协议栈（设置页仅提供能力矩阵与端点安全校验）；
- X11 转发、FIDO2 / PKCS#11 硬件密钥、Mosh、Zmodem（`rz`/`sz`）、FTP/FTPS；
- Kubernetes 管理面板、GPU/SMART 硬件传感器、S3/Git/Gist 同步、移动端与团队企业 RBAC；
- 静默后台自动更新（仅提供离线更新清单 SHA-256 本地校验）与商业代码签名（Windows Authenticode / macOS Notarization）。

---

## Windows x64 下载与校验

[GitHub Release v0.2.8](https://github.com/CarterMike-code/AstraShell/releases/tag/v0.2.8) 提供用户级安装包和便携 ZIP。GitHub Actions 会从版本标签重新构建，两份下载文件的 SHA-256 以同一条 Release 的 `SHA256SUMS.txt` 为准。

## R10 本地构建与验收记录

以下哈希仅对应发布前的本地构建。

- **界面设计、排版与工作台打磨（R8–R10）**：
  - **默认双主题**：内置 Claude 暖白日间（`#F9F8F6` / `#F0EEEA` / `#1F1E1D` / `#D97757`）与暖炭夜间（`#21201E` / `#2B2A27` / `#EAE8E3` / `#E08365`），自动跟随系统切换；
  - **离线字体排版**：内嵌 **Newsreader**（英文可变字体）+ **霞鹜文楷 LXGW WenKai v1.530**（中文 Regular/Medium，已校准垂直基线，SIL OFL 1.1），零外链请求；
  - **极简启动与双语**：1.47s 极简静态 Logo 启动过渡；侧边栏一键 `中/EN` 实时切换，覆盖欢迎页、侧边栏、终端、底部抽屉、设置、监控与 AI 助手全界面；
  - **GPT/Codex 风格 AI 控制台**：思考控制卡与权限弹层默认收起、浮动呈现（点击外部 / `Esc` / 发送自动关闭），自动执行提示条改为一次性提醒，用户消息与 AI 回复分层清晰并高亮重点；
  - **左侧边栏底部工作台**：≤3 台主机自动显示轻量三项引导（导入 `~/.ssh/config` / 新建主机分组 / 配置 MCP 桥接）；贴底常驻可折叠迷你实时监控卡（零重复 SSH 采样、点击直达系统监控、折叠状态持久化）与极简 `MCP Bridge` 状态隐私条。
- **安装包脚本**：`scripts/installer.nsi`（Windows 用户级 NSIS 脚本，需在装有 NSIS 的打包机编译 `Setup.exe`）
- **独立便携 ZIP**：`AstraShell-0.2.8-roadmap-r10-Windows-x64.zip`（`190,728,698` 字节，77 项，逐文件比对 `VERIFY_MISMATCH=0`）
- **ZIP SHA-256**：`8170580410A15BBB43336D696567B6D04BE3BB7D8D839C3DA26272A3ED2B4EF2`
- **`AstraShell.exe` SHA-256**：`CE819778DED0368146C770D2C062C8CC9E9B7516525C45C7A64FD12E37155278`
- **`resources/app.asar` SHA-256**：`34CA08CED6A9FB935B768A82EB85A51714DB746F2B1000AB7914042CBF606CCE`
- **安装包 Setup.exe SHA-256**：46B0A64F37BB437B0CE8C6317E0431E797DA956F07E03878002DAB46D6797B46  AstraShell-0.2.8-Setup.exe
- **自动化验证基线**：TypeScript `0` 错误 · Vite 构建 `426 ms / 0 告警` · Node 单元与回环集成 `178/178` · Playwright UI `92/92` · 隐藏 Electron 桌面 E2E `PASS`（主进程 `0` 报错）
- **Electron 安全基线**：`contextIsolation: true` · `sandbox: true` · `nodeIntegration: false` · `webSecurity: true` · Fuses (`RunAsNode: false`, `OnlyLoadAppFromAsar: true`, `EnableEmbeddedAsarIntegrityValidation: true`) · 零遥测。
