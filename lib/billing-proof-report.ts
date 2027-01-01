// THE MISSING-PROOF REPORT (Jon, 2026-12-15: "flag tasks with no descriptions, photos or checklists
// completed. If any are missing need to report, team need to fill that in." Path: Gus). Once each
// morning, for each market set in app_settings billing_rules.report.markets: the finished maintenance
// jobs (24 hours or more) that sit in Needs team for missing proof, as one Slack post through the
// Eve bot (agent_ops slack_post). Off unless billing_rules.enabled AND billing_rules.report.enabled.
// Deliveries and non-maintenance never appear: they are not billed, so there is nothing to prove.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting, getSettingFresh, setSetting } from './app-settings'
import { billingRange } from './billing'
import { marketOf } from './segments'
import { readRulesSetting, proofReportText, RULES_KEY, BILLING_CHANNELS_KEY, billingChannels, type ProofItem } from './billing-rules'

const SENT_KEY = 'billing_proof_report_sent'
const APP = () => (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')
const ymdET = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const shift = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)

export async function runProofReport(opts: { dry?: boolean } = {}): Promise<{ ok: boolean; why: string; markets: Record<string, { items: number; queued: boolean; text?: string; held?: string }> }> {
  const s = readRulesSetting(await getSetting<any>(RULES_KEY, null))
  if (!s.enabled || (!s.report.enabled && !opts.dry)) return { ok: true, why: 'off', markets: {} }
  const today = ymdET(new Date())
  if (!opts.dry) { const last = await getSettingFresh<any>(SENT_KEY, null).catch(() => null); if (last && last.day === today) return { ok: true, why: 'already sent today', markets: {} } }
  const from = [s.from, shift(today, -30)].sort()[1]
  const { tasks } = await billingRange(from, shift(today, -1))
  const cutoff = Date.now() - 24 * 3600 * 1000
  const byMarket: Record<string, ProofItem[]> = {}
  for (const t of tasks) {
    const r = t.rule
    if (!r || r.bucket !== 'needs_team' || !r.flags.includes('missing_proof')) continue
    if (!r.proofMissing.some(m => m !== 'unchecked')) continue
    const fin = t.finishedAt ? Date.parse(t.finishedAt) : NaN
    if (!Number.isFinite(fin) || fin > cutoff) continue
    const m = marketOf(t.building, null, t.unit)
    ;(byMarket[m] = byMarket[m] || []).push({ id: t.id, unit: t.unit, title: r.title, missing: r.proofMissing, finishedBy: t.finishedBy || '' })
  }
  const out: Record<string, { items: number; queued: boolean; text?: string; held?: string }> = {}
  const allowed = billingChannels(await getSettingFresh<any>(BILLING_CHANNELS_KEY, null).catch(() => null))
  for (const [market, cfg] of Object.entries(s.report.markets)) {
    const items = (byMarket[market] || []).sort((a, b) => a.unit.localeCompare(b.unit))
    const text = proofReportText(market, items, APP() + '/billing', cfg.tag)
    if (!text) { out[market] = { items: 0, queued: false }; continue }
    if (opts.dry) { out[market] = { items: items.length, queued: false, text, ...(allowed.includes(cfg.channel) ? {} : { held: 'not a billables channel (rule 13)' }) }; continue }
    if (!allowed.includes(cfg.channel)) { out[market] = { items: items.length, queued: false, held: 'not a billables channel (rule 13)' }; continue }
    // refs: [] — these jobs are finished on purpose; what is missing is their proof, which the list re-reads each morning.
    const { error } = await supabaseAdmin().from('agent_ops').insert({ op: 'slack_post', dry: false, requested_by: 'billing-proof-report', args: { channel: cfg.channel, text, refs: [] } })
    out[market] = { items: items.length, queued: !error }
  }
  if (!opts.dry) await setSetting(SENT_KEY, { day: today, at: new Date().toISOString(), markets: out }, 'billing-proof-report')
  return { ok: true, why: opts.dry ? 'dry run' : 'sent', markets: out }
}
