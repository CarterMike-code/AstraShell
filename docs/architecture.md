# Architecture

[English](architecture.md) · [简体中文](architecture.zh-CN.md) · [README](../README.md)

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

The [model client](../src/core/llm-protocol.ts) supports OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, and Google Gemini. The Ollama preset uses its local OpenAI-compatible endpoint.
