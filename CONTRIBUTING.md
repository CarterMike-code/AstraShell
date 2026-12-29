# Contributing to AstraShell

[English](#start-here) · [简体中文](#参与贡献)

## Start here

- Search [Issues](https://github.com/CarterMike-code/AstraShell/issues) for similar reports. Include the version, OS, expected result, and a short reproduction using sample data.
- For security reports, follow [SECURITY.md](SECURITY.md). Keep host addresses, account names, tokens, and raw logs out of public reports.
- For a change, fork the repository and create a focused branch. Explain what the user can do differently and include the checks you ran.

## Local checks

With Git and Node.js 24 installed, run these commands from the repository root.

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:ui
```

The browser suite starts a local preview on port `4173`. Use an isolated profile and synthetic data. Oxlint checks correctness, including empty catch blocks. Prettier handles formatting. Give each necessary lint exception a reason on its own line. Unused exceptions fail CI.

### Windows coverage and desktop checks

The default `npm test` skips the AsyncSSH cases unless enabled. After the build, run the full checks in PowerShell with Python installed.

```powershell
python -m venv .cache/ssh
$env:PYTHON = (Resolve-Path .cache/ssh/Scripts/python.exe).Path
& $env:PYTHON -m pip install --only-binary=:all: -r tests/requirements.txt
$env:TEST_SSH = '1'
$env:TEMP = $env:TMP = node -p "require('node:fs').realpathSync.native(require('node:os').tmpdir())"
npm run test:coverage
npm run test:desktop
node tests/stability.mjs --seconds=20 --hosts=3 --churn=10
```

Windows CI requires zero skipped Node tests, including the native PTY. Resolve the temporary directory to its canonical path so the fixtures pass the same directory checks as user selections.

c8 counts all TypeScript and TSX sources in `src/` and TypeScript sources in `electron/`, including unloaded files. Inspect `coverage/index.html` locally. Browser and Electron runs are separate checks. The CI summary reports weighted totals and [four core groups](scripts/check-coverage.ts). Raise [the floors](.github/coverage-baseline.json) alongside reproducible improvements. CI rejects missing results and decreases from the PR base or the previous push.

Use loopback fixtures and mock model responses in tests. Avoid production hosts, real keys, and existing MCP client settings. Include light and dark screenshots for UI changes, with any sensitive details removed.

For documentation changes, keep [English](README.md) and [简体中文](README.zh-CN.md) in sync. Check relative links, Mermaid diagrams, download names, and screenshot captions. New documentation images belong under `docs/images/`. For releases, start from [docs/RELEASE_NOTES_TEMPLATE.md](docs/RELEASE_NOTES_TEMPLATE.md) and include the current command guardrail test suite count and pass status.

---

## 参与贡献

- 先在 [Issues](https://github.com/CarterMike-code/AstraShell/issues) 搜索相近问题。报告问题时，请注明版本、操作系统、预期结果和使用示例数据的复现步骤。
- 安全问题请按[安全策略](SECURITY.md)私下报告。公开内容中请勿包含真实主机地址、账号、令牌或原始日志。
- 修改前可以先 Fork 仓库并创建独立分支。提交拉取请求时请说明用户能感知的变化和实际执行的检查。

## 本地检查

安装 Git 和 Node.js 24 后，在仓库根目录执行[上面的检查命令](#local-checks)。浏览器测试需要本机 `4173` 端口空闲。请使用隔离配置和示例数据。

Oxlint 负责正确性检查，包括空 `catch`，格式由 Prettier 处理。必要的 lint 豁免须逐行说明原因，失效的豁免会导致 CI 失败。

默认 `npm test` 会跳过未启用的 AsyncSSH 用例。安装 Python 并完成构建后，在 PowerShell 中执行 [Windows 全量检查](#windows-coverage-and-desktop-checks)。临时目录使用真实路径，测试数据和用户选择的目录接受相同的安全校验。Windows CI 要求 Node 用例零跳过，包括原生 PTY 测试。

c8 统计 `src/` 下的 TypeScript 和 TSX 文件以及 `electron/` 下的 TypeScript 文件，未加载的文件也计入分母。可在本地打开 `coverage/index.html` 查看明细。浏览器和 Electron 测试单独运行。CI 摘要会列出总体及[四组核心模块](scripts/check-coverage.ts)的加权覆盖率。覆盖率稳定提升后，请在同一 PR 中调高[门槛](.github/coverage-baseline.json)。缺少统计结果或门槛低于 PR 目标提交、推送前提交时，CI 会失败。

请使用本地回环服务和模拟模型，避免连接生产主机、读取真实密钥或修改现有 MCP 客户端配置。界面改动请附上已脱敏的深浅色截图。

修改首页时请同步[英文版](README.md)与[简体中文版](README.zh-CN.md)，检查相对链接、Mermaid 图、下载文件名和截图说明。文档图片存放在 `docs/images/` 中。发版说明请基于 [docs/RELEASE_NOTES_TEMPLATE.md](docs/RELEASE_NOTES_TEMPLATE.md) 编写，并公布当次发布的命令护栏测试集条数与通过情况。
