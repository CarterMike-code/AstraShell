# 系统架构

[English](architecture.md) · [简体中文](architecture.zh-CN.md) · [首页](../README.zh-CN.md)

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

[模型客户端](../src/core/llm-protocol.ts)支持 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 和 Google Gemini。Ollama 预设使用本地的 OpenAI 兼容接口。
