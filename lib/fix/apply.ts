// APPLYING AN APPROVED DATA FIX, AND TAKING IT BACK (2026-12-19). Only /api/fix calls this, and only for an
// admin's Approve or Undo. The proposal is checked again against the live table first (it may be hours
// old): the table and every column must exist, the rows must still be there, and no more than
// MAX_ROWS_PER_FIX of them. Each row is changed by its primary key and read back; the old values of the
// changed columns are kept on the proposal, which is what Undo puts back — and Undo leaves alone any row
// somebody has changed again since.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { dataProposalProblem, isMirror, sqlProblem, MAX_ROWS_PER_FIX, type DataProposal } from './rules'

/** One read-only SELECT through fix_read_sql (GET → PostgREST runs it in a READ ONLY transaction). */
export async function readSql(q: string): Promise<{ rows: any[] } | { error: string }> {
  const bad = sqlProblem(q)
  if (bad) return { error: bad }
  const { data, error } = await supabaseAdmin().rpc('fix_read_sql', { q }, { get: true } as any)
  if (error) return { error: String(error.message || error).slice(0, 400) }
  return { rows: Array.isArray(data) ? data : [] }
}

export async function tableColumns(table: string): Promise<{ cols: { name: string; type: string; nullable: boolean }[]; pk: string[] } | { error: string }> {
  // table is checked by isIdent before it gets here, so it is safe inside the quotes.
  const c = await readSql(`select column_name as name, data_type as type, is_nullable = 'YES' as nullable from information_schema.columns where table_schema = 'public' and table_name = '${table}' order by ordinal_position`)
  if ('error' in c) return c
  if (!c.rows.length) return { error: `There is no table "${table}" in the public schema.` }
  const k = await readSql(`select kcu.column_name as name from information_schema.table_constraints tc join information_schema.key_column_usage kcu on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema and kcu.table_name = tc.table_name where tc.constraint_type = 'PRIMARY KEY' and tc.table_schema = 'public' and tc.table_name = '${table}' order by kcu.ordinal_position`)
  return { cols: c.rows as any, pk: 'error' in k ? [] : k.rows.map((r: any) => String(r.name)) }
}

const same = (a: any, b: any) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null) || String(a ?? '') === String(b ?? '')
const pick = (r: any, keys: string[]) => Object.fromEntries(keys.map(k => [k, r?.[k] ?? null]))

/** The live check, shared by the agent's propose step and the admin's Approve. */
export async function checkData(p: Pick<DataProposal, 'table' | 'match' | 'set'>): Promise<{ ok: true; rows: any[]; pk: string[]; mirror: boolean } | { ok: false; error: string }> {
  const shape = dataProposalProblem(p)
  if (shape) return { ok: false, error: shape }
  const tc = await tableColumns(p.table)
  if ('error' in tc) return { ok: false, error: tc.error }
  const names = new Set(tc.cols.map(c => c.name))
  const unknown = Object.keys(p.match).concat(Object.keys(p.set)).filter(k => !names.has(k))
  if (unknown.length) return { ok: false, error: `No such column on ${p.table}: ${unknown.join(', ')}.` }
  if (tc.pk.some(k => k in p.set)) return { ok: false, error: 'A fix never changes a row\'s key.' }
  const { data, error } = await supabaseAdmin().from(p.table).select('*').match(p.match as any).limit(MAX_ROWS_PER_FIX + 1)
  if (error) return { ok: false, error: String(error.message || error).slice(0, 300) }
  const rows = data || []
  if (!rows.length) return { ok: false, error: 'No row matches that any more.' }
  if (rows.length > MAX_ROWS_PER_FIX) return { ok: false, error: `More than ${MAX_ROWS_PER_FIX} rows match; narrow it.` }
  if (!tc.pk.length && rows.length > 1) return { ok: false, error: `${p.table} has no primary key, so a fix may change one row at a time.` }
  return { ok: true, rows, pk: tc.pk, mirror: isMirror(p.table) }
}

export async function applyData(p: DataProposal): Promise<{ ok: true; before: DataProposal['before']; rows: number; after: any[] } | { ok: false; error: string }> {
  const chk = await checkData(p)
  if (!chk.ok) return chk
  const db = supabaseAdmin()
  const setCols = Object.keys(p.set)
  const before: NonNullable<DataProposal['before']> = []
  const after: any[] = []
  for (const r of chk.rows) {
    const key = chk.pk.length ? pick(r, chk.pk) : { ...p.match }
    before.push({ key, old: pick(r, setCols) })
    const { error } = await db.from(p.table).update(p.set as any).match(key as any)
    if (error) return { ok: false, error: `Stopped after ${before.length - 1} of ${chk.rows.length} rows: ${String(error.message || error).slice(0, 240)}` }
    const back = await db.from(p.table).select(setCols.concat(Object.keys(key)).join(',')).match(key as any).limit(1)
    after.push(back.data?.[0] || null)
  }
  return { ok: true, before, rows: before.length, after }
}

export async function undoData(p: DataProposal): Promise<{ ok: true; restored: number; skipped: number } | { ok: false; error: string }> {
  if (!p.before || !p.before.length) return { ok: false, error: 'Nothing was recorded to put back.' }
  const db = supabaseAdmin()
  let restored = 0, skipped = 0
  for (const b of p.before) {
    const cols = Object.keys(b.old)
    const cur = await db.from(p.table).select(cols.join(',')).match(b.key as any).limit(1)
    const row: any = cur.data?.[0]
    // Somebody (or a sync) changed it again since the fix: leave their value alone.
    if (!row || cols.some(c => !same(row[c], (p.set as any)[c]))) { skipped++; continue }
    const { error } = await db.from(p.table).update(b.old as any).match(b.key as any)
    if (error) return { ok: false, error: String(error.message || error).slice(0, 300) }
    restored++
  }
  return { ok: true, restored, skipped }
}
