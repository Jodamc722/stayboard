// RECURRING TO-DOS, SERVER SIDE (rules: lib/desk-recurring-rules). Once a morning: insert today's rows into
// agent_desk_tasks, skipping any title that already exists. Ships OFF (app_settings desk_recurring.on).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting } from './app-settings'
import { DESK_AGENT_KEYS } from './agent-desk'
import { mergeRecurring, dueRows, DESK_RECURRING_KEY } from './desk-recurring-rules'

const ymdET = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)

export async function deskRecurringPass(opts: { dry?: boolean; day?: string } = {}) {
  const st = mergeRecurring(await getSetting<any>(DESK_RECURRING_KEY, null).catch(() => null), DESK_AGENT_KEYS)
  const today = opts.day && /^\d{4}-\d{2}-\d{2}$/.test(opts.day) ? opts.day : ymdET(new Date())
  if (!opts.dry && !st.on) return { ok: true, why: 'switched off', today, rows: [] as any[] }
  const want = dueRows(st, today, new Set())
  if (!want.length) return { ok: true, why: 'nothing due today', today, rows: [] as any[] }
  const db = supabaseAdmin()
  const { data, error } = await db.from('agent_desk_tasks').select('title').in('title', want.map(r => r.title)).limit(50)
  if (error) return { ok: false, why: 'could not read the desk: ' + error.message.slice(0, 160), today, rows: [] as any[] }
  const rows = dueRows(st, today, new Set(((data || []) as any[]).map(r => String(r.title))))
  if (opts.dry || !rows.length) return { ok: true, why: opts.dry ? 'dry run' : 'already on the board', today, rows }
  const ins = await db.from('agent_desk_tasks').insert(rows).select('id,title')
  if (ins.error) return { ok: false, why: 'insert failed: ' + ins.error.message.slice(0, 160), today, rows }
  return { ok: true, why: 'inserted', today, rows: ins.data || [] }
}
