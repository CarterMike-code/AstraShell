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
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:ui
```

The browser suite starts a local preview on port `4173`. Use an isolated profile and synthetic data. Some SSH tests need Python with AsyncSSH. In PowerShell, set `$env:TEST_SSH = '1'` and point `$env:PYTHON` to that environment’s Python executable. After building, `npm run test:desktop` runs the hidden Electron checks.

Use loopback fixtures and mock model responses in tests. Avoid production hosts, real keys, and existing MCP client settings. Include light and dark screenshots for UI changes, with any sensitive details removed.

For documentation changes, keep [English](README.md) and [简体中文](README.zh-CN.md) in sync. Check relative links, Mermaid diagrams, download names, and screenshot captions. New documentation images belong under `docs/images/`.

---

## 参与贡献

- 先在 [Issues](https://github.com/CarterMike-code/AstraShell/issues) 搜索相近问题。报告问题时，请注明版本、操作系统、预期结果和使用示例数据的复现步骤。
- 安全问题请按[安全策略](SECURITY.md)私下报告。公开内容中请勿包含真实主机地址、账号、令牌或原始日志。
- 修改前可以先 Fork 仓库并创建独立分支。提交拉取请求时请说明用户能感知的变化和实际执行的检查。

## 本地检查

安装 Git 和 Node.js 24 后，在仓库根目录执行[上面的检查命令](#local-checks)。浏览器测试需要本机 `4173` 端口空闲。请使用隔离配置和示例数据。

部分 SSH 测试需要装有 AsyncSSH 的 Python 环境。在 PowerShell 中设置 `$env:TEST_SSH = '1'`，将 `$env:PYTHON` 指向该环境的 Python 可执行文件。构建后运行 `npm run test:desktop` 可执行隐藏 Electron 测试。

请使用本地回环服务和模拟模型，避免连接生产主机、读取真实密钥或修改现有 MCP 客户端配置。界面改动请附上已脱敏的深浅色截图。

修改首页时请同步[英文版](README.md)与[简体中文版](README.zh-CN.md)，检查相对链接、Mermaid 图、下载文件名和截图说明。文档图片存放在 `docs/images/` 中。
