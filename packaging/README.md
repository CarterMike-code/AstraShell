# Windows Package Manager Manifests (Staging)

[English](#english) · [简体中文](#简体中文)

## English

This directory holds ready-to-submit Windows x64 package manifests for AstraShell:

- **WinGet**: `packaging/winget/manifests/c/CarterMike/AstraShell/<version>/` (schema `1.10.0`, `nullsoft`, `Scope: user`, `x64`)
- **Scoop**: `packaging/scoop/astrashell.json` (portable ZIP `AstraShell-<version>-Windows-x64.zip`, `extract_dir: AstraShell-win32-x64`)

> The WinGet and Scoop manifests for `v0.3.4` are staged in this repository. Submitting either upstream requires separate maintainer approval. The earlier `v0.3.1` WinGet submission is tracked in [microsoft/winget-pkgs#520324](https://github.com/microsoft/winget-pkgs/pull/520324).

### Local validation

Validate the WinGet manifest directory on Windows:

```powershell
winget validate --manifest packaging\winget\manifests\c\CarterMike\AstraShell\0.3.4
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

> `v0.3.4` 的 WinGet 和 Scoop 清单已在本仓库备好。提交到任一上游仓库前需另行获得维护者确认。早期 `v0.3.1` 的 WinGet 提交记录见 [microsoft/winget-pkgs#520324](https://github.com/microsoft/winget-pkgs/pull/520324)。

### 本地校验

在 Windows 上校验 WinGet 清单目录：

```powershell
winget validate --manifest packaging\winget\manifests\c\CarterMike\AstraShell\0.3.4
```

### 新版本同步清单

新版本 GitHub Release 生成 `SHA256SUMS.txt` 后，可执行以下命令同步生成新版本清单：

```powershell
node scripts/update-manifests.mjs <version> <path-to-SHA256SUMS.txt>
```
