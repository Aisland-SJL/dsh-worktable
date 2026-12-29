/** Use the host's current authentication service for every request, never a cached grant. */
export async function requestRejection(ctx: any, req: any): Promise<number | undefined> {
  try {
    const connection = typeof ctx.get === 'function' ? ctx.get('connection') : undefined
    if (!connection) return 503
    if (typeof connection.admit === 'function') {
      const admission = await connection.admit(req)
      if (!admission || typeof admission !== 'object') return 503
      if ('rejection' in admission) return admission.rejection === 401 ? 401 : 403
      const peer = admission.peer
      // 0.2.1 has owner/non-owner principals. 0.2.0 has a single operator Peer.
      if (peer?.principal?.kind === 'owner') return undefined
      if (peer && peer === connection.operator && peer.principal === undefined) return undefined
      return 403
    }
  } catch {}
  // An unavailable or failed security service must not turn into public filesystem access.
  return 503
}

/**
 * DSH 0.3+ authenticates WebServer routes itself (route `auth`, default "required") and passes the
 * admitted Peer to the handler. When the host supplied a Peer, trust exactly that admission: owner only,
 * the same rule the host's own /api applies. Re-running `connection.admit` on such hosts fails closed
 * (503) and would block every request the host already verified. Older hosts pass no Peer, so we keep
 * the per-request `connection.admit` check for them.
 */
export async function routeRejection(ctx: any, req: any, peer: unknown): Promise<number | undefined> {
  if (peer !== undefined && peer !== null && typeof peer === 'object') {
    return (peer as any).principal?.kind === 'owner' ? undefined : 403
  }
  return requestRejection(ctx, req)
}

export function rejectionText(status: number): string {
  return status === 401 ? 'unauthorized' : status === 403 ? 'forbidden' : 'Host authentication unavailable'
}
