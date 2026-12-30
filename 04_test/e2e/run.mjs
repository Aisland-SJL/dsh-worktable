/**
 * End to end: installs a packed plugin into a throwaway DSH home, starts that DSH and uses it in Chromium.
 *   node 04_test/e2e/run.mjs <dsh folder> <plugin.tgz>
 * <dsh folder> comes from: npm install @deepseek-ai/dsh@<version> --prefix <folder>. Playwright and pnpm must be available;
 * WT_PLAYWRIGHT=<file beside a node_modules with playwright>, WT_BROWSER=msedge to use an installed Edge, WT_SHOTS=<folder> for the picture of a failure.
 * Never touches the real DSH: home, port, browser profile and model are all temporary.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { startModel } from './model.mjs'

const [dshDir, tgz] = process.argv.slice(2); if (!dshDir || !tgz) { console.error('usage: run.mjs <dsh folder> <plugin.tgz>'); process.exit(2) }
const { chromium } = createRequire(process.env.WT_PLAYWRIGHT ?? import.meta.url)('playwright')
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'wt-e2e-'))); const work = join(root, 'work'); mkdirSync(work); writeFileSync(join(work, 'notes.md'), '# Notes heading\n\ntext')
const port = await new Promise((done) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)) }) })
const model = await startModel()
const env = { ...process.env, DSH_HOME: join(root, 'home'), DEEPSEEK_API_KEY: 'sk-test', DEEPSEEK_BASE_URL: model.url, NO_PROXY: '127.0.0.1,localhost', PATH: [join(resolve(dshDir), 'node_modules', '.bin'), process.env.PATH].join(delimiter) }
const shell = process.platform === 'win32'; const sh = shell
  ? { keep: "$K='kept'", width: '$($Host.UI.RawUI.WindowSize.Width)', sum: 'echo "again-$(1+1)"' }
  : { keep: 'export K=kept', width: '$(tput cols)', sum: 'echo "again-$((1+1))"' }; let dsh; let url; let out = ''
const plugin = join(root, 'plugin.tgz'); copyFileSync(tgz, plugin)
const added = spawnSync('dsh', ['plugin', '--profile', 'web', 'add', 'file:' + plugin], { env, shell, encoding: 'utf8' }); assert.equal(added.status, 0, added.stdout + added.stderr)
async function start() {
  out = ''; dsh = spawn('dsh', ['web', '--no-open', '--port', String(port)], { env, shell, detached: !shell }); dsh.stdout.on('data', d => { out += d }); dsh.stderr.on('data', d => { out += d })
  for (let i = 0; i < 120 && !/http:\/\/\S+/.test(out); i++) await new Promise(r => setTimeout(r, 250)); url = /http:\/\/\S+/.exec(out)?.[0]; assert.ok(url, 'DSH did not start: ' + out.slice(-800))
}
const stop = async () => { if (!dsh) return; const gone = new Promise(r => dsh.once('exit', r)); if (shell) spawnSync('taskkill', ['/pid', String(dsh.pid), '/t', '/f']); else process.kill(-dsh.pid); await gone; dsh = null }

// Sandboxed pages in their own process, as in current Chrome, Edge and the desktop app.
const browser = await chromium.launch({ args: ['--enable-features=IsolateSandboxedIframes', '--site-per-process'], ...(process.env.WT_BROWSER ? { channel: process.env.WT_BROWSER } : {}) }); const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, locale: 'en-US' }); page.setDefaultTimeout(10000)
const win = n => page.locator(`.wt-win[data-number="${n}"]:visible`); const see = (n, re) => win(n).filter({ hasText: re }).waitFor()
const doc = () => page.evaluate(() => fetch('/api/worktable/state').then(r => r.json())).then(r => r.doc)
const ask = async (n, text) => { const w = win(n); if (!await w.locator('.wt-pick textarea').count()) await w.getByLabel('New tab').click(); await w.locator('.wt-pick textarea').fill(text); await page.keyboard.press('Enter') }
const pickPlace = async (text) => { await page.locator('.wt-dialog button.wt-box').click(); await page.locator('.wt-popup input').fill(text); await page.keyboard.press('Enter'); await page.locator('.wt-popup').waitFor({ state: 'detached' }) }
const create = async (name, place) => { await page.getByLabel('New project').first().click(); await page.locator('.wt-dialog input').first().fill(name); await pickPlace(place); await page.getByRole('button', { name: 'Create project' }).click(); await page.locator('.wt-bar:visible', { hasText: name }).waitFor() }
let trashed; let erases = false; const stored = id => readdirSync(join(root, 'home'), { recursive: true }).filter(f => String(f).includes(id))
const type = async (n, text) => { await win(n).locator('.xterm').click(); await page.keyboard.type(text + '\n') }
// DSH opens cmd on Windows; the checks below are written for PowerShell.
const ready = async (n) => { await win(n).locator('.xterm').waitFor(); await page.waitForTimeout(800); if (shell) { await type(n, 'powershell -NoLogo -NoProfile'); await see(n, /PS \w:/); await page.waitForTimeout(500) } }
let asked = 0; const cols = async (n) => { const id = ++asked; await type(n, `clear; echo "[${id}:${sh.width}]"`); const re = new RegExp(`\\[${id}:(\\d+)\\]`); await see(n, re); return Number(re.exec(await win(n).innerText())[1]) }
/** A quick flick: one jump, straight into a page. */
const flick = async (at, x) => { await page.mouse.move(at.x + at.width / 2, at.y + 200); await page.mouse.down(); await page.mouse.move(x, at.y + 200, { steps: 1 }); await page.mouse.up(); await page.waitForTimeout(700) }
const crashes = []; page.on('console', m => { if (m.type() === 'error' && /slot entry crashed|\[dsh-worktable\]/.test(m.text())) crashes.push(m.text().slice(0, 300)) })
let failed = 0
// Each step builds on the one before, so the run stops at the first failure.
const step = async (name, fn) => { if (failed) return; const t = Date.now(); try { await fn(); console.log(`ok    ${name} (${Date.now() - t} ms)`) } catch (error) { failed++; console.log(`FAIL  ${name}: ${String(error.message).slice(0, 700)}`); await page.screenshot({ path: join(process.env.WT_SHOTS ?? tmpdir(), `wt-e2e-fail-${port}.png`) }) } }

try {
  await start()
  await page.addInitScript((spec) => { if (!localStorage.getItem('dsh.worktable.projects.v1')) localStorage.setItem('dsh.worktable.projects.v1', JSON.stringify(spec)) }, { layouts: [{ id: 'old', title: 'From 0.6', icon: '🧱', main: [{ tabs: [{ title: 'n', content: { kind: 'file', path: join(work, 'notes.md') } }], active: 0 }, { tabs: [] }] }] })
  await page.goto(url); await page.locator('.wt-drawer').waitFor()
  // A new home greets once; its dialog appears a moment after the page.
  await page.getByRole('button', { name: 'Continue' }).first().click({ timeout: 8000 }).catch(() => {}); await page.waitForTimeout(500); await page.keyboard.press('Escape'); await page.waitForTimeout(400)
  await step('0.6 projects are imported once', async () => { await page.locator('.wt-rowName', { hasText: 'From 0.6' }).waitFor(); assert.equal(Object.keys((await doc()).projects).length, 1) })
  await step('A project is added with a new folder and conversation', async () => {
    await create('Demo', join(work, 'demo')); assert.equal(await page.locator('.wt-win:visible').count(), 1)
  })
  await step('The agent arranges the windows; a page it breaks twice is reported to it and replaced by the working one', async () => {
    await ask(1, 'a counter #broken #split'); await win(2).waitFor(); await win(1).frameLocator('iframe').locator('#b', { hasText: '0' }).waitFor(); await page.getByText('It loaded without errors').first().waitFor(); assert.equal(await win(1).locator('.wt-tab').count(), 1)
  })
  await step('A page keeps its data after a reload', async () => {
    const b = win(1).frameLocator('iframe').locator('#b'); await b.click(); await b.click(); await page.waitForTimeout(600); await win(1).getByLabel('Reload').click(); await page.waitForTimeout(1200); assert.equal(await b.innerText(), '2')
  })
  await step('An answer without a result is noticed, and asking again fills the window', async () => {
    await ask(2, 'something #chat'); await see(2, 'put nothing here'); await win(2).getByRole('button', { name: 'Ask again' }).click(); await win(2).locator('iframe').waitFor()
  })
  await step('A question from the agent shows in the window, the sidebar and the control room', async () => {
    await win(2).getByRole('button', { name: 'Change it' }).click(); await win(2).locator('.wt-change input').fill('blue #ask'); await page.keyboard.press('Enter'); await see(2, 'Dark or light?')
    await page.locator('.wt-room .wt-count').waitFor(); await page.locator('.wt-room').click(); await page.locator('.wt-cCard', { hasText: 'Dark or light?' }).click(); await page.getByText('Dark', { exact: true }).last().click(); await page.getByRole('button', { name: 'Submit' }).click()
    await win(2).locator('.wt-askbar').waitFor({ state: 'detached' })
  })
  await step('Terminal: opens at once, follows the window size, survives other tabs and a page reload', async () => {
    await win(2).getByLabel('Window actions').click(); await page.getByRole('menuitem', { name: 'Add a window below' }).click(); await ask(3, 'terminal'); await ready(3); await type(3, sh.keep)
    const before = await cols(3); const bar = await page.locator('.wt-split[data-dir=row]:visible').first().boundingBox(); await flick(bar, bar.x + 150); assert.ok(await cols(3) < before - 5, 'the terminal kept its old width')
    await ask(3, 'files'); await see(3, 'w1.html'); await win(3).locator('.wt-tab button').first().click(); await type(3, 'echo "<$K>"'); await see(3, '<kept>')
    await page.reload(); await win(3).locator('.xterm').waitFor(); await page.waitForTimeout(800); await type(3, 'echo "{$K}"'); await see(3, '{kept}')
  })
  await step('A quick flick over a page moves the dividers, and pages can be used right after', async () => {
    const bar = () => page.locator('.wt-split[data-dir=row]:visible').first().boundingBox(); const edge = () => page.locator('.wt-chatEdge').boundingBox()
    let from = await bar(); await flick(from, from.x - 120); assert.ok(Math.abs((await bar()).x - (from.x - 120)) < 12, 'window divider')
    from = await edge(); await flick(from, from.x - 90); assert.ok(Math.abs((await edge()).x - (from.x - 90)) < 12, 'chat divider')
    const b = win(1).frameLocator('iframe').locator('#b'); const n = Number(await b.innerText()); await b.click(); assert.equal(Number(await b.innerText()), n + 1)
  })
  await step('Changing the layout never reloads a page', async () => {
    await page.evaluate(() => { window.loads = 0; for (const f of document.querySelectorAll('.wt-win iframe')) f.addEventListener('load', () => { window.loads++ }) })
    await page.locator('.wt-bar:visible [aria-haspopup=menu]').click(); await page.locator('.wt-presets button').nth(4).click(); await page.waitForTimeout(900); await page.getByText('Undo').click(); await page.waitForTimeout(600); assert.equal(await page.evaluate(() => window.loads), 0)
  })
  await step('A Markdown file opens in the DSH preview', async () => { await ask(2, join(work, 'notes.md')); await see(2, 'Notes heading') })
  await step('A note goes to the chat input and is not sent', async () => {
    await page.getByLabel('Annotate').click(); const box = await win(1).locator('iframe').boundingBox(); await page.mouse.click(box.x + 40, box.y + 30); await page.locator('.wt-annotForm textarea').fill('bigger'); await page.keyboard.press('Enter'); await page.locator('[contenteditable=true]', { hasText: 'bigger' }).first().waitFor(); await page.keyboard.press('Escape')
  })
  await step('The control room stands alone, and a click on the conversation behind it shows that conversation', async () => {
    const column = () => page.evaluate(() => document.querySelector('[data-worktable]')?.dataset.worktable ?? 'closed'); const room = page.locator('.wt-room')
    await room.click(); await page.locator('.wt-console').waitFor(); assert.equal(await column(), 'full')
    await page.locator('[data-slot="sidebar.session.action"] button').first().click(); await page.locator('.wt-console').waitFor({ state: 'detached' }); assert.equal(await column(), 'closed')
    await room.click(); await page.locator('.wt-console').waitFor(); await page.locator('[data-row-key^="session:"][aria-selected=true]').first().click(); await page.locator('.wt-console').waitFor({ state: 'detached' })
    await page.locator('.wt-rowMain', { hasText: 'Demo' }).click(); await win(1).waitFor()
  })
  await step('Closing leaves DSH as it was', async () => {
    await page.getByLabel('Close project').click(); await page.locator('.wt-space').waitFor({ state: 'hidden' }); assert.equal(await page.locator('[data-worktable]').count(), 0); await page.locator('.wt-rowMain', { hasText: 'Demo' }).click(); await win(1).waitFor()
  })
  await step('A project can use an existing conversation, and every dialog opens', async () => {
    const more = async (name, item) => { const row = page.locator('.wt-row', { hasText: name }); await row.hover(); await row.getByLabel(/^More/).click(); await page.getByRole('menuitem', { name: item }).click() }; const shut = async () => { await page.keyboard.press('Escape'); await page.locator('.wt-modal').waitFor({ state: 'detached' }) }
    const sid = Object.values((await doc()).projects).find(p => p.name === 'Demo').sessionId
    const old = page.locator('.wt-opt.wt-old'); const box = () => page.locator('.wt-dialog').boundingBox()
    await page.getByLabel('New project').first().click(); const size = await box(); await page.locator('.wt-dialog input').first().fill('Second')
    await page.getByLabel('Choose an icon').first().click(); await page.locator('.wt-popup input').fill('rocket'); await page.locator('.wt-glyphs button').first().click(); await page.getByRole('radio', { name: 'orange' }).click(); await page.keyboard.press('Escape'); await page.locator('.wt-popup').waitFor({ state: 'detached' }); await page.locator('.wt-dialog').waitFor()
    await page.locator('.wt-dialog button.wt-box').click(); await page.locator('.wt-popup input').fill('no such conversation'); await page.getByText('Nothing found').waitFor(); await page.locator('.wt-popup input').fill('demo'); await old.first().click(); await page.locator('.wt-popup').waitFor({ state: 'detached' }); assert.deepEqual(await box(), size, 'the dialog changed its size')
    await page.getByRole('button', { name: 'Create project' }).click(); await page.locator('.wt-bar:visible', { hasText: 'Second' }).waitFor(); await page.waitForTimeout(700); const second = Object.values((await doc()).projects).find(p => p.name === 'Second'); assert.equal(second.sessionId, sid); assert.equal(second.icon, 'rocket:orange')
    await more('Second', 'Change conversation'); await old.first().click(); await page.locator('.wt-modal').waitFor({ state: 'detached' }); await more('Second', 'Settings'); await page.locator('.wt-dialog button.wt-box').click(); await old.first().waitFor(); await page.keyboard.press('Escape'); await page.locator('.wt-popup').waitFor({ state: 'detached' }); await shut()
    // Windows and macOS show the system's own folder window here, on the screen of whoever runs this.
    if (process.platform === 'linux') { await page.getByLabel('New project').first().click(); await page.locator('.wt-dialog button.wt-box').click(); await page.getByText(/Choose (another|a) folder/).click(); await page.locator('.wt-dirs').waitFor(); await page.keyboard.press('Escape'); await shut() }
    await page.setViewportSize({ width: 1500, height: 560 }); await page.getByLabel('Worktable settings').click(); const top = await box(); assert.ok(top.y >= 0 && top.y + top.height <= 560, 'the settings do not fit a low window'); await page.getByText('Add a web address to the sidebar').click(); await page.getByText('Defaults to the address').or(page.getByPlaceholder('Defaults to the address')).waitFor(); await shut(); await page.setViewportSize({ width: 1500, height: 900 })
    await page.locator('.wt-room').click(); await page.getByLabel('Appearance').first().click(); await page.locator('.wt-look').waitFor(); await page.getByLabel('Updates').first().click(); await page.getByText('Check daily').waitFor(); await page.getByLabel('Add a chat').click(); await old.first().waitFor(); await shut(); await page.getByLabel('Close control room').click()
    await more('Second', 'Delete…'); await page.locator('.wt-del').waitFor(); await page.getByText('Another project uses it').first().waitFor(); await page.locator('.wt-destroy').click(); await page.locator('.wt-row', { hasText: 'Second' }).waitFor({ state: 'detached' })
  })
  // Where a Documents folder exists, DSH has made its own Default workspace there, so the name can appear twice.
  await step('The place menu lists the folders of the DSH sidebar, under the same names', async () => {
    await create('Home', join(work, 'default-workspace')); const spaces = page.locator('.wt-opt.wt-in')
    await page.getByLabel('New project').first().click(); await page.locator('.wt-dialog button.wt-box', { hasText: 'Default workspace' }).click(); await spaces.first().waitFor()
    const names = await spaces.locator('b').allInnerTexts(); assert.ok(names.includes('demo') && names.includes('Default workspace'), names.join()); const at = []; for (const [i, n] of names.entries()) at.push((await page.getByText(n, { exact: true }).nth(names.slice(0, i).filter(x => x === n).length).boundingBox()).y); assert.deepEqual(at, [...at].sort((a, b) => a - b), 'not in the order of the sidebar: ' + names); assert.equal(await spaces.and(page.locator('[aria-pressed=true]')).innerText().then(x => x.split('\n')[0]), 'Default workspace')
    await spaces.filter({ hasText: 'demo' }).click(); await page.locator('.wt-dialog input').first().fill('Fresh chat'); await page.getByRole('button', { name: 'Create project' }).click(); await page.locator('.wt-bar:visible', { hasText: 'Fresh chat' }).waitFor(); await page.waitForTimeout(700)
    const all = Object.values((await doc()).projects); const by = n => all.find(p => p.name === n); assert.equal(by('Fresh chat').folder, by('Demo').folder); assert.notEqual(by('Fresh chat').sessionId, by('Demo').sessionId)
  })
  await step('Deleting a project can take its conversation and folder with it, and leaves nothing in the sidebar', async () => {
    const dir = join(work, 'trash-me'); const row = page.locator('.wt-row', { hasText: 'Trash me' }); const add = () => create('Trash me', dir)
    const erase = async () => { await row.hover(); await row.getByLabel(/^More/).click(); await page.getByRole('menuitem', { name: 'Delete…' }).click(); await page.locator('.wt-del').waitFor() }; const entry = page.locator('[role=tree]', { hasText: 'trash-me' })
    await add(); await ask(1, 'a page'); await win(1).locator('iframe').waitFor(); await page.getByText('It loaded without errors').last().waitFor(); assert.ok(existsSync(join(dir, 'w1.html')))
    const p = Object.values((await doc()).projects).find(x => x.name === 'Trash me'); trashed = p.sessionId; assert.ok(stored(trashed).length); erases = (await page.evaluate(id => fetch('/api/worktable/remove-info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }).then(r => r.json()), p.id)).mode === 'delete'
    await erase(); await page.locator('.wt-del', { hasText: '1 files' }).waitFor(); await page.locator('.wt-del input').first().uncheck(); await page.locator('.wt-destroy').click(); await row.waitFor({ state: 'detached' }); assert.ok(existsSync(join(dir, 'w1.html'))); await entry.waitFor()
    await page.getByText('Undo').click(); await row.waitFor()
    await erase(); await page.locator('.wt-del input').nth(1).check(); await page.locator('.wt-destroy').click(); await row.waitFor({ state: 'detached' }); assert.ok(!existsSync(dir)); assert.deepEqual(readdirSync(work).filter(n => n.includes('trash')), [])
    await entry.waitFor({ state: 'detached' }); await page.locator('.wt-rowMain', { hasText: 'Demo' }).click(); await win(1).waitFor()
  })
  await step('After DSH restarts nothing of the deleted conversation is left on disk (DSH 0.4), the projects are there and the terminal starts again by itself', async () => {
    await stop(); await start(); if (erases) for (let i = 0; stored(trashed).length; i++) { assert.ok(i < 40, 'left: ' + stored(trashed)); await new Promise(r => setTimeout(r, 250)) } await page.goto(url); await ready(3); await type(3, sh.sum); await see(3, 'again-2'); assert.equal(Object.keys((await doc()).projects).length, 4)
  })
  await step('No part of the Worktable crashed on the way', async () => { assert.deepEqual(crashes, []) })
} finally { await browser.close(); await stop().catch(() => {}); model.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }) }
console.log(failed ? `${failed} step(s) failed` : 'end to end passed'); process.exit(failed ? 1 : 0)
