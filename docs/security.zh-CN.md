# 安全细节

[English](security.md) · [简体中文](security.zh-CN.md) · [首页](../README.zh-CN.md)

1. **网络行为。** 不在后台上报使用数据。启用 AI 后，提示词、附件和工具结果可能发送至[你选择的模型接口](../electron/llm-service.ts)。
2. **本地存储。** 保存的 SSH 密码和模型 API 密钥由 Electron [safeStorage](../electron/main.ts) 加密。桥接令牌、对话历史和审计日志需要单独保护。
3. **人工审批。** [内置助手](../src/core/ai-agent.ts)和 [MCP 网关](../electron/agent-api.ts)在执行判定为高危的命令或直接写入文件前会请求确认。启用自动执行前，请检查较低风险操作的权限设置。

AstraShell 不回传产品使用数据。主机指标通过现有 SSH 连接传到本机。

分享诊断信息或报告漏洞前，请阅读[安全策略](../SECURITY.md)。
