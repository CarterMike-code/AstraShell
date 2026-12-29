# AstraShell 0.3.1

[Download for Windows x64](https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.1) · [English guide](README.md) · [简体中文](README.zh-CN.md) · [Changes since v0.3.0](https://github.com/CarterMike-code/AstraShell/compare/v0.3.0...v0.3.1)

## English

**Windows x64 desktop client** (connects to Linux, macOS, and Windows remote SSH servers). **Builds are unsigned, SHA-256 sums and build provenance are published, and signing is on the roadmap without a promised date.**

### What's new

- **Remote trash for AI and MCP removals (`~/.astrashell-trash/`).** Approved built-in AI, MCP, and REST removals move files, empty directories, approved recursive directory trees, and symlinks (link entry only, never following targets) into `<remote-home>/.astrashell-trash/<timestamp>-<id>/` via SFTP `rename`. Move failures (cross-filesystem, permission denied, disk full, or server error) abort and preserve the original — AstraShell never falls back to permanent deletion. Permanent purge requires a separate user-initiated `danger` approval.
- **Encrypted restart-safe undo snapshots & audit-log restore.** Approved AI and MCP file edits save pre-edit bytes in `userData/undo-snapshots/` encrypted with AES-256-GCM wrapped by Electron `safeStorage` (Windows DPAPI) with opaque UUID filenames and user-only OS ACLs (`icacls` / `0700`). Supported changes persist across restarts with configurable retention (default `100` snapshots / `30` days, local snapshots only) and can be restored from the audit log, backup list, or remote trash after reconnecting, verifying host identity + SSH fingerprint + version, and explicitly approving.
- **Always-visible SSH host banner & production reconnect review.** Every SSH pane displays its connection name, `user@address:port`, and connection state. Profiles marked as **Production host** display a red banner and pause before signing in on both automatic and manual reconnects until you review the account, target, port, and SSH host fingerprint and explicitly approve.
- **GitHub build provenance attestations & CycloneDX SBOM.** Every Windows x64 release attaches `AstraShell-0.3.1-Setup.exe`, `AstraShell-0.3.1-Windows-x64.zip`, `SHA256SUMS.txt`, `AstraShell-0.3.1-SBOM.cdx.json` (CycloneDX 1.5), and `AstraShell-0.3.1-runtime-dependencies.json`, all covered by GitHub Artifact Attestations (`gh attestation verify`).
- **Manual-only in-app update channel with fail-closed Sigstore provenance verification.** AstraShell never auto-downloads or auto-installs updates. When you manually download an update in the desktop app, the main process verifies both `SHA256SUMS.txt` and the repository's Sigstore build provenance attestation bundle (pinning `token.actions.githubusercontent.com` and `CarterMike-code/AstraShell/.github/workflows/release-windows.yml@refs/tags/v<version>` + exact subject digest). Any failure deletes the downloaded file and refuses to launch — never degrading to SHA-256 only.

### Verify before running (Windows PowerShell)

```powershell
$version = '0.3.1'
$repo = 'CarterMike-code/AstraShell'
$workflow = "$repo/.github/workflows/release-windows.yml"

Get-FileHash ".\AstraShell-$version-*" -Algorithm SHA256
Get-Content .\SHA256SUMS.txt

gh attestation verify ".\AstraShell-$version-Setup.exe" --repo $repo --signer-workflow $workflow
gh attestation verify ".\AstraShell-$version-Windows-x64.zip" --repo $repo --signer-workflow $workflow
gh attestation verify .\SHA256SUMS.txt --repo $repo --signer-workflow $workflow
gh attestation verify ".\AstraShell-$version-Setup.exe" --repo $repo --signer-workflow $workflow --predicate-type https://cyclonedx.org/bom
gh attestation verify ".\AstraShell-$version-Windows-x64.zip" --repo $repo --signer-workflow $workflow --predicate-type https://cyclonedx.org/bom
```

---

## 简体中文

**Windows x64 桌面端**（支持连接 Linux / macOS / Windows 远程 SSH 主机）。**当前发行包未签名，发布页同时提供 SHA-256 校验值与 GitHub 构建溯源证明（build provenance），代码签名已列入路线图但不承诺具体日期。**

### 核心更新

- **AI / MCP 删除默认移入远程回收站（`~/.astrashell-trash/`）。** 经批准的内置 AI、MCP 与 REST 删除默认经受控 SFTP `rename` 将普通文件、空目录、经 `recursive=true` 批准的目录树与符号链接（仅移动链接本体，不跟随目标）移入远端真实主目录下的 `<home>/.astrashell-trash/<时间戳>-<随机ID>/`。跨分区、权限不足、磁盘满或服务端异常均会报错并保留原件，绝不回退为永久删除；彻底删除需用户在回收站列表单独发起并通过 `danger` 审批。
- **重启可恢复的加密快照与审计日志一键恢复。** 经批准的 AI 与 MCP 文件写入会在修改前将原件加密保存至 `userData/undo-snapshots/`（基于 Electron `safeStorage` / Windows DPAPI 封装的 AES-256-GCM、不透明 UUID 文件名与仅限当前用户的系统 ACL 校验）。重启后仍可按可配置保留策略（默认 `100` 份 / `30` 天，仅作用于本地快照）在审计日志、备份列表或远程回收站发起恢复，经主机身份、SSH 指纹、当前版本核验及再次人工审批后执行。
- **终端常驻主机横幅与生产主机重连前身份核对。** 每个 SSH 窗格顶部常驻连接名、`账号@地址:端口` 与连接状态；标记为 **生产主机** 的配置显示红色横幅，断线后无论自动或手动重连都会在登录目标主机前暂停，核对账号、地址、端口与 SSH 指纹并明确点击确认后才继续登录。
- **GitHub 构建溯源证明（Artifact Attestations）、SBOM 与运行时依赖清单。** 每次 Windows x64 发布均附带 `AstraShell-0.3.1-Setup.exe`、`AstraShell-0.3.1-Windows-x64.zip`、`SHA256SUMS.txt`、`AstraShell-0.3.1-SBOM.cdx.json`（CycloneDX 1.5）与 `AstraShell-0.3.1-runtime-dependencies.json`，全量签发 GitHub 构建溯源证明并支持 `gh attestation verify` 校验。
- **应用内手动更新渠道 + Fail-Closed Sigstore 构建溯源校验。** 绝不自动下载或静默自动更新。用户在应用内手动点击下载更新时，主进程同时核对 `SHA256SUMS.txt` 并对本仓库 GitHub Attestations API 返回的 Sigstore bundle 执行完整密码学验证（钉死 OIDC 签发方 `token.actions.githubusercontent.com`、签发工作流 `CarterMike-code/AstraShell/.github/workflows/release-windows.yml@refs/tags/v<版本>` 及文件 subject 摘要）；任一失败即删除下载文件并拒绝安装，绝不降级为只验 SHA-256。

### 运行前校验（Windows PowerShell）

请参考上方英文区完全一致的 `Get-FileHash` 与 `gh attestation verify` 命令核对 `SHA256SUMS.txt`、安装包、便携 ZIP 与 CycloneDX SBOM 证明。建议升级前备份本地配置数据。
