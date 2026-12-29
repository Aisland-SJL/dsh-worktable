/** The one owner of the Worktable file: validated, atomic, backed up, and never silently emptied. */
import { copyFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cleanDoc, emptyDoc, type Doc } from '../shared/model'
import { applyPatches, type Patch } from '../shared/patch'

const FILE = 'worktable.json'
const KEEP_BACKUPS = 14
/** The version before the last save. Newer than any daily backup, so recovery tries it first. */
const PREVIOUS = 'worktable.previous.json'

export class DocStore {
  private doc: Doc | null = null
  /** Shown in the UI until the next successful save. */
  problem: string | null = null
  private loading: Promise<void> | undefined
  private writing: Promise<void> = Promise.resolve()
  private lastBackupDay = ''
  private readonly waiters = new Set<() => void>()

  constructor(readonly dir: string, private readonly warn: (message: string) => void = () => {}) {}

  load(): Promise<void> { return this.loading ??= this.read() }

  private async read(): Promise<void> {
    const file = join(this.dir, FILE)
    let raw: string
    try { raw = await readFile(file, 'utf8') } catch (error: any) {
      if (error?.code === 'ENOENT') return
      // Unreadable is not empty. Refuse to start a new document over data that may still be there.
      this.loading = undefined
      throw new Error(`无法读取工作台数据：${error?.message ?? error}`)
    }
    const doc = parse(raw)
    if (doc) { this.doc = doc; return }
    const aside = join(this.dir, `worktable.damaged-${Date.now()}.json`)
    await rename(file, aside)
    this.warn(`Worktable data was damaged and moved to ${aside}`)
    for (const from of [join(this.dir, PREVIOUS), ...(await this.backups()).map(name => join(this.dir, 'backups', name))]) {
      const saved = parse(await readFile(from, 'utf8').catch(() => ''))
      if (!saved) continue
      const when = await stat(from).then(s => s.mtime.toLocaleString(), () => '')
      this.doc = { ...saved, rev: saved.rev + 1 }
      this.problem = `数据文件损坏，已恢复到 ${when} 的版本。损坏的文件保留在 ${aside}`
      await this.save()
      return
    }
    this.problem = `数据文件损坏，也没有可用的备份。损坏的文件保留在 ${aside}`
  }

  private async backups(): Promise<string[]> {
    const names = await readdir(join(this.dir, 'backups')).catch(() => [] as string[])
    return names.filter(n => n.endsWith('.json')).sort().reverse()
  }

  get(): Doc | null { return this.doc }

  /** Create the document once: from an import, or empty. A second caller gets the existing one. */
  async initialize(input: unknown): Promise<Doc> {
    await this.load()
    if (this.doc) return this.doc
    const doc = input === undefined || input === null ? emptyDoc() : cleanDoc(input)
    if (!doc) throw new Error('导入的数据无法识别')
    this.doc = { ...doc, rev: 1 }
    await this.save()
    this.notify()
    return this.doc
  }

  async patch(patches: readonly Patch[]): Promise<Doc> {
    return this.update(doc => applyPatches(doc, patches))
  }

  async update(change: (doc: Doc) => Doc): Promise<Doc> {
    await this.load()
    if (!this.doc) throw new Error('工作台尚未初始化')
    const next = cleanDoc(change(this.doc))
    if (!next) throw new Error('这次修改会损坏数据，已拒绝')
    const before = this.doc
    this.doc = { ...next, rev: before.rev + 1 }
    try { await this.save() } catch (error) {
      // Memory must not claim what the disk does not have.
      if (this.doc?.rev === before.rev + 1) this.doc = { ...before, rev: before.rev + 2 }
      this.notify()
      throw error
    }
    this.notify()
    return this.doc
  }

  private save(): Promise<void> {
    const run = async (): Promise<void> => {
      const doc = this.doc
      if (!doc) return
      await mkdir(join(this.dir, 'backups'), { recursive: true })
      const text = JSON.stringify(doc, null, 1)
      const temp = join(this.dir, `.${FILE}.${process.pid}.tmp`)
      const handle = await open(temp, 'w')
      try { await handle.writeFile(text, 'utf8'); await handle.sync() } finally { await handle.close() }
      const day = new Date().toISOString().slice(0, 10)
      if (day !== this.lastBackupDay) {
        // The first save of a day keeps the previous state, so one bad day cannot erase the good copy.
        const previous = await readFile(join(this.dir, FILE), 'utf8').catch(() => '')
        if (parse(previous)) await writeFile(join(this.dir, 'backups', `${day}.json`), previous, { encoding: 'utf8', flag: 'wx' }).catch(() => {})
        this.lastBackupDay = day
        for (const old of (await this.backups()).slice(KEEP_BACKUPS)) await rm(join(this.dir, 'backups', old), { force: true })
      }
      await copyFile(join(this.dir, FILE), join(this.dir, PREVIOUS)).catch(() => {})
      await renameRetry(temp, join(this.dir, FILE))
    }
    return this.writing = this.writing.catch(() => {}).then(run)
  }

  notify(): void { for (const fn of [...this.waiters]) fn() }

  /** Resolve at the next change, after `ms`, or when the request goes away. */
  wait(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = (): void => { clearTimeout(timer); this.waiters.delete(done); signal.removeEventListener('abort', done); resolve() }
      const timer = setTimeout(done, ms)
      this.waiters.add(done)
      signal.addEventListener('abort', done, { once: true })
      if (signal.aborted) done()
    })
  }
}

function parse(raw: string): Doc | null {
  try { return cleanDoc(JSON.parse(raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw)) } catch { return null }
}
/** Windows can briefly lock a file that a scanner or sync client is reading. */
async function renameRetry(from: string, to: string): Promise<void> {
  for (let i = 0; ; i++) {
    try { await rename(from, to); return } catch (error: any) {
      if (i >= 6 || !['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error
      await new Promise(r => setTimeout(r, 30 * 2 ** i))
    }
  }
}
