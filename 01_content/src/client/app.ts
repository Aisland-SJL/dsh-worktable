/** What is open right now, and everything the person can do. Components only call these. */
import { useSyncExternalStore } from 'react'
import {
  baseName, buildPreset, closeTab, closeWindow, CONSOLE_ID, intentOf, isAbs, openTab, setAsk, uid, windowIds, windowNumber,
  type Doc, type Project, type Tab,
} from '../shared/model'
import type { Place } from './fields'
import { import06 } from '../shared/import06'
import { createSession, hostState, onHost, openSession, pickFolder, send, session, showMain } from './host'
import { isZh, t } from './i18n'
import { endTerminal } from './official'
import { api, readOld, sync } from './sync'

export type Dialog =
  | { kind: 'add' } | { kind: 'edit'; id: string } | { kind: 'bind'; id: string } | { kind: 'link'; id?: string }
  | { kind: 'folder'; start?: string; done(path: string | null): void } | { kind: 'delete'; id: string } | { kind: 'settings' }
export interface UiState {
  open: string | null
  /** Recently opened projects keep their pages running for quick switching. */
  recent: string[]
  chatHidden: boolean
  dialog: Dialog | null
  drag: { win: string; tab: string } | null
  annotating: boolean
  toast: { id: number; text: string; undo?: () => void } | null
  /** Text put back into a window's input after a failed send. */
  drafts: Record<string, string>
}
let ui: UiState = { open: null, recent: [], chatHidden: false, dialog: null, drag: null, annotating: false, toast: null, drafts: {} }
const listeners = new Set<() => void>()
const subscribe = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const uiState = (): UiState => ui
export function setUi(next: Partial<UiState>): void { ui = { ...ui, ...next }; for (const fn of [...listeners]) fn() }
export const useUi = (): UiState => useSyncExternalStore(subscribe, uiState)

let toastId = 0
export const toast = (text: string, undo?: () => void): void => setUi({ toast: { id: ++toastId, text, ...(undo ? { undo } : {}) } })
const reason = (error: any): string => String(error?.message ?? error)
export const project = (id: string | null): Project | undefined => id ? sync.get().doc.projects[id] : undefined
export const boundSession = (id: string, doc: Doc = sync.get().doc): string | undefined => id === CONSOLE_ID ? doc.console.sessionId : doc.projects[id]?.sessionId

// ── Opening and leaving ─────────────────────────────────────────────────────
const KEEP = 3
const OPEN_KEY = 'dsh.worktable.open'
/** The conversation to go back to when the Worktable closes. */
let back: string | null = null
/** The conversation DSH should be showing while something is open here. Moving away from it is the person's own choice. */
let anchor: string | null = null
/** True once DSH has shown it. */
let settled = false
const go = (sid: string): void => { anchor = sid; settled = false; openSession(sid) }
/** The conversation shown beside an open item, if any. */
const beside = (id: string): string | undefined => { const doc = sync.get().doc; const sid = id === CONSOLE_ID && !doc.console.chat ? undefined : boundSession(id, doc); return session(sid) ? sid : undefined }

export function open(id: string): void {
  const doc = sync.get().doc
  if (id !== CONSOLE_ID && !doc.projects[id]) return
  if (ui.open === null) back = hostState().current
  anchor = hostState().current; settled = true
  setUi({ open: id, recent: [id, ...ui.recent.filter(x => x !== id)].slice(0, KEEP), annotating: false, dialog: null })
  try { sessionStorage.setItem(OPEN_KEY, id) } catch { /* reopening after a reload is a convenience */ }
  const sid = beside(id)
  if (sid) go(sid); else showMain()
  if (id !== CONSOLE_ID) sync.editProject(id, p => ({ ...p, usedAt: Date.now() }))
}
export function close(goBack = true): void {
  if (ui.open === null) return
  const own = boundSession(ui.open)
  setUi({ open: null, annotating: false, drag: null })
  try { sessionStorage.removeItem(OPEN_KEY) } catch { /* same */ }
  if (goBack && back && back !== own && session(back)) openSession(back)
  back = null
}
/**
 * A click on DSH's own list changes nothing there when that conversation is already the current one, so the usual
 * "the conversation changed" never comes. The person still wants to see it.
 */
export function sidebarClick(target: Element | null): void {
  if (ui.open === null || !target || target.closest('.wt-root')) return
  if (target.closest('[data-slot="sidebar.session.action"] button')) { close(false); return }
  const row = target.closest<HTMLElement>('[data-row-key^="session:"]')
  if (!row || target.closest('button') || row.dataset.rowKey !== 'session:' + hostState().current) return
  if (beside(ui.open) !== hostState().current) close(false)
  else if (ui.chatHidden) setUi({ chatHidden: false })
}
export const toggle = (id: string): void => { if (ui.open === id && hostState().panel === null) close(); else open(id) }

export function followHost(): () => void {
  let restored = false
  const check = (): void => {
    const host = hostState()
    if (!restored && host.ready && host.current && sync.get().ready) {
      restored = true
      let last: string | null = null
      try { last = sessionStorage.getItem(OPEN_KEY) } catch { /* same */ }
      if (last && ui.open === null) {
        const sid = beside(last)
        if (!sid || sid === host.current) { open(last); return }
        try { sessionStorage.removeItem(OPEN_KEY) } catch { /* same */ }
      }
    }
    if (ui.open === null) return
    if (ui.open !== CONSOLE_ID && !sync.get().doc.projects[ui.open]) { close(); return }
    if (!host.current) return
    if (host.current === anchor) settled = true
    else if (settled) { settled = false; close(false) }
  }
  const offs = [onHost(check), sync.subscribe(check)]
  check()
  return () => { for (const off of offs) off() }
}

// ── Projects ────────────────────────────────────────────────────────────────
const settle = async (place: Place): Promise<{ sessionId: string; folder?: string }> => {
  if ('sessionId' in place) return { sessionId: place.sessionId, folder: session(place.sessionId)?.cwd }
  const { path } = await api<{ path: string }>('/folder', { path: place.folder })
  return { sessionId: await createSession(path, place.workspaceId), folder: path }
}
/** Starts with one window. The agent splits it when the request needs more, so nobody has to choose a layout first. */
export async function addProject(input: { name: string; icon: string; place: Place }): Promise<void> {
  const { sessionId, folder } = await settle(input.place)
  const id = uid('p')
  const p: Project = { id, name: input.name, icon: input.icon, ...(folder ? { folder } : {}), sessionId, ...buildPreset('1'), chatW: 420, chatSide: 'right' }
  sync.edit(d => ({ ...d, projects: { ...d.projects, [id]: p }, order: [...d.order, id] }))
  await waitForSession(sessionId)
  open(id)
}
const waitForSession = async (id: string): Promise<void> => { for (let i = 0; i < 40 && !session(id); i++) await new Promise(r => setTimeout(r, 50)) }

/** The system dialog where DSH has one, otherwise ours. */
async function chooseFolder(): Promise<string | null> {
  try { const picked = await pickFolder(); if (picked !== undefined) return picked } catch (error) { toast(reason(error)) }
  return new Promise(done => setUi({ dialog: { kind: 'folder', done: (path) => { setUi({ dialog: null }); done(path) } } }))
}
export async function newConversation(id: string): Promise<void> {
  const doc = sync.get().doc
  const folder = id === CONSOLE_ID ? doc.console.folder : doc.projects[id]?.folder
  const target = folder ?? await chooseFolder()
  if (target) await setPlace(id, { folder: target })
}
/** Connect a project or the control room to another conversation, new or existing. */
export async function setPlace(id: string, place: Place): Promise<void> {
  try {
    const { sessionId, folder } = await settle(place)
    bind(id, sessionId, folder)
    await waitForSession(sessionId)
    if (ui.open === id && beside(id) === sessionId) go(sessionId)
  } catch (error) { toast(t('新建对话失败：', 'Could not start a conversation: ') + reason(error)) }
}
export function bind(id: string, sessionId: string | undefined, folder?: string): void {
  const put = <T extends { sessionId?: string; folder?: string }>(o: T): T => {
    const { sessionId: _old, ...rest } = o
    return { ...rest, ...(sessionId ? { sessionId } : {}), ...(folder ? { folder } : {}) } as T
  }
  sync.edit(d => id === CONSOLE_ID ? { ...d, console: { ...put(d.console), chat: !!sessionId } } : d.projects[id] ? { ...d, projects: { ...d.projects, [id]: put(d.projects[id]!) } } : d)
  if (ui.open === id && sessionId && session(sessionId)) go(sessionId)
}
export function showConsoleChat(on: boolean): void {
  sync.edit(d => ({ ...d, console: { ...d.console, chat: on } }))
  const sid = beside(CONSOLE_ID)
  if (on && sid && ui.open === CONSOLE_ID) go(sid)
}
export interface RemoveInfo { mode: 'delete' | 'archive' | null; folder?: { path: string; files: number; bytes: number; more: boolean; git: boolean; blocked?: 'missing' | 'protected' | 'shared' } }
/** The Host answers from its own copy, so a project added a moment ago has to be saved first. */
export const removeInfo = async (id: string): Promise<RemoveInfo> => { await sync.flush(); return api('/remove-info', { id }) }
/** Delete the conversations and folder the person ticked, then take the project out. Cannot be undone. */
export async function destroy(id: string, sessions: string[], folder: boolean): Promise<void> {
  const p = project(id); if (!p) return
  await sync.flush()
  // DSH must not keep a conversation or a shell open in what is about to go.
  if (ui.open === id) close(!sessions.includes(back ?? ''))
  setUi({ recent: ui.recent.filter(x => x !== id) })
  for (const w of Object.values(p.wins)) for (const tab of w.tabs) if (tab.kind === 'terminal' && tab.sessionId) endTerminal(tab.sessionId, tab.id)
  const { later } = await api<{ later: number }>('/remove', { id, sessions, folder })
  const item = p.name
  sync.edit((d) => { const { [id]: _gone, ...projects } = d.projects; return { ...d, projects, order: d.order.filter(x => x !== id) } })
  setUi({ dialog: null }); toast(later ? t(`已删除「${item}」。DSH 还占用着它的对话，下次启动 DSH 时会彻底删掉`, `"${item}" deleted. DSH still holds its conversation, which is erased the next time DSH starts`) : t(`已删除「${item}」`, `"${item}" deleted`))
}
export function removeItem(id: string): void {
  const before = sync.get().doc
  const item = before.projects[id] ?? before.links[id]
  if (!item) return
  if (ui.open === id) close()
  const index = before.order.indexOf(id)
  sync.edit((d) => {
    const { [id]: _p, ...projects } = d.projects; const { [id]: _l, ...links } = d.links
    return { ...d, projects, links, order: d.order.filter(x => x !== id) }
  })
  setUi({ dialog: null, recent: ui.recent.filter(x => x !== id) })
  toast(t(`已移除「${item.name}」，文件和对话都还在`, `Removed "${item.name}". Its files and conversation are kept.`), () => sync.edit((d) => {
    const order = [...d.order]; order.splice(Math.max(0, index), 0, id)
    return before.projects[id] ? { ...d, projects: { ...d.projects, [id]: before.projects[id]! }, order } : { ...d, links: { ...d.links, [id]: before.links[id]! }, order }
  }))
}
export function setHidden(id: string, hidden: boolean): void {
  const put = <T extends { hidden?: boolean }>(o: T): T => { const { hidden: _old, ...rest } = o; return (hidden ? { ...rest, hidden: true } : rest) as T }
  sync.edit(d => d.projects[id] ? { ...d, projects: { ...d.projects, [id]: put(d.projects[id]!) } } : d.links[id] ? { ...d, links: { ...d.links, [id]: put(d.links[id]!) } } : { ...d, guests: { ...d.guests, [id]: put(d.guests[id] ?? {}) } })
}
/** Add projects still sitting in this browser's 0.6 data. Existing ones are never touched. */
export function importOld(): number {
  const found = import06(readOld())
  if (!found) return 0
  const doc = sync.get().doc
  const projects = Object.fromEntries(Object.entries(found.doc.projects).filter(([id]) => !doc.projects[id]))
  const links = Object.fromEntries(Object.entries(found.doc.links).filter(([id]) => !doc.links[id]))
  const ids = found.doc.order.filter(id => projects[id] || links[id])
  if (ids.length) sync.edit(d => ({ ...d, projects: { ...d.projects, ...projects }, links: { ...d.links, ...links }, order: [...d.order, ...ids] }))
  return ids.length
}

// ── Windows ─────────────────────────────────────────────────────────────────
const edit = (pid: string, fn: (p: Project) => Project): void => sync.editProject(pid, fn)
export const patchProject = edit

export function show(pid: string, winId: string, tab: Omit<Tab, 'id'>): void {
  const p = project(pid); if (!p) return
  edit(pid, x => openTab(x, winId, tab.kind === 'web' || tab.sessionId || !p.sessionId ? tab : { ...tab, sessionId: p.sessionId }))
}
export function openFile(pid: string, winId: string, path: string): void {
  show(pid, winId, { kind: /\.html?$/i.test(path) ? 'page' : 'file', path, title: baseName(path) })
}
export function shutTab(pid: string, winId: string, tab: Tab): void {
  const before = project(pid)
  edit(pid, p => closeTab(p, winId, tab.id))
  if (tab.kind === 'terminal' && tab.sessionId) endTerminal(tab.sessionId, tab.id)
  else if (before) toast(t(`已关闭「${tab.title || baseName(tab.path ?? '')}」`, `Closed "${tab.title || baseName(tab.path ?? '')}"`), () => show(pid, winId in (project(pid)?.wins ?? {}) ? winId : windowIds(project(pid)!.tree)[0]!, tab))
}
/** Same tab, new shell. A new id is what makes DSH start another terminal. */
export function renewTerminal(pid: string, winId: string, tab: Tab): void {
  if (tab.sessionId) endTerminal(tab.sessionId, tab.id)
  const id = uid('t')
  edit(pid, p => { const w = p.wins[winId]; return w ? { ...p, wins: { ...p.wins, [winId]: { ...w, active: w.active === tab.id ? id : w.active, tabs: w.tabs.map(x => x.id === tab.id ? { ...x, id } : x) } } } : p })
}
export function shutWindow(pid: string, winId: string): void {
  const before = project(pid); if (!before) return
  const w = before.wins[winId]!
  edit(pid, p => closeWindow(p, winId))
  for (const tab of w.tabs) if (tab.kind === 'terminal' && tab.sessionId) endTerminal(tab.sessionId, tab.id)
  if (w.tabs.length || w.ask) toast(t('已关闭窗口', 'Window closed'), () => edit(pid, () => before))
}

// ── Asking for a window ─────────────────────────────────────────────────────
const mark = (n: number): string => isZh() ? `【工作台·窗口${n}】` : `[Worktable window ${n}] `

/**
 * Turn a typed request into a window. Simple ones open at once; the rest go to the project's
 * conversation, with the request recorded first so the answer can only land in this window.
 */
export async function request(pid: string, winId: string, input: string, about?: { page?: string; errors?: string[] }): Promise<boolean> {
  const text = input.trim()
  const p = project(pid)
  if (!text || !p?.wins[winId]) return false
  if (!about) {
    const intent = intentOf(text)
    if (intent.kind === 'terminal' || intent.kind === 'files') {
      if (p.sessionId) { show(pid, winId, { kind: intent.kind, title: '' }); return true }
      toast(t('先给项目连接一个对话', 'Connect a conversation to this project first')); return false
    }
    if (intent.kind === 'web') { show(pid, winId, { kind: 'web', url: intent.url, title: new URL(intent.url).host }); return true }
    if (intent.kind === 'path' && isAbs(intent.path)) { openFile(pid, winId, intent.path); return true }
  }
  const sid = p.sessionId
  if (!sid || !session(sid)) { toast(t('先给项目连接一个对话', 'Connect a conversation to this project first')); return false }
  const n = windowNumber(p, winId)
  const lines = [mark(n) + text]
  if (about?.page) lines.push(t('当前页面文件：', 'Current page file: ') + about.page)
  if (about?.errors?.length) lines.push(t('页面报错：', 'Page errors:'), ...about.errors)
  lines.push(t(`（做好后用 worktable_show 放进窗口${n}）`, `(When it is ready, show it in window ${n} with worktable_show.)`))
  if (!about && Object.keys(p.wins).length === 1) lines.push(t('（现在只有这一个窗口。如果这个需求分成几块会更好用，就用 worktable_show 的 layout 参数先排好窗口，再逐个放进去）', '(This is the only window. If the request works better in several parts, arrange the windows first with the layout parameter of worktable_show, then fill each one.)'))
  const previous = p.wins[winId]!.ask
  edit(pid, x => setAsk(x, winId, { text, sessionId: sid, at: Date.now(), n }))
  const undo = (error: string): false => {
    edit(pid, x => setAsk(x, winId, previous))
    setUi({ drafts: { ...ui.drafts, [winId]: text } })
    toast(t('没有发出去：', 'Not sent: ') + error)
    return false
  }
  if (!await sync.flush()) return undo(sync.get().error ?? t('数据没有保存成功', 'The change could not be saved'))
  try { await send(sid, lines.join('\n')) } catch (error) { return undo(reason(error)) }
  return true
}
/** The agent answered in the chat but never placed anything. */
export async function remind(pid: string, winId: string): Promise<void> {
  const ask = project(pid)?.wins[winId]?.ask
  if (!ask) return
  edit(pid, x => setAsk(x, winId, { text: ask.text, sessionId: ask.sessionId, n: ask.n, at: Date.now() }))
  try {
    await sync.flush()
    await send(ask.sessionId, mark(ask.n) + t(`窗口里还没有内容。请用 worktable_show 把结果放进窗口${ask.n}。原来的需求：${ask.text}`, `The window is still empty. Show the result in window ${ask.n} with worktable_show. The request was: ${ask.text}`))
  } catch (error) { toast(t('没有发出去：', 'Not sent: ') + reason(error)) }
}
export const missAsk = (pid: string, winId: string, at: number): void => edit(pid, (p) => { const ask = p.wins[winId]?.ask; return ask && ask.at === at && !ask.missed ? setAsk(p, winId, { ...ask, missed: true }) : p })
export const cancelAsk = (pid: string, winId: string): void => edit(pid, x => setAsk(x, winId, undefined))
