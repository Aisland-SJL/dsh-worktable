import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { Guard } from './official'
import { CONSOLE_ID, samePath, uid, type Project } from '../shared/model'
import { FolderBrowser, NameField, PlaceField, PlacePanel, type Place } from './fields'
import { Glyph, ICON_DEFAULT } from './Glyph'
import * as app from './app'
import { UpdatePanel } from './Console'
import { folderName, session, useHost } from './host'
import { t } from './i18n'
import { sync, useDoc } from './sync'

const shut = (): void => app.setUi({ dialog: null })
const said = (e: any): string => String(e?.message ?? e)

function AddDialog(): ReactNode {
  const host = useHost()
  const [name, setName] = useState(''); const [icon, setIcon] = useState(ICON_DEFAULT); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const [place, setPlace] = useState<Place | undefined>(() => { const cwd = host.current && host.sessions.get(host.current)?.cwd; const w = (cwd ? host.workspaces.find(x => samePath(x.path, cwd)) : undefined) ?? (cwd ? undefined : host.workspaces[0]); return w ? { folder: w.path, workspaceId: w.id } : cwd ? { folder: cwd } : undefined })
  const auto = !place ? '' : 'folder' in place ? folderName(place.folder, place.workspaceId) : session(place.sessionId)?.title ?? ''
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault(); if (busy) return
    if (!place) { setError(t('先选择一个文件夹或对话', 'Choose a folder or a conversation first')); return }
    setBusy(true); setError('')
    try { await app.addProject({ name: name.trim() || auto || t('新项目', 'New project'), icon, place }) } catch (x) { setError(said(x)); setBusy(false) }
  }
  return (
    <Modal open onClose={shut} title={t('新建项目', 'New project')} closeLabel={t('关闭', 'Close')} className="wt-dialog" contentClassName="wt-root wt-modal">
      <form onSubmit={e => void submit(e)}>
        <NameField name={name} icon={icon} placeholder={auto || t('给项目起个名字', 'Name your project')} onName={setName} onIcon={setIcon} />
        <PlaceField value={place} onPick={(p) => { setPlace(p); setError('') }} />
        {error && <p className="wt-err" role="alert">{error}</p>}
        <div className="wt-foot"><span className="wt-gap" /><button type="button" className="wt-btn" onClick={shut}>{t('取消', 'Cancel')}</button><button type="submit" className="wt-btn wt-primary" disabled={busy}>{busy ? <i className="wt-spin" /> : null}{t('创建项目', 'Create project')}</button></div>
      </form>
    </Modal>
  )
}

function EditDialog({ p }: { p: Project }): ReactNode {
  const before: Place | undefined = p.sessionId ? { sessionId: p.sessionId } : undefined
  const [name, setName] = useState(p.name); const [icon, setIcon] = useState(p.icon); const [place, setPlace] = useState<Place | undefined>(before)
  const save = (): void => {
    app.patchProject(p.id, x => ({ ...x, name: name.trim() || x.name, icon })); shut()
    if (place && JSON.stringify(place) !== JSON.stringify(before)) void app.setPlace(p.id, place)
  }
  return (
    <Modal open onClose={shut} title={t('项目设置', 'Project settings')} closeLabel={t('关闭', 'Close')} className="wt-dialog" contentClassName="wt-root wt-modal">
      <form onSubmit={(e) => { e.preventDefault(); save() }}>
        <NameField name={name} icon={icon} placeholder={p.name} onName={setName} onIcon={setIcon} />
        <PlaceField value={place} onPick={setPlace} />
        <div className="wt-foot"><button type="button" className="wt-btn wt-plain wt-danger" onClick={() => app.setUi({ dialog: { kind: 'delete', id: p.id } })}>{t('删除项目…', 'Delete project…')}</button><span className="wt-gap" />
          <button type="button" className="wt-btn" onClick={shut}>{t('取消', 'Cancel')}</button><button type="submit" className="wt-btn wt-primary">{t('保存', 'Save')}</button></div>
      </form>
    </Modal>
  )
}

function BindDialog({ id }: { id: string }): ReactNode {
  const doc = useDoc(); const it = id === CONSOLE_ID ? doc.console : doc.projects[id]
  return (
    <Modal open onClose={shut} title={id === CONSOLE_ID ? t('控制室的对话', 'Control room chat') : t('在哪里工作', 'Works in')} closeLabel={t('关闭', 'Close')} className="wt-dialog" contentClassName="wt-root wt-modal">
      <div className="wt-panel"><PlacePanel value={it?.sessionId ? { sessionId: it.sessionId } : undefined} folder={it?.folder} onPick={(p) => { shut(); void app.setPlace(id, p) }} /></div>
      {it?.sessionId && <div className="wt-foot"><button type="button" className="wt-btn wt-plain" onClick={() => { app.bind(id, undefined); shut() }}>{t('断开当前对话', 'Disconnect the current one')}</button></div>}
    </Modal>
  )
}

function LinkDialog({ id }: { id?: string }): ReactNode {
  const old = id ? sync.get().doc.links[id] : undefined
  const [href, setHref] = useState(old?.href ?? 'https://'); const [name, setName] = useState(old?.name ?? ''); const [icon, setIcon] = useState(old?.icon ?? 'link'); const [error, setError] = useState('')
  return (
    <Modal open onClose={shut} title={t('网址快捷方式', 'Link')} closeLabel={t('关闭', 'Close')} className="wt-dialog" contentClassName="wt-root wt-modal">
      <form onSubmit={(e) => {
        e.preventDefault(); let url: URL
        try { url = new URL(href.trim()); if (!/^https?:$/.test(url.protocol)) throw 0 } catch { setError(t('请填写以 http 或 https 开头的网址', 'Enter an http or https address')); return }
        const key = id ?? uid('l')
        sync.edit(d => ({ ...d, links: { ...d.links, [key]: { ...d.links[key], id: key, href: url.href, name: name.trim() || url.host, icon } }, order: d.order.includes(key) ? d.order : [...d.order, key] })); shut()
      }}>
        <NameField name={name} icon={icon} placeholder={t('不填就用网址', 'Defaults to the address')} onName={setName} onIcon={setIcon} />
        <label className="wt-field"><span>{t('网址', 'Address')}</span><div className="wt-box"><input value={href} onChange={e => setHref(e.target.value)} spellCheck={false} /></div></label>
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
    <Modal open onClose={shut} title={t('工作台设置', 'Worktable settings')} closeLabel={t('关闭', 'Close')} className="wt-dialog" contentClassName="wt-root wt-modal">
      <div className="wt-field"><span>{t('排序', 'Order')}</span><div className="wt-seg"><button type="button" aria-pressed={doc.sort === 'manual'} onClick={() => sync.edit(d => ({ ...d, sort: 'manual' }))}>{t('手动', 'Manual')}</button><button type="button" aria-pressed={doc.sort === 'recent'} onClick={() => sync.edit(d => ({ ...d, sort: 'recent' }))}>{t('最近使用', 'Recently used')}</button></div></div>
      {(hidden.length > 0 || guests.length > 0) && <div className="wt-field"><span>{t('已隐藏', 'Hidden')}</span><div className="wt-hidden">
        {hidden.map(x => <button key={x.id} type="button" className="wt-btn wt-small" onClick={() => app.setHidden(x.id, false)}><Glyph icon={x.icon} size={14} />{x.name} · {t('恢复', 'Show')}</button>)}
        {guests.map(([id, g]) => <button key={id} type="button" className="wt-btn wt-small" onClick={() => sync.edit((d) => { const { hidden: _h, removed: _r, ...rest } = d.guests[id]!; return { ...d, guests: { ...d.guests, [id]: rest } } })}>{g.icon} {g.name ?? id} · {t('恢复', 'Show')}</button>)}</div></div>}
      <div className="wt-field"><span>{t('网址快捷方式', 'Links')}</span><div><button type="button" className="wt-btn wt-small" onClick={() => app.setUi({ dialog: { kind: 'link' } })}>{t('在侧栏添加一个网址', 'Add a web address to the sidebar')}</button></div></div>
      <div className="wt-field"><span>{t('数据', 'Data')}</span><p className="wt-muted">{t('项目保存在 DSH 数据文件夹的 worktable 里，每天备份一次，保留 14 份。', 'Projects are stored in the worktable folder of your DSH data, with a daily backup kept 14 times.')}</p>
        <div><button type="button" className="wt-btn wt-small" onClick={() => { try { const n = app.importOld(); app.toast(n ? t(`搬过来 ${n} 个项目`, `${n} imported`) : t('这个浏览器里没有需要搬的旧项目', 'No older projects in this browser')) } catch (e) { app.toast(said(e)) } }}>{t('从 0.6 再搬一次', 'Import from 0.6 again')}</button></div></div>
      <div className="wt-field"><span>{t('更新', 'Updates')}</span><UpdatePanel brief /></div>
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
  const shared = !!p.sessionId && inUse.has(p.sessionId)
  const rest = [...host.sessions.values()].filter(s => !s.child && s.id !== p.sessionId && !inUse.has(s.id) && samePath(s.cwd, p.folder))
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
