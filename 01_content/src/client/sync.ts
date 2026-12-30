/** Browser copy of the Worktable document: edits apply at once, are saved as small changes, and follow other tabs and agents. */
import { useSyncExternalStore } from 'react'
import { emptyDoc, type Doc, type Project } from '../shared/model'
import { applyPatches, diff, type Patch } from '../shared/patch'
import { import06, OLD_KEYS, type OldData } from '../shared/import06'

const API = '/api/worktable'
export async function api<T = any>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(API + path, body === undefined ? { signal, cache: 'no-store' } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw Object.assign(new Error(data?.error || `HTTP ${res.status}`), { status: res.status })
  return data
}

export interface SyncState {
  doc: Doc
  ready: boolean
  /** Loading or saving failed; shown until it works again. */
  error: string | null
  /** The Host recovered from a damaged file; shown once. */
  notice: string | null
  version: string
  home: string
  sep: string
}

export function readOld(): OldData {
  const out: OldData = {}
  for (const key of OLD_KEYS) { const v = localStorage.getItem(key); if (v !== null) out[key] = v }
  return out
}

class Sync {
  private state: SyncState = { doc: emptyDoc(), ready: false, error: null, notice: null, version: '', home: '', sep: '/' }
  private readonly listeners = new Set<() => void>()
  private queue: Patch[] = []
  private inflight: Patch[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private stopped = true
  private poll: AbortController | undefined
  private failures = 0
  /** Highest revision known to contain our own saved edits; older answers are ignored. */
  private saved = 0

  get = (): SyncState => this.state
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  private set(next: Partial<SyncState>): void { this.state = { ...this.state, ...next }; for (const fn of [...this.listeners]) fn() }

  start(): () => void {
    this.stopped = false
    const wake = (): void => {
      if (document.hidden) { this.poll?.abort(); void this.flush() } else if (!this.poll) void this.run()
    }
    const leave = (): void => { void this.flush(true) }
    document.addEventListener('visibilitychange', wake)
    addEventListener('pagehide', leave)
    void this.run()
    return () => {
      this.stopped = true; this.poll?.abort(); clearTimeout(this.timer)
      document.removeEventListener('visibilitychange', wake); removeEventListener('pagehide', leave)
    }
  }

  /** One long request at a time, and none while the window is hidden. */
  private async run(): Promise<void> {
    let wait = 0
    while (!this.stopped && !document.hidden) {
      const poll = this.poll = new AbortController()
      try {
        const data = await api('/state' + (this.state.ready ? '?since=' + this.state.doc.rev : ''), undefined, poll.signal)
        if (data.doc === null) await this.firstRun()
        else if (data.doc) this.accept(data)
        else if (this.state.error && !this.queue.length && !this.inflight.length) this.set({ error: null })
        wait = 0
      } catch (error: any) {
        if (poll.signal.aborted) break
        this.set({ error: String(error?.message ?? error) })
        wait = Math.min(15_000, wait ? wait * 2 : 1000)
      }
      if (wait) await new Promise(r => setTimeout(r, wait))
    }
    this.poll = undefined
    if (!this.stopped && !document.hidden) void this.run()
  }

  private accept(data: any): void {
    let doc: Doc = data.doc
    if (this.state.ready && doc.rev < this.saved) return
    const pending = [...this.inflight, ...this.queue]
    if (pending.length) doc = { ...applyPatches(doc, pending), rev: doc.rev }
    this.set({ doc, ready: true, error: pending.length ? this.state.error : null, notice: data.problem ?? this.state.notice, version: data.version, home: data.home, sep: data.sep })
  }

  private async firstRun(): Promise<void> {
    // Throws when old data exists but is unreadable: then nothing is created and the reason is shown.
    const found = import06(readOld())
    this.accept(await api('/state', { init: found?.doc ?? null }))
  }
  /** Start over deliberately, after the person has read why the old data could not be used. */
  async startEmpty(): Promise<void> { this.accept(await api('/state', { init: null })) }

  dismissNotice(): void { this.set({ notice: null }) }

  edit(change: (doc: Doc) => Doc): void {
    if (!this.state.ready) return
    const before = this.state.doc; const after = change(before)
    const patches = diff(before, after)
    if (!patches.length) return
    this.queue.push(...patches)
    this.set({ doc: after })
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), 150)
  }
  editProject(id: string, change: (p: Project) => Project): void {
    this.edit(d => d.projects[id] ? { ...d, projects: { ...d.projects, [id]: change(d.projects[id]!) } } : d)
  }

  /** Resolves once everything edited so far is on disk. */
  async flush(leaving = false): Promise<boolean> {
    clearTimeout(this.timer)
    if (leaving) {
      const patches = [...this.queue]
      if (patches.length) navigator.sendBeacon?.(API + '/state', new Blob([JSON.stringify({ patches })], { type: 'application/json' }))
      return true
    }
    while (this.inflight.length) await new Promise(r => setTimeout(r, 20))
    if (!this.queue.length) return true
    this.inflight = this.queue; this.queue = []
    try {
      this.saved = (await api('/state', { patches: this.inflight })).rev
      this.inflight = []; this.failures = 0
      return true
    } catch (error: any) {
      this.queue = [...this.inflight, ...this.queue]; this.inflight = []
      this.set({ error: String(error?.message ?? error) })
      if (error?.status === 400 || error?.status === 413) { this.queue = []; return false }
      this.timer = setTimeout(() => void this.flush(), Math.min(30_000, 1000 * 2 ** this.failures++))
      return false
    }
  }
}
export const sync = new Sync()
export const useSync = (): SyncState => useSyncExternalStore(sync.subscribe, sync.get)
export const useDoc = (): Doc => useSync().doc
