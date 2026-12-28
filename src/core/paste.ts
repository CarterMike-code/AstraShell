export function normalizePaste(text: string) {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

export function pasteNeedsGuard(text: string) {
  // oxlint-disable-next-line no-control-regex -- An ESC or line break triggers the paste guard.
  return /[\r\n\x1b]/.test(text)
}

export function pastePreview(text: string, limit = 4000) {
  const normalized = normalizePaste(text).replaceAll('\x1b', '␛')
  const lines = normalized.split('\n')
  return {
    text: normalized,
    lines: lines.length,
    preview: normalized.length > limit ? normalized.slice(0, limit) + '\n…' : normalized,
    truncated: normalized.length > limit,
  }
}

export function pasteLines(text: string) {
  const normalized = normalizePaste(text).replaceAll('\x1b', '')
  const lines = normalized.split('\n')
  if (lines.length && lines.at(-1) === '') lines.pop()
  return lines
}
