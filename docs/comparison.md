# Comparison

[English](comparison.md) · [简体中文](comparison.zh-CN.md) · [README](../README.md)

Features and defaults vary by product and plan.

| Workflow | AstraShell | Traditional SSH client | Cloud-hosted AI terminal |
| --- | --- | --- | --- |
| Sign-in | Host credentials | Usually host credentials | AI features may require an account |
| Remote files | SFTP beside the shell | Often a [separate client](https://the.earth.li/~sgtatham/putty/latest/htmldoc/Chapter6.html) | Shell commands or built-in tools |
| Host metrics | Live charts over SSH | Commands such as `top` | Commands or integrations |
| AI integration | Local models, hosted APIs, MCP | Bring a separate tool | Managed inference, sometimes custom endpoints |
| Command approval | Local risk checks and prompts | Operator runs commands | Varies by agent policy |
| Product analytics | None | Client-dependent | [Vendor and team settings](https://docs.warp.dev/support-and-community/privacy-and-security/privacy/) |

AstraShell is local-first: connect with a password, key, or SSH agent. No AstraShell account or subscription is required. Host metrics travel over your SSH connection. You can choose a model endpoint, connect an existing assistant over MCP, or leave both off.
