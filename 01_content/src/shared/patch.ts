/** Small key-level patches, so the browser, other tabs and the agent tool never overwrite each other's changes. */
import type { Doc } from './model'

export interface Patch { path: string[]; value?: unknown }
/** These containers are merged key by key; everything else is replaced as a unit. */
const depthOf = (path: string[]): boolean =>
  path.length === 0 || (path.length === 1 && ['projects', 'links', 'guests', 'console', 'update'].includes(path[0]!))
  || (path.length === 2 && (path[0] === 'projects' || (path[0] === 'console' && path[1] === 'look')))
  || (path.length === 3 && path[0] === 'projects' && path[2] === 'wins')

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function diff(a: unknown, b: unknown, path: string[] = []): Patch[] {
  if (a === b) return []
  if (plain(a) && plain(b) && depthOf(path)) {
    const out: Patch[] = []
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (path.length === 0 && (k === 'rev' || k === 'schema')) continue
      if (!(k in b) || b[k] === undefined) { if (k in a && a[k] !== undefined) out.push({ path: [...path, k] }) }
      else out.push(...diff(a[k], b[k], [...path, k]))
    }
    return out
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ path, value: b }]
}

const BAD = new Set(['__proto__', 'constructor', 'prototype'])
export function applyPatches(doc: Doc, patches: readonly Patch[]): Doc {
  const root: any = { ...doc }
  for (const p of patches) {
    if (!Array.isArray(p?.path) || !p.path.length || p.path.length > 6 || p.path.some(k => typeof k !== 'string' || BAD.has(k)) || p.path[0] === 'rev' || p.path[0] === 'schema') throw new Error('Invalid change')
    let at = root; let missing = false
    for (const k of p.path.slice(0, -1)) {
      // A change inside something already deleted elsewhere must not bring half of it back.
      if (!plain(at[k])) { missing = true; break }
      at[k] = { ...(at[k] as object) }; at = at[k]
    }
    if (missing) continue
    const key = p.path[p.path.length - 1]!
    if (p.value === undefined) delete at[key]
    else at[key] = p.value
  }
  return root
}
