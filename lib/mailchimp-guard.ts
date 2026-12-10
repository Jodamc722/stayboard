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
