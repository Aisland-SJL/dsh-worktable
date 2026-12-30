/**
 * DSH's own terminal, file list and preview, shown inside a window. The official components are registered
 * a second time under our seat; nothing of theirs is replaced, and a component they add later follows by itself.
 */
import { Component, useEffect, useMemo, useState, type ReactNode } from 'react'
import { client } from './host'
import { t } from './i18n'

const SOURCE = 'sidebar.right.pane.tab'
export const SEAT = 'worktable.pane.tab'
const tabInfo = (_std: unknown, hook: any) => function useTabInfo() { return hook.info }
/** Declared by whichever entry of ours renders the seat. */
export const seatChildren = { [SEAT]: { kind: 'keyed', scope: 'session', inject: { hooks: { tabInfo } } } }

function mirror(ctx: any, source: string, target: string): () => void {
  const live = new Map<any, () => void>()
  const sync = (): void => {
    const now = new Set<any>(ctx.slots.entries(source))
    for (const [entry, off] of live) if (!now.has(entry)) { off(); live.delete(entry) }
    for (const entry of now) {
      if (live.has(entry)) continue
      const names = Object.keys(entry.children ?? {})
      const map: Record<string, string> = Object.fromEntries(names.map(n => [n, 'worktable:' + n]))
      const Inner = entry.component
      const Outer = names.length === 0 ? Inner : (props: any) => (
        <Inner {...props}
          renderSlot={props.renderSlot && ((n: string, a: any, b: any) => props.renderSlot(map[n] ?? n, a, b))}
          renderSlotChain={props.renderSlotChain && ((n: string, a: any, b: any) => props.renderSlotChain(map[n] ?? n, a, b))} />
      )
      const offs: (() => void)[] = []
      try {
        offs.push(ctx.slots.register({
          name: target, ...entry.options, locale: entry.locale, store: entry.store, inject: entry.inject, select: entry.select,
          children: names.length ? Object.fromEntries(names.map(n => [map[n], entry.children[n]])) : undefined,
        }, Outer))
        for (const n of names) offs.push(mirror(ctx, n, map[n]!))
      } catch (error) { console.error('[dsh-worktable] cannot reuse', source, entry.options, error) }
      live.set(entry, () => { for (const off of offs.reverse()) off() })
    }
  }
  const stop = ctx.slots.subscribe(source, sync); sync()
  return () => { stop(); for (const off of live.values()) off(); live.clear() }
}

let services: any = null
let terminals: any = null
let ready = false
const waiting = new Set<() => void>()
export function connectOfficial(ctx: any): void {
  ctx.inject(['sidebarRight', 'sidebarRightTabs', 'webTerminals'], (scope: any) => {
    services = scope; ready = true
    for (const fn of waiting) fn()
    scope.effect(() => scope.slots.inject(SEAT, () => mirror(scope, SOURCE, SEAT)), 'dsh-worktable: official tabs')
    scope.effect(() => () => { services = null; ready = false; for (const h of [...holds.values()]) h.stop(); holds.clear() }, 'dsh-worktable: official services')
  })
  // The same service has a different key on DSH 0.3 and 0.4.
  for (const key of ['remote.terminal', 'remote:terminal']) {
    ctx.inject(['remote', key], (scope: any) => { terminals = { gateway: scope.remote, remote: scope[key] ?? scope.remote.terminal } })
  }
}

// ── Terminals stay alive while their tab exists, visible or not ─────────────
const contentOf = (tabId: string): string => 'worktable://' + tabId
const holds = new Map<string, { stop(): void }>()
export function holdTerminal(sessionId: string, tabId: string): void {
  const key = sessionId + ' ' + tabId
  if (holds.has(key) || !terminals || !services) return
  const id = services.webTerminals.boundTerminal(sessionId, contentOf(tabId))
  if (!id) return
  try {
    const stream = terminals.gateway.$stream({ name: 'Worktable terminal', open: (signal: AbortSignal) => terminals.remote.retain(sessionId, id, signal), ended: () => new Error('Terminal ended') })
    holds.set(key, { stop: () => { void stream.dispose() } })
    void (async () => { try { for await (const item of stream) item.accept?.() } catch { /* the terminal ended; its own view says so */ } finally { holds.delete(key) } })()
  } catch (error) { console.warn('[dsh-worktable] terminal may be reclaimed when idle', error) }
}
export function endTerminal(sessionId: string, tabId: string): void {
  const key = sessionId + ' ' + tabId
  holds.get(key)?.stop(); holds.delete(key)
  try { services?.webTerminals.close(sessionId, tabId, contentOf(tabId)) } catch (error) { console.warn('[dsh-worktable] terminal close failed', error) }
}

// ── File addresses ──────────────────────────────────────────────────────────
const PREFIX = 'dsh-resource://file/'
const encode = (path: string): string => path.split('/').map(encodeURIComponent).join('/')
export const addressOf = (sessionId: string, path: string): string => `${PREFIX}session/${encodeURIComponent(sessionId)}/${encode(path.replace(/\\/g, '/'))}`
export function pathOfAddress(address: string): string | null {
  if (!address.startsWith(PREFIX)) return null
  try {
    const [scope, ...rest] = address.slice(PREFIX.length).split(/[?#]/)[0]!.split('/')
    const path = (scope === 'session' ? rest.slice(1) : rest).map(decodeURIComponent).join('/')
    return scope === 'session' ? path : /^[a-zA-Z]:/.test(path) || path.startsWith('/') ? path : '/' + path
  } catch { return null }
}

// ── View ────────────────────────────────────────────────────────────────────
/**
 * Keeps an error inside the part it happened in: DSH takes a plugin out of the page when one gets through.
 * With `onError` the part disappears and the caller says why; it is tried again when `reset` changes.
 */
export class Guard extends Component<{ children: ReactNode; label: string; reset?: unknown; onError?(message: string): void }, { error: string | null }> {
  state = { error: null as string | null }
  static getDerivedStateFromError(error: any): { error: string } { return { error: String(error?.message ?? error) } }
  componentDidCatch(error: unknown): void { console.error('[dsh-worktable]', this.props.label, error); this.props.onError?.(this.state.error ?? String(error)) }
  componentDidUpdate(before: { reset?: unknown }): void { if (this.state.error !== null && before.reset !== this.props.reset) this.setState({ error: null }) }
  render(): ReactNode {
    if (this.state.error !== null && this.props.onError) return null
    return this.state.error === null ? this.props.children : (
      <div className="wt-note"><p>{t('这里出错了：', 'Something went wrong: ') + this.state.error}</p>
        <button className="wt-btn" onClick={() => this.setState({ error: null })}>{t('重试', 'Try again')}</button></div>
    )
  }
}

export interface SeatProps { renderSlot: any; SessionProvider: any }
export function OfficialTab(props: { seat: SeatProps; tabId: string; kind: 'terminal' | 'files' | 'file'; sessionId: string; path?: string; title: string; onOpen(path: string): void; onRenew(shellPath?: string): void; onClose(): void }): ReactNode {
  const { tabId, sessionId, path } = props
  const kind = props.kind === 'file' ? 'text' : props.kind
  const [ref, setRef] = useState<any>(null)
  const [error, setError] = useState<string | null>(null)
  const [, poke] = useState(0)
  useEffect(() => { if (ready) return; const fn = (): void => poke(n => n + 1); waiting.add(fn); return () => { waiting.delete(fn) } }, [])
  useEffect(() => {
    let on = true; setRef(null); setError(null)
    let held: any
    try {
      held = client().sessions.retain(sessionId, { source: 'dshWorktable', facets: { conversation: true } })
      held.ready.then(() => { if (on) setRef(held) }, (e: any) => { if (on) setError(String(e?.message ?? e)) })
    } catch (e: any) { setError(String(e?.message ?? e)) }
    return () => { on = false; held?.release() }
  }, [sessionId])
  const address = kind === 'text' ? addressOf(sessionId, path!) : contentOf(tabId)
  const hookContext = useMemo(() => {
    if (!services || !ref) return null
    services.sidebarRight.tabDomain.navigate(sessionId, tabId, { address, params: undefined })
    return {
      info: {
        sidebar: { expanded: true, fullscreen: false }, panel: { id: 'worktable-' + tabId, isFloating: false },
        tab: {
          id: tabId, kind, contentId: address, title: props.title, visible: true, signal: new AbortController().signal,
          navigation: { address, params: undefined, revision: 1, openMode: 'foreground' },
          actions: {
            bindCommands: () => () => {}, close: props.onClose,
            // The official "new terminal" and "choose shell" buttons replace their own tab.
            openTab: (target: string, options?: any) => { if (target === 'terminal') props.onRenew(options?.params?.shellPath) },
            openResource: (target: string) => { const file = pathOfAddress(target); if (file) props.onOpen(file) },
          },
        },
      },
    }
  }, [ref, sessionId, tabId, address, kind])
  useEffect(() => {
    if (props.kind !== 'terminal' || !hookContext) return
    const timer = setInterval(() => { holdTerminal(sessionId, tabId); if (holds.has(sessionId + ' ' + tabId)) clearInterval(timer) }, 500)
    // A terminal does not survive a DSH restart; start a fresh one instead of showing a dead end.
    const { state } = services.webTerminals.view(sessionId, tabId, address)
    let done = false
    const check = (): void => { if (!done && state.getSnapshot().issue === 'missingTerminal') { done = true; props.onRenew() } }
    const off = state.subscribe(check); check()
    return () => { clearInterval(timer); off() }
  }, [hookContext, sessionId, tabId])

  if (error) return <div className="wt-note"><p>{t('打不开这个对话：', 'This conversation cannot be opened: ') + error}</p></div>
  const def = services?.sidebarRightTabs.get(kind)
  if (ready && !def) return <div className="wt-note"><p>{t('这个 DSH 没有提供该功能。', 'This DSH does not provide this view.')}</p></div>
  if (!hookContext || !def) return <div className="wt-note wt-muted"><i className="wt-spin" /></div>
  const { SessionProvider, renderSlot } = props.seat
  return (
    <Guard label={kind}>
      <div className="wt-official" data-kind={kind}>
        <SessionProvider session={ref}>{renderSlot(SEAT, {}, { entryKey: def.id, hookContext })}</SessionProvider>
      </div>
    </Guard>
  )
}
