// THE VAULT — encryption, access rules and the audit trail.
//
// SERVER ONLY. This module imports node:crypto and reads VAULT_KEY; it must never be pulled into a
// client bundle. Nothing here is re-exported from a 'use client' file.
//
// THE ONE RULE THAT MATTERS: a plaintext secret exists in exactly two places — the browser of the
// person who typed it, and the browser of a person who explicitly asked to reveal it and was
// allowed to. It is never in the list response, never in a log line, never in an error message.
import crypto from 'crypto'
import { supabaseAdmin } from './supabase-admin'
import { currentVaultCode, vaultCodeVerdict } from './shareAuth'
import { passcodeMatches, storablePasscode } from './passcode-gate'

export const VAULT_BUCKET = 'vault'
export const ITEMS = 'vault_items'
export const GRANTS = 'vault_grants'
export const LOG = 'vault_access_log'
export const COLLECTIONS = 'vault_collections'
export const COLLECTION_MEMBERS = 'vault_collection_members'
export const ACCESS = 'vault_access'

export type VaultKind = 'secret' | 'file' | 'note'
export type VaultLevel = 'view' | 'manage'

// The shelves. Order matters: this is the order the vault renders its groups in, and 'archive'
// is last on purpose — old logins are kept for the day an old account resurfaces, not for daily use.
// Keep in sync with TYPES in components/VaultBoard.tsx.
export const CATEGORIES = [
  { id: 'bank', label: 'Bank details' },
  { id: 'building', label: 'Building & access' },
  { id: 'channel', label: 'Channel logins' },
  { id: 'email', label: 'Email accounts' },
  { id: 'utility', label: 'Utilities & internet' },
  { id: 'apps', label: 'Apps, vendors & tools' },
  { id: 'revenue', label: 'Revenue & finance' },
  { id: 'company', label: 'Company & legal' },
  { id: 'owner', label: 'Owner & payouts' },
  { id: 'guest', label: 'Guest documents' },
  { id: 'archive', label: 'Old / unused' },
] as const
export const CATEGORY_IDS: string[] = CATEGORIES.map(c => c.id)

/**
 * AES-256-GCM, key from VAULT_KEY.
 *
 * The key is deliberately NOT derived from anything guessable and NOT defaulted. If VAULT_KEY is
 * missing we refuse to encrypt rather than falling back to a hardcoded key — a vault that silently
 * protects nothing is worse than one that plainly refuses to open, because only one of those gets
 * noticed before somebody puts a bank account in it.
 */
function key(): Buffer {
  const raw = process.env.VAULT_KEY || ''
  if (!raw) throw new Error('VAULT_KEY is not set — the vault cannot store secrets until it is.')
  // Accept a 64-char hex key or any passphrase; both end up as 32 bytes.
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, 'hex')
  return crypto.createHash('sha256').update(raw, 'utf8').digest()
}

export function vaultKeyReady(): boolean {
  try { key(); return true } catch { return false }
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv)
  const body = Buffer.concat([c.update(String(plain), 'utf8'), c.final()])
  return Buffer.concat([iv, body, c.getAuthTag()]).toString('base64')
}

export function decryptSecret(packed: string): string {
  const buf = Buffer.from(String(packed), 'base64')
  // 12-byte iv + at least a 16-byte tag; anything shorter is not one of ours.
  if (buf.length < 29) throw new Error('That secret is unreadable.')
  const iv = buf.subarray(0, 12)
  const tag = buf.subarray(buf.length - 16)
  const body = buf.subarray(12, buf.length - 16)
  const d = crypto.createDecipheriv('aes-256-gcm', key(), iv)
  d.setAuthTag(tag)
  // GCM throws here if the ciphertext or the key is wrong — which is the point. A silently wrong
  // answer would be indistinguishable from a right one.
  return Buffer.concat([d.update(body), d.final()]).toString('utf8')
}

/** The last 4 characters, masked. For the vendor bank form (app/api/join) only; the vault keeps no hints. */
export function maskHint(plain: string): string {
  const s = String(plain || '')
  if (s.length <= 4) return '•'.repeat(s.length)
  return '•'.repeat(Math.min(8, s.length - 4)) + s.slice(-4)
}

const lower = (s: any) => String(s || '').trim().toLowerCase()

/**
 * Every collection this person can open, and at what level.
 *
 * Two independent doors, and the WIDER one wins: their email is on the member list, or their
 * access_role is named in the collection's roles[]. Roles exist so "the managers" keeps meaning
 * the right people after somebody is promoted, without anyone remembering to edit a vault.
 */
export async function collectionsFor(email: string, accessRole: string | null, isSuperadmin: boolean):
  Promise<Map<string, VaultLevel>> {
  const out = new Map<string, VaultLevel>()
  const me = lower(email)
  if (!me) return out
  const db = supabaseAdmin()
  const { data: cols, error } = await db.from(COLLECTIONS)
    .select('id, roles, level').is('deleted_at', null).limit(500)
  // The table only exists after migration 052. Until then there are no collections, which means
  // the old per-item rules are the whole story — correct, and quiet.
  if (error || !cols) return out

  const role = lower(accessRole)
  // Superadmin opens every vault; that is already true of every item, so this only saves a query.
  if (isSuperadmin) {
    for (const c of cols as any[]) out.set(String(c.id), 'manage')
    return out
  }

  const byRole = new Set<string>()
  if (role) {
    for (const c of cols as any[]) {
      const roles = Array.isArray(c.roles) ? c.roles.map((r: any) => lower(r)) : []
      if (roles.includes(role)) byRole.add(String(c.id))
    }
  }

  const { data: mem } = await db.from(COLLECTION_MEMBERS).select('collection_id').eq('email', me)
  const byMember = new Set(((mem || []) as any[]).map(r => String(r.collection_id)))

  for (const c of cols as any[]) {
    const id = String(c.id)
    if (!byRole.has(id) && !byMember.has(id)) continue
    out.set(id, (c as any).level === 'manage' ? 'manage' : 'view')
  }
  return out
}

// ── PER-PERSON ACCESS (Jon, 2026-10-02) ────────────────────────────────────────────────────────
// Nobody opens the vault without a vault_access row that is switched on — not by role, not by being
// an admin. The workspace owner is the one implied grant. The row carries the person's own PIN, the
// vaults they may open (null = all), their level, and `version`, which a revoke or a PIN reset bumps
// so any unlock window they hold dies at once.
export type VaultAccess = {
  email: string; enabled: boolean; level: VaultLevel; collections: string[] | null
  hasPin: boolean; version: number; grantedBy: string | null; grantedAt: string | null
  revokedAt: string | null; revokedBy: string | null; note: string | null
  lastUnlockAt: string | null; unlockCount: number
}
const shapeAccess = (r: any): VaultAccess => ({
  email: lower(r.email), enabled: r.enabled !== false, level: r.level === 'manage' ? 'manage' : 'view',
  collections: Array.isArray(r.collections) ? r.collections.map(String) : null,
  hasPin: !!r.pin_hash, version: Number(r.version) || 1, grantedBy: r.granted_by || null, grantedAt: r.granted_at || null,
  revokedAt: r.revoked_at || null, revokedBy: r.revoked_by || null, note: r.note || null,
  lastUnlockAt: r.last_unlock_at || null, unlockCount: Number(r.unlock_count) || 0,
})
/** The person's access row, or null when they have none (which means: no vault). The owner always has one. */
export async function vaultAccessFor(email: string, isSuperadmin: boolean): Promise<VaultAccess | null> {
  const me = lower(email)
  if (!me) return null
  try {
    const { data, error } = await supabaseAdmin().from(ACCESS).select('*').eq('email', me).maybeSingle()
    if (error && !isMissingTable(error.message)) throw error
    if (data) { const a = shapeAccess(data); if (isSuperadmin) { a.enabled = true; a.level = 'manage'; a.collections = null } return a }
  } catch { /* fall through */ }
  if (isSuperadmin) return { email: me, enabled: true, level: 'manage', collections: null, hasPin: false, version: 1, grantedBy: null, grantedAt: null, revokedAt: null, revokedBy: null, note: null, lastUnlockAt: null, unlockCount: 0 }
  return null
}
/** Every row, for the admin's Access tab. */
export async function allVaultAccess(): Promise<VaultAccess[]> {
  const { data, error } = await supabaseAdmin().from(ACCESS).select('*').order('email')
  if (error) { if (isMissingTable(error.message)) return []; throw error }
  return ((data || []) as any[]).map(shapeAccess)
}
/** Store a person's own PIN (hashed), or clear it (pin = null) so they choose a new one. Either way every open window dies. */
export async function setVaultPin(email: string, pin: string | null): Promise<void> {
  const me = lower(email)
  const { data, error: readErr } = await supabaseAdmin().from(ACCESS).select('version').eq('email', me).maybeSingle()
  if (readErr) throw readErr
  const now = new Date().toISOString()
  const row: any = { email: me, pin_hash: pin ? storablePasscode(pin) : null, pin_set_at: pin ? now : null, version: (Number((data as any)?.version) || 1) + 1, updated_at: now }
  if (!data) row.granted_by = me
  const { error } = await supabaseAdmin().from(ACCESS).upsert(row, { onConflict: 'email' })
  if (error) throw error
}
/**
 * SHARING ONE ITEM LETS THE PERSON IN (2026-12-22). When the owner shares an item with someone who has
 * no vault access yet, their row is switched on with an EMPTY vault list: they can open what is shared
 * with them by name and nothing else. Someone already in keeps exactly what they had.
 */
export async function admitForItem(email: string, by: string): Promise<{ switchedOn: boolean; hasPin: boolean }> {
  const who = lower(email)
  const { data, error } = await supabaseAdmin().from(ACCESS).select('*').eq('email', who).maybeSingle()
  if (error) throw error
  if (data && (data as any).enabled) return { switchedOn: false, hasPin: !!(data as any).pin_hash }
  const now = new Date().toISOString()
  const up = await supabaseAdmin().from(ACCESS).upsert({
    email: who, enabled: true, level: 'view', collections: [], granted_by: lower(by), granted_at: now,
    revoked_at: null, revoked_by: null, updated_at: now,
  }, { onConflict: 'email' })
  if (up.error) throw up.error
  return { switchedOn: true, hasPin: !!(data as any)?.pin_hash }
}
/** Does this item sit in a vault the person may open? (null collections = every vault.) */
export function inAllowedVault(a: VaultAccess | null, collectionId: string | null | undefined): boolean {
  if (!a || !a.enabled) return false
  if (!a.collections) return true
  return !!collectionId && a.collections.includes(String(collectionId))
}

/**
 * Can this person touch this item, and how much?
 *
 * Deny by default, widest door wins:
 *   superadmin            -> manage
 *   owner of the item     -> manage
 *   named on the item     -> whatever the grant says
 *   in the item's vault   -> whatever the vault says
 * ...and nothing at all if none of those matched. An item with no collection_id is private to its
 * owner plus its named grants, which is where every imported login starts.
 */
export async function accessFor(
  item: { id: string; owner_email?: string | null; collection_id?: string | null },
  email: string,
  isSuperadmin: boolean,
  opts?: { accessRole?: string | null; collections?: Map<string, VaultLevel>; access?: VaultAccess | null },
): Promise<VaultLevel | null> {
  const me = lower(email)
  if (!me) return null
  if (isSuperadmin) return 'manage'
  // THE DOOR (2026-10-02): no access row, or a revoked one, and nothing else matters.
  const a = opts?.access !== undefined ? opts.access : await vaultAccessFor(me, false)
  if (!a || !a.enabled) return null
  const cap = (l: VaultLevel | null): VaultLevel | null => (l === 'manage' && a.level !== 'manage' ? 'view' : l)
  if (lower(item.owner_email) === me) return cap('manage')

  let best: VaultLevel | null = null
  const { data } = await supabaseAdmin().from(GRANTS)
    .select('level').eq('item_id', item.id).eq('email', me).maybeSingle()
  const lvl = (data as any)?.level
  if (lvl === 'manage') best = 'manage'
  else if (lvl === 'view') best = 'view'

  const cid = item.collection_id ? String(item.collection_id) : ''
  if (cid && best !== 'manage' && inAllowedVault(a, cid)) {
    const map = opts?.collections || await collectionsFor(me, opts?.accessRole ?? null, false)
    const via = map.get(cid)
    if (via === 'manage') best = 'manage'
    else if (via === 'view' && !best) best = 'view'
    // The owner's ticks decide: a group ticked for this person (or all of them) opens at view, whatever the
    // group's roles say. The list shows the same logins, so without this a row was listed but would not open.
    if (!best) best = 'view'
  }
  return cap(best)
}

/** Ids of every item this person can open: theirs, shared with them by name, or in a vault they may open. */
export async function visibleItemIds(email: string): Promise<Set<string>> {
  const me = lower(email)
  const out = new Set<string>(await grantedItemIds(me))
  const a = await vaultAccessFor(me, false)
  if (!a || !a.enabled) return new Set()
  const { data } = await supabaseAdmin().from(ITEMS).select('id, owner_email, collection_id').is('deleted_at', null).limit(1000)
  for (const r of (data || []) as any[]) if (lower(r.owner_email) === me || (r.collection_id && inAllowedVault(a, r.collection_id))) out.add(String(r.id))
  return out
}

/** Item ids this person has been granted, for filtering the list. */
export async function grantedItemIds(email: string): Promise<string[]> {
  const me = lower(email)
  if (!me) return []
  const { data } = await supabaseAdmin().from(GRANTS).select('item_id').eq('email', me)
  return ((data || []) as any[]).map(r => String(r.item_id)).filter(Boolean)
}

/**
 * Write the audit trail. Best-effort ON PURPOSE: a logging failure must not block someone from
 * opening a document they are entitled to, and must not roll back a write that already landed.
 * The one thing it never does is record the secret itself.
 * It answers whether the row landed: bank details are not opened when it did not (reveal route).
 */
export async function logAccess(entry: {
  itemId?: string | null
  email?: string | null
  action: string
  detail?: string | null
  ip?: string | null
}): Promise<boolean> {
  try {
    const { error } = await supabaseAdmin().from(LOG).insert({
      item_id: entry.itemId || null,
      email: lower(entry.email) || null,
      action: String(entry.action).slice(0, 40),
      detail: entry.detail ? String(entry.detail).slice(0, 500) : null,
      ip: entry.ip ? String(entry.ip).slice(0, 60) : null,
    })
    return !error
  } catch { return false /* never let the log break the thing being logged */ }
}

/** Strip anything a list response has no business carrying. */
export function publicItem(row: any, level: VaultLevel | null) {
  return {
    id: row.id,
    kind: row.kind,
    category: row.category,
    title: row.title,
    // Notes are sealed and come only from ./reveal, logged: the list just says they are there.
    hasNotes: !!(row.notes_cipher || row.description),
    property_id: row.property_id,
    unit_no: row.unit_no,
    reservation_id: row.reservation_id,
    username: row.username,
    url: row.url,
    // NOT secret_cipher. Never secret_cipher.
    hasSecret: !!row.secret_cipher,
    doc_name: row.doc_name,
    doc_bytes: row.doc_bytes,
    doc_mime: row.doc_mime,
    hasFile: !!row.doc_path,
    collection_id: row.collection_id || null,
    expires_on: row.expires_on,
    tags: Array.isArray(row.tags) ? row.tags : [],
    owner_email: row.owner_email,
    created_at: row.created_at,
    updated_at: row.updated_at,
    level,
  }
}

/** The table only exists after migration 017 — say so plainly instead of throwing a 500. */
export function isMissingTable(msg: any): boolean {
  return /relation .* does not exist|does not exist|schema cache|find the table/i.test(String(msg || ''))
}

// ── THE VAULT CODE ─────────────────────────────────────────────────────────────────────────────
// Every reveal/copy/file open/export/import must carry the code. The check itself writes the
// audit row for a WRONG code (so "who is guessing" is answerable); the caller writes the row for
// the successful action, which is the record of who entered it and what they opened.
const WRONG = 'wrong vault code'
const LOCKED = WRONG + ' · locked out'   // a refusal made while already locked out — logged, never counted
const WRONG_LIMIT = 8          // wrong codes per person per window before we stop answering
const WRONG_WINDOW_MIN = 15

/** The code can travel in a POST body or, for GETs, in the x-vault-code header (never the URL). */
export function codeFrom(req: { headers: { get(n: string): string | null } }, body?: any): string {
  const fromBody = body && typeof body.code === 'string' ? body.code : ''
  return String(fromBody || req.headers.get('x-vault-code') || '').trim().slice(0, 200)
}

export type CodeCheck = { ok: true } | { ok: false; status: number; error: string; codeUnset?: boolean; wrongCode?: boolean }

export async function checkVaultCode(opts: {
  code: string; email: string; ip?: string | null; itemId?: string | null; purpose: string
}): Promise<CodeCheck> {
  const cur = await currentVaultCode()
  if (!cur) {
    return { ok: false, status: 503, codeUnset: true,
      error: 'The vault code is not set. An admin sets it at Users & admin → Share links & security; until then nothing in the vault can be opened.' }
  }
  const me = lower(opts.email)
  // Too many wrong codes → stop answering for a while. Counted from the audit log itself, so the
  // limit survives a redeploy and is visible in the same place as everything else.
  // ONLY REAL GUESSES COUNT (2026-09-29 review, N8). A refusal made while already locked out is
  // still written (the trail shows who kept trying) but no longer counted: it used to extend the
  // person's own lockout on every retry, and an address lockout someone else caused — a colleague
  // on the office network — became this person's per-person lockout too.
  try {
    const since = new Date(Date.now() - WRONG_WINDOW_MIN * 60000).toISOString()
    const { count } = await supabaseAdmin().from(LOG).select('id', { count: 'exact', head: true })
      .eq('email', me).eq('action', 'denied').like('detail', WRONG + '%').not('detail', 'like', LOCKED + '%').gte('created_at', since)
    if ((count || 0) >= WRONG_LIMIT) {
      await logAccess({ itemId: opts.itemId, email: me, action: 'denied', detail: LOCKED + ' (' + opts.purpose + ')', ip: opts.ip })
      return { ok: false, status: 429, wrongCode: true, error: 'Too many wrong codes. Try again in ' + WRONG_WINDOW_MIN + ' minutes.' }
    }
  } catch { /* counting failures never block a correct code */ }
  // The stored code is a hash now (2026-09-28 audit, B-9): compare in constant time, upgrade a legacy
  // plaintext on its first correct entry, and add the per-address lockout on top of the per-person one.
  const verdict = await vaultCodeVerdict(opts.code, cur, opts.ip || null)
  if (verdict === 'locked') {
    await logAccess({ itemId: opts.itemId, email: me, action: 'denied', detail: LOCKED + ' (' + opts.purpose + ')', ip: opts.ip })
    return { ok: false, status: 429, wrongCode: true, error: 'Too many wrong codes. Try again in ' + WRONG_WINDOW_MIN + ' minutes.' }
  }
  if (verdict !== 'ok') {
    await logAccess({ itemId: opts.itemId, email: me, action: 'denied', detail: WRONG + ' (' + opts.purpose + ')', ip: opts.ip })
    return { ok: false, status: 403, wrongCode: true, error: opts.code ? 'Wrong vault code.' : 'Enter the vault code.' }
  }
  return { ok: true }
}

/**
 * THE ENTRY CHECK (2026-10-02): the person's own PIN opens the vault; the shared vault code is
 * accepted from the workspace owner only (a fallback until every person has a PIN). Same lockouts,
 * same log lines as the code check, so the trail reads the same.
 */
export async function checkVaultEntry(opts: {
  code: string; email: string; ip?: string | null; itemId?: string | null; purpose: string; isSuperadmin: boolean; access: VaultAccess | null
}): Promise<CodeCheck> {
  const me = lower(opts.email)
  if (!opts.access || !opts.access.enabled) {
    await logAccess({ itemId: opts.itemId, email: me, action: 'denied', detail: 'no vault access (' + opts.purpose + ')', ip: opts.ip })
    return { ok: false, status: 403, error: 'You do not have vault access. Ask the owner to share the item with you.' }
  }
  if (opts.access.hasPin) {
    try {
      const since = new Date(Date.now() - WRONG_WINDOW_MIN * 60000).toISOString()
      const { count } = await supabaseAdmin().from(LOG).select('id', { count: 'exact', head: true })
        .eq('email', me).eq('action', 'denied').like('detail', WRONG + '%').not('detail', 'like', LOCKED + '%').gte('created_at', since)
      if ((count || 0) >= WRONG_LIMIT) {
        await logAccess({ itemId: opts.itemId, email: me, action: 'denied', detail: LOCKED + ' (' + opts.purpose + ')', ip: opts.ip })
        return { ok: false, status: 429, wrongCode: true, error: 'Too many wrong passwords. Try again in ' + WRONG_WINDOW_MIN + ' minutes.' }
      }
    } catch { /* counting failures never block a correct PIN */ }
    const { data } = await supabaseAdmin().from(ACCESS).select('pin_hash').eq('email', me).maybeSingle()
    const hash = String((data as any)?.pin_hash || '')
    if (hash && opts.code && passcodeMatches(opts.code, hash)) return { ok: true }
    if (!opts.isSuperadmin) {
      await logAccess({ itemId: opts.itemId, email: me, action: 'denied', detail: WRONG + ' (' + opts.purpose + ')', ip: opts.ip })
      return { ok: false, status: 403, wrongCode: true, error: opts.code ? 'Wrong Vault password.' : 'Enter your Vault password.' }
    }
  } else if (!opts.isSuperadmin) {
    await logAccess({ itemId: opts.itemId, email: me, action: 'denied', detail: 'no PIN set (' + opts.purpose + ')', ip: opts.ip })
    return { ok: false, status: 403, error: 'You have Vault access but no Vault password yet. Choose one on the Vault page first.' }
  }
  // The owner: their PIN if they have one (handled above), else the shared vault code.
  return checkVaultCode({ code: opts.code, email: me, ip: opts.ip, itemId: opts.itemId, purpose: opts.purpose })
}

/** The detail string every successful code-gated action carries, so the log reads the same everywhere. */
export function codeEntered(extra?: string | null): string {
  return 'code entered' + (extra ? ' · ' + String(extra).slice(0, 160) : '')
}

/** Vault-wide log — every entry of the code, right or wrong, across every item. Admins only (caller checks). */
export async function vaultWideLog(days = 30, limit = 500, canSee?: Set<string>): Promise<any[]> {
  const since = new Date(Date.now() - Math.max(1, Math.min(365, days)) * 86400000).toISOString()
  const db = supabaseAdmin()
  const { data } = await db.from(LOG).select('id, item_id, email, action, detail, ip, created_at')
    .gte('created_at', since).order('created_at', { ascending: false }).limit(limit)
  const rows = (data || []) as any[]
  const ids = Array.from(new Set(rows.map(r => r.item_id).filter(Boolean)))
  const titles: Record<string, string> = {}
  if (ids.length) {
    const { data: items } = await db.from(ITEMS).select('id, title').in('id', ids)
    for (const it of (items || []) as any[]) titles[String(it.id)] = String(it.title || '')
  }
  // An admin who is not the owner sees who did what and when, but not the NAME of an item nobody shared with them.
  return rows.map(r => {
    if (r.item_id && canSee && !canSee.has(String(r.item_id))) return { ...r, title: '(private item)', detail: r.action === 'denied' ? r.detail : null }
    return { ...r, title: r.item_id ? (titles[String(r.item_id)] || '(deleted item)') : null }
  })
}

// ── THE 60-SECOND UNLOCK ────────────────────────────────────────────────────────────────────────
// Jon 2026-08-25: *"when you type a code in at top give us 1 min, still have to click reveal,
// that's how we can track."*
//
// So the code stops being a per-item toll and becomes a short session — but revealing stays a
// deliberate, per-item CLICK, and every one of those clicks still writes its own audit row naming
// the person and the item. The window changes how often you type; it changes nothing about what
// gets recorded, which is the entire point.
//
// Enforced SERVER-SIDE. The cookie is an HMAC over the person's own email and an expiry, signed
// with VAULT_KEY, so it cannot be forged, cannot be lent to a colleague, and dies on its own.
// A client-side countdown would be decoration.
export const UNLOCK_COOKIE = 'vault_open'
export const UNLOCK_SECONDS = 600   // ten minutes (was 60 — 'more accessible, still secure': every reveal is still its own logged click)

/**
 * Is this person's window open right now? Everything in the vault, the list included, answers only while it is
 * (Jon, 2026-12-23: "once you log into the vault, which is password protected…"). Nobody without a switched-on
 * row gets past it, whatever their role.
 */
export async function openWindow(req: { cookies: { get(n: string): { value: string } | undefined } }, email: string, isSuperadmin: boolean):
  Promise<{ ok: true; access: VaultAccess } | { ok: false; status: number; error: string; locked: boolean }> {
  const a = await vaultAccessFor(email, isSuperadmin)
  if (!a || !a.enabled) return { ok: false, status: 403, locked: false, error: 'You do not have vault access. The owner lets people in.' }
  if (!unlockValid(req.cookies.get(UNLOCK_COOKIE)?.value, email, a.version)) return { ok: false, status: 423, locked: true, error: 'The Vault is locked. Enter your Vault password to open it again.' }
  return { ok: true, access: a }
}
/** Using the vault keeps it open: each open or copy starts the ten minutes again, and ten quiet minutes lock it. */
export function keepOpen(res: { cookies: { set(n: string, v: string, o: any): any } }, email: string, version: number): void {
  res.cookies.set(UNLOCK_COOKIE, mintUnlock(email, UNLOCK_SECONDS, version).token, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: UNLOCK_SECONDS })
}

/** A login's notes in the clear, whether they are sealed or still from before 2026-12-23. */
export function readNotesOf(row: { notes_cipher?: string | null; description?: string | null }): string {
  return row.notes_cipher ? decryptSecret(String(row.notes_cipher)) : String(row.description || '')
}
/**
 * SEAL WHAT WAS STORED READABLE (2026-12-23). Notes used to be kept as plain text, and every password kept its last
 * four characters as a hint. The first time the owner unlocks after this ships, a sealed backup is written, the notes
 * are encrypted and the hints are cleared. Runs again harmlessly; does nothing before migration 254.
 */
export async function sealOldNotes(backup: () => Promise<string | null>): Promise<number> {
  if (!vaultKeyReady()) return 0
  const db = supabaseAdmin()
  const { data, error } = await db.from(ITEMS).select('id, description').is('notes_cipher', null).not('description', 'is', null).limit(500)
  if (error) return 0
  const { count } = await db.from(ITEMS).select('id', { count: 'exact', head: true }).not('secret_hint', 'is', null).neq('category', 'bank')
  const rows = ((data || []) as any[]).filter(r => String(r.description).trim())
  if (!rows.length && !count) return 0
  if (!(await backup())) return 0          // no copy, no change
  let done = 0
  for (let i = 0; i < rows.length; i += 10) {
    const got = await Promise.all(rows.slice(i, i + 10).map(r => db.from(ITEMS)
      .update({ notes_cipher: encryptSecret(String(r.description)), description: null }).eq('id', r.id).is('notes_cipher', null).select('id')))
    done += got.filter(g => !g.error && (g.data || []).length).length
  }
  if (count) await db.from(ITEMS).update({ secret_hint: null }).not('secret_hint', 'is', null).neq('category', 'bank')
  return done
}

function unlockSecret(): Buffer {
  // Reuses VAULT_KEY rather than adding a second secret to lose: same blast radius, one thing to set.
  return crypto.createHash('sha256').update('vault-unlock:' + (process.env.VAULT_KEY || ''), 'utf8').digest()
}

export function mintUnlock(email: string, seconds = UNLOCK_SECONDS, version = 1): { token: string; expires: number } {
  const expires = Date.now() + seconds * 1000
  // The person's access VERSION rides in the token: a revoke or a PIN reset bumps it, and every
  // window minted before that is dead from the next request.
  const body = lower(email) + '.' + expires + '.v' + (Number(version) || 1)
  const sig = crypto.createHmac('sha256', unlockSecret()).update(body).digest('base64url')
  return { token: body + '.' + sig, expires }
}

/** Constant-time check that this cookie is this person's, and still alive. */
export function unlockValid(token: string | undefined | null, email: string, version = 1): boolean {
  const raw = String(token || '')
  const cut = raw.lastIndexOf('.')
  if (cut < 0) return false
  const body = raw.slice(0, cut)
  const sig = raw.slice(cut + 1)
  const m = /^(.*)\.(\d+)\.v(\d+)$/.exec(body)
  if (!m) return false
  const who = m[1], expires = Number(m[2]), v = Number(m[3])
  if (who !== lower(email)) return false            // somebody else's window is not yours
  if (v !== (Number(version) || 1)) return false     // revoked or re-pinned since this was minted
  if (!Number.isFinite(expires) || expires < Date.now()) return false
  const want = crypto.createHmac('sha256', unlockSecret()).update(body).digest('base64url')
  const a = Buffer.from(sig), b = Buffer.from(want)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
