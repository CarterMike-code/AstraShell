import { uiText } from './ui-text'
import type { LlmAttachment } from './llm-types'
import { redactForChat, sensitiveFile } from './privacy'
import { id } from './shared'

export const MAX_IMAGE_ATTACHMENT_BYTES = 2 * 1024 * 1024
export const MAX_TEXT_ATTACHMENT_BYTES = 64 * 1024
export const MAX_ATTACHMENTS_PER_MESSAGE = 4
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/

export function parseImageDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const m = DATA_URL_RE.exec(dataUrl.trim())
  return m ? { mimeType: m[1], base64: m[2] } : null
}

export function prepareImageAttachment(input: {
  name: string
  mimeType: string
  size: number
  dataUrl: string
}): LlmAttachment {
  const name = input.name.trim() || 'image.png'
  if (sensitiveFile(name)) throw new Error(uiText('ai.blockedSensitiveAttachmentName') + name)
  if (!ALLOWED_IMAGE_TYPES.has(input.mimeType)) throw new Error(uiText('ai.usePngJpegOrWebpImagesOnly'))
  if (!Number.isFinite(input.size) || input.size <= 0 || input.size > MAX_IMAGE_ATTACHMENT_BYTES) {
    throw new Error(uiText('ai.imagesAreLimitedTo2Mb'))
  }
  const parsed = parseImageDataUrl(input.dataUrl)
  if (!parsed || parsed.mimeType !== input.mimeType) throw new Error(uiText('ai.invalidImageData'))
  return {
    id: id(),
    kind: 'image',
    name: name.slice(0, 120),
    mimeType: parsed.mimeType,
    size: input.size,
    dataUrl: `data:${parsed.mimeType};base64,${parsed.base64}`,
  }
}

export function prepareTextAttachment(input: {
  name: string
  mimeType?: string
  size: number
  text: string
}, secretToken = ''): LlmAttachment {
  const name = input.name.trim() || 'snippet.log'
  if (sensitiveFile(name)) throw new Error(uiText('ai.blockedAFileThatMayContainCredentials') + name)
  if (!Number.isFinite(input.size) || input.size < 0 || input.size > MAX_TEXT_ATTACHMENT_BYTES) {
    throw new Error(uiText('ai.textAndLogFilesAreLimitedTo'))
  }
  if (input.text.includes('\0')) throw new Error(uiText('ai.binaryFilesCannotBeAttachedAsText'))
  const redacted = redactForChat(input.text, secretToken).slice(0, MAX_TEXT_ATTACHMENT_BYTES)
  return {
    id: id(),
    kind: 'text',
    name: name.slice(0, 120),
    mimeType: input.mimeType || 'text/plain',
    size: input.size,
    text: redacted,
  }
}

export function stripAttachmentPayloads(items?: LlmAttachment[]): LlmAttachment[] | undefined {
  if (!items?.length) return undefined
  return items.slice(0, MAX_ATTACHMENTS_PER_MESSAGE).map(a => ({
    id: a.id,
    kind: a.kind,
    name: a.name,
    mimeType: a.mimeType,
    size: a.size,
  }))
}
