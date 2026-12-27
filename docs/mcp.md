# MCP guide

[English](mcp.md) · [简体中文](mcp.zh-CN.md) · [README](../README.md)

Give an existing client access to [16 tools](../electron/mcp.ts) over Streamable HTTP or stdio. Start with metrics and terminal output. Grant command execution, terminal input, file changes, and UI control separately. Tool calls go into a local audit log.

1. Open **AI Assistant → Connect via MCP**. Enable the bridge and keep the read-only policy.
2. Copy the client configuration from the panel. Streamable HTTP defaults to `http://127.0.0.1:17823/mcp` with a bearer token. For stdio, use Node.js and the [bundled adapter](../scripts/mcp-server.mjs).
3. Call `astrashell_status`, then `astrashell_list_sessions`. Even read-only clients can inspect terminal output and permitted files. Share the token only with trusted clients.

The bridge listens on `127.0.0.1`. Keep it off when unused. See [security details](security.md) and the [security policy](../SECURITY.md).
