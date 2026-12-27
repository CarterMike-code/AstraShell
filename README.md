<p align="center"><img src="public/mark.svg" width="76" alt="AstraShell"></p>
<h1 align="center">AstraShell</h1>
<p align="center">
  <strong>Your shell, remote files, and live metrics on one screen.</strong><br>
  A local-first SSH and SFTP desktop app with an optional AI assistant and MCP bridge.
</p>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <a href="https://github.com/CarterMike-code/AstraShell/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/CarterMike-code/AstraShell?label=Release&amp;style=flat-square&amp;labelColor=34302E&amp;color=A74E30"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-A74E30?style=flat-square&amp;labelColor=34302E"></a>
  <img alt="Windows x64" src="https://img.shields.io/badge/Platform-Windows_x64-A74E30?style=flat-square&amp;labelColor=34302E">
  <a href="SECURITY.md"><img alt="Zero Telemetry" src="https://img.shields.io/badge/Telemetry-Zero-A74E30?style=flat-square&amp;labelColor=34302E"></a>
  <a href="#mcp-guide"><img alt="MCP Ready" src="https://img.shields.io/badge/MCP-Ready-A74E30?style=flat-square&amp;labelColor=34302E"></a>
</p>

<p align="center">
  <a href="https://github.com/CarterMike-code/AstraShell/releases/latest"><strong>Download</strong></a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#mcp-guide">MCP Guide</a> ·
  <a href="https://github.com/CarterMike-code/AstraShell/issues">Discussions</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/workspace-en-dark.png">
  <img src="docs/images/workspace-en-light.png" alt="AstraShell with an Ubuntu terminal, SFTP file list, host metrics, and an Nginx question in the assistant">
</picture>
<p align="center"><em>Which nginx.conf should you edit? The local sandbox shows the directory, host load, and a sample AI reply.</em></p>

---

## Why AstraShell?

Your shell is on `web-02`, but your file browser is still on `web-01`. Select a session in AstraShell and the terminal, files, and charts switch together. You can investigate a spike, check a config, and review a fix without a cloud account or an AI subscription.

- **Local-first.** Connect with a password, key, or SSH agent. No AstraShell account or subscription required.
- **Zero telemetry.** AstraShell sends no product analytics. Host metrics travel over your SSH connection.
- **Bring your own AI.** Choose a model endpoint, connect an existing assistant over MCP, or leave both off.

## Core features

### SSH & SFTP workspace

Split terminals, connect through jump hosts, and compare local and remote files side by side. Resume interrupted transfers when the source still matches. If your shell emits OSC 7, the file browser can follow `cd`. Open **Shell integration notes** in Files for copyable bash, zsh, and fish snippets. AstraShell never writes those snippets to a remote host.

### Agentless monitoring

Watch CPU, memory, disk I/O, and network traffic over SSH. On Linux, AstraShell reads `/proc` and runs tools such as `df` and `ps`. Open the process list to investigate a spike without installing a monitoring daemon.

### Built-in AI assistant · four protocols

The [model client](src/core/llm-protocol.ts) supports **OpenAI Chat Completions**, **OpenAI Responses**, **Anthropic Messages**, and **Google Gemini**. The Ollama preset uses its local OpenAI-compatible endpoint. Review a proposed file diff before accepting an edit.

### External MCP bridge

Give an existing client access to [16 tools](electron/mcp.ts) over Streamable HTTP or stdio. Start with metrics and terminal output. Grant command execution, terminal input, file changes, and UI control separately. Tool calls go into a local audit log.

## Comparison

Features and defaults vary by product and plan.

| Workflow | AstraShell | Traditional SSH client | Cloud-hosted AI terminal |
| --- | --- | --- | --- |
| Sign-in | Host credentials | Usually host credentials | AI features may require an account |
| Remote files | SFTP beside the shell | Often a [separate client](https://the.earth.li/~sgtatham/putty/latest/htmldoc/Chapter6.html) | Shell commands or built-in tools |
| Host metrics | Live charts over SSH | Commands such as `top` | Commands or integrations |
| AI integration | Local models, hosted APIs, MCP | Bring a separate tool | Managed inference, sometimes custom endpoints |
| Command approval | Local risk checks and prompts | Operator runs commands | Varies by agent policy |
| Product analytics | None | Client-dependent | [Vendor and team settings](https://docs.warp.dev/support-and-community/privacy-and-security/privacy/) |

## Architecture

Electron 45 handles SSH through ssh2, stores credentials, and runs the local bridge. React 19 and TypeScript power the interface, with xterm.js for the terminal and CodeMirror 6 for editing.

```mermaid
flowchart TB
  subgraph Local["AstraShell on your device · zero telemetry"]
    UI["Desktop workspace"] <--> SSH["SSH · SFTP · metrics"]
    UI <--> AI["AI client · four protocols"]
    Vault[("Encrypted credentials")] --> SSH
    Vault --> AI
    AI <-->|Tool requests| Gate["Risk checks and approvals"]
    MCP["MCP gateway · token and policy"] <--> Gate
    MCP --> Audit[("Local audit log")]
    Gate <--> SSH
  end
  Client["External MCP client"] <-->| Loopback HTTP or stdio | MCP
  AI <-->| Optional | Model["Local or hosted model"]
  SSH <-->| SSH | Host["Remote server"]
```

## Quick start

**Windows x64** · [Installer](https://github.com/CarterMike-code/AstraShell/releases/download/v0.2.9/AstraShell-0.2.9-Setup.exe) · [Portable ZIP](https://github.com/CarterMike-code/AstraShell/releases/download/v0.2.9/AstraShell-0.2.9-Windows-x64.zip) · [SHA256SUMS.txt](https://github.com/CarterMike-code/AstraShell/releases/download/v0.2.9/SHA256SUMS.txt)

1. **v0.2.9 is unsigned.** In the download folder, run `Get-FileHash .\AstraShell-0.2.9-* -Algorithm SHA256` in PowerShell. Compare the result with the matching entry in `SHA256SUMS.txt`.
2. Run the installer or extract the entire ZIP and open `AstraShell.exe`.
3. Select **Try Local Sandbox** to explore with sample data. For a real host, enter `user@host` and verify its SHA-256 fingerprint through a trusted channel.

<details>
<summary>Homebrew and WinGet</summary>

- [TODO: Verify the official Homebrew cask name.]
- [TODO: Verify the official WinGet package ID.]

</details>

### Build from source

Use Git, Node.js 24, and npm.

```sh
git clone https://github.com/CarterMike-code/AstraShell.git
cd AstraShell
npm ci
npm run desktop
```

`npm run desktop` builds and launches the app. `npm run pack` creates an unpacked desktop build. The [release workflow](.github/workflows/release-windows.yml) builds the Windows installer and ZIP.

### MCP guide

1. Open **AI Assistant → Connect via MCP**. Enable the bridge and keep the read-only policy.
2. Copy the client configuration from the panel. Streamable HTTP defaults to `http://127.0.0.1:17823/mcp` with a bearer token. For stdio, use Node.js and the [bundled adapter](scripts/mcp-server.mjs).
3. Call `astrashell_status`, then `astrashell_list_sessions`. Even read-only clients can inspect terminal output and permitted files. Share the token only with trusted clients.

## Security & privacy pledge

1. **Network.** No background usage reporting. When you use AI, prompts, attachments, and tool results may reach the [endpoint you select](electron/llm-service.ts).
2. **Storage.** Electron [safeStorage](electron/main.ts) encrypts saved SSH passwords and model API keys. Bridge tokens, chat history, and audit logs need separate protection.
3. **Approval.** The [assistant](src/core/ai-agent.ts) and [MCP gateway](electron/agent-api.ts) request confirmation for commands classified as dangerous and direct file writes. Review lower-risk automation settings before enabling them.

Read the [security policy](SECURITY.md) before sharing diagnostics or reporting a vulnerability.

## Roadmap & community

- [x] Resumable SFTP, live host metrics, and file diffs
- [x] Four model protocols and per-operation MCP permissions
- [ ] Signed Windows releases and packaged macOS and Linux builds
- [ ] 24-hour stability tests with multiple SSH sessions

[Discuss a workflow in Issues](https://github.com/CarterMike-code/AstraShell/issues) · [Contribute](CONTRIBUTING.md) · [MIT license](LICENSE)

**Your servers. Your call.**
