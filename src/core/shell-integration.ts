export type ShellKind = 'bash' | 'zsh' | 'fish'

export const SHELL_INTEGRATION: Record<ShellKind, { file: string; snippet: string }> = {
  bash: {
    file: '~/.bashrc',
    snippet: `# AstraShell directory following (OSC 7). Review before adding.
__astra_osc7() { printf '\\033]7;file://%s%s\\033\\\\' "\${HOSTNAME:-localhost}" "$PWD"; }
PROMPT_COMMAND="__astra_osc7\${PROMPT_COMMAND:+;\$PROMPT_COMMAND}"
# Optional command blocks (OSC 133):
PS0='\\e]133;C\\a'
PS1='\\[\\e]133;A\\a\\]\\u@\\h:\\w\\$ \\[\\e]133;B\\a\\]'"\${PS1:-}"
`,
  },
  zsh: {
    file: '~/.zshrc',
    snippet: `# AstraShell directory following (OSC 7). Review before adding.
autoload -Uz add-zsh-hook
__astra_osc7() { printf '\\033]7;file://%s%s\\033\\\\' "\${HOST:-localhost}" "$PWD"; }
add-zsh-hook precmd __astra_osc7
# Optional command blocks (OSC 133):
preexec() { print -n '\\e]133;C\\a'; }
precmd() { print -n '\\e]133;D;$?\\a\\e]133;A\\a'; }
`,
  },
  fish: {
    file: '~/.config/fish/config.fish',
    snippet: `# AstraShell directory following (OSC 7). Review before adding.
function __astra_osc7 --on-variable PWD
  printf '\\e]7;file://%s%s\\e\\\\' (hostname) "$PWD"
end
# Optional command blocks (OSC 133):
function __astra_osc133_pre --on-event fish_preexec
  printf '\\e]133;C\\a'
end
function __astra_osc133_post --on-event fish_postexec
  printf '\\e]133;D;%s\\a' $status
end
`,
  },
}

export function shellIntegrationNote() {
  return 'AstraShell never writes these snippets to a remote host. Copy the block for your shell and add it yourself if you want the file panel to follow cd.'
}
