/** The Worktable section at the foot of DSH's sidebar, and its compact form on the narrow rail. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Menu, Toast, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { Guard } from './official'
import { Glyph } from './Glyph'
import { CONSOLE_ID, type Link, type Project } from '../shared/model'
import { importLayout } from '../shared/import06'
import * as app from './app'
import { Dialogs } from './dialogs'
import { client, useHost, type Status } from './host'
import { t } from './i18n'
import * as Icon from './icons'
import { sync, useSync } from './sync'

export const GUEST_SEAT = 'sidebar.worktable.project'
const FOLD = 'dsh.worktable.folded'
type Item = { id: string; name: string; icon: string; hidden?: boolean; usedAt?: number } & ({ project: Project } | { link: Link })

/** Hollow: no conversation. Solid: connected. Blue breathing: working. Amber: needs the person. Green: a finished turn not looked at yet. */
function Dot({ sid }: { sid?: string }): ReactNode {
  const host = useHost(); const s = sid ? host.sessions.get(sid) : undefined
  const state: Status | 'none' = s ? s.status : 'none'
  const label = { none: t('没有连接对话', 'No conversation'), idle: t('空闲', 'Idle'), busy: t('进行中', 'Working'), need: t('等你决定', 'Needs you'), done: t('本轮已结束', 'Turn finished') }[state]
  return <i className="wt-dot" data-state={state} role="img" aria-label={label} title={label} />
}

function Row({ item, on, onDone, drag }: { item: Item; on: boolean; onDone?(): void; drag: { from: string | null; set(id: string | null): void; drop(to: string): void } }): ReactNode {
  const [menu, setMenu] = useState(false); const [over, setOver] = useState(false)
  const p = 'project' in item ? item.project : null
  const act = (): void => { if (p) app.toggle(p.id); else if ('link' in item) { window.open(item.link.href, '_blank', 'noopener'); sync.edit(d => d.links[item.id] ? { ...d, links: { ...d.links, [item.id]: { ...d.links[item.id]!, usedAt: Date.now() } } } : d) } onDone?.() }
  const move = (by: number): void => sync.edit((d) => { const i = d.order.indexOf(item.id); const j = i + by; if (i < 0 || j < 0 || j >= d.order.length) return d; const order = [...d.order]; order.splice(i, 1); order.splice(j, 0, item.id); return { ...d, order, sort: 'manual' } })
  return (
    <div className="wt-row" data-on={on || undefined} data-over={over || undefined} draggable
      onContextMenu={(e) => { e.preventDefault(); setMenu(true) }} onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', item.name); drag.set(item.id) }}
      onDragEnd={() => { drag.set(null); setOver(false) }} onDragOver={(e) => { if (drag.from && drag.from !== item.id) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); drag.drop(item.id) }}>
      <button type="button" className="wt-rowMain" onClick={act} aria-current={on || undefined}><span className="wt-rowIcon"><Glyph icon={item.icon} /></span><span className="wt-rowName">{item.name}</span>{p ? <Dot sid={p.sessionId} /> : <Icon.Expand size={11} />}</button>
      <Menu open={menu} onClose={() => setMenu(false)} portal align="end" anchor={<button type="button" className="wt-ib wt-rowMore" aria-label={t('更多', 'More') + ' ' + item.name} aria-haspopup="menu" onClick={() => setMenu(!menu)}><Icon.More size={14} /></button>}
        items={[
          { id: 'edit', label: t('设置', 'Settings'), icon: <Icon.Pen /> }, ...(p ? [{ id: 'bind', label: t('更换对话', 'Change conversation'), icon: <Icon.Chat /> }] : []),
          { id: 'up', label: t('上移', 'Move up'), icon: <Icon.Up /> }, { id: 'down', label: t('下移', 'Move down'), icon: <span style={{ rotate: '180deg', display: 'flex' }}><Icon.Up /></span> },
          { id: 'hide', label: t('隐藏', 'Hide'), icon: <Icon.EyeOff /> }, { type: 'separator' as const, id: 's' }, { id: 'delete', label: p ? t('删除…', 'Delete…') : t('移除', 'Remove'), icon: <Icon.Trash />, danger: true },
        ]}
        onSelect={(id: string) => {
          setMenu(false)
          if (id === 'edit') app.setUi({ dialog: p ? { kind: 'edit', id: item.id } : { kind: 'link', id: item.id } })
          else if (id === 'bind' || id === 'delete') app.setUi({ dialog: { kind: id, id: item.id } })
          else if (id === 'up' || id === 'down') move(id === 'up' ? -1 : 1)
          else if (id === 'hide') { app.setHidden(item.id, true); app.toast(t(`已隐藏「${item.name}」`, `"${item.name}" hidden`), () => app.setHidden(item.id, false)) }
        }} />
    </div>
  )
}

function List({ query, onDone, renderSlot }: { query: string; onDone?(): void; renderSlot: any }): ReactNode {
  const { doc } = useSync(); const ui = app.useUi(); const host = useHost()
  const [from, setFrom] = useState<string | null>(null); const [guests, setGuests] = useState(0)
  useEffect(() => { const slots = client().slots; const count = (): void => setGuests((slots.entries(GUEST_SEAT) ?? []).length); count(); return slots.subscribe(GUEST_SEAT, count) }, [])
  const items = useMemo(() => {
    const all: Item[] = doc.order.flatMap((id): Item[] => doc.projects[id] ? [{ ...pick(doc.projects[id]!), project: doc.projects[id]! }] : doc.links[id] ? [{ ...pick(doc.links[id]!), link: doc.links[id]! }] : [])
    const shown = all.filter(x => !x.hidden && x.name.toLowerCase().includes(query.trim().toLowerCase()))
    return doc.sort === 'recent' ? [...shown].sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0)) : shown
  }, [doc.order, doc.projects, doc.links, doc.sort, query])
  const drag = { from, set: setFrom, drop: (to: string): void => { if (from) sync.edit((d) => { const order = d.order.filter(x => x !== from); order.splice(order.indexOf(to) + (d.order.indexOf(from) < d.order.indexOf(to) ? 1 : 0), 0, from); return { ...d, order, sort: 'manual' } }); setFrom(null) } }
  const visible = host.panel === null ? ui.open : null
  const owner = useMemo(() => ({
    query, wide: true, order: doc.order, managing: false,
    hidden: Object.entries(doc.guests).filter(([, g]) => g.hidden || g.removed).map(([id]) => id),
    nameOverrides: Object.fromEntries(Object.entries(doc.guests).filter(([, g]) => g.name).map(([id, g]) => [id, g.name])),
    iconOverrides: Object.fromEntries(Object.entries(doc.guests).filter(([, g]) => g.icon).map(([id, g]) => [id, g.icon])),
    activeSplitId: visible, reportMeta: () => {},
    reportUsed: (id: string) => { if (typeof id === 'string' && id) sync.edit(d => d.projects[id] ? d : { ...d, guests: { ...d.guests, [id]: { ...d.guests[id], usedAt: Date.now() } } }) },
    /** Cards written for 0.6 describe a layout; it becomes an ordinary project the first time. */
    openSplit: (spec: any) => {
      if (!spec || typeof spec.id !== 'string') return
      if (!sync.get().doc.projects[spec.id]) {
        const p = importLayout(spec, {}, {}); if (!p) return
        sync.edit(d => ({ ...d, projects: { ...d.projects, [p.id]: { ...p, hidden: true } }, order: [...d.order, p.id] }))
      }
      app.toggle(spec.id)
    },
  }), [query, doc.order, doc.guests, visible])
  return (
    <div className="wt-list">
      {!query && <button type="button" className="wt-room" data-on={visible === CONSOLE_ID || undefined} onClick={() => { app.toggle(CONSOLE_ID); onDone?.() }}><Icon.Bench size={15} /><span>{t('控制室', 'Control room')}</span><Waiting /></button>}
      {items.map(item => <Row key={item.id} item={item} on={visible === item.id} onDone={onDone} drag={drag} />)}
      {guests > 0 && <div className="wt-guests">{renderSlot(GUEST_SEAT, owner)}</div>}
      {!items.length && (query ? <p className="wt-muted wt-none">{t('没有匹配的项目', 'No matching projects')}</p> : !guests && <button type="button" className="wt-first" onClick={() => { app.setUi({ dialog: { kind: 'add' } }); onDone?.() }}><Icon.Plus size={15} />{t('添加第一个项目', 'Add your first project')}</button>)}
    </div>
  )
}
const pick = ({ id, name, icon, hidden, usedAt }: Project | Link): { id: string; name: string; icon: string; hidden?: boolean; usedAt?: number } => ({ id, name, icon, ...(hidden ? { hidden } : {}), ...(usedAt ? { usedAt } : {}) })
function useWaiting(): number {
  const { doc } = useSync(); const host = useHost()
  return Object.values(doc.projects).filter(p => !p.hidden && p.sessionId && host.sessions.get(p.sessionId)?.status === 'need').length
}
function Waiting(): ReactNode { const n = useWaiting(); return n ? <b className="wt-count" title={t(`${n} 个项目在等你`, `${n} waiting for you`)}>{n}</b> : null }

function Problem(): ReactNode {
  const s = useSync()
  if (s.notice) return <div className="wt-problem" role="status"><p>{s.notice}</p><button type="button" className="wt-btn wt-small" onClick={() => sync.dismissNotice()}>{t('知道了', 'OK')}</button></div>
  if (!s.error) return null
  return <div className="wt-problem" role="alert"><p>{s.ready ? t('没有保存成功，正在重试：', 'Not saved, trying again: ') : t('工作台没有加载：', 'The Worktable did not load: ')}{s.error}</p>
    {!s.ready && /0\.6 project list/.test(s.error) && <button type="button" className="wt-btn wt-small" onClick={() => void sync.startEmpty().catch(e => app.toast(String(e?.message ?? e)))}>{t('从空的开始（旧数据保留）', 'Start empty (old data is kept)')}</button>}</div>
}

export function Drawer(props: { wide: boolean; renderSlot: any }): ReactNode { return <Guard label="sidebar"><Sidebar {...props} /></Guard> }
function Sidebar({ wide, renderSlot }: { wide: boolean; renderSlot: any }): ReactNode {
  const ui = app.useUi(); useHost()
  const s = useSync(); const waiting = useWaiting()
  const [folded, setFolded] = useState(() => { try { return localStorage.getItem(FOLD) === '1' } catch { return false } })
  const [query, setQuery] = useState<string | null>(null); const [pop, setPop] = useState<{ left: number; bottom: number } | null>(null)
  const rail = useRef<HTMLButtonElement>(null); const sheet = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!pop) return
    const out = (e: PointerEvent): void => { const el = e.target as Element; if (!sheet.current?.contains(el) && !rail.current?.contains(el) && !el.closest?.('[role="menu"],[role="dialog"]')) setPop(null) }
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') setPop(null) }
    addEventListener('pointerdown', out, true); addEventListener('keydown', key); return () => { removeEventListener('pointerdown', out, true); removeEventListener('keydown', key) }
  }, [pop])
  useEffect(() => { if (wide) setPop(null) }, [wide])
  const fold = (): void => { setFolded(!folded); try { localStorage.setItem(FOLD, folded ? '0' : '1') } catch { /* only remembers the fold */ } }
  const many = Object.keys(s.doc.projects).length + Object.keys(s.doc.links).length > 8
  const head = (
    <div className="wt-head">
      <button type="button" className="wt-headMain" aria-expanded={!folded} onClick={wide ? fold : undefined}><strong>{t('工作台', 'Worktable')}</strong>{wide && <span className="wt-caret" data-folded={folded || undefined}><Icon.Up size={12} /></span>}{folded && wide && <Waiting />}</button>
      {many && <button type="button" className="wt-ib" aria-label={t('搜索项目', 'Search projects')} title={t('搜索项目', 'Search projects')} onClick={() => { setQuery(query === null ? '' : null); if (folded) fold() }}><Icon.Search size={14} /></button>}
      <button type="button" className="wt-ib" aria-label={t('工作台设置', 'Worktable settings')} title={t('工作台设置', 'Worktable settings')} onClick={() => { setPop(null); app.setUi({ dialog: { kind: 'settings' } }) }}><Icon.Gear size={14} /></button>
      <button type="button" className="wt-ib" aria-label={t('新建项目', 'New project')} title={t('新建项目', 'New project')} onClick={() => { setPop(null); app.setUi({ dialog: { kind: 'add' } }) }}><Icon.Plus size={14} /></button>
    </div>
  )
  const body = <><Problem />{query !== null && <input className="wt-find" autoFocus value={query} onChange={e => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setQuery(null) }} placeholder={t('搜索项目', 'Search projects')} aria-label={t('搜索项目', 'Search projects')} />}
    {s.ready ? <Guard label="list"><List query={query ?? ''} renderSlot={renderSlot} onDone={wide ? undefined : () => setPop(null)} /></Guard> : !s.error && <p className="wt-muted wt-none"><i className="wt-spin" /></p>}</>
  return (<>
    {wide ? <section className="wt-root wt-drawer" aria-label={t('工作台', 'Worktable')}>{head}{!folded && body}</section> : (
      <div className="wt-root wt-rail"><Tooltip label={t('工作台', 'Worktable')} side="right"><button ref={rail} type="button" className="wt-ib wt-railBtn" aria-label={t('工作台', 'Worktable')} aria-expanded={!!pop} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPop(pop ? null : { left: r.right + 10, bottom: Math.max(8, innerHeight - r.bottom) }) }}><Icon.Bench size={18} />{waiting > 0 && <b className="wt-count">{waiting}</b>}</button></Tooltip>
        {pop && createPortal(<div ref={sheet} className="wt-root wt-pop" style={pop}>{head}{body}</div>, document.body)}</div>
    )}
    {createPortal(<div className="wt-root wt-layer"><Dialogs />
      {ui.toast && <Toast key={ui.toast.id} text={ui.toast.text} holdMs={ui.toast.undo ? 7000 : 4000} actions={ui.toast.undo ? [{ label: t('撤销', 'Undo'), onClick: () => { ui.toast?.undo?.(); app.setUi({ toast: null }) } }] : []} onDone={() => app.setUi({ toast: null })} />}</div>, document.body)}
  </>)
}
