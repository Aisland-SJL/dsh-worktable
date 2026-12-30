/** Routes of the built plugin. WT_SERVER points at the installed lib/index.js during packaging. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { load, temp } from './load.mjs'

process.env.DSH_HOME = join(temp, 'home')
const server = process.env.WT_SERVER ? await import(pathToFileURL(resolve(process.env.WT_SERVER)).href) : await load('index.ts')
const owner = { principal: { kind: 'owner' } }; const agent = { principal: { kind: 'agent' } }
function boot(connection) {
  const routes = new Map(); const offs = []; const events = []
  const ctx = { get: k => k === 'connection' ? connection : undefined, inject() {}, on: (...a) => { events.push(a) }, logger: { warn() {} }, effect: (fn) => { const off = fn(); if (off) offs.push(off) }, webServer: { register: (r) => { routes.set(r.path, r); return () => routes.delete(r.path) } } }
  server.apply(ctx); return { routes, events, close: () => offs.reverse().forEach(f => f()) }
}
async function call(h, path, { body, peer = owner, method = body === undefined ? 'GET' : 'POST' } = {}) {
  const url = new URL(path, 'http://h'); const route = h.routes.get(url.pathname) ?? [...h.routes.values()].find(r => r.kind === 'prefix' && url.pathname.startsWith(r.path + '/'))
  let read = false; const req = Readable.from((function* () { read = true; yield Buffer.from(JSON.stringify(body ?? {})) })()); Object.assign(req, { method, url: path, headers: {} })
  const out = { status: 0, headers: {}, body: '' }; const res = { writeHead(s, hd) { out.status = s; out.headers = hd }, end(b) { out.body = b?.toString() ?? ''; this.writableEnded = true }, on() {} }
  await route.handler(req, res, peer); out.read = read; try { out.json = JSON.parse(out.body) } catch { /* not JSON */ } return out
}
test('Only health and the random preview addresses are open', () => {
  const h = boot(); for (const [path, r] of h.routes) assert.equal(r.auth, path === server.HEALTH_PATH || path.endsWith('/preview-static') ? 'anonymous' : 'required', path)
  assert.deepEqual(h.events.find(([n]) => n === 'webserver/authorize')[2], { prepend: true }, 'DSH 0.4 ignores the old boolean'); h.close(); assert.equal(h.routes.size, 0)
})
test('Anyone but the owner is refused before the request is read', async () => {
  const h = boot({ admit: () => ({ peer: owner }) }); const dir = join(temp, 'refused')
  for (const peer of [agent, { principal: {} }, {}]) for (const path of ['/state', '/page', '/folder', '/remove-info', '/remove']) { const r = await call(h, '/api/worktable' + path, { body: { path: dir }, peer }); assert.equal(r.status, 403); assert.equal(r.read, false) }
  assert.equal(existsSync(dir), false); h.close()
})
test('State: create once, change, and reject a broken change', async () => {
  const h = boot(); assert.equal((await call(h, '/api/worktable/state')).json.doc, null)
  await call(h, '/api/worktable/state', { body: { init: null } }); const r = await call(h, '/api/worktable/state', { body: { patches: [{ path: ['sort'], value: 'recent' }] } }); assert.equal(r.json.rev, 2)
  assert.equal((await call(h, '/api/worktable/state?since=1')).json.doc.sort, 'recent'); assert.equal((await call(h, '/api/worktable/state', { body: { patches: 'x' } })).status, 400); h.close()
})
test('A page is served from its own address with a sandbox; its neighbours load, other folders and hidden files do not', async () => {
  const h = boot(); const dir = join(temp, 'site'); mkdirSync(join(dir, 'sub'), { recursive: true }); writeFileSync(join(dir, 'a b.html'), '<head></head><p>hi'); writeFileSync(join(dir, 'x.js'), 'X'); writeFileSync(join(dir, '.env'), 'secret'); writeFileSync(join(temp, 'outside.txt'), 'no')
  const page = join(dir, 'a b.html'); await call(h, '/api/worktable/page', { body: { path: page, data: { k: 'v' } } }); const { url, token } = (await call(h, '/api/worktable/page', { body: { path: page, theme: { dark: true } } })).json
  const r = await call(h, url, { peer: undefined }); assert.equal(r.status, 200); assert.match(r.body, /<p>hi/); assert.match(r.body, /"k":"v"/)
  assert.match(r.headers['content-security-policy'], /sandbox allow-scripts/); assert.doesNotMatch(r.headers['content-security-policy'], /same-origin/); assert.equal(r.headers['access-control-allow-origin'], '*')
  const base = url.slice(0, url.lastIndexOf('/')); assert.equal((await call(h, base + '/x.js', { peer: undefined })).body, 'X')
  for (const bad of ['/..%2Foutside.txt', '/.env', '/%2e%2e/outside.txt']) assert.equal((await call(h, base + bad, { peer: undefined })).status, 404, bad)
  assert.equal((await call(h, url, { peer: undefined, method: 'POST', body: {} })).status, 405); await call(h, '/api/worktable/page', { body: { revoke: token } }); assert.equal((await call(h, url, { peer: undefined })).status, 404); h.close()
})
test('A folder is created only inside one that exists', async () => {
  const h = boot(); const dir = join(temp, 'made'); assert.equal((await call(h, '/api/worktable/folder', { body: { path: dir } })).json.path, dir); assert.equal((await call(h, '/api/worktable/folder', { body: { path: dir } })).status, 200)
  assert.equal((await call(h, '/api/worktable/folder', { body: { path: join(temp, 'no', 'such') } })).status, 400); assert.equal((await call(h, '/api/worktable/folder', { body: { path: 'relative' } })).status, 400); h.close()
})
test('Sandboxed pages may read previews; the host check still runs and nothing else is relaxed', () => {
  const seen = []; const ctx = { get: () => ({ isTrustedRequest: (f) => { seen.push(f); return f.headers.host === 'ok' } }) }; const headers = { 'sec-fetch-site': 'cross-site', origin: 'null', host: 'ok' }
  const ask = (path, extra = {}, policy = 'anonymous') => server.sandboxedPreviewAdmission(ctx, { method: 'GET', url: new URL('http://ok' + path), headers, ...extra }, policy)
  assert.deepEqual(ask('/api/worktable/preview-static/t/a'), { kind: 'allow' }); assert.equal(seen.at(-1).headers['sec-fetch-site'], undefined); assert.equal(seen.at(-1).headers.host, 'ok')
  assert.equal(ask('/api/worktable/preview-static/t/a', { headers: { ...headers, host: 'evil' } }), undefined); assert.equal(ask('/api/worktable/preview-static/t/a', { method: 'POST' }), undefined); assert.equal(ask('/api/worktable/preview-static/t/a', {}, 'required'), undefined)
  for (const path of ['/api/worktable/state', '/api/worktable/page', '/api/worktable/preview-staticX/a', '/']) assert.equal(ask(path), undefined, path); assert.equal(server.sandboxedPreviewAdmission({ get: () => ({}) }, { url: 'http://ok/api/worktable/preview-static/t/a' }, 'anonymous'), undefined)
})

const R = await load('server/remove.ts'); const M = await load('shared/model.ts')
function deletion({ archive = false } = {}) {
  const root = join(temp, 'del-' + Math.random().toString(36).slice(2)); const make = (n) => { const d = join(root, n); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'a.txt'), 'hello'); return d }
  const mine = make('mine'); const spaces = [{ id: 'w1', path: mine, sessionIds: ['s1', 's2'] }]; const log = []
  const act = (n) => async (s) => { log.push([n, s]); if (n === 'delete') for (const w of spaces) w.sessionIds = w.sessionIds.filter(x => x !== s) }
  const registry = { archivedSessionIds: [], list: () => spaces, delete: async (id) => { log.push(['workspace', id]); spaces.splice(spaces.findIndex(w => w.id === id), 1); return true }, archiveSession: act('archive'), ...(archive ? {} : { deleteSession: act('delete') }) }
  const p = (id, folder, sessionId) => ({ id, name: id, icon: '🧱', folder, sessionId, ...M.buildPreset('1'), chatW: 420, chatSide: 'right' })
  const doc = { ...M.emptyDoc(), projects: { a: p('a', mine, 's1') }, order: ['a'] }; const data = join(root, 'dsh'); mkdirSync(data)
  return { root, mine, make, spaces, log, doc, p, data, r: new R.Remover(() => registry, data, join(data, 'later.json')), registry }
}
test('Deleting removes exactly the chosen conversations and folder', async () => {
  const x = deletion(); const info = await x.r.info(x.doc, 'a'); assert.equal(info.mode, 'delete'); assert.equal(info.folder.files, 1); assert.equal(info.folder.bytes, 5); assert.equal(info.folder.blocked, undefined)
  await x.r.remove(x.doc, 'a', ['s1'], false); assert.deepEqual(x.log, [['delete', 's1']]); assert.ok(existsSync(x.mine), 'the folder was not chosen')
  await x.r.remove(x.doc, 'a', ['s2'], true); assert.ok(!existsSync(x.mine)); assert.deepEqual(x.log.slice(1), [['delete', 's2'], ['workspace', 'w1']]); assert.deepEqual(readdirSync(x.root).filter(n => n.startsWith('mine')), [])
})
test('A conversation DSH holds open is archived now and deleted at the next start, unless it was taken back', async () => {
  const x = deletion(); const g = x.registry; const real = g.deleteSession; g.archivedSessionIds = []; g.archiveSession = async id => { x.log.push(['archive', id]); g.archivedSessionIds.push(id) }
  g.deleteSession = async () => { throw Object.assign(new Error('held'), { name: 'SessionAlreadyOwnedError' }) }
  assert.deepEqual(await x.r.remove(x.doc, 'a', ['s1', 's2'], false), { sessions: 2, later: 2 }); assert.deepEqual(x.log.slice(0, 2), [['archive', 's1'], ['archive', 's2']])
  await x.r.finish(); assert.ok(existsSync(join(x.data, 'later.json')), 'still held: tried again next time')
  const cache = join(x.data, 'storages', 'session_projcache', 'sessions'); mkdirSync(cache, { recursive: true }); for (const id of ['s1', 's2']) writeFileSync(join(cache, id + '.json'), '{}')
  g.archivedSessionIds = ['s1']; g.deleteSession = real; x.log.length = 0; await x.r.finish(); assert.deepEqual(readdirSync(cache), ['s2.json']); assert.deepEqual(x.log, [['delete', 's1']]); assert.ok(!existsSync(join(x.data, 'later.json')))
  g.deleteSession = async () => { throw new Error('disk') }; await assert.rejects(x.r.remove(x.doc, 'a', ['s1'], false), /disk/)
})
test('DSH 0.3 archives instead, and an entry with only archived conversations goes too', async () => {
  const x = deletion({ archive: true }); assert.equal((await x.r.info(x.doc, 'a')).mode, 'archive'); await x.r.remove(x.doc, 'a', ['s1', 's2'], false); assert.deepEqual(x.log, [['archive', 's1'], ['archive', 's2'], ['workspace', 'w1']]); assert.ok(existsSync(x.mine))
})
test('Nothing of another project, of the system or of DSH can be deleted', async () => {
  const x = deletion(); x.doc.projects.b = x.p('b', join(x.mine, 'inner'), 's2'); mkdirSync(join(x.mine, 'inner'))
  await assert.rejects(x.r.remove(x.doc, 'a', ['s2'], false), /不属于/); await assert.rejects(x.r.remove(x.doc, 'a', ['s9'], false), /不属于/); assert.equal((await x.r.info(x.doc, 'a')).folder.blocked, 'shared'); await assert.rejects(x.r.remove(x.doc, 'a', ['s1'], true), /不能删除/)
  assert.deepEqual(x.log, [], 'a refusal comes before any deletion'); assert.ok(existsSync(join(x.mine, 'a.txt')))
  for (const path of [homedir(), resolve(homedir(), '..'), resolve('/'), x.data, x.root, join(homedir(), 'Documents')]) { if (existsSync(path)) assert.equal(await R.refusal(path, x.data, []), 'protected', path) }
  assert.equal(await R.refusal(join(x.root, 'none'), x.data, []), 'missing'); assert.equal(await R.refusal(x.make('free'), x.data, [x.mine]), undefined)
  assert.ok(R.within('/a/b', '/a/b/c')); assert.ok(!R.within('/a/b', '/a/bc')); assert.ok(R.within('/a/b', '/a/b/..c'))
})
