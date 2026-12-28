<p><strong>简体中文</strong> · <a href="README.md">English</a></p>

![AstraShell 深色工作台，同屏显示终端、SFTP 文件、主机监控和 AI 文件差异确认](docs/images/banner-zh.png)

<p>
  <a href="https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0"><img alt="Release v0.3.0" src="https://img.shields.io/badge/Release-v0.3.0-A74E30?style=flat-square&amp;labelColor=34302E"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-A74E30?style=flat-square&amp;labelColor=34302E"></a>
</p>

**Windows x64** · [最新发行版](https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0) · [安装版](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.0/AstraShell-0.3.0-Setup.exe) · [便携 ZIP](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.0/AstraShell-0.3.0-Windows-x64.zip) · [SHA256SUMS.txt](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.0/SHA256SUMS.txt)

![AstraShell 本地沙盒：AI 助手生成 Nginx 配置差异，点击执行后立即生效](docs/images/demo-ai-diff.gif)

## 先核对 AI 改文件的差异

![AI 助手展示 /etc/nginx/nginx.conf 的修改差异，并提供拒绝和批准执行](docs/images/feature-ai-diff-zh.png)

助手可以提出远程文件修改，并先给出差异。你批准之前，文件不会被写入。经批准的内置 AI 与 MCP 文件修改会在本机加密保存重启可恢复的快照，删除默认移入可恢复的远程回收站（`~/.astrashell-trash/`），重连并再次审批后即可从操作审计日志发起恢复。保留策略与恢复边界见[安全细节](docs/security.zh-CN.md)。

## 并排对比远程文件

![SFTP 双栏同时显示 Web Server 与 Database 的根目录](docs/images/feature-sftp-zh.png)

在文件面板打开两台已连接主机，左右对照浏览。复制到另一栏前仍会要求确认。

## 看实时监控和进程列表

![沙盒终端中的进程列表，旁边是 CPU、内存和磁盘图表，CPU 为 56.7%](docs/images/feature-monitor-zh.png)

CPU、内存、磁盘和网络图表通过 SSH 刷新。CPU 突然升高时，可在真实主机打开进程列表；本地沙盒里可以运行 `ps` 查看示例进程。

## 快速上手

1. **v0.3.0 未签名。** 在下载目录打开 PowerShell，运行 `Get-FileHash .\AstraShell-0.3.0-* -Algorithm SHA256`，与校验清单中对应文件的哈希值核对。
2. 运行安装程序，或完整解压 ZIP 后打开 `AstraShell.exe`。
3. 选择 **体验本地沙盒**，用示例数据熟悉工作台。连接自己的服务器时，输入 `user@host`，并通过可信渠道核对主机的 SHA-256 指纹。

### 从源码构建

准备好 Git、Node.js 24 和 npm。

```sh
git clone https://github.com/CarterMike-code/AstraShell.git
cd AstraShell
npm ci
npm run desktop
```

`npm run desktop` 会构建并启动应用。`npm run pack` 会生成解包后的桌面应用目录。Windows 安装包与 ZIP 由[发布工作流](.github/workflows/release-windows.yml)生成。

## 文档

- [方案对比](docs/comparison.zh-CN.md)
- [系统架构](docs/architecture.zh-CN.md)
- [MCP 接入指南](docs/mcp.zh-CN.md)
- [安全细节](docs/security.zh-CN.md)
- [安全策略](SECURITY.md)
- [贡献指南](CONTRIBUTING.md)
- [问题反馈](https://github.com/CarterMike-code/AstraShell/issues)

## 协议

[MIT](LICENSE)
