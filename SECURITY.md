# Security policy

[English](#report-a-security-issue) · [简体中文](#报告安全问题)

## Report a security issue

Open the [Security tab](https://github.com/CarterMike-code/AstraShell/security). If **Report a vulnerability** is available, use it for a private report. Otherwise, open a [public issue](https://github.com/CarterMike-code/AstraShell/issues/new) asking the maintainer for a private contact method. Keep all technical details out of that request.

In private, include the affected version, operating system, the permission settings involved, and the smallest reproduction using synthetic hosts and data. Describe the observed impact. Never send real passwords, private keys, bearer tokens, raw session recordings, or your application data directory.

## What to protect

- **SSH trust.** Verify the server fingerprint through an independent channel. A changed key [blocks the connection](electron/known-hosts.ts). Confirm the rotation before removing an old trust record.
- **Local data.** The desktop app uses OS-backed encryption for [saved SSH passwords](electron/credential-store.ts), [model keys](electron/llm-service.ts), and [pre-edit undo snapshots](electron/undo-store.ts). Snapshots and remote-trash index metadata live in an isolated private subdirectory under `userData` (`undo-snapshots/`) with opaque UUID filenames, AES-256-GCM encryption wrapped by Electron `safeStorage` (Windows DPAPI), and user-only OS access controls (`icacls` on Windows, `0700`/`0600` on POSIX). Plaintext snapshot content is never written to temporary files, logs, audit exports, IPC events, or model context; if encryption or ACL verification fails, the write aborts instead of falling back to plaintext. This protection does not cover the entire profile; still restrict access to chat history, saved commands, transfer metadata, and audit files.
- **Recovery and remote trash.** Previewing a diff, approving an action, moving to remote trash, permanently deleting a trashed item, and restoring a change are distinct steps:
  - Approved built-in AI and MCP file edits save an encrypted pre-edit snapshot before writing and verify the post-write version.
  - Approved built-in AI and MCP removals (`remove`) move files, empty directories, approved recursive directory trees, and symlinks (link entry only, never following targets) into `<remote-home>/.astrashell-trash/<timestamp>-<id>/` via SFTP `rename`. Move failures (cross-filesystem, permission denied, disk full, or server failure) abort and preserve the original — AstraShell never falls back to `unlink`, `rmdir`, recursive deletion, copy-then-delete, or shell removal.
  - Permanent deletion of a trashed item is only available as a separate user-initiated action on a validated trash record ID, requiring a dedicated `danger` approval card.
  - Restoring from the audit log, backup list, remote trash list, or assistant shortcut always runs through main-process verification and human approval. After restarting the app, reconnect to the target host first; restore verifies the saved host identity, SSH host key fingerprint, username, and current remote file version/non-overwrite state before changing anything.
  - **Retention and boundaries.** Local snapshot retention (default: up to `100` snapshots and `30` days, configurable in the MCP/Audit panel) automatically cleans expired local encrypted snapshots only; it never empties remote trash, and clearing the audit log never deletes snapshots or remote trash. Automatic recovery is never guaranteed:
    - *Temporarily retryable:* host not reconnected, screen locked, transient network drop or unverified in-flight outcome (reconnect and reconcile both ends), remote permission or disk-space issue until resolved, or remote conflict requiring manual review.
    - *Permanently unrecoverable:* expired/pruned local snapshot, unavailable or damaged OS encryption key material, manually emptied remote trash, permanently purged trash item, arbitrary shell commands, archive compress/extract, or uploads.
- **Model requests.** AstraShell has no background product analytics. A provider you configure may receive prompts, selected context, tool results, attachments, and recalled memories. Redaction is best effort. Review inputs and the provider’s data policy.
- **MCP.** The [bridge](electron/agent-api.ts) listens on `127.0.0.1`. Its token may be present in `ai-bridge.json`, client configurations, and their backups. Even read-only access can disclose files and terminal output. Keep the bridge off when unused. Rotate an exposed token and update connected clients.
- **Automation.** Command classification cannot predict every shell side effect. Use a least-privileged remote account. Review the target host, command, and diff before approval. Treat output from remote hosts as untrusted data.

## Release verification

AstraShell desktop releases target **Windows x64** only. Builds are unsigned, SHA-256 sums (`SHA256SUMS.txt`), CycloneDX 1.5 SBOM (`AstraShell-<version>-SBOM.cdx.json`), runtime dependency inventory (`AstraShell-<version>-runtime-dependencies.json`), and GitHub artifact build provenance attestations (`gh attestation verify`) are published by [`.github/workflows/release-windows.yml`](.github/workflows/release-windows.yml). Windows Authenticode code signing is on the roadmap without a promised date.

In-app updates are **manual only**: AstraShell never auto-downloads or auto-installs releases. When a user explicitly initiates a download in the desktop app, the main process fetches `SHA256SUMS.txt` and `AstraShell-<version>-Setup.exe` exclusively from official GitHub Release HTTPS hosts, verifies the `SHA256SUMS.txt` SHA-256 digest, and cryptographically verifies the repository's Sigstore build provenance attestation bundle from GitHub's Attestations API (pinning OIDC issuer `https://token.actions.githubusercontent.com`, signer workflow `CarterMike-code/AstraShell/.github/workflows/release-windows.yml@refs/tags/v<version>`, and exact subject digest). A verification failure deletes the download and blocks installation. **Install now** rechecks the digest, requests a normal shutdown and checks the digest again after session cleanup. The silent installer waits for the old process to exit before writing to its folder and restarts AstraShell only on success. Cancelling shutdown discards the request.

---

## 报告安全问题

打开仓库的 [Security 页面](https://github.com/CarterMike-code/AstraShell/security)。若有 **Report a vulnerability** 按钮，请通过该入口私下提交。若未显示，请在 [Issues](https://github.com/CarterMike-code/AstraShell/issues/new) 中仅询问维护者的私密联系方式，公开内容中不要描述漏洞细节。

私下报告时，请提供受影响的版本、操作系统、权限设置、使用虚构主机与数据的最小复现步骤，以及实际影响。请勿发送真实密码、私钥、令牌、原始会话录像或应用数据目录。

## 使用边界

- **SSH 主机信任。** 通过独立渠道核对指纹。密钥变化会[阻止连接](electron/known-hosts.ts)，请确认管理员已换钥后再移除旧记录。
- **本地数据。** 桌面端通过操作系统加密保护保存的 [SSH 密码](electron/credential-store.ts)、[模型密钥](electron/llm-service.ts)以及[修改前恢复快照](electron/undo-store.ts)。快照与远程回收站索引存放在 `userData` 下的独立私有子目录（`undo-snapshots/`），采用不透明 UUID 文件名、基于 Electron `safeStorage`（Windows DPAPI）封装的 AES-256-GCM 加密与仅限当前用户的访问控制（Windows 上校验 `icacls` ACL，POSIX 上校验 `0700`/`0600`）。快照原文不会落盘为明文或临时明文，也不会通过 IPC、SSE、审计日志、导出文件或模型上下文回传；若加密或 ACL 校验不可用，会直接中止写入，绝不回退明文。对话、历史命令、传输记录和审计文件仍需单独保护。
- **撤回与远程回收站。** 差异预览、人工批准、移入远程回收站、彻底永久删除和发起恢复彼此独立：
  - 经批准的内置 AI 与 MCP 文件写入会在修改前加密保存真实原件（新建与空文件严格区分），写后校验版本。
  - 经批准的内置 AI 与 MCP 删除（`remove`）默认通过受控 SFTP `rename` 将文件、空目录、经 `recursive=true` 批准的非空目录树或符号链接（仅移动链接本身，不跟随目标）移入远端真实主目录下的 `<home>/.astrashell-trash/<时间戳>-<随机ID>/`。跨文件系统、权限不足、磁盘满或通用失败均会报错并保留原件，绝不降级为 `unlink`、`rmdir`、递归删除、复制后删除或 Shell 删除。
  - 彻底永久删除仅能由用户在远程回收站列表中针对受控记录 ID 单独发起，并通过独立的 `danger` 审批。
  - 从审计日志、修改前备份、远程回收站或助手快捷按钮发起恢复，均在主进程完成主机身份、可信 SSH 主机指纹、账号、当前版本与防覆盖核验，并须再次人工审批。重启应用后需先主动重连原主机。
  - **保留策略与恢复边界。** 本地快照默认保留上限为 `100` 条与 `30` 天（可在面板中调整），超限后仅自动清理本地加密快照，不会自动清空远程回收站；清空审计日志也不会删除本地快照或远程回收站。系统无法保证自动恢复必然成功：
    - *暂时可重试：* 尚未重连原主机、界面已锁屏、网络中断导致的“待核对”状态（重连后核对两端状态再恢复）、远端权限或磁盘满（解决后重试）、远端文件发生冲突需人工确认。
    - *永久不可恢复：* 本地快照超过保留策略已自动过期清理、系统加密材料不可用或损坏、远程回收站被手动清空、用户已单独审批彻底删除、外部 Shell 命令、压缩/解压与上传路径产生的变更。
- **模型请求。** 应用不在后台上报产品使用数据。你配置的服务商可能收到提示词、所选上下文、工具结果、附件和检索出的记忆。自动脱敏有局限，请检查输入内容及服务商的数据政策。
- **MCP。** [桥接服务](electron/agent-api.ts)仅监听 `127.0.0.1`。`ai-bridge.json`、客户端配置及其备份可能含有令牌。只读权限也可能暴露终端输出和文件内容。用完请关闭桥接，令牌泄露后应立即轮换并更新客户端。
- **自动化。** 风险分类无法预测所有 Shell 行为。建议使用最小权限的远程账号，批准前核对主机、命令和文件差异。不要把远程输出视为可信指令。

## 发行包校验

AstraShell 桌面发行版仅面向 **Windows x64**。发行包当前未签名，[发布工作流](.github/workflows/release-windows.yml)为每次发布提供 `SHA256SUMS.txt`、CycloneDX 1.5 SBOM（`AstraShell-<版本>-SBOM.cdx.json`）、运行时依赖清单（`AstraShell-<版本>-runtime-dependencies.json`）以及 GitHub 构建溯源证明（可用 `gh attestation verify` 校验）。Windows Authenticode 代码签名已列入路线图，但不承诺具体日期。

应用内更新**仅支持手动操作**：AstraShell 绝不后台自动下载或自动安装更新。用户主动点击下载时，主进程仅从官方 GitHub Releases HTTPS 域名白名单获取 `SHA256SUMS.txt` 与 `AstraShell-<版本>-Setup.exe`，先核对 `SHA256SUMS.txt` 校验值，再从本仓库 GitHub Attestations API 拉取 Sigstore 构建溯源证明并执行密码学验签（钉死 OIDC 签发方 `https://token.actions.githubusercontent.com`、签发工作流 `CarterMike-code/AstraShell/.github/workflows/release-windows.yml@refs/tags/v<版本>` 及文件 subject 摘要）。任一校验失败都会删除下载文件并拒绝安装。用户点击 **立即安装** 后，应用复核磁盘文件摘要并请求正常退出，会话清理完成后再次核对摘要。静默安装包会等旧进程退出后再写入原目录，安装成功才重启应用。取消退出也会取消本次安装。
