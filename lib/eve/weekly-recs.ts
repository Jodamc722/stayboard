// THE WEEKLY RECOMMENDATIONS — the gatherer and the send (lib/eve/weekly-recs-rules.ts says why and
// writes it). One email to Jon on Monday morning. Counted from the records; no model call.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { sendGmail } from '@/lib/gmail-send'
import { sendResendEmail } from '@/lib/resend-send'
import { practiceReport } from './practice'
import { runAppStudy, appStudyReport } from './app-study'
import { pickRecs, recsEmail, type RecInput, type Rec } from './weekly-recs-rules'

export const WEEKLY_KEY = 'eve_weekly_recs'
const SENDER = 'jon@stay-hospitality.com'
const str = (v: any) => (v == null ? '' : String(v))
const LEARN_TASKS = ['practice-draft', 'practice-judge', 'corroborate', 'deep-study', 'outside-study']

export type WeeklyCfg = { on: boolean; to: string[]; lastSent: { week: string; at: string; n: number } | null }
export function normWeekly(r: any): WeeklyCfg {
  const to = (Array.isArray(r?.to) ? r.to : []).map((x: any) => str(x).trim().toLowerCase()).filter((x: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).slice(0, 5)
  return { on: r?.on !== false, to: to.length ? to : [SENDER], lastSent: r?.lastSent && typeof r.lastSent.week === 'string' ? r.lastSent : null }
}

export async function gatherWeek(): Promise<RecInput> {
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 7 * 86400_000).toISOString()
  const [p, appFresh] = await Promise.all([practiceReport('guest_care').catch(() => null), runAppStudy().catch(() => null)])
  const app = appFresh && appFresh.ok ? appFresh : await appStudyReport().catch(() => null)
  const input: RecInput = {
    practice: { rate: p?.last7.fair ?? p?.last7.rate ?? null, graded: p?.last7.fairGraded ?? p?.last7.graded ?? 0, prevRate: p?.prev7.fair ?? p?.prev7.rate ?? null, prevGraded: p?.prev7.fairGraded ?? p?.prev7.graded ?? 0 },
    broken: app?.broken || [], briefs: app?.briefs || [], quiet: app?.quiet || [], windowDays: app?.windowDays || 14,
    twoWays: [], outside: [], learned: { rules: 0, insights: 0, outside: 0, buildings: 0 }, spend7: null,
  }
  try {
    const { data } = await db.from('eve_memory').select('text,kind,evidence,created_by').is('superseded_by', null).in('created_by', ['deep-study', 'outside-study', 'building-study']).gte('created_at', since).order('created_at', { ascending: false }).limit(2000)
    for (const r of ((data as any[]) || [])) {
      const ev = r.evidence || {}
      if (r.created_by === 'building-study') { input.learned.buildings++; continue }
      if (r.created_by === 'outside-study') {
        input.learned.outside++
        if (str(ev.idea)) input.outside.push({ text: str(r.text), idea: str(ev.idea), ours: str(ev.ours), source: str(ev.source), url: str(ev.url), area: str(ev.area) })
        continue
      }
      if (ev.records_check?.verdict === 'contradicted') input.twoWays.push({ text: str(r.text), note: str(ev.records_check.note) })
      else if (r.kind === 'rule' && str(ev.status) === 'confirmed') input.learned.rules++
      else if (r.kind !== 'rule') input.learned.insights++
    }
    // Where we do it differently comes before where our records say nothing.
    const rows = (data as any[]) || []
    const diff = new Set(rows.filter(r => r.created_by === 'outside-study' && str(r.evidence?.compare) === 'different').map(r => str(r.text)))
    input.outside.sort((a, b) => Number(diff.has(b.text)) - Number(diff.has(a.text)))
  } catch { /* the email says less */ }
  try {
    const { data } = await db.from('ai_usage').select('cost_usd').in('task', LEARN_TASKS).gte('at', since).limit(20000)
    input.spend7 = Math.round(((data as any[]) || []).reduce((a, r) => a + (Number(r.cost_usd) || 0), 0) * 100) / 100
  } catch { /* unknown */ }
  return input
}

export type WeeklyRun = { ok: boolean; error?: string; skipped?: string; recs: Rec[]; to: string[]; subject?: string; html?: string }

/** Monday's send. `test` sends now without recording it; `preview` builds it and sends nothing. */
export async function runWeeklyRecs(origin: string, opts: { test?: boolean; preview?: boolean; force?: boolean } = {}): Promise<WeeklyRun> {
  const cfg = normWeekly(await getSettingFresh<any>(WEEKLY_KEY, null))
  const out: WeeklyRun = { ok: true, recs: [], to: cfg.to }
  try {
    if (!cfg.on && !opts.test && !opts.preview) { out.skipped = 'the weekly email is switched off'; return out }
    const week = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
    if (!opts.test && !opts.preview && !opts.force && cfg.lastSent && Date.now() - Date.parse(cfg.lastSent.at) < 5 * 86400_000) { out.skipped = 'already sent this week'; return out }
    const input = await gatherWeek()
    out.recs = pickRecs(input)
    const weekOf = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' })
    const mail = recsEmail(input, out.recs, weekOf, origin)
    out.subject = mail.subject; out.html = mail.html
    if (opts.preview) return out
    const subject = (opts.test ? '[Test] ' : '') + mail.subject
    let r: { ok: boolean; error?: string } = await sendGmail({ fromEmail: SENDER, to: cfg.to, subject, html: mail.html, source: 'eve-weekly-recs' }).catch((e: any) => ({ ok: false, error: str(e?.message || e) }))
    if (!r.ok) { const b = await sendResendEmail({ to: cfg.to, subject, html: mail.html }).catch((e: any) => ({ ok: false, error: str(e?.message || e) })); if (b.ok) r = { ok: true }; else r = { ok: false, error: str(r.error || b.error).slice(0, 180) } }
    if (!r.ok) { out.ok = false; out.error = r.error; return out }
    if (!opts.test) await setSetting(WEEKLY_KEY, { ...cfg, lastSent: { week, at: new Date().toISOString(), n: out.recs.length } }, 'eve-weekly-recs')
    return out
  } catch (e: any) { out.ok = false; out.error = str(e?.message || e).slice(0, 200); return out }
}
