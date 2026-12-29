# AstraShell <version>

[Download for Windows x64](https://github.com/CarterMike-code/AstraShell/releases/tag/v<version>) · [English guide](README.md) · [简体中文](README.zh-CN.md) · [Changes since v<prev-version>](https://github.com/CarterMike-code/AstraShell/compare/v<prev-version>...v<version>)

## English

**Windows x64 desktop client** (connects to Linux, macOS, and Windows remote SSH servers). **Builds are unsigned, SHA-256 sums and build provenance are published, and signing is on the roadmap without a promised date.**

### What's new

- _Highlight key user-facing changes here._

### Command Guardrail Test Suite

Every release publishes the public command-classification guardrail test results verified in dual-platform CI (`tests/command-guardrails.test.ts`):

- **Result:** `<passed>/<total>` passed (`0` failed, `0` skipped)
- **Coverage:** Read-only allowlist baseline, `find -delete` / `find -exec rm`, inline interpreter execution (`python -c`, `perl -e`/`-E`/`-pe`, `node --eval`/`-p`, `ruby -e`, `php -r`, `awk system()`, heredocs), `tee` writing system paths, variable concatenation & quote splitting (`r''m`, `r\m`, `${IFS}`, `$'\x..'`, dynamic `$var`), `base64` decode-and-execute, nested `sh -c` & piped shells, redirection overwriting system files, `systemctl` / `service` operations, `chmod` / `chown` (including `--recursive`, SUID `+s`/`4755`, system paths), and `curl | sh` / `wget | sh` / process substitution remote script execution.
- **Reproduce locally:** `node --import tsx --test tests/command-guardrails.test.ts`

### Verify before running (Windows PowerShell)

```powershell
$version = '<version>'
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

- _在此填写面向用户的核心更新。_

### 命令护栏测试集通过情况

每次发版均公布公开命令分类护栏测试集在双平台 CI 中的实跑结果（`tests/command-guardrails.test.ts`）：

- **测试结果**：共 `<total>` 条用例，通过 `<passed>/<total>` 条（`0` 失败、`0` 跳过）
- **覆盖类别**：只读白名单基线、`find -delete` / `find -exec rm`、`python -c` / `perl -e` 等解释器内联执行与 Heredoc、`tee` 写系统路径、变量拼接与引号拆分（`r''m`、`r\m`、`${IFS}`、`$'\x..'`、动态变量命令）、`base64` 解码后执行、`sh -c` 嵌套与管道直入 Shell、重定向覆盖系统文件、`systemctl` / `service` 服务控制、`chmod` / `chown` 权限修改（含 `--recursive`、SUID `+s`/`4755` 与系统路径）、`curl | sh` / `wget | sh` 与进程替换远程脚本执行。
- **本地复现命令**：`node --import tsx --test tests/command-guardrails.test.ts`

### 运行前校验（Windows PowerShell）

请参考上方英文区完全一致的 `Get-FileHash` 与 `gh attestation verify` 命令核对 `SHA256SUMS.txt`、安装包、便携 ZIP 与 CycloneDX SBOM 证明。应用内更新仅支持手动触发，不自动下载或静默安装；建议升级前备份本地配置数据。
