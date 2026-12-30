// THE WEEKLY ONBOARDING UPDATE (Jon, 2026-12-16: "ensure that we get a weekly email with all the new updates"). Every
// Monday morning: each owner in onboarding with what happened this week, where it stands, what is next and the open
// to-dos, plus the notes added this week. Internal only; it goes to the team list in app_settings 'oo_weekly'
// ({ to: string[] }, Jon only until he sets it). Sent through the onboarding mailer (lib/owner-onboard-mail).
import 'server-only'
import { listWithNext } from '@/lib/owner-onboard-list'
import { readRow, pendingOf, shortDate, EVT_WORDS, isComplete, type NextRow } from '@/lib/owner-onboard-next'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { sendOnboardingMail } from '@/lib/owner-onboard-mail'
import { escHtml } from '@/lib/email-layout'
import { ensureLaunch } from '@/lib/onboarding-launch-server'
import { LAUNCH_ITEMS } from '@/lib/onboarding-launch'

export const OO_WEEKLY = 'oo_weekly'
const DEFAULT_TO = ['jon@stay-hospitality.com']
const DAY = 86_400_000
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function weeklyRecipients(): Promise<string[]> {
  const s: any = await getSettingFresh<any>(OO_WEEKLY, null)
  const to = Array.isArray(s?.to) ? s.to.map((x: any) => String(x || '').trim().toLowerCase()).filter((x: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)) : []
  return to.length ? to.slice(0, 15) : DEFAULT_TO
}

/** The email for the week up to now. */
export async function buildWeekly(origin: string): Promise<{ subject: string; html: string; owners: number }> {
  const now = Date.now(), since = now - 7 * DAY, today = todayET()
  await ensureLaunch({ force: true }).catch(() => null)
  const [rows, t, n] = await Promise.all([
    listWithNext(),
    supabaseAdmin().from('owner_todos').select('*').is('deleted_at', null),
    supabaseAdmin().from('owner_notes').select('*').is('deleted_at', null).gte('created_at', new Date(since).toISOString()),
  ])
  const todos: any[] = t.data || [], notes: any[] = n.data || []
  const active = rows.filter(r => !r.archived).map(r => ({ r, x: readRow(r as unknown as NextRow, today, now) })).filter(({ x }) => !isComplete(x))
  const late = (d: string | null) => !!d && d < today
  const keyOf = (o: { oo_code: string | null; owner_name: string }) => o.oo_code || 'name:' + o.owner_name.trim().toLowerCase()
  const order = { late: 0, 'on-track': 1, waiting: 2, live: 3, archived: 4 } as Record<string, number>
  active.sort((a, b) => (order[a.x.status.key] ?? 5) - (order[b.x.status.key] ?? 5) || String(a.r.liveDate || '9999').localeCompare(String(b.r.liveDate || '9999')))

  const block = (title: string, sub: string, lines: string[]) =>
    `<tr><td style="padding:16px 0;border-bottom:1px solid #E6E1D8"><div style="font:600 15px/1.35 Helvetica,Arial,sans-serif;color:#1E2A3A">${title}</div>` +
    `<div style="font:13px/1.45 Helvetica,Arial,sans-serif;color:#6B6B6B;margin-top:2px">${sub}</div>` +
    (lines.length ? `<ul style="margin:8px 0 0;padding-left:18px;font:13.5px/1.5 Helvetica,Arial,sans-serif;color:#1E2A3A">${lines.map(l => '<li>' + l + '</li>').join('')}</ul>` : '') + `</td></tr>`
  const cards: string[] = []
  let lateTodos = 0
  for (const { r, x } of active) {
    const p = pendingOf(r as unknown as NextRow, now)
    const happened = (r.events || []).filter(e => Date.parse(e.at) >= since).map(e => EVT_WORDS[e.kind] + ' (' + shortDate(e.at.slice(0, 10)) + ')')
    const open = todos.filter(td => td.status === 'open' && keyOf(td) === r.code && !td.checklist_key)
    const done = todos.filter(td => td.status === 'done' && keyOf(td) === r.code && !td.checklist_key && td.done_at && Date.parse(td.done_at) >= since)
    const launch = todos.filter(td => keyOf(td) === r.code && td.checklist_key)
    const wk = notes.filter(nt => keyOf(nt) === r.code)
    lateTodos += open.filter(td => late(td.due_date)).length
    const lines: string[] = []
    if (happened.length) lines.push('<b>This week:</b> ' + escHtml(happened.join(', ')))
    lines.push('<b>Next:</b> ' + escHtml(x.next.text) + (x.next.who === 'owner' ? ' (owner)' : x.next.who === 'us' ? ' (us)' : ''))
    if (p.reminder) lines.push('<b>Follow-up:</b> ' + escHtml(p.reminder))
    if (p.open.length) lines.push('<b>Still missing:</b> ' + escHtml(p.open.map(o => o.label).join(', ')))
    if (launch.length) {
      const left = launch.filter(td => td.status === 'open')
      lines.push('<b>Launch checklist:</b> ' + (launch.length - left.length) + ' of ' + LAUNCH_ITEMS.length + ' done' + (left.length ? ' (open: ' + escHtml(left.map(td => td.title).join(', ')) + ')' : ''))
    }
    for (const td of open) lines.push((late(td.due_date) ? '<span style="color:#B42318;font-weight:600">' : '<span>') + 'To-do: ' + escHtml(td.title) + (td.due_date ? ' · due ' + escHtml(shortDate(td.due_date)) : '') + (td.assignee ? ' · ' + escHtml(td.assignee) : '') + '</span>')
    for (const td of done) lines.push('Done: ' + escHtml(td.title))
    for (const nt of wk) lines.push('<b>Note' + (nt.title ? ' · ' + escHtml(nt.title) : '') + ':</b> ' + escHtml(String(nt.body).slice(0, 600)).replace(/\n/g, '<br>'))
    const live = r.liveSince ? 'Live since ' + shortDate(r.liveSince) : r.liveDate ? 'Live date ' + shortDate(r.liveDate) : 'No live date'
    cards.push(block(escHtml(r.ownerName || 'Owner') + (r.property || r.unitLabel ? ' · ' + escHtml([r.property, r.unitLabel].filter(Boolean).join(' ')) : ''),
      escHtml([x.status.label, live, x.progress.label + ' steps'].join(' · ')), lines))
  }
  // owners with to-dos or notes who are not in onboarding
  const known = new Set(active.map(a => a.r.code))
  const others = new Map<string, { name: string; lines: string[] }>()
  for (const td of todos.filter(td => td.status === 'open' && !td.checklist_key && !known.has(keyOf(td)))) { const k = keyOf(td); if (!others.has(k)) others.set(k, { name: td.owner_name, lines: [] }); others.get(k)!.lines.push('To-do: ' + escHtml(td.title) + (td.due_date ? ' · due ' + escHtml(shortDate(td.due_date)) : '')) }
  for (const o of Array.from(others.values())) cards.push(block(escHtml(o.name), 'Not in onboarding', o.lines))

  const lateOwners = active.filter(a => a.x.status.key === 'late').length
  const summary = [active.length + ' owners in onboarding', lateOwners ? lateOwners + ' past their live date' : '', lateTodos ? lateTodos + ' to-dos past due' : '', notes.length ? notes.length + ' new notes' : ''].filter(Boolean).join(' · ')
  const url = origin.replace(/\/$/, '') + '/owner-onboarding/todos'
  const html = `<!doctype html><html><body style="margin:0;background:#F6F3EE"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#FFFFFF;border-radius:8px"><tr><td style="padding:28px 28px 8px">
<div style="font:600 10.5px/1.3 Helvetica,Arial,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#8A8172">Internal · weekly</div>
<h1 style="font:600 24px/1.25 Georgia,serif;color:#1E2A3A;margin:6px 0 4px">Owner onboarding this week</h1>
<p style="font:14px/1.5 Helvetica,Arial,sans-serif;color:#444;margin:0 0 6px">${escHtml(summary)}</p>
<p style="margin:12px 0 4px"><a href="${escHtml(url)}" style="display:inline-block;background:#1E2A3A;color:#FFFFFF;text-decoration:none;font:600 13px Helvetica,Arial,sans-serif;padding:10px 16px;border-radius:6px">Open the onboarding to-dos</a></p>
</td></tr><tr><td style="padding:0 28px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${cards.join('') || '<tr><td style="padding:16px 0;font:14px Helvetica,Arial,sans-serif;color:#666">Nobody is in onboarding right now.</td></tr>'}</table></td></tr></table>
</td></tr></table></body></html>`
  return { subject: 'Owner onboarding this week · ' + summary, html, owners: active.length }
}

/** Sends once per ISO week (the week's Monday is remembered), unless forced. */
export async function sendWeekly(origin: string, opts: { force?: boolean; preview?: boolean } = {}) {
  const today = todayET()
  const d = new Date(today + 'T12:00:00Z'); const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10)
  const s: any = (await getSettingFresh<any>(OO_WEEKLY, null)) || {}
  const to = await weeklyRecipients()
  const mail = await buildWeekly(origin)
  if (opts.preview) return { ok: true, preview: true, to, subject: mail.subject, html: mail.html }
  if (!opts.force && s.lastWeek === monday) return { ok: true, skipped: 'Already sent this week', to }
  const r = await sendOnboardingMail({ to, subject: mail.subject, html: mail.html })
  if (r.ok) await setSetting(OO_WEEKLY, { ...s, lastWeek: monday, lastAt: new Date().toISOString() }, null)
  return { ok: r.ok, error: r.error, to, owners: mail.owners }
}
