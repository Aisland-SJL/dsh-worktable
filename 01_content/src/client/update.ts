/** Release check against GitHub, at most once a day. */
import { useEffect, useState } from 'react'
import { isDesktop } from './host'
import { t } from './i18n'
import { sync } from './sync'

declare const __WT_VERSION__: string
export const VERSION = typeof __WT_VERSION__ === 'undefined' ? 'dev' : __WT_VERSION__
const REPO = 'Aisland-SJL/dsh-worktable'
export const RELEASES = `https://github.com/${REPO}/releases`
const KEY = 'dsh.worktable.release'

/** 1 when a is newer, -1 when older, 0 when equal, null when either is not a version. */
export function compareVersions(a: string, b: string): number | null {
  const parse = (v: string): { core: number[]; pre: string[] } | null => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(v.trim())
    return m ? { core: [+m[1]!, +m[2]!, +m[3]!], pre: m[4]?.split('.') ?? [] } : null
  }
  const x = parse(a); const y = parse(b)
  if (!x || !y) return null
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i]! > y.core[i]! ? 1 : -1
  if (!x.pre.length || !y.pre.length) return x.pre.length ? -1 : y.pre.length ? 1 : 0
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i]; const q = y.pre[i]
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1
    if (p === q) continue
    const n = /^\d+$/.test(p); const m = /^\d+$/.test(q)
    return n && m ? (+p > +q ? 1 : -1) : n !== m ? (n ? -1 : 1) : p > q ? 1 : -1
  }
  return 0
}
export interface Release { version: string; notes: string; url: string }
interface Saved { at: number; release: Release | null; failed?: boolean }
const saved = (): Saved | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { return null } }

export async function check(force = false): Promise<Saved> {
  const old = saved()
  if (!force && old && Date.now() - old.at < 86_400_000 && Date.now() >= old.at) return old
  let next: Saved
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10_000) })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const r = await res.json()
    next = { at: Date.now(), release: { version: String(r.tag_name).replace(/^v/, ''), notes: String(r.body ?? '').slice(0, 1500), url: String(r.html_url ?? RELEASES) } }
  } catch { next = { at: Date.now(), release: old?.release ?? null, failed: true } }
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* checked again next time */ }
  return next
}
export const newer = (r: Release | null | undefined, skip?: string): Release | null => r && r.version !== skip && compareVersions(r.version, VERSION) === 1 ? r : null
export function useRelease(): { release: Release | null; failed: boolean; checking: boolean; checkNow(): void } {
  const [state, set] = useState<Saved | null>(saved); const [checking, busy] = useState(false)
  const go = (force: boolean): void => { busy(true); void check(force).then(set).finally(() => busy(false)) }
  useEffect(() => { if (sync.get().doc.update.auto) go(false) }, [])
  return { release: newer(state?.release, sync.get().doc.update.skip), failed: !!state?.failed, checking, checkNow: () => go(true) }
}
export const upgradePrompt = (): string => {
  const command = `dsh plugin --profile ${isDesktop() ? 'desktop' : 'web'} add "${RELEASES}/latest/download/dsh-worktable.tgz"`
  return isDesktop()
    ? t(`帮我升级 dsh-worktable。我用的是官方桌面端：先找到桌面端自带的 dsh 命令行，提醒我完整退出桌面端，确认退出后用它执行 ${command}。不要另装全局 DSH。`, `Upgrade dsh-worktable. I use the desktop app: find its bundled dsh CLI, remind me to quit the app fully, then run ${command} with it. Do not install a global DSH.`)
    : t(`帮我升级 dsh-worktable：执行 ${command}，完成后提醒我重启 dsh web 并刷新页面。`, `Upgrade dsh-worktable: run ${command}, then remind me to restart dsh web and reload.`)
}
