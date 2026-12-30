# AstraShell 0.3.4

**Windows x64** · [Setup.exe](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.4/AstraShell-0.3.4-Setup.exe) · [Portable ZIP](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.4/AstraShell-0.3.4-Windows-x64.zip) · [SHA256SUMS.txt](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.4/SHA256SUMS.txt) · [Changes since v0.3.3](https://github.com/CarterMike-code/AstraShell/compare/v0.3.3...v0.3.4)

## 简体中文

**从 v0.3.3 或更早版本升级时，旧客户端仍可能打开安装向导。** 请保存工作、退出旧版，在向导中选择原安装目录。首次双击安装包也仍可自选目录。

- [应用内更新](https://github.com/CarterMike-code/AstraShell/pull/25) 从 v0.3.4 更新到后续版本时生效。手动下载并通过 SHA-256 和 Sigstore 构建溯源校验后，点击 **立即安装**。AstraShell 正常退出，在原目录静默安装，成功后自动重启。不会自动下载或自行安装。
- 有活动会话时可以取消退出。编辑器打开时，请先保存并关闭。若安装失败，可以打开下载文件夹或查看发布页。校验失败会拒绝安装并清理文件。
- [测试诊断](https://github.com/CarterMike-code/AstraShell/pull/26) 将本地 SFTP 测试的步骤、耗时、连接事件和服务端日志尾部写入失败摘要，便于调查偶发断连。此改动仅涉及测试，断连原因仍待确认。

**命令护栏** 74 项测试全部通过，0 失败，0 跳过。其中 73 条命令分别覆盖放行 5 条、审批 7 条、危险操作 61 条，另有 1 项检查测试集完整性。审批策略未变。

当前构建未签名，随版本发布 SHA-256 校验值和构建溯源证明。代码签名在路线图中，不承诺日期。下方提供 PowerShell 验证命令。

## English

**Upgrading from v0.3.3 or earlier may still open the old installer wizard.** Save your work, close the old app and choose its existing folder. Running Setup directly still lets you choose a folder.

- [In-app updates](https://github.com/CarterMike-code/AstraShell/pull/25) from v0.3.4 to a later version install in place. Download the update yourself. After SHA-256 and Sigstore build provenance checks pass, click **Install now**. AstraShell closes normally, installs without a wizard and restarts after success. Downloads and installations still require separate user actions.
- You can cancel if sessions are active. Save and close any open editor first. If installation fails, open the download folder or view the release. Failed verification blocks installation and removes the file.
- [Test diagnostics](https://github.com/CarterMike-code/AstraShell/pull/26) now include the step, elapsed time, connection events and fixture stderr tail in the local SFTP test failure summary. The intermittent disconnect remains under investigation.

**Command guardrails** passed 74 of 74 tests with no failures or skips. The 73 commands cover 5 allowed, 7 requiring approval and 61 classified as dangerous. One test checks the corpus itself. Approval rules are unchanged.

Builds are unsigned, SHA-256 sums and build provenance are published, signing is on the roadmap without a promised date.

## Verify Windows x64 downloads · 验证 Windows x64 下载文件

[SBOM](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.4/AstraShell-0.3.4-SBOM.cdx.json) · [Runtime dependencies / 运行时依赖](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.4/AstraShell-0.3.4-runtime-dependencies.json) · [English guide](https://github.com/CarterMike-code/AstraShell/blob/v0.3.4/README.md) · [中文指南](https://github.com/CarterMike-code/AstraShell/blob/v0.3.4/README.zh-CN.md)

Download the five linked files into one folder. Run PowerShell there with GitHub CLI installed. 将以上五个文件下载到同一文件夹，安装 GitHub CLI 后在该目录运行 PowerShell。

```powershell
$repo = 'CarterMike-code/AstraShell'
$workflow = "$repo/.github/workflows/release-windows.yml"
$setup = 'AstraShell-0.3.4-Setup.exe'
$zip = 'AstraShell-0.3.4-Windows-x64.zip'
$sums = Get-Content -LiteralPath '.\SHA256SUMS.txt'
gh attestation verify .\SHA256SUMS.txt --repo $repo --signer-workflow $workflow
if ($LASTEXITCODE -ne 0) { throw 'Unverified checksum list' }
foreach ($file in @($setup, $zip, 'AstraShell-0.3.4-SBOM.cdx.json', 'AstraShell-0.3.4-runtime-dependencies.json')) {
  $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256 -ErrorAction Stop).Hash
  if ($sums -notcontains "$hash  $file") { throw "SHA-256 mismatch for $file" }
  gh attestation verify $file --repo $repo --signer-workflow $workflow
  if ($LASTEXITCODE -ne 0) { throw "Unverified build of $file" }
}
foreach ($file in @($setup, $zip)) {
  gh attestation verify $file --repo $repo --signer-workflow $workflow --predicate-type https://cyclonedx.org/bom
  if ($LASTEXITCODE -ne 0) { throw "Unverified SBOM for $file" }
}
```

Reproduce the guardrail tests locally · 本地复测命令护栏

```powershell
node --import tsx --test tests/command-guardrails.test.ts
```
