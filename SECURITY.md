# Security policy

[English](#report-a-security-issue) · [简体中文](#报告安全问题)

## Report a security issue

Open the [Security tab](https://github.com/CarterMike-code/AstraShell/security). If **Report a vulnerability** is available, use it for a private report. Otherwise, open a [public issue](https://github.com/CarterMike-code/AstraShell/issues/new) asking the maintainer for a private contact method. Keep all technical details out of that request.

In private, include the affected version, operating system, the permission settings involved, and the smallest reproduction using synthetic hosts and data. Describe the observed impact. Never send real passwords, private keys, bearer tokens, raw session recordings, or your application data directory.

## What to protect

- **SSH trust.** Verify the server fingerprint through an independent channel. A changed key [blocks the connection](electron/known-hosts.ts). Confirm the rotation before removing an old trust record.
- **Local data.** The desktop app uses OS-backed encryption for [saved SSH passwords](electron/credential-store.ts) and [model keys](electron/llm-service.ts). This protection does not cover the entire profile. Restrict access to chat history, saved commands, transfer metadata, and audit files.
- **Model requests.** AstraShell has no background product analytics. A provider you configure may receive prompts, selected context, tool results, attachments, and recalled memories. Redaction is best effort. Review inputs and the provider’s data policy.
- **MCP.** The [bridge](electron/agent-api.ts) listens on `127.0.0.1`. Its token may be present in `ai-bridge.json`, client configurations, and their backups. Even read-only access can disclose files and terminal output. Keep the bridge off when unused. Rotate an exposed token and update connected clients.
- **Automation.** Command classification cannot predict every shell side effect. Use a least-privileged remote account. Review the target host, command, and diff before approval. Treat output from remote hosts as untrusted data.

## Release verification

The [v0.2.9 Windows downloads](https://github.com/CarterMike-code/AstraShell/releases/tag/v0.2.9) are unsigned. Verify the file against `SHA256SUMS.txt` from the same release. A matching checksum confirms the bytes match the published file. It does not authenticate the publisher. The [release workflow](.github/workflows/release-windows.yml) includes an optional SignPath stage.

---

## 报告安全问题

打开仓库的 [Security 页面](https://github.com/CarterMike-code/AstraShell/security)。若有 **Report a vulnerability** 按钮，请通过该入口私下提交。若未显示，请在 [Issues](https://github.com/CarterMike-code/AstraShell/issues/new) 中仅询问维护者的私密联系方式，公开内容中不要描述漏洞细节。

私下报告时，请提供受影响的版本、操作系统、权限设置、使用虚构主机与数据的最小复现步骤，以及实际影响。请勿发送真实密码、私钥、令牌、原始会话录像或应用数据目录。

## 使用边界

- **SSH 主机信任。** 通过独立渠道核对指纹。密钥变化会[阻止连接](electron/known-hosts.ts)，请确认管理员已换钥后再移除旧记录。
- **本地数据。** 桌面端通过操作系统加密保存的 [SSH 密码](electron/credential-store.ts)和[模型密钥](electron/llm-service.ts)。对话、历史命令、传输记录和审计文件仍需单独保护。
- **模型请求。** 应用不在后台上报产品使用数据。你配置的服务商可能收到提示词、所选上下文、工具结果、附件和检索出的记忆。自动脱敏有局限，请检查输入内容及服务商的数据政策。
- **MCP。** [桥接服务](electron/agent-api.ts)仅监听 `127.0.0.1`。`ai-bridge.json`、客户端配置及其备份可能含有令牌。只读权限也可能暴露终端输出和文件内容。用完请关闭桥接，令牌泄露后应立即轮换并更新客户端。
- **自动化。** 风险分类无法预测所有 Shell 行为。建议使用最小权限的远程账号，批准前核对主机、命令和文件差异。不要把远程输出视为可信指令。

## 发行包校验

[v0.2.9 Windows 发行包](https://github.com/CarterMike-code/AstraShell/releases/tag/v0.2.9)未签名。请使用同一发行页的 `SHA256SUMS.txt` 核对文件。校验值相符只能确认文件与发布记录一致，无法验证发布者身份。[发布工作流](.github/workflows/release-windows.yml)中保留了可选的 SignPath 签名步骤。
