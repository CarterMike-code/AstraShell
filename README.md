<p><a href="README.zh-CN.md">简体中文</a> · <strong>English</strong></p>

![AstraShell dark workspace with a terminal, SFTP files, live host metrics, and an AI file-diff review](docs/images/banner-en.png)

<p>
  <a href="https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0"><img alt="Release v0.3.0" src="https://img.shields.io/badge/Release-v0.3.0-A74E30?style=flat-square&amp;labelColor=34302E"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-A74E30?style=flat-square&amp;labelColor=34302E"></a>
</p>

**Windows x64 desktop client** (connects to Linux, macOS, and Windows remote SSH servers) · [Latest release](https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0) · [Installer](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.0/AstraShell-0.3.0-Setup.exe) · [Portable ZIP](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.0/AstraShell-0.3.0-Windows-x64.zip) · [SHA256SUMS.txt](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.0/SHA256SUMS.txt)

![AstraShell Local Sandbox: the AI assistant generates an Nginx config diff, Run is clicked, and the change is applied live](docs/images/demo-ai-diff.gif)

## Review an AI file edit before it is written

![AI assistant showing a unified diff for /etc/nginx/nginx.conf, with Deny and Approve actions](docs/images/feature-ai-diff-en.png)

The assistant can propose a remote file change and show the diff first. Nothing is written until you approve the edit. Approved AI and MCP file edits save encrypted local snapshots across restarts, removals move targets into a recoverable remote trash (`~/.astrashell-trash/`), and supported changes can be restored from the audit log after reconnecting and approving. See [Security details](docs/security.md) for retention and recovery boundaries.

## Compare remote files side by side

![SFTP dual-pane view of the Web Server and Database root directories](docs/images/feature-sftp-en.png)

Open two connected hosts in the file pane and browse them together. Copying to the other pane still asks for confirmation.

## Watch live metrics and the process list

![Sandbox terminal process listing beside CPU, memory, and disk charts with CPU at 56.7%](docs/images/feature-monitor-en.png)

CPU, memory, disk, and network charts update over SSH. When CPU jumps, check the process list on a real host, or run `ps` in the local sandbox.

## Quick start

1. **Builds are unsigned.** SHA-256 sums and GitHub build provenance are published, and code signing is on the roadmap without a promised date. Verify downloaded release files before running them (see [Verify a release](#verify-a-release)).
2. Run the Windows x64 installer (`AstraShell-<version>-Setup.exe`, per-user, no admin required) or extract the entire portable ZIP (`AstraShell-<version>-Windows-x64.zip`) and open `AstraShell.exe`.
3. Select **Try Local Sandbox** to explore with sample data. For a real host, enter `user@host` and verify its SHA-256 fingerprint through a trusted channel.
4. **Manual updates only.** AstraShell never auto-downloads or auto-installs updates. Inside the desktop app (**Settings → Extensions & Updates** or the update banner), you can manually check for a new release, download the installer with fail-closed Sigstore build provenance + `SHA256SUMS.txt` verification, and click **Install now** to launch the interactive installer.

## Check the host before reconnecting

Each SSH pane shows the connection name, `user@address:port`, and connection state. A blue **SSH** badge means the profile is unmarked. A production server can be unmarked too. The banner identifies the SSH connection opened by AstraShell. It cannot track a nested `ssh` or a user switch with `su` inside the shell.

In **Edit connection → Advanced options**, select **Production host** and save. New sessions display a red banner. Both automatic and manual reconnects pause before signing in to the destination. Check the account, address, port, and host fingerprint. If you're unsure, select **Cancel reconnect**.

![Production reconnect review showing sample data](docs/images/production-reconnect-en.png)

## Verify a release

AstraShell desktop builds are published for **Windows x64** only. Builds are unsigned, SHA-256 sums and build provenance are published, and signing is on the roadmap without a promised date. Every release built by [`.github/workflows/release-windows.yml`](.github/workflows/release-windows.yml) attaches:

- `AstraShell-<version>-Setup.exe` (Windows x64 per-user NSIS installer)
- `AstraShell-<version>-Windows-x64.zip` (Windows x64 portable archive)
- `SHA256SUMS.txt` (SHA-256 checksums for the release files)
- `AstraShell-<version>-SBOM.cdx.json` (CycloneDX 1.5 SBOM)
- `AstraShell-<version>-runtime-dependencies.json` (runtime dependency inventory)

### 1. Verify SHA-256 checksums (PowerShell)

In the folder where you downloaded the release files and `SHA256SUMS.txt`:

```powershell
$version = '0.3.0'
Get-FileHash ".\AstraShell-$version-*" -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

Confirm each file's hash matches its entry in `SHA256SUMS.txt`.

### 2. Verify GitHub build provenance and SBOM attestations (`gh` CLI)

With [GitHub CLI (`gh` 2.49+)](https://cli.github.com/) installed, verify that the downloaded installer, portable ZIP, and `SHA256SUMS.txt` were built directly by this repository's official Windows release workflow:

```powershell
$version = '0.3.0'
$repo = 'CarterMike-code/AstraShell'
$workflow = "$repo/.github/workflows/release-windows.yml"

gh attestation verify ".\AstraShell-$version-Setup.exe" --repo $repo --signer-workflow $workflow
gh attestation verify ".\AstraShell-$version-Windows-x64.zip" --repo $repo --signer-workflow $workflow
gh attestation verify .\SHA256SUMS.txt --repo $repo --signer-workflow $workflow
```

To verify the attached CycloneDX SBOM attestation for the installer or portable ZIP:

```powershell
gh attestation verify ".\AstraShell-$version-Setup.exe" --repo $repo --signer-workflow $workflow --predicate-type https://cyclonedx.org/bom
gh attestation verify ".\AstraShell-$version-Windows-x64.zip" --repo $repo --signer-workflow $workflow --predicate-type https://cyclonedx.org/bom
```

> Note: GitHub artifact attestations, `SBOM.cdx.json`, and `runtime-dependencies.json` release assets apply to releases published with the updated release workflow (replace `$version` with the release tag you downloaded; `v0.3.0` predates artifact attestations and ships with `SHA256SUMS.txt`). Staged WinGet and Scoop manifests are tracked in [`packaging/`](packaging/README.md).

### Build from source

Use Git, Node.js 24, and npm on Windows x64.

```sh
git clone https://github.com/CarterMike-code/AstraShell.git
cd AstraShell
npm ci
npm run desktop
```

`npm run desktop` builds and launches the app. `npm run pack` creates an unpacked Windows x64 desktop build alongside `SBOM.cdx.json`, `RUNTIME_DEPENDENCIES.json`, and `THIRD_PARTY_NOTICES.txt`. The [release workflow](.github/workflows/release-windows.yml) builds the Windows x64 installer, portable ZIP, SBOM, runtime dependency manifest, `SHA256SUMS.txt`, and GitHub artifact attestations.

## Documentation

- [Comparison](docs/comparison.md)
- [Architecture](docs/architecture.md)
- [MCP guide](docs/mcp.md)
- [Security details](docs/security.md)
- [Security policy](SECURITY.md)
- [Package manifests](packaging/README.md)
- [Contributing](CONTRIBUTING.md)
- [Issues](https://github.com/CarterMike-code/AstraShell/issues)

## License

[MIT](LICENSE)
