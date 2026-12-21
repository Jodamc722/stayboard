// RESERVATION EMAILS — the arrival notification a building requires before a guest checks in.
//
// Several buildings we operate in will not let a guest through the door unless the building's own
// front desk has been told, in writing, who is arriving and when. Elser is the strictest: the email
// must land at least two hours before the rental period starts AND carry a filled-out Transient
// Guest/Occupant Registration Form. The others want the same facts with no attachment.
//
// This module is the CONFIG, not the sender. It holds one entry per property — who to write to,
// what the email says, how much lead time the building demands, and whether a PDF rides along —
// so adding a building is typing into /users, never a code change.
//
// PURE MODULE: no server imports, no DB. The admin card, the API route and (later) the draft
// builder all render from the same rules. Overrides live in app_settings key
// 'reservation_emails' and are merged over the defaults below — same split as lib/ops-presets
// and lib/par-levels.

export type SendTiming =
  | 'arrival-day'   // file it on the day the guest arrives (Elser)
  | 'on-booking'    // file it as soon as the booking appears, and send straight away

// HOW a building is told. 'email' is the letter this file was built for. 'portal' means the building
// takes registrations on its own website (Icon Brickell Tower 3, from Dec 2026): nothing is emailed or
// drafted, and the notice becomes a step the desk completes there. See lib/portal-rules.ts.
export type TellBy = 'email' | 'portal'

export type PropertyEmail = {
  id: string            // stable slug — never change one, the stored blob keys off it
  name: string          // what a human calls the building
  enabled: boolean      // off = no drafts, no auto-pull, stays out of the way
  match: string[]       // lowercase keywords matched against a listing's building + nickname + title
  to: string            // comma-separated
  cc: string            // comma-separated
  subject: string       // template
  body: string          // template
  leadHours: number     // the email must be sent this many hours before check-in
  // WHEN the building expects to hear from us. Elser wants it on the day the guest arrives;
  // Salato, Nomad and District 225 want it as soon as the booking exists. This decides how far
  // ahead the auto-pull files notices for this property — nothing else.
  timing: SendTiming
  // AUTO-CREATION, per building. Off means this property never files itself and only ever gets
  // notices somebody typed in by hand. autoBuildForm decides whether today's registration form is
  // generated without being asked for (only meaningful where attachPdf is on).
  autoCreate: boolean
  autoBuildForm: boolean
  attachPdf: boolean    // Elser only today
  folder: string        // where the generated document files
  extraLines: string    // appended to the body — e.g. Salato's front-desk link
  // WHAT THE FILE IS CALLED when it downloads, when it files, and on the attachment line of the
  // draft. It is the form's real title, not an internal label: the building's front desk sees this
  // filename in their inbox and has to recognise it as the document they asked us for. Same tokens
  // as the subject line. '.pdf' is added automatically; slashes are stripped.
  docName: string
  tellBy: TellBy
  portalUrl: string     // portal buildings: where the desk registers the guest. https only; '' until known
  portalLogin?: string  // portal buildings: which login to use and where its password is kept. Never the password itself
}

export const RESERVATION_EMAILS_KEY = 'reservation_emails'

// Every token a subject or body may use. Shown in the admin card so nobody has to guess.
export const EMAIL_TOKENS = [
  'guest_name', 'guest_first_name', 'guest_last_name', 'unit_no', 'arrival_date', 'departure_date', 'eta', 'nights',
  'guest_phone', 'guest_email', 'adults', 'children', 'pets', 'pet_breed',
  'confirmation_code', 'property_name', 'share_link',
  'agent_name', 'agent_phone', 'agent_email',
] as const
export type EmailToken = typeof EMAIL_TOKENS[number]

// The form's actual title, which is what the building's front desk is expecting to see land in
// their inbox. A generic name like "Reservation Report" makes them open it to find out what it is.
// '/' is deliberately a '-': the real form reads "Transient Guest/Occupant" but a slash cannot go
// in a filename.
export const DEFAULT_DOC_NAME =
  'Transient Guest-Occupant Registration Form - {{guest_name}} - {{unit_no}}'

export const DEFAULT_SUBJECT =
  'Stay Hospitality / {{guest_name}} / {{unit_no}} / {{arrival_date}} - {{departure_date}}'

// The five facts every building asks for. Optional lines carry only their own token, so they
// disappear when we do not have the answer rather than emailing "ETA:" with nothing after it.
const FACTS = [
  'Guest: {{guest_name}}',
  'Unit: {{unit_no}}',
  'Dates: {{arrival_date}} - {{departure_date}}',
  'ETA: {{eta}}',
  'Guest phone: {{guest_phone}}',
  'Guest email: {{guest_email}}',
  'Adults: {{adults}}[[ · Children: {{children}}]]',
].join('\n')

// Elser's wording, preserved exactly as the building already receives it.
export const ELSER_BODY = [
  'Hello,', '',
  'Please find attached the Transient Guest/Occupant Registration Form for a new reservation:', '',
  FACTS, '',
  'Thank you,', 'Stay Hospitality',
].join('\n')

// Everyone else: same facts, no attachment sentence.
export const STANDARD_BODY = [
  'Hello,', '',
  'Please see the details for a new reservation below:', '',
  FACTS, '',
  'Thank you,', 'Stay Hospitality',
].join('\n')

// E11EVEN's desk dictates its own format (Jon, 2026-11-12): the subject is
// "Unit # - Name of Guest - Start Date - End Date" and the body is these six labelled lines, with
// the signed Tenant Authorization Form attached (lib/eleven-pdf).
export const ELEVEN_SUBJECT = '{{unit_no}} - {{guest_name}} - {{arrival_date}} - {{departure_date}}'
export const ELEVEN_BODY = [
  'Unit #: {{unit_no}}',
  'Guest First Name: {{guest_first_name}}',
  'Guest Last Name: {{guest_last_name}}',
  'Guest Phone number: {{guest_phone}}',
  'Start Date: {{arrival_date}}',
  'End Date: {{departure_date}}',
  '',
  'Attachment: Signed Tenant Authorization Form',
].join('\n')

// What goes in the notes box of a building's portal. Same tokens as an email body.
export const PORTAL_NOTES = [
  'Managed by Stay Hospitality, 24/7 line {{agent_phone}}',
  'Adults: {{adults}}[[, children: {{children}}]]',
  'ETA: {{eta}}',
].join('\n')

const STAY_CC = 'jon@stay-hospitality.com,micaela@stay-hospitality.com,ryan@stay-hospitality.com,karla.stayhospitality@gmail.com'

// Shipped defaults. Elser is seeded LIVE from the values the building already receives, so the
// first draft out of this system is identical to the last one sent by hand. The other four ship
// disabled with empty recipients — a building gets email only once a human has typed who to write
// to, never because a default guessed.
export const DEFAULT_PROPERTIES: PropertyEmail[] = [
  {
    id: 'elser', name: 'Elser', enabled: true,
    match: ['elser'],
    to: 'guestservices@theelserhotel.com,frontofficemanagers@theelserhotel.com',
    cc: STAY_CC,
    subject: DEFAULT_SUBJECT, body: ELSER_BODY,
    leadHours: 2, timing: 'arrival-day', autoCreate: true, autoBuildForm: true, attachPdf: true, folder: 'Elser/Reservations', extraLines: '', docName: DEFAULT_DOC_NAME, tellBy: 'email', portalUrl: '',
  },
  {
    id: 'salato', name: 'Salato', enabled: false,
    match: ['salato', 'salado'],
    to: '', cc: STAY_CC,
    subject: DEFAULT_SUBJECT, body: STANDARD_BODY,
    leadHours: 2, timing: 'on-booking', autoCreate: true, autoBuildForm: false, attachPdf: false, folder: 'Salato/Reservations',
    extraLines: 'Front desk board: {{share_link}}', docName: DEFAULT_DOC_NAME, tellBy: 'email', portalUrl: '',
  },
  {
    id: 'amrit', name: 'Amrit', enabled: false,
    match: ['amrit'],
    to: '', cc: STAY_CC,
    subject: DEFAULT_SUBJECT, body: STANDARD_BODY,
    leadHours: 2, timing: 'arrival-day', autoCreate: true, autoBuildForm: false, attachPdf: false, folder: 'Amrit/Reservations', extraLines: '', docName: DEFAULT_DOC_NAME, tellBy: 'email', portalUrl: '',
  },
  {
    // NOMAD (Jon, 2026-10-02): FirstService Residential's desk, admin and manager all get every
    // arrival, with the building's own Guest Check-In Acknowledgment Form attached (lib/nomad-pdf).
    id: 'nomad', name: 'Nomad', enabled: true,
    match: ['nomad'],
    to: 'nomadfdr@fsresidential.com,NomadAdmin@fsresidential.com,NomadMgr@fsresidential.com', cc: STAY_CC,
    subject: DEFAULT_SUBJECT, body: STANDARD_BODY,
    leadHours: 2, timing: 'on-booking', autoCreate: true, autoBuildForm: true, attachPdf: true, folder: 'Nomad/Reservations', extraLines: '',
    docName: 'Guest Check-In Acknowledgment Form - {{guest_name}} - {{unit_no}}', tellBy: 'email', portalUrl: '',
  },
  {
    // E11EVEN Club Hotel & Residences (Jon, 2026-11-12). Ships ON so notices file and forms build,
    // but with no recipient: nothing drafts to the building until its desk address is typed in
    // Settings — a default never guesses who to write to.
    id: 'eleven', name: 'E11EVEN', enabled: true,
    match: ['e11even', '11even', 'eleven'],
    to: '', cc: STAY_CC,
    subject: ELEVEN_SUBJECT, body: ELEVEN_BODY,
    leadHours: 2, timing: 'on-booking', autoCreate: true, autoBuildForm: true, attachPdf: true, folder: 'E11EVEN/Reservations', extraLines: '',
    docName: 'Tenant Authorization Form - {{guest_name}} - {{unit_no}}', tellBy: 'email', portalUrl: '',
  },
  {
    id: 'district225', name: 'District 225', enabled: false,
    match: ['district 225', 'district225', 'dist 225'],
    to: '', cc: STAY_CC,
    subject: DEFAULT_SUBJECT, body: STANDARD_BODY,
    leadHours: 2, timing: 'on-booking', autoCreate: true, autoBuildForm: false, attachPdf: false, folder: 'District 225/Reservations', extraLines: '', docName: DEFAULT_DOC_NAME, tellBy: 'email', portalUrl: '',
  },
  {
    // ICON BRICKELL TOWER 3 (Jon, 2026-12-21). The association stopped taking check-in emails: every
    // guest is registered on its short-term rental portal and the front desk is told from there. No
    // address on purpose. The portal link is typed in Settings. A day of lead, because an unregistered
    // guest is held at the desk.
    id: 'icon', name: 'Icon Brickell', enabled: true,
    match: ['icon brickell', 'iconbrickell'],
    to: '', cc: '', subject: DEFAULT_SUBJECT, body: PORTAL_NOTES,
    leadHours: 24, timing: 'on-booking', autoCreate: true, autoBuildForm: false, attachPdf: false, folder: 'Icon Brickell/Reservations', extraLines: '', docName: DEFAULT_DOC_NAME,
    tellBy: 'portal', portalUrl: '',
  },
]

/** A portal link the desk can be sent to: https, or nothing. */
export function cleanPortalUrl(v: any): string {
  const s = String(v ?? '').trim().slice(0, 500)
  if (!s) return ''
  try { const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : 'https://' + s); return u.protocol === 'https:' && u.hostname.includes('.') && !u.username && !u.password ? u.toString() : '' } catch { return '' }
}

export const isPortal = (p?: { tellBy?: string } | null): boolean => !!p && p.tellBy === 'portal'

/** The ids of the buildings nobody emails: every email sweep leaves these alone. */
export function portalIds(props: PropertyEmail[]): Set<string> {
  return new Set(props.filter(isPortal).map(p => p.id))
}

function str(v: any, fallback: string, max = 8000): string {
  return typeof v === 'string' ? v.slice(0, max) : fallback
}
function slug(s: string): string {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
}

/** Normalise one stored entry, falling back field by field so a half-written blob can't break a card. */
function mergeOne(stored: any, base?: PropertyEmail): PropertyEmail {
  const b: PropertyEmail = base || {
    id: '', name: '', enabled: false, match: [], to: '', cc: STAY_CC,
    subject: DEFAULT_SUBJECT, body: STANDARD_BODY, leadHours: 2, timing: 'arrival-day', autoCreate: true, autoBuildForm: false,
    attachPdf: false, folder: '', extraLines: '', docName: DEFAULT_DOC_NAME, tellBy: 'email', portalUrl: '',
  }
  const s = (stored && typeof stored === 'object') ? stored : {}
  const name = str(s.name, b.name, 80)
  const match = Array.isArray(s.match)
    ? s.match.map((m: any) => String(m || '').toLowerCase().trim()).filter(Boolean).slice(0, 12)
    : b.match
  return {
    id: slug(str(s.id, b.id, 40)) || slug(name),
    name,
    enabled: typeof s.enabled === 'boolean' ? s.enabled : b.enabled,
    // A property with no keywords would silently match nothing, so fall back to its own name.
    match: match.length ? match : (b.match.length ? b.match : [name.toLowerCase()].filter(Boolean)),
    to: str(s.to, b.to, 2000) || b.to,
    cc: str(s.cc, b.cc, 2000),
    subject: str(s.subject, b.subject, 500),
    body: str(s.body, b.body),
    leadHours: Number.isFinite(Number(s.leadHours)) ? Math.max(0, Math.min(168, Math.round(Number(s.leadHours)))) : b.leadHours,
    timing: (s.timing === 'on-booking' || s.timing === 'arrival-day') ? s.timing : b.timing,
    autoCreate: typeof s.autoCreate === 'boolean' ? s.autoCreate : b.autoCreate,
    autoBuildForm: typeof s.autoBuildForm === 'boolean' ? s.autoBuildForm : b.autoBuildForm,
    attachPdf: typeof s.attachPdf === 'boolean' ? s.attachPdf : b.attachPdf,
    folder: str(s.folder, b.folder, 200),
    extraLines: str(s.extraLines, b.extraLines, 2000),
    docName: str(s.docName, b.docName || DEFAULT_DOC_NAME, 200),
    tellBy: (s.tellBy === 'portal' || s.tellBy === 'email') ? s.tellBy : b.tellBy,
    portalUrl: typeof s.portalUrl === 'string' ? cleanPortalUrl(s.portalUrl) : b.portalUrl,
    portalLogin: str(s.portalLogin, b.portalLogin || '', 200).trim(),
  }
}

/**
 * Stored overrides merged over the shipped defaults.
 *
 * Defaults are merged BY ID and always survive: if a future release adds a sixth building, it
 * appears for everyone without anyone re-saving. Properties Jon adds by hand are kept and appended.
 * Anything malformed collapses back to its default rather than throwing.
 */
export function mergeProperties(stored: any): PropertyEmail[] {
  const list: any[] = Array.isArray(stored) ? stored : (stored && Array.isArray(stored.properties) ? stored.properties : [])
  const byId = new Map<string, any>()
  for (const raw of list) {
    const id = slug(String((raw && raw.id) || ''))
    if (id) byId.set(id, raw)
  }
  const out = DEFAULT_PROPERTIES.map(d => mergeOne(byId.get(d.id), d))
  const known = new Set(DEFAULT_PROPERTIES.map(d => d.id))
  for (const raw of list) {
    const id = slug(String((raw && raw.id) || ''))
    if (!id || known.has(id) || out.some(p => p.id === id)) continue
    out.push(mergeOne(raw))
  }
  return out
}

export type TokenValues = Partial<Record<EmailToken, string | number | null | undefined>>

function val(vars: TokenValues, token: string): string {
  const v = (vars as any)[token]
  if (v === null || v === undefined) return ''
  return String(v).trim()
}

/**
 * Render a subject or body template.
 *
 * Two rules keep a draft from going out with holes in it:
 *   1. `[[ … ]]` marks an optional span — it vanishes when every token inside it is empty, so
 *      "Adults: 2[[ · Children: {{children}}]]" reads cleanly whether or not we know the children.
 *   2. A LINE that contains tokens and resolves to nothing but empties is dropped entirely, so a
 *      missing ETA removes "ETA:" rather than emailing a dangling label.
 * Literal lines with no tokens are always kept.
 */
export function renderTemplate(tpl: string, vars: TokenValues): string {
  const spanRe = /\[\[([\s\S]*?)\]\]/g
  const tokenRe = /\{\{\s*([a-z_]+)\s*\}\}/gi

  const withSpans = String(tpl || '').replace(spanRe, (_m, inner: string) => {
    const tokens = String(inner).match(tokenRe) || []
    if (!tokens.length) return inner
    const anyFilled = tokens.some(t => val(vars, t.replace(/[{}\s]/g, '')) !== '')
    return anyFilled ? inner : ''
  })

  const lines = withSpans.split('\n').filter(line => {
    const tokens = line.match(tokenRe) || []
    if (!tokens.length) return true                       // literal line — keep
    return tokens.some(t => val(vars, t.replace(/[{}\s]/g, '')) !== '')
  })

  return lines.join('\n').replace(tokenRe, (_m, name: string) => val(vars, String(name).toLowerCase()))
}

/** Full body = template + any extra lines configured for that property. */
export function renderBody(p: PropertyEmail, vars: TokenValues): string {
  const main = renderTemplate(p.body, vars)
  const extra = renderTemplate(p.extraLines || '', vars).trim()
  return extra ? main + '\n\n' + extra : main
}

/**
 * The attachment's filename, always ending in '.pdf'.
 *
 * Sanitised hard, because this string is used three ways that each have their own rules: it is a
 * download filename, a path segment in the document store, and text on the draft's attachment line.
 * Anything a filesystem or a URL would choke on — slashes, colons, control characters — collapses
 * to a space. An empty or all-punctuation template falls back to the shipped default rather than
 * producing a file called '.pdf'.
 */
export function renderDocName(p: PropertyEmail, vars: TokenValues): string {
  // Hyphens SURVIVE — they are the separator the name is built from ("Form - Guest - Unit").
  // Everything a filesystem or a URL would choke on collapses to a single space.
  const scrub = (s: string) => s
    .replace(/\.pdf$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.-]+|[\s.-]+$/g, '')
    .slice(0, 150)
  return (scrub(renderTemplate(p.docName || DEFAULT_DOC_NAME, vars))
    || scrub(renderTemplate(DEFAULT_DOC_NAME, vars))
    || 'Registration Form') + '.pdf'
}

/** Does this listing belong to this property? Same lowercase-substring test lib/segments.ts uses. */
export function matchesProperty(p: PropertyEmail, listing: { building?: any; nickname?: any; title?: any }): boolean {
  const hay = [listing?.building, listing?.nickname, listing?.title].map(x => String(x ?? '').toLowerCase()).join(' ')
  if (!hay.trim()) return false
  return p.match.some(k => k && hay.includes(k))
}

/**
 * Is a property ready to send? A building with no recipients is the one failure mode that looks
 * fine on screen and silently does nothing, so it is called out rather than left to be discovered.
 */
export function configProblems(p: PropertyEmail): string[] {
  const out: string[] = []
  if (isPortal(p)) {
    if (!p.portalUrl) out.push('no portal link yet')
    if (!p.match.length) out.push('no listing keywords — it will never match a reservation')
    return out
  }
  if (!p.to.trim()) out.push('no recipient — add at least one To address')
  if (!p.match.length) out.push('no listing keywords — it will never match a reservation')
  if (!p.subject.trim()) out.push('empty subject')
  if (!p.body.trim()) out.push('empty body')
  return out
}
