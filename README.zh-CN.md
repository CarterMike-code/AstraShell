<p><strong>简体中文</strong> · <a href="README.md">English</a></p>

![AstraShell 深色工作台，同屏显示终端、SFTP 文件、主机监控和 AI 文件差异确认](docs/images/banner-zh.png)

<p>
  <a href="https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0"><img alt="Release v0.3.0" src="https://img.shields.io/badge/Release-v0.3.0-A74E30?style=flat-square&amp;labelColor=34302E"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-A74E30?style=flat-square&amp;labelColor=34302E"></a>
</p>

**Windows x64 桌面端**（可连接 Linux / macOS / Windows 远程 SSH 主机）· [最新发行版](https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0) · [安装版](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.0/AstraShell-0.3.0-Setup.exe) · [便携 ZIP](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.0/AstraShell-0.3.0-Windows-x64.zip) · [SHA256SUMS.txt](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.0/SHA256SUMS.txt)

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

1. **当前发行包未签名。** 每次发布提供 SHA-256 校验值与 GitHub 构建溯源证明（build provenance），代码签名在路线图中且不承诺具体日期。运行前请按[验证发行包](#验证发行包)核验下载文件。
2. 运行 Windows x64 安装程序（`AstraShell-<版本>-Setup.exe`，安装到当前用户目录，无需管理员权限），或完整解压便携版（`AstraShell-<版本>-Windows-x64.zip`）后打开 `AstraShell.exe`。
3. 选择 **体验本地沙盒**，用示例数据熟悉工作台。连接自己的服务器时，输入 `user@host`，并通过可信渠道核对主机的 SHA-256 指纹。
4. **仅提供手动更新，绝不自动更新。** 在桌面端（**设置 → 扩展与更新** 或顶部新版本提示条）可手动检查新版本、直接下载官方安装包并强制执行 Sigstore 构建溯源证明与 `SHA256SUMS.txt` 双重校验（任一失败即删文件拒绝安装），确认后由你手动点击 **立即安装** 启动安装向导。

## 重连前核对主机

每个 SSH 窗格顶部都显示连接名、`账号@地址:端口` 和连接状态。蓝色 **SSH** 只表示没有生产标记，不能据此认定是测试环境。横幅显示 AstraShell 连接的目标，无法跟踪在终端里再次执行的 `ssh` 或 `su`。

在 **编辑连接 → 高级选项** 勾选 **生产主机** 并保存。新建的会话会显示红色横幅。断线后，无论自动还是手动重连，AstraShell 都会在登录目标主机前暂停。请核对账号、地址、端口和主机指纹。拿不准就选 **取消重连**。

![生产主机重连时的核对横幅，使用示例数据](docs/images/production-reconnect-zh.png)

## 验证发行包

AstraShell 桌面发行包仅面向 **Windows x64**。发行包当前未签名，提供 SHA-256 校验值与 GitHub 构建溯源证明（build provenance），代码签名在路线图中但不承诺日期。经由 [`.github/workflows/release-windows.yml`](.github/workflows/release-windows.yml) 构建的发行版均附带：

- `AstraShell-<版本>-Setup.exe`（Windows x64 当前用户 NSIS 安装包）
- `AstraShell-<版本>-Windows-x64.zip`（Windows x64 便携压缩包）
- `SHA256SUMS.txt`（各发行文件的 SHA-256 校验清单）
- `AstraShell-<版本>-SBOM.cdx.json`（CycloneDX 1.5 软件物料清单）
- `AstraShell-<版本>-runtime-dependencies.json`（运行时依赖清单）

### 1. 核对 SHA-256 校验值（PowerShell）

在存放下载文件与 `SHA256SUMS.txt` 的目录中执行：

```powershell
$version = '0.3.0'
Get-FileHash ".\AstraShell-$version-*" -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

确认每个文件的哈希值与 `SHA256SUMS.txt` 中对应条目完全一致。

### 2. 使用 `gh attestation verify` 校验构建溯源与 SBOM 证明

安装 [GitHub CLI（`gh` 2.49+）](https://cli.github.com/)后，可验证安装包、便携 ZIP 与 `SHA256SUMS.txt` 确由本仓库官方 Windows 发布工作流直接产出：

```powershell
$version = '0.3.0'
$repo = 'CarterMike-code/AstraShell'
$workflow = "$repo/.github/workflows/release-windows.yml"

gh attestation verify ".\AstraShell-$version-Setup.exe" --repo $repo --signer-workflow $workflow
gh attestation verify ".\AstraShell-$version-Windows-x64.zip" --repo $repo --signer-workflow $workflow
gh attestation verify .\SHA256SUMS.txt --repo $repo --signer-workflow $workflow
```

如需同时校验安装包与便携 ZIP 关联的 CycloneDX SBOM 证明：

```powershell
gh attestation verify ".\AstraShell-$version-Setup.exe" --repo $repo --signer-workflow $workflow --predicate-type https://cyclonedx.org/bom
gh attestation verify ".\AstraShell-$version-Windows-x64.zip" --repo $repo --signer-workflow $workflow --predicate-type https://cyclonedx.org/bom
```

> 说明：GitHub 构建溯源证明（artifact attestations）及随发行版附带的 `SBOM.cdx.json`、`runtime-dependencies.json` 适用于启用新发布工作流后的版本（请将 `$version` 替换为你实际下载的版本号；`v0.3.0` 早于此改动，提供 `SHA256SUMS.txt`）。仓库内预置的 WinGet 与 Scoop 清单草稿见 [`packaging/`](packaging/README.md)。

### 从源码构建

在 Windows x64 上准备好 Git、Node.js 24 和 npm。

```sh
git clone https://github.com/CarterMike-code/AstraShell.git
cd AstraShell
npm ci
npm run desktop
```

`npm run desktop` 会构建并启动应用。`npm run pack` 会生成解包后的 Windows x64 桌面应用目录，并同步产出 `SBOM.cdx.json`、`RUNTIME_DEPENDENCIES.json` 与 `THIRD_PARTY_NOTICES.txt`。Windows x64 安装包、便携 ZIP、SBOM、运行时依赖清单、`SHA256SUMS.txt` 与构建溯源证明均由[发布工作流](.github/workflows/release-windows.yml)生成。

## 文档

- [方案对比](docs/comparison.zh-CN.md)
- [系统架构](docs/architecture.zh-CN.md)
- [MCP 接入指南](docs/mcp.zh-CN.md)
- [安全细节](docs/security.zh-CN.md)
- [安全策略](SECURITY.md)
- [包管理器清单](packaging/README.md)
- [贡献指南](CONTRIBUTING.md)
- [问题反馈](https://github.com/CarterMike-code/AstraShell/issues)

## 协议

[MIT](LICENSE)
