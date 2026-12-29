// VAULT BACKUPS — an automatic copy after EVERY change (Jon, 2026-08-25: "auto save to a file
// when any updates are made, for backup").
//
// SERVER ONLY (node:crypto via ./vault, VAULT_KEY).
//
// Two shapes, one reason:
//   SNAPSHOT — written automatically after every create / edit / delete / upload / import /
//              share change. The whole vault (items + grants) as JSON, sealed with VAULT_KEY
//              (AES-256-GCM), dropped in the PRIVATE 'vault' bucket under backups/. Secrets stay
//              encrypted inside it twice over — the snapshot is exactly as safe as the table.
//   CSV      — the human copy, minted on demand for the Super Admin with the vault code, logged
//              as 'export'. Same columns the importer reads, so a backup is also a restore.
//
// Snapshots are best-effort: a backup failure never blocks the change that triggered it.
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { ITEMS, GRANTS, VAULT_BUCKET, encryptSecret, decryptSecret, vaultKeyReady, logAccess, readNotesOf } from './vault'

export const BACKUP_PREFIX = 'backups/'
const KEEP = 60                       // newest snapshots kept; older ones are pruned

/** Columns of the CSV backup. The import screen (lib/vault-import) reads the same ones, so a backup is also a restore. */
export const CSV_COLUMNS = ['category', 'title', 'username', 'password', 'url', 'building', 'unit', 'notes', 'tags', 'kind', 'expires_on', 'owner', 'updated_at'] as const

async function ensureBucket(sb: ReturnType<typeof supabaseAdmin>) {
  const { data } = await sb.storage.getBucket(VAULT_BUCKET)
  if (data) return
  const { error } = await sb.storage.createBucket(VAULT_BUCKET, { public: false })
  if (error && !/already exists/i.test(error.message || '')) throw new Error('storage bucket: ' + error.message)
}

/**
 * Write one sealed snapshot of the whole vault. Call AFTER the change has landed.
 * Returns the object path, or null when it could not be written (never throws).
 */
export async function snapshotVault(trigger: string, by: string): Promise<string | null> {
  try {
    if (!vaultKeyReady()) return null          // nothing to seal with — the vault itself refuses secrets too
    const db = supabaseAdmin()
    // PAGED (2026-09-29). .limit(5000) / .limit(20000) returned 1,000 each, so a vault past 1,000
    // items or grants was backed up short and logged as a whole backup. A read that does not complete
    // now writes no snapshot, as a failed item read always did — the next change tries again.
    const [items, grants] = await Promise.all([
      pageRows<any>((a, b) => db.from(ITEMS).select('*').is('deleted_at', null).order('updated_at', { ascending: false }).order('id').range(a, b), 20),
      pageRows<any>((a, b) => db.from(GRANTS).select('*').order('id').range(a, b), 40),
    ])
    if (items.truncated || grants.truncated) { console.error('[vault-backup] the vault read did not complete — no snapshot written'); return null }
    const payload = {
      version: 1,
      at: new Date().toISOString(),
      trigger: String(trigger).slice(0, 80),
      by: String(by || '').toLowerCase().slice(0, 200),
      items: items.rows,
      grants: grants.rows,
    }
    const sealed = encryptSecret(JSON.stringify(payload))
    await ensureBucket(db)
    // Lexically sortable name: newest last, so listing + pruning is a sort, not a parse.
    const stamp = payload.at.replace(/[:.]/g, '-')
    const path = BACKUP_PREFIX + 'vault-' + stamp + '.json.enc'
    const up = await db.storage.from(VAULT_BUCKET).upload(path, Buffer.from(sealed, 'utf8'), { contentType: 'text/plain', upsert: false })
    if (up.error) return null
    await logAccess({ itemId: null, email: by, action: 'backup', detail: trigger + ' → ' + path.slice(BACKUP_PREFIX.length) + ' · ' + payload.items.length + ' items' })
    await prune(db)
    return path
  } catch { return null }
}

async function prune(db: ReturnType<typeof supabaseAdmin>) {
  try {
    const all = await listSnapshots(db)
    const old = all.slice(KEEP).map(s => BACKUP_PREFIX + s.name)
    if (old.length) await db.storage.from(VAULT_BUCKET).remove(old)
  } catch { /* pruning is housekeeping */ }
}

/** Newest first. */
export async function listSnapshots(db = supabaseAdmin()): Promise<{ name: string; bytes: number; at: string }[]> {
  const { data } = await db.storage.from(VAULT_BUCKET).list(BACKUP_PREFIX.replace(/\/$/, ''), { limit: 1000, sortBy: { column: 'name', order: 'desc' } })
  return ((data || []) as any[])
    .filter(o => /\.json\.enc$/.test(String(o.name)))
    .map(o => ({ name: String(o.name), bytes: Number(o.metadata?.size || 0), at: String(o.created_at || o.updated_at || '') }))
    .sort((a, b) => (a.name < b.name ? 1 : -1))
}

/** Open one snapshot (server side only; the caller has already checked the code + Super Admin). */
export async function readSnapshot(name: string): Promise<any | null> {
  const safe = String(name || '').replace(/[^A-Za-z0-9._-]/g, '')
  if (!safe) return null
  const db = supabaseAdmin()
  const dl = await db.storage.from(VAULT_BUCKET).download(BACKUP_PREFIX + safe)
  if (dl.error || !dl.data) return null
  const sealed = Buffer.from(await dl.data.arrayBuffer()).toString('utf8')
  try { return JSON.parse(decryptSecret(sealed)) } catch { return null }
}

// ── CSV ────────────────────────────────────────────────────────────────────────────────────────

function csvCell(v: any): string {
  const s = v == null ? '' : String(v)
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

/** The human backup. DECRYPTS every secret — only ever called after Super Admin + vault code. */
export function itemsToCsv(rows: any[]): string {
  const lines = [CSV_COLUMNS.join(',')]
  for (const r of rows) {
    let password = ''
    if (r.secret_cipher) { try { password = decryptSecret(String(r.secret_cipher)) } catch { password = '(unreadable — stored under a different VAULT_KEY)' } }
    let notes = ''
    try { notes = readNotesOf(r) } catch { notes = '(unreadable — stored under a different VAULT_KEY)' }
    lines.push([
      r.category, r.title, r.username, password, r.url, r.property_id, r.unit_no, notes,
      Array.isArray(r.tags) ? r.tags.join(',') : '', r.kind, r.expires_on, r.owner_email, r.updated_at,
    ].map(csvCell).join(','))
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
