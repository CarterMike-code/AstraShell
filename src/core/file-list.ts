export const FILE_ROW_FALLBACK = 28
export const VIRTUALIZE_AFTER = 80

export function visibleRange(scrollTop: number, clientHeight: number, count: number, rowHeight: number, overscan = 10) {
  const height = rowHeight > 0 ? rowHeight : FILE_ROW_FALLBACK
  const start = Math.max(0, Math.floor(scrollTop / height) - overscan)
  const end = Math.min(count, Math.ceil((scrollTop + Math.max(clientHeight, height)) / height) + overscan)
  return { start, end: Math.max(start, end), height }
}

export function shouldVirtualize(count: number) {
  return count > VIRTUALIZE_AFTER
}
