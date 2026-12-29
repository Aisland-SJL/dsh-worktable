import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Modal, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { Guard } from './official'
import { baseName, CONSOLE_ID, ICONS, isAbs, joinPath, uid, type Project } from '../shared/model'
import * as app from './app'
import { UpdatePanel } from './Console'
import { listFolders, pickFolder, session, useHost, type Listing } from './host'
import { t } from './i18n'
import * as Icon from './icons'
import { api, sync, useDoc } from './sync'
import { PresetGrid } from './Workspace'

const shut = (): void => app.setUi({ dialog: null })
const said = (e: any): string => String(e?.message ?? e)

function IconPick({ value, onPick }: { value: string; onPick(v: string): void }): ReactNode {
  return <div className="wt-icons" role="radiogroup" aria-label={t('图标', 'Icon')}>
    {ICONS.map(x => <button key={x} type="button" role="radio" aria-checked={x === value} onClick={() => onPick(x)}>{x}</button>)}
    <input value={ICONS.includes(value) ? '' : value} maxLength={8} placeholder={t('自定义', 'Custom')} aria-label={t('自定义图标', 'Custom icon')} onChange={(e) => { if (e.target.value.trim()) onPick(e.target.value.trim()) }} />
  </div>
}

function FolderField({ value, onChange }: { value: string; onChange(v: string): void }): ReactNode {
  const [open, setOpen] = useState(false)
  if (open) return <FolderBrowser start={value || undefined} onDone={(p) => { setOpen(false); if (p) onChange(p) }} />
  return <div className="wt-folder"><input value={value} onChange={e => onChange(e.target.value)} placeholder={t('文件夹的完整路径', 'Full folder path')} aria-label={t('文件夹', 'Folder')} spellCheck={false} />
    <button type="button" className="wt-btn" onClick={() => void pickFolder().then((p) => { if (p === undefined) setOpen(true); else if (p) onChange(p) }, () => setOpen(true))}>{t('选择…', 'Choose…')}</button></div>
}
function FolderBrowser({ start, onDone }: { start?: string; onDone(path: string | null): void }): ReactNode {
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

function SessionList({ folder, value, onPick }: { folder?: string; value?: string; onPick(id: string): void }): ReactNode {
  const host = useHost(); const [q, setQ] = useState('')
  const rows = useMemo(() => [...host.sessions.values()].filter(s => !s.child && (!s.blank || s.id === value) && (s.title + ' ' + (s.cwd ?? '')).toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(b.cwd === folder) - Number(a.cwd === folder) || b.updatedAt - a.updatedAt).slice(0, 80), [host.sessions, q, folder, value])
  return <><input type="search" className="wt-search" placeholder={t('搜索对话', 'Search conversations')} aria-label={t('搜索对话', 'Search conversations')} value={q} onChange={e => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
    <div className="wt-sessions">{rows.map(s => <button key={s.id} type="button" aria-pressed={s.id === value} onClick={() => onPick(s.id)}><span>{s.title || t('未命名对话', 'Untitled')}</span><small>{s.cwd}</small></button>)}
      {!rows.length && <p className="wt-muted">{t('没有找到对话', 'No conversations found')}</p>}</div></>
}

function AddDialog(): ReactNode {
  const host = useHost()
  const [name, setName] = useState(''); const [icon, setIcon] = useState(ICONS[0]!); const [preset, setPreset] = useState('2')
  const [folder, setFolder] = useState(() => (host.current && host.sessions.get(host.current)?.cwd) || ''); const [sid, setSid] = useState<string>()
  const [mode, setMode] = useState<'new' | 'old'>('new'); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault(); setError('')
    const dir = mode === 'old' ? session(sid)?.cwd ?? folder : folder.trim()
    if (mode === 'new' && !isAbs(dir)) { setError(t('请选择一个文件夹', 'Choose a folder')); return }
    if (mode === 'old' && !sid) { setError(t('请选择一个对话', 'Choose a conversation')); return }
    setBusy(true)
    try { await app.addProject({ name: name.trim() || baseName(dir) || t('新项目', 'New project'), icon, folder: dir, preset, ...(mode === 'old' ? { sessionId: sid! } : {}) }) } catch (x) { setError(said(x)); setBusy(false) }
  }
  return (
    <Modal open onClose={shut} title={t('添加项目', 'Add project')} closeLabel={t('关闭', 'Close')} contentClassName="wt-root wt-modal">
      <form onSubmit={e => void submit(e)}>
        <label className="wt-field"><span>{t('名称', 'Name')}</span><input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder={folder ? baseName(folder) : t('不填就用文件夹名', 'Defaults to the folder name')} /></label>
        <div className="wt-field"><span>{t('图标', 'Icon')}</span><IconPick value={icon} onPick={setIcon} /></div>
        <div className="wt-field"><span>{t('窗口', 'Windows')}</span><PresetGrid value={preset} onPick={setPreset} /></div>
        <div className="wt-field"><span>{t('对话', 'Conversation')}</span>
          <div className="wt-seg"><button type="button" aria-pressed={mode === 'new'} onClick={() => setMode('new')}>{t('在文件夹里新建', 'New, in a folder')}</button><button type="button" aria-pressed={mode === 'old'} onClick={() => setMode('old')}>{t('用已有的', 'Use an existing one')}</button></div>
          {mode === 'new' ? <FolderField value={folder} onChange={setFolder} /> : <SessionList value={sid} onPick={setSid} />}</div>
        {error && <p className="wt-err" role="alert">{error}</p>}
        <div className="wt-foot"><button type="button" className="wt-btn" onClick={() => app.setUi({ dialog: { kind: 'link' } })}>{t('改为添加网址', 'Add a link instead')}</button><span className="wt-gap" />
          <button type="button" className="wt-btn" onClick={shut}>{t('取消', 'Cancel')}</button><button type="submit" className="wt-btn wt-primary" disabled={busy}>{busy ? <i className="wt-spin" /> : null}{t('添加', 'Add')}</button></div>
      </form>
    </Modal>
  )
}

function EditDialog({ p }: { p: Project }): ReactNode {
  const [name, setName] = useState(p.name); const [icon, setIcon] = useState(p.icon)
  return (
    <Modal open onClose={shut} title={t('项目设置', 'Project settings')} closeLabel={t('关闭', 'Close')} contentClassName="wt-root wt-modal">
      <form onSubmit={(e) => { e.preventDefault(); app.patchProject(p.id, x => ({ ...x, name: name.trim() || x.name, icon })); shut() }}>
        <label className="wt-field"><span>{t('名称', 'Name')}</span><input autoFocus value={name} onChange={e => setName(e.target.value)} /></label>
        <div className="wt-field"><span>{t('图标', 'Icon')}</span><IconPick value={icon} onPick={setIcon} /></div>
        <div className="wt-field"><span>{t('对话', 'Conversation')}</span><div className="wt-line"><b>{session(p.sessionId)?.title || t('没有连接', 'Not connected')}</b><button type="button" className="wt-btn wt-small" onClick={() => app.setUi({ dialog: { kind: 'bind', id: p.id } })}>{t('更换', 'Change')}</button></div></div>
        {p.folder && <div className="wt-field"><span>{t('文件夹', 'Folder')}</span><div className="wt-line wt-path">{p.folder}</div></div>}
        <div className="wt-foot"><button type="button" className="wt-btn wt-danger" onClick={() => app.setUi({ dialog: { kind: 'delete', id: p.id } })}>{t('删除项目', 'Delete project')}</button><span className="wt-gap" />
          <button type="button" className="wt-btn" onClick={shut}>{t('取消', 'Cancel')}</button><button type="submit" className="wt-btn wt-primary">{t('保存', 'Save')}</button></div>
      </form>
    </Modal>
  )
}

function BindDialog({ id }: { id: string }): ReactNode {
  const doc = useDoc(); const place = id === CONSOLE_ID ? doc.console : doc.projects[id]
  return (
    <Modal open onClose={shut} title={id === CONSOLE_ID ? t('控制室的对话', 'Control room chat') : t('选择对话', 'Choose a conversation')} closeLabel={t('关闭', 'Close')} contentClassName="wt-root wt-modal">
      <SessionList folder={place?.folder} value={place?.sessionId} onPick={(sid) => { app.bind(id, sid, session(sid)?.cwd); shut() }} />
      <div className="wt-foot"><button type="button" className="wt-btn" onClick={() => { shut(); void app.newConversation(id) }}>{t('新建对话', 'New conversation')}</button>
        {place?.sessionId && <button type="button" className="wt-btn" onClick={() => { app.bind(id, undefined); shut() }}>{t('断开', 'Disconnect')}</button>}</div>
    </Modal>
  )
}

function LinkDialog({ id }: { id?: string }): ReactNode {
  const old = id ? sync.get().doc.links[id] : undefined
  const [href, setHref] = useState(old?.href ?? 'https://'); const [name, setName] = useState(old?.name ?? ''); const [icon, setIcon] = useState(old?.icon ?? '🔗'); const [error, setError] = useState('')
  return (
    <Modal open onClose={shut} title={t('网址快捷方式', 'Link')} closeLabel={t('关闭', 'Close')} contentClassName="wt-root wt-modal">
      <form onSubmit={(e) => {
        e.preventDefault(); let url: URL
        try { url = new URL(href.trim()); if (!/^https?:$/.test(url.protocol)) throw 0 } catch { setError(t('请填写以 http 或 https 开头的网址', 'Enter an http or https address')); return }
        const key = id ?? uid('l')
        sync.edit(d => ({ ...d, links: { ...d.links, [key]: { ...d.links[key], id: key, href: url.href, name: name.trim() || url.host, icon } }, order: d.order.includes(key) ? d.order : [...d.order, key] })); shut()
      }}>
        <label className="wt-field"><span>{t('网址', 'Address')}</span><input autoFocus value={href} onChange={e => setHref(e.target.value)} spellCheck={false} /></label>
        <label className="wt-field"><span>{t('名称', 'Name')}</span><input value={name} onChange={e => setName(e.target.value)} /></label>
        <div className="wt-field"><span>{t('图标', 'Icon')}</span><IconPick value={icon} onPick={setIcon} /></div>
        {error && <p className="wt-err" role="alert">{error}</p>}
        <div className="wt-foot"><span className="wt-gap" /><button type="button" className="wt-btn" onClick={shut}>{t('取消', 'Cancel')}</button><button type="submit" className="wt-btn wt-primary">{t('保存', 'Save')}</button></div>
      </form>
    </Modal>
  )
}

function SettingsDialog(): ReactNode {
  const doc = useDoc()
  const hidden = [...Object.values(doc.projects), ...Object.values(doc.links)].filter(x => x.hidden)
  const guests = Object.entries(doc.guests).filter(([, g]) => g.hidden || g.removed)
  return (
    <Modal open onClose={shut} title={t('工作台设置', 'Worktable settings')} closeLabel={t('关闭', 'Close')} contentClassName="wt-root wt-modal">
      <div className="wt-field"><span>{t('排序', 'Order')}</span><div className="wt-seg"><button type="button" aria-pressed={doc.sort === 'manual'} onClick={() => sync.edit(d => ({ ...d, sort: 'manual' }))}>{t('手动', 'Manual')}</button><button type="button" aria-pressed={doc.sort === 'recent'} onClick={() => sync.edit(d => ({ ...d, sort: 'recent' }))}>{t('最近使用', 'Recently used')}</button></div></div>
      {(hidden.length > 0 || guests.length > 0) && <div className="wt-field"><span>{t('已隐藏', 'Hidden')}</span><div className="wt-hidden">
        {hidden.map(x => <button key={x.id} type="button" className="wt-btn wt-small" onClick={() => app.setHidden(x.id, false)}>{x.icon} {x.name} · {t('恢复', 'Show')}</button>)}
        {guests.map(([id, g]) => <button key={id} type="button" className="wt-btn wt-small" onClick={() => sync.edit((d) => { const { hidden: _h, removed: _r, ...rest } = d.guests[id]!; return { ...d, guests: { ...d.guests, [id]: rest } } })}>{g.icon} {g.name ?? id} · {t('恢复', 'Show')}</button>)}</div></div>}
      <div className="wt-field"><span>{t('数据', 'Data')}</span><p className="wt-muted">{t('项目保存在 DSH 数据文件夹的 worktable 里，每天备份一次，保留 14 份。', 'Projects are stored in the worktable folder of your DSH data, with a daily backup kept 14 times.')}</p>
        <div><button type="button" className="wt-btn wt-small" onClick={() => { try { const n = app.importOld(); app.toast(n ? t(`搬过来 ${n} 个项目`, `${n} imported`) : t('这个浏览器里没有需要搬的旧项目', 'No older projects in this browser')) } catch (e) { app.toast(said(e)) } }}>{t('从 0.6 再搬一次', 'Import from 0.6 again')}</button></div></div>
      <div className="wt-field"><span>{t('更新', 'Updates')}</span><UpdatePanel /></div>
    </Modal>
  )
}

const size = (n: number): string => n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(1) + ' GB'
/** Says exactly what goes and what stays before anything is deleted. */
function DeleteDialog({ p }: { p: Project }): ReactNode {
  const host = useHost(); const doc = useDoc()
  const [info, setInfo] = useState<app.RemoveInfo | null>(null); const [chat, setChat] = useState(true); const [files, setFiles] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  useEffect(() => { void app.removeInfo(p.id).then(setInfo, e => setError(said(e))) }, [p.id])
  const own = session(p.sessionId)
  const inUse = new Set([...Object.values(doc.projects).filter(x => x.id !== p.id).map(x => x.sessionId), doc.console.sessionId])
  const same = (a?: string, b?: string): boolean => !!a && !!b && a.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase() === b.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase()
  const shared = !!p.sessionId && inUse.has(p.sessionId)
  const rest = [...host.sessions.values()].filter(s => !s.child && s.id !== p.sessionId && !inUse.has(s.id) && same(s.cwd, p.folder))
  const others = rest.filter(s => !s.blank); const folder = info?.folder; const canChat = !!own && !shared && !!info?.mode
  const withChat = canChat && (chat || files); const forever = info?.mode === 'delete'
  const go = async (): Promise<void> => {
    if (!withChat && !files) { app.removeItem(p.id); return }
    setBusy(true); setError('')
    // Unused empty conversations of the same folder are not worth a question.
    const ids = [...(withChat ? [own!.id] : []), ...(files && info?.mode ? others.map(s => s.id) : []), ...(info?.mode && folder?.blocked !== 'missing' && (files || !others.length) ? rest.filter(s => s.blank).map(s => s.id) : [])]
    try { await app.destroy(p.id, ids, files) } catch (e) { setError(said(e)); setBusy(false) }
  }
  const blocked = folder?.blocked === 'missing' ? t('文件夹已经不在了', 'The folder is already gone') : folder?.blocked === 'shared' ? t('其他项目或工作区也在用它，所以不能在这里删除', 'Another project or workspace uses it, so it cannot be deleted here') : folder?.blocked ? t('这是系统或 DSH 的文件夹，不能在这里删除', 'This is a system or DSH folder and cannot be deleted here') : ''
  return (
    <Modal open onClose={busy ? () => {} : shut} title={t(`删除「${p.name}」`, `Delete "${p.name}"`)} closeLabel={t('关闭', 'Close')} contentClassName="wt-root wt-modal">
      <div className="wt-del">
        {own && <label data-off={!canChat || files || undefined}><input type="checkbox" checked={withChat} disabled={!canChat || files || busy} onChange={e => setChat(e.target.checked)} />
          <span><b>{t('删除它的对话', 'Delete its conversation')}</b><small>{own.title || t('未命名对话', 'Untitled')}{shared ? t('。其他项目也在用，会保留', '. Another project uses it, so it is kept') : info && !info.mode ? t('。这个版本的 DSH 不支持', '. Not supported by this DSH version') : ''}</small></span></label>}
        {folder && <label data-off={!!blocked || undefined}><input type="checkbox" checked={files} disabled={!!blocked || busy} onChange={e => setFiles(e.target.checked)} />
          <span><b>{t('删除文件夹和里面的所有文件', 'Delete the folder and everything in it')}</b><small className="wt-path">{folder.path}</small>
            <small>{blocked || t(`${folder.more ? '超过 ' : ''}${folder.files} 个文件，${size(folder.bytes)}`, `${folder.more ? 'More than ' : ''}${folder.files} files, ${size(folder.bytes)}`) + (folder.git ? t('，包含一个 Git 仓库', ', includes a Git repository') : '')}</small>
            {files && others.length > 0 && <small className="wt-err">{t(`这个文件夹里的另外 ${others.length} 个对话也会删除：`, `${others.length} more conversations of this folder go too: `)}{others.slice(0, 3).map(s => s.title || t('未命名对话', 'Untitled')).join(t('、', ', '))}{others.length > 3 ? '…' : ''}</small>}</span></label>}
        {!info && !error && <i className="wt-spin" />}
        <p className="wt-muted">{!withChat && !files ? t('只从工作台移除，对话和文件都保留。', 'Only takes it off the Worktable. The conversation and files stay.')
          : files && withChat && forever ? t('文件和对话都会永久删除，不能恢复。', 'The files and the conversation are deleted for good.')
          : [files ? t('文件会永久删除，不能恢复。', 'Files are deleted for good.') : '', withChat ? forever ? t('对话会永久删除，不能恢复。', 'The conversation is deleted for good.') : t('你的 DSH 版本只能归档对话：它会从列表里消失，在 DSH 的归档里还能找到。', 'Your DSH version can only archive conversations: it leaves the list and stays in DSH\'s archive.') : ''].filter(Boolean).join(' ')}</p>
      </div>
      {error && <p className="wt-err" role="alert">{error}</p>}
      <div className="wt-foot"><span className="wt-gap" /><button type="button" className="wt-btn" disabled={busy} onClick={shut}>{t('取消', 'Cancel')}</button>
        <button type="button" className="wt-btn wt-destroy" disabled={busy || !info && !error} onClick={() => void go()}>{busy && <i className="wt-spin" />}{withChat || files ? t('删除', 'Delete') : t('移除', 'Remove')}</button></div>
    </Modal>
  )
}

/** A dialog that fails closes and says so; the Worktable behind it stays. */
export function Dialogs(): ReactNode {
  const { dialog } = app.useUi()
  return <Guard label="dialog" reset={dialog} onError={(m) => { app.setUi({ dialog: null }); app.toast(t('这个窗口没有打开：', 'This dialog did not open: ') + m) }}><Dialog /></Guard>
}
function Dialog(): ReactNode {
  const { dialog } = app.useUi(); const doc = useDoc()
  if (!dialog) return null
  if (dialog.kind === 'add') return <AddDialog />
  if (dialog.kind === 'edit') return doc.projects[dialog.id] ? <EditDialog key={dialog.id} p={doc.projects[dialog.id]!} /> : null
  if (dialog.kind === 'bind') return <BindDialog id={dialog.id} />
  if (dialog.kind === 'link') return <LinkDialog key={dialog.id} id={dialog.id} />
  if (dialog.kind === 'settings') return <SettingsDialog />
  if (dialog.kind === 'folder') return <Modal open onClose={() => dialog.done(null)} title={t('选择文件夹', 'Choose a folder')} closeLabel={t('关闭', 'Close')} contentClassName="wt-root wt-modal"><FolderBrowser start={dialog.start} onDone={dialog.done} /></Modal>
  const p = doc.projects[dialog.id]; const link = doc.links[dialog.id]
  if (p) return <DeleteDialog key={p.id} p={p} />
  if (!link) return null
  return <Modal open onClose={shut} title={t(`移除「${link.name}」？`, `Remove "${link.name}"?`)} closeLabel={t('关闭', 'Close')} contentClassName="wt-root wt-modal">
    <div className="wt-foot"><span className="wt-gap" /><button type="button" className="wt-btn" onClick={shut}>{t('取消', 'Cancel')}</button><button type="button" className="wt-btn wt-danger" onClick={() => app.removeItem(link.id)}>{t('移除', 'Remove')}</button></div></Modal>
}
