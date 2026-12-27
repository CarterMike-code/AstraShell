import { uiText } from './ui-text'
import type { ITheme } from '@xterm/xterm'

interface Palette { id: string; name: string; dark: boolean; bg: string; fg: string; cursor: string; selection: string; colors: string[] }

// 16 ANSI colors: black red green yellow blue magenta cyan white + bright variants.
const palettes: Palette[] = [
  { id: 'midnight', get name() { return uiText('theme.matchAppDefault') }, dark: true, bg: '#00000000', fg: '#eae8e3', cursor: '#e08365', selection: '#e0836538',
    colors: ['#383632', '#e06c65', '#68b984', '#dfb864', '#7aa4d8', '#c48cb8', '#68b8bc', '#eae8e3', '#8c8983', '#f07f78', '#7ecf99', '#ecd084', '#94bcf0', '#d8a6cc', '#82d0d4', '#f9f8f6'] },
  { id: 'claude-light', get name() { return uiText('theme.claudeWarmLight') }, dark: false, bg: '#f9f8f6', fg: '#1f1e1d', cursor: '#d97757', selection: '#d9775730',
    colors: ['#1f1e1d', '#b83c34', '#2b7a4b', '#9a6700', '#2b6cb0', '#8b4c89', '#1e767b', '#6b6a68', '#6b6a68', '#cc483f', '#368f5a', '#b07808', '#387ec7', '#a05d9e', '#288b91', '#1f1e1d'] },
  { id: 'claude-dark', get name() { return uiText('theme.claudeWarmDark') }, dark: true, bg: '#21201e', fg: '#eae8e3', cursor: '#e08365', selection: '#e0836538',
    colors: ['#383632', '#e06c65', '#68b984', '#dfb864', '#7aa4d8', '#c48cb8', '#68b8bc', '#eae8e3', '#8c8983', '#f07f78', '#7ecf99', '#ecd084', '#94bcf0', '#d8a6cc', '#82d0d4', '#f9f8f6'] },
  { id: 'dracula', name: 'Dracula', dark: true, bg: '#282a36', fg: '#f8f8f2', cursor: '#f8f8f2', selection: '#44475a',
    colors: ['#21222c', '#ff5555', '#50fa7b', '#f1fa8c', '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2', '#6272a4', '#ff6e6e', '#69ff94', '#ffffa5', '#d6acff', '#ff92df', '#a4ffff', '#ffffff'] },
  { id: 'one-dark', name: 'One Dark', dark: true, bg: '#282c34', fg: '#abb2bf', cursor: '#528bff', selection: '#3e4451',
    colors: ['#282c34', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#abb2bf', '#5c6370', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#ffffff'] },
  { id: 'nord', name: 'Nord', dark: true, bg: '#2e3440', fg: '#d8dee9', cursor: '#d8dee9', selection: '#434c5e',
    colors: ['#3b4252', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0', '#4c566a', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#8fbcbb', '#eceff4'] },
  { id: 'gruvbox-dark', name: 'Gruvbox Dark', dark: true, bg: '#282828', fg: '#ebdbb2', cursor: '#ebdbb2', selection: '#504945',
    colors: ['#282828', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#a89984', '#928374', '#fb4934', '#b8bb26', '#fabd2f', '#83a598', '#d3869b', '#8ec07c', '#ebdbb2'] },
  { id: 'gruvbox-light', name: 'Gruvbox Light', dark: false, bg: '#fbf1c7', fg: '#3c3836', cursor: '#3c3836', selection: '#d5c4a1',
    colors: ['#fbf1c7', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#7c6f64', '#928374', '#9d0006', '#79740e', '#b57614', '#076678', '#8f3f71', '#427b58', '#3c3836'] },
  { id: 'solarized-dark', name: 'Solarized Dark', dark: true, bg: '#002b36', fg: '#839496', cursor: '#93a1a1', selection: '#073642',
    colors: ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5', '#002b36', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3'] },
  { id: 'solarized-light', name: 'Solarized Light', dark: false, bg: '#fdf6e3', fg: '#657b83', cursor: '#586e75', selection: '#eee8d5',
    colors: ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5', '#002b36', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3'] },
  { id: 'tokyo-night', name: 'Tokyo Night', dark: true, bg: '#1a1b26', fg: '#c0caf5', cursor: '#c0caf5', selection: '#33467c',
    colors: ['#15161e', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#a9b1d6', '#414868', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#c0caf5'] },
  { id: 'monokai', name: 'Monokai', dark: true, bg: '#272822', fg: '#f8f8f2', cursor: '#f8f8f0', selection: '#49483e',
    colors: ['#272822', '#f92672', '#a6e22e', '#f4bf75', '#66d9ef', '#ae81ff', '#a1efe4', '#f8f8f2', '#75715e', '#f92672', '#a6e22e', '#f4bf75', '#66d9ef', '#ae81ff', '#a1efe4', '#f9f8f5'] },
  { id: 'material', name: 'Material', dark: true, bg: '#263238', fg: '#eeffff', cursor: '#ffcc00', selection: '#314549',
    colors: ['#000000', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#ffffff', '#546e7a', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#ffffff'] },
  { id: 'catppuccin-mocha', name: 'Catppuccin Mocha', dark: true, bg: '#1e1e2e', fg: '#cdd6f4', cursor: '#f5e0dc', selection: '#45475a',
    colors: ['#45475a', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#bac2de', '#585b70', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#a6adc8'] },
  { id: 'github-dark', name: 'GitHub Dark', dark: true, bg: '#0d1117', fg: '#c9d1d9', cursor: '#c9d1d9', selection: '#264f78',
    colors: ['#484f58', '#ff7b72', '#3fb950', '#d29922', '#58a6ff', '#bc8cff', '#39c5cf', '#b1bac4', '#6e7681', '#ffa198', '#56d364', '#e3b341', '#79c0ff', '#d2a8ff', '#56d4dd', '#f0f6fc'] },
  { id: 'github-light', name: 'GitHub Light', dark: false, bg: '#f6f8fa', fg: '#24292f', cursor: '#24292f', selection: '#b6e3ff',
    colors: ['#24292f', '#cf222e', '#116329', '#4d2d00', '#0969da', '#8250df', '#1b7c83', '#6e7781', '#8c959f', '#a40e26', '#1a7f37', '#663c00', '#218bff', '#a475f9', '#3192aa', '#57606a'] },
  { id: 'rose-pine', name: 'Rosé Pine', dark: true, bg: '#191724', fg: '#e0def4', cursor: '#e0def4', selection: '#403d52',
    colors: ['#26233a', '#eb6f92', '#9ccfd8', '#f6c177', '#31748f', '#c4a7e7', '#ebbcba', '#e0def4', '#6e6a86', '#eb6f92', '#9ccfd8', '#f6c177', '#31748f', '#c4a7e7', '#ebbcba', '#e0def4'] },
  { id: 'ayu-mirage', name: 'Ayu Mirage', dark: true, bg: '#1f2430', fg: '#cccac2', cursor: '#ffcc66', selection: '#33415e',
    colors: ['#191e2a', '#ff3333', '#bae67e', '#ffd580', '#73d0ff', '#d4bfff', '#5ccfe6', '#c7c7c7', '#686868', '#f28779', '#d5ff80', '#ffd173', '#95e6cb', '#dfbfff', '#7ee8e1', '#ffffff'] },
  { id: 'everforest', name: 'Everforest Dark', dark: true, bg: '#2d353b', fg: '#d3c6aa', cursor: '#d3c6aa', selection: '#3d484d',
    colors: ['#475258', '#e67e80', '#a7c080', '#dbbc7f', '#7fbbb3', '#d699b6', '#83c092', '#d3c6aa', '#7a8478', '#e67e80', '#a7c080', '#dbbc7f', '#7fbbb3', '#d699b6', '#83c092', '#d3c6aa'] },
  { id: 'kanagawa', name: 'Kanagawa', dark: true, bg: '#1f1f28', fg: '#dcd7ba', cursor: '#c8c093', selection: '#2d4f67',
    colors: ['#16161d', '#c34043', '#76946a', '#c0a36e', '#7e9cd8', '#957fb8', '#6a9589', '#c8c093', '#727169', '#e82424', '#98bb6c', '#e6c384', '#7fb4ca', '#938aa9', '#7aa89f', '#dcd7ba'] },
  { id: 'night-owl', name: 'Night Owl', dark: true, bg: '#011627', fg: '#d6deeb', cursor: '#80a4c2', selection: '#1d3b53',
    colors: ['#011627', '#ef5350', '#22da6e', '#addb67', '#82aaff', '#c792ea', '#21c7a8', '#ffffff', '#575656', '#ef5350', '#22da6e', '#ffeb95', '#82aaff', '#c792ea', '#7fdbca', '#ffffff'] },
  { id: 'oceanic-next', name: 'Oceanic Next', dark: true, bg: '#1b2b34', fg: '#c0c5ce', cursor: '#c0c5ce', selection: '#4f5b66',
    colors: ['#343d46', '#ec5f67', '#99c794', '#fac863', '#6699cc', '#c594c5', '#5fb3b3', '#c0c5ce', '#65737e', '#ec5f67', '#99c794', '#fac863', '#6699cc', '#c594c5', '#5fb3b3', '#d8dee9'] },
  { id: 'palenight', name: 'Material Palenight', dark: true, bg: '#292d3e', fg: '#a6accd', cursor: '#ffcc00', selection: '#3c435e',
    colors: ['#292d3e', '#f07178', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#d0d0d0', '#676e95', '#f07178', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#ffffff'] },
  { id: 'flexoki-dark', name: 'Flexoki Dark', dark: true, bg: '#100f0f', fg: '#cecdc3', cursor: '#cecdc3', selection: '#282726',
    colors: ['#100f0f', '#d14d41', '#879a39', '#d0a215', '#4385be', '#ce5d97', '#3aa99f', '#cecdc3', '#575653', '#e3503e', '#99a94b', '#e0b42a', '#5e97ce', '#da6fb2', '#54b6ab', '#fffcf0'] },
  { id: 'flexoki-light', name: 'Flexoki Light', dark: false, bg: '#fffcf0', fg: '#100f0f', cursor: '#100f0f', selection: '#e6e4d9',
    colors: ['#100f0f', '#af3029', '#66800b', '#ad8301', '#205ea6', '#a02f6f', '#24837b', '#cecdc3', '#575653', '#d14d41', '#879a39', '#d0a215', '#4385be', '#ce5d97', '#3aa99f', '#e6e4d9'] },
]
export const TERMINAL_THEMES = palettes.map(p => ({ id: p.id, get name() { return p.name }, theme: toTheme(p) }))

function toTheme(p: Palette): ITheme {
  const n = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']
  const theme: Record<string, string> = {
    background: p.bg, foreground: p.fg, cursor: p.cursor, cursorAccent: p.dark ? '#111111' : '#f4f4f4',
    selectionBackground: p.selection, selectionInactiveBackground: p.selection,
  }
  n.forEach((name, i) => { theme[name] = p.colors[i]; theme['bright' + name[0].toUpperCase() + name.slice(1)] = p.colors[i + 8] })
  return theme as unknown as ITheme
}

const customRegistry: { id: string; name: string; theme: ITheme }[] = []
export function registerCustomThemes(list: { id: string; name: string; theme: ITheme }[]) {
  customRegistry.length = 0
  customRegistry.push(...list)
}
export function themeById(id: string): ITheme | undefined {
  return TERMINAL_THEMES.find(t => t.id === id)?.theme ?? customRegistry.find(t => t.id === id)?.theme
}

const hex = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/
const keyMap: Record<string, string> = {
  background: 'background', foreground: 'foreground', cursor: 'cursor', cursorColor: 'cursor',
  selectionBackground: 'selectionBackground', black: 'black', red: 'red', green: 'green', yellow: 'yellow',
  blue: 'blue', purple: 'magenta', magenta: 'magenta', cyan: 'cyan', white: 'white',
  brightBlack: 'brightBlack', brightRed: 'brightRed', brightGreen: 'brightGreen', brightYellow: 'brightYellow',
  brightBlue: 'brightBlue', brightPurple: 'brightMagenta', brightMagenta: 'brightMagenta', brightCyan: 'brightCyan', brightWhite: 'brightWhite',
}
/** Accepts iTerm2 .itermcolors-style JSON or Windows Terminal colorScheme JSON. Colors only; no font settings are imported. */
export function parseCustomTheme(text: string): { id: string; name: string; theme: ITheme } {
  if (text.length > 128 * 1024) throw new Error(uiText('theme.colorSchemeFileIsTooLarge'))
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new Error(uiText('theme.invalidJsonFile')) }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(uiText('theme.chooseAnIterm2OrWindowsTerminalColor'))
  const src = data as Record<string, unknown>
  const name = (typeof src.name === 'string' && src.name.trim().slice(0, 40)) || uiText('theme.customTheme')
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(src)) {
    if (!(k in keyMap) || typeof v !== 'string' || !hex.test(v)) continue
    out[keyMap[k]] = k === 'background' || k === 'foreground' ? v : v
  }
  const required = ['background', 'foreground', 'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']
  const missing = required.filter(k => !(k in out))
  if (missing.length) throw new Error(uiText('theme.missingColorFieldInJson') + missing.join(', '))
  return { id: 'custom-' + name + '-' + Object.keys(out).length + Math.min(9, Math.floor(out.background.length)), name, theme: out as unknown as ITheme }
}
