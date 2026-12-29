/** Mark a spot in any window and describe it. The note goes to the chat input, so several can be collected before sending. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { windowIds, type Project } from '../shared/model'
import * as app from './app'
import { appendInput } from './host'
import { t } from './i18n'

interface Box { x0: number; y0: number; x1: number; y1: number }
const percent = (n: number): number => Math.round(Math.min(1, Math.max(0, n)) * 100)

/** Ask a page what is at a point. Other content (websites, terminals) cannot answer. */
function textAt(frame: HTMLIFrameElement, x: number, y: number): Promise<string> {
  return new Promise((done) => {
    const id = Math.random().toString(36).slice(2)
    const end = (text: string): void => { clearTimeout(timer); removeEventListener('message', hear); done(text) }
    const hear = (e: MessageEvent): void => { if (e.source === frame.contentWindow && e.data?.wt === 'picked' && e.data.id === id) end(String(e.data.text ?? '').slice(0, 80)) }
    const timer = setTimeout(() => end(''), 300)
    addEventListener('message', hear)
    frame.contentWindow?.postMessage({ wt: 'pick', id, x, y }, '*')
  })
}

async function describe(p: Project, root: HTMLElement, box: Box): Promise<string> {
  const cx = (box.x0 + box.x1) / 2; const cy = (box.y0 + box.y1) / 2
  const el = [...root.querySelectorAll<HTMLElement>('.wt-win')].find((w) => { const r = w.getBoundingClientRect(); return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom })
  if (!el) return ''
  const id = el.dataset.win!; const n = windowIds(p.tree).indexOf(id) + 1
  const w = p.wins[id]; const tab = w?.tabs.find(x => x.id === w.active)
  const frame = el.querySelector<HTMLIFrameElement>('.wt-body:not([hidden]) iframe.wt-frame')
  const r = (frame ?? el).getBoundingClientRect()
  const area = [box.x0, box.x1].map(x => percent((x - r.left) / r.width)); const down = [box.y0, box.y1].map(y => percent((y - r.top) / r.height))
  const small = Math.abs(box.x1 - box.x0) < 8 && Math.abs(box.y1 - box.y0) < 8
  const where = small ? t(`横向 ${area[0]}%、纵向 ${down[0]}%`, `${area[0]}% across, ${down[0]}% down`) : t(`横向 ${area[0]}–${area[1]}%、纵向 ${down[0]}–${down[1]}%`, `${area[0]}–${area[1]}% across, ${down[0]}–${down[1]}% down`)
  const near = frame && tab?.kind === 'page' ? await textAt(frame, cx - r.left, cy - r.top) : ''
  const what = tab?.path ?? tab?.url ?? tab?.title ?? ''
  return [t(`窗口${n}`, `window ${n}`), what, where, near && t(`附近文字「${near}」`, `near "${near}"`)].filter(Boolean).join(t('，', ', '))
}

export function Annotate({ p }: { p: Project }): ReactNode {
  const root = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<Box | null>(null)
  const [fixed, setFixed] = useState(false)
  const [note, setNote] = useState('')
  const [count, setCount] = useState(0)
  const reset = (): void => { setBox(null); setFixed(false); setNote('') }
  useEffect(() => {
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); if (fixed) reset(); else app.setUi({ annotating: false }) } }
    addEventListener('keydown', key, true); return () => removeEventListener('keydown', key, true)
  }, [fixed])
  const add = async (): Promise<void> => {
    if (!box || !note.trim()) return
    const place = await describe(p, root.current!.parentElement!, box)
    if (appendInput(t('【标注】', '[Note] ') + (place ? `(${place}) ` : '') + note.trim())) { setCount(count + 1); reset() }
    else app.toast(t('对话输入框现在不可用，请先打开对话', 'The chat input is not available. Open the conversation first.'))
  }
  const o = root.current?.getBoundingClientRect()
  const view = box && o ? { left: Math.min(box.x0, box.x1) - o.left, top: Math.min(box.y0, box.y1) - o.top, width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) } : null
  return (
    <div ref={root} className="wt-annot"
      onPointerDown={(e) => { if (fixed || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); setBox({ x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY }) }}
      onPointerMove={(e) => { if (box && !fixed) setBox({ ...box, x1: e.clientX, y1: e.clientY }) }}
      onPointerUp={() => { if (box && !fixed) setFixed(true) }}>
      {!fixed && <p className="wt-annotHint">{count ? t(`已加入 ${count} 条，继续圈选，或按 Esc 结束`, `${count} added. Mark more, or press Esc to finish.`) : t('点一下或圈出要说的地方，按 Esc 退出', 'Click or drag over the spot you mean. Esc to leave.')}</p>}
      {view && <i className="wt-annotBox" style={{ ...view, width: Math.max(10, view.width), height: Math.max(10, view.height) }} />}
      {view && fixed && o && (
        <form className="wt-annotForm" style={{ left: Math.min(Math.max(8, view.left), Math.max(8, o.width - 300)), top: Math.min(view.top + view.height + 8, Math.max(8, o.height - 130)) }}
          onPointerDown={e => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); void add() }}>
          <textarea autoFocus rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder={t('这里要怎么改？', 'What about this spot?')}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void add() } }} />
          <div><button type="button" className="wt-btn wt-small" onClick={reset}>{t('取消', 'Cancel')}</button><button type="submit" className="wt-btn wt-primary wt-small" disabled={!note.trim()}>{t('加到对话输入框', 'Add to chat input')}</button></div>
        </form>
      )}
    </div>
  )
}
