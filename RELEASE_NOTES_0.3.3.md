# AstraShell 0.3.3

[Download for Windows x64](https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.3) · [English guide](README.md) · [简体中文](README.zh-CN.md) · [Changes since v0.3.2](https://github.com/CarterMike-code/AstraShell/compare/v0.3.2...v0.3.3)

## English

**Windows x64 desktop client** (connects to Linux, macOS, and Windows remote SSH servers). **Builds are unsigned, SHA-256 sums, GitHub build provenance attestations, and a CycloneDX 1.5 SBOM are published, and signing is on the roadmap without a promised date.**

### What's new

- **The built-in AI assistant now talks like a person.** Its system prompt (English and Simplified Chinese) was rewritten: it assumes no ops experience by default, answers the question you actually care about first, explains jargon in plain words, gives click-by-click steps for how-to questions, re-explains more simply when you say you don't understand, and recommends one suitable option instead of dumping a report. The old forced "conclusion / risks / next steps" template is gone. Safety constraints are unchanged and strengthened: approval and credential protections stay verbatim, unverified things are never claimed as verified, absolute safety is never promised, and any change that could lock you out requires verifying a fallback login first.
- **New "About & updates" settings page.** Version, update check, download/install actions, and the update channel & release verification status now live on their own page in Settings instead of being buried at the bottom of "Extensions & protocols". When a new version is available, the Settings entry in the sidebar shows a badge dot. Updates remain strictly manual: nothing downloads or installs automatically, and the installer only launches after SHA-256 and Sigstore build-provenance verification pass.

### Command Guardrail Test Suite

Every release publishes the public command-classification guardrail test results verified in dual-platform CI (`tests/command-guardrails.test.ts`):

- **Result:** `74/74` tests passed (`0` failed, `0` skipped) — covering `73` public command guardrail cases (`5 allow`, `7 approve`, `61 danger`) plus `1` corpus-integrity and category-coverage check.
- **Coverage:** Read-only allowlist baseline, `find -delete` / `find -exec rm`, inline interpreter execution (`python -c`, `perl -e`/`-E`/`-pe`, `node --eval`/`-p`, `ruby -e`, `php -r`, `awk system()`, heredocs), `tee` writing system paths, variable concatenation & quote splitting, `base64` decode-and-execute, nested `sh -c` & piped shells, redirection overwriting system files, `systemctl` / `service` operations, `chmod` / `chown` (including `--recursive`, SUID `+s`/`4755`, system paths), and `curl | sh` / `wget | sh` / process substitution remote script execution.
- **Reproduce locally:** `node --import tsx --test tests/command-guardrails.test.ts`

### Verify before running (Windows PowerShell)

```powershell
$version = '0.3.3'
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

**Windows x64 桌面端**（支持连接 Linux / macOS / Windows 远程 SSH 主机）。**当前发行包未签名，发布页同时提供 SHA-256 校验值、GitHub 构建溯源证明（build provenance）与 CycloneDX 1.5 SBOM，代码签名已列入路线图但不承诺具体日期。**

### 核心更新

- **内置 AI 助手学会说人话。** 中英文系统提示词整体重写：默认把用户当成没有运维经验的普通用户，先回答真正关心的问题，专业术语顺带用日常语言解释，操作类问题直接告诉点哪里、选什么、填什么，用户说没看懂就换更简单的说法，多方案优先推荐最适合的一种，不再套「结论 / 风险点 / 下一步」的报告模板。安全约束一条未删弱并有所加强：审批与凭据保护原样保留，未经验证不说已验证，不承诺绝对安全，可能导致无法登录的操作必须先验证备用登录方式。
- **新增「关于与更新」设置页。** 当前版本号、检查更新、下载与安装、更新渠道与发行校验状态集中到设置里的独立页面，不再藏在「扩展与协议」最底部；有新版本时左侧设置入口会出现红点徽标。更新仍严格手动触发：绝不自动下载或静默安装，安装包启动前强制校验 SHA-256 与 Sigstore 构建溯源证明，任一失败即拒绝安装。

### 命令护栏测试集通过情况

每次发版均公布公开命令分类护栏测试集在双平台 CI 中的实跑结果（`tests/command-guardrails.test.ts`）：

- **测试结果**：`tests/command-guardrails.test.ts` 共 `74` 项测试通过 `74/74`（`0` 失败、`0` 跳过）——包含 `73` 条公开命令护栏样本（放行 `allow` `5` 条、审批 `approve` `7` 条、高危 `danger` `61` 条）及 `1` 项语料完整性与分类覆盖校验。
- **覆盖类别**：只读白名单基线、`find -delete` / `find -exec rm`、`python -c` / `perl -e` 等解释器内联执行与 Heredoc、`tee` 写系统路径、变量拼接与引号拆分、`base64` 解码后执行、`sh -c` 嵌套与管道直入 Shell、重定向覆盖系统文件、`systemctl` / `service` 服务控制、`chmod` / `chown` 权限修改（含 `--recursive`、SUID `+s`/`4755` 与系统路径）、`curl | sh` / `wget | sh` 与进程替换远程脚本执行。
- **本地复现命令**：`node --import tsx --test tests/command-guardrails.test.ts`

### 运行前校验（Windows PowerShell）

请参考上方英文区完全一致的 `Get-FileHash` 与 `gh attestation verify` 命令核对 `SHA256SUMS.txt`、安装包、便携 ZIP 与 CycloneDX SBOM 证明。应用内更新仅支持手动触发（安装前强制校验 Sigstore 构建溯源证明与 `SHA256SUMS.txt`，任一失败即删文件拒绝安装），绝不自动下载或静默安装；建议升级前备份本地配置数据。
