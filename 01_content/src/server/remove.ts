/**
 * Deleting a project for real. Taking it off the Worktable is a normal edit; this is the part that cannot be
 * undone: its conversations and its folder. Everything is checked again here, whatever the browser sent.
 */
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, parse, relative, resolve, sep, isAbsolute } from 'node:path'
import type { Doc } from '../shared/model'

const fail = (status: number, message: string): Error => Object.assign(new Error(message), { status })
const key = (p: string): string => process.platform === 'linux' ? resolve(p) : resolve(p).toLowerCase()
/** True when `inner` is `outer` or lies inside it. */
export function within(outer: string, inner: string): boolean {
  const r = relative(key(outer), key(inner))
  return r === '' || r !== '..' && !r.startsWith('..' + sep) && !isAbsolute(r)
}
const real = (p: string): Promise<string> => realpath(p).catch(() => resolve(p))

export interface FolderInfo { path: string; files: number; bytes: number; more: boolean; git: boolean; blocked?: 'missing' | 'protected' | 'shared' }
export interface RemoveInfo { mode: 'delete' | 'archive' | null; folder?: FolderInfo }

const COUNT_LIMIT = 20_000
async function measure(root: string): Promise<Pick<FolderInfo, 'files' | 'bytes' | 'more' | 'git'>> {
  const out = { files: 0, bytes: 0, more: false, git: false }; const stop = Date.now() + 2500; const todo = [root]
  while (todo.length) {
    const dir = todo.pop()!
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (e.name === '.git') out.git = true
      if (e.isDirectory()) { todo.push(join(dir, e.name)); continue }
      out.files++
      out.bytes += (await lstat(join(dir, e.name)).catch(() => null))?.size ?? 0
      if (out.files >= COUNT_LIMIT || Date.now() > stop) return { ...out, more: true }
    }
  }
  return out
}

/** Why this folder must stay, if it must. `others`: folders that belong to something else. */
export async function refusal(folder: string, dshHome: string, others: readonly string[]): Promise<FolderInfo['blocked']> {
  const info = await lstat(folder).catch(() => null)
  if (!info) return 'missing'
  if (!info.isDirectory()) return 'protected'
  const path = await real(folder)
  const top = parse(path).root === parse(path).dir
  if (parse(path).root === path || top && (process.platform !== 'win32' || /^(windows|users|program files.*|programdata|recovery)$/i.test(parse(path).base))) return 'protected'
  const home = await real(homedir())
  if (within(path, home) || key(join(home, parse(path).base)) === key(path) && /^(desktop|documents|downloads|pictures|music|videos|library|appdata|onedrive)$/i.test(parse(path).base)) return 'protected'
  const data = await real(dshHome)
  if (within(path, data) || within(data, path)) return 'protected'
  for (const other of others) if (within(path, await real(other))) return 'shared'
  return undefined
}

export class Remover {
  /** `later`: file with the conversations DSH still held open when they were deleted. */
  constructor(private readonly registry: () => any, private readonly dshHome: string, private readonly later: string) {}

  private async waiting(): Promise<string[]> {
    try { const x = JSON.parse(await readFile(this.later, 'utf8')); return Array.isArray(x) ? x.filter(s => typeof s === 'string') : [] } catch { return [] }
  }
  private async wait(ids: string[]): Promise<void> {
    if (!ids.length) { await rm(this.later, { force: true }); return }
    await mkdir(dirname(this.later), { recursive: true }); await writeFile(this.later + '.tmp', JSON.stringify(ids)); await rename(this.later + '.tmp', this.later)
  }
  /** Permanent deletion. DSH leaves its cached summary (title, prompts, answers) of the conversation behind; that goes too. */
  private async erase(id: string): Promise<void> {
    try { await this.registry().deleteSession(id) } catch (error: any) { if (error?.name !== 'WorkspaceUnknownSessionError') throw error }
    if (/^[\w-]+$/.test(id)) await rm(join(this.dshHome, 'storages', 'session_projcache', 'sessions', id + '.json'), { force: true }).catch(() => {})
  }
  /**
   * DSH 0.4 locks a conversation from the moment it was opened until DSH stops, and offers plugins no way to close it.
   * Such a conversation is archived at once and deleted here, when DSH starts again. Taken out of the archive
   * meanwhile means the person wants it back, so then it stays.
   */
  async finish(): Promise<void> {
    const ids = await this.waiting(); const registry = this.registry()
    if (!ids.length || this.mode() !== 'delete') return
    const left: string[] = []
    for (const id of ids) {
      if (!(registry.archivedSessionIds ?? []).map(String).includes(id)) continue
      try { await this.erase(id) } catch { left.push(id) }
    }
    await this.wait(left)
  }

  private mode(): RemoveInfo['mode'] {
    const r = this.registry()
    return typeof r?.deleteSession === 'function' ? 'delete' : typeof r?.archiveSession === 'function' ? 'archive' : null
  }
  /** Folders of a workspace, main one first. DSH 0.3 has one path, 0.4 an environment with several. */
  private folders(w: any): string[] {
    if (typeof w?.path === 'string') return [w.path]
    try {
      const env = this.registry().environments; const all = (env.get?.(w.defaultEnvironmentId)?.resources ?? []).map((r: any) => r?.path)
      return [env.mainDirectory(w.defaultEnvironmentId), ...all].filter((x, i, a) => typeof x === 'string' && a.indexOf(x) === i)
    } catch { return [] }
  }
  private async workspace(folder: string | undefined): Promise<any> {
    if (!folder) return undefined
    const path = key(await real(folder))
    for (const w of this.registry()?.list?.() ?? []) {
      const main = this.folders(w)[0]
      if (main && key(await real(main)) === path) return w
    }
    return undefined
  }
  private others(doc: Doc, id: string, workspace: any): string[] {
    return [
      ...Object.values(doc.projects).filter(p => p.id !== id && p.folder).map(p => p.folder!), ...(doc.console.folder ? [doc.console.folder] : []),
      ...(this.registry()?.list?.() ?? []).filter((w: any) => w !== workspace).flatMap((w: any) => this.folders(w)),
    ]
  }

  async info(doc: Doc, id: string): Promise<RemoveInfo> {
    const p = doc.projects[id]; if (!p) throw fail(404, '这个项目已经不在了')
    if (!p.folder) return { mode: this.mode() }
    const blocked = await refusal(p.folder, this.dshHome, this.others(doc, id, await this.workspace(p.folder)))
    return { mode: this.mode(), folder: { path: p.folder, ...(blocked === 'missing' ? { files: 0, bytes: 0, more: false, git: false } : await measure(p.folder)), ...(blocked ? { blocked } : {}) } }
  }

  /** `sessions` is exactly what the person was shown. Anything that is not this project's is refused. */
  async remove(doc: Doc, id: string, sessions: readonly string[], folder: boolean): Promise<{ sessions: number; later: number }> {
    const p = doc.projects[id]; if (!p) throw fail(404, '这个项目已经不在了')
    const workspace = await this.workspace(p.folder)
    const inFolder = new Set<string>((workspace?.sessionIds ?? []).map(String))
    const taken = new Set([...Object.values(doc.projects).filter(x => x.id !== id).map(x => x.sessionId), doc.console.sessionId].filter(Boolean))
    for (const s of sessions) if (taken.has(s) || s !== p.sessionId && !inFolder.has(s)) throw fail(409, '有一个对话不属于这个项目，请重新打开删除窗口')
    const mode = this.mode()
    if (sessions.length && !mode) throw fail(503, '这个版本的 DSH 不能在这里删除对话')
    if (folder) {
      const why = p.folder ? await refusal(p.folder, this.dshHome, this.others(doc, id, workspace)) : 'missing'
      if (why === 'protected' || why === 'shared') throw fail(409, '这个文件夹不能删除')
    }
    const registry = this.registry(); let done = 0; let later = 0
    for (const s of sessions) {
      const archive = (): Promise<void> => registry.archiveSession(s, { stopActivity: true })
      try {
        if (mode === 'archive') await archive()
        else try { await this.erase(s) } catch (error: any) {
          if (!/^(SessionAlreadyOwnedError|WorkspaceSessionReleaseTimeoutError)$/.test(error?.name)) throw error
          await archive(); await this.wait([...new Set([...await this.waiting(), s])]); later++
        }
      } catch (error: any) {
        if (error?.name !== 'WorkspaceUnknownSessionError') throw fail(409, `对话没有删除成功：${error?.message ?? error}`)
      }
      done++
    }
    if (folder && p.folder && await lstat(p.folder).catch(() => null)) {
      // Renaming first is all or nothing: when a program still uses a file in it, nothing is lost.
      const path = await real(p.folder); const aside = `${path}.deleting-${Date.now().toString(36)}`
      try { await rename(path, aside) } catch (error: any) { throw fail(409, `文件夹没有删除，可能有程序正在使用它（${error?.code ?? error}）。${done ? '对话已经处理。' : ''}`) }
      try { await rm(aside, { recursive: true, maxRetries: 5, retryDelay: 200 }) } catch (error: any) { throw fail(409, `文件夹只删除了一部分，剩下的在 ${aside}（${error?.code ?? error}）`) }
    }
    // An entry with nothing left in it only clutters DSH's sidebar. Its folder and other conversations stay when they exist.
    const gone = new Set([...sessions, ...(registry?.archivedSessionIds ?? []).map(String)])
    if (workspace && (folder || sessions.length) && !(workspace.sessionIds ?? []).some((s: string) => !gone.has(String(s)))) await registry.delete(workspace.id).catch(() => {})
    return { sessions: done, later }
  }
}
