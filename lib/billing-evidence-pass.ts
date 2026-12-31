// THE NIGHTLY PROOF CHECK (Penny 12-31, Jon's December billables audit: 209 held lines had never been checked,
// because Lighthouse read a Breezeway report only when someone opened the Billing desk). Each night this runs the
// desk's own report audit (lib/billing-evidence gatherEvidence) over the finished lines still marked "not checked
// yet", so the morning missing-proof report and the desk start from real answers. It reads Breezeway and writes
// only the stored audit (app_settings billing_evidence): it bills nothing, posts nothing and changes no task.
// It runs at the start of the morning missing-proof cron (/api/cron/billing-proof), because the project is at Vercel's
// cron limit; a lane left over carries to the next morning.
// OFF unless app_settings billing_evidence_pass = { "enabled": true } (Jon's yes on a card).
import 'server-only'
import { getSetting } from './app-settings'
import { billingRange } from './billing'
import { isTaskDone } from './task-done'
import { gatherEvidence, readEvidence, saveEvidence, type Evidence } from './billing-evidence'

export const PASS_KEY = 'billing_evidence_pass'
export const PASS_MAX = 120          // tasks per run (each is 3 Breezeway reads)
export const PASS_BUDGET_MS = 160_000
export const PASS_DAYS = 45

const ymdET = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const shift = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)

export async function runEvidencePass(opts: { dry?: boolean } = {}): Promise<{ ok: boolean; why: string; due: number; checked: number; remaining: number }> {
  const s = await getSetting<any>(PASS_KEY, null).catch(() => null)
  const on = !!(s && typeof s === 'object' && s.enabled === true)
  if (!on && !opts.dry) return { ok: true, why: 'off', due: 0, checked: 0, remaining: 0 }
  const today = ymdET(new Date())
  const { tasks } = await billingRange(shift(today, -PASS_DAYS), shift(today, -1))
  const have = await readEvidence()
  // Only lines the rules would bill, finished, and still "not checked yet": the same set the desk would ask about.
  const due = tasks.filter(t => t.rule && t.rule.proofMissing.includes('unchecked') && isTaskDone(t.status, t.finishedAt) && /^\d+$/.test(String(t.id)) && !have[String(t.id)])
  if (opts.dry) return { ok: true, why: on ? 'dry run' : 'dry run (switch off)', due: due.length, checked: 0, remaining: due.length }
  const todo = due.slice(0, PASS_MAX)
  let photosById: Record<string, number> = {}
  try { const { readExtras } = await import('./task-extras'); const ex: any = await readExtras(); for (const t of todo) photosById[t.id] = Array.isArray(ex?.[t.id]?.photos) ? ex[t.id].photos.length : 0 } catch { photosById = {} }
  const out: Record<string, Evidence> = {}
  const started = Date.now()
  for (let i = 0; i < todo.length; i += 4) {
    if (Date.now() - started > PASS_BUDGET_MS) break
    await Promise.all(todo.slice(i, i + 4).map(async t => {
      try { out[t.id] = await gatherEvidence(t.id, { name: t.name, description: t.description }, photosById[t.id] || 0) } catch { /* next night */ }
    }))
    // Save as it goes, so a timeout loses at most one batch.
    if ((i / 4) % 5 === 4) { await saveEvidence(out, 'billing-evidence-pass').catch(() => {}) }
  }
  await saveEvidence(out, 'billing-evidence-pass')
  const checked = Object.keys(out).length
  return { ok: true, why: 'ran', due: due.length, checked, remaining: Math.max(0, due.length - checked) }
}
