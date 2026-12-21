// GUESTS NEVER GO INTO AN OWNERS' AUDIENCE (Marketing, 2026-12-10). BuildUp Bookings reported OTA guest
// contacts in the Mailchimp "Homeowners" audience (Oct 22, Nov 4). Lighthouse's guest push wrote to
// whatever audience was picked at connect time, and the connected audience was "Homeowners". This
// rule stops a guest push to any audience whose name says it is for owners, at connect and again
// at push (the name is read live, so a rename in Mailchimp is caught). Pure, so it is tested.

/** Words that mark an audience as owners'. Matched as whole words, case-insensitive. */
const OWNER_WORDS = /\b(home\s*owners?|owners?|landlords?|investors?)\b/i

/** '' when guests may go into this audience; otherwise the reason they may not. */
export function guestAudienceProblem(name: string | null | undefined): string {
  const n = String(name || '').trim()
  if (!n) return 'The audience has no name, so Lighthouse cannot tell it is a guest audience.'
  if (OWNER_WORDS.test(n)) return `"${n}" is an owners' audience. Guest contacts never go there: pick a guest audience such as "OTA Guests".`
  return ''
}

/** For the picker: guest-safe audiences first, owners' audiences flagged. */
export function markAudiences<T extends { name: string }>(list: T[]): (T & { blocked: string })[] {
  return list.map(a => ({ ...a, blocked: guestAudienceProblem(a.name) }))
    .sort((a, b) => Number(!!a.blocked) - Number(!!b.blocked))
}

// ── THE DAILY OTA PUSH (Eric, 2026-12-18) ───────────────────────────────────────────────────────
// The OTA guest emails in Mailchimp start the push to get OTA guests to book direct next time, so
// the "OTA Guests" audience has to fill on its own, not when someone remembers to press Push.
// Once a day, guests whose latest booking came through an OTA and who checked in inside the window
// go up. The window is rolling, not "since the last run", so a missed day or a broken key heals on
// the next good run. Mailchimp keys members by email, so a guest seen yesterday is an update, not a
// second contact, and a journey that triggers on "joined the audience" fires once per guest.
// Every other gate (relays, channel rules, unhappy guests, opt-outs, owners' audiences) still
// applies inside syncContacts.
export const AUTO_SYNC_WINDOW_DAYS = 60

/** YYYY-MM-DD, `days` before `todayYmd`. */
export function ymdMinus(todayYmd: string, days: number): string {
  const d = new Date(todayYmd + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

/** The contacts the daily push sends: latest booking via an OTA, checked in on or after `sinceYmd`. */
export function pickAutoSync<T extends { family: string; lastStay: string }>(contacts: T[], sinceYmd: string): T[] {
  return contacts.filter(c => c.family === 'ota' && !!c.lastStay && c.lastStay >= sinceYmd)
}

// ── SUBSCRIBED, NOT TRANSACTIONAL (Eric, 2026-12-19) ────────────────────────────────────────────
// Marketing switched the OTA Guests audience to Subscribed and asked that new guests go in the same
// way, that the daily update never sets anyone back to transactional, and that nobody is added as
// Subscribed if they unsubscribed or bounced in ANY of Stay's audiences (they found a guest who had
// unsubscribed from the main newsletter).
//
// How each part is kept:
//   • New guests: status_if_new is 'subscribed' only when the setting says so AND the opt-out read
//     across every audience finished. If that read failed or was cut short, new guests go in as
//     transactional for that run, because adding someone as Subscribed without the check is the
//     one outcome Eric ruled out.
//   • Existing contacts: the batch body never carries `status`, only `status_if_new`, so Mailchimp
//     leaves an existing member's status exactly as it is (subscribed stays subscribed,
//     unsubscribed stays unsubscribed). batchMember below is the only place the body is built.
//   • Subscribed is a sending status, not a record of opt-in: nothing here sets an opt-in time,
//     opt-in IP or a GDPR marketing permission, because these guests have not ticked a box.

export type NewStatusSettings = { subscribeNew?: boolean; consentConfirmed?: boolean }

/** The status a NEW member gets this run. `optOutCheckDone` = the all-audience opt-out read finished. */
export function newContactStatus(s: NewStatusSettings, optOutCheckDone: boolean): 'subscribed' | 'transactional' {
  return (s.subscribeNew || s.consentConfirmed) && optOutCheckDone ? 'subscribed' : 'transactional'
}

/** One member of a batch-subscribe body. Never has `status`, so an existing member is never re-statused. */
export function batchMember(email: string, statusIfNew: 'subscribed' | 'transactional', mergeFields: Record<string, string>, tags: string[]) {
  return { email_address: email, email_type: 'html', status_if_new: statusIfNew, merge_fields: mergeFields, tags }
}

/** Statuses in ANY audience that keep a guest out of the push. */
export const OPT_OUT_STATUSES = ['unsubscribed', 'cleaned'] as const
