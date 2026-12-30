/** The only file that touches DSH services. Everything else asks this module. */
import { useSyncExternalStore } from 'react'
import { baseName, samePath } from '../shared/model'
import { setLanguage, t } from './i18n'

export type Status = 'busy' | 'need' | 'done' | 'idle'
export interface SessionInfo {
  id: string
  title: string
  cwd?: string
  status: Status
  /** What the agent is waiting for, in its own words when available. */
  question?: string
  /** Start of the current run. */
  since?: number
  updatedAt: number
  last?: string
  progress?: { done: number; total: number }
  blank: boolean
  child: boolean
}
/** A folder in the DSH sidebar, under the name shown there. */
export interface WorkspaceInfo { id: string; name: string; path: string }
export interface HostState { workspaces: readonly WorkspaceInfo[]; archived: ReadonlySet<string>; sessions: ReadonlyMap<string, SessionInfo>; current: string | null; panel: string | null; ready: boolean; lang: string; dark: boolean; themeRev: number }

let ctx: any = null
const live: { ui?: any; layout?: any; workspaces?: any; status?: any; pending?: any; theme?: any } = {}
let state: HostState = { workspaces: [], archived: new Set(), sessions: new Map(), current: null, panel: null, ready: false, lang: 'zh', dark: true, themeRev: 0 }
const listeners = new Set<() => void>()
const subscribe = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const hostState = (): HostState => state
export const onHost = subscribe
export const useHost = (): HostState => useSyncExternalStore(subscribe, hostState)

/** DSH only sends the reply outline of conversations it has loaded; remember it for the others. */
const LAST = 'dsh.worktable.last'
const lasts: Record<string, string> = (() => { try { return JSON.parse(localStorage.getItem(LAST) ?? '{}') ?? {} } catch { return {} } })()
let saveLast = 0
function lastReply(id: string, outline: any): string | undefined {
  if (outline?.response) {
    const text = clean(outline.response).slice(0, 240)
    if (text && lasts[id] !== text) {
      lasts[id] = text; clearTimeout(saveLast)
      saveLast = window.setTimeout(() => { try { localStorage.setItem(LAST, JSON.stringify(Object.fromEntries(Object.entries(lasts).filter(([k]) => state.sessions.has(k))))) } catch { /* only a preview */ } }, 1000)
    }
  }
  return lasts[id]
}
const cache = new Map<string, { row: any; status: any; pending: any; info: SessionInfo }>()
const clean = (raw: string): string => raw.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/[*_#>`]+/g, '').replace(/\s+/g, ' ').trim()

function describe(row: any, status: any, pending: any): SessionInfo {
  const pv = row.projectionValues ?? {}
  const wait = pending ?? status?.pendingInteraction
  const running = status?.running ?? row.running === true
  const text = wait?.questions?.[0]?.question ?? pv.userQuestions?.active?.[0]?.questions?.[0]?.question
  const why = wait?.displayReason ?? wait?.reason
  const ask = typeof text === 'string' ? text : wait?.kind === 'approval' ? t(`请求使用 ${wait.toolName}`, `Asks to use ${wait.toolName}`) + (typeof why === 'string' && why ? t('：', ': ') + why : '') : ''
  const outline = Array.isArray(pv.turnOutline) ? pv.turnOutline[pv.turnOutline.length - 1] : undefined
  const todos = Array.isArray(pv.todos) ? pv.todos : Array.isArray(pv.todos?.items) ? pv.todos.items : []
  const last = lastReply(row.id, outline)
  return {
    id: row.id, title: row.displayTitle || row.title || '', cwd: pv.workingDirectory || row.cwd,
    status: wait ? 'need' : running ? 'busy' : status?.completionUnread === true ? 'done' : 'idle',
    ...(wait && ask ? { question: clean(ask) } : {}),
    ...(running ? { since: pv.sessionListMetadata?.lastPromptAt ?? row.updatedAt } : {}),
    updatedAt: row.updatedAt ?? 0,
    ...(last ? { last } : {}),
    ...(todos.length ? { progress: { done: todos.filter((x: any) => x?.status === 'completed').length, total: todos.length } } : {}),
    blank: row.blank === true, child: !!pv.subagent || !!row.parentId && row.origin === 'subagent',
  }
}

const DEFAULT = 'default-workspace'
/** DSH stores its first folder under a fixed title and translates it when it shows it. */
function defaultName(): string {
  try { const s = ctx.locale.bind('workspace')('workspace.defaultName'); if (typeof s === 'string' && s && s !== 'workspace.defaultName') return s } catch { /* ours below */ }
  return t('默认工作区', 'Default workspace')
}
const folders: { items: any; lang: string } = { items: null, lang: '' }

function read(): void {
  const list = ctx?.sessions?.list?.getSnapshot?.()
  if (!list) return
  const statuses = live.status?.getSnapshot?.(); const pendings = live.pending?.getSnapshot?.()
  const sessions = new Map<string, SessionInfo>()
  let current: string | null = null; let changed = list.ids.length !== state.sessions.size
  for (const id of list.ids as string[]) {
    const row = list.byId[id]; if (!row) continue
    const status = statuses?.get?.(id); const pending = pendings?.get?.(id)
    const had = cache.get(id)
    const info = had && had.row === row && had.status === status && had.pending === pending ? had.info : describe(row, status, pending)
    if (had?.info !== info) cache.set(id, { row, status, pending, info })
    sessions.set(id, info)
    if (state.sessions.get(id) !== info) changed = true
    if ((row.retainedBy?.mainView ?? 0) > 0) current = id
  }
  for (const id of cache.keys()) if (!sessions.has(id)) cache.delete(id)
  const panel = live.layout?.panelInfo?.getSnapshot?.()?.activePanelId ?? null
  const lang = ctx.locale?.getSnapshot?.()?.active ?? 'zh'
  const ready = list.phase === 'ready'
  const spaces = live.workspaces?.list?.getSnapshot?.(); const items = spaces?.items ?? []; const gone = spaces?.archivedSessionIds ?? []
  const moved = items !== folders.items && !!spaces || lang !== folders.lang; const hid = gone.length !== state.archived.size || gone.some((id: string) => !state.archived.has(id))
  if (!moved && !hid && !changed && current === state.current && panel === state.panel && lang === state.lang && ready === state.ready) return
  setLanguage(lang)
  if (moved) { folders.items = spaces ? items : null; folders.lang = lang }
  state = { ...state, ...(moved ? { workspaces: items.map((w: any) => ({ id: w.workspaceId, path: w.path, name: w.title === DEFAULT ? defaultName() : w.title || baseName(w.path) })) } : {}), ...(hid ? { archived: new Set<string>(gone) } : {}), sessions: changed ? sessions : state.sessions, current, panel, lang, ready }
  for (const fn of [...listeners]) fn()
}
/** Several services change in one tick; describe the result once. */
let queued = false
const schedule = (): void => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; read() }) }

function readTheme(): void {
  const dark = isDark()
  state = { ...state, dark, themeRev: state.themeRev + 1 }
  for (const fn of [...listeners]) fn()
}
function isDark(): boolean {
  const scheme = getComputedStyle(document.documentElement).colorScheme
  if (/dark/.test(scheme) && !/light/.test(scheme)) return true
  if (/light/.test(scheme) && !/dark/.test(scheme)) return false
  return matchMedia('(prefers-color-scheme: dark)').matches
}

export function connectHost(client: any): void {
  ctx = client
  const follow = (scope: any, source: any, label: string): void => {
    if (typeof source?.subscribe === 'function') scope.effect(() => source.subscribe(schedule), 'dsh-worktable: ' + label)
  }
  follow(ctx, ctx.sessions?.list, 'sessions'); follow(ctx, ctx.locale, 'language')
  const use = (name: string, fn: (scope: any, service: any) => void): void => { ctx.inject([name], (scope: any) => { fn(scope, scope[name]); schedule() }) }
  use('uiSession', (s, v) => { live.pending = v.pendingInteractions; follow(s, live.pending, 'questions') })
  // The same service has a different key on DSH 0.3 and 0.4.
  for (const key of ['uiSession.sessionStatus', 'uiSession:sessionStatus']) use(key, (s, v) => { live.status = v; follow(s, v, 'status') })
  use('layout', (s, v) => { live.layout = v; follow(s, v.panelInfo, 'panel') })
  use('uiWorkspace', (_s, v) => { live.ui = v })
  use('workspaces', (s, v) => { live.workspaces = v; follow(s, v.list, 'folders') })
  ctx.effect(() => {
    let timer = 0
    const later = (): void => { clearTimeout(timer); timer = window.setTimeout(readTheme, 60) }
    const watch = new MutationObserver(later)
    for (const el of [document.documentElement, document.body]) watch.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-ds-dark-theme'] })
    const media = matchMedia('(prefers-color-scheme: dark)'); media.addEventListener('change', later)
    later()
    return () => { clearTimeout(timer); watch.disconnect(); media.removeEventListener('change', later) }
  }, 'dsh-worktable: theme')
  read()
}

export const client = (): any => ctx
export const session = (id: string | undefined): SessionInfo | undefined => id ? state.sessions.get(id) : undefined

export function openSession(id: string): void {
  live.layout?.selectPanel?.(null)
  if (state.current !== id) live.ui?.openSession(id)
}
export const showMain = (): void => { live.layout?.selectPanel?.(null) }

/** The name a folder has in the DSH sidebar, or its own when it is not listed there. */
export const folderName = (path: string, id?: string): string => (state.workspaces.find(w => w.id === id) ?? state.workspaces.find(w => samePath(w.path, path)))?.name ?? baseName(path)

export async function createSession(folder: string, listed?: string): Promise<string> {
  if (listed && state.workspaces.some(w => w.id === listed)) return ctx.sessions.create({ workspaceId: listed })
  if (!live.workspaces?.create) throw new Error('DSH workspaces unavailable')
  const workspace = await live.workspaces.create({ path: folder })
  const workspaceId = workspace?.workspaceId ?? workspace?.id
  if (!workspaceId) throw new Error('DSH did not return a workspace')
  return ctx.sessions.create({ workspaceId })
}

/** Hand a message to the conversation. Never retried here: a second attempt could send it twice. */
export async function send(id: string, text: string): Promise<void> {
  await ctx.sessions.using(id, { source: 'dshWorktable' }, async (ref: any) => {
    const binding = await ref.ready
    const result = await binding.session.prompt([{ type: 'text', text }], 'queue')
    if (result?.ok === false || result?.kind === 'error') throw new Error(result.error?.message || result.text || 'DSH refused the message')
  })
}

export interface Folder { name: string; path: string; hidden: boolean }
export interface Listing { path: string; home: string; crumbs: Folder[]; entries: Folder[]; truncated: boolean }
export const listFolders = (path?: string, signal?: AbortSignal): Promise<Listing> => live.ui.listDirectory(path, signal)
/** The system folder dialog where DSH has one; null means cancelled, undefined means DSH has none here. */
export async function pickFolder(): Promise<string | null | undefined> {
  const flows: any[] = ctx.slots.entries('sidebar.workspaces.directoryFlow') ?? []
  const named = (n: string): boolean => flows.some(e => e?.component?.name === n)
  if (!(globalThis as any).__DSH_DIRECTORY_PICKER__ && named('BrowseDirectoryFlow') && !named('NativeDirectoryFlow')) return undefined
  try { return await live.ui.pickDirectory() } catch (error: any) {
    const text = String(error?.rpcError?.message ?? error?.message ?? error)
    if (/serves\s*["']browse["']|needs the native capability/i.test(text)) return undefined
    throw new Error(text)
  }
}

/** Page previews on Desktop load from the Host address, because the app address is refused there. */
export function pageUrl(path: string): string {
  if (location.protocol !== 'dsh-app:') return path
  const base = (globalThis as any).__DSH_TRANSPORT__?.streamBaseUrl
  if (!base) throw new Error('Desktop Host address unavailable')
  return new URL(path, base).href
}
export const isDesktop = (): boolean => location.protocol === 'dsh-app:'

/** Add text to the chat input without sending it or touching what is already there. */
export function appendInput(text: string): boolean {
  try {
    const id = state.current
    const scope = id ? ctx.sessions.scope(id) : null
    const input = scope && ctx.conversation?.input?.for?.(scope)
    const now = input?.state?.getSnapshot?.()
    if (!now || typeof now.draft !== 'string' || !['plain', 'claimed'].includes(now.phase)) return false
    // A reference chip is one unit in insertion coordinates, however long its label is.
    let end = now.draft.length
    for (const chip of now.occurrences ?? []) end += 1 - chip.length
    const addition = (now.draft.trim() ? '\n\n' : '') + text
    const span = { start: end, end, draftRev: now.draftRev }
    const done = typeof input.actions?.insertText === 'function' ? input.actions.insertText(addition, span) === true : scope.bail?.('slash/input-insert-text', { text: addition, span }) === true
    if (done) input.focus?.()
    return done
  } catch (error) { console.warn('[dsh-worktable] chat input unavailable', error); return false }
}
