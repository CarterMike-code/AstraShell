<p align="center"><img src="public/mark.svg" width="76" alt="AstraShell"></p>
<h1 align="center">AstraShell</h1>
<p align="center">
  <strong>一屏看清终端、远程文件和主机负载。</strong><br>
  本地优先的 SSH 与 SFTP 桌面工作台，可选用内置 AI 助手或接入外部 MCP 客户端。
</p>

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

<p align="center">
  <a href="https://github.com/CarterMike-code/AstraShell/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/CarterMike-code/AstraShell?label=Release&amp;style=flat-square&amp;labelColor=34302E&amp;color=A74E30"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-A74E30?style=flat-square&amp;labelColor=34302E"></a>
  <img alt="Windows x64" src="https://img.shields.io/badge/Platform-Windows_x64-A74E30?style=flat-square&amp;labelColor=34302E">
  <a href="SECURITY.md"><img alt="Zero Telemetry" src="https://img.shields.io/badge/Telemetry-Zero-A74E30?style=flat-square&amp;labelColor=34302E"></a>
  <a href="#mcp-接入指南"><img alt="MCP Ready" src="https://img.shields.io/badge/MCP-Ready-A74E30?style=flat-square&amp;labelColor=34302E"></a>
</p>

<p align="center">
  <a href="https://github.com/CarterMike-code/AstraShell/releases/latest"><strong>下载</strong></a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="#系统架构">系统架构</a> ·
  <a href="#mcp-接入指南">MCP 接入指南</a> ·
  <a href="https://github.com/CarterMike-code/AstraShell/issues">社区讨论</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/workspace-zh-dark.png">
  <img src="docs/images/workspace-zh-light.png" alt="AstraShell 同屏显示 Ubuntu 终端、SFTP 文件、主机指标和关于 Nginx 配置的对话">
</picture>
<p align="center"><em>该改哪份 nginx.conf？本地沙盒同时展示当前目录、主机负载和模拟的 AI 回复。</em></p>

---

## 为什么选择 AstraShell？

终端连着 `web-02`，文件窗口却还停在 `web-01`。AstraShell 让终端、SFTP 和实时图表跟随当前主机。排查故障时，切换一次会话就能看到对应的文件和负载，也不用为此订阅云端 AI 服务。

- **本地优先。** 用密码、密钥或 SSH Agent 连接主机，无需注册 AstraShell 账号或购买订阅。
- **零遥测。** AstraShell 不回传产品使用数据。主机指标通过现有 SSH 连接传到本机。
- **自选 AI 工具。** 可以指定模型接口，通过 MCP 接入已有的助手，也可以全部关闭。

## 核心能力

### SSH 与 SFTP 工作台

分屏操作多台主机，经跳板机连接内网，并排对比本地和远程文件。传输中断后，源文件信息仍匹配即可尝试续传。Shell 支持 OSC 7 时，文件面板还能跟随 `cd` 切换目录。可在文件面板打开 **Shell 集成说明**，复制 bash、zsh、fish 片段；AstraShell 不会自动改写远端文件。

### 无 Agent 实时监控

通过 SSH 查看 CPU、内存、磁盘 I/O 和网络流量。以 Linux 为例，AstraShell 读取 `/proc`，并调用 `df` 和 `ps` 等系统工具。遇到负载峰值，可以直接打开进程列表排查，无需在服务器上安装常驻服务。

### 内置四协议 AI 助手

[模型客户端](src/core/llm-protocol.ts)支持 **OpenAI Chat Completions**、**OpenAI Responses**、**Anthropic Messages** 和 **Google Gemini**。Ollama 预设使用本地的 OpenAI 兼容接口。助手提出文件修改时，你可以先逐行核对差异，再决定是否写入。

### 外部 MCP 桥接

已有客户端可通过 Streamable HTTP 或 stdio 调用 [16 个工具](electron/mcp.ts)。先查看指标和终端输出，再按需分别开放命令执行、终端输入、文件更改和界面控制。工具调用记录保存在本地审计日志中。

## 方案对比

下表比较常见用法，具体能力和默认设置因客户端和套餐而异。

| 使用场景 | AstraShell | 传统 SSH 客户端 | 云端托管 AI 终端 |
| --- | --- | --- | --- |
| 登录 | 使用主机凭据 | 通常只需主机凭据 | AI 功能可能需要账号 |
| 远程文件 | SFTP 与终端同屏 | 常用[独立客户端](https://the.earth.li/~sgtatham/putty/latest/htmldoc/Chapter6.html) | 命令行或内置工具 |
| 主机监控 | 通过 SSH 实时绘图 | 使用 `top` 等命令 | 命令行或集成服务 |
| AI 接入 | 本地或远程接口、MCP | 另接工具 | 托管推理，部分支持自定义接口 |
| 命令审批 | 本地风险判断与确认 | 操作者自行执行 | 由助手权限策略决定 |
| 产品遥测 | 无 | 取决于客户端 | 取决于[服务商和团队设置](https://docs.warp.dev/support-and-community/privacy-and-security/privacy/) |

## 系统架构

Electron 45 主进程通过 ssh2 建立 SSH 连接，管理凭据和本地桥接。界面使用 React 19 与 TypeScript，终端基于 xterm.js，编辑器基于 CodeMirror 6。

```mermaid
flowchart TB
  subgraph Local["AstraShell 本机边界 · 零遥测"]
    UI["桌面工作台"] <--> SSH["SSH · SFTP · 监控"]
    UI <--> AI["四协议 AI 客户端"]
    Vault[("加密凭据库")] --> SSH
    Vault --> AI
    AI <-->|工具请求| Gate["风险判断与人工审批"]
    MCP["MCP 网关 · 令牌与权限"] <--> Gate
    MCP --> Audit[("本地审计日志")]
    Gate <--> SSH
  end
  Client["外部 MCP 客户端"] <-->| 回环 HTTP 或 stdio | MCP
  AI <-->| 可选 | Model["本地或远程模型"]
  SSH <-->| SSH | Host["远程服务器"]
```

## 快速上手

**Windows x64** · [安装版](https://github.com/CarterMike-code/AstraShell/releases/download/v0.2.9/AstraShell-0.2.9-Setup.exe) · [便携 ZIP](https://github.com/CarterMike-code/AstraShell/releases/download/v0.2.9/AstraShell-0.2.9-Windows-x64.zip) · [SHA256SUMS.txt](https://github.com/CarterMike-code/AstraShell/releases/download/v0.2.9/SHA256SUMS.txt)

1. **v0.2.9 未签名。** 在下载目录打开 PowerShell，运行 `Get-FileHash .\AstraShell-0.2.9-* -Algorithm SHA256`，与校验清单中对应文件的哈希值核对。
2. 运行安装程序，或完整解压 ZIP 后打开 `AstraShell.exe`。
3. 选择 **体验本地沙盒**，用示例数据熟悉工作台。连接自己的服务器时，输入 `user@host`，并通过可信渠道核对主机的 SHA-256 指纹。

<details>
<summary>Homebrew 与 WinGet</summary>

- [TODO: 核实官方 Homebrew cask 名称。]
- [TODO: 核实官方 WinGet 软件包 ID。]

</details>

### 从源码构建

准备好 Git、Node.js 24 和 npm。

```sh
git clone https://github.com/CarterMike-code/AstraShell.git
cd AstraShell
npm ci
npm run desktop
```

`npm run desktop` 会构建并启动应用。`npm run pack` 会生成解包后的桌面应用目录。Windows 安装包与 ZIP 由[发布工作流](.github/workflows/release-windows.yml)生成。

### MCP 接入指南

1. 打开 **AI 助手 → 通过 MCP 接入已有 Agent**，启用桥接并保留只读策略。
2. 从面板复制客户端配置。Streamable HTTP 默认地址为 `http://127.0.0.1:17823/mcp`，使用 Bearer 令牌认证。使用 stdio 时，用 Node.js 运行[随附的适配脚本](scripts/mcp-server.mjs)。
3. 先调用 `astrashell_status`，再调用 `astrashell_list_sessions`。只读客户端也能查看终端输出和允许读取的文件，请仅向可信客户端提供令牌。

## 安全与隐私承诺

1. **网络行为。** 不在后台上报使用数据。启用 AI 后，提示词、附件和工具结果可能发送至[你选择的模型接口](electron/llm-service.ts)。
2. **本地存储。** 保存的 SSH 密码和模型 API 密钥由 Electron [safeStorage](electron/main.ts) 加密。桥接令牌、对话历史和审计日志需要单独保护。
3. **人工审批。** [内置助手](src/core/ai-agent.ts)和 [MCP 网关](electron/agent-api.ts)在执行判定为高危的命令或直接写入文件前会请求确认。启用自动执行前，请检查较低风险操作的权限设置。

分享诊断信息或报告漏洞前，请阅读[安全策略](SECURITY.md)。

## 路线图与社区

- [x] SFTP 断点续传、实时主机监控与文件对比
- [x] 四种模型协议和可分项授权的 MCP 桥接
- [ ] Windows 发行版签名，以及 macOS 和 Linux 安装包
- [ ] 多 SSH 会话连续 24 小时稳定性测试

[在 Issues 讨论使用场景](https://github.com/CarterMike-code/AstraShell/issues) · [贡献指南](CONTRIBUTING.md) · [MIT 开源协议](LICENSE)

**你的服务器，由你决定下一步。**
