/** Agent-made pages (sandboxed, with saved data and error reports) and ordinary websites. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Tab } from '../shared/model'
import { hostState, pageUrl, useHost } from './host'
import { t } from './i18n'
import * as Icon from './icons'
import { api } from './sync'

const SANDBOX = 'allow-scripts allow-forms allow-downloads'
const TOKENS = [
  'bg-base', 'bg-layer-1', 'bg-layer-2', 'bg-overlay', 'bg-module-platform', 'card-fill', 'card-fill-hover', 'border-l1', 'border-l2', 'border-l3', 'border-l4',
  'label-primary', 'label-secondary', 'label-tertiary', 'label-caption', 'label-on-color', 'label-primary-foreground', 'link', 'brand-primary',
  'button-primary-fill', 'button-primary-hover', 'button-info-fill', 'button-info-hover', 'interactive-bg-hover', 'interactive-bg-active', 'interactive-bg-hover-danger',
  'state-business-primary', 'state-business-tertiary', 'state-done-primary', 'state-error-primary', 'state-success-primary', 'state-success-tertiary', 'state-warn-primary', 'state-warn-label', 'state-idle-primary',
]
export function pageTheme(): { dark: boolean; vars: Record<string, string> } {
  const css = getComputedStyle(document.body); const vars: Record<string, string> = {}
  for (const name of TOKENS) { const v = css.getPropertyValue('--dsw-alias-' + name).trim(); if (v) vars['--dsw-alias-' + name] = v }
  // Names used by pages made with 0.6, which DSH never defined.
  if (vars['--dsw-alias-card-fill']) vars['--dsw-alias-fill-l1'] = vars['--dsw-alias-card-fill']
  if (vars['--dsw-alias-state-business-primary']) vars['--dsw-alias-state-accent-primary'] = vars['--dsw-alias-state-business-primary']
  return { dark: hostState().dark, vars }
}

export interface Report { errors: string[]; empty: boolean }
export function PageFrame({ tab, reload, onReport }: { tab: Tab; reload: number; onReport(r: Report | null): void }): ReactNode {
  const frame = useRef<HTMLIFrameElement>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const host = useHost()
  const path = tab.path!
  useEffect(() => {
    let on = true; let token: string | undefined
    setError(null); setSrc(null); onReport(null)
    const drop = (x: string): void => { void api('/page', { revoke: x }).catch(() => {}) }
    api('/page', { path, theme: pageTheme() }).then((r) => {
      if (!on) { drop(r.token); return }
      token = r.token
      try { setSrc(pageUrl(r.url)) } catch (e: any) { setError(String(e?.message ?? e)) }
    }, (e: any) => { if (on) setError(e?.status === 404 ? t('找不到这个文件，可能被移动或删除了。', 'This file is gone. It may have been moved or deleted.') : String(e?.message ?? e)) })
    return () => { on = false; if (token) drop(token) }
  }, [path, tab.rev, reload])
  useEffect(() => {
    const hear = (e: MessageEvent): void => {
      if (!frame.current || e.source !== frame.current.contentWindow || !e.data) return
      if (e.data.wt === 'report') {
        const report = { errors: (Array.isArray(e.data.errors) ? e.data.errors : []).map(String).slice(0, 12), empty: e.data.empty === true }
        onReport(report)
        void api('/page', { path, report }).catch(() => {})
      }
      if (e.data.wt === 'data') void api('/page', { path, data: e.data.data }).catch((err: any) => onReport({ errors: [t('数据没有保存：', 'Data was not saved: ') + (err?.message ?? err)], empty: false }))
    }
    addEventListener('message', hear)
    return () => removeEventListener('message', hear)
  }, [path])
  useEffect(() => { frame.current?.contentWindow?.postMessage({ wt: 'theme', theme: pageTheme() }, '*') }, [host.themeRev])
  if (error) return <div className="wt-note"><Icon.Warn size={20} /><p>{error}</p><p className="wt-muted wt-path">{path}</p></div>
  if (!src) return <div className="wt-note"><i className="wt-spin" /></div>
  return <iframe ref={frame} className="wt-frame" key={src} src={src} sandbox={SANDBOX} title={tab.title} referrerPolicy="no-referrer" />
}

export function WebFrame({ tab, reload }: { tab: Tab; reload: number }): ReactNode {
  let own = false
  try { own = new URL(tab.url!).origin === location.origin } catch { own = true }
  if (own) return <div className="wt-note"><p>{t('不能在窗口里再打开 DSH 自己。', 'DSH cannot be opened inside itself.')}</p></div>
  return <iframe className="wt-frame wt-web" key={reload} src={tab.url} title={tab.title} referrerPolicy="strict-origin-when-cross-origin"
    sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals" allow="fullscreen; clipboard-write" />
}
