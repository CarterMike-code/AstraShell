# 安全细节

[English](security.md) · [简体中文](security.zh-CN.md) · [首页](../README.zh-CN.md)

1. **网络行为。** 不在后台上报使用数据。启用 AI 后，提示词、附件和工具结果可能发送至[你选择的模型接口](../electron/llm-service.ts)。
2. **本地存储。** Electron [safeStorage](../electron/main.ts) 加密保存的 SSH 密码、模型 API 密钥以及存放在 `userData/undo-snapshots/` 下的[修改前恢复快照](../electron/undo-store.ts)（不透明文件名、仅限当前用户的操作系统 ACL 校验）。快照原文不进入日志、IPC 列表、SSE 事件、导出文件或模型上下文；加密或权限校验失败时直接中止写入，绝不回退明文。桥接令牌、对话历史和审计日志需要单独保护。
3. **人工审批与恢复。** [内置助手](../src/core/ai-agent.ts)和 [MCP 网关](../electron/agent-api.ts)在执行高危命令或更改文件前均会请求确认。AI 与 MCP 删除默认通过受控 SFTP 重命名移入 `<远端主目录>/.astrashell-trash/`（失败时绝不降级为永久删除）。从审计日志、备份列表或远程回收站发起恢复，以及单独彻底删除回收站条目，均由[主进程](../electron/undo-manager.ts)核验主机身份、SSH 指纹、账号和远端版本后再次请求人工审批。
4. **恢复边界。** 本地快照保留策略（默认 100 条 / 30 天）仅自动清理本地加密快照，不清空远程回收站。未重连、锁屏、断线待核对、权限/磁盘空间不足与版本冲突可在处理后重试；本地快照过期、加密材料不可用、回收站被手动清空或已彻底删除、任意 Shell 命令、压缩/解压与上传路径无法自动恢复。
5. **发行校验与手动更新。** 桌面端仅面向 Windows x64。当前发行包未签名，每次发布附带 `SHA256SUMS.txt`、CycloneDX SBOM、运行时依赖清单及 GitHub 构建溯源证明（`gh attestation verify`），代码签名在路线图中但不承诺日期。应用内更新仅支持手动检查、手动下载（必须同时通过钉死本仓库发布工作流与 `token.actions.githubusercontent.com` 的 Sigstore 构建溯源密码学验证及 `SHA256SUMS.txt` 校验，失败即删文件拒绝安装）并手动启动交互式安装向导，绝不静默自动更新。

AstraShell 不回传产品使用数据。主机指标通过现有 SSH 连接传到本机。

分享诊断信息或报告漏洞前，请阅读[安全策略](../SECURITY.md)。
