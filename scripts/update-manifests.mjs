import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const [versionArg, sumsArg] = process.argv.slice(2)
if (!versionArg || !sumsArg || !/^\d+\.\d+\.\d+$/.test(versionArg)) {
  console.error('Usage: node scripts/update-manifests.mjs <semver> <path-to-SHA256SUMS.txt>')
  process.exit(1)
}

const sumsText = await readFile(resolve(sumsArg), 'utf8')
const hashes = new Map()
for (const line of sumsText.split(/\r?\n/)) {
  const m = /^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line)
  if (m) hashes.set(m[2], m[1].toUpperCase())
}

const setupName = `AstraShell-${versionArg}-Setup.exe`
const zipName = `AstraShell-${versionArg}-Windows-x64.zip`
const setupSha = hashes.get(setupName)
const zipSha = hashes.get(zipName)
if (!setupSha || !zipSha) {
  throw new Error(`SHA256SUMS.txt must include ${setupName} and ${zipName}`)
}

const wingetDir = resolve('packaging/winget/manifests/c/CarterMike/AstraShell', versionArg)
await mkdir(wingetDir, { recursive: true })

await writeFile(
  join(wingetDir, 'CarterMike.AstraShell.yaml'),
  `# Created for AstraShell staging — DO NOT submit to microsoft/winget-pkgs until maintainer confirmation.
# yaml-language-server: $schema=https://aka.ms/winget-manifest.version.1.10.0.schema.json

PackageIdentifier: CarterMike.AstraShell
PackageVersion: ${versionArg}
DefaultLocale: en-US
ManifestType: version
ManifestVersion: 1.10.0
`,
  'utf8',
)

await writeFile(
  join(wingetDir, 'CarterMike.AstraShell.installer.yaml'),
  `# Created for AstraShell staging — DO NOT submit to microsoft/winget-pkgs until maintainer confirmation.
# yaml-language-server: $schema=https://aka.ms/winget-manifest.installer.1.10.0.schema.json

PackageIdentifier: CarterMike.AstraShell
PackageVersion: ${versionArg}
InstallerLocale: en-US
Platform:
- Windows.Desktop
MinimumOSVersion: 10.0.17763.0
InstallerType: nullsoft
Scope: user
InstallModes:
- interactive
- silent
UpgradeBehavior: install
AppsAndFeaturesEntries:
- DisplayName: AstraShell ${versionArg}
  Publisher: AstraShell
  DisplayVersion: ${versionArg}
  InstallerType: nullsoft
Installers:
- Architecture: x64
  InstallerUrl: https://github.com/CarterMike-code/AstraShell/releases/download/v${versionArg}/${setupName}
  InstallerSha256: ${setupSha}
ManifestType: installer
ManifestVersion: 1.10.0
`,
  'utf8',
)

await writeFile(
  join(wingetDir, 'CarterMike.AstraShell.locale.en-US.yaml'),
  `# Created for AstraShell staging — DO NOT submit to microsoft/winget-pkgs until maintainer confirmation.
# yaml-language-server: $schema=https://aka.ms/winget-manifest.defaultLocale.1.10.0.schema.json

PackageIdentifier: CarterMike.AstraShell
PackageVersion: ${versionArg}
PackageLocale: en-US
Publisher: AstraShell
PublisherUrl: https://github.com/CarterMike-code/AstraShell
PublisherSupportUrl: https://github.com/CarterMike-code/AstraShell/issues
Author: AstraShell
PackageName: AstraShell
PackageUrl: https://github.com/CarterMike-code/AstraShell
License: MIT
LicenseUrl: https://github.com/CarterMike-code/AstraShell/blob/main/LICENSE
ShortDescription: Local-first Windows x64 SSH terminal and SFTP workspace with live metrics and an approval-gated AI assistant.
Description: >-
  AstraShell is a local-first Windows x64 SSH terminal and SFTP desktop workspace featuring split panes,
  dual-pane SFTP, live host metrics over SSH, local credential encryption, MCP integration, and an
  approval-gated AI assistant with encrypted undo snapshots and remote trash. Builds are unsigned,
  SHA-256 sums and build provenance are published, and signing is on the roadmap without a promised date.
Moniker: astrashell
Tags:
- ssh
- sftp
- terminal
- devops
- mcp
- electron
ReleaseNotesUrl: https://github.com/CarterMike-code/AstraShell/releases/tag/v${versionArg}
Documentations:
- DocumentLabel: Security Policy
  DocumentUrl: https://github.com/CarterMike-code/AstraShell/blob/main/SECURITY.md
ManifestType: defaultLocale
ManifestVersion: 1.10.0
`,
  'utf8',
)

await writeFile(
  join(wingetDir, 'CarterMike.AstraShell.locale.zh-CN.yaml'),
  `# Created for AstraShell staging — DO NOT submit to microsoft/winget-pkgs until maintainer confirmation.
# yaml-language-server: $schema=https://aka.ms/winget-manifest.locale.1.10.0.schema.json

PackageIdentifier: CarterMike.AstraShell
PackageVersion: ${versionArg}
PackageLocale: zh-CN
Publisher: AstraShell
PublisherUrl: https://github.com/CarterMike-code/AstraShell
PublisherSupportUrl: https://github.com/CarterMike-code/AstraShell/issues
Author: AstraShell
PackageName: AstraShell
PackageUrl: https://github.com/CarterMike-code/AstraShell
License: MIT
LicenseUrl: https://github.com/CarterMike-code/AstraShell/blob/main/LICENSE
ShortDescription: 本地优先的 Windows x64 SSH 终端与 SFTP 工作台，内置实时监控与人工审批 AI 运维助手。
Description: >-
  AstraShell 是一款本地优先的 Windows x64 SSH 终端与 SFTP 桌面工作台，支持递归分屏、双栏 SFTP、
  SSH 实时主机监控、操作系统加密凭据、MCP 桥接，以及带加密撤回快照和远程回收站的人工审批 AI 运维助手。
  发行包当前未签名，发布页同时提供 SHA-256 校验值与构建溯源证明，代码签名在路线图中且不承诺日期。
Tags:
- ssh
- sftp
- 终端
- 运维
- mcp
ReleaseNotesUrl: https://github.com/CarterMike-code/AstraShell/releases/tag/v${versionArg}
ManifestType: locale
ManifestVersion: 1.10.0
`,
  'utf8',
)

const scoop = {
  version: versionArg,
  description: 'Local-first Windows x64 SSH terminal and SFTP workspace with live host metrics and an approval-gated AI assistant.',
  homepage: 'https://github.com/CarterMike-code/AstraShell',
  license: 'MIT',
  notes: [
    'Windows x64 builds are unsigned; SHA-256 sums and GitHub build provenance attestations are published for every release. Signing is on the roadmap without a promised date.',
  ],
  architecture: {
    '64bit': {
      url: `https://github.com/CarterMike-code/AstraShell/releases/download/v${versionArg}/${zipName}`,
      hash: zipSha.toLowerCase(),
      extract_dir: 'AstraShell-win32-x64',
    },
  },
  bin: 'AstraShell.exe',
  shortcuts: [['AstraShell.exe', 'AstraShell']],
  checkver: { github: 'https://github.com/CarterMike-code/AstraShell' },
  autoupdate: {
    architecture: {
      '64bit': {
        url: 'https://github.com/CarterMike-code/AstraShell/releases/download/v$version/AstraShell-$version-Windows-x64.zip',
        hash: {
          url: 'https://github.com/CarterMike-code/AstraShell/releases/download/v$version/SHA256SUMS.txt',
          regex: '$sha256\\s+$basename',
        },
      },
    },
  },
}
await writeFile(resolve('packaging/scoop/astrashell.json'), JSON.stringify(scoop, null, 2) + '\n', 'utf8')
console.log(`Updated WinGet and Scoop manifests for v${versionArg}`)
