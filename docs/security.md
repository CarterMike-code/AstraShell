# Security details

[English](security.md) · [简体中文](security.zh-CN.md) · [README](../README.md)

1. **Network.** No background usage reporting. When you use AI, prompts, attachments, and tool results may reach the [endpoint you select](../electron/llm-service.ts).
2. **Storage.** Electron [safeStorage](../electron/main.ts) encrypts saved SSH passwords, model API keys, and [pre-edit undo snapshots](../electron/undo-store.ts) stored under `userData/undo-snapshots/` with opaque IDs and OS-enforced private access controls. Plaintext snapshot contents never enter logs, IPC lists, SSE events, exports, or model prompts; if encryption or ACL verification fails, the write aborts without falling back to plaintext. Bridge tokens, chat history, and audit logs need separate protection.
3. **Approval and recovery.** The [assistant](../src/core/ai-agent.ts) and [MCP gateway](../electron/agent-api.ts) request confirmation for dangerous commands and file mutations. AI and MCP removals move targets into `<remote-home>/.astrashell-trash/` via controlled SFTP rename (never falling back to permanent deletion on failure). Restoring from the audit log, backup list, or remote trash—or permanently purging a trashed item—always requires human approval in the [main process](../electron/undo-manager.ts) after verifying the saved host identity, SSH host key fingerprint, account, and remote file version.
4. **Recovery boundaries.** Local snapshot retention (default 100 snapshots / 30 days) expires only local encrypted snapshots and never empties remote trash. Disconnected sessions, screen locks, pending network verification, permission/space errors, and version conflicts are retryable after resolving the condition; expired snapshots, unavailable encryption keys, manually emptied or purged trash, arbitrary shell commands, archive operations, and uploads cannot be automatically restored.
5. **Release integrity and manual updates.** Desktop releases target Windows x64 only. Builds are unsigned, SHA-256 sums, CycloneDX SBOM, runtime dependency inventory, and GitHub build provenance attestations (`gh attestation verify`) are published with each release, and code signing is on the roadmap without a promised date. In-app updates are manual only: users explicitly check, download (with mandatory `SHA256SUMS.txt` SHA-256 verification), and launch the interactive installer; AstraShell never auto-updates.

AstraShell sends no product analytics. Host metrics travel over your SSH connection.

Read the [security policy](../SECURITY.md) before sharing diagnostics or reporting a vulnerability.
