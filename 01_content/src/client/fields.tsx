/** The two rows of a project form: name with icon, and where it works. Every choice opens in a small panel above the form. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { baseName, isAbs, joinPath, parentDir, samePath } from '../shared/model'
import { COLORS, Glyph, ICON_DEFAULT, iconOf, iconText } from './Glyph'
import { GLYPHS } from './glyphs'
import { folderName, listFolders, pickFolder, session, useHost, type Listing, type WorkspaceInfo } from './host'
import { t } from './i18n'
import * as Icon from './icons'
import { api } from './sync'

const said = (e: any): string => String(e?.message ?? e)

/** A panel over the dialog, so opening it never moves or resizes anything below. */
function Pop({ anchor, wide, label, onClose, children }: { anchor: RefObject<HTMLElement | null>; wide?: boolean; label: string; onClose(): void; children: ReactNode }): ReactNode {
  const box = useRef<HTMLDivElement>(null); const [at, setAt] = useState<{ left: number; top?: number; bottom?: number; width?: number; maxHeight: number } | null>(null)
  const close = useRef(onClose); close.current = onClose
  useLayoutEffect(() => {
    const place = (): void => {
      const r = anchor.current?.getBoundingClientRect(); if (!r) return
      const below = innerHeight - r.bottom - 18; const above = r.top - 18; const down = below >= 330 || below >= above
      setAt({ left: r.left, ...(down ? { top: r.bottom + 6 } : { bottom: innerHeight - r.top + 6 }), ...(wide ? { width: r.width } : {}), maxHeight: Math.min(400, down ? below : above) })
    }
    place(); addEventListener('resize', place); return () => removeEventListener('resize', place)
  }, [])
  useEffect(() => { if (at) box.current?.querySelector<HTMLElement>('input')?.focus({ preventScroll: true }) }, [!at])
  useEffect(() => {
    const back = (): void => { close.current(); anchor.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true }) }
    const out = (e: PointerEvent): void => { const el = e.target as Node; if (!box.current?.contains(el) && !anchor.current?.contains(el)) close.current() }
    // Before the dialog hears it: Escape closes only this panel.
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopImmediatePropagation(); back() } }
    addEventListener('pointerdown', out, true); addEventListener('keydown', key, true)
    return () => { removeEventListener('pointerdown', out, true); removeEventListener('keydown', key, true) }
  }, [])
  return createPortal(<div ref={box} className="wt-root wt-popup" data-menu-popup="" role="dialog" aria-label={label} style={at ?? { visibility: 'hidden' }}>{children}</div>, document.body)
}

function IconPanel({ value, onPick }: { value: string; onPick(v: string): void }): ReactNode {
  const [q, setQ] = useState(''); const now = iconOf(value); const name = now.name ?? ICON_DEFAULT
  const words = q.trim().toLowerCase()
  const found = useMemo(() => Object.keys(GLYPHS).filter(k => !words || k.includes(words) || GLYPHS[k]![0].toLowerCase().includes(words)), [words])
  return <>
    <label className="wt-find2"><Icon.Search size={14} /><input value={q} onChange={e => setQ(e.target.value)} placeholder={t('搜索图标', 'Search icons')} aria-label={t('搜索图标', 'Search icons')} /></label>
    <div className="wt-glyphs" role="radiogroup" aria-label={t('图标', 'Icon')} style={{ color: now.color ? COLORS[now.color] : undefined }}>
      {found.map(k => <button key={k} type="button" role="radio" aria-checked={k === now.name} aria-label={k} title={k} onClick={() => onPick(iconText(k, now.color))}><Glyph icon={k} size={18} /></button>)}
      {!found.length && <p className="wt-muted">{t('没有找到', 'Nothing found')}</p>}</div>
    <div className="wt-colors" role="radiogroup" aria-label={t('颜色', 'Colour')}>
      <button type="button" role="radio" aria-checked={!now.color} aria-label={t('不上色', 'No colour')} title={t('不上色', 'No colour')} data-none="" onClick={() => onPick(iconText(name))} />
      {Object.entries(COLORS).map(([k, c]) => <button key={k} type="button" role="radio" aria-checked={now.color === k} aria-label={k} title={k} style={{ background: c }} onClick={() => onPick(iconText(name, k))} />)}</div>
  </>
}

export function NameField({ name, icon, placeholder, onName, onIcon }: { name: string; icon: string; placeholder?: string; onName(v: string): void; onIcon(v: string): void }): ReactNode {
  const row = useRef<HTMLDivElement>(null); const [open, setOpen] = useState(false)
  return (
    <div className="wt-field"><span>{t('名称', 'Name')}</span>
      <div className="wt-box" ref={row}>
        <button type="button" className="wt-chip" aria-label={t('选择图标', 'Choose an icon')} title={t('选择图标', 'Choose an icon')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}><Glyph icon={icon} size={18} /></button>
        <input data-modal-autofocus="" value={name} onChange={e => onName(e.target.value)} placeholder={placeholder} aria-label={t('名称', 'Name')} /></div>
      {open && <Pop anchor={row} label={t('选择图标', 'Choose an icon')} onClose={() => setOpen(false)}><IconPanel value={icon} onPick={onIcon} /></Pop>}
    </div>
  )
}

/** Where a project works: a new conversation in a folder, or one that is already there. */
export type Place = { folder: string; workspaceId?: string } | { sessionId: string }

/** More folders than this are folded, so the conversations below stay in sight. */
const FEW = 6

export function PlacePanel({ value, folder, onPick }: { value?: Place; folder?: string; onPick(place: Place): void }): ReactNode {
  const host = useHost(); const [q, setQ] = useState(''); const [all, setAll] = useState(false); const [browse, setBrowse] = useState(false)
  const typed = q.trim(); const path = isAbs(typed) ? typed : ''
  const chosen = value && 'sessionId' in value ? value.sessionId : undefined; const here = value && 'folder' in value ? value.folder : folder
  const rows = useMemo(() => [...host.sessions.values()].filter(s => !s.child && (!s.blank && !host.archived.has(s.id) || s.id === chosen) && (s.title + ' ' + (s.cwd ? folderName(s.cwd) : '')).toLowerCase().includes(typed.toLowerCase()))
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 80), [host.sessions, host.archived, host.workspaces, typed, chosen])
  // The same folders, names and order as in the DSH sidebar, plus the current one when it is not among them.
  const listed = host.workspaces.some(w => samePath(w.path, here)) || !here ? host.workspaces : [{ id: '', name: baseName(here), path: here }, ...host.workspaces]
  const found = typed ? listed.filter(w => (w.name + ' ' + baseName(w.path)).toLowerCase().includes(typed.toLowerCase())) : listed
  const wanted = value && 'folder' in value ? value.workspaceId ?? listed.find(w => samePath(w.path, value.folder))?.id : undefined
  const shown = all || typed || found.length <= FEW + 1 ? found : found.filter((w, i) => i < FEW || w.id === wanted)
  const pickSpace = (w: WorkspaceInfo): void => onPick({ folder: w.path, ...(w.id ? { workspaceId: w.id } : {}) })
  const choose = (): void => void pickFolder().then((p) => { if (p === undefined) setBrowse(true); else if (p) onPick({ folder: p }) }, () => setBrowse(true))
  if (browse) return <FolderBrowser start={here || undefined} onDone={(p) => { setBrowse(false); if (p) onPick({ folder: p }) }} />
  const inFolder = (w: WorkspaceInfo, on: boolean): ReactNode => <button key={w.id} type="button" className="wt-opt wt-in" aria-pressed={on} title={w.path} onClick={() => pickSpace(w)}><Icon.Files /><b>{w.name}</b><small>{parentDir(w.path)}</small>{on && <Icon.Check size={14} />}</button>
  return <>
    <label className="wt-find2"><Icon.Search size={14} /><input value={q} onChange={e => setQ(e.target.value)} placeholder={t('搜索，或粘贴文件夹路径', 'Search, or paste a folder path')} aria-label={t('搜索', 'Search')} spellCheck={false}
      onKeyDown={(e) => { if (e.key !== 'Enter' || e.nativeEvent.isComposing) return; e.preventDefault(); if (path) onPick({ folder: path }); else if (typed && found[0]) pickSpace(found[0]); else if (typed && rows[0]) onPick({ sessionId: rows[0].id }) }} /></label>
    <div className="wt-opts">
      {(!typed || path || found.length > 0) && <><p>{t('新对话', 'New conversation')}</p>
        {path ? inFolder({ id: '', name: baseName(path), path }, false) : <>{shown.map(w => inFolder(w, !!value && 'folder' in value && w.id === wanted))}
          {shown.length < found.length && <button type="button" className="wt-opt" onClick={() => setAll(true)}><Icon.More /><b>{t(`显示全部 ${found.length} 个文件夹`, `Show all ${found.length} folders`)}</b></button>}
          {!typed && <button type="button" className="wt-opt" onClick={choose}><Icon.Plus /><b>{listed.length ? t('选择其他文件夹…', 'Choose another folder…') : t('选择文件夹…', 'Choose a folder…')}</b></button>}</>}</>}
      {!path && (rows.length > 0 || !typed || !found.length) && <><p>{t('已有对话', 'Existing conversations')}</p>
        {rows.map(s => <button key={s.id} type="button" className="wt-opt wt-old" aria-pressed={s.id === chosen} title={s.cwd} onClick={() => onPick({ sessionId: s.id })}><Icon.Chat /><b>{s.title || t('未命名对话', 'Untitled')}</b><small>{s.cwd ? folderName(s.cwd) : ''}</small>{s.id === chosen && <Icon.Check size={14} />}</button>)}
        {!rows.length && <p className="wt-muted">{typed ? t('没有找到', 'Nothing found') : t('还没有对话', 'No conversations yet')}</p>}</>}
    </div>
  </>
}

export function PlaceField({ value, onPick }: { value?: Place; onPick(place: Place): void }): ReactNode {
  useHost(); const row = useRef<HTMLDivElement>(null); const [open, setOpen] = useState(false)
  const old = value && 'sessionId' in value ? value.sessionId : undefined; const s = session(old); const dir = value && 'folder' in value ? value.folder : ''
  return (
    <div className="wt-field"><span>{t('在哪里工作', 'Works in')}</span>
      <div ref={row}><button type="button" className="wt-box" aria-haspopup="dialog" aria-expanded={open} title={dir || s?.cwd} onClick={() => setOpen(!open)}>
        <i className="wt-chip">{old ? <Icon.Chat size={17} /> : <Icon.Files size={17} />}</i>
        {old ? <b>{s ? s.title || t('未命名对话', 'Untitled') : t('没有连接', 'Not connected')}</b> : dir ? <b>{folderName(dir, value && 'folder' in value ? value.workspaceId : undefined)}</b> : <b data-empty="">{t('选择文件夹或对话', 'Choose a folder or conversation')}</b>}
        {(old ? s : dir) && <small>{old ? t('已有对话', 'Existing conversation') : t('新对话', 'New conversation')}</small>}
        <span className="wt-down"><Icon.Up size={14} /></span></button></div>
      {open && <Pop anchor={row} wide label={t('在哪里工作', 'Works in')} onClose={() => setOpen(false)}><PlacePanel value={value} folder={s?.cwd} onPick={(p) => { setOpen(false); onPick(p) }} /></Pop>}
    </div>
  )
}

export function FolderBrowser({ start, onDone }: { start?: string; onDone(path: string | null): void }): ReactNode {
  const [list, setList] = useState<Listing | null>(null); const [error, setError] = useState(''); const [hidden, setHidden] = useState(false); const [name, setName] = useState<string | null>(null)
  const turn = useRef(0)
  const go = async (path?: string): Promise<void> => {
    const mine = ++turn.current; setError('')
    try { const next = await listFolders(path); if (mine === turn.current) setList(next) } catch (e) { if (mine !== turn.current) return; if (!list && path) { void go(); return } setError(said(e)) }
  }
  useEffect(() => { void go(start) }, [])
  const create = async (): Promise<void> => {
    if (!list || !name?.trim()) return
    try { const r = await api('/folder', { path: joinPath(list.path, name.trim()) }); setName(null); await go(r.path) } catch (e) { setError(said(e)) }
  }
  return (
    <div className="wt-browse">
      <div className="wt-crumbs">{list?.crumbs.map(c => <button key={c.path} type="button" onClick={() => void go(c.path)}>{c.name || c.path}</button>)}</div>
      <div className="wt-dirs">{list ? list.entries.filter(e => hidden || !e.hidden).map(e => <button key={e.path} type="button" onClick={() => void go(e.path)}><Icon.Files size={14} />{e.name}</button>) : <i className="wt-spin" />}
        {list && !list.entries.some(e => hidden || !e.hidden) && <p className="wt-muted">{t('这里没有子文件夹', 'No folders here')}</p>}</div>
      {error && <p className="wt-err" role="alert">{error}</p>}
      {name !== null && <div className="wt-folder"><input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder={t('新文件夹名称', 'New folder name')} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void create() } }} /><button type="button" className="wt-btn" onClick={() => void create()}>{t('创建', 'Create')}</button></div>}
      <div className="wt-foot"><button type="button" className="wt-btn wt-small" onClick={() => setName(name === null ? '' : null)}>{t('新建文件夹', 'New folder')}</button>
        <label className="wt-switchRow">{t('显示隐藏的', 'Show hidden')}<Switch checked={hidden} label={t('显示隐藏的', 'Show hidden')} onChange={setHidden} /></label><span className="wt-gap" />
        <button type="button" className="wt-btn" onClick={() => onDone(null)}>{t('取消', 'Cancel')}</button>
        <button type="button" className="wt-btn wt-primary" disabled={!list} onClick={() => onDone(list!.path)}>{t('用这个文件夹', 'Use this folder')}</button></div>
    </div>
  )
}
