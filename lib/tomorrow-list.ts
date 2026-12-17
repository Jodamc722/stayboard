// TOMORROW'S LIST, PER MARKET (server side of lib/tomorrow-list-rules). Reads tomorrow's day sheet once, builds one
// post per market group and queues each as an agent_ops slack_post row (the Eve bot path: label, lint, the 12-15
// done-check at send time, the per-channel cap). Replies in the market's morning thread when Bree's morning post for
// that market exists today; otherwise posts top-level. Ships OFF: app_settings tomorrow_list.on must be true.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting, getSettingFresh, setSetting } from './app-settings'
import { buildDaySheet } from './daysheet'
import { withLabel } from './slack-label'
import { mergeTomorrowSettings, tomorrowDue, tomorrowModel, tomorrowText, TOMORROW_KEY, TOMORROW_SENT_KEY, TOMORROW_AGENT, type TomorrowSettings } from './tomorrow-list-rules'

const TZ = 'America/New_York'
const ymdET = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d)
const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
function etMinutes(d = new Date()): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)
  const h = Number(p.find(x => x.type === 'hour')?.value || 0), m = Number(p.find(x => x.type === 'minute')?.value || 0)
  return h * 60 + m
}

export async function tomorrowSettings(): Promise<TomorrowSettings> {
  return mergeTomorrowSettings(await getSetting<any>(TOMORROW_KEY, null).catch(() => null))
}

/** Today's morning post for this market in the channel (Bree's), so the list can reply under it. */
async function morningThread(channel: string, label: string, today: string): Promise<string | null> {
  const { data } = await supabaseAdmin().from('agent_ops').select('args,result,ran_at')
    .eq('op', 'slack_post').eq('status', 'done').eq('dry', false)
    .gte('ran_at', new Date(Date.now() - 20 * 3600_000).toISOString()).limit(300)
  const want = label.toUpperCase()
  for (const r of ((data || []) as any[])) {
    const a = r.args || {}, res = r.result || {}
    if (String(a.channel || '') !== channel || a.thread_ts || a.threadTs) continue
    if (!r.ran_at || ymdET(new Date(r.ran_at)) !== today) continue
    if (!/^bree\b/i.test(String(res.agent || a.agent || ''))) continue
    if (!String(a.text || '').toUpperCase().includes(want)) continue
    const ts = String(res.ts || '')
    if (/^\d{9,11}\.\d{6}$/.test(ts)) return ts
  }
  return null
}

export type TomorrowPreview = { label: string; text: string; quiet: boolean; items: number; threadTs: string | null; queued?: boolean; error?: string }

/** Build (and, unless dry, queue) tomorrow's posts. `force` skips the time/once-a-day gate (Send now / dry). */
export async function tomorrowListPass(opts: { dry?: boolean; force?: boolean; date?: string } = {}): Promise<{ ok: boolean; why: string; date: string; posts: TomorrowPreview[] }> {
  const st = await tomorrowSettings()
  const today = ymdET(new Date())
  const date = opts.date && /^\d{4}-\d{2}-\d{2}$/.test(opts.date) ? opts.date : addDays(today, 1)
  if (!opts.dry && !opts.force) {
    const last = await getSettingFresh<any>(TOMORROW_SENT_KEY, null).catch(() => null)
    const due = tomorrowDue({ on: st.on, time: st.time, nowMin: etMinutes(), alreadyToday: !!(last && last.day === today) })
    if (!due.due) return { ok: true, why: due.why, date, posts: [] }
  }
  if (!opts.dry && !st.on) return { ok: true, why: 'switched off', date, posts: [] }
  const sheet: any = await buildDaySheet(date, 'all')
  if (!sheet?.ok) return { ok: false, why: 'day sheet failed', date, posts: [] }
  const posts: TomorrowPreview[] = []
  for (const label of Object.keys(st.groups)) {
    const m = tomorrowModel(label, st.groups[label], sheet.departures || [], sheet.arrivals || [], st.holdNames)
    const t = tomorrowText(m, date, st.tags[label] ?? null)
    const threadTs = await morningThread(st.channel, label, today).catch(() => null)
    const text = withLabel(t.text, TOMORROW_AGENT)
    const p: TomorrowPreview = { label, text, quiet: t.quiet, items: m.items.length, threadTs }
    if (!opts.dry && (!t.quiet || st.postQuiet)) {
      const { error } = await supabaseAdmin().from('agent_ops').insert({
        op: 'slack_post', dry: false, requested_by: 'tomorrow-list',
        args: { channel: st.channel, text, refs: t.refs, ...(threadTs ? { thread_ts: threadTs } : {}) },
      })
      p.queued = !error
      if (error) p.error = String(error.message || error).slice(0, 200)
    }
    posts.push(p)
  }
  if (!opts.dry) await setSetting(TOMORROW_SENT_KEY, { day: today, date, at: new Date().toISOString(), posts: posts.map(p => ({ label: p.label, items: p.items, queued: !!p.queued, quiet: p.quiet })) }, 'tomorrow-list')
  return { ok: true, why: opts.dry ? 'dry run' : 'queued', date, posts }
}
