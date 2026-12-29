/** Bundle one source module for a test, exactly as written, and import it. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(new URL('../01_content/package.json', import.meta.url))
const { build } = require('esbuild')
export const temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'wt-test-')))
process.on('exit', () => rmSync(temp, { recursive: true, force: true }))
let n = 0
export async function load(path) {
  const outfile = join(temp, `m${n++}.mjs`)
  await build({
    entryPoints: [fileURLToPath(new URL('../01_content/src/' + path, import.meta.url))], outfile, bundle: true, platform: 'node', format: 'esm', logLevel: 'error',
    external: ['@deepseek-ai/*'], loader: { '.css': 'text', '.html': 'text', '.jpg': 'binary' }, define: { __WT_VERSION__: '"test"' },
  })
  return import(pathToFileURL(outfile).href)
}
