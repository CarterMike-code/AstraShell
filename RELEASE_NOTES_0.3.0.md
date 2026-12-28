# AstraShell 0.3.0

[Download for Windows x64](https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0) · [English guide](README.md) · [简体中文](README.zh-CN.md) · [Changes since v0.2.9](https://github.com/CarterMike-code/AstraShell/compare/v0.2.9...v0.3.0)

## English

**For MCP clients and the built-in assistant.** Setting `directory=true` now removes only an empty directory by default. To remove a tree, explicitly set both `directory=true` and `recursive=true`. The high-risk approval shows the path, the scope and the irreversible effect. Directory trees cannot be restored from file snapshots.

- **Wave 1 · Connection recovery.** SSH retries eligible disconnects using saved credentials. Authentication and host-key failures still require attention. Recovery prompts explain the cause in English or Chinese. Quick Connect recognizes host and port pairs and SSH commands. SFTP opens links to files and directories.
- **Wave 2 · OpenSSH import and continuity.** Import `~/.ssh/config` with `Include`, `Host *` defaults and `ProxyJump` chains. Preview aliases and unsupported directives, rescan and compare changes, and optionally import `known_hosts` without replacing trusted fingerprints. On reconnect, session logs and watched uploads pause and resume. You can retry immediately and see which jump host failed.
- **Wave 3 · Terminal and SFTP.** Jump between OSC 133 command blocks, copy commands and output, check search match counts, use regular expressions and preview multiline pastes. Move focus between split panes with the keyboard and restore layouts. Transfers show progress, speed and ETA with pause and retry controls. The editor detects conflicting writes. Large directories use virtualized rows, and links show their targets.
- **Wave 4 · AI and MCP safeguards.** A shared approval card identifies the host, action and risk. High-risk commands are held for approval, with additional checks for production hosts. Sensitive values are redacted locally before model requests. Restore supported text edits from snapshots and filter and export redacted audit records.
- **Maintenance and updates.** SFTP removes approved trees depth first, rechecks paths and unlinks symbolic links without traversing their targets. Startup checks GitHub Releases for a newer stable version at most once per 24 hours, without sending telemetry or host details. The bilingual guides and screenshots were redesigned. Pull requests run on Node 24 with checkout and setup-node v7 and TypeScript 7.1.2. Dependabot keeps Node types on 24.x.
- **Wave 5 · Internal changes.** A thin workspace facade delegates to host, session, file, AI, preference, storage and type modules. English and Chinese catalogs share semantic keys and matching placeholders. The main process validates IPC arguments, including an OS-assigned loopback port for MCP. Background tabs batch terminal output.

### Workspace refinements

- The selected host has a separate marker from its connection status. Long labels have tooltips and leave room for the production badge and keyboard-accessible actions.
- SFTP aligns sizes on the right, highlights the selected row and active sort column, and shows full filenames and link targets on hover. Empty files read `0 B` and directories use a dash.
- Network and disk I/O readings appear above their charts. Rate charts show measured peaks, while percentage charts label the scale limit. Copy system details with the keyboard. Fleet cards distinguish missing totals from zero usage and mark threshold alerts.

Back up local data before upgrading. Choose the installer or extract the entire portable ZIP into a new folder. This build is unsigned. Compare the SHA-256 of the downloaded file with `SHA256SUMS.txt` on the release page.

## 简体中文

**MCP 客户端和内置 AI 助手请注意。** 只传 `directory=true` 时，默认只能删除空目录。要删除整个目录树，必须同时显式传入 `directory=true` 和 `recursive=true`。高危审批会写明目标路径、删除范围和操作不可撤销。文件快照无法还原已删除的目录树。

- **Wave 1 · 连接恢复。** SSH 在符合条件的断线后使用已保存的凭据重连。认证失败和主机指纹异常仍需人工处理。中英文恢复提示解释断线原因。快速连接支持主机加端口及 SSH 命令，SFTP 可打开指向文件或目录的符号链接。
- **Wave 2 · OpenSSH 导入与会话连续性。** 导入 `~/.ssh/config` 时解析 `Include`、`Host *` 默认值和 `ProxyJump` 跳板链。可预览别名和未支持的指令，重新扫描并对比差异，还可选择导入 `known_hosts`，保留已信任的指纹。重连期间会话日志和文件自动回传会暂停，连上后恢复。支持立即重试，并标明失败的跳板主机。
- **Wave 3 · 终端与 SFTP。** 支持 OSC 133 命令块跳转、复制命令和输出、搜索匹配计数与正则表达式、多行粘贴预览确认，以及键盘切换分屏焦点和布局恢复。传输队列显示进度、速度和预计剩余时间，支持暂停与重试。在线编辑会检测写入冲突，大目录采用虚拟列表，软链接显示目标。
- **Wave 4 · AI 与 MCP 安全。** 统一审批卡展示目标主机、操作和风险原因，拦截高危命令并要求确认，生产主机增加保护。向模型发送请求前在本地脱敏，支持从快照一键还原适用的文本编辑，审计记录可筛选并脱敏导出。
- **工程与体验。** SFTP 经确认后按深度优先顺序删除非空目录，复核路径并只删除软链接本身，防止越出目标目录。启动时检查 GitHub Release 的稳定版本，24 小时内最多请求一次，零遥测，不发送主机资料。双语指南和展示图已重新设计。PR 在 Node 24 下运行 CI，使用 checkout 和 setup-node v7、TypeScript 7.1.2，Dependabot 将 Node 类型更新限制在 24.x。
- **Wave 5 · 内部重构。** 工作区保留统一入口，主机、会话、文件、AI、偏好、存储和类型拆分到独立模块。中英词典统一采用稳定语义键，并检查键与占位符一致性。主进程校验 IPC 参数，MCP 可请求系统分配空闲的本地回环端口。后台标签合并输出并节流。

### 工作台界面细节

- 主机选中标记与连接状态灯分开显示。长名称可悬停查看，生产标签和管理按钮保留独立空间，键盘也能聚焦操作按钮。
- SFTP 文件大小右对齐，选中行和当前排序列更醒目。悬停可看完整文件名及软链接目标，空文件显示 `0 B`，目录显示短横线。
- 网络和磁盘读写的实时读数移至趋势图上方。速率图显示实测峰值，百分比图标明刻度上限。系统信息支持键盘复制，多机监控卡片区分数据缺失与零占用，并明确标记超限项。

建议升级前备份本地数据。安装版和便携 ZIP 二选一，便携版请完整解压到新目录。本版未签名，请使用发行页的 `SHA256SUMS.txt` 核对下载文件的 SHA-256。
