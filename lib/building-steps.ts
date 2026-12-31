// THE STEPS TO BRING A NEW HOME ON AT A BUILDING: pure (lib/__tests__/building-steps.test.mjs). Migration 267.
// The steps are the building's rules marked "needed when a new home comes on", its city's license rules, and one step for
// whatever we never asked the building. In a fixed order, so nothing moves when a step is ticked: the papers and the deposit
// come before the approval, because the building wants them with it.
import { byOrder, gaps, todoText, type CategoryKey, type RuleRow } from './building-rules-shape'

export type Profile = { building: string; city: string | null; own_licenses: boolean; email_to: string | null; email_cc: string | null; greeting: string | null; subject: string | null }
export const STAGES: { key: string; title: string; cats: CategoryKey[] }[] = [
  { key: 'ask', title: 'Find out what the building needs', cats: ['contacts'] },
  { key: 'license', title: 'Licenses and registrations', cats: ['licenses'] },
  { key: 'insure', title: 'Insurance certificate (COI)', cats: ['insurance'] },
  { key: 'pay', title: 'Fees and deposits', cats: ['fees'] },
  { key: 'approve', title: 'Get the building’s approval', cats: ['approval'] },
  { key: 'enter', title: 'Keys and team access', cats: ['access', 'team', 'trash'] },
  { key: 'guests', title: 'Guest registration and stays', cats: ['guests', 'parking', 'stays', 'amenities', 'conduct'] },
  { key: 'list', title: 'The listing', cats: ['listing'] },
]
export type Step = { id: string; n: number; stage: string; title: string; why: string | null; attach: string[]; send_to: string | null; lead_days: number | null; to_confirm: boolean; city: boolean; source: string | null; source_link: string | null }
export const ASK_ID = 'ask', ASK_TITLE = 'Ask the building what we still don’t know'
export const cityKey = (p?: Pick<Profile, 'city'> | null) => p?.city ? p.city + (/county$/i.test(p.city) ? ' (county)' : ' (city)') : null
export const papers = (s?: string | null) => String(s || '').split(';').map(x => x.trim()).filter(Boolean)

/** `rows` = the building's rules; `cityRows` = its city's. A house keeps its city's licenses and has nobody to ask. */
export function buildSteps(rows: RuleRow[], cityRows: RuleRow[], profile: Profile | null): { steps: Step[]; ask: string[] } {
  const city = profile?.own_licenses ? [] : cityRows.filter(r => r.onboarding && r.category === 'licenses')
  const known: Pick<RuleRow, 'category' | 'status'>[] = [...rows, ...cityRows.filter(r => r.category === 'licenses')]
  if (profile?.email_to) known.push({ category: 'contacts', status: 'confirmed' })
  // Something seen but not confirmed is its own step, so it is not asked a second time.
  const own = rows.filter(r => r.onboarding), ask = gaps(known).filter(g => !own.some(r => r.category === g.category)).map(g => g.ask)
  const steps: Step[] = []
  for (const st of STAGES) {
    if (st.key === 'ask' && ask.length) steps.push({ id: ASK_ID, n: 0, stage: st.key, title: ASK_TITLE, why: null, attach: [], send_to: null, lead_days: null, to_confirm: false, city: false, source: null, source_link: null })
    const mine = [...own.map(r => ({ r, city: false })), ...city.map(r => ({ r, city: true }))].filter(x => st.cats.includes(x.r.category))
    for (const x of mine.sort((a, b) => Number(a.city) - Number(b.city) || byOrder(a.r, b.r)))
      steps.push({ id: x.r.id, n: 0, stage: st.key, title: todoText(x.r), why: x.r.todo ? x.r.rule : null, attach: papers(x.r.attach), send_to: x.r.send_to || null, lead_days: x.r.lead_days ?? null, to_confirm: x.r.status === 'to_confirm', city: x.city, source: x.r.source, source_link: x.r.source_link })
  }
  return { steps: steps.map((s, i) => ({ ...s, n: i + 1 })), ask }
}

/** The day a step is due: its lead time before the live date, never earlier than today. */
export function dueFor(lead: number | null, live: string | null, today: string): string | null {
  if (lead == null || !live || !/^\d{4}-\d{2}-\d{2}$/.test(live)) return null
  const d = new Date(Date.parse(live + 'T12:00:00Z') - lead * 86_400_000).toISOString().slice(0, 10)
  return d < today ? today : d
}

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i
export const emails = (s?: string | null) => String(s || '').split(/[,;\s]+/).map(x => x.trim()).filter(Boolean)
/** To the building, everyone who must be copied, nobody twice. */
export function people(to: string | null | undefined, ...cc: (string | null | undefined)[]): { to: string[]; cc: string[] } {
  const seen = new Set<string>(), uniq = (xs: string[]) => xs.filter(x => { const k = x.toLowerCase(); if (!EMAIL.test(x) || seen.has(k)) return false; seen.add(k); return true })
  const t = uniq(emails(to))
  return { to: t, cc: uniq(cc.flatMap(c => emails(c))) }
}
export type Mail = { to: string[]; cc: string[]; subject: string; body: string; attach: string[] }
/** The first email to the building about a home: what is attached, and what we still need to know. Nothing is sent from here. */
export function firstMail(home: string, p: Profile | null, steps: Step[], ask: string[], cc: string[]): Mail {
  // Only papers for the building itself: a city license application does not go to them.
  const attach = Array.from(new Set(steps.filter(s => !s.city && ['approve', 'license', 'insure'].includes(s.stage)).flatMap(s => s.attach)))
  const list = (xs: string[]) => xs.map(x => '- ' + x).join('\n')
  const q = ask.map(a => ASK_US[a] || a)
  const body = [
    (p?.greeting || 'Hello') + ',',
    'We are taking over the management of ' + home + ' and want to have everything you need in place before the first guest.',
    attach.length ? 'Attached:\n' + list(attach) : '',
    q.length ? 'Could you please tell us:\n' + list(q) : '',
    attach.length || q.length ? 'Please let us know if anything else is needed, and when we can expect the approval.' : 'Please let us know what you need from us and when we can expect the approval.',
    'Thank you,\nStay Hospitality',
  ].filter(Boolean).join('\n\n')
  return { ...people(p?.email_to, p?.email_cc, ...cc), subject: (p?.subject || '{home}: Stay Hospitality is the new manager').replace(/\{home\}/g, home), body, attach }
}
/** The standard questions (building-rules-shape), said to the building instead of to us. */
const ASK_US: Record<string, string> = {
  'Ask the building what it needs to approve us as the manager: forms, signed agreement, how long it takes': 'What you need to approve us as the manager (forms, signed agreement) and how long it takes',
  'Check which licenses and registrations the building and the city need before the first guest': 'Which licenses or registrations you need on file for the home',
  'Ask for the insurance certificate limits and who must be named on it': 'The insurance limits you require and who must be named on the certificate',
  'Ask about application fees, deposits and per-stay fees': 'Any application fee, deposit or fee per stay',
  'Ask how our team gets in, and how many keys and fobs the home comes with': 'How our team gets in, and how many keys and fobs the home has',
  'Ask how guests are registered, how far ahead, and what they show at check-in': 'How guests are registered, how far ahead, and what they show at check-in',
  'Ask about guest parking: spots, price and how to register a car': 'Guest parking: spots, price and how a car is registered',
  'Ask about minimum stay, guest limits and minimum age': 'Minimum stay, guest limit and minimum age',
  'Get the name and email of the person who handles short-term rentals': 'Who handles short-term rentals, and the best email for them',
}
export const askedOf = (ask: string) => ASK_US[ask]
export const gmailLink = (m: Mail) => 'https://mail.google.com/mail/?view=cm&fs=1&' + Object.entries({ to: m.to.join(','), cc: m.cc.join(','), su: m.subject, body: m.body }).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&')

/** Is a license or certificate about this home? Empty = the whole building; else the unit numbers must match ("Gale 2008", "2008"). */
export function isForHome(licenseHome: string | null | undefined, home: string): boolean {
  if (!licenseHome?.trim()) return true
  const unit = (s: string) => (s.toLowerCase().match(/[a-z]*\d+[a-z]*/g) || [s.trim().toLowerCase()]).pop()
  return unit(licenseHome) === unit(home)
}

const clip = (v: unknown, n: number) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n); return s || null }
/** How to reach a building, from the page, checked. */
export function cleanProfile(b: any): { ok: true; row: Profile } | { ok: false; error: string } {
  const building = clip(b?.building, 80)
  if (!building) return { ok: false, error: 'Pick the building.' }
  for (const k of ['email_to', 'email_cc']) { const bad = emails(b?.[k]).find(x => !EMAIL.test(x)); if (bad) return { ok: false, error: '“' + bad.slice(0, 60) + '” is not an email address.' } }
  const list = (v: unknown) => emails(String(v ?? '')).slice(0, 10).join(', ') || null
  return { ok: true, row: { building, city: clip(b?.city, 60), own_licenses: b?.own_licenses === true, email_to: list(b?.email_to), email_cc: list(b?.email_cc), greeting: clip(b?.greeting, 80), subject: clip(b?.subject, 160) } }
}
