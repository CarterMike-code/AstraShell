# Windows Package Manager Manifests (Staging)

[English](#english) · [简体中文](#简体中文)

## English

This directory holds ready-to-submit Windows x64 package manifests for AstraShell:

- **WinGet**: `packaging/winget/manifests/c/CarterMike/AstraShell/<version>/` (schema `1.10.0`, `nullsoft`, `Scope: user`, `x64`)
- **Scoop**: `packaging/scoop/astrashell.json` (portable ZIP `AstraShell-<version>-Windows-x64.zip`, `extract_dir: AstraShell-win32-x64`)

> **Note:** The WinGet manifest for `v0.3.1` is under review in `microsoft/winget-pkgs` (PR #520324, awaiting moderator approval); `v0.3.3` is staged in-repo and will be submitted after `v0.3.1` is merged. The Scoop manifest (`packaging/scoop/astrashell.json`) remains staged inside this repository only until upstream Scoop submission is explicitly approved.

### Local validation

Validate the WinGet manifest directory on Windows:

```powershell
winget validate --manifest packaging\winget\manifests\c\CarterMike\AstraShell\0.3.3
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

> **说明**：`v0.3.1` 的 WinGet 清单正在 `microsoft/winget-pkgs`（PR #520324）等待审核合入；`v0.3.3` 清单已同步至仓库内，待 `0.3.1` 合入后再提交更新，不重复提交新版本 PR。Scoop 清单（`packaging/scoop/astrashell.json`）继续仅保留在本仓库内，等 WinGet 结果及维护者确认后再决定是否提交上游 Scoop 仓库。

### 本地校验

在 Windows 上校验 WinGet 清单目录：

```powershell
winget validate --manifest packaging\winget\manifests\c\CarterMike\AstraShell\0.3.3
```

### 新版本同步清单

新版本 GitHub Release 生成 `SHA256SUMS.txt` 后，可执行以下命令同步生成新版本清单：

```powershell
node scripts/update-manifests.mjs <version> <path-to-SHA256SUMS.txt>
```
