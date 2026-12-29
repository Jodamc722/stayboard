// THE FIX BUTTON'S RULES (Jon, 2026-12-19: "an agent that will go in and fix it, or you can then say fix
// and then prompt what you want to fix … built into Lighthouse"). Pure functions, no I/O, so the guards
// that decide what the agent may read and what an approved fix may change are tested on their own
// (lib/__tests__/fix-rules.test.mjs).
//
// THE SHAPE OF A FIX. The agent never changes anything. It reads (one SELECT at a time, through
// fix_read_sql, plus the code and the page's own API answers) and it PROPOSES:
//   data  one table, rows picked by equality on a few columns, new values for a few columns. An admin
//         approves it on /fixes; the values it replaced are kept so it can be undone.
//   code  the cause in the code, the files, the change, and a ready prompt for Claude, who builds it as
//         a pull request. Code never changes from inside Lighthouse.

export type DataProposal = {
  id: string
  kind: 'data'
  title: string
  why: string
  table: string
  match: Record<string, string | number | boolean | null>
  set: Record<string, string | number | boolean | null>
  /** The rows as they were when the agent proposed it (for the approver to compare). */
  preview?: any[]
  /** true when the table is a copy of another system (Guesty, Breezeway…) that the next sync overwrites. */
  mirror?: boolean
  state: 'proposed' | 'applied' | 'rejected' | 'undone' | 'failed'
  decided_by?: string | null
  decided_at?: string | null
  /** At apply time: each changed row's key and the old values of the changed columns. */
  before?: { key: Record<string, any>; old: Record<string, any> }[]
  rows?: number
  note?: string | null
}

export type CodeProposal = {
  id: string
  kind: 'code'
  title: string
  why: string
  files: string[]
  change: string
  prompt: string
  state: 'proposed' | 'approved' | 'rejected' | 'done'
  decided_by?: string | null
  decided_at?: string | null
  note?: string | null
}

export type Proposal = DataProposal | CodeProposal

/** Tables the agent may never propose to change: who may sign in and with what role, secrets, its own log. */
export const NO_WRITE_TABLES = [
  'app_users', 'app_roles', 'garden_roles', 'app_settings', 'api_keys', 'api_key_log', 'fix_requests',
  'eve_memories', 'eve_chats', 'eve_conversations', 'ai_usage', 'audit_log', 'door_code_audit', 'share_settings',
]

/** The vault keeps its own rules (lib/vault): the fix agent neither reads nor changes any of its tables. */
export const isVaultTable = (table: string): boolean => /^vault_/i.test(table)

/** Tables filled from another system by a sync. A change here is overwritten on the next sync, so the
 *  real fix is in that system or in the sync code — the agent says so and the approver sees a warning. */
export const MIRROR_PREFIXES = ['guesty_', 'breezeway_', 'talkroute_', 'cloudbeds_', 'slack_', 'quo_', 'pricelabs_', 'hostaway_']

export const MAX_ROWS_PER_FIX = 25
export const MAX_MATCH_COLS = 4
export const MAX_SET_COLS = 6

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/

export const isIdent = (s: any): boolean => typeof s === 'string' && IDENT.test(s)
export const isMirror = (table: string): boolean => MIRROR_PREFIXES.some(p => table.startsWith(p))

/** Why the agent's SELECT would be refused — the same rules fix_read_sql enforces in the database, checked
 *  first here so the agent gets a plain answer without a round trip. null = fine. */
export function sqlProblem(q: any): string | null {
  const body = String(q || '').trim().replace(/;\s*$/, '')
  if (!body) return 'Empty query.'
  if (body.length > 6000) return 'Query too long; keep it under 6000 characters.'
  if (!/^(select|with)\s/i.test(body)) return 'Only one SELECT (or WITH … SELECT) is allowed.'
  if (body.indexOf(';') >= 0) return 'One statement only.'
  if (/\b(insert|update|delete|merge|alter|drop|create|grant|revoke|truncate|copy|call|execute|lock|vacuum|analyze|refresh|listen|notify|pg_sleep|dblink|lo_import|lo_export|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|set_config)\b/i.test(body)) return 'Reads only: that statement is not allowed.'
  if (/\b(auth|vault|storage|net|supabase_functions|extensions|cron|pgsodium|graphql|realtime)\s*\./i.test(body)) return 'That schema is off limits.'
  if (/\bvault_\w/i.test(body)) return 'The vault is off limits to the fix agent.'
  if (/\b(query|table|cursor|schema|database)_to_xml|\bu&['"]/i.test(body)) return 'That form of query is not allowed.'
  if (/\b(app_settings|api_keys|api_key_log|share_settings)\b/i.test(body)) return 'That table holds secrets and is off limits to the fix agent.'
  return null
}

const scalar = (v: any) => v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'

/** Why a proposed data fix is not acceptable as a shape (the live checks — table exists, columns exist,
 *  rows found — happen in lib/fix/apply.ts). null = fine. */
export function dataProposalProblem(p: { table?: any; match?: any; set?: any }): string | null {
  const table = String(p.table || '')
  if (!isIdent(table)) return 'Name one table in the public schema (lower case, no schema prefix).'
  if (NO_WRITE_TABLES.indexOf(table) >= 0 || isVaultTable(table)) return `"${table}" cannot be changed by a fix (access, secrets or logs).`
  const m = p.match && typeof p.match === 'object' && !Array.isArray(p.match) ? p.match : null
  const s = p.set && typeof p.set === 'object' && !Array.isArray(p.set) ? p.set : null
  if (!m || !Object.keys(m).length) return 'Pick the rows with at least one column = value (the row id is best).'
  if (!s || !Object.keys(s).length) return 'Say which columns change and to what.'
  if (Object.keys(m).length > MAX_MATCH_COLS) return `At most ${MAX_MATCH_COLS} columns to pick the rows.`
  if (Object.keys(s).length > MAX_SET_COLS) return `At most ${MAX_SET_COLS} columns changed in one fix; split it.`
  for (const k of Object.keys(m)) { if (!isIdent(k)) return `"${k}" is not a column name.`; if (!scalar(m[k]) || m[k] === null) return `Match "${k}" on one plain value.` }
  for (const k of Object.keys(s)) { if (!isIdent(k)) return `"${k}" is not a column name.`; if (!scalar(s[k]) && !(s[k] && typeof s[k] === 'object')) return `"${k}" needs a plain value.` }
  for (const k of ['id', 'created_at']) if (k in s) return `"${k}" is never changed by a fix.`
  return null
}

export function codeProposalProblem(p: { title?: any; change?: any; prompt?: any; files?: any }): string | null {
  if (!String(p.title || '').trim()) return 'Give the code fix a short title.'
  if (String(p.change || '').trim().length < 20) return 'Say what has to change in the code, specifically.'
  if (String(p.prompt || '').trim().length < 40) return 'Write the prompt Claude will build the fix from.'
  if (p.files != null && !Array.isArray(p.files)) return 'files is a list of paths.'
  return null
}

/** What /fixes shows for a request, in one word. */
export function statusAfter(proposals: Proposal[], verdict: 'wrong' | 'not_wrong' | 'unsure'): 'answered' | 'needs_approval' | 'building' | 'fixed' | 'not_wrong' {
  if (proposals.some(p => p.state === 'proposed')) return 'needs_approval'
  // An approved code fix is not a fix yet: it waits for Claude to build and Jon to merge the pull request.
  if (proposals.some(p => p.state === 'approved')) return 'building'
  if (proposals.some(p => p.state === 'applied' || p.state === 'done')) return 'fixed'
  if (verdict === 'not_wrong') return 'not_wrong'
  return 'answered'
}

/** Same-origin API paths the page fetched, cleaned: /api/... only, no host, query kept, at most 15. */
export function cleanApis(list: any): string[] {
  const out: string[] = []
  for (const raw of Array.isArray(list) ? list : []) {
    let s = String(raw || '').trim()
    try { if (/^https?:\/\//i.test(s)) { const u = new URL(s); s = u.pathname + u.search } } catch { continue }
    if (!s.startsWith('/api/') || s.startsWith('/api/fix') || s.startsWith('/api/vault')) continue
    if (s.length > 300) s = s.slice(0, 300)
    if (out.indexOf(s) < 0) out.push(s)
  }
  return out.slice(-15)
}

/** Pages whose contents are never captured for a report: what is on screen there can be an opened secret. */
export const isSealedPage = (path: any): boolean => /^\/vault(\/|\?|#|$)/i.test(String(path || ''))

/** A GET the agent may replay to see what the page saw: our own API, no write-ish flags. */
export function replayable(path: any): boolean {
  const s = String(path || '')
  if (!s.startsWith('/api/') || s.startsWith('/api/fix') || s.startsWith('/api/cron') || s.startsWith('/api/vault') || s.startsWith('/api/auth')) return false
  if (/[?&](refresh|run|force|send|apply|push|sync|rebuild|delete)=/i.test(s)) return false
  return !/\.\.|\/\//.test(s.slice(1))
}

export const newId = () => Math.random().toString(36).slice(2, 10)
