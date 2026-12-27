import { uiLabel } from './ui-text'

// Translate built-in roots only. Never use captions as tree keys or persisted paths.
const defaults = new Set(['我的主机', '生产环境', '开发环境', '个人设备', '默认', '导入的主机'])

export function groupCaption(path: string) {
  const root = path.split('/', 1)[0]
  return defaults.has(root) ? uiLabel(root) + path.slice(root.length) : path
}
