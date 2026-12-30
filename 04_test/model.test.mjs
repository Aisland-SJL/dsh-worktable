import assert from 'node:assert/strict'
import { test } from 'node:test'
import { load } from './load.mjs'

const M = await load('shared/model.ts')
const project = (preset = '2') => ({ id: 'p', name: 'P', icon: '🧱', sessionId: 's', ...M.buildPreset(preset), chatW: 420, chatSide: 'right' })
const page = (path, extra = {}) => ({ kind: 'page', title: '', path, ...extra })
const sum = t => t.t === 'win' ? true : Math.abs(t.sizes.reduce((a, b) => a + b, 0) - 1) < 1e-9 && t.sizes.length === t.kids.length && t.kids.every(sum)
const sound = (p) => {
  const ids = M.windowIds(p.tree)
  assert.equal(new Set(ids).size, ids.length); assert.deepEqual([...ids].sort(), Object.keys(p.wins).sort()); assert.ok(sum(p.tree), 'sizes add up')
  for (const w of Object.values(p.wins)) assert.ok(w.active === null || w.tabs.some(t => t.id === w.active))
}

test('Every preset is sound and numbers windows in reading order', () => {
  for (const def of M.PRESETS) { const p = project(def.id); sound(p); assert.equal(M.windowIds(p.tree).length, def.rows.reduce((a, b) => a + b)); M.windowIds(p.tree).forEach((id, i) => assert.equal(M.windowNumber(p, id), i + 1)) }
})
test('Splitting and closing in any order never loses or duplicates a window', () => {
  let p = project('1'); let seed = 7
  const rnd = n => (seed = seed * 48271 % 2147483647) % n
  for (let i = 0; i < 600; i++) {
    const ids = M.windowIds(p.tree); const id = ids[rnd(ids.length)]
    const op = rnd(5)
    if (op < 2) { const made = M.splitWindow(p, id, op ? 'row' : 'col', !!rnd(2)); if (made) p = made.project; else assert.equal(ids.length, M.MAX_WINDOWS) }
    else if (op === 2) p = M.closeWindow(p, id)
    else if (op === 3) p = M.swapWindows(p, id, ids[rnd(ids.length)])
    else p = M.openTab(p, id, page('/f' + rnd(5)))
    sound(p)
  }
})
test('Changing the preset keeps every tab', () => {
  let p = project('2-3'); const ids = M.windowIds(p.tree)
  ids.forEach((id, i) => { p = M.openTab(p, id, page('/' + i)) })
  for (const to of ['1', '2-2', '2']) { p = M.applyPreset(p, to); sound(p); assert.deepEqual(Object.values(p.wins).flatMap(w => w.tabs.map(t => t.path)).sort(), ['/0', '/1', '/2', '/3', '/4']) }
})
test('The same page delivered again reloads its tab instead of adding one, and answers the request', () => {
  let p = project('1'); const [id] = M.windowIds(p.tree)
  p = M.setAsk(p, id, { text: 'x', sessionId: 's', at: 1, n: 1 }); p = M.deliver(p, id, page('/a.html'))
  assert.equal(p.wins[id].ask, undefined); const rev = p.wins[id].tabs[0].rev ?? 0
  p = M.deliver(p, id, page('/a.html')); assert.equal(p.wins[id].tabs.length, 1); assert.ok(p.wins[id].tabs[0].rev > rev)
})
test('Moving the active tab away shows its neighbour', () => {
  let p = project('2'); const [a, b] = M.windowIds(p.tree)
  p = M.openTab(p, a, page('/1')); p = M.openTab(p, a, page('/2')); const tab = p.wins[a].active
  p = M.moveTab(p, a, tab, b); sound(p); assert.equal(p.wins[a].tabs.length, 1); assert.ok(p.wins[a].active); assert.equal(p.wins[b].active, tab)
})
test('Only a whole request for a built-in view opens it directly', () => {
  for (const s of ['终端', '打开终端', '我想要一个终端', '把这个窗口做成终端', '这个窗口开个终端', '在窗口里放一个终端', '请帮我新建终端', 'a terminal', 'make this window a terminal', 'open the terminal', 'PowerShell']) assert.equal(M.intentOf(s).kind, 'terminal', s)
  for (const s of ['文件', '文件列表', '打开文件夹', 'files', 'show files']) assert.equal(M.intentOf(s).kind, 'files', s)
  for (const s of ['https://a.com/x?y=1', 'example.com', 'localhost:3000', 'docs.python.org/3']) assert.equal(M.intentOf(s).kind, 'web', s)
  for (const s of ['C:\\a b\\c.html', '/tmp/x.md']) assert.equal(M.intentOf(s).kind, 'path', s)
  for (const s of ['做一个终端风格的时钟', '统计文件大小', '一个显示 example.com 状态的面板', '待办看板', 'a files dashboard', '看看 readme.md 写了什么', '打开', 'a', '把终端输出做成图表', 'open terminal and run npm test', '文件搜索工具']) assert.equal(M.intentOf(s).kind, 'agent', s)
})
test('A damaged document is repaired or refused, never stored as it is', () => {
  const p = project('2'); const [a] = M.windowIds(p.tree)
  const doc = { ...M.emptyDoc(), projects: { p: { ...p, chatW: 1e9, wins: { [a]: { ...p.wins[a], tabs: [{ id: 't', kind: 'evil' }, { id: 'u', kind: 'web', url: 'javascript:alert(1)', title: '' }], active: 't' } } } }, order: ['ghost', 'p'] }
  const clean = M.cleanDoc(doc); sound(clean.projects.p); assert.ok(clean.projects.p.chatW < 5000)
  assert.ok(!JSON.stringify(clean).includes('javascript:'), 'script addresses never reach the browser')
  for (const bad of [null, [], 'x', 3]) assert.equal(M.cleanDoc(bad), null)
})
test('Paths keep the style of the machine they came from', () => {
  assert.equal(M.joinPath('C:\\a\\', 'b'), 'C:\\a\\b'); assert.equal(M.joinPath('/a', 'b'), '/a/b'); assert.equal(M.parentDir('C:\\a'), 'C:\\'); assert.equal(M.parentDir('/a/b/'), '/a'); assert.equal(M.baseName('C:\\x\\项目\\'), '项目')
})
