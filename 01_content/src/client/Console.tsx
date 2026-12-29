/** Control room: every project's conversation at a glance, the ones waiting for the person first. */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Menu, SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { CONSOLE_ID, type ConsoleLook, type Hsl } from '../shared/model'
import * as app from './app'
import { NOTES } from './changelog'
import { useHost, type SessionInfo, type Status } from './host'
import { Glyph } from './Glyph'
import { t } from './i18n'
import * as Icon from './icons'
import { addMedia, BUILTIN, listMedia, removeMedia, reorderMedia, type Media } from './media'
import { sync, useDoc } from './sync'
import { RELEASES, upgradePrompt, useRelease, VERSION } from './update'
import { IconButton } from './Workspace'

const ORDER: Record<Status, number> = { need: 0, done: 1, busy: 2, idle: 3 }
const label = (s: Status): string => ({ need: t('等你决定', 'Needs you'), done: t('本轮已结束', 'Turn finished'), busy: t('进行中', 'Working'), idle: t('空闲', 'Idle') })[s]
const clock = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600); const m = Math.floor(s % 3600 / 60)
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s % 60).padStart(2, '0')
}
const ago = (at: number): string => {
  const m = Math.floor((Date.now() - at) / 60_000)
  return m < 1 ? t('刚刚', 'just now') : m < 60 ? t(`${m} 分钟前`, `${m} min ago`) : m < 1440 ? t(`${Math.floor(m / 60)} 小时前`, `${Math.floor(m / 60)} h ago`) : t(`${Math.floor(m / 1440)} 天前`, `${Math.floor(m / 1440)} d ago`)
}
/** Only a running card ticks; nothing else re-renders each second. */
function Timer({ since }: { since: number }): ReactNode {
  const [now, set] = useState(Date.now)
  useEffect(() => { const x = setInterval(() => set(Date.now()), 1000); return () => clearInterval(x) }, [])
  return <time className="wt-cTime">{clock(now - since)}</time>
}

const plainDefault = (dark: boolean): Hsl => dark ? { h: 220, s: 31, l: 6 } : { h: 214, s: 26, l: 95 }
const FILTER: Hsl = { h: 0, s: 100, l: 100 }
const filterOf = (v: Hsl | undefined): string | undefined => v && (v.h || v.s !== 100 || v.l !== 100) ? `hue-rotate(${v.h}deg) saturate(${v.s}%) brightness(${v.l}%)` : undefined
const lookKey = (look: ConsoleLook): string => look.bg === 'photo' ? look.photoId ?? 'builtin:sea' : look.bg
const BLUR = { plain: 0, photo: 8 }; const GRID = { plain: 0, photo: 0 }

function useMedia(on: boolean): { list: (Media & { url: string })[]; ready: boolean; refresh(): void } {
  const [list, set] = useState<(Media & { url: string })[]>([]); const [ready, setReady] = useState(false); const [n, bump] = useState(0)
  useEffect(() => {
    if (!on) return
    let alive = true; let urls: string[] = []
    listMedia().then((rows) => { if (!alive) return; const withUrl = rows.map(r => ({ ...r, url: URL.createObjectURL(r.blob) })); urls = withUrl.map(r => r.url); set(withUrl); setReady(true) },
      e => { setReady(true); app.toast(t('背景图读取失败：', 'Backgrounds could not be read: ') + (e?.message ?? e)) })
    return () => { alive = false; for (const u of urls) URL.revokeObjectURL(u) }
  }, [on, n])
  return { list, ready, refresh: () => bump(x => x + 1) }
}

function Slider({ name, value, min, max, onChange }: { name: string; value: number; min: number; max: number; onChange(n: number): void }): ReactNode {
  return <label className="wt-slider"><span>{name}</span><input type="range" min={min} max={max} value={value} onChange={e => onChange(+e.target.value)} /><output>{value}</output></label>
}

function LookPanel({ look, dark, media, onClose }: { look: ConsoleLook; dark: boolean; media: ReturnType<typeof useMedia>; onClose(): void }): ReactNode {
  const set = (next: Partial<ConsoleLook>): void => sync.edit(d => ({ ...d, console: { ...d.console, look: { ...d.console.look, ...next } } }))
  const key = lookKey(look); const plain = look.bg === 'plain'
  const color = look.hsl[key] ?? (plain ? plainDefault(dark) : FILTER)
  const tune = (part: Partial<Hsl>): void => set({ hsl: { ...look.hsl, [key]: { ...color, ...part } } })
  const h = ((color.h + 180) % 360 + 360) % 360 - 180
  const add = (): void => {
    const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/*,video/*'
    input.onchange = () => { const f = input.files?.[0]; if (f) addMedia(f).then((id) => { set({ bg: 'photo', photoId: id }); media.refresh() }, e => app.toast(t('没有保存成功：', 'Not saved: ') + (e?.message ?? e))) }
    input.click()
  }
  const [from, setFrom] = useState<string | null>(null); const [fine, setFine] = useState(false)
  const drop = (to: string): void => {
    if (!from || from === to) return
    const ids = media.list.map(m => m.id).filter(x => x !== from); ids.splice(media.list.findIndex(m => m.id === to), 0, from)
    setFrom(null); void reorderMedia(ids).then(media.refresh, e => app.toast(String(e?.message ?? e)))
  }
  const current = look.photoId ?? 'builtin:sea'
  return (
    <div className="wt-look" role="dialog" aria-label={t('外观', 'Appearance')}>
      <header><strong>{t('外观', 'Appearance')}</strong><IconButton label={t('关闭', 'Close')} onClick={onClose}><Icon.Close size={14} /></IconButton></header>
      <SegmentedControl id="wt-theme" label={t('主题', 'Theme')} value={look.theme} onChange={(theme: any) => set({ theme })} options={[{ value: 'system', label: t('跟随 DSH', 'Follow DSH') }, { value: 'light', label: t('浅色', 'Light') }, { value: 'dark', label: t('深色', 'Dark') }]} />
      <SegmentedControl id="wt-shape" label={t('卡片形状', 'Card shape')} value={look.shape} onChange={(shape: any) => set({ shape })} options={[{ value: 'square', label: t('方形', 'Square') }, { value: 'circle', label: t('圆形', 'Circle') }]} />
      <Slider name={t('每行', 'Per row')} min={1} max={6} value={look.cols} onChange={cols => set({ cols })} />
      <SegmentedControl id="wt-bg" label={t('背景', 'Background')} value={look.bg} onChange={(bg: any) => set({ bg })} options={[{ value: 'plain', label: t('纯色', 'Plain') }, { value: 'photo', label: t('图片', 'Picture') }]} />
      {look.bg === 'photo' && (
        <div className="wt-media">
          {Object.entries(BUILTIN).map(([id, url]) => <button key={id} type="button" aria-pressed={current === id} aria-label={t('自带图片', 'Built-in picture')} onClick={() => set({ photoId: id })}><img src={url} alt="" /></button>)}
          {media.list.map(m => (
            <span key={m.id} draggable onDragStart={() => setFrom(m.id)} onDragOver={e => e.preventDefault()} onDrop={() => drop(m.id)}>
              <button type="button" aria-pressed={current === m.id} aria-label={m.video ? t('视频背景', 'Video background') : t('图片背景', 'Picture background')} onClick={() => set({ photoId: m.id })}>{m.video ? <video src={m.url} muted preload="metadata" /> : <img src={m.url} alt="" />}</button>
              <button type="button" className="wt-mediaX" aria-label={t('删除', 'Delete')} onClick={() => { if (current === m.id) set({ photoId: 'builtin:sea' }); void removeMedia(m.id).then(media.refresh); app.toast(t('已删除背景', 'Background deleted'), () => void addMedia(m.blob).then(media.refresh)) }}><Icon.Close size={10} /></button>
            </span>
          ))}
          <button type="button" className="wt-mediaAdd" aria-label={t('添加图片或视频', 'Add a picture or video')} onClick={add}><Icon.Plus /></button>
        </div>
      )}
      <button type="button" className="wt-more" aria-expanded={fine} onClick={() => setFine(!fine)}>{t('微调', 'Fine-tune')}</button>
      {fine && <><Slider name={t('色相', 'Hue')} min={-180} max={180} value={h} onChange={v => tune({ h: v })} />
      <Slider name={t('饱和度', 'Saturation')} min={0} max={plain ? 100 : 200} value={color.s} onChange={s => tune({ s })} />
      <Slider name={t('亮度', 'Lightness')} min={0} max={plain ? 100 : 200} value={color.l} onChange={l => tune({ l })} />
      <Slider name={t('卡片模糊', 'Card blur')} min={0} max={20} value={look.blur[look.bg] ?? BLUR[look.bg]} onChange={v => set({ blur: { ...look.blur, [look.bg]: v } })} />
      <Slider name={t('网格', 'Grid')} min={0} max={30} value={look.grid[look.bg] ?? GRID[look.bg]} onChange={v => set({ grid: { ...look.grid, [look.bg]: v } })} />
      <button type="button" className="wt-btn wt-small" onClick={() => { const { [key]: _h, ...hsl } = look.hsl; const { [look.bg]: _b, ...blur } = look.blur; const { [look.bg]: _g, ...grid } = look.grid; set({ hsl, blur, grid }) }}>{t('恢复默认', 'Reset')}</button></>}
    </div>
  )
}

export function UpdatePanel({ onClose, brief }: { onClose?(): void; brief?: boolean }): ReactNode {
  const doc = useDoc(); const r = useRelease(); const [copied, setCopied] = useState(false)
  return (
    <div className="wt-update">
      <header><strong>{t('当前版本', 'Version')} {VERSION}</strong>
        <button type="button" className="wt-btn wt-small" disabled={r.checking} onClick={r.checkNow}>{r.checking ? t('检查中…', 'Checking…') : t('检查更新', 'Check now')}</button>
        <span className="wt-gap" /><label className="wt-switchRow">{t('每天自动检查', 'Check daily')}<Switch checked={doc.update.auto} label={t('每天自动检查', 'Check daily')} onChange={(auto: boolean) => sync.edit(d => ({ ...d, update: { ...d.update, auto } }))} /></label>
        {onClose && <IconButton label={t('关闭', 'Close')} onClick={onClose}><Icon.Close size={14} /></IconButton>}</header>
      {r.release ? (
        <div className="wt-newer"><strong>{t('有新版本 ', 'New version ')}{r.release.version}</strong>
          <button type="button" className="wt-btn wt-primary wt-small" onClick={() => void navigator.clipboard.writeText(upgradePrompt()).then(() => setCopied(true), () => app.toast(t('复制失败', 'Copy failed')))}>{copied ? t('已复制，发给任意对话即可', 'Copied. Send it to any conversation.') : t('复制升级指令', 'Copy upgrade request')}</button>
          <button type="button" className="wt-btn wt-small" onClick={() => window.open(r.release!.url, '_blank', 'noopener')}>{t('看说明', 'Release notes')}</button>
          <button type="button" className="wt-btn wt-small" onClick={() => { const skip = r.release!.version; sync.edit(d => ({ ...d, update: { ...d.update, skip } })) }}>{t('跳过这版', 'Skip')}</button></div>
      ) : <p className="wt-muted">{r.failed ? t('上次检查没有连上 GitHub。', 'GitHub could not be reached last time.') : t('没有更新的版本。', 'You are up to date.')}</p>}
      {brief ? <details><summary>{t('这一版改了什么', 'What changed in this version')}</summary><pre>{NOTES()}</pre></details> : <pre>{NOTES()}</pre>}
      <button type="button" className="wt-btn wt-small" onClick={() => window.open(RELEASES, '_blank', 'noopener')}>{t('以往版本', 'Earlier versions')}</button>
    </div>
  )
}

/** The control room works without a conversation. One can be linked and shown beside it, never by itself. */
function ChatButton(): ReactNode {
  const doc = useDoc(); const host = useHost(); const [menu, setMenu] = useState(false)
  const own = doc.console.sessionId ? host.sessions.get(doc.console.sessionId) : undefined; const on = !!own && doc.console.chat === true
  if (!own) return <IconButton label={t('配一个对话', 'Add a chat')} onClick={() => app.setUi({ dialog: { kind: 'bind', id: CONSOLE_ID } })}><Icon.Chat /></IconButton>
  return <Menu open={menu} onClose={() => setMenu(false)} portal align="end" anchor={<button type="button" className="wt-ib" data-on={on || undefined} title={t('控制室的对话', 'Control room chat')} aria-label={t('控制室的对话', 'Control room chat')} aria-haspopup="menu" onClick={() => setMenu(!menu)}><Icon.Chat /></button>}
    items={[
      { id: 'show', label: on ? t('隐藏对话', 'Hide chat') : t(`显示「${own.title || t('未命名对话', 'Untitled')}」`, `Show "${own.title || 'Untitled'}"`), icon: <Icon.Chat /> },
      { id: 'bind', label: t('换一个对话', 'Use another conversation'), icon: <Icon.Swap /> }, { id: 'off', label: t('断开', 'Disconnect'), icon: <Icon.Close /> },
    ]}
    onSelect={(id: string) => {
      setMenu(false)
      if (id === 'show') app.showConsoleChat(!on)
      else if (id === 'bind') app.setUi({ dialog: { kind: 'bind', id: CONSOLE_ID } })
      else app.bind(CONSOLE_ID, undefined)
    }} />
}

export function Console(): ReactNode {
  const doc = useDoc(); const host = useHost(); const look = doc.console.look
  const [panel, setPanel] = useState<'look' | 'update' | null>(null)
  const media = useMedia(look.bg === 'photo' || panel === 'look')
  const release = useRelease()
  const dark = look.theme === 'system' ? host.dark : look.theme === 'dark'
  const cards = useMemo(() => doc.order.map(id => doc.projects[id]).filter(p => p && !p.hidden).map((p, i) => {
    const s: SessionInfo | undefined = p!.sessionId ? host.sessions.get(p!.sessionId) : undefined
    return { p: p!, s, status: s?.status ?? 'idle' as Status, i }
  }).sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.i - b.i), [doc.order, doc.projects, host.sessions])
  const waiting = cards.filter(c => c.status === 'need').length
  const key = lookKey(look)
  const item = media.list.find(m => m.id === look.photoId)
  const picture = look.bg !== 'photo' ? null : item ? item.url : media.ready || look.photoId === undefined || look.photoId.startsWith('builtin:') ? BUILTIN['builtin:sea']! : null
  // By default the control room simply looks like the rest of DSH.
  const native = look.bg === 'plain' && dark === host.dark && !look.hsl.plain
  const base = look.hsl.plain ?? plainDefault(dark)
  const style = {
    '--c-cols': look.cols, '--c-blur': (look.blur[look.bg] ?? BLUR[look.bg]) + 'px', '--c-grid': `rgba(${dark ? '255,255,255' : '27,31,36'},${(look.grid[look.bg] ?? GRID[look.bg]) / 100})`,
    ...(look.bg === 'plain' && !native ? { background: `hsl(${base.h} ${base.s}% ${base.l}%)` } : {}),
  } as CSSProperties
  return (
    <div className="wt-console" data-theme={native ? 'dsh' : dark ? 'dark' : 'light'} data-shape={look.shape} data-bg={look.bg} style={style}>
      <div className="wt-cBack" aria-hidden style={{ filter: look.bg === 'plain' ? undefined : filterOf(look.hsl[key]) }}>
        {picture && (item?.video ? <video src={picture} autoPlay loop muted playsInline /> : <img src={picture} alt="" />)}
      </div>
      {(look.grid[look.bg] ?? GRID[look.bg]) > 0 && <div className="wt-cGrid" aria-hidden />}
      <header className="wt-cHead">
        <h2>{t('控制室', 'Control room')}</h2>
        <p>{waiting ? t(`${waiting} 个项目在等你`, `${waiting} waiting for you`) : cards.length ? t('没有需要你处理的事', 'Nothing needs you') : ''}</p>
        <span className="wt-gap" />
        <ChatButton />
        <IconButton label={t('外观', 'Appearance')} on={panel === 'look'} onClick={() => setPanel(panel === 'look' ? null : 'look')}><Icon.Gear /></IconButton>
        <span className={release.release ? 'wt-dotted' : undefined}><IconButton label={t('更新', 'Updates')} on={panel === 'update'} onClick={() => setPanel(panel === 'update' ? null : 'update')}><Icon.Bell /></IconButton></span>
        <IconButton label={t('关闭控制室', 'Close control room')} onClick={() => app.close()}><Icon.Close /></IconButton>
      </header>
      <div className="wt-cScroll">
        {panel === 'update' ? <UpdatePanel onClose={() => setPanel(null)} /> : (
          !cards.length ? <div className="wt-cEmpty"><strong>{t('这里会显示每个项目的进展', 'Every project\'s progress shows up here')}</strong><p>{t('谁在工作，谁在等你回答，一眼就能看到。', 'See who is working and who is waiting for you.')}</p>
            <button type="button" className="wt-btn wt-primary" onClick={() => app.setUi({ dialog: { kind: 'add' } })}><Icon.Plus size={14} />{t('新建项目', 'New project')}</button></div> :
          <div className="wt-cards">
            {cards.map(({ p, s, status }) => (
              <button key={p.id} type="button" className="wt-cCard" data-status={status} onClick={() => app.open(p.id)}>
                <span className="wt-cName"><Glyph icon={p.icon} size={18} /><b>{p.name}</b></span>
                <span className="wt-cState"><em><i />{label(status)}</em>{status === 'busy' && s?.since ? <Timer since={s.since} /> : s && status !== 'need' ? <time>{ago(s.updatedAt)}</time> : null}</span>
                <span className="wt-cText">{status === 'need' ? s?.question ?? t('打开对话看看它在等什么', 'Open the chat to see what it needs') : s?.last ?? (s ? s.blank ? t('还没有开始', 'Not started yet') : s.title : t('没有连接对话', 'No conversation'))}</span>
                {status === 'busy' && s?.progress && <span className="wt-cProg"><i style={{ width: s.progress.done / s.progress.total * 100 + '%' }} /><small>{s.progress.done}/{s.progress.total}</small></span>}
              </button>
            ))}
            <button type="button" className="wt-cCard wt-cAdd" onClick={() => app.setUi({ dialog: { kind: 'add' } })}><Icon.Plus size={20} /><span>{t('新建项目', 'New project')}</span></button>
          </div>
        )}
      </div>
      {panel === 'look' && <LookPanel look={look} dark={dark} media={media} onClose={() => setPanel(null)} />}
    </div>
  )
}
