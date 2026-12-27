import { uiText } from './ui-text'
export const TEXT_ENCODINGS = [
  { id: 'utf-8', label: 'UTF-8' },
  { id: 'gb18030', label: 'GB18030' },
  { id: 'gbk', label: 'GBK' },
  { id: 'shift-jis', label: 'Shift-JIS' },
  { id: 'windows-1252', label: 'Windows-1252' },
] as const

export type TextEncoding = (typeof TEXT_ENCODINGS)[number]['id']

export function isValidEncoding(value: unknown): value is TextEncoding {
  return typeof value === 'string' && TEXT_ENCODINGS.some(item => item.id === value)
}

/** Decode bytes using a supported encoding, rejecting binary NUL bytes and invalid UTF-8. */
export function decodeBuffer(buf: Uint8Array, encoding: TextEncoding = 'utf-8'): string {
  if (buf.includes(0)) throw new Error(uiText('demo.binaryDataDetectedDownloadTheFileAnd'))
  if (encoding === 'utf-8') {
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(buf)
    } catch {
      throw new Error(uiText('demo.onlyUtf8TextCanBeEdited'))
    }
  }
  try {
    return new TextDecoder(encoding, { fatal: true, ignoreBOM: false }).decode(buf)
  } catch {
    throw new Error(uiText('demo.cannotDecodeTheFileAs') + encoding.toUpperCase() + uiText('demo.text'))
  }
}

/** Best-effort detection for UTF-8 vs legacy CJK / Latin encodings (never guesses on binary). */
export function detectEncoding(buf: Uint8Array): TextEncoding {
  if (buf.includes(0)) throw new Error(uiText('demo.binaryContentDetected'))
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return 'utf-8'
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf)
    return 'utf-8'
  } catch {
    for (const candidate of ['gb18030', 'shift-jis', 'windows-1252'] as const) {
      try {
        new TextDecoder(candidate, { fatal: true }).decode(buf)
        return candidate
      } catch { /* try next */ }
    }
    return 'windows-1252'
  }
}
