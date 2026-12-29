/** Routes of the built plugin. WT_SERVER points at the installed lib/index.js during packaging. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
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
  for (const peer of [agent, { principal: {} }, {}]) for (const path of ['/state', '/page', '/folder']) { const r = await call(h, '/api/worktable' + path, { body: { path: dir }, peer }); assert.equal(r.status, 403); assert.equal(r.read, false) }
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
