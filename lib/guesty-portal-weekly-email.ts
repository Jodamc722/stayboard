// THE FRIDAY GUESTY PORTAL EMAIL, as HTML (lib/guesty-portal-weekly). Pure, so the test and a sample can build it.
import { stayEmail, escHtml } from './email-layout'
import { stepsFor, type GPList } from './guesty-portal-weekly-rules'

const dayLabel = (day: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(day + 'T12:00:00Z'))
const timeLabel = (isoTime: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(isoTime))

export function portalEmail(l: GPList, o: { origin: string; today: string; checkedAt: string }): { subject: string; html: string } {
  const base = o.origin.replace(/\/$/, ''), n = l.todo.length, one = n === 1
  const link = (code: string, name: string) => `<a href="${escHtml(base + '/owner-onboarding/' + code)}" style="color:#0A175F;font-weight:600">${escHtml(name)}</a>`
  const fresh = l.waiting.filter(w => w.isNew).length + l.newDone.length
  const rows = l.todo.map(r => [
    link(r.code, r.name) + (r.isNew ? '<br><span style="font-size:12px;color:#6B6B6B">New this week</span>' : ''),
    escHtml(r.units.join(', ')),
    escHtml(stepsFor(r)),
  ])
  const after = [
    ...(l.waiting.length ? ['<b>Nothing to do yet</b>, because there is no Guesty listing: ' + l.waiting.map(w => link(w.code, w.name) + ' (' + escHtml(w.home) + (w.isNew ? ', new this week' : '') + ')').join(', ') + '.'] : []),
    ...(l.newDone.length ? ['<b>New this week and already added:</b> ' + l.newDone.map(w => link(w.code, w.name)).join(', ') + '.'] : []),
    ...(n ? ['Owners come off this list by themselves once Guesty shows their portal access on, so there is nothing to tick.'] : []),
  ]
  const subject = n ? `Owners to add to the Guesty portal: ${n} · ${dayLabel(o.today)}` : `New owners this week: ${fresh} · ${dayLabel(o.today)}`
  const html = stayEmail({
    origin: o.origin, preheader: n ? `${n} ${one ? 'owner still needs' : 'owners still need'} Guesty portal access.` : 'No owners to add to the Guesty portal this week.',
    eyebrow: 'Owner onboarding · weekly', heading: n ? (one ? '1 owner to add to the Guesty portal' : `${n} owners to add to the Guesty portal`) : 'New owners this week',
    paragraphs: ['Hi Bethany and Bernadette,', n ? `${one ? 'This owner still needs' : 'These owners still need'} to be added to the Guesty owner portal. Their contact details are on their onboarding page in Lighthouse; tap a name to open it.` : 'Nobody needs adding to the Guesty portal this week.'],
    ...(n ? { list: ['If the owner isn’t in Guesty yet, create them with the email on their onboarding page.', 'Assign every unit listed next to their name.', 'On the owner’s page in Guesty, open Portal settings, turn on Enable portal access and send the invite.'], ordered: true, table: { head: ['Owner', 'Units', 'What’s needed'], rows } } : {}),
    after,
    footer: 'Sent by Lighthouse for Stay Hospitality · Fridays · Guesty last read ' + escHtml(timeLabel(o.checkedAt)),
  })
  return { subject, html }
}
