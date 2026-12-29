# AstraShell 0.3.2

[Download for Windows x64](https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.2) · [English guide](README.md) · [简体中文](README.zh-CN.md) · [Changes since v0.3.1](https://github.com/CarterMike-code/AstraShell/compare/v0.3.1...v0.3.2)

## English

**Windows x64 desktop client** (connects to Linux, macOS, and Windows remote SSH servers). **Builds are unsigned, SHA-256 sums, GitHub build provenance attestations, and a CycloneDX 1.5 SBOM are published, and signing is on the roadmap without a promised date.**

### What's new

- **Public command-classification guardrail suite (`tests/command-guardrails.test.ts`).** Added an open CI-gated evasion corpus verifying `allow`, `approve`, and `danger` classifications across `find -delete`, inline interpreters, `tee` to system paths, quote/variable obfuscation, `base64` decode-and-execute, nested `sh -c`, system-file redirection, `systemctl`/`service`, `chmod`/`chown`, and `curl|sh` pipelines (see exact results below).
- **Enriched approval cards (3 security metadata badges).** Built-in AI and MCP approval cards now show:
  1. Whether the target host is marked as a **Production host**;
  2. The **operation source** (built-in AI assistant vs. the specific MCP client name);
  3. **Recoverability** (encrypted snapshot, remote trash, or **Irreversible**, with stronger visual emphasis for irreversible actions).
- **System monitor panel collapsed by default while disconnected.** Reclaims terminal workspace when no host is connected while allowing manual expansion and remembering your preference.
- **Modular workspace & UI refactoring (`ai.ts` and `AiAssistant.tsx`).** Split the ~1,580-line AI workspace module and ~1,000-line AI assistant component into focused submodules with zero behavioral change and all existing tests passing without modifying assertions.
- **44.1% smaller Vite main entry bundle with zero chunk warnings.** Split stable `icons`, `i18n-zh`, `i18n-en`, and `ai-engine` vendor/runtime chunks without raising `chunkSizeWarningLimit`, cutting `dist/assets/index-*.js` from `543.79 kB` (`171.69 kB` gzip) down to `303.74 kB` (`87.56 kB` gzip).
- **Safer `~/.ssh/config` import preview.** Imports `Host`, `HostName`, `Port`, `User`, and `IdentityFile` with a mandatory preview step: existing/changed hosts are unchecked by default and never auto-overwritten, private keys are referenced by local path token only (key bytes are never copied), and unrecognized directives are listed with a one-click redacted feedback snippet.
- **Reconnect backoff, OS network-switch handling, and documented recovery boundaries.** Added bounded exponential backoff (`1/2/4/8/16/30 s`, max `10` retries), OS network-interface-change classification, sleep/wake liveness re-probing, clearer banner retry hints, and explicit recovery boundaries in `docs/security.md`. **Production hosts still pause for explicit pre-auth identity verification on every automatic or manual reconnect.**

### Command Guardrail Test Suite

Every release publishes the public command-classification guardrail test results verified in dual-platform CI (`tests/command-guardrails.test.ts`):

- **Result:** `74/74` tests passed (`0` failed, `0` skipped) — covering `73` public command guardrail cases (`5 allow`, `7 approve`, `61 danger`) plus `1` corpus-integrity and category-coverage check (alongside `5/5` approval-card and monitor-collapse tests in `tests/phase4-approval-quality.test.ts`).
- **Coverage:** Read-only allowlist baseline, `find -delete` / `find -exec rm`, inline interpreter execution (`python -c`, `perl -e`/`-E`/`-pe`, `node --eval`/`-p`, `ruby -e`, `php -r`, `awk system()`, heredocs), `tee` writing system paths, variable concatenation & quote splitting (`r''m`, `r\m`, `${IFS}`, `$'\x..'`, dynamic `$var`), `base64` decode-and-execute, nested `sh -c` & piped shells, redirection overwriting system files, `systemctl` / `service` operations, `chmod` / `chown` (including `--recursive`, SUID `+s`/`4755`, system paths), and `curl | sh` / `wget | sh` / process substitution remote script execution.
- **Reproduce locally:** `node --import tsx --test tests/command-guardrails.test.ts`

### Verify before running (Windows PowerShell)

```powershell
$version = '0.3.2'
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

- **公开命令分类护栏测试集进入双平台 CI（`tests/command-guardrails.test.ts`）。** 覆盖 `find -delete`、解释器内联执行、`tee` 写系统路径、引号/变量拼接绕过、`base64` 解码执行、`sh -c` 嵌套、系统文件重定向、`systemctl`/`service`、`chmod`/`chown` 与 `curl|sh` 管道等真实绕过写法，逐条断言放行 / 审批 / `danger` 分类（详见下方测试结果）。
- **审批卡补强三项安全信息标签。** 内置 AI 与 MCP 审批卡同步展示：
  1. 目标主机是否为**生产主机**标记；
  2. **操作来源**（内置 AI 助手或具体 MCP 客户端名称）；
  3. **可恢复性**（加密快照 / 进远程回收站 / **不可恢复**，不可恢复操作以醒目警示样式区分）。
- **未连接主机时右侧系统监控面板默认收起。** 将更多视口空间留给终端，同时支持手动展开并记住个人偏好。
- **`ai.ts` 与 `AiAssistant.tsx` 按职责模块化拆分。** 纯重构、零行为变更，原有测试一条未改断言且全部通过，提升代码可维护性。
- **Vite 主入口分块体积下降 44.1% 且消除构建警告。** 在不调高默认 `500 kB` 阈值的前提下合理拆分 `icons`、`i18n-zh`、`i18n-en` 与 `ai-engine` 分块，`dist/assets/index-*.js` 从 `543.79 kB`（gzip `171.69 kB`）降至 `303.74 kB`（gzip `87.56 kB`）。
- **`~/.ssh/config` 导入防覆盖与脱敏反馈。** 导入 `Host` / `HostName` / `Port` / `User` / `IdentityFile` 前强制预览确认：已存在或有变更的主机默认不勾选、绝不自动覆盖；私钥仅引用本地路径令牌、绝不复制私钥内容；未识别指令集中展示并支持一键复制脱敏反馈片段。
- **重连退避、网络切换识别与恢复边界文档。** 完善有界指数退避（`1/2/4/8/16/30` 秒，最多 `10` 次）、系统网络接口切换瞬断识别、休眠唤醒探活与横幅重试提示，并在 `docs/security.zh-CN.md` 写明重连恢复边界。**生产主机重连仍强制停在认证前走既有身份核对，绝不跳过确认。**

### 命令护栏测试集通过情况

每次发版均公布公开命令分类护栏测试集在双平台 CI 中的实跑结果（`tests/command-guardrails.test.ts`）：

- **测试结果**：`tests/command-guardrails.test.ts` 共 `74` 项测试通过 `74/74`（`0` 失败、`0` 跳过）——包含 `73` 条公开命令护栏样本（放行 `allow` `5` 条、审批 `approve` `7` 条、高危 `danger` `61` 条）及 `1` 项语料完整性与分类覆盖校验（另含 `tests/phase4-approval-quality.test.ts` `5/5` 项审批卡与监控面板用例）。
- **覆盖类别**：只读白名单基线、`find -delete` / `find -exec rm`、`python -c` / `perl -e` 等解释器内联执行与 Heredoc、`tee` 写系统路径、变量拼接与引号拆分（`r''m`、`r\m`、`${IFS}`、`$'\x..'`、动态变量命令）、`base64` 解码后执行、`sh -c` 嵌套与管道直入 Shell、重定向覆盖系统文件、`systemctl` / `service` 服务控制、`chmod` / `chown` 权限修改（含 `--recursive`、SUID `+s`/`4755` 与系统路径）、`curl | sh` / `wget | sh` 与进程替换远程脚本执行。
- **本地复现命令**：`node --import tsx --test tests/command-guardrails.test.ts`

### 运行前校验（Windows PowerShell）

请参考上方英文区完全一致的 `Get-FileHash` 与 `gh attestation verify` 命令核对 `SHA256SUMS.txt`、安装包、便携 ZIP 与 CycloneDX SBOM 证明。应用内更新仅支持手动触发（安装前强制校验 Sigstore 构建溯源证明与 `SHA256SUMS.txt`，任一失败即删文件拒绝安装），绝不自动下载或静默安装；建议升级前备份本地配置数据。
