/**
 * The Worktable document and every pure operation on it. Shared by the Host (which owns the file)
 * and the browser (which renders it), so both sides agree on ids, numbering and validation.
 */

export const SCHEMA = 1

export type TabKind = 'page' | 'web' | 'file' | 'terminal' | 'files'
export interface Tab {
  id: string
  kind: TabKind
  title: string
  /** page / file: absolute path on the Host. */
  path?: string
  /** web: http(s) address. */
  url?: string
  /** terminal / files: the conversation whose folder this tab works in. */
  sessionId?: string
  /** Bumped when the same page is delivered again, so the view reloads. */
  rev?: number
}
/** What the person asked a window to become, until a result is placed or they dismiss it. */
export interface Ask {
  text: string
  sessionId: string
  at: number
  /** The window number named in the message, so a later layout change cannot redirect the result. */
  n: number
  /** The turn ended without a result. Kept, so later work in the same conversation does not look like this request. */
  missed?: boolean
}
export interface Win { id: string; tabs: Tab[]; active: string | null; ask?: Ask }

export type Tree =
  | { t: 'win'; id: string }
  | { t: 'row' | 'col'; id: string; kids: Tree[]; sizes: number[] }

export interface Project {
  id: string
  name: string
  icon: string
  folder?: string
  sessionId?: string
  tree: Tree
  wins: Record<string, Win>
  /** Chat column width in px and side. */
  chatW: number
  chatSide: 'left' | 'right'
  hidden?: boolean
  usedAt?: number
}
export interface Link { id: string; name: string; icon: string; href: string; hidden?: boolean; usedAt?: number }
/** Cards contributed by other plugins through `sidebar.worktable.project`. */
export interface Guest { name?: string; icon?: string; hidden?: boolean; removed?: boolean; usedAt?: number }

export type Hsl = { h: number; s: number; l: number }
export interface ConsoleLook {
  theme: 'dark' | 'light' | 'system'
  cols: number
  shape: 'square' | 'circle'
  bg: 'plain' | 'photo'
  photoId?: string
  hsl: Record<string, Hsl>
  blur: Record<string, number>
  grid: Record<string, number>
}
export interface Doc {
  schema: number
  rev: number
  /** Manual order of projects, links and guests. */
  order: string[]
  sort: 'manual' | 'recent'
  projects: Record<string, Project>
  links: Record<string, Link>
  guests: Record<string, Guest>
  /** `chat`: show the linked conversation beside the control room. Off until asked for. */
  console: { sessionId?: string; folder?: string; chat?: boolean; chatW: number; chatSide: 'left' | 'right'; look: ConsoleLook }
  update: { auto: boolean; skip?: string }
  importedFrom?: string
}

export const CONSOLE_ID = 'wt-console'

let seq = 0
export function uid(prefix: string): string {
  const rnd = globalThis.crypto?.randomUUID?.().slice(0, 8) ?? Math.random().toString(36).slice(2, 10)
  return `${prefix}-${Date.now().toString(36)}${(seq++).toString(36)}-${rnd}`
}

export function defaultLook(): ConsoleLook {
  return { theme: 'system', cols: 3, shape: 'square', bg: 'plain', hsl: {}, blur: {}, grid: {} }
}
export function emptyDoc(): Doc {
  return {
    schema: SCHEMA, rev: 0, order: [], sort: 'manual', projects: {}, links: {}, guests: {},
    console: { chatW: 420, chatSide: 'right', look: defaultLook() }, update: { auto: true },
  }
}

// ── Layout tree ─────────────────────────────────────────────────────────────

export const win = (): Win => ({ id: uid('w'), tabs: [], active: null })
const leaf = (id: string): Tree => ({ t: 'win', id })
const even = (n: number): number[] => Array.from({ length: n }, () => 1 / n)

/** Window ids in reading order. The person's "窗口 N" is always index N-1 here. */
export function windowIds(tree: Tree): string[] {
  return tree.t === 'win' ? [tree.id] : tree.kids.flatMap(windowIds)
}
export function windowNumber(p: Project, winId: string): number { return windowIds(p.tree).indexOf(winId) + 1 }
export function windowAt(p: Project, n: number): Win | undefined { return p.wins[windowIds(p.tree)[n - 1] ?? ''] }

/** Presets: rows of windows, chat always beside them. New presets go to the end. */
export const PRESETS: { id: string; rows: number[]; ratio?: number[] }[] = [
  { id: '1', rows: [1] },
  { id: '2', rows: [2] },
  { id: '1-1', rows: [1, 1] },
  { id: '2-1', rows: [2, 1] },
  { id: '1-2', rows: [1, 2] },
  { id: '1-3', rows: [1, 3], ratio: [0.55, 0.45] },
  { id: '2-2', rows: [2, 2] },
  { id: '2-3', rows: [2, 3] },
]
/** "2-1" means two windows above one. Null when it is not a layout or has too many windows. */
export function rowsOf(layout: string): number[] | null {
  const rows = /^[1-4](-[1-4]){0,3}$/.test(layout) ? layout.split('-').map(Number) : null
  return rows && rows.reduce((a, b) => a + b, 0) <= MAX_WINDOWS ? rows : null
}
export function buildPreset(presetId: string): { tree: Tree; wins: Record<string, Win> } {
  const def: { rows: number[]; ratio?: number[] } = PRESETS.find(p => p.id === presetId) ?? { rows: rowsOf(presetId) ?? [1] }
  const wins: Record<string, Win> = {}
  const rows = def.rows.map((n): Tree => {
    const kids = Array.from({ length: n }, () => { const w = win(); wins[w.id] = w; return leaf(w.id) })
    return n === 1 ? kids[0]! : { t: 'row', id: uid('s'), kids, sizes: even(n) }
  })
  const tree: Tree = rows.length === 1 ? rows[0]! : { t: 'col', id: uid('s'), kids: rows, sizes: def.ratio ?? even(rows.length) }
  return { tree, wins }
}
/** Pour existing windows into a preset; surplus tabs move to the last window so nothing is lost. */
export function applyPreset(p: Project, presetId: string): Project {
  const old = windowIds(p.tree).map(id => p.wins[id]!).filter(w => w.tabs.length || w.ask)
  const { tree, wins } = buildPreset(presetId)
  const ids = windowIds(tree)
  const next: Record<string, Win> = {}
  const rename = new Map<string, string>()
  ids.forEach((id, i) => { const w = old[i] ?? wins[id]!; next[w.id] = w; rename.set(id, w.id) })
  const last = ids.length ? rename.get(ids[ids.length - 1]!)! : ''
  for (const extra of old.slice(ids.length)) {
    const target = next[last]!
    next[last] = { ...target, tabs: [...target.tabs, ...extra.tabs], active: target.active ?? extra.active }
  }
  const map = (t: Tree): Tree => t.t === 'win' ? leaf(rename.get(t.id)!) : { ...t, kids: t.kids.map(map) }
  return { ...p, tree: map(tree), wins: next }
}

export const MAX_WINDOWS = 9
/** Put a new empty window beside `winId`. Splitting along an existing axis shares that axis. */
export function splitWindow(p: Project, winId: string, dir: 'row' | 'col', before = false): { project: Project; win: Win } | null {
  if (windowIds(p.tree).length >= MAX_WINDOWS || !p.wins[winId]) return null
  const w = win()
  const go = (t: Tree): Tree => {
    if (t.t === 'win') {
      if (t.id !== winId) return t
      return { t: dir, id: uid('s'), kids: before ? [leaf(w.id), t] : [t, leaf(w.id)], sizes: [0.5, 0.5] }
    }
    const i = t.t === dir ? t.kids.findIndex(k => k.t === 'win' && k.id === winId) : -1
    if (i >= 0) {
      const kids = [...t.kids]; const sizes = [...t.sizes]
      const half = sizes[i]! / 2
      kids.splice(before ? i : i + 1, 0, leaf(w.id)); sizes.splice(i, 1, half, half)
      return { ...t, kids, sizes }
    }
    return { ...t, kids: t.kids.map(go) }
  }
  return { project: { ...p, tree: go(p.tree), wins: { ...p.wins, [w.id]: w } }, win: w }
}
/** Remove a window and give its room to its siblings. The last window is emptied instead. */
export function closeWindow(p: Project, winId: string): Project {
  if (windowIds(p.tree).length <= 1) return { ...p, wins: { ...p.wins, [winId]: { id: winId, tabs: [], active: null } } }
  const go = (t: Tree): Tree | null => {
    if (t.t === 'win') return t.id === winId ? null : t
    const kids: Tree[] = []; const sizes: number[] = []
    t.kids.forEach((k, i) => { const r = go(k); if (r) { kids.push(r); sizes.push(t.sizes[i]!) } })
    if (!kids.length) return null
    if (kids.length === 1) return kids[0]!
    return { ...t, kids, sizes: normalize(sizes) }
  }
  const { [winId]: _gone, ...wins } = p.wins
  return { ...p, tree: flatten(go(p.tree)!), wins }
}
/** A split nested in a split of the same axis is merged into it. */
function flatten(t: Tree): Tree {
  if (t.t === 'win') return t
  const kids: Tree[] = []; const sizes: number[] = []
  t.kids.map(flatten).forEach((k, i) => {
    if (k.t === t.t) k.kids.forEach((kk, j) => { kids.push(kk); sizes.push(t.sizes[i]! * (k as any).sizes[j]) })
    else { kids.push(k); sizes.push(t.sizes[i]!) }
  })
  return { ...t, kids, sizes: normalize(sizes) }
}
export function normalize(sizes: number[]): number[] {
  const ok = sizes.map(s => Number.isFinite(s) && s > 0 ? s : 0.01)
  const sum = ok.reduce((a, b) => a + b, 0) || 1
  return ok.map(s => s / sum)
}
export function resizeSplit(tree: Tree, splitId: string, sizes: number[]): Tree {
  if (tree.t === 'win') return tree
  if (tree.id === splitId) return sizes.length === tree.kids.length ? { ...tree, sizes: normalize(sizes) } : tree
  return { ...tree, kids: tree.kids.map(k => resizeSplit(k, splitId, sizes)) }
}
export function swapWindows(p: Project, a: string, b: string): Project {
  if (a === b || !p.wins[a] || !p.wins[b]) return p
  const go = (t: Tree): Tree => t.t === 'win' ? leaf(t.id === a ? b : t.id === b ? a : t.id) : { ...t, kids: t.kids.map(go) }
  return { ...p, tree: go(p.tree) }
}

// ── Tabs ────────────────────────────────────────────────────────────────────

const editWin = (p: Project, id: string, fn: (w: Win) => Win): Project =>
  p.wins[id] ? { ...p, wins: { ...p.wins, [id]: fn(p.wins[id]!) } } : p

/** One folder can be written with either slash, with another case, or with a slash at the end. */
export const samePath = (a?: string, b?: string): boolean => { const k = (s: string): string => s.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase(); return !!a && !!b && k(a) === k(b) }
const sameTarget = (a: Tab, b: Omit<Tab, 'id'>): boolean =>
  a.kind === b.kind && (a.kind === 'page' || a.kind === 'file' ? a.path === b.path : a.kind === 'web' ? a.url === b.url : a.kind === 'files' && a.sessionId === b.sessionId)

/** Show content in a window: reveal it when it is already there, otherwise add a tab. */
export function openTab(p: Project, winId: string, tab: Omit<Tab, 'id'>): Project {
  return editWin(p, winId, (w) => {
    const had = w.tabs.find(t => sameTarget(t, tab))
    if (had) return { ...w, active: had.id, tabs: w.tabs.map(t => t === had ? { ...t, title: tab.title || t.title, rev: (t.rev ?? 0) + 1 } : t) }
    const added: Tab = { ...tab, id: uid('t') }
    return { ...w, tabs: [...w.tabs, added], active: added.id }
  })
}
export function closeTab(p: Project, winId: string, tabId: string): Project {
  return editWin(p, winId, (w) => {
    const i = w.tabs.findIndex(t => t.id === tabId)
    if (i < 0) return w
    const tabs = w.tabs.filter(t => t.id !== tabId)
    return { ...w, tabs, active: w.active === tabId ? (tabs[i] ?? tabs[i - 1])?.id ?? null : w.active }
  })
}
export function activateTab(p: Project, winId: string, tabId: string | null): Project {
  return editWin(p, winId, w => tabId === null || w.tabs.some(t => t.id === tabId) ? { ...w, active: tabId } : w)
}
export function moveTab(p: Project, from: string, tabId: string, to: string, index?: number): Project {
  const tab = p.wins[from]?.tabs.find(t => t.id === tabId)
  if (!tab || !p.wins[to]) return p
  const removed = from === to ? { ...p, wins: { ...p.wins, [from]: { ...p.wins[from]!, tabs: p.wins[from]!.tabs.filter(t => t.id !== tabId) } } } : closeTab(p, from, tabId)
  return editWin(removed, to, (w) => {
    const tabs = [...w.tabs]; tabs.splice(index ?? tabs.length, 0, tab)
    return { ...w, tabs, active: tab.id }
  })
}
export const setAsk = (p: Project, winId: string, ask: Ask | undefined): Project =>
  editWin(p, winId, ({ ask: _old, ...w }) => ask ? { ...w, ask } : w)

/** Place an agent's finished result: it becomes the visible tab and answers the open request. */
export function deliver(p: Project, winId: string, tab: Omit<Tab, 'id'>): Project {
  return setAsk(openTab(p, winId, tab), winId, undefined)
}

// ── Paths (display and joining only; the Host resolves real files) ──────────

export const isAbs = (p: string): boolean => /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(p)
export function baseName(p: string): string { return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p }
export function parentDir(p: string): string {
  const t = p.replace(/[\\/]+$/, '')
  const i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'))
  if (i < 0) return p
  return i === 0 ? t[0]! : /^[a-zA-Z]:$/.test(t.slice(0, i)) ? t.slice(0, i + 1) : t.slice(0, i)
}
export function joinPath(dir: string, name: string): string {
  const sep = /\\/.test(dir) && !dir.startsWith('/') ? '\\' : '/'
  return dir.replace(/[\\/]+$/, '') + sep + name
}

// ── What a typed request means when no agent is needed ──────────────────────

export type Intent = { kind: 'terminal' | 'files' } | { kind: 'web'; url: string } | { kind: 'path'; path: string } | { kind: 'agent' }
const FILLER = /^(我?(想|需)?要|想|需要|请|麻烦|帮我|给我|把|在?(这个|这|当前)?(窗口|格子|分栏)(里面|里|中)?|做成|变成|改成|设成|设为|换成|用作|当作?|是|打开|启动|新建|开|显示|放|来|一?个|open|show|start|new|use|a|an|the|please|me|make|this|it|window|pane|as|into)(\s+|(?<=[\u4e00-\u9fff]))/i
/** Only whole-request matches count: "做一个终端风格的时钟" must still go to the agent. */
export function intentOf(input: string): Intent {
  let s = input.trim().replace(/[。.!！~]+$/, '').trim()
  if (/^https?:\/\/\S+$/i.test(s)) return { kind: 'web', url: s }
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?$/i.test(s)) return { kind: 'web', url: 'http://' + s }
  if (/^([\w-]+\.)+(com|cn|org|net|io|dev|app|ai|co|me|so|sh)(\/\S*)?$/i.test(s)) return { kind: 'web', url: 'https://' + s }
  if (isAbs(s) && !/\n/.test(s) && /\.\w{1,8}$/.test(s)) return { kind: 'path', path: s }
  for (let i = 0; i < 8; i++) { const n = s.replace(FILLER, ''); if (n === s) break; s = n }
  s = s.replace(/(窗口|吧|就行|即可|window|pane)$/i, '').trim().toLowerCase()
  if (/^(终端|命令行|控制台终端|terminal|shell|powershell|cmd|bash)$/.test(s)) return { kind: 'terminal' }
  if (/^(文件|文件夹|文件列表|文件管理器?|资源管理器|目录|files?|explorer|file explorer)$/.test(s)) return { kind: 'files' }
  return { kind: 'agent' }
}

// ── Validation: the Host never stores, and the browser never renders, a broken document ──

const str = (v: unknown, max = 4000): string | undefined => typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined
const num = (v: unknown, lo: number, hi: number, d: number): number => typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d
const rec = (v: unknown): Record<string, any> => v && typeof v === 'object' && !Array.isArray(v) ? v as any : {}
const KINDS: TabKind[] = ['page', 'web', 'file', 'terminal', 'files']

function cleanTab(v: any): Tab | null {
  const r = rec(v); const id = str(r.id, 200)
  if (!id || !KINDS.includes(r.kind)) return null
  const tab: Tab = { id, kind: r.kind, title: str(r.title, 300) ?? '' }
  if (r.kind === 'page' || r.kind === 'file') { const path = str(r.path); if (!path || !isAbs(path)) return null; tab.path = path }
  if (r.kind === 'web') { const url = str(r.url, 8000); if (!url || !/^https?:\/\//i.test(url)) return null; tab.url = url }
  const sid = str(r.sessionId, 200); if (sid) tab.sessionId = sid
  if (typeof r.rev === 'number') tab.rev = num(r.rev, 0, 1e9, 0)
  return tab
}
function cleanTree(v: any, seen: Set<string>, depth = 0): Tree | null {
  const r = rec(v)
  if (r.t === 'win') { const id = str(r.id, 200); if (!id || seen.has(id) || seen.size >= 24) return null; seen.add(id); return { t: 'win', id } }
  if ((r.t !== 'row' && r.t !== 'col') || !Array.isArray(r.kids) || depth > 8) return null
  const kids: Tree[] = []; const sizes: number[] = []
  r.kids.forEach((k: any, i: number) => { const c = cleanTree(k, seen, depth + 1); if (c) { kids.push(c); sizes.push(Number(r.sizes?.[i])) } })
  if (!kids.length) return null
  return kids.length === 1 ? kids[0]! : { t: r.t, id: str(r.id, 200) ?? uid('s'), kids, sizes: normalize(sizes) }
}
export function cleanProject(v: any): Project | null {
  const r = rec(v); const id = str(r.id, 200)
  if (!id || id === CONSOLE_ID) return null
  const seen = new Set<string>()
  let tree = cleanTree(r.tree, seen)
  let wins: Record<string, Win> = {}
  if (!tree) ({ tree, wins } = buildPreset('1'))
  else for (const wid of windowIds(tree)) {
    const w = rec(rec(r.wins)[wid])
    const tabs = (Array.isArray(w.tabs) ? w.tabs : []).map(cleanTab).filter((t): t is Tab => !!t)
    const a = rec(w.ask)
    const ask = str(a.text, 20000) && str(a.sessionId, 200) ? { text: a.text, sessionId: a.sessionId, at: num(a.at, 0, 1e15, 0), n: num(a.n, 1, 99, 1), ...(a.missed === true ? { missed: true } : {}) } : undefined
    wins[wid] = { id: wid, tabs, active: tabs.some(t => t.id === w.active) ? w.active : w.active === null ? null : tabs[0]?.id ?? null, ...(ask ? { ask } : {}) }
  }
  const folder = str(r.folder); const sessionId = str(r.sessionId, 200)
  return {
    id, name: str(r.name, 200) ?? '未命名', icon: str(r.icon, 32) ?? 'box', tree, wins,
    chatW: num(r.chatW, 280, 1400, 420), chatSide: r.chatSide === 'left' ? 'left' : 'right',
    ...(folder && isAbs(folder) ? { folder } : {}), ...(sessionId ? { sessionId } : {}),
    ...(r.hidden === true ? { hidden: true } : {}), ...(typeof r.usedAt === 'number' ? { usedAt: r.usedAt } : {}),
  }
}
const cleanLink = (v: any): Link | null => {
  const r = rec(v); const id = str(r.id, 200); const href = str(r.href, 8000)
  if (!id || !href || !/^https?:\/\//i.test(href)) return null
  return { id, href, name: str(r.name, 200) ?? href, icon: str(r.icon, 32) ?? 'link', ...(r.hidden === true ? { hidden: true } : {}), ...(typeof r.usedAt === 'number' ? { usedAt: r.usedAt } : {}) }
}
/** 0.6 stored its light default as if it had been chosen; it would turn a dark control room white. */
const old06Plain = (x: any): boolean => (rec(x).h === -146 || rec(x).h === 214) && rec(x).s === 26 && rec(x).l === 95
function cleanLook(v: any): ConsoleLook {
  const r = rec(v); const d = defaultLook()
  const numbers = (o: any, lo: number, hi: number) => Object.fromEntries(Object.entries(rec(o)).filter(([, n]) => typeof n === 'number').map(([k, n]) => [k, num(n, lo, hi, 0)]))
  return {
    theme: ['dark', 'light', 'system'].includes(r.theme) ? r.theme : d.theme,
    cols: Math.round(num(r.cols, 1, 6, d.cols)), shape: r.shape === 'circle' ? 'circle' : 'square',
    bg: r.bg === 'photo' ? 'photo' : 'plain',
    ...(str(r.photoId, 200) ? { photoId: r.photoId } : {}),
    hsl: Object.fromEntries(Object.entries(rec(r.hsl)).filter(([k, x]) => k !== 'glow' && !(k === 'plain' && (r.bg === 'glow' || old06Plain(x)))).map(([k, x]) => [k, { h: num(rec(x).h, -360, 360, 0), s: num(rec(x).s, 0, 300, 100), l: num(rec(x).l, 0, 300, 100) }])),
    blur: numbers(r.blur, 0, 40), grid: numbers(r.grid, 0, 60),
  }
}
/** Returns a complete document, or null when the input is not a Worktable document at all. */
export function cleanDoc(v: any): Doc | null {
  const r = rec(v)
  if (typeof r.schema !== 'number' || r.schema < 1 || !r.projects || typeof r.projects !== 'object') return null
  const map = <T extends { id: string }>(o: any, fn: (x: any) => T | null): Record<string, T> => {
    const out: Record<string, T> = {}
    for (const x of Object.values(rec(o))) { const c = fn(x); if (c) out[c.id] = c }
    return out
  }
  const projects = map(r.projects, cleanProject); const links = map(r.links, cleanLink)
  const guests: Record<string, Guest> = {}
  for (const [id, g] of Object.entries(rec(r.guests))) {
    const x = rec(g)
    guests[id] = { ...(str(x.name, 200) ? { name: x.name } : {}), ...(str(x.icon, 32) ? { icon: x.icon } : {}), ...(x.hidden === true ? { hidden: true } : {}), ...(x.removed === true ? { removed: true } : {}), ...(typeof x.usedAt === 'number' ? { usedAt: x.usedAt } : {}) }
  }
  const c = rec(r.console)
  const order = [...new Set((Array.isArray(r.order) ? r.order : []).filter((x: any) => typeof x === 'string'))] as string[]
  for (const id of [...Object.keys(projects), ...Object.keys(links)]) if (!order.includes(id)) order.push(id)
  return {
    schema: SCHEMA, rev: num(r.rev, 0, 1e12, 0), order, sort: r.sort === 'recent' ? 'recent' : 'manual', projects, links, guests,
    console: {
      ...(str(c.sessionId, 200) ? { sessionId: c.sessionId } : {}), ...(str(c.folder) ? { folder: c.folder } : {}),
      ...(c.chat === true ? { chat: true } : {}), chatW: num(c.chatW, 280, 1400, 420), chatSide: c.chatSide === 'left' ? 'left' : 'right', look: cleanLook(c.look),
    },
    update: { auto: rec(r.update).auto !== false, ...(str(rec(r.update).skip, 40) ? { skip: rec(r.update).skip } : {}) },
    ...(str(r.importedFrom, 40) ? { importedFrom: r.importedFrom } : {}),
  }
}
