// SEVERAL LLCs, ONE PORTAL (Jon, 2026-12-08). The owner can say their homes are owned by more than one LLC: each LLC
// gets a name, its own email for its Guesty owner account (Guesty needs a different email per owner, so it is asked
// for and checked), its own W-9 and payout account, and the homes it owns. It is still one portal and one sign-in.
// Pure functions, shared by the owner's page, the routes and the tests.
import type { OOEntity, OOHome } from './owner-onboard'

const okEmail = (v: string) => /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(v)
const newId = () => 'e' + Math.random().toString(36).slice(2, 8)

/** The LLC list as the owner sent it: tidied, ids kept (or made), at most 10. W-9 and ACH are never taken from here. */
export function cleanEntities(v: any, keep: OOEntity[] = []): OOEntity[] {
  const old = new Map(keep.map(e => [e.id, e]))
  return (Array.isArray(v) ? v : []).slice(0, 10).map((x: any) => {
    const id = typeof x?.id === 'string' && /^e[a-z0-9]{3,12}$/.test(x.id) ? x.id : newId()
    return { id, name: String(x?.name || '').trim().slice(0, 120), guestyEmail: String(x?.guestyEmail || '').trim().toLowerCase().slice(0, 160), payout: old.get(id)?.payout || null }
  }).filter(e => e.name || e.guestyEmail)
}

/** What is wrong with the LLC list, in the owner's words, or ''. The first LLC may leave its email blank: it uses the
 *  owner's own sign-in email. Every other LLC needs an email of its own, different from every other LLC's. */
export function entityProblem(es: OOEntity[], ownerEmail: string): string {
  if (es.length < 2) return ''
  const used = new Map<string, string>()
  for (let i = 0; i < es.length; i++) {
    const e = es[i], label = e.name || 'LLC ' + (i + 1)
    if (!e.name) return `Enter the name of LLC ${i + 1}.`
    const mail = e.guestyEmail || (i === 0 ? String(ownerEmail || '').trim().toLowerCase() : '')
    if (!mail) return `Enter an email for ${label}. Each LLC needs its own email for its owner account.`
    if (!okEmail(mail)) return `The email for ${label} does not look right.`
    if (used.has(mail)) return `${label} and ${used.get(mail)} use the same email (${mail}). Each LLC needs a different email for its owner account.`
    used.set(mail, label)
  }
  return ''
}

/** Fill the first LLC's email from the owner's when they left it blank. */
export const withOwnerEmail = (es: OOEntity[], ownerEmail: string): OOEntity[] =>
  es.map((e, i) => (i === 0 && !e.guestyEmail && ownerEmail ? { ...e, guestyEmail: String(ownerEmail).trim().toLowerCase() } : e))

/** Each home points at an LLC that exists; anything else goes to the first. */
export function assignHomes(homes: OOHome[], es: OOEntity[]): OOHome[] {
  const ids = new Set(es.map(e => e.id))
  return homes.map(h => { const { entity, ...rest } = h; return es.length >= 2 ? { ...rest, entity: entity && ids.has(entity) ? entity : es[0].id } : rest })
}
