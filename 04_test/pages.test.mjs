import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { load, temp } from './load.mjs'

const P = await load('server/pages.ts'); const T = await load('server/tool.ts'); const { DocStore } = await load('server/store.ts'); const M = await load('shared/model.ts')
const theme = { dark: true, vars: { '--x': '1px' } }

test('A script that cannot compile is named with its line; modules, JSON and external scripts are left alone', () => {
  const html = '<html>\n<body>\n<script>\nlet a = 1;\nlet b == 2;\n</script>'
  const [error] = P.scriptErrors(html); assert.match(error, /第 5 行/)
  assert.deepEqual(P.scriptErrors('<script type="module">import x from "y"</script><script type="application/json">{oops</script><script src="a.js">x y</script><script>ok()</script>'), [])
})
test('The prelude comes first, carries the saved data safely and answers the skin link inline', () => {
  const out = P.preparePage('<!doctype html><html><head><title>t</title><link rel="stylesheet" href="/api/worktable/template/dshell.css"></head>', { k: '</script><b>' }, theme, '.skin{}')
  assert.ok(out.indexOf('<script>') < out.indexOf('<title>')); assert.ok(!out.includes('</script><b>')); assert.ok(out.includes('<style>.skin{}</style>')); assert.ok(!out.includes('dshell.css'))
  assert.ok(P.preparePage('plain text', {}, theme, '').endsWith('plain text'))
})
test('The page storage behaves like localStorage and reports what it holds', () => {
  const sent = []; const window = {}; const none = () => {}
  const sandbox = Object.assign(window, { window, parent: { postMessage: m => sent.push(m) }, addEventListener: none, setTimeout: (f) => { f(); return 0 }, clearTimeout: none, document: { addEventListener: none, documentElement: { dataset: {}, style: { setProperty: none } } } })
  const code = /<script>([\s\S]*?)<\/script>/.exec(P.preparePage('', { a: '1' }, theme, ''))[1]
  runInNewContext(code + `;localStorage.setItem('b',2);localStorage.c='3';delete localStorage.a;result=JSON.stringify([localStorage.getItem('b'),localStorage.c,localStorage.a===undefined,localStorage.length,Object.keys(localStorage),localStorage.getItem('zz'),alert('x')===undefined])`, sandbox)
  assert.deepEqual(JSON.parse(sandbox.result), ['2', '3', true, 2, ['b', 'c'], null, true])
  assert.deepEqual({ ...sent.filter(m => m.wt === 'data').at(-1).data }, { b: '2', c: '3' })
})
test('Saved page data is separate for each page, limited, and survives a restart', async () => {
  const dir = mkdtempSync(join(temp, 'pages-')); const d = new P.PageData(dir)
  await Promise.all([1, 2, 3].map(i => d.write('/a.html', { n: String(i), bad: 4 }))); await d.write('/b.html', { n: 'b' })
  assert.deepEqual(await new P.PageData(dir).read('/a.html'), { n: '3' }); assert.deepEqual(await d.read('/none'), {})
  await assert.rejects(d.write('/a.html', { x: 'y'.repeat(P.MAX_PAGE_DATA) }), e => e.status === 413)
})
test('Theme values cannot carry markup into a page', () => {
  assert.deepEqual(P.cleanTheme({ dark: 1, vars: { '--ok': '#fff', '--a': '</style>', '--b': 'url(x)', 'color': 'red' } }), { dark: false, vars: { '--ok': '#fff' } })
})

// ── worktable_show ──
const world = async (preset = '2') => {
  const dir = mkdtempSync(join(temp, 'tool-')); const store = new DocStore(dir); const reports = new T.PageReports()
  const p = { id: 'p', name: 'P', icon: '🧱', sessionId: 's', ...M.buildPreset(preset), chatW: 420, chatSide: 'right' }
  await store.initialize({ ...M.emptyDoc(), projects: { p } }); const ids = M.windowIds(p.tree)
  const ask = (i, more) => store.update(d => ({ ...d, projects: { ...d.projects, p: M.setAsk(d.projects.p, ids[i], { text: 'x', sessionId: 's', at: 1, n: i + 1, ...more }) } }))
  return { dir, store, reports, ids, ask, win: i => store.get().projects.p.wins[ids[i]], show: (args, lineage = ['s']) => T.show(store, reports, args, lineage, dir) }
}
test('A result goes to the window that asked, without naming it', async () => {
  const w = await world(); await w.ask(1); assert.match(await w.show({ url: 'https://a.com' }), /window 2/); assert.equal(w.win(1).tabs[0].url, 'https://a.com/'); assert.equal(w.win(1).ask, undefined); assert.equal(w.win(0).tabs.length, 0)
})
test('Two open requests need a number; a missed one no longer counts', async () => {
  const w = await world(); await w.ask(0); await w.ask(1); assert.match(await w.show({ url: 'https://a.com' }), /Several windows/); await w.ask(0, { missed: true }); assert.match(await w.show({ url: 'https://a.com' }), /window 2/)
})
test('The number in the message still finds its window after the layout changed', async () => {
  const w = await world(); await w.ask(1); await w.store.update(d => ({ ...d, projects: { p: M.swapWindows(d.projects.p, w.ids[0], w.ids[1]) } }))
  await w.show({ url: 'https://a.com', window: 2 }); assert.equal(w.win(1).tabs.length, 1)
})
test('Another conversation cannot reach this project; a child of this one can', async () => {
  const w = await world('1'); assert.match(await w.show({ url: 'https://a.com' }, ['other']), /not linked/); assert.match(await w.show({ url: 'https://a.com' }, ['child', 's']), /Shown/)
})
test('The agent arranges windows without losing what is open, and only in its own project', async () => {
  const w = await world('1'); const tree = () => M.windowIds(w.store.get().projects.p.tree); const first = tree()[0]; await w.ask(0)
  assert.match(await w.show({ layout: '1-2' }), /3 windows/); assert.equal(tree().length, 3); assert.equal(tree()[0], first, 'the window that asked stays first'); assert.ok(w.store.get().projects.p.wins[first].ask)
  assert.match(await w.show({ url: 'https://a.com' }), /window 1/); assert.match(await w.show({ url: 'https://b.com', window: 3 }), /window 3/); assert.match(await w.show({ layout: '1' }), /at least 2/); assert.equal(tree().length, 3)
  assert.match(await w.show({ layout: '2', url: 'https://c.com', window: 2 }), /2 windows[\s\S]*window 2/); assert.equal(tree().length, 2)
  for (const bad of ['5', '0', '4-4-4', '2x2', '1-1-1-1-1']) assert.match(await w.show({ layout: bad }), /Not arranged/); assert.match(await w.show({ layout: '2' }, ['other']), /not linked/)
})
test('Unusable input says why and changes nothing', async () => {
  const w = await world('1'); writeFileSync(join(w.dir, 'bad.html'), '<script>let a==1</script>'); writeFileSync(join(w.dir, 'empty.html'), ' ')
  for (const [args, why] of [[{}, /exactly one/], [{ path: 'none.html' }, /no file/], [{ path: 'bad.html' }, /语法错误/], [{ path: 'empty.html' }, /empty/], [{ url: 'file:///etc/passwd' }, /only http/], [{ builtin: 'git' }, /builtin/], [{ url: 'https://a.com', window: 5 }, /no window 5/]]) assert.match(await w.show(args), why)
  assert.equal(w.win(0).tabs.length, 0)
})
test('What the page reports after loading comes back to the agent, and a fixed copy replaces the broken page', async () => {
  const w = await world('1'); writeFileSync(join(w.dir, 'a.html'), '<p>a'); writeFileSync(join(w.dir, 'b.html'), '<p>b')
  const say = (file, report) => setTimeout(() => w.reports.push(join(w.dir, file), { at: 1, errors: [], empty: false, ...report }), 60)
  say('a.html', { errors: ['boom'] }); assert.match(await w.show({ path: 'a.html' }), /boom/)
  say('b.html', {}); assert.match(await w.show({ path: 'b.html' }), /without errors/); assert.deepEqual(w.win(0).tabs.map(t => t.title), ['b.html'])
  say('b.html', { empty: true }); assert.match(await w.show({ path: 'b.html' }), /blank/)
})
