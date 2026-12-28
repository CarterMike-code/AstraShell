<p><a href="README.zh-CN.md">简体中文</a> · <strong>English</strong></p>

![AstraShell dark workspace with a terminal, SFTP files, live host metrics, and an AI file-diff review](docs/images/banner-en.png)

<p>
  <a href="https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0"><img alt="Release v0.3.0" src="https://img.shields.io/badge/Release-v0.3.0-A74E30?style=flat-square&amp;labelColor=34302E"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-A74E30?style=flat-square&amp;labelColor=34302E"></a>
</p>

**Windows x64** · [Latest release](https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0) · [Installer](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.0/AstraShell-0.3.0-Setup.exe) · [Portable ZIP](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.0/AstraShell-0.3.0-Windows-x64.zip) · [SHA256SUMS.txt](https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.0/SHA256SUMS.txt)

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

1. **v0.3.0 is unsigned.** In the download folder, run `Get-FileHash .\AstraShell-0.3.0-* -Algorithm SHA256` in PowerShell. Compare the result with the matching entry in `SHA256SUMS.txt`.
2. Run the installer or extract the entire ZIP and open `AstraShell.exe`.
3. Select **Try Local Sandbox** to explore with sample data. For a real host, enter `user@host` and verify its SHA-256 fingerprint through a trusted channel.

### Build from source

Use Git, Node.js 24, and npm.

```sh
git clone https://github.com/CarterMike-code/AstraShell.git
cd AstraShell
npm ci
npm run desktop
```

`npm run desktop` builds and launches the app. `npm run pack` creates an unpacked desktop build. The [release workflow](.github/workflows/release-windows.yml) builds the Windows installer and ZIP.

## Documentation

- [Comparison](docs/comparison.md)
- [Architecture](docs/architecture.md)
- [MCP guide](docs/mcp.md)
- [Security details](docs/security.md)
- [Security policy](SECURITY.md)
- [Contributing](CONTRIBUTING.md)
- [Issues](https://github.com/CarterMike-code/AstraShell/issues)

## License

[MIT](LICENSE)
