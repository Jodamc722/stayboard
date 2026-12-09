// PERSONAL READ-ONLY API KEYS (Jon, 2026-09-25).
//
// A key is a person, APPROVED BY JON (2026-09-25: "keys must be approved by me, super user, and
// are only read only; they can read whatever they want"). A new key waits; the superadmin
// approves it; from then on it reads every /api/v1 endpoint. It can only read:
// the /api/v1 handlers are the only place a key is honoured, and every one of them is a GET.
// Nothing under /api/* that writes will ever accept a key, because nothing there looks for one.
//
//   Authorization: Bearer lh_…      (or)      X-API-Key: lh_…
//
// The plaintext is shown once at creation. We keep its SHA-256; a leaked database cannot be
// turned back into keys. Revoking is a timestamp, never a delete, so the audit trail stays.
import { cleanFeatures } from './api-key-scope'
import 'server-only'
import { createHash, randomBytes } from 'crypto'
import { supabaseAdmin } from './supabase-admin'
import { accessForEmail, type Access } from './access'

export type ApiKeyRow = { id: string; email: string; label: string; prefix: string; created_at: string; created_by: string | null; last_used_at: string | null; use_count: number; revoked_at: string | null; approved_at: string | null; approved_by: string | null; rejected_at: string | null; rejected_by: string | null
  /** migration 195: the feeds it may read (null = all), person or app key, and the app's name */
  features?: string[] | null; kind?: 'person' | 'app'; app_name?: string | null }
// '*' so the list still loads before migration 195 adds its columns; the hash is dropped before it leaves
const COLS = '*'
const safeRow = (r: any): ApiKeyRow => { const { key_hash, scopes, ...rest } = r || {}; void key_hash; void scopes; return rest as ApiKeyRow }

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
function token(len = 40): string {
  const b = randomBytes(len); let s = ''
  for (let i = 0; i < len; i++) s += ALPHABET[b[i] % ALPHABET.length]
  return s
}
const hash = (k: string) => createHash('sha256').update(k).digest('hex')

/** Make a key for this person. Returns the plaintext ONCE. */
export async function createApiKey(email: string, label: string, by: string | null, opts?: { kind?: 'person' | 'app'; appName?: string; features?: string[] | null }): Promise<{ ok: true; key: string; row: ApiKeyRow } | { ok: false; error: string }> {
  const e = String(email || '').toLowerCase().trim()
  if (!e) return { ok: false, error: 'no email' }
  const key = 'lh_' + token(40)
  const { isSuperadmin } = await import('./access')
  const row: any = { email: e, label: String(label || '').slice(0, 80), prefix: key.slice(0, 12), key_hash: hash(key), created_by: by }
  // scope and app keys (migration 195): only written when asked for, so a plain key still works before it runs
  if (opts?.features) row.features = opts.features
  if (opts?.kind === 'app') { row.kind = 'app'; row.app_name = String(opts.appName || '').slice(0, 80) }
  // Jon's own keys need no one's approval but his.
  if (isSuperadmin(e)) { row.approved_at = new Date().toISOString(); row.approved_by = e }
  const { data, error } = await supabaseAdmin().from('api_keys').insert(row).select(COLS).single()
  if (error) return { ok: false, error: /relation|does not exist/i.test(error.message) ? 'Run migration 111 first.' : /features|kind|app_name/.test(error.message) ? 'Run migration 195 first (key scope and app keys).' : error.message }
  return { ok: true, key, row: safeRow(data) }
}

export async function listApiKeys(email: string): Promise<ApiKeyRow[]> {
  try {
    const { data } = await supabaseAdmin().from('api_keys').select(COLS)
      .eq('email', String(email || '').toLowerCase()).order('created_at', { ascending: false }).limit(50)
    return ((data as any[]) || []).map(safeRow)
  } catch { return [] }
}

/** Every key in the app, for the superadmin's approval list. */
export async function listAllApiKeys(): Promise<ApiKeyRow[]> {
  try { const { data } = await supabaseAdmin().from('api_keys').select(COLS).order('created_at', { ascending: false }).limit(500); return ((data as any[]) || []).map(safeRow) } catch { return [] }
}
export async function decideApiKey(id: string, approve: boolean, by: string): Promise<boolean> {
  const patch = approve ? { approved_at: new Date().toISOString(), approved_by: by, rejected_at: null, rejected_by: null } : { rejected_at: new Date().toISOString(), rejected_by: by, approved_at: null, approved_by: null }
  const { error } = await supabaseAdmin().from('api_keys').update(patch).eq('id', id).is('revoked_at', null)
  return !error
}

export async function revokeApiKey(id: string, email: string): Promise<boolean> {
  const { error } = await supabaseAdmin().from('api_keys').update({ revoked_at: new Date().toISOString() }).eq('id', id).eq('email', String(email || '').toLowerCase()).is('revoked_at', null)
  return !error
}

/** The id of a key by its plaintext, whatever its state (revoked and declined too), for the request log. Null when unknown. */
export async function keyIdFor(key: string): Promise<string | null> {
  try { const { data } = await supabaseAdmin().from('api_keys').select('id').eq('key_hash', hash(key)).maybeSingle(); return data?.id ? String(data.id) : null } catch { return null }
}

/** The key on a request, if any: Bearer or X-API-Key. */
export function keyFromRequest(req: Request): string | null {
  const auth = String(req.headers.get('authorization') || '')
  const m = /^Bearer\s+(lh_[A-Za-z0-9]+)\s*$/i.exec(auth)
  if (m) return m[1]
  const x = String(req.headers.get('x-api-key') || '').trim()
  return /^lh_[A-Za-z0-9]+$/.test(x) ? x : null
}

/**
 * Resolve a key to the person's access. Fail-closed on every miss: unknown key, revoked key, or a
 * person who is no longer active all come back null. Touches last_used_at (best effort).
 */
export async function accessForApiKey(key: string): Promise<{ access: Access; keyId: string; features: string[] | null; kind: 'person' | 'app'; appName: string } | null> {
  try {
    const sb = supabaseAdmin()
    // '*' so a key still resolves before migration 195; its columns are read when they exist
    const { data } = await sb.from('api_keys').select('*').eq('key_hash', hash(key)).maybeSingle()
    if (!data || data.revoked_at || data.rejected_at || !data.approved_at) return null
    const kind: 'person' | 'app' = data.kind === 'app' ? 'app' : 'person'
    const features = cleanFeatures(data.features)
    // An app key answers only for the feeds it was given (Security, 2026-12-09): none listed, none read.
    if (kind === 'app' && !features?.length) return null
    const access = await accessForEmail(String(data.email))
    if (!access || !access.allowed) return null
    sb.from('api_keys').update({ last_used_at: new Date().toISOString(), use_count: (Number(data.use_count) || 0) + 1 }).eq('id', data.id).then(() => {}, () => {})
    // an app key acts under its owner (email), who must still be active; the scope narrows it
    return { access, keyId: String(data.id), features, kind, appName: String(data.app_name || '') }
  } catch { return null }
}
