// The daily pass for the two-week live rule (rules: lib/owner-onboard-autolive; Jon, 2026-12-16). Server-only.
// Run by /api/cron/owner-onboarding-reminders every morning, BEFORE the reminders, so a record it closes out is already
// "live" when the reminder rules read it (lib/owner-onboard-remind remindState turns off on a done Live step).
//
// NOTHING IS EMAILED FROM HERE. It changes steps and saves through saveRecord (the index row is rebuilt there). It never
// calls the step-change route (app/api/owner-onboarding/[code]/route.ts), which is the only place the onboarding-call
// booking email (lib/owner-onboard-callinvite) is sent, and that email is not owed once the call step is done anyway
// (callInviteDue). Once the Live step is done the intro-call and portal set-up reminders stop; only the W-9 and
// bank-details reminder carries on while the paperwork step is open (Jon, 2026-12-16; lib/owner-onboard-remind).
import 'server-only'
import { listRecords, readRecord, saveRecord } from './owner-onboard-server'
import { liveSinceFor } from './owner-onboard-list'
import { stageOf } from './owner-onboard'
import { autoLiveSteps, autoLiveNote } from './owner-onboard-autolive'
import { autoLiveInternal } from './owner-onboard-internal'
import { recordRun } from './automation-runs'

const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export type AutoLiveChange = { code: string; owner: string; where: string; liveSince: string; changed: string[]; stageBefore: string; stageAfter: string; saved?: boolean; error?: string }

/** Every open onboarding whose unit has been taking guests for two weeks or more. `dry` reads and reports, writes nothing. */
export async function runAutoLive(o: { dry?: boolean; today?: string } = {}): Promise<{ ok: boolean; checked: number; changed: AutoLiveChange[]; error?: string }> {
  const started = Date.now(), today = o.today || todayET()
  const changed: AutoLiveChange[] = []
  let checked = 0
  try {
    // already Live (every step done) has nothing left to mark; archived links are left alone
    const rows = (await listRecords()).filter(x => !x.archived && x.stage !== 'Live').slice(0, 400)
    for (const x of rows) {
      const r = await readRecord(x.code).catch(() => null)
      if (!r || r.archived) continue
      checked++
      const since = await liveSinceFor(r)
      if (!since) continue
      const next = autoLiveSteps(r.steps, since, today)
      if (!next.changed.length) continue
      const row: AutoLiveChange = { code: r.code, owner: r.custom.ownerName, where: [r.attach.property, r.attach.unitLabel].filter(Boolean).join(' · '), liveSince: since, changed: next.changed, stageBefore: stageOf(r), stageAfter: stageOf({ steps: next.steps }) }
      if (!o.dry) {
        r.steps = next.steps
        // the internal checklist under Booking system (Jon, 2026-12-16): closed with the step, same note (lib/owner-onboard-internal)
        r.internal = autoLiveInternal(r.internal, next.changed, autoLiveNote(since), new Date().toISOString())
        const w = await saveRecord(r, 'auto-live').catch((e: any) => ({ ok: false, error: String(e?.message || e) }))
        row.saved = w.ok
        if (!w.ok) row.error = String(w.error || 'not saved').slice(0, 200)
      }
      changed.push(row)
      console.log('[owner-onboard auto-live]', o.dry ? 'would mark' : 'marked', row.code, row.owner, 'live since', since, 'steps:', next.changed.join(','), row.stageBefore, '->', row.stageAfter, row.error || '')
    }
    if (!o.dry) recordRun({ name: 'owner-onboard-auto-live', ok: true, itemCount: changed.filter(c => c.saved).length, detail: { checked, changed }, error: null, ms: Date.now() - started })
    return { ok: true, checked, changed }
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 300)
    if (!o.dry) recordRun({ name: 'owner-onboard-auto-live', ok: false, itemCount: 0, detail: { checked, changed }, error, ms: Date.now() - started })
    return { ok: false, checked, changed, error }
  }
}
