import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { load, temp } from './load.mjs'

const M = await load('shared/model.ts'); const { import06 } = await load('shared/import06.ts')
const { diff, applyPatches } = await load('shared/patch.ts'); const { DocStore } = await load('server/store.ts'); const { dshHome } = await load('server/home.ts')
const fresh = () => mkdtempSync(join(temp, 'store-'))
const project = (id, name = id) => ({ id, name, icon: '🧱', ...M.buildPreset('2'), chatW: 420, chatSide: 'right' })

// ── From 0.6 ──
const old = (state, extra = {}) => ({ 'dsh.worktable.projects.v1': JSON.stringify(state), ...extra })
const pane = (...contents) => ({ tabs: contents.map(content => ({ title: 'T', content })), active: contents.length - 1 })
test('0.6 projects keep their windows, tabs, names, order, conversation and folder', () => {
  const r = import06(old({
    layouts: [{ id: 'a', title: '旧名', icon: '🧱', left: pane({ kind: 'builtin', type: 'explorer' }), top: [pane({ kind: 'file', path: 'D:\\p\\a.html' }), pane({ kind: 'file', path: 'D:\\p\\b.md' })], main: [pane({ kind: 'builtin', type: 'terminal' }, { kind: 'builtin', type: 'browser', url: 'example.com' })] }],
    shortcuts: [{ id: 'l', name: '站点', href: 'https://x.com' }, { id: 'bad', href: 'javascript:1' }],
    nameOverrides: { a: '新名' }, bindings: { a: 'session-1', 'wt-console': 'session-c' }, folders: { a: 'D:\\p' }, hidden: ['l'], order: ['l', 'a', 'wt-console'],
  }, { 'dsh.worktable.split.v2': JSON.stringify({ a: { chatW: 500 } }) }))
  const p = r.doc.projects.a
  assert.equal(p.name, '新名'); assert.equal(p.sessionId, 'session-1'); assert.equal(p.folder, 'D:\\p'); assert.equal(p.chatW, 500)
  const wins = M.windowIds(p.tree).map(id => p.wins[id]); assert.deepEqual(wins.map(w => w.tabs.map(t => t.kind)), [['files'], ['page'], ['file'], ['terminal', 'web']])
  assert.equal(wins[3].tabs.find(t => t.id === wins[3].active).url, 'https://example.com')
  assert.deepEqual(r.doc.order, ['l', 'a']); assert.equal(r.doc.links.l.hidden, true); assert.equal(r.doc.links.bad, undefined); assert.equal(r.doc.console.sessionId, 'session-c')
  assert.ok(M.cleanDoc(r.doc))
})
test('Unreadable 0.6 data is an error, not an empty list', () => {
  assert.throws(() => import06({ 'dsh.worktable.projects.v1': '{"layouts":[' }), /unreadable/); assert.equal(import06({}), null)
})
test('A 0.6 project whose layout is damaged still comes over', () => {
  const r = import06(old({ layouts: [{ id: 'x', title: 'X', main: 'broken' }], bindings: { x: 's' } })); assert.equal(r.doc.projects.x.name, 'X'); assert.equal(r.doc.projects.x.sessionId, 's')
})

// ── Changes from several places ──
test('Changes to different windows from two browsers both survive', () => {
  const p = project('p'); const [a, b] = M.windowIds(p.tree); const base = { ...M.emptyDoc(), projects: { p } }
  const one = { ...base, projects: { p: M.openTab(p, a, { kind: 'web', title: '', url: 'https://a.com' }) } }; const two = { ...base, projects: { p: M.openTab(p, b, { kind: 'web', title: '', url: 'https://b.com' }) } }
  const merged = applyPatches(applyPatches(base, diff(base, one)), diff(base, two))
  assert.equal(merged.projects.p.wins[a].tabs.length, 1); assert.equal(merged.projects.p.wins[b].tabs.length, 1)
})
test('A late change to a deleted project does not bring it back; prototype keys are refused', () => {
  const p = project('p'); const base = { ...M.emptyDoc(), projects: { p } }; const gone = applyPatches(base, [{ path: ['projects', 'p'] }])
  assert.equal(applyPatches(gone, [{ path: ['projects', 'p', 'name'], value: 'x' }]).projects.p, undefined)
  for (const path of [['__proto__', 'x'], ['projects', 'constructor', 'x'], [], ['rev']]) assert.throws(() => applyPatches(base, [{ path, value: 1 }]))
})

// ── The file ──
test('Parallel saves are all kept, and a new process reads them', async () => {
  const dir = fresh(); const s = new DocStore(dir); await s.initialize(null)
  await Promise.all(Array.from({ length: 30 }, (_, i) => s.patch([{ path: ['projects', 'p' + i], value: project('p' + i) }])))
  const again = new DocStore(dir); await again.load(); assert.equal(Object.keys(again.get().projects).length, 30); assert.equal(again.get().rev, s.get().rev)
  assert.deepEqual(readdirSync(dir).filter(x => x.endsWith('.tmp')), [])
})
test('A damaged file is set aside and the version before the last save comes back', async () => {
  const dir = fresh(); const s = new DocStore(dir); await s.initialize(null)
  await s.patch([{ path: ['projects', 'p'], value: project('p') }]); await s.patch([{ path: ['projects', 'q'], value: project('q') }])
  const damaged = readFileSync(join(dir, 'worktable.json'), 'utf8').slice(0, 200); writeFileSync(join(dir, 'worktable.json'), damaged)
  const next = new DocStore(dir); await next.load(); assert.ok(next.get().projects.p); assert.match(next.problem, /损坏/)
  const aside = readdirSync(dir).find(x => x.startsWith('worktable.damaged')); assert.equal(readFileSync(join(dir, aside), 'utf8'), damaged)
})
test('A file that cannot be read stops everything instead of starting empty', async () => {
  const dir = fresh(); mkdirSync(join(dir, 'worktable.json')); const s = new DocStore(dir)
  await assert.rejects(s.load(), /无法读取/); await assert.rejects(s.initialize(null)); assert.equal(s.get(), null)
})
test('Initializing twice keeps the first document', async () => {
  const s = new DocStore(fresh()); await s.initialize({ ...M.emptyDoc(), projects: { p: project('p') } }); await s.initialize(null); assert.ok(s.get().projects.p)
})
test('A failed save is reported and not kept in memory', async () => {
  const dir = fresh(); const s = new DocStore(dir); await s.initialize(null)
  s.save = async () => { throw new Error('disk full') }
  await assert.rejects(s.patch([{ path: ['projects', 'p'], value: project('p') }]), /disk full/); assert.equal(s.get().projects.p, undefined)
})
test('A waiting browser hears the next change at once', async () => {
  const s = new DocStore(fresh()); await s.initialize(null); const t = Date.now(); const heard = s.wait(5000, new AbortController().signal)
  await s.patch([{ path: ['sort'], value: 'recent' }]); await heard; assert.ok(Date.now() - t < 1000)
})
test('The data folder follows DSH_HOME', () => {
  assert.equal(dshHome({ DSH_HOME: '  ' }), resolve(homedir(), '.dsh')); assert.equal(dshHome({}), resolve(homedir(), '.dsh'))
  assert.equal(dshHome({ DSH_HOME: '~/x' }), resolve(homedir(), 'x')); assert.equal(dshHome({ DSH_HOME: '~\\x' }), resolve(homedir(), 'x')); assert.equal(dshHome({ DSH_HOME: 'rel' }), resolve('rel')); assert.ok(!existsSync('rel'))
})

test('The glow background and the light default 0.6 stored with it are dropped; chosen colours stay', () => {
  const look = (l) => M.cleanDoc({ ...M.emptyDoc(), console: { ...M.emptyDoc().console, sessionId: 's', look: l } }).console
  const old = look({ bg: 'glow', hsl: { plain: { h: -146, s: 26, l: 95 }, glow: { h: 1, s: 2, l: 3 } } })
  assert.equal(old.look.bg, 'plain'); assert.deepEqual(old.look.hsl, {}); assert.equal(old.sessionId, 's'); assert.equal(old.chat, undefined)
  assert.deepEqual(look({ bg: 'plain', hsl: { plain: { h: 10, s: 20, l: 30 } } }).look.hsl, { plain: { h: 10, s: 20, l: 30 } })
  assert.equal(look({ bg: 'photo', photoId: 'x' }).look.bg, 'photo')
})
