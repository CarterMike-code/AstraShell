# Security details

[English](security.md) · [简体中文](security.zh-CN.md) · [README](../README.md)

1. **Network.** No background usage reporting. When you use AI, prompts, attachments, and tool results may reach the [endpoint you select](../electron/llm-service.ts).
2. **Storage.** Electron [safeStorage](../electron/main.ts) encrypts saved SSH passwords and model API keys. Bridge tokens, chat history, and audit logs need separate protection.
3. **Approval.** The [assistant](../src/core/ai-agent.ts) and [MCP gateway](../electron/agent-api.ts) request confirmation for commands classified as dangerous and direct file writes. Review lower-risk automation settings before enabling them.

AstraShell sends no product analytics. Host metrics travel over your SSH connection.

Read the [security policy](../SECURITY.md) before sharing diagnostics or reporting a vulnerability.
