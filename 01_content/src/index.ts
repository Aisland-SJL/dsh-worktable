/** dsh-worktable, Host side: one data file, sandboxed page previews, and one agent tool. */
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { mkdir, stat } from 'node:fs/promises'
import { cleanTheme, MAX_PAGE_DATA, PageData, preparePage, type PageTheme } from './server/pages'
import { createPreviewFiles, PREVIEW_CSP, PREVIEW_PREFIX } from './server/previewFiles'
import { rejectionText, routeRejection } from './server/requestAuth'
import { dshHome } from './server/home'
import { Remover } from './server/remove'
import { DocStore } from './server/store'
import { PageReports, registerTool } from './server/tool'
import { isAbs } from './shared/model'
// @ts-ignore text loader
import skinCss from '../template/dshell.css'
// @ts-ignore text loader
import skinHtml from '../template/dshell.html'
// @ts-ignore binary loader
import sea from '../template/sea.jpg'

declare const __WT_VERSION__: string
export const VERSION = typeof __WT_VERSION__ === 'undefined' ? 'dev' : __WT_VERSION__
export const name = 'dsh-worktable'
export const inject = ['webServer', 'sessions']
const API = '/api/worktable'
export const HEALTH_PATH = API + '/health'
const POLL_MS = 25_000

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8', map: 'application/json; charset=utf-8',
  md: 'text/markdown; charset=utf-8', txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8', xml: 'application/xml; charset=utf-8', pdf: 'application/pdf',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm',
}
const typeOf = (path: string): string => TYPES[(path.split('.').pop() ?? '').toLowerCase()] ?? 'application/octet-stream'

class HttpError extends Error { constructor(readonly status: number, message: string) { super(message) } }

function json(res: any, status: number, body: unknown): void {
  if (res.writableEnded || res.destroyed) return
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}
async function body(req: any, max = 8 * 1024 * 1024): Promise<any> {
  const chunks: Buffer[] = []; let size = 0
  for await (const chunk of req) {
    const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    if ((size += data.length) > max) throw new HttpError(413, '内容太大')
    chunks.push(data)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { throw new HttpError(400, '请求格式不正确') }
}

/**
 * DSH refuses cross-site requests on every route, and every request of a sandboxed page counts as one.
 * Only for GET/HEAD on our random read-only preview addresses, let the Host's own trust check decide
 * without the two headers such a page cannot avoid. Everything else is left to DSH.
 */
export function sandboxedPreviewAdmission(ctx: any, request: any, policy: unknown): { kind: 'allow' } | undefined {
  if (policy !== 'anonymous' || !request || typeof request !== 'object') return undefined
  const method = String(request.method ?? 'GET').toUpperCase()
  if (method !== 'GET' && method !== 'HEAD') return undefined
  try {
    const pathname = request.url instanceof URL ? request.url.pathname : new URL(String(request.url ?? ''), 'http://dsh.internal').pathname
    if (!pathname.startsWith(PREVIEW_PREFIX + '/')) return undefined
    const connection = typeof ctx.get === 'function' ? ctx.get('connection') : undefined
    if (typeof connection?.isTrustedRequest !== 'function') return undefined
    const headers: Record<string, unknown> = { ...(request.headers ?? {}) }
    delete headers['sec-fetch-site']
    delete headers.origin
    return connection.isTrustedRequest({ ...request, url: request.url instanceof URL ? request.url.href : request.url, headers }) ? { kind: 'allow' } : undefined
  } catch { return undefined }
}

export function apply(ctx: any): void {
  const warn = (message: string): void => { ctx.logger?.warn?.('[dsh-worktable] ' + message) }
  const web = ctx.webServer
  if (!web) { warn('no web server in this profile; Worktable is off'); return }

  const dir = join(dshHome(), 'worktable')
  const store = new DocStore(dir, warn)
  const data = new PageData(join(dir, 'pages'))
  const reports = new PageReports()
  let registry: any
  const remover = new Remover(() => registry, dshHome(), join(dir, 'delete-on-start.json'))
  ctx.inject(['workspaceRegistry'], (c: any) => { registry = c.workspaceRegistry; void remover.finish().catch(error => warn('deleting conversations: ' + (error?.message ?? error))) })
  const previews = createPreviewFiles()
  /** Entry page of each preview address, so only that file gets the prelude and its saved data. */
  const entries = new Map<string, { path: string; theme: PageTheme }>()
  const stop = new AbortController()
  ctx.effect(() => () => { stop.abort(); previews.clear(); entries.clear() }, 'dsh-worktable: runtime')

  // Object form: DSH 0.4 ignores the old boolean and would run its own check first.
  try { ctx.on('webserver/authorize', (request: any, policy: unknown) => sandboxedPreviewAdmission(ctx, request, policy), { prepend: true }) } catch (error) { warn('page preview admission unavailable: ' + error) }
  void registerTool(ctx, store, reports).catch(error => warn('agent tool unavailable: ' + (error?.message ?? error)))

  type Handler = (req: any, res: any, url: URL) => unknown
  const route = (path: string, methods: string[], handler: Handler, options: { kind?: 'prefix'; open?: boolean } = {}): void => {
    ctx.effect(() => web.register({
      kind: options.kind ?? 'exact', path, auth: options.open ? 'anonymous' : 'required',
      handler: async (req: any, res: any, peer?: unknown) => {
        try {
          if (!options.open) {
            const rejected = await routeRejection(ctx, req, peer)
            if (rejected !== undefined) { json(res, rejected, { error: rejectionText(rejected) }); return }
          }
          if (!methods.includes(req.method)) { json(res, 405, { error: 'method not allowed' }); return }
          await handler(req, res, new URL(req.url ?? '/', 'http://dsh.internal'))
        } catch (error: any) {
          const status = error?.status ?? (error?.code === 'ENOENT' ? 404 : error?.code === 'EACCES' || error?.code === 'EPERM' ? 403 : 500)
          if (status === 500) warn(`${path}: ${error?.stack ?? error}`)
          json(res, status, { error: String(error?.message ?? error) })
        }
      },
    }), 'dsh-worktable: ' + path)
  }

  route(HEALTH_PATH, ['GET', 'HEAD'], (_req, res) => json(res, 200, { plugin: name, version: VERSION, ok: true }), { open: true })

  // One document. GET waits for the next change; POST sends key-level changes.
  const reply = (res: any): void => json(res, 200, { doc: store.get(), problem: store.problem, version: VERSION, home: homedir(), sep })
  route(API + '/state', ['GET', 'POST'], async (req, res, url) => {
    if (req.method === 'POST') {
      const input = await body(req)
      if ('init' in input) { await store.initialize(input.init); reply(res); return }
      if (!Array.isArray(input.patches) || input.patches.length > 2000) throw new HttpError(400, '请求格式不正确')
      const doc = await store.patch(input.patches)
      json(res, 200, { rev: doc.rev })
      return
    }
    await store.load()
    const since = url.searchParams.get('since')
    if (since !== null && store.get()?.rev === Number(since)) {
      const gone = new AbortController()
      res.on?.('close', () => gone.abort())
      await store.wait(POLL_MS, AbortSignal.any([gone.signal, stop.signal]))
      if (gone.signal.aborted) return
      if (store.get()?.rev === Number(since)) { json(res, 200, { rev: Number(since) }); return }
    }
    reply(res)
  })

  route(API + '/page', ['POST'], async (req, res) => {
    const input = await body(req, MAX_PAGE_DATA * 2)
    if (typeof input.revoke === 'string') { previews.revoke(input.revoke); entries.delete(input.revoke); json(res, 200, { ok: true }); return }
    const path = input.path
    if (typeof path !== 'string' || !isAbs(path)) throw new HttpError(400, '缺少页面路径')
    if (input.data !== undefined) { await data.write(resolve(path), input.data); json(res, 200, { ok: true }); return }
    if (input.report) {
      const errors = (Array.isArray(input.report.errors) ? input.report.errors : []).filter((e: unknown) => typeof e === 'string').slice(0, 12).map((e: string) => e.slice(0, 600))
      reports.push(path, { at: Date.now(), errors, empty: input.report.empty === true })
      json(res, 200, { ok: true }); return
    }
    const file = resolve(path)
    const info = await stat(file)
    if (!info.isFile()) throw new HttpError(404, '这不是一个文件')
    const token = await previews.mount(dirname(file))
    entries.set(token, { path: file, theme: cleanTheme(input.theme) })
    for (const old of [...entries.keys()].slice(0, Math.max(0, entries.size - 256))) entries.delete(old)
    json(res, 200, { token, url: `${PREVIEW_PREFIX}/${token}/${encodeURIComponent(basename(file))}` })
  })

  route(PREVIEW_PREFIX, ['GET', 'HEAD'], async (req, res, url) => {
    // Opaque-origin pages see only "failed to fetch" unless refusals also carry this header.
    const send = (status: number, type: string, content: unknown, extra: Record<string, string> = {}): void => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...extra })
      res.end(req.method === 'HEAD' ? undefined : content)
    }
    const refuse = (status: number, error: string): void => send(status, TYPES.json!, JSON.stringify({ error }))
    try {
      const [token = '', ...segments] = url.pathname.slice(PREVIEW_PREFIX.length + 1).split('/').map(decodeURIComponent)
      const file = await previews.file(token, segments.filter(Boolean), req.method === 'HEAD')
      if (!file) { refuse(404, 'not found, or this preview has expired'); return }
      const entry = entries.get(token)
      let content: Buffer | string | undefined = file.data
      if (content && entry && basename(file.path) === basename(entry.path) && segments.filter(Boolean).length === 1 && /\.html?$/i.test(file.path)) {
        content = preparePage(content.toString('utf8').replace(/^\uFEFF/, ''), await data.read(entry.path), entry.theme, skinCss)
      }
      send(200, typeOf(file.path), content, { 'content-security-policy': PREVIEW_CSP })
    } catch (error: any) { refuse(error?.status === 413 ? 413 : 404, error?.status === 413 ? 'file too large' : 'preview unavailable') }
  }, { kind: 'prefix', open: true })

  route(API + '/template', ['GET'], (_req, res, url) => {
    const css = url.pathname.endsWith('.css')
    res.writeHead(200, { 'content-type': css ? TYPES.css : TYPES.html, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(css ? {} : { 'content-security-policy': PREVIEW_CSP }) })
    res.end(css ? skinCss : skinHtml)
  }, { kind: 'prefix' })

  route(API + '/asset/sea.jpg', ['GET', 'HEAD'], (req, res) => {
    res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=604800', 'content-length': String(sea.byteLength) })
    res.end(req.method === 'HEAD' ? undefined : Buffer.from(sea))
  })

  // What deleting a project would take with it, and doing it. The project itself is taken out by the browser afterwards.
  const current = async (): Promise<NonNullable<ReturnType<DocStore['get']>>> => { await store.load(); const doc = store.get(); if (!doc) throw new HttpError(409, '还没有项目数据'); return doc }
  route(API + '/remove-info', ['POST'], async (req, res) => { json(res, 200, await remover.info(await current(), String((await body(req)).id))) })
  route(API + '/remove', ['POST'], async (req, res) => {
    const input = await body(req)
    if (!Array.isArray(input.sessions) || input.sessions.length > 500 || input.sessions.some((x: unknown) => typeof x !== 'string')) throw new HttpError(400, '请求格式不正确')
    const doc = await current(); const folder = doc.projects[String(input.id)]?.folder
    const done = await remover.remove(doc, String(input.id), input.sessions, input.folder === true)
    if (input.folder === true && folder) await data.forget(folder)
    json(res, 200, done)
  })

  // Create one folder inside an existing one. Never creates a chain of folders from a typo.
  route(API + '/folder', ['POST'], async (req, res) => {
    const { path } = await body(req)
    if (typeof path !== 'string' || !isAbs(path)) throw new HttpError(400, '缺少文件夹路径')
    const target = resolve(path)
    const now = await stat(target).catch(() => null)
    if (now && !now.isDirectory()) throw new HttpError(400, '这个路径是文件，不是文件夹')
    if (!now) {
      // Only the last part is created, so a mistyped path does not leave a trail of folders.
      if (!(await stat(dirname(target)).catch(() => null))?.isDirectory()) throw new HttpError(400, '上级文件夹不存在')
      await mkdir(target)
    }
    json(res, 200, { path: target })
  })
}
