/**
 * `worktable_show`: the only way an agent puts something into a window. The target is resolved from the
 * Worktable document, never from an address in the prompt, and the result says what really happened.
 */
import { readFile, stat } from 'node:fs/promises'
import { applyPreset, baseName, closeTab, deliver, isAbs, MAX_WINDOWS, rowsOf, windowIds, windowNumber, type Doc, type Project, type Tab, type Win } from '../shared/model'
import type { DocStore } from './store'
import { scriptErrors, type PageReport } from './pages'
import { resolve } from 'node:path'

export const TOOL_NAME = 'worktable_show'
const DESCRIPTION = `Show content in a Worktable window (a pane beside this conversation). Use it for messages that start with 【工作台·窗口N】 or [Worktable window N], or when the user asks to put something in a window; text in the reply alone does not change a window.
Give exactly one of:
- path: a file. For custom UI, write ONE self-contained .html file inside the working directory first (inline CSS/JS, or files next to it), then pass its path. Other files open in the preview.
- url: an http(s) page.
- builtin: "terminal" or "files".
- layout only: arrange the project's windows without showing anything.
layout splits the project into windows: the number of windows per row, top to bottom ("2" = two side by side, "1-2" = one above two, at most ${MAX_WINDOWS}). Windows are numbered left to right, top to bottom; what is open stays open and keeps its order. Use it when the user wants several things at once or asks for another arrangement, then fill each window with its own call. For a single thing keep one window.
HTML pages run sandboxed: localStorage works and is kept; alert/confirm/prompt, cookies and host APIs do not. For the app's look and light/dark theme add <link rel="stylesheet" href="/api/worktable/template/dshell.css"> (classes such as dshell, dshell-card, dshell-btn, dshell-list, dshell-input) or use CSS variables like var(--dsw-alias-bg-base) and var(--dsw-alias-label-primary). Make the layout fit narrow and wide panes.
The result reports load errors: when it does, fix the file and call again.`

export class PageReports {
  private readonly waiting = new Map<string, Set<(r: PageReport) => void>>()
  /** Pages whose last load failed; a fixed version takes their place instead of adding a tab. */
  readonly broken = new Set<string>()
  push(path: string, report: PageReport): void {
    if (report.errors.length || report.empty) this.broken.add(path); else this.broken.delete(path)
    if (this.broken.size > 200) this.broken.clear()
    for (const fn of this.waiting.get(path) ?? []) fn(report)
  }
  next(path: string, ms: number, signal?: AbortSignal): Promise<PageReport | null> {
    return new Promise((done) => {
      const set = this.waiting.get(path) ?? new Set(); this.waiting.set(path, set)
      const end = (r: PageReport | null): void => {
        clearTimeout(timer); set.delete(end); signal?.removeEventListener('abort', cancel)
        if (!set.size) this.waiting.delete(path)
        done(r)
      }
      const cancel = (): void => end(null)
      const timer = setTimeout(cancel, ms)
      set.add(end); signal?.addEventListener('abort', cancel, { once: true })
    })
  }
}

export type Target = { project: Project; win: Win; n: number } | { error: string }
const label = (p: Project, w: Win): string => `${windowNumber(p, w.id)}${w.tabs.length ? ` (${w.tabs.map(t => t.title || t.kind).join(', ').slice(0, 60)})` : ' (empty)'}`

/** An open request always wins; a window can be chosen freely only when this conversation has none. */
export function resolveTarget(doc: Doc, lineage: readonly string[], wanted?: number): Target {
  const projects = Object.values(doc.projects)
  const asks = projects.flatMap(project => Object.values(project.wins).filter(w => w.ask && lineage.includes(w.ask.sessionId)).map(win => ({ project, win, n: win.ask!.n })))
  if (asks.length) {
    const open = asks.length > 1 ? asks.filter(a => !a.win.ask!.missed) : asks
    if (wanted === undefined) return open.length === 1 ? open[0]! : { error: `Several windows are waiting: ${asks.map(a => a.n).join(', ')}. Pass "window".` }
    const hit = asks.filter(a => a.n === wanted)
    if (hit.length === 1) return hit[0]!
    if (hit.length > 1) return hit.sort((a, b) => b.win.ask!.at - a.win.ask!.at)[0]!
  }
  const own = projects.filter(p => p.sessionId && lineage.includes(p.sessionId))
  if (!own.length) return { error: asks.length ? `Window ${wanted} did not ask for anything. Waiting: ${asks.map(a => a.n).join(', ')}.` : 'This conversation is not linked to a Worktable project, so there is no window to use. Tell the user to open the project in the Worktable and link this conversation.' }
  const project = own.sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0))[0]!
  const wins = windowIds(project.tree).map(id => project.wins[id]!)
  if (wanted === undefined) return wins.length === 1 ? { project, win: wins[0]!, n: 1 } : { error: `Pass "window". Windows: ${wins.map(w => label(project, w)).join('; ')}` }
  const win = wins[wanted - 1]
  return win ? { project, win, n: wanted } : { error: `There is no window ${wanted}. Windows: ${wins.map(w => label(project, w)).join('; ')}` }
}

function replaceBroken(p: Project, winId: string, tab: Omit<Tab, 'id'>, broken: ReadonlySet<string>): Project {
  const w = p.wins[winId]!; const old = w.tabs.find(t => t.id === w.active)
  return tab.kind === 'page' && old?.kind === 'page' && old.path !== tab.path && broken.has(old.path!) ? closeTab(p, winId, old.id) : p
}

export interface ShowArgs { layout?: string; window?: number; path?: string; url?: string; builtin?: string; title?: string }
async function arrange(store: DocStore, layout: string, lineage: readonly string[]): Promise<{ ok: boolean; text: string }> {
  const no = (text: string): { ok: false; text: string } => ({ ok: false, text: 'Not arranged: ' + text })
  const rows = rowsOf(layout.trim())
  if (!rows) return no(`layout must be the windows per row, such as "2" or "1-2", with 1 to 4 per row, up to 4 rows and ${MAX_WINDOWS} windows.`)
  const own = Object.values(store.get()!.projects).filter(p => p.sessionId && lineage.includes(p.sessionId)).sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0))[0]
  if (!own) return no('this conversation is not linked to a Worktable project.')
  let text = ''; let ok = false
  await store.update((d) => {
    const p = d.projects[own.id]; if (!p) { text = 'Not arranged: the project is gone.'; return d }
    const used = Object.values(p.wins).filter(w => w.tabs.length || w.ask).length; const count = rows.reduce((a, b) => a + b, 0)
    if (count < used) { text = `Not arranged: ${used} windows are in use, so the layout needs at least ${used}.`; return d }
    const next = applyPreset(p, layout.trim()); ok = true
    text = `"${p.name}" now has ${count} window${count > 1 ? 's' : ''}: ${windowIds(next.tree).map(id => label(next, next.wins[id]!)).join('; ')}`
    return { ...d, projects: { ...d.projects, [p.id]: next } }
  })
  return { ok, text }
}
export async function show(store: DocStore, reports: PageReports, args: ShowArgs, lineage: readonly string[], cwd: string, signal?: AbortSignal): Promise<string> {
  await store.load()
  const doc = store.get()
  if (!doc) return 'Not shown: the Worktable has not been opened yet.'
  const given = [args.path, args.url, args.builtin].filter(Boolean)
  if (args.layout) {
    const done = await arrange(store, args.layout, lineage)
    if (!given.length || !done.ok) return done.text
    return done.text + '\n' + await show(store, reports, { ...args, layout: undefined }, lineage, cwd, signal)
  }
  if (given.length !== 1) return 'Not shown: pass exactly one of path, url or builtin.'
  const target = resolveTarget(doc, lineage, args.window)
  if ('error' in target) return 'Not shown: ' + target.error

  const title = (args.title ?? '').trim().slice(0, 80)
  let tab: Omit<Tab, 'id'>
  if (args.path) {
    const path = isAbs(args.path) ? args.path : resolve(cwd, args.path)
    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) return `Not shown: there is no file at ${path}.`
    const page = /\.html?$/i.test(path)
    if (page) {
      if (info.size > 20 * 1024 * 1024) return 'Not shown: the page is larger than 20 MB.'
      const html = await readFile(path, 'utf8')
      if (!html.trim()) return 'Not shown: the file is empty.'
      const errors = scriptErrors(html)
      if (errors.length) return 'Not shown, the page has errors. Fix them and call again:\n' + errors.join('\n')
    }
    tab = { kind: page ? 'page' : 'file', path, title: title || baseName(path), sessionId: target.project.sessionId ?? lineage[0] }
  } else if (args.url) {
    let url: URL
    try { url = new URL(args.url) } catch { return 'Not shown: url is not valid.' }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Not shown: only http and https addresses work.'
    tab = { kind: 'web', url: url.href, title: title || url.host }
  } else if (args.builtin === 'terminal' || args.builtin === 'files') {
    tab = { kind: args.builtin, title, sessionId: target.project.sessionId ?? lineage[0] }
  } else return 'Not shown: builtin must be "terminal" or "files".'

  // Listen before the browser can possibly answer.
  const report = tab.kind === 'page' ? reports.next(tab.path!, 6000, signal) : null
  let placed = false
  await store.update((d) => {
    const p = d.projects[target.project.id]
    if (!p?.wins[target.win.id]) return d
    placed = true
    return { ...d, projects: { ...d.projects, [p.id]: deliver(replaceBroken(p, target.win.id, tab, reports.broken), target.win.id, tab) } }
  })
  if (!placed) return 'Not shown: the user closed that window.'
  const where = `Shown in window ${target.n} of "${target.project.name}".`
  if (!report) return where
  const seen = await report
  if (!seen) return `${where} The user is not looking at it now, so loading was not checked.`
  if (seen.errors.length) return `${where} But the page reported errors. Fix them and call again:\n${seen.errors.join('\n')}`
  if (seen.empty) return `${where} But the page is blank. Fix it and call again.`
  return `${where} It loaded without errors.`
}

export async function registerTool(ctx: any, store: DocStore, reports: PageReports): Promise<void> {
  const { defineTool } = await import('@deepseek-ai/dsh-tools' as string)
  ctx.inject(['tools'], (c: any) => {
    c.tools.register(defineTool({
      name: TOOL_NAME,
      description: DESCRIPTION,
      parameters: {
        path: { type: 'string', description: 'File to show.' },
        url: { type: 'string', description: 'Web address to show.' },
        builtin: { type: 'string', enum: ['terminal', 'files'], description: 'Built-in view to show.' },
        layout: { type: 'string', description: 'Windows per row, top to bottom, such as "2" or "1-2".' },
        window: { type: 'integer', description: 'Window number N. Optional when only one window is waiting.' },
        title: { type: 'string', description: 'Short tab title in the user\'s language.' },
      },
      output: { schema: { type: 'string' }, render: (_args: unknown, value: string) => [{ type: 'text', text: value }] },
      async execute(args: ShowArgs, exec: any) {
        const session = exec.agent?.session
        const lineage: string[] = []
        // A subagent works for the conversation that started it.
        for (let s = session, i = 0; s && i < 6; i++) {
          lineage.push(String(s.id))
          const parent = s.header?.origin && s.header?.parentSession
          if (!parent) break
          lineage.push(String(parent))
          try { s = ctx.sessions?.get?.(parent) } catch { break }
        }
        if (!lineage.length) return 'Not shown: this call has no conversation.'
        return show(store, reports, args, [...new Set(lineage)], session.header?.cwd ?? process.cwd(), exec.signal)
      },
    }))
  })
}
