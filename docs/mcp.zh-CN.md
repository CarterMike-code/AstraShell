# MCP 接入指南

[English](mcp.md) · [简体中文](mcp.zh-CN.md) · [首页](../README.zh-CN.md)

已有客户端可通过 Streamable HTTP 或 stdio 调用 [16 个工具](../electron/mcp.ts)。先查看指标和终端输出，再按需分别开放命令执行、终端输入、文件更改和界面控制。工具调用记录持久化保存在本地审计日志中。

1. 打开 **AI 助手 → 通过 MCP 接入已有 Agent**，启用桥接并保留只读策略。
2. 从面板复制客户端配置。Streamable HTTP 默认地址为 `http://127.0.0.1:17823/mcp`，使用 Bearer 令牌认证。使用 stdio 时，用 Node.js 运行[随附的适配脚本](../scripts/mcp-server.mjs)。
3. 先调用 `astrashell_status`，再调用 `astrashell_list_sessions`。只读客户端也能查看终端输出和允许读取的文件，请仅向可信客户端提供令牌。
4. **撤回与远程回收站。** 经批准的 `astrashell_write_file` 会在写入前将原件加密保存为本地快照；经批准的 `astrashell_file_action`（`op=remove`）会将文件、空目录、经 `recursive=true` 批准的非空目录树或符号链接移入 `<远端主目录>/.astrashell-trash/`（移动失败时保留原件，绝不降级为永久删除）。可在 **操作审计**、**修改前备份** 或 **远程回收站** 中按记录发起恢复，重连核验同一主机并再次审批后生效。

桥接服务仅监听 `127.0.0.1`。不用时请关闭。更多说明见[安全细节](security.zh-CN.md)和[安全策略](../SECURITY.md)。
