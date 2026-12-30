/**
 * Type check against the types of real DSH installations, so a component or option DSH does not have is an error here
 * and not a crash for the person using it.
 *   node typecheck.mjs <dsh folder>...      (or WT_DSH=<folder>,<folder>)
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)); const from = createRequire(import.meta.url)
const hosts = (process.argv.length > 2 ? process.argv.slice(2) : (process.env.WT_DSH ?? '').split(',')).map(x => x.trim()).filter(Boolean)
if (!hosts.length) { console.error('usage: typecheck.mjs <dsh folder>...'); process.exit(2) }
const slash = (p) => p.replace(/\\/g, '/'); const types = slash(dirname(dirname(from.resolve('@types/react/package.json'))))
const dir = mkdtempSync(join(tmpdir(), 'wt-types-')); let bad = false
writeFileSync(join(dir, 'assets.d.ts'), ['css', 'html'].map(x => `declare module '*.${x}' { const text: string; export default text }`).join('\n'))
try {
  for (const host of hosts) {
    const ui = join(resolve(host), 'node_modules', '@deepseek-ai', 'dsh-client-ui-primitives', 'lib', 'types', 'client', 'index.d.ts')
    if (!existsSync(ui)) { console.error('no DSH types in ' + host); bad = true; continue }
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
      compilerOptions: {
        target: 'ES2023', lib: ['ES2023', 'DOM', 'DOM.Iterable', 'ESNext.Promise'], module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react-jsx',
        strict: true, noUncheckedIndexedAccess: true, noUnusedLocals: true, noEmit: true, skipLibCheck: true, types: ['node', 'react', 'react-dom'], typeRoots: [types],
        paths: { react: [types + '/react'], 'react/jsx-runtime': [types + '/react/jsx-runtime'], 'react-dom': [types + '/react-dom'], '@deepseek-ai/dsh-client-ui-primitives': [slash(ui)] },
      },
      files: ['./assets.d.ts', slash(join(HERE, 'src', 'index.ts')), slash(join(HERE, 'src', 'client', 'index.tsx'))],
    }))
    const run = spawnSync(process.execPath, [from.resolve('typescript/bin/tsc'), '-p', dir, '--pretty', 'false'], { encoding: 'utf8' })
    if (run.status !== 0) { console.error(run.stdout + run.stderr); bad = true }
    console.log(`types ${run.status === 0 ? 'ok' : 'FAILED'} against ${host}`)
  }
} finally { rmSync(dir, { recursive: true, force: true }) }
process.exit(bad ? 1 : 0)
