// THE FRIDAY GUESTY PORTAL EMAIL, as HTML (lib/guesty-portal-weekly). Pure, so the test and a sample can build it.
import { stayEmail, escHtml } from './email-layout'
import { stepsFor, type GPRow } from './guesty-portal-weekly-rules'

const dayLabel = (day: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(day + 'T12:00:00Z'))
const timeLabel = (isoTime: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(isoTime))

export function portalEmail(list: GPRow[], o: { origin: string; today: string; checkedAt: string }): { subject: string; html: string } {
  const base = o.origin.replace(/\/$/, ''), n = list.length, one = n === 1
  const rows = list.map(r => [
    `<a href="${escHtml(base + '/owner-onboarding/' + r.code)}" style="color:#0A175F;font-weight:600">${escHtml(r.name)}</a>` + (r.isNew ? '<br><span style="font-size:12px;color:#6B6B6B">New this week</span>' : ''),
    escHtml(r.units.join(', ')),
    escHtml(stepsFor(r)),
  ])
  const html = stayEmail({
    origin: o.origin, preheader: `${n} ${one ? 'owner still needs' : 'owners still need'} Guesty portal access.`,
    eyebrow: 'Owner onboarding · weekly', heading: one ? '1 owner to add to the Guesty portal' : `${n} owners to add to the Guesty portal`,
    paragraphs: ['Hi Bethany and Bernadette,', `${one ? 'This owner still needs' : 'These owners still need'} to be added to the Guesty owner portal. Their contact details are on their onboarding page in Lighthouse; tap a name to open it.`],
    list: ['If the owner isn’t in Guesty yet, create them with the email on their onboarding page.', 'Assign every unit listed next to their name.', 'On the owner’s page in Guesty, open Portal settings, turn on Enable portal access and send the invite.'], ordered: true,
    table: { head: ['Owner', 'Units', 'What’s needed'], rows },
    after: ['Owners come off this list by themselves once Guesty shows their portal access on, so there is nothing to tick.'],
    footer: 'Sent by Lighthouse for Stay Hospitality · Fridays · Guesty last read ' + escHtml(timeLabel(o.checkedAt)),
  })
  return { subject: `Owners to add to the Guesty portal: ${n} · ${dayLabel(o.today)}`, html }
}
