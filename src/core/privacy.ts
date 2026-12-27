/** Shared safeguards for content going to an assistant, diagnostics or history.
 * Pattern matching cannot recognize every secret. Never use it as an access policy. */
export function redactForChat(text:string, token=''):string {
  const clean=token?text.replaceAll(token,'[已隐藏]'):text
  return clean
    .replace(/-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?(?:-----END [\w ]*PRIVATE KEY-----|$)/gi,'[私钥已隐藏]')
    .replace(/(?:authorization\s*:\s*)?(?:bearer|basic)\s+[\w.+/=_-]{4,}/gi,'[令牌已隐藏]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9._-]{10,}\.[A-Za-z0-9._-]{10,}\b/g,'[令牌已隐藏]')
    .replace(/\b(?:sk-[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9_]{12,}|github_pat_[a-z0-9_]{12,}|xox[baprs]-[a-z0-9_-]{12,}|AIza[a-z0-9_-]{28,}|AKIA[0-9A-Z]{16}|npm_[A-Za-z0-9]{20,})\b/gi,'[密钥已隐藏]')
    .replace(/(\b[a-z][a-z\d+.-]*:\/\/[^/\s:@]{1,256}:)[^@/\s]+@/gi,'$1[已隐藏]@')
    .replace(/((?:\b[\w-]{0,60}(?:password|passwd|passphrase|pwd|secret|token|api[_-]?key|access[_-]?key|secret[_-]?key|authorization|cookie)|密码|口令|密钥|令牌)["']?\s*[:=：]\s*)[^\n]+/gi,'$1[已隐藏]')
    .replace(/((?:密码|口令|密钥|令牌)\s*[是为]\s*)[^\n]+/g,'$1[已隐藏]')
    .replace(/((?:--(?:password|token|api-key)|sshpass\s+-p)\s+)(?:"[^"]*"|'[^']*'|\S+)/gi,'$1[已隐藏]')
}

export function redactMessages<T extends { content?: string; attachments?: Array<{ text?: string; name?: string }> }>(messages: T[], token = ''): T[] {
  return messages.map(message => ({
    ...message,
    content: typeof message.content === 'string' ? redactForChat(message.content, token) : message.content,
    ...(message.attachments ? {
      attachments: message.attachments.map(item => item.text ? { ...item, text: redactForChat(item.text, token) } : item),
    } : {}),
  }))
}

export function sensitiveFile(path:string){
  return /(?:^|\/)(?:\.env(?:\..*)?|\.netrc|\.npmrc|\.pgpass|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?(?:\..+)?|.*\.(?:pem|key|p12|pfx|ppk)|(?:g?shadow)-?|credentials(?:\.json)?|ai-bridge\.json|llm-secrets\.json|saved-credentials\.json)$/i.test(path)
    || /(?:^|\/)(?:\.ssh|\.gnupg|\.kube|\.aws|\.docker)\/(?:config(?:\.json)?|credentials|.*(?:_key|_rsa|_ed25519))$/i.test(path)
}
