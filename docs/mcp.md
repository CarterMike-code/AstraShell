# MCP guide

[English](mcp.md) · [简体中文](mcp.zh-CN.md) · [README](../README.md)

Give an existing client access to [16 tools](../electron/mcp.ts) over Streamable HTTP or stdio. Start with metrics and terminal output. Grant command execution, terminal input, file changes, and UI control separately. Tool calls go into a persistent local audit log.

1. Open **AI Assistant → Connect via MCP**. Enable the bridge and keep the read-only policy.
2. Copy the client configuration from the panel. Streamable HTTP defaults to `http://127.0.0.1:17823/mcp` with a bearer token. For stdio, use Node.js and the [bundled adapter](../scripts/mcp-server.mjs).
3. Call `astrashell_status`, then `astrashell_list_sessions`. Even read-only clients can inspect terminal output and permitted files. Share the token only with trusted clients.
4. **Undo & Remote Trash.** Approved `astrashell_write_file` changes save an encrypted pre-edit snapshot locally before writing. Approved `astrashell_file_action` `remove` calls move files, empty directories, approved `recursive=true` trees, and symlinks into `<remote-home>/.astrashell-trash/` (never falling back to permanent deletion if the move fails). Restore any supported change directly from the **Audit Log**, **Pre-edit backups**, or **Remote trash** panel after reconnecting to the verified host and approving the restore.

The bridge listens on `127.0.0.1`. Keep it off when unused. See [security details](security.md) and the [security policy](../SECURITY.md).
