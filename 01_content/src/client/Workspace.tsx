/** The split workspace. Windows are positioned from the layout tree but rendered as one flat list, so changing the layout never reloads their content. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointer, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Menu, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import {
  activateTab, applyPreset, baseName, CONSOLE_ID, intentOf, MAX_WINDOWS, moveTab, normalize, PRESETS, resizeSplit, splitWindow, swapWindows,
  windowIds, type Project, type Tab, type Tree, type Win,
} from '../shared/model'
import * as app from './app'
import { Annotate } from './Annotate'
import { Console } from './Console'
import { session, useHost } from './host'
import { Glyph } from './Glyph'
import { t } from './i18n'
import * as Icon from './icons'
import { Guard, OfficialTab, type SeatProps } from './official'
import { PageFrame, WebFrame, type Report } from './PageFrame'
import { sync, useDoc } from './sync'

export function Tip({ label, children }: { label: string; children: any }): ReactNode { return <Tooltip label={label} side="bottom" delayMs={350}>{children}</Tooltip> }
export function IconButton({ label, onClick, on, children, disabled }: { label: string; onClick(e: any): void; on?: boolean; children: ReactNode; disabled?: boolean }): ReactNode {
  return <Tip label={label}><button type="button" className="wt-ib" aria-label={label} aria-pressed={on} disabled={disabled} onClick={onClick}>{children}</button></Tip>
}

// ── Geometry ────────────────────────────────────────────────────────────────
interface Rect { x: number; y: number; w: number; h: number }
interface Bar { split: string; index: number; dir: 'row' | 'col'; rect: Rect; sizes: number[]; span: number; start: number }
export function place(tree: Tree, rect: Rect = { x: 0, y: 0, w: 1, h: 1 }, wins = new Map<string, Rect>(), bars: Bar[] = []): { wins: Map<string, Rect>; bars: Bar[] } {
  if (tree.t === 'win') { wins.set(tree.id, rect); return { wins, bars } }
  const row = tree.t === 'row'; const total = row ? rect.w : rect.h
  let at = row ? rect.x : rect.y
  tree.kids.forEach((kid, i) => {
    const size = tree.sizes[i]! * total
    if (i > 0) bars.push({ split: tree.id, index: i, dir: tree.t as 'row' | 'col', sizes: tree.sizes, span: total, start: row ? rect.x : rect.y, rect: row ? { x: at, y: rect.y, w: 0, h: rect.h } : { x: rect.x, y: at, w: rect.w, h: 0 } })
    place(kid, row ? { x: at, y: rect.y, w: size, h: rect.h } : { x: rect.x, y: at, w: rect.w, h: size }, wins, bars)
    at += size
  })
  return { wins, bars }
}
const pct = (n: number): string => (n * 100).toFixed(4) + '%'

/**
 * Starts a drag that crosses windows. Sandboxed pages live in their own process and swallow the pointer even when
 * it is captured, so they must stop taking it right now: waiting for the next render is too late for a quick flick.
 */
function grab(e: RPointer): void {
  e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId)
  const root = document.documentElement; root.dataset.wtGrab = ''
  const off = new AbortController()
  const release = (): void => { delete root.dataset.wtGrab; off.abort() }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) window.addEventListener(name, release, { capture: true, signal: off.signal })
  window.addEventListener('pointermove', (m) => { if (!m.buttons) release() }, { capture: true, signal: off.signal })
}

function Splitter({ bar, box, onSizes, onDone }: { bar: Bar; box: React.RefObject<HTMLDivElement | null>; onSizes(split: string, sizes: number[]): void; onDone(): void }): ReactNode {
  const row = bar.dir === 'row'; const drag = useRef<{ sizes: number[] } | null>(null)
  const set = (edge: number, base: number[]): void => {
    const px = row ? box.current!.clientWidth : box.current!.clientHeight
    const min = Math.min(0.45, (row ? 160 : 110) / (px * bar.span || 1))
    const before = base.slice(0, bar.index - 1).reduce((a, b) => a + b, 0); const pair = base[bar.index - 1]! + base[bar.index]!
    const lo = Math.min(min, pair / 2)
    const first = Math.min(pair - lo, Math.max(lo, edge - before))
    const sizes = [...base]; sizes[bar.index - 1] = first; sizes[bar.index] = pair - first
    onSizes(bar.split, normalize(sizes))
  }
  const move = (e: RPointer): void => {
    if (!drag.current) return
    if (!e.buttons) { end(); return }
    const r = box.current!.getBoundingClientRect()
    set((((row ? e.clientX - r.left : e.clientY - r.top) / (row ? r.width : r.height)) - bar.start) / bar.span, drag.current.sizes)
  }
  const end = (): void => { if (drag.current) { drag.current = null; onDone() } }
  const edge = bar.sizes.slice(0, bar.index).reduce((a, b) => a + b, 0)
  return <div className="wt-split" data-dir={bar.dir} role="separator" tabIndex={0} aria-orientation={row ? 'vertical' : 'horizontal'} aria-valuenow={Math.round(edge * 100)} aria-label={t('调整窗口大小', 'Resize windows')}
    style={{ left: pct(bar.rect.x), top: pct(bar.rect.y), width: row ? undefined : pct(bar.rect.w), height: row ? pct(bar.rect.h) : undefined }}
    onPointerDown={(e) => { if (e.button) return; grab(e); drag.current = { sizes: bar.sizes } }}
    onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    onDoubleClick={() => { onSizes(bar.split, bar.sizes.map(() => 1 / bar.sizes.length)); onDone() }}
    onKeyDown={(e) => {
      const step = e.key === (row ? 'ArrowRight' : 'ArrowDown') ? 0.02 : e.key === (row ? 'ArrowLeft' : 'ArrowUp') ? -0.02 : 0
      if (step) { e.preventDefault(); set(edge + step, bar.sizes); onDone() }
    }} />
}

// ── One window ──────────────────────────────────────────────────────────────
const tabName = (tab: Tab): string => tab.title || (tab.kind === 'terminal' ? t('终端', 'Terminal') : tab.kind === 'files' ? t('文件', 'Files') : baseName(tab.path ?? tab.url ?? ''))
const TabIcon = ({ kind }: { kind: Tab['kind'] }): ReactNode => kind === 'terminal' ? <Icon.Terminal size={14} /> : kind === 'files' ? <Icon.Files size={14} /> : kind === 'web' ? <Icon.Web size={14} /> : kind === 'page' ? <Icon.Page size={14} /> : <Icon.File size={14} />

/** Follows one request: working, waiting for an answer, or finished without putting anything here. */
function AskStatus({ p, w, compact }: { p: Project; w: Win; compact: boolean }): ReactNode {
  const ask = w.ask!
  const host = useHost()
  const s = host.sessions.get(ask.sessionId)
  const quiet = !!s && s.status !== 'need' && s.status !== 'busy'
  // A queued request starts a moment after the turn before it, so only a lasting silence counts.
  useEffect(() => {
    if (!quiet || ask.missed) return
    const timer = setTimeout(() => app.missAsk(p.id, w.id, ask.at), Math.max(2000, 4000 - (Date.now() - ask.at)))
    return () => clearTimeout(timer)
  }, [quiet, ask.at, ask.missed, p.id, w.id])
  const mode = !s ? 'gone' : ask.missed ? 'missed' : s.status === 'need' ? 'need' : 'busy'
  const title = {
    busy: t('AI 正在做这个窗口', 'The agent is working on this window'), need: t('AI 在等你回答，请看对话', 'The agent needs an answer in the chat'),
    missed: t('AI 已经回复，但没有放进窗口', 'The agent replied but put nothing here'), gone: t('原来的对话不在了', 'The conversation is gone'),
  }[mode]
  return (
    <div className={compact ? 'wt-askbar' : 'wt-ask'} data-mode={mode} role="status">
      {mode === 'busy' ? <i className="wt-spin" /> : <Icon.Warn size={compact ? 14 : 20} />}
      <div className="wt-askText"><strong>{title}</strong>{mode === 'need' && s?.question ? <span>{s.question}</span> : <span>{ask.text}</span>}</div>
      <div className="wt-askActs">
        {mode === 'missed' && <button type="button" className="wt-btn wt-primary" onClick={() => void app.remind(p.id, w.id)}>{t('让 AI 放进来', 'Ask again')}</button>}
        <button type="button" className="wt-btn" onClick={() => { app.setUi({ drafts: { ...app.uiState().drafts, [w.id]: ask.text } }); app.cancelAsk(p.id, w.id) }}>{mode === 'busy' ? t('不等了', 'Stop waiting') : t('改需求', 'Edit request')}</button>
      </div>
    </div>
  )
}

const EXAMPLES: [string, string][] = [
  ['左边放待办清单，右边放番茄钟', 'A to-do list on the left, a pomodoro timer on the right'],
  ['把这个文件夹里的 Markdown 做成可搜索的目录', 'A searchable index of the Markdown files here'],
  ['做一个待办看板，可以拖动卡片', 'A to-do board with draggable cards'],
]
/** What a window should be. Says what will happen before anything is sent. */
function Picker({ p, w, number }: { p: Project; w: Win; number: number }): ReactNode {
  const ui = app.useUi()
  const draft = ui.drafts[w.id]
  const [text, setText] = useState(draft ?? '')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (draft !== undefined) { setText(draft); const { [w.id]: _, ...drafts } = app.uiState().drafts; app.setUi({ drafts }); box.current?.focus() } }, [draft])
  useLayoutEffect(() => { const el = box.current; if (el) { el.style.height = 'auto'; el.style.height = Math.min(180, el.scrollHeight) + 'px' } }, [text])
  const intent = useMemo(() => intentOf(text), [text])
  const go = async (value = text): Promise<void> => {
    if (!value.trim() || busy) return
    setBusy(true)
    try { if (await app.request(p.id, w.id, value)) setText('') } finally { setBusy(false) }
  }
  const action = intent.kind === 'terminal' ? t('打开终端', 'Open terminal') : intent.kind === 'files' ? t('打开文件列表', 'Open files') : intent.kind === 'web' ? t('打开网页', 'Open page') : intent.kind === 'path' ? t('打开文件', 'Open file') : t('交给 AI', 'Ask the agent')
  const quick = (kind: 'terminal' | 'files'): void => { if (p.sessionId) app.show(p.id, w.id, { kind, title: '' }); else app.toast(t('先给项目连接一个对话', 'Connect a conversation to this project first')) }
  return (
    <div className="wt-pick"><div className="wt-pickIn">
      <h3>{Object.keys(p.wins).length === 1 ? t('你想在这里做什么？', 'What do you want to work on here?') : t(`窗口 ${number} 用来做什么？`, `What should window ${number} be?`)}</h3>
      <div className="wt-compose">
        <textarea ref={box} rows={2} value={text} disabled={busy} aria-label={t('窗口需求', 'Window request')}
          placeholder={Object.keys(p.wins).length === 1 ? t('说出你想要的，AI 会做出来并排好窗口。也可以粘贴网址或文件路径', 'Describe it and the agent builds and arranges it. A web address or file path works too') : t('说出你想要的，或粘贴网址、文件路径', 'Describe it, or paste a web address or file path')}
          onChange={e => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go() } }} />
        <button type="button" className="wt-btn wt-primary" disabled={!text.trim() || busy} onClick={() => void go()}>{busy ? <i className="wt-spin" /> : null}{action}</button>
      </div>
      <div className="wt-quick">
        <button type="button" onClick={() => quick('terminal')}><Icon.Terminal />{t('终端', 'Terminal')}</button>
        <button type="button" onClick={() => quick('files')}><Icon.Files />{t('文件', 'Files')}</button>
        <button type="button" onClick={() => { setText('https://'); box.current?.focus() }}><Icon.Web />{t('网页', 'Website')}</button>
      </div>
      {!text && <ul className="wt-examples">{EXAMPLES.map(([zh, en]) => <li key={en}><button type="button" onClick={() => { setText(t(zh, en)); box.current?.focus() }}>{t(zh, en)}</button></li>)}</ul>}
    </div></div>
  )
}

/** Tools for a page: address or file name, reload, change it in words, and what went wrong. */
function PageTools({ p, w, tab, report, onReload }: { p: Project; w: Win; tab: Tab; report: Report | null; onReload(): void }): ReactNode {
  const [change, setChange] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [addr, setAddr] = useState(tab.url ?? '')
  useEffect(() => setAddr(tab.url ?? ''), [tab.url])
  const bad = report && (report.errors.length > 0 || report.empty)
  if (tab.kind === 'web') return (
    <form className="wt-tools" onSubmit={(e) => {
      e.preventDefault()
      const i = intentOf(addr)
      if (i.kind !== 'web') { app.toast(t('这不是有效的网址', 'That is not a web address')); return }
      app.patchProject(p.id, x => ({ ...x, wins: { ...x.wins, [w.id]: { ...x.wins[w.id]!, tabs: x.wins[w.id]!.tabs.map(y => y.id === tab.id ? { ...y, url: i.url, title: new URL(i.url).host } : y) } } }))
    }}>
      <IconButton label={t('重新加载', 'Reload')} onClick={onReload}><Icon.Reload size={14} /></IconButton>
      <input value={addr} onChange={e => setAddr(e.target.value)} aria-label={t('网址', 'Address')} spellCheck={false} />
      <IconButton label={t('在浏览器中打开（有些网站不允许嵌入）', 'Open in the browser (some sites refuse to be embedded)')} onClick={() => window.open(tab.url, '_blank', 'noopener')}><Icon.Expand size={14} /></IconButton>
    </form>
  )
  return (<>
    <div className="wt-tools">
      <IconButton label={t('重新加载', 'Reload')} onClick={onReload}><Icon.Reload size={14} /></IconButton>
      <span className="wt-toolPath" title={tab.path}>{baseName(tab.path!)}</span>
      {bad && <button type="button" className="wt-badge" onClick={() => setMore(!more)}><Icon.Warn size={12} />{report.empty && !report.errors.length ? t('页面是空白的', 'Blank page') : t(`${report.errors.length} 个错误`, `${report.errors.length} error(s)`)}</button>}
      <button type="button" className="wt-btn wt-small" onClick={() => setChange(change === null ? '' : null)}><Icon.Pen size={13} />{t('改一改', 'Change it')}</button>
    </div>
    {change !== null && (
      <form className="wt-change" onSubmit={(e) => { e.preventDefault(); void app.request(p.id, w.id, change, { page: tab.path! }).then(ok => { if (ok) setChange(null) }) }}>
        <input autoFocus value={change} onChange={e => setChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setChange(null) }} placeholder={t('想怎么改？例如：字大一点，按钮放右边', 'What should change?')} />
        <button type="submit" className="wt-btn wt-primary wt-small" disabled={!change.trim()}>{t('交给 AI', 'Ask the agent')}</button>
      </form>
    )}
    {bad && more && (
      <div className="wt-errors">
        <ul>{(report.errors.length ? report.errors : [t('页面加载后没有任何内容。', 'Nothing appeared after the page loaded.')]).map((e, i) => <li key={i}>{e}</li>)}</ul>
        <button type="button" className="wt-btn wt-primary wt-small" onClick={() => { setMore(false); void app.request(p.id, w.id, t('修复这个页面的问题', 'Fix the problems on this page'), { page: tab.path!, errors: report.errors.length ? report.errors : [t('页面是空白的', 'The page is blank')] }) }}>{t('让 AI 修复', 'Ask the agent to fix it')}</button>
      </div>
    )}
  </>)
}

function TabBody({ p, w, tab, shown, seat }: { p: Project; w: Win; tab: Tab; shown: boolean; seat: SeatProps }): ReactNode {
  const [reload, setReload] = useState(0)
  const [report, setReport] = useState<Report | null>(null)
  // Pages stay loaded behind other tabs; official views are cheap to bring back and need a real size.
  const page = tab.kind === 'page' || tab.kind === 'web'
  const [seen, setSeen] = useState(shown)
  useEffect(() => { if (shown) setSeen(true) }, [shown])
  if (!shown && (!page || !seen)) return null
  const sid = tab.sessionId ?? p.sessionId
  return (
    <div className="wt-body" hidden={!shown}>
      {page ? <>
        <PageTools p={p} w={w} tab={tab} report={report} onReload={() => setReload(n => n + 1)} />
        <div className="wt-stage">{tab.kind === 'page' ? <PageFrame tab={tab} reload={reload} onReport={setReport} /> : <WebFrame tab={tab} reload={reload} />}</div>
      </> : sid ? <OfficialTab seat={seat} tabId={tab.id} kind={tab.kind as any} sessionId={sid} path={tab.path} title={tabName(tab)}
        onOpen={path => app.openFile(p.id, w.id, path)} onRenew={() => app.renewTerminal(p.id, w.id, tab)} onClose={() => app.shutTab(p.id, w.id, tab)} />
        : <div className="wt-note"><p>{t('先给项目连接一个对话。', 'Connect a conversation to this project first.')}</p></div>}
    </div>
  )
}

type Zone = 'center' | 'left' | 'right' | 'top' | 'bottom'
function DropLayer({ p, w }: { p: Project; w: Win }): ReactNode {
  const [zone, setZone] = useState<Zone | null>(null)
  const full = windowIds(p.tree).length >= MAX_WINDOWS
  const find = (e: React.DragEvent): Zone => {
    const r = e.currentTarget.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width; const y = (e.clientY - r.top) / r.height
    const near = Math.min(x, 1 - x, y, 1 - y)
    return full || near > 0.25 ? 'center' : near === x ? 'left' : near === 1 - x ? 'right' : near === y ? 'top' : 'bottom'
  }
  return <div className="wt-drop" data-zone={zone ?? undefined} onDragOver={(e) => { e.preventDefault(); setZone(find(e)) }} onDragLeave={() => setZone(null)}
    onDrop={(e) => {
      e.preventDefault(); const drag = app.uiState().drag; const z = find(e); app.setUi({ drag: null }); setZone(null)
      if (!drag) return
      app.patchProject(p.id, (x) => {
        if (z === 'center') return drag.win === w.id ? x : moveTab(x, drag.win, drag.tab, w.id)
        const made = splitWindow(x, w.id, z === 'left' || z === 'right' ? 'row' : 'col', z === 'left' || z === 'top')
        return made ? moveTab(made.project, drag.win, drag.tab, made.win.id) : x
      })
    }}><i /></div>
}

function Window({ p, w, number, rect, shown, seat, solo }: { p: Project; w: Win; number: number; rect: Rect; shown: boolean; seat: SeatProps; solo: boolean }): ReactNode {
  const [menu, setMenu] = useState(false)
  const ui = app.useUi()
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { const el = list.current?.querySelector<HTMLElement>('[data-on]'); if (el && list.current) list.current.scrollLeft = Math.min(el.offsetLeft, Math.max(list.current.scrollLeft, el.offsetLeft + el.offsetWidth - list.current.clientWidth)) }, [w.active, w.tabs.length, rect.w, shown])
  const pick = (id: string | null): void => app.patchProject(p.id, x => activateTab(x, w.id, id))
  const others = windowIds(p.tree).filter(id => id !== w.id)
  const split = (dir: 'row' | 'col'): void => { const made = splitWindow(p, w.id, dir); if (made) app.patchProject(p.id, () => made.project); else app.toast(t(`最多 ${MAX_WINDOWS} 个窗口`, `Up to ${MAX_WINDOWS} windows`)) }
  return (
    <section className="wt-win" data-win={w.id} data-number={number} aria-label={t(`窗口 ${number}`, `Window ${number}`)} style={{ left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) }}>
      <div className="wt-card">
        <header className="wt-tabs">
          <span className="wt-num" title={t(`窗口 ${number}`, `Window ${number}`)}>{number}</span>
          <div className="wt-tabList" role="tablist" ref={list}>
            {w.tabs.map(tab => (
              <div key={tab.id} className="wt-tab" data-on={tab.id === w.active || undefined} draggable title={tab.path ?? tab.url ?? tabName(tab)}
                onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', tabName(tab)); setTimeout(() => app.setUi({ drag: { win: w.id, tab: tab.id } })) }}
                onDragEnd={() => app.setUi({ drag: null })}
                onAuxClick={(e) => { if (e.button === 1) app.shutTab(p.id, w.id, tab) }}>
                <button type="button" role="tab" aria-selected={tab.id === w.active} onClick={() => pick(tab.id)}><TabIcon kind={tab.kind} /><span>{tabName(tab)}</span></button>
                <button type="button" className="wt-tabX" aria-label={t('关闭', 'Close') + ' ' + tabName(tab)} onClick={() => app.shutTab(p.id, w.id, tab)}><Icon.Close size={12} /></button>
              </div>
            ))}
          </div>
          {w.tabs.length > 0 && <IconButton label={t('新标签页', 'New tab')} on={w.active === null} onClick={() => pick(w.active === null ? w.tabs[w.tabs.length - 1]!.id : null)}><Icon.Plus size={14} /></IconButton>}
          <Menu open={menu} onClose={() => setMenu(false)} portal align="end" anchor={<button type="button" className="wt-ib" aria-label={t('窗口操作', 'Window actions')} aria-haspopup="menu" onClick={() => setMenu(!menu)}><Icon.More size={14} /></button>}
            items={[
              { id: 'row', label: t('在右侧加一个窗口', 'Add a window on the right'), icon: <Icon.SplitRight /> },
              { id: 'col', label: t('在下方加一个窗口', 'Add a window below'), icon: <Icon.SplitDown /> },
              ...(others.length ? [{ id: 'swap', label: t('和另一个窗口互换', 'Swap with'), icon: <Icon.Swap />, submenu: others.map(id => ({ id: 'swap:' + id, label: t('窗口 ', 'Window ') + (windowIds(p.tree).indexOf(id) + 1) })) }] : []),
              { type: 'separator' as const, id: 's' },
              { id: 'close', label: solo ? t('清空窗口', 'Clear window') : t('关闭窗口', 'Close window'), icon: <Icon.Close />, danger: true },
            ]}
            onSelect={(id: string) => {
              setMenu(false)
              if (id === 'row' || id === 'col') split(id)
              else if (id === 'close') app.shutWindow(p.id, w.id)
              else if (id.startsWith('swap:')) app.patchProject(p.id, x => swapWindows(x, w.id, id.slice(5)))
            }} />
        </header>
        {w.ask && w.active !== null && <AskStatus p={p} w={w} compact />}
        <Guard label="window">
          {w.tabs.map(tab => <TabBody key={tab.id} p={p} w={w} tab={tab} shown={shown && tab.id === w.active} seat={seat} />)}
          {w.active === null && (w.ask ? <AskStatus p={p} w={w} compact={false} /> : <Picker p={p} w={w} number={number} />)}
        </Guard>
        {ui.drag && <DropLayer p={p} w={w} />}
      </div>
    </section>
  )
}

// ── Project ─────────────────────────────────────────────────────────────────
const Thumb = ({ rows }: { rows: number[] }): ReactNode => <span className="wt-thumb" aria-hidden>{rows.map((n, i) => <i key={i}>{Array.from({ length: n }, (_, j) => <b key={j} />)}</i>)}</span>
export function PresetGrid({ value, onPick }: { value?: string; onPick(id: string): void }): ReactNode {
  return <div className="wt-presets">{PRESETS.map((x) => {
    const n = x.rows.reduce((a, b) => a + b, 0)
    return <button key={x.id} type="button" aria-pressed={value === x.id} aria-label={t(`${n} 个窗口，每行 ${x.rows.join(' + ')}`, `${n} windows, rows of ${x.rows.join(' + ')}`)} onClick={() => onPick(x.id)}><Thumb rows={x.rows} /></button>
  })}</div>
}

function ProjectView({ p, shown, seat }: { p: Project; shown: boolean; seat: SeatProps }): ReactNode {
  const box = useRef<HTMLDivElement>(null)
  const ui = app.useUi()
  const host = useHost()
  const [live, setLive] = useState<{ split: string; sizes: number[] } | null>(null)
  const liveRef = useRef(live); liveRef.current = live
  const [presets, setPresets] = useState(false)
  const tree = live ? resizeSplit(p.tree, live.split, live.sizes) : p.tree
  const { wins, bars } = useMemo(() => place(tree), [tree])
  const ids = windowIds(p.tree)
  const lost = host.ready && !session(p.sessionId)
  return (
    <div className="wt-project" hidden={!shown}>
      <header className="wt-bar">
        <button type="button" className="wt-title" onClick={() => app.setUi({ dialog: { kind: 'edit', id: p.id } })} title={t('项目设置', 'Project settings')}><Glyph icon={p.icon} size={17} /><strong>{p.name}</strong></button>
        <span className="wt-gap" />
        <Menu open={presets} onClose={() => setPresets(false)} portal align="end" anchor={<button type="button" className="wt-ib" aria-label={t('布局', 'Layout')} title={t('布局', 'Layout')} aria-haspopup="menu" onClick={() => setPresets(!presets)}><Icon.Layout /></button>}>
          <PresetGrid onPick={(id) => { setPresets(false); const before = p; app.patchProject(p.id, x => applyPreset(x, id)); app.toast(t('布局已更换', 'Layout changed'), () => app.patchProject(p.id, () => before)) }} />
        </Menu>
        <IconButton label={t('标注', 'Annotate')} on={ui.annotating} onClick={() => app.setUi({ annotating: !ui.annotating })}><Icon.Mark /></IconButton>
        {!lost && <IconButton label={t('对话换到另一边', 'Move the chat to the other side')} disabled={ui.chatHidden} onClick={() => app.patchProject(p.id, x => ({ ...x, chatSide: x.chatSide === 'left' ? 'right' : 'left' }))}><Icon.Swap /></IconButton>}
        {!lost && <IconButton label={ui.chatHidden ? t('显示对话', 'Show chat') : t('隐藏对话', 'Hide chat')} on={!ui.chatHidden} onClick={() => app.setUi({ chatHidden: !ui.chatHidden })}><Icon.Chat /></IconButton>}
        <IconButton label={t('关闭项目', 'Close project')} onClick={() => app.close()}><Icon.Close /></IconButton>
      </header>
      {lost && (
        <div className="wt-banner" role="alert"><Icon.Warn size={14} /><span>{p.sessionId ? t('这个项目的对话不在了，窗口和文件都还在。', 'This project\'s conversation is gone. Its windows and files are kept.') : t('这个项目还没有连接对话。', 'This project has no conversation yet.')}</span>
          <button type="button" className="wt-btn wt-small wt-primary" onClick={() => void app.newConversation(p.id)}>{t('新建对话', 'New conversation')}</button>
          <button type="button" className="wt-btn wt-small" onClick={() => app.setUi({ dialog: { kind: 'bind', id: p.id } })}>{t('选择已有对话', 'Choose one')}</button></div>
      )}
      <div className="wt-grid" ref={box}>
        {ids.map((id, i) => <Window key={id} p={p} w={p.wins[id]!} number={i + 1} rect={wins.get(id)!} shown={shown} seat={seat} solo={ids.length === 1} />)}
        {bars.map(bar => <Splitter key={bar.split + bar.index} bar={bar} box={box} onSizes={(split, sizes) => { const next = { split, sizes }; liveRef.current = next; setLive(next) }}
          onDone={() => { const v = liveRef.current; if (v) app.patchProject(p.id, x => ({ ...x, tree: resizeSplit(x.tree, v.split, v.sizes) })); setLive(null) }} />)}
        {shown && ui.annotating && <Annotate p={p} />}
      </div>
    </div>
  )
}

// ── Placement beside the chat ───────────────────────────────────────────────
const findColumn = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-slot="main"]')?.parentElement?.parentElement ?? null
const MIN_CHAT = 300; const MIN_WORK = 320

/** DSH keeps drawing its chat; we only reserve room beside it with one attribute and one variable. */
export function Workspace(seat: SeatProps): ReactNode {
  const ui = app.useUi(); const doc = useDoc(); const host = useHost()
  const [column, setColumn] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(0)
  const [dragW, setDragW] = useState<number | null>(null)
  const open = ui.open; const shown = open !== null && host.panel === null
  useLayoutEffect(() => { if (shown && !column?.isConnected) setColumn(findColumn()) })
  useEffect(() => {
    if (!column) return
    const watch = new ResizeObserver(() => setWidth(column.clientWidth)); watch.observe(column)
    return () => watch.disconnect()
  }, [column])
  const isConsole = open === CONSOLE_ID
  const place = isConsole ? doc.console : open ? doc.projects[open] : undefined
  const chat = shown && !!session(place?.sessionId) && (isConsole ? doc.console.chat === true && host.current === place?.sessionId : !ui.chatHidden) && width >= MIN_CHAT + MIN_WORK
  const chatW = Math.round(Math.min(Math.max(dragW ?? place?.chatW ?? 420, MIN_CHAT), Math.max(MIN_CHAT, width - MIN_WORK)))
  const side = place?.chatSide ?? 'right'
  useLayoutEffect(() => {
    if (!column || !shown) return
    column.setAttribute('data-worktable', chat ? side : 'full')
    column.style.setProperty('--wt-chat', chatW + 'px')
    return () => { column.removeAttribute('data-worktable'); column.style.removeProperty('--wt-chat') }
  }, [column, shown, chat, side, chatW])
  useEffect(() => {
    if (!shown) return
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape' && app.uiState().annotating) app.setUi({ annotating: false }) }
    const click = (e: MouseEvent): void => app.sidebarClick(e.target as Element | null)
    addEventListener('keydown', key); document.addEventListener('click', click, true)
    return () => { removeEventListener('keydown', key); document.removeEventListener('click', click, true) }
  }, [shown])
  if (!column || !ui.recent.length) return null
  const setChatW = (n: number): void => { if (isConsole) sync.edit(d => ({ ...d, console: { ...d.console, chatW: n } })); else if (open) app.patchProject(open, p => ({ ...p, chatW: n })) }
  const at = (e: RPointer): number => { const r = column.getBoundingClientRect(); return Math.round(Math.min(Math.max(side === 'right' ? r.right - e.clientX : e.clientX - r.left, MIN_CHAT), r.width - MIN_WORK)) }
  return createPortal(
    <div className="wt-root wt-space" data-side={side} hidden={!shown}>
      {ui.recent.filter(id => id !== CONSOLE_ID && doc.projects[id]).sort().map(id => <Guard key={id} label="project" reset={shown && id === open} onError={(m) => { app.close(); app.toast(t('这个项目没有打开：', 'This project did not open: ') + m) }}><ProjectView p={doc.projects[id]!} shown={shown && id === open} seat={seat} /></Guard>)}
      {isConsole && shown && <Guard label="control room"><Console /></Guard>}
      {chat && <div className="wt-chatEdge" role="separator" aria-orientation="vertical" aria-label={t('调整对话宽度', 'Resize the chat')} data-on={dragW !== null || undefined}
        onPointerDown={(e) => { if (e.button) return; grab(e); setDragW(chatW) }}
        onPointerMove={(e) => { if (dragW !== null) setDragW(e.buttons ? at(e) : null) }}
        onPointerUp={(e) => { if (dragW !== null) { setChatW(at(e)); setDragW(null) } }} onPointerCancel={() => setDragW(null)} onLostPointerCapture={() => setDragW(null)}
        onDoubleClick={() => setChatW(420)} />}
    </div>, column)
}
