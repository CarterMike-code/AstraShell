# 方案对比

[English](comparison.md) · [简体中文](comparison.zh-CN.md) · [首页](../README.zh-CN.md)

下表比较常见用法，具体能力和默认设置因客户端和套餐而异。

| 使用场景 | AstraShell | 传统 SSH 客户端 | 云端托管 AI 终端 |
| --- | --- | --- | --- |
| 登录 | 使用主机凭据 | 通常只需主机凭据 | AI 功能可能需要账号 |
| 远程文件 | SFTP 与终端同屏 | 常用[独立客户端](https://the.earth.li/~sgtatham/putty/latest/htmldoc/Chapter6.html) | 命令行或内置工具 |
| 主机监控 | 通过 SSH 实时绘图 | 使用 `top` 等命令 | 命令行或集成服务 |
| AI 接入 | 本地或远程接口、MCP | 另接工具 | 托管推理，部分支持自定义接口 |
| 命令审批 | 本地风险判断与确认 | 操作者自行执行 | 由助手权限策略决定 |
| 产品遥测 | 无 | 取决于客户端 | 取决于[服务商和团队设置](https://docs.warp.dev/support-and-community/privacy-and-security/privacy/) |

AstraShell 本地优先：用密码、密钥或 SSH Agent 连接主机，无需注册 AstraShell 账号或购买订阅。主机指标通过现有 SSH 连接传到本机。你可以指定模型接口，通过 MCP 接入已有助手，也可以全部关闭。
