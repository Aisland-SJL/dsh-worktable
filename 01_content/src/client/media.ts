/** Control room backgrounds the person added. Same browser database as 0.6, so existing pictures stay. */
export interface Media { id: string; createdAt: number; order?: number; blob: Blob; video: boolean }
const STORE = 'photoRecords'
export const BUILTIN: Record<string, string> = { 'builtin:sea': '/api/worktable/asset/sea.jpg' }

const done = <T>(r: IDBRequest<T>): Promise<T> => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => Promise<T>): Promise<T> {
  const req = indexedDB.open('dsh-worktable', 2)
  req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE) }
  const db = await done(req)
  try {
    const tx = db.transaction(STORE, mode)
    const end = new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error) })
    const [result] = await Promise.all([fn(tx.objectStore(STORE)), end])
    return result
  } finally { db.close() }
}
export async function listMedia(): Promise<Media[]> {
  const rows = await run('readonly', s => done(s.getAll()))
  return rows.filter((r: any) => typeof r?.id === 'string' && r.blob instanceof Blob)
    .map((r: any) => ({ id: r.id, createdAt: r.createdAt ?? 0, order: r.order, blob: r.blob, video: r.blob.type.startsWith('video/') }))
    .sort((a, b) => (a.order ?? -1) - (b.order ?? -1) || b.createdAt - a.createdAt)
}
export async function addMedia(blob: Blob): Promise<string> {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
  await run('readwrite', s => done(s.put({ id, createdAt: Date.now(), blob }, id)))
  return id
}
export const removeMedia = (id: string): Promise<void> => run('readwrite', async (s) => { await done(s.delete(id)) })
export const reorderMedia = (ids: string[]): Promise<void> => run('readwrite', async (s) => {
  const rows = await done(s.getAll())
  await Promise.all(rows.map((r: any) => { const order = ids.indexOf(r.id); return order < 0 ? null : done(s.put({ ...r, order }, r.id)) }))
})
