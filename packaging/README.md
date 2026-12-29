# Windows Package Manager Manifests (Staging)

[English](#english) · [简体中文](#简体中文)

## English

This directory holds ready-to-submit Windows x64 package manifests for AstraShell:

- **WinGet**: `packaging/winget/manifests/c/CarterMike/AstraShell/<version>/` (schema `1.10.0`, `nullsoft`, `Scope: user`, `x64`)
- **Scoop**: `packaging/scoop/astrashell.json` (portable ZIP `AstraShell-<version>-Windows-x64.zip`, `extract_dir: AstraShell-win32-x64`)

> **Important:** These manifests are staged inside the AstraShell repository only. Do **not** open a pull request to `microsoft/winget-pkgs` or an upstream Scoop bucket until the maintainer explicitly approves the submission.

### Local validation

Validate the WinGet manifest directory on Windows:

```powershell
winget validate --manifest packaging\winget\manifests\c\CarterMike\AstraShell\0.3.0
```

Test installing from the local Scoop manifest (when Scoop is installed):

```powershell
scoop install .\packaging\scoop\astrashell.json
```

### Updating manifests for a new release

After a new GitHub Release publishes `SHA256SUMS.txt`, regenerate both manifests with:

```powershell
node scripts/update-manifests.mjs <version> <path-to-SHA256SUMS.txt>
```

---

## 简体中文

本目录存放 AstraShell 的 Windows x64 包管理器清单草稿：

- **WinGet**：`packaging/winget/manifests/c/CarterMike/AstraShell/<version>/`（schema `1.10.0`，`nullsoft`，`Scope: user`，`x64`）
- **Scoop**：`packaging/scoop/astrashell.json`（便携 ZIP `AstraShell-<version>-Windows-x64.zip`，`extract_dir: AstraShell-win32-x64`）

> **注意**：当前清单仅存放在仓库内待审，**在维护者明确确认前，不要向上游 `microsoft/winget-pkgs` 或 Scoop 仓库提交 PR**。

### 本地校验

在 Windows 上校验 WinGet 清单目录：

```powershell
winget validate --manifest packaging\winget\manifests\c\CarterMike\AstraShell\0.3.0
```

### 新版本同步清单

新版本 GitHub Release 生成 `SHA256SUMS.txt` 后，可执行以下命令同步生成新版本清单：

```powershell
node scripts/update-manifests.mjs <version> <path-to-SHA256SUMS.txt>
```
