/** A local stand-in for the DeepSeek API: no key, no quota. The request text decides what it does. */
import { createServer } from 'node:http'

const text = m => typeof m.content === 'string' ? m.content : m.content.map(c => c.type === 'text' ? c.text : c.type === 'tool_result' ? JSON.stringify(c.content) : '').join('\n')
const PAGE = '<!doctype html><html><head><link rel="stylesheet" href="/api/worktable/template/dshell.css"></head><body><div class="dshell"><button class="dshell-btn" id="b">0</button></div><script>let n=+(localStorage.getItem("n")||0);b.textContent=n;b.onclick=()=>{n++;localStorage.setItem("n",n);b.textContent=n}</script></body></html>'

function answer(request) {
  const tools = request.tools ?? []; if (!tools.length) return [{ text: 'Test title' }]
  const isResult = m => Array.isArray(m.content) && m.content.some(c => c.type === 'tool_result')
  const at = request.messages.findLastIndex(m => m.role === 'user' && !isResult(m) && /窗口\d|Worktable window/.test(text(m))); if (at < 0) return [{ text: 'OK.' }]
  const ask = text(request.messages[at]); const step = request.messages.slice(at).filter(m => m.role === 'assistant').length
  const n = Number((/【工作台·窗口(\d+)】/.exec(ask) ?? /\[Worktable window (\d+)\]/.exec(ask))?.[1])
  if (!n || (/#chat/.test(ask) && !/还没有内容|still empty/.test(ask))) return [{ text: 'Answered in the chat only.' }]
  const cwd = /orking directory: \\?"((?:[^"\\]|\\.)+?)\\*"/.exec(JSON.stringify(request))?.[1]?.replace(/\\+/g, '/') ?? '.'
  const write = tools.find(t => /^write/i.test(t.name)); const keys = Object.keys(write.input_schema.properties)
  const save = (name, body) => ({ tool: write.name, input: { [keys.find(k => /path/.test(k))]: `${cwd}/${name}`, [keys.find(k => /content|text/.test(k))]: body } })
  const show = path => ({ tool: 'worktable_show', input: { path, window: n } })
  const plan = [
    ...(/#split/.test(ask) ? [{ tool: 'worktable_show', input: { layout: '2' } }] : []),
    ...(/#ask/.test(ask) ? [{ tool: 'ask_user_question', input: { questions: [{ id: 'q', question: 'Dark or light?', options: [{ label: 'Dark' }, { label: 'Light' }] }] } }] : []),
    ...(/#broken/.test(ask) ? [save(`w${n}-1.html`, PAGE.replace('let n=', 'let n==')), show(`w${n}-1.html`), save(`w${n}-2.html`, PAGE.replace('b.textContent=n;', 'missing.call();')), show(`w${n}-2.html`)] : []),
    save(`w${n}.html`, PAGE), show(`w${n}.html`),
  ]
  return [plan[step] ?? { text: 'Done. ' + text(request.messages.at(-1)).slice(-200) }]
}

export function startModel() {
  let n = 0
  const server = createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c
    if (!req.url.endsWith('/messages')) { res.writeHead(404); res.end('{}'); return }
    const request = JSON.parse(body); const out = answer(request); n++
    res.writeHead(200, { 'content-type': 'text/event-stream' }); const send = e => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    send({ type: 'message_start', message: { id: 'm' + n, type: 'message', role: 'assistant', model: request.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
    out.forEach((x, index) => {
      send({ type: 'content_block_start', index, content_block: x.tool ? { type: 'tool_use', id: `call_${n}_${index}`, name: x.tool, input: {} } : { type: 'text', text: '' } })
      send({ type: 'content_block_delta', index, delta: x.tool ? { type: 'input_json_delta', partial_json: JSON.stringify(x.input) } : { type: 'text_delta', text: x.text } }); send({ type: 'content_block_stop', index })
    })
    send({ type: 'message_delta', delta: { stop_reason: out.some(x => x.tool) ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { input_tokens: 10, output_tokens: 5 } }); send({ type: 'message_stop' }); res.end()
  })
  return new Promise(done => server.listen(0, '127.0.0.1', () => done({ url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close() } })))
}
