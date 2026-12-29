/** One-way import of 0.6.x browser data. The old keys are read, never changed, so 0.6.x can be reinstalled. */
import { buildPreset, cleanProject, defaultLook, emptyDoc, isAbs, joinPath, uid, type Doc, type Project, type Tab, type Tree, type Win } from './model'

export const OLD_KEYS = ['dsh.worktable.projects.v1', 'dsh.worktable.view.v1', 'dsh.worktable.split.v2', 'dsh.worktable.updateCheck.v1', 'dsh.worktable.skipVersion.v1'] as const
export type OldData = Partial<Record<(typeof OLD_KEYS)[number], string>>

const parse = (raw: string | undefined): any => { if (!raw) return null; try { return JSON.parse(raw) } catch { return null } }
const SITE = '/api/worktable/site/'

export function importTab(t: any, sessionId?: string): Tab | null {
  const c = t?.content
  if (!c) return null
  const base = { id: uid('t'), title: String(t.title ?? '') }
  const sid = sessionId ? { sessionId } : {}
  if (c.kind === 'file' && typeof c.path === 'string' && isAbs(c.path)) return { ...base, kind: /\.html?$/i.test(c.path) ? 'page' : 'file', path: c.path, ...sid }
  const url = c.kind === 'iframe' ? c.url : c.kind === 'builtin' && (c.type === 'browser' || c.type === 'anim') ? c.url : undefined
  if (typeof url === 'string' && url) {
    const at = url.indexOf(SITE)
    if (at >= 0) {
      try {
        const [root, ...rest] = url.slice(at + SITE.length).split(/[?#]/)[0]!.split('/')
        const path = rest.map(decodeURIComponent).reduce((p, s) => s ? joinPath(p, s) : p, decodeURIComponent(root!))
        return isAbs(path) ? { ...base, kind: 'page', path } : null
      } catch { return null }
    }
    const full = /^https?:\/\//i.test(url) ? url : /^[\w.-]+(:\d+)?(\/|$)/.test(url) ? 'https://' + url : ''
    return full ? { ...base, kind: 'web', url: full } : null
  }
  if (c.kind === 'builtin' && c.type === 'terminal') return { ...base, kind: 'terminal', ...sid }
  if (c.kind === 'builtin' && c.type === 'explorer') return { ...base, kind: 'files', ...sid }
  return null // unassigned pickers, custom forms and the retired git/tasks panes carry nothing to keep
}

export function importLayout(spec: any, state: any, split: any): Project | null {
  if (!spec || typeof spec.id !== 'string') return null
  const sessionId = state.bindings?.[spec.id]
  const wins: Record<string, Win> = {}
  const mk = (p: any): Tree => {
    const id = uid('w')
    const source = Array.isArray(p?.tabs) ? p.tabs : p?.content ? [{ title: p.title, content: p.content }] : []
    const kept = source.map((t: any) => importTab(t, sessionId))
    const tabs = kept.filter(Boolean) as Tab[]
    wins[id] = { id, tabs, active: (kept[p?.active ?? 0] ?? tabs[0])?.id ?? null }
    return { t: 'win', id }
  }
  const sizes = (panes: any[], ws: any) => panes.map((_: any, i: number) => Number(ws?.[i]) > 0 ? Number(ws[i]) : 1)
  const saved = split?.[spec.id] ?? {}
  const rowOf = (panes: any, ws: any): Tree | null => {
    if (!Array.isArray(panes) || !panes.length) return null
    const kids = panes.map(mk)
    return kids.length === 1 ? kids[0]! : { t: 'row', id: uid('s'), kids, sizes: sizes(panes, ws) }
  }
  const left = spec.left ? mk(spec.left) : null
  const top = rowOf(spec.top, saved.topWs); const main = rowOf(spec.main, saved.paneWs)
  const stack = [top, main].filter(Boolean) as Tree[]
  const ratio = Math.min(0.85, Math.max(0.15, Number(saved.topH) > 0 ? Number(saved.topH) / 800 : Number(spec.topHeightRatio) || 0.5))
  let tree: Tree | null = stack.length === 2 ? { t: 'col', id: uid('s'), kids: stack, sizes: [ratio, 1 - ratio] } : stack[0] ?? null
  if (left) tree = tree ? { t: 'row', id: uid('s'), kids: [left, tree], sizes: [0.28, 0.72] } : left
  if (!tree) return null
  return cleanProject({
    id: spec.id, name: state.nameOverrides?.[spec.id] || spec.title, icon: state.iconOverrides?.[spec.id] || spec.icon || '🧱',
    folder: state.folders?.[spec.id], sessionId, tree, wins,
    chatW: Number(saved.chatW) > 0 ? Number(saved.chatW) : 420, chatSide: spec.chatSide, hidden: state.hidden?.includes?.(spec.id), usedAt: state.lastUsed?.[spec.id],
  })
}

export interface ImportResult { doc: Doc; projects: number; windows: number }
/** Null when there is nothing to import. Throws when data exists but cannot be read, so it is never mistaken for "empty". */
export function import06(old: OldData): ImportResult | null {
  const raw = old['dsh.worktable.projects.v1']; const rawView = old['dsh.worktable.view.v1']
  if (!raw && !rawView) return null
  const state = parse(raw)
  if (raw && (!state || typeof state !== 'object')) throw new Error('0.6 project list is unreadable')
  const s = state ?? {}; const view = parse(rawView) ?? {}; const split = parse(old['dsh.worktable.split.v2']) ?? {}
  const doc = emptyDoc()
  // `views` holds the layout the person changed a project to; it wins over the original one.
  const views = s.views && typeof s.views === 'object' ? s.views : {}
  const layouts = Array.isArray(s.layouts) ? s.layouts : []
  const specs = [...layouts.map((l: any) => views[l?.id] ? { ...l, ...views[l.id], id: l.id, title: l.title, icon: l.icon } : l),
    ...Object.entries(views).filter(([id, v]) => v && id !== 'wt-console' && !layouts.some((l: any) => l?.id === id)).map(([id, v]: any) => ({ ...v, id }))]
  for (const spec of specs) {
    if (spec?.id === 'wt-console') { doc.console.chatSide = spec.chatSide === 'left' ? 'left' : 'right'; continue }
    let p: Project | null = null
    try { p = importLayout(spec, s, split) } catch { /* fall through: keep the project even when its layout is damaged */ }
    if (!p && typeof spec?.id === 'string') p = cleanProject({ id: spec.id, name: spec.title, icon: spec.icon, folder: s.folders?.[spec.id], sessionId: s.bindings?.[spec.id], ...buildPreset('1') })
    if (p) doc.projects[p.id] = p
  }
  for (const l of Array.isArray(s.shortcuts) ? s.shortcuts : []) {
    if (typeof l?.id === 'string' && /^https?:\/\//i.test(l.href ?? '')) doc.links[l.id] = { id: l.id, name: s.nameOverrides?.[l.id] || l.name || l.href, icon: s.iconOverrides?.[l.id] || l.icon || '🔗', href: l.href }
  }
  if (views['wt-console']?.chatSide === 'left') doc.console.chatSide = 'left'
  const guest = (id: string) => doc.projects[id] || doc.links[id] || id === 'wt-console' ? null : (doc.guests[id] ??= {})
  for (const [id, n] of Object.entries(s.nameOverrides ?? {})) { const g = guest(id); if (g && typeof n === 'string') g.name = n }
  for (const [id, n] of Object.entries(s.iconOverrides ?? {})) { const g = guest(id); if (g && typeof n === 'string') g.icon = n }
  for (const id of s.hidden ?? []) { const g = guest(id); if (g) g.hidden = true; if (doc.links[id]) doc.links[id]!.hidden = true }
  for (const id of s.removed ?? []) { const g = guest(id); if (g) g.removed = true }
  doc.order = (Array.isArray(s.order) ? s.order : []).filter((x: any) => typeof x === 'string' && x !== 'wt-console')
  for (const id of [...Object.keys(doc.projects), ...Object.keys(doc.links)]) if (!doc.order.includes(id)) doc.order.push(id)
  doc.sort = view.orderBy === 'recent' ? 'recent' : 'manual'
  if (s.bindings?.['wt-console']) doc.console.sessionId = s.bindings['wt-console']
  if (s.folders?.['wt-console']) doc.console.folder = s.folders['wt-console']
  if (Number(split['wt-console']?.chatW) > 0) doc.console.chatW = Math.min(1400, Math.max(280, Number(split['wt-console'].chatW)))
  const look = defaultLook()
  look.theme = view.consoleTheme ?? look.theme; look.cols = view.consoleCols ?? 3; look.shape = view.consoleShape ?? 'square'; look.bg = view.consoleBg ?? 'glow'
  if (view.consoleBgPhotoId) look.photoId = view.consoleBgPhotoId
  if (view.consoleBgPlainHsl) look.hsl.plain = view.consoleBgPlainHsl
  if (view.consoleBgGlowHsl) look.hsl.glow = view.consoleBgGlowHsl
  Object.assign(look.hsl, view.consoleBgPhotoHsls ?? {})
  for (const [k, v] of [['photo', view.consoleCardBlur], ['plain', view.consoleBgPlainBlur], ['glow', view.consoleBgGlowBlur]] as const) if (typeof v === 'number') look.blur[k] = v
  for (const [k, v] of [['photo', view.consoleBgPhotoGrid === false ? 0 : view.consoleBgGridOpacity], ['plain', view.consoleBgPlainGrid], ['glow', view.consoleBgGlowGrid]] as const) if (typeof v === 'number') look.grid[k] = v
  if (typeof view.consoleGlowSpeed === 'number') look.speed = view.consoleGlowSpeed
  doc.console.look = look
  doc.update.auto = old['dsh.worktable.updateCheck.v1'] !== '0'
  if (old['dsh.worktable.skipVersion.v1']) doc.update.skip = old['dsh.worktable.skipVersion.v1']
  doc.importedFrom = '0.6'
  return { doc, projects: Object.keys(doc.projects).length, windows: Object.values(doc.projects).reduce((n, p) => n + Object.keys(p.wins).length, 0) }
}
