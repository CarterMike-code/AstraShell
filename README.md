# AstraShell 0.2.8

本地优先、零遥测的开源跨平台 SSH 终端、SFTP 文件管理、实时系统监控与 AI 运维工作台（Electron 45 + React 19 + TypeScript + xterm.js 6 + CodeMirror 6 + ssh2）。

**Windows x64** · [下载安装包、便携版和 SHA256SUMS.txt](https://github.com/CarterMike-code/AstraShell/releases/tag/v0.2.8) · [版本说明](RELEASE_NOTES_0.2.8.md)

下载后可用 `Get-FileHash -Algorithm SHA256 .\AstraShell-0.2.8-Setup.exe` 核对安装包。便携版请核对 ZIP 的哈希后完整解压，再运行文件夹中的 `AstraShell.exe`。请使用同一条 Release 随附的 `SHA256SUMS.txt`。

## R8–R10 视觉、体验与 GitHub 开源发版要点

- **Claude 暖色默认双主题与离线人文排版**：默认跟随系统在 Claude 暖白（`#F9F8F6` / `#F0EEEA` / `#D97757`）与夜间暖炭（`#21201E` / `#2B2A27` / `#E08365`）间切换；离线内嵌 **Newsreader** 与 **霞鹜文楷 LXGW WenKai v1.530**（SIL OFL 1.1），校准垂直基线、零外链字体请求，配 1.47s 极简静态 Logo 启动画面。
- **全界面中英文双语一键切换**：侧边栏底栏与设置页支持实时切换 `简体中文 / English`，完整覆盖欢迎页、侧边栏、终端、底部抽屉、状态栏、设置、监控与 AI 助手。
- **GPT/Codex 风格 AI 控制台**：思考控制卡与执行权限弹层默认收起、浮动呈现（点击外部 / `Esc` / 发送消息自动关闭），自动执行提醒改为一次性提示，用户提问与 AI 回复分层清晰并高亮重点，支持 Tab 建议补全与 360° 交互式 Astra Copilot 球体。
- **左侧边栏底部工作台**：主机数 `≤ 3` 时自动展示 3 项低干扰快捷引导（导入 `~/.ssh/config` / 新建主机分组 / 配置 MCP 桥接）；底部贴边常驻可折叠迷你实时监控卡片（零重复 SSH 采样、支持折叠持久化、点击直达右侧监控面板）与单行 `MCP Bridge` 状态与隐私条。
- **本地 R10 构建记录**含 77 个文件，已核验 Electron Fuses 和 99 项 ASAR 条目。详见 [RELEASE_NOTES_0.2.8.md](RELEASE_NOTES_0.2.8.md)。

## R7 发版收口新增要点（GitHub 发布就绪）

- **深层全界面中英文双语覆盖（i18n）**：补齐设置（外观 / 终端 / 数据与安全 / 扩展与协议 / 快捷键）、扩展沙箱与多协议矩阵、Fleet Runbook 弹窗、系统监控（内存/磁盘/分区/Top 10/系统信息）、SFTP 文件表头与跟随终端、以及 AI 用量与长期记忆面板的 `简体中文 / English` 实时切换；设置弹窗宽度优化至 `580px`。
- **AI 多模态图片与日志附件**：对话输入框支持附加 PNG / JPEG / WebP 截图（≤ 2 MB）与 UTF-8 文本/日志（≤ 64 KB，单条最多 4 项），内置敏感文件名拦截（`.env`、`id_rsa`、`.pem` 等）与令牌脱敏，持久化时自动剥离图片 Base64 载荷，并原生序列化至全部四协议（`openai-chat`、`openai-responses`、`anthropic-messages`、`google-gemini`）。
- **AI SFTP 细粒度撤销快照**：内置助手执行 `mkdir`、`rename`、`chmod` 时在内存保留最近 8 条可逆快照（`FsUndoStore`），支持步骤卡片一键人工确认回滚（空目录移除、逆向重命名、恢复原始八进制权限）。
- **外部 MCP `notifications/progress` 进度通知**：`electron/mcp.ts` 支持 MCP 2025 `_meta.progressToken`，在工具调用起止时通过 `/v1/events` SSE 广播标准 JSON-RPC `notifications/progress` 进度帧。
- **可选全局 Quake 呼出热键**：设置外观页新增默认关闭的 `Ctrl/Cmd + Shift + `` ` `` 全局呼出开关（CI 模式自动跳过，`will-quit` 自动反注册）。
- **可复现多样本性能基准（本机回环 + 隐藏 Electron 实测）**：连续 5 次冷启动中位数 `573 ms`（`560–1010 ms`）；10 路并发 SSH 空闲 CPU 总计 `< 0.09%`（Browser `0.012%` + Tab `0.067%`）；百万行 501 MB 突发输出耗时 `8.83 s`、期间输入派发延迟 `p95 = 8.04 ms / max = 13.62 ms`、`0` 失败。详见 [RELEASE_NOTES_0.2.8.md](RELEASE_NOTES_0.2.8.md)。

## R6 收官接线与商业化交付要点

- **零孤岛全 UI 接线**：全面打通 R5 全部底层能力至真实界面与 Electron 主进程：
  - **全界面中英文实时切换（i18n）**：设置、侧边主机栏、顶栏工具、底部抽屉（文件/传输/快捷命令/隧道/服务/进程/网络）、监控/AI 侧栏全面支持 `简体中文 / English` 实时切换；
  - **AI 用量与成本面板 + Fleet Ops Runbook 编排 + 记忆 JSON 导入导出**：AI 助手顶栏直达纯本地 Token 用量与费用估算面板（零遥测）、多机批量 Runbook 金丝雀编排与审批执行弹窗、以及作用域隔离记忆 JSON 导入导出按钮；
  - **声明式扩展与多协议设置页**：设置新增「扩展与协议」页，支持零代码执行的 `theme` / `highlight-pack` / `runbook-skill` 扩展导入/启停/运行、多协议能力矩阵与明文风险校验，以及零后台遥测的本地更新清单 SHA-256 校验；
  - **三方加密同步冲突解决 UI**：AES-256-GCM 同步包与 WebDAV 接入 `mergeSyncDatasets` 三方合并与 Tombstone 删除传播，出现双改/删改冲突时直接弹出冲突清单与「以本机为准 / 以远端为准」策略选择；
  - **SFTP 镜像删除二次确认 + 主机独立覆盖**：目录同步弹窗新增显式「允许镜像删除」预览与二次确认勾选框（默认关闭）；主机高级设置新增默认字符编码与连接后启动命令，并在首次真实 SSH 连接成功后自动执行一次；
  - **真多窗口与可选系统托盘**：`electron/main.ts` 接入 `restoreWindowSet` / `saveWindowSet`（最多 8 个独立窗口，保持严格 `senderFrame.url === home` 来源校验）与设置页「新建独立窗口」「关闭时最小化到系统托盘」开关；
  - **商业交付脚本与首屏瘦身**：`SettingsDialog` 改为按需动态懒加载，首屏主包降至 `486.8 kB`（0 警告）；新增 Windows 用户级 NSIS 安装包脚本（`scripts/installer.nsi`）与确定性发布清单生成器（`scripts/release-manifest.mjs`）。

## R5 新增与加固要点

- **终端录制与受控 Expect**：`LogFilter` 支持中流启动首残行保护（`midStream`）、孤立私钥尾行与 `Bearer` 脱敏、`>16 KiB` 超长行遮盖；写盘流在背压超限或磁盘错误时主动销毁中止并上报失败，不回退原始屏幕。输出规则「提醒应答」支持可选受控应答建议（禁止凭据、控制字符和高危命令），触发后仅预填到人工确认弹窗，绝不自动提交。
- **SFTP 跨机续传、镜像删除预览、安全归档与编辑器编码**：跨机中转支持冲突策略（跳过/保留两者/覆盖）与基于本地 `.meta` + 远端 `.part` 的单文件断点续传；目录同步新增显式 `allowDelete` 镜像删除候选预览，默认关闭且仅在二次确认且版本未变时执行删除；归档安全预览与解压新增 `.tar.br` 及单文件 `.gz`/`.zst`/`.br`（均走纯内存解压与防炸弹/防穿越校验）；代码编辑器支持 UTF-8 / GB18030 / GBK / Shift-JIS / Windows-1252 切换解码；文本监听新增 `stopAndWait` 防止在途写入竞态。
- **运维与资产同步**：Cron 工具新增已有任务解析、单条编辑与删除，均带乐观并发核对、敏感行保护与人工确认（通过 stdin 更新，不在命令行参数暴露原 crontab）。监控采集扩展至 FreeBSD 样本与 Linux LVM/RAID/ZRAM（`dm-*`/`md*`/`zram*`）磁盘 I/O。主机导入自动解析多级分组与跳板机关系并断开环路及超 3 跳链路；端到端加密同步引擎新增三方合并、Tombstone 删除传播、冲突检测与自动凭据字段剥离。
- **AI 运维、MCP 持久化审计与混合记忆**：MCP / HTTP 桥接新增脱敏 JSONL 持久化审计日志（`ai-audit.jsonl`，超 2000 行自动轮转、重启恢复、清空同步删盘），令牌轮换即时失效旧令牌；新增纯本地 Token 用量与费用估算模块、支持金丝雀分批熔断与生产/写操作人工确认的受控 Fleet Runbook 引擎；长期记忆升级为作用域隔离内的 BM25 + 本地语义 n-gram 余弦混合排序，支持脱敏 JSON 导出与绑定目标作用域的防串台导入。
- **Phase 3 / Phase 4 演进**：设置外观页新增中英文语言切换（简体中文 / English，持久化在偏好设置）；新增多协议配置校验层（SSH / Telnet / Serial / RDP / VNC，明确标记未内置未授权原生 `.node`/helper）、多窗口独立几何状态持久化与越界夹紧；新增零代码执行/零外链的声明式扩展与 AI Skill 沙箱注册表，并附零遥测与 Electron 安全红线静态审计测试。

## R4 使用要点

- 状态栏「日志」可缓存完整行，也可在桌面 SSH 或本地会话选择新文件，持续写入带时间戳文本、安全 ANSI 颜色、HTML 或 asciinema v2 输出。仅录制输出。敏感特征、非颜色控制序列和过长行会遮盖，未换行尾段会丢弃。锁定或断线停止写盘，写入积压时停止并提示。内存缓存约 200 万字符。日志是明文，过滤无法识别任意秘密，请在输入凭据、输出私钥前关闭录制。
- 终端右键支持单独录制命令栏发送的命令，适合未启用 OSC 133 的 Shell。输出规则可提示手动确认应答或生成排查草稿，不自动发送。慢分片只给尚未显示的部分着色。
- 文件菜单可与同主机、其他主机或本地 UTF-8 文本对比。可选词级标注，选中差异后采用右侧内容，点击预览进入左侧文件编辑器，保存时复核版本。按左侧换行风格保存。
- SSH 文件菜单可预览普通 ZIP、TAR、TGZ、TAR.GZ、TAR.ZST，确认后在远端新建 .unpacked 目录。压缩 16 MiB、展开 48 MiB、最多 1000 项。禁链接、特殊文件、重复及越界路径，部分扩展格式不兼容。中断后按提示核查远端临时目录。
- 「准备拖出到系统」支持部分常见格式，限 16 MiB。下载副本后拖动提示栏，2 分钟后尝试清理，异常退出可能残留。外部编辑请手动用编辑器打开自己选定的新 .txt 副本，副本保留。上传同步预览也可选择监听，限清单内 64 个 256 KiB 以内的非敏感 UTF-8 文本。修改稳定后自动回传，不传播新增或删除。冲突、锁屏、断线时停止，请核对正在进行的写入。
- 主机分组可批量修改分组、端口或心跳。连接高级设置可单独选配色，命令面板显示最近成功连接的已保存主机。支持部分 PuTTY .reg、SecureCRT、Tabby JSON、Termius CSV 和嵌套 JSON。只读导入，先核对预览。
- 运维页增加五段数字 Cron 的 UTC 预览和对已有任务表的确认追加。远端时区可能不同。支持指定目录 Compose 管理、UFW 单一来源规则、无登录用户、APT 安装、renice、MTR、Unit 文件打开与单独重载、按级别轮询 journal。仅适用于具备相应工具和权限的系统，不会自动提权。变更前自行备份并核对，远端并发修改存在竞争。挂载根处有限 cgroup CPU 配额使用连续两次采样计算。
- 桌面端点击「查找本机模型」才会免密查询 127.0.0.1 的 11434、1234、8000、8080 端口。按端口推测服务，保存前请核对。浏览器预览不保留密钥。长期记忆按现有主机、账号、端点及模型范围检索，支持 BM25 相关性排序、手动增改与搜索。
- Windows 记忆正常关闭时的窗口位置和大小。需要独立数据目录时，首次运行前在 EXE 同目录新建空文件 AstraShell.portable。应用数据改存 AstraShell-data，不迁移原配置。系统加密的凭据仍绑定本机账户。请勿分享带数据的文件夹。SBOM.cdx.json 按许可清单及 Electron 版本生成，不含操作系统组件。

## 原有功能与快捷键

- 右击会话标签可固定、标色、重命名或关闭其他未固定标签。分屏布局菜单可以继续向右、向下拆分当前格，拖动分隔线调整比例，聚焦分隔线用方向键微调。广播要核对全部目标，橙色边框表示键盘输入会发给多个会话，切勿输入密码。
- 终端聚焦后使用 Ctrl+Shift+K 打开命令面板，Ctrl+Shift+F 搜索，Ctrl+I 生成独立 AI 草稿。设置中可停用内联 AI。普通 Tab 交给 Shell。WebGL 不可用时回退 DOM。设置中可选择字体和回滚行数。
- 支持 OSC 133 的 Shell 可显示命令块。右键录制命令宏只采集已回显、通过过滤的单行命令，限本次会话 32 条。回放先审查全文，避免交互命令。自定义高亮可限定主机、颜色、固定宽度正则和应用内提醒。密集匹配会限制着色，短分片最多合并约 32 毫秒。
- 分组用 / 分层。主机可拖到另一组，生产标签、压缩、心跳和超时在高级设置中。Agent 转发仅对可信目标临时开启。点击监控墙可看多机会话，后台仅在墙打开时低频采样。Linux 可识别挂载根处有限 cgroup v1/v2 内存配额。
- 「服务」工具可选 systemd、Docker、Compose、Cron、防火墙、用户、软件包、进程树及网络检查。在 SSH 上按需读取，依赖远端工具与权限。容器变更需确认，其他变更以操作预览为准。
- 文件栏「常用目录」按主机收藏当前目录。双栏支持跨会话复制，右键可查看分块文本、Hex、图片与日志。同步前先检查方向与预览。
- 「设置 → 数据与安全 → 管理应用锁」启用后，Ctrl+Shift+L 手动锁定，可设闲置时限。锁定暂停 MCP 和新的交互，已有 SSH 和传输仍运行。主密码无法找回，锁屏仅保护应用界面，不加密磁盘上的设置和历史。请同时保护系统账户。
- AI 四协议支持流式回复。文件编辑需确认差异，当前连接仅保留最近 8 次文件修改的内存快照，连接中断或文件版本改变时不可直接撤销。代码块支持单行命令填入、确认执行及收藏。
- 本版仅供本地验证，未签名。无跨洲性能、异构系统实机或 24 小时稳定性保证。请勿将真实秘密放进命令、宏、规则、对话或日志。

## 首次启动

解压完整 ZIP，退出旧版，运行文件夹中的 `AstraShell.exe`。请保留同目录的 `resources`、DLL、`mcp-server.mjs` 等文件。桌面配置保存在当前用户的 Electron 数据目录，通常是 `%APPDATA%\AstraShell`。未创建便携标记时仍使用这份本机配置，正在运行的会话无法跨版本迁移。升级前请先保存编辑内容并结束传输。

1. 在欢迎页输入 IP、`root@主机地址` 或 `ssh -p 2222 ubuntu@example.com` 后按回车。临时连接成功后可点「保存为主机」。新建连接可直接「保存并连接」，名称留空会使用地址。
2. 选择密码、本机私钥或 SSH Agent。可以选取扫描到的常用私钥，也可手动选文件。加密私钥需要口令，记住路径不会保存口令。仅用交互验证的服务器可以留空密码，按提示完成 MFA。Windows OpenSSH Agent 需已启动并加载密钥。
3. 首次登录请向管理员或通过可信渠道核对地址、算法与 SHA256 指纹。指纹变化会阻止连接。确认服务器已换钥后，再到设置中移除旧记录。登录窗口的「测试连接」只检查握手，不发送登录密码、也不保存指纹。
4. 「高级设置」可配置端口、分组、系统、代理和最多三级跳板机。自动代理只识别本机 OpenSSH 精确 Host 中支持的回环 SOCKS5 / HTTP CONNECT 规则，不执行 ProxyCommand，不展开 Include、Match 或通配规则。代理失败不会自动改为直连。
5. 欢迎页、主机栏、设置中的「数据与安全」均可导入主机。支持 OpenSSH 配置及 FinalShell、Xshell、MobaXterm 的部分常见 JSON、CSV、会话元数据。先检查预览，确认后只导入选中的主机信息。密码、私钥内容和任意脚本不随配置导入。专有加密数据库和所有历史格式未作兼容保证。

「体验本地沙盒」使用内存中的演示数据。可隐藏示例，或随时连接自己的服务器。

## 终端与文件

- 在设置中选择深色、浅色或跟随系统。默认终端使用纯色背景，可另选壁纸和独立配色。代码编辑器支持查找、替换、撤销与重做，切换界面主题会保留当前编辑内容。
- 可开启选中自动复制和右键粘贴。按住 Shift 再右击打开菜单。Ctrl + 点击仅允许打开 HTTP/HTTPS 链接。拖入文件或文件夹可上传。
- 文件面板默认跟随终端的 OSC 7 目录通知，服务器的 Shell 需主动发送该通知。也可从路径栏或目录右键菜单进入对应终端目录。Ctrl 多选、Shift 连选，支持目录下载、批量下载和确认后批量删除。删除不可撤销。
- 网络中断后重新连接同一主机，选择相同源文件和目标路径再传，即可尝试从断点继续。源文件大小、修改时间或路径变化后不复用旧断点。记录存于本机用户数据目录的 `transfer-resume`，上传临时文件在远端目标旁，下载临时文件在本地目标旁。主动取消会尝试清理本次临时文件。
- 已有同名项目可跳过、保留两者、覆盖文件或合并目录。批量选择按文件和文件夹分开生效。单文件下载使用系统另存为确认。优先使用 OpenSSH 原子替换。缺少扩展时使用备份与重命名，有不同归属时需确认，原位写入不具备原子性。目录传输会跳过符号链接。跨会话复制中断需重试。
- 系统监控、进程和端口展示依赖远端命令与权限。隧道面板支持本地、远程与动态转发。终端选区、文件解读、告警分析会先填入 AI 提问框，请检查内容后再发送。

## 接入已有 Agent

在「AI 助手 → 通过 MCP 接入已有 Agent」中手动打开本机服务。此方式无需在 AstraShell 填大模型 API Key。原客户端仍需自行具备模型访问权限，费用由其服务决定。

- **HTTP** 默认地址为 `http://127.0.0.1:17823/mcp`。使用 Streamable HTTP，无需另装 Node。每次请求都必须携带本机 Bearer Token 或 X-API-Key，带 Origin 的浏览器请求会被拒绝。
- **stdio** 使用外部 `node` 和面板给出的脚本绝对路径。发行版脚本与 EXE 同目录，开发态在 `scripts/mcp-server.mjs`。不要用 AstraShell.exe 充当 Node。脚本读取 `ai-bridge.json`，也可通过 `ASTRASHELL_CONFIG` 指向该文件，或同时指定 `ASTRASHELL_API_URL`（回环根地址，不含 /mcp）与 `ASTRASHELL_API_TOKEN`。
- 面板可复制 HTTP、Claude Code、Codex TOML、Cursor / Windsurf / Cline、Claude Desktop、curl / OpenAPI 配置。检测后只写入手动勾选的受支持客户端，已有文件先备份为 `.bak`，仅更新 astrashell 项。格式异常时请手动处理。备份可能含令牌，需妥善保存。转发配置或截图前请隐藏令牌。
- 点「测试 MCP 连通」检查初始化、工具列表数量与耗时。接口提供 16 个工具、3 个提示和 3 个资源。省略 sessionId 时使用当前已连接会话，模糊匹配出现歧义时请填唯一 ID。连接已保存主机时，缺少凭据、首次指纹或二次验证会要求在桌面完成确认。原 HTTP API 的说明位于 `/v1/openapi.json`，审计位于 `/v1/audit`，事件流位于 `/v1/events`。
- 初始为「只读排查」。具有令牌的客户端仍可读取会话、屏幕和文件。仅向受信任客户端开放，按需启用命令、终端输入、文件写入及界面控制。高危命令和远端文件变更仍须人工确认。正常退出保留端口、令牌、权限和启用状态，下次启动恢复。手动停用后保持关闭。轮换令牌后请更新客户端配置。

## 直连模型与隐私

选择常用服务商，填写密钥、选择模型并点「测试并启用」。此检测请求模型列表，不保证每个模型都可以完成推理。自定义接口支持 OpenAI Chat / Responses、Anthropic Messages 与 Google Gemini 协议。请核对服务地址，远程网关应使用 HTTPS。更换地址须重新提供密钥。

「运行选项」可设置思考强度、上下文、工具轮次、命令超时、执行权限与多智能体协调。∞ 表示不限工具轮次，会增加调用量和费用。执行权限跨会话生效，高危操作和写文件仍需确认，超时后先检查远端实际状态再决定是否重试。

SSH 密码和模型密钥由 Electron safeStorage 在本机加密，分别绑定登录目标和服务地址。旧版未绑定的值需再次确认。MCP 令牌保存在本机接口配置及自行授权的客户端配置中。不要共享用户数据目录。对话、命令历史与长期记忆可能保存在本机，长期记忆可跨会话进入后续模型请求。内置助手会遮盖常见凭据并限制自动读取敏感文件，无法识别任意秘密。请勿粘贴密码、密钥或未脱敏日志，必要时清除历史与记忆。

## 源码验证

在源码目录安装锁定依赖。真实 SSH 测试使用本机回环服务，需要安装 AsyncSSH 的 Python 环境。以下命令在 Windows PowerShell 中执行，按实际环境调整 PYTHON 路径。

```powershell
$env:TEST_SSH='1'
$env:PYTHON=(Resolve-Path '.cache\venv-ssh\Scripts\python.exe').Path
$env:CI='1'
$env:ASTRA_PREVIEW_DIR='.cache/roadmap-05/screens/manual'
npx.cmd tsc --noEmit
node --import tsx --test tests/*.test.ts
npm.cmd run build
npx.cmd playwright test
npm.cmd run test:desktop
$env:ASTRA_PACK_OUT='artifacts/0.2.8-roadmap-r5-manual-'+(Get-Date -Format yyyyMMdd-HHmmss)
npm.cmd run pack
```

浏览器测试需要端口 4173 空闲。桌面测试使用隐藏窗口与独立临时配置。系统级安全开关、SSH 指纹校验和人工授权沿用正常运行逻辑。第三方许可见 `THIRD_PARTY_NOTICES.txt`。

## Code signing policy

Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org).

Team roles:

- Committers and reviewers: [@CarterMike-code](https://github.com/CarterMike-code)
- Approvers: [@CarterMike-code](https://github.com/CarterMike-code)

Privacy policy:

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.
