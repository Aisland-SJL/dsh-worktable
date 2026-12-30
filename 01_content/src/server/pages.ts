/**
 * Pages shown inside a window. They run sandboxed with an opaque origin, where `localStorage` throws, host
 * theme variables are absent and errors are invisible. A small prelude gives them working storage, the host
 * theme, and a way to say what went wrong. The page can only reach its own storage record.
 */
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Script } from 'node:vm'
import { within } from './remove'

export const MAX_PAGE_DATA = 2 * 1024 * 1024
export interface PageTheme { dark: boolean; vars: Record<string, string> }
export interface PageReport { at: number; errors: string[]; empty: boolean }

export function cleanTheme(v: any): PageTheme {
  const vars: Record<string, string> = {}
  for (const [k, x] of Object.entries(v?.vars && typeof v.vars === 'object' ? v.vars : {}).slice(0, 80)) {
    if (/^--[\w-]{1,80}$/.test(k) && typeof x === 'string' && x.length < 300 && !/[<>{};\\]|url\(/i.test(x)) vars[k] = x
  }
  return { dark: v?.dark === true, vars }
}

export class PageData {
  private readonly queue = new Map<string, Promise<void>>()
  constructor(private readonly dir: string) {}
  private file(page: string): string { return join(this.dir, createHash('sha256').update(process.platform === 'win32' ? page.toLowerCase() : page).digest('hex').slice(0, 32) + '.json') }
  async read(page: string): Promise<Record<string, string>> {
    await this.queue.get(page)?.catch(() => {})
    try { return cleanData(JSON.parse(await readFile(this.file(page), 'utf8')).data) } catch (error: any) {
      if (error?.code === 'ENOENT' || error instanceof SyntaxError) return {}
      throw error
    }
  }
  /** Drop what pages in a deleted folder had saved. */
  async forget(folder: string): Promise<void> {
    for (const name of await readdir(this.dir).catch(() => [] as string[])) {
      if (!name.endsWith('.json')) continue
      try { if (within(folder, JSON.parse(await readFile(join(this.dir, name), 'utf8')).page)) await rm(join(this.dir, name), { force: true }) } catch { /* unreadable records are harmless */ }
    }
  }
  write(page: string, data: unknown): Promise<void> {
    const text = JSON.stringify({ page, data: cleanData(data) })
    if (Buffer.byteLength(text) > MAX_PAGE_DATA) return Promise.reject(Object.assign(new Error('页面保存的数据超过 2 MB'), { status: 413 }))
    const next = (this.queue.get(page) ?? Promise.resolve()).catch(() => {}).then(async () => {
      await mkdir(this.dir, { recursive: true })
      const target = this.file(page)
      await writeFile(target + '.tmp', text, 'utf8')
      await rename(target + '.tmp', target)
    })
    this.queue.set(page, next)
    void next.catch(() => {}).finally(() => { if (this.queue.get(page) === next) this.queue.delete(page) })
    return next
  }
}
const cleanData = (v: unknown): Record<string, string> =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string')) as Record<string, string> : {}

/** Runs before anything else in the page. Kept as source text because it executes in the page, not here. */
const PRELUDE = `(function(D,T){
var up=function(m){try{parent.postMessage(m,'*')}catch(e){}},errs=[],sent=false;
var add=function(t){t=String(t).slice(0,600);if(errs.length<12&&errs.indexOf(t)<0){errs.push(t);if(sent)report()}};
var report=function(){sent=true;var b=document.body,empty=!b||(!b.innerText.trim()&&!b.querySelector('canvas,svg,img,video,input,button,textarea,select,iframe'));up({wt:'report',errors:errs.slice(),empty:empty})};
addEventListener('error',function(e){var t=e.target;if(t&&t!==window&&t.tagName){add('加载失败: <'+t.tagName.toLowerCase()+'> '+(t.src||t.href||''));return}
add((e.message||'Error')+(e.lineno?' (第 '+e.lineno+' 行)':''))},true);
addEventListener('unhandledrejection',function(e){var r=e.reason;add('未处理的 Promise 错误: '+(r&&r.message||r))});
['alert','confirm','prompt'].forEach(function(n){window[n]=function(){add(n+'() 在窗口里不可用，请改用页面内的界面');return n==='confirm'?false:n==='prompt'?null:undefined}});
var mk=function(init,save){var m=new Map(Object.entries(init)),api={getItem:function(k){k=String(k);return m.has(k)?m.get(k):null},setItem:function(k,v){m.set(String(k),String(v));save(m)},removeItem:function(k){if(m.delete(String(k)))save(m)},clear:function(){m.clear();save(m)},key:function(i){return Array.from(m.keys())[i]===undefined?null:Array.from(m.keys())[i]}};
return new Proxy(api,{get:function(t,k){if(k==='length')return m.size;if(k in t)return t[k];return typeof k==='string'&&m.has(k)?m.get(k):undefined},set:function(t,k,v){t.setItem(k,v);return true},deleteProperty:function(t,k){t.removeItem(k);return true},has:function(t,k){return k in t||m.has(k)},ownKeys:function(){return Array.from(m.keys())},getOwnPropertyDescriptor:function(t,k){return m.has(k)?{value:m.get(k),writable:true,enumerable:true,configurable:true}:undefined}})};
var timer=0,last=null,flush=function(){if(!last)return;clearTimeout(timer);timer=0;up({wt:'data',data:Object.fromEntries(last)});last=null};
var def=function(n,v){try{Object.defineProperty(window,n,{value:v,configurable:true})}catch(e){}};
def('localStorage',mk(D,function(m){last=m;if(!timer)timer=setTimeout(flush,200)}));def('sessionStorage',mk({},function(){}));
addEventListener('pagehide',flush);document.addEventListener('visibilitychange',function(){if(document.hidden)flush()});
var paint=function(t){var r=document.documentElement;r.dataset.theme=t.dark?'dark':'light';r.style.colorScheme=t.dark?'dark':'light';for(var k in t.vars)r.style.setProperty(k,t.vars[k])};paint(T);
addEventListener('message',function(e){if(e.source!==parent||!e.data)return;if(e.data.wt==='theme')paint(e.data.theme);if(e.data.wt==='pick'){var x=document.elementFromPoint(e.data.x,e.data.y);up({wt:'picked',id:e.data.id,text:x?(x.innerText||x.alt||x.value||'').trim().slice(0,120):'',tag:x?x.tagName.toLowerCase():''})}});
addEventListener('load',function(){setTimeout(report,700)});
})`

const json = (v: unknown): string => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
const SKIN_LINK = /<link\b[^>]*\/api\/worktable\/template\/dshell\.css[^>]*>/gi

export function preparePage(html: string, data: Record<string, string>, theme: PageTheme, skin: string): string {
  const usesSkin = SKIN_LINK.test(html); SKIN_LINK.lastIndex = 0
  // A sandboxed page cannot fetch the skin itself, so its link is answered inline.
  const body = usesSkin ? html.replace(SKIN_LINK, () => `<style>${skin}</style>`) : html
  const head = `<script>${PRELUDE}(${json(data)},${json(theme)})</script>`
  const at = /<head\b[^>]*>/i.exec(body) ?? /<html\b[^>]*>/i.exec(body) ?? /^\s*<!doctype[^>]*>/i.exec(body)
  return at ? body.slice(0, at.index + at[0].length) + head + body.slice(at.index + at[0].length) : head + body
}

/** Compile (never run) inline classic scripts, so a typo is reported before the page is shown. */
export function scriptErrors(html: string): string[] {
  const out: string[] = []
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(m[1]!) || /\btype\s*=\s*["']?(?!text\/javascript|application\/javascript)[\w/+-]+/i.test(m[1]!)) continue
    const line = html.slice(0, m.index! + m[0].indexOf('>') + 1).split('\n').length
    try { new Script(m[2]!, { filename: 'page', lineOffset: line - 1 }) } catch (error: any) {
      const where = /page:(\d+)/.exec(String(error?.stack))?.[1]
      out.push(`脚本语法错误${where ? `（第 ${where} 行）` : ''}: ${error?.message ?? error}`)
    }
  }
  return out.slice(0, 5)
}
