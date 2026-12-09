// THE API KEY REQUEST LOG (Jon via Security, 2026-12-09; table api_key_requests, migration 197/198). Every keyed request
// is logged, refusals included, with the key's id (never the key), the path and query, the answer's status and how many
// rows went out. Fire and forget: a failed log never fails the request. Session (browser) calls are not logged.
import 'server-only'
import { waitUntil } from '@vercel/functions'
import { supabaseAdmin } from './supabase-admin'

export type KeyLogCtx = { keyId: string | null; method: string; path: string; query: string; feature: string; ip: string | null; userAgent: string; started: number }

export function keyLogCtx(req: Request, feature: string): KeyLogCtx {
  let path = '', query = ''
  try { const u = new URL(req.url); path = u.pathname; query = u.search.replace(/^\?/, '') } catch { /* fine */ }
  return {
    keyId: null, method: req.method || 'GET', path: path.slice(0, 200), query: query.slice(0, 500), feature,
    ip: (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || null,
    userAgent: String(req.headers.get('user-agent') || '').slice(0, 200), started: Date.now(),
  }
}

/** Count what went out: an array's length, or the sum of the arrays one level down ({ welcome, followUp }). */
export function rowsOf(data: unknown): number | null {
  if (Array.isArray(data)) return data.length
  if (data && typeof data === 'object') { let n = 0, any = false; for (const v of Object.values(data as any)) if (Array.isArray(v)) { n += v.length; any = true }; return any ? n : 1 }
  return null
}

export function logKeyRequest(ctx: KeyLogCtx | null | undefined, status: number, rows: number | null = null): void {
  if (!ctx) return
  try {
    // waitUntil: the response goes out at once, and the insert still finishes after it on Vercel
    const p = supabaseAdmin().from('api_key_requests').insert({
      key_id: ctx.keyId, method: ctx.method, path: ctx.path, query: ctx.query || null, status, rows,
      feature: ctx.feature || null, ip: ctx.ip, user_agent: ctx.userAgent || null, ms: Date.now() - ctx.started,
    }).then(({ error }) => { if (error && !/api_key_requests|does not exist|schema cache/i.test(error.message)) console.warn('[api-key-log]', error.message) }, () => {})
    try { waitUntil(Promise.resolve(p)) } catch { /* outside a request: the promise runs on its own */ }
  } catch { /* never fails the request */ }
}
