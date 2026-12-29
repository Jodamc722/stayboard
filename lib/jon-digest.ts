// JON'S QUIET PLAN, server side (Jon 2026-12-14, noise audit). Rules and wording: lib/jon-digest-rules.ts (tested).
//   stashDm    a KPI or inactivity line for Jon's 1 PM / 5 PM digest (jon_dm_digest)
//   stashMail  an email for Jon's one morning / one evening email (jon_mail_bundle), called from lib/gmail-send
//   flushDue   /api/cron/jon-digest at :20 and :50: sends every digest and bundle whose time has come
// Off switch: app_settings jon_quiet { dm: false } sends the DMs one by one again; { on: false } stops the email bundle.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting } from './app-settings'
import { etDay } from './bulletin'
import { checkinText } from './eve/teammate-voice'
import { dmSlotFor, pickLines, bundleMail, bundleSettingsFrom, MAIL_DUE, type BundleSettings, type MailSlot, type DigestLine } from './jon-digest-rules'

export const QUIET_KEY = 'jon_quiet'
const JON_EMAIL = 'jon@stay-hospitality.com'
const APP = (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/$/, '')

export function etMinutesNow(ms = Date.now()): number {
  const p = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).formatToParts(new Date(ms))
  const g = (t: string) => Number(p.find(x => x.type === t)?.value || 0)
  return g('hour') * 60 + g('minute')
}

export async function quietSettings(): Promise<{ dm: boolean; mail: BundleSettings }> {
  const raw = await getSetting<any>(QUIET_KEY, null).catch(() => null)
  return { dm: !(raw && raw.dm === false), mail: bundleSettingsFrom(raw, JON_EMAIL) }
}

/** Hold lines for Jon's next digest. Returns false when the digest is switched off (the caller sends as before). */
export async function stashDm(source: string, lines: { key: string; rank: number; line: string }[], nowMs = Date.now()): Promise<{ ok: boolean; held: boolean; error?: string }> {
  const q = await quietSettings()
  if (!q.dm) return { ok: true, held: false }
  if (!lines.length) return { ok: true, held: true }
  const day = etDay(new Date(nowMs)), slot = dmSlotFor(etMinutesNow(nowMs))
  const { error } = await supabaseAdmin().from('jon_dm_digest').insert(lines.map(l => ({ day, slot, source, key: String(l.key).slice(0, 300), rank: l.rank, line: String(l.line).slice(0, 400) })))
  return error ? { ok: false, held: false, error: String(error.message || error).slice(0, 160) } : { ok: true, held: true }
}

/** Hold Jon's copy of an email for the bundle. For Projects today, a list the same as the last one is dropped. */
export async function stashMail(o: { slot: MailSlot; source: string; subject: string; html: string; sig?: string | null }, nowMs = Date.now()): Promise<{ ok: boolean; skipped?: string; error?: string }> {
  const db: any = supabaseAdmin()
  const day = etDay(new Date(nowMs))
  if (o.sig) {
    const { data } = await db.from('jon_mail_bundle').select('sig,day').eq('source', o.source).lt('day', day).order('day', { ascending: false }).limit(1)
    if (data?.[0]?.sig && data[0].sig === o.sig) return { ok: true, skipped: 'same list as last time' }
  }
  const { error } = await db.from('jon_mail_bundle').insert({ day, slot: o.slot, source: o.source, subject: String(o.subject).slice(0, 300), html: o.html, sig: o.sig || null })
  return error ? { ok: false, error: String(error.message || error).slice(0, 160) } : { ok: true }
}

const dayLabel = (day: string) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })

/** The lines that still hold. A clean that started or finished since is not "not started"; a finished one is not running
 *  long. A task Breezeway can't show right now is left out; lines about people and hours stay. */
async function stillTrue(rows: any[]): Promise<{ rows: any[]; settled: number }> {
  const idOf = (r: any) => (r.source === 'hk_kpi' ? (/^[A-Za-z0-9 ]+:(\d{6,12})$/.exec(String(r.key)) || [])[1] || '' : '')
  const ids = Array.from(new Set(rows.map(idOf).filter(Boolean)))
  if (!ids.length) return { rows, settled: 0 }
  const { liveTasks } = await import('./eve/still-open')
  const live = await liveTasks(ids)
  const over = new Set<string>(), keep: any[] = []
  for (const r of rows) {
    const id = idOf(r), t = id ? live[id] : null
    if (!t) { keep.push(r); continue }
    if (t.state === 'unread') continue
    if (t.state === 'done' || t.state === 'gone' || (t.state === 'running' && /not started/.test(String(r.line)))) { over.add(id); continue }
    keep.push(r)
  }
  return { rows: keep, settled: over.size }
}

/** Send every digest and bundle that is due. Claims rows (sent_at) before sending, so two runs never send twice;
 *  a failed send releases them for the next run. */
export async function flushDue(nowMs = Date.now()): Promise<{ ok: boolean; reason: string }> {
  const db: any = supabaseAdmin()
  const day = etDay(new Date(nowMs)), now = etMinutesNow(nowMs)
  const notes: string[] = []
  await db.from('jon_dm_digest').delete().lt('day', new Date(nowMs - 14 * 86400000).toISOString().slice(0, 10)).then(() => null, () => null)
  await db.from('jon_mail_bundle').delete().lt('day', new Date(nowMs - 14 * 86400000).toISOString().slice(0, 10)).then(() => null, () => null)

  // ── Slack digest ──
  const { data: dm, error: de } = await db.from('jon_dm_digest').select('id,slot,source,key,rank,line,created_at').eq('day', day).is('sent_at', null).lte('slot', now).limit(500)
  if (de) notes.push('dm read: ' + String(de.message || de).slice(0, 100))
  const dmRows = (dm || []) as any[]
  if (dmRows.length) {
    const stamp = new Date(nowMs).toISOString()
    const ids = dmRows.map(r => r.id)
    const { data: claimed } = await db.from('jon_dm_digest').update({ sent_at: stamp }).in('id', ids).is('sent_at', null).select('id')
    const mine = new Set(((claimed || []) as any[]).map(r => r.id))
    const taken = dmRows.filter(r => mine.has(r.id))
    // STILL TRUE? (Jon 12-27.) These lines were written up to four hours ago. On Dec 27 the 1 PM message said a clean was
    // not started six minutes after it had been. Every line about one Breezeway task is read live first.
    const { rows, settled } = await stillTrue(taken)
    if (!rows.length && taken.length) notes.push(`dm: nothing left to say (${settled} already handled)`)
    if (rows.length) {
      const slot = Math.max(...rows.map(r => Number(r.slot)))
      const pick = pickLines(rows.map(r => ({ key: r.key, source: r.source, rank: Number(r.rank), line: r.line, at: r.created_at } as DigestLine)))
      const h = Math.floor(slot / 60)
      const text = checkinText({ hour: (h % 12 || 12) + (h < 12 ? ' AM' : ' PM'), lines: pick.lines.map(l => l.line), more: pick.more, settled, boardUrl: APP + '/command' })
      const { JON_SLACK_ID } = await import('./slack-rules')
      const { dmUser } = await import('./slack')
      const r = await dmUser(JON_SLACK_ID, text, undefined, { agent: 'Eve, chief of staff' })
      if (r.ok) notes.push(`dm: ${pick.lines.length} line(s)${pick.more ? ` +${pick.more}` : ''}`)
      else { await db.from('jon_dm_digest').update({ sent_at: null }).in('id', taken.map(x => x.id)); notes.push('dm failed: ' + String(r.error || '').slice(0, 80)) }
    }
  }

  // ── Email bundles ──
  const q = await quietSettings()
  for (const slot of ['morning', 'evening'] as MailSlot[]) {
    if (now < MAIL_DUE[slot]) continue
    const { data: parts } = await db.from('jon_mail_bundle').select('id,source,subject,html').eq('day', day).eq('slot', slot).is('sent_at', null).order('created_at').limit(20)
    const list = (parts || []) as any[]
    if (!list.length) continue
    const stamp = new Date(nowMs).toISOString()
    const { data: claimed } = await db.from('jon_mail_bundle').update({ sent_at: stamp }).in('id', list.map(p => p.id)).is('sent_at', null).select('id')
    const mine = new Set(((claimed || []) as any[]).map(r => r.id))
    const go = list.filter(p => mine.has(p.id))
    if (!go.length) continue
    const m = go.length === 1 ? { subject: go[0].subject, html: go[0].html } : bundleMail({ slot, dayLabel: dayLabel(day), parts: go })
    const { sendGmail } = await import('./gmail-send')
    const r = await sendGmail({ fromEmail: q.mail.jon, to: [q.mail.jon], subject: m.subject, html: m.html, source: 'jon-bundle' }).catch((e: any) => ({ ok: false, error: String(e?.message || e) }))
    if (r.ok) notes.push(`${slot} email: ${go.length} part(s)`)
    else { await db.from('jon_mail_bundle').update({ sent_at: null }).in('id', go.map(p => p.id)); notes.push(`${slot} email failed: ` + String((r as any).error || '').slice(0, 80)) }
  }
  return { ok: !notes.some(n => /failed/.test(n)), reason: notes.join(' · ') || 'nothing due' }
}
