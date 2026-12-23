// VAULT IMPORT RULES — turns a CSV of logins (a password manager, a sheet, a task list) into sorted vault logins.
//
// Pure functions: no I/O, no log line, no AI. They run in the browser of the person who picked the file,
// so the file itself never reaches the server; only the rows that person approves do, and the server
// encrypts them (app/api/vault/import). Tests: lib/__tests__/vault-import.test.mjs, with made-up logins.
//
// THE RULE: whatever is not plainly a name, a username, a link, a property or a type is treated as secret.
// Text left over from the task's notes goes into the sealed notes, never into a field the list can show.

export const IMPORT_TYPES = [
  { id: 'building', label: 'Building & access' },
  { id: 'channel', label: 'Channel logins' },
  { id: 'email', label: 'Email accounts' },
  { id: 'utility', label: 'Utilities & internet' },
  { id: 'apps', label: 'Apps, vendors & tools' },
  { id: 'revenue', label: 'Revenue & finance' },
  { id: 'company', label: 'Company & legal' },
  { id: 'owner', label: 'Owner & payouts' },
  { id: 'archive', label: 'Old / unused' },
] as const

export type Flag = 'no-password' | 'guessed' | 'two-passwords' | 'secret-in-name' | 'bank' | 'long-password'
export const FLAG_TEXT: Record<Flag, string> = {
  'no-password': 'No password found. The text is saved as locked notes.',
  guessed: 'The password had no label, so check this one.',
  'two-passwords': 'The file has this login twice with different passwords. Keep the right one.',
  'secret-in-name': 'The name may hold a password, and names show on the list. Change it, or confirm it is fine.',
  bank: 'Looks like bank or card numbers. Tick it only if everyone who opens this group should see them.',
  'long-password': 'The password has a space in it, so check nothing extra came along.',
}

export type ImportLogin = {
  id: string; line: number
  title: string; username: string; password: string; url: string
  building: string; unit: string; category: string; tags: string[]
  notes: string           // sealed with the password, never shown on the list
  flags: Flag[]; include: boolean
}

export type Role = 'name' | 'username' | 'password' | 'url' | 'building' | 'unit' | 'notes' | 'section' | 'category' | 'tags' | 'parent' | 'extra' | 'ignore'
export const ROLE_LABEL: Record<Role, string> = {
  name: 'Name', username: 'Username', password: 'Password', url: 'Link', building: 'Property', unit: 'Unit', notes: 'Notes',
  section: 'Section', category: 'Type', tags: 'Tags', parent: 'Parent task', extra: 'Keep in locked notes', ignore: 'Leave out',
}

const clean = (v: any) => String(v ?? '').replace(/\u00a0/g, ' ').replace(/[\u200b\u200e\u200f\ufeff]/g, '').trim()
const lower = (v: any) => clean(v).toLowerCase()

/** RFC-4180-ish: quoted fields, doubled quotes, line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const src = String(text || '').replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++ } else q = false }
      else cell += c
    } else if (c === '"' && cell === '') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row) }
  return rows.filter(r => r.some(x => x.trim() !== ''))
}

// ── Columns ──────────────────────────────────────────────────────────────────────────────────────
const IGNORE_HEADS = /^(task id|created at|completed at|last modified|modified at|assignee|assignee email|start date|due date|projects?|blocked by.*|blocking.*|dependents?|dependencies|likes?|followers?|collaborators?|kind|expires_on|owner|updated_at|priority|status)$/

/** What a column holds, going by its header. Anything unrecognised is kept, but only in the locked notes. */
export function guessRole(header: string): Role {
  const h = lower(header)
  if (!h) return 'extra'
  if (IGNORE_HEADS.test(h)) return 'ignore'
  if (/^(name|task name|title|task|service|account name)$/.test(h)) return 'name'
  if (/^parent task$/.test(h)) return 'parent'
  if (/^section(\/column)?$|^column$/.test(h)) return 'section'
  if (/^tags?$/.test(h)) return 'tags'
  if (/^(notes?|description|details)$/.test(h)) return 'notes'
  if (/^(category|type|shelf)$/.test(h)) return 'category'
  if (/pass|^(pw|pwd|secret)$/.test(h) && !/old|previous/.test(h)) return 'password'
  if (/user|^(login|log in|email|e-mail|login email|account)$/.test(h)) return 'username'
  if (/url|link|website|web site|portal|^site$/.test(h)) return 'url'
  if (/^(property|building|property_id|location)$/.test(h)) return 'building'
  if (/^(unit|unit_no|unit #|apt)$/.test(h)) return 'unit'
  return 'extra'
}

// ── Reading free text ────────────────────────────────────────────────────────────────────────────
const Q = '(?:wi-?fi|admin|account|login|log-?in|portal|router|network|current|new|email|web|app|gmail|main)'
const USER = `(?:${Q}\\s+)?(?:user\\s*-?\\s*name|user\\s*id|user|usr|un|e-?mail(?:\\s+address)?|login(?:\\s+(?:id|name|email))?|log\\s*in|account(?:\\s+(?:name|email))?)`
const PASS = `(?:${Q}\\s+)?(?:pass\\s*-?\\s*word|passwd|pass\\s*code|pass|pwd|pw|p\\/w)`
const LINK = `(?:(?:login|portal|web)\\s+)?(?:url|link|web\\s*site|web\\s*page|website|site|portal)`
const SEP = '\\s*(?:[:=]|\\s[-\u2013\u2014]\\s)\\s*'
const reUser = new RegExp('^' + USER + SEP + '(.*)$', 'i')
const rePass = new RegExp('^' + PASS + SEP + '(.*)$', 'i')
const reLink = new RegExp('^' + LINK + SEP + '(.*)$', 'i')
const reBoth = new RegExp('^' + USER + '\\s*(?:\\/|&|and|\\+)\\s*' + PASS + SEP + '(.*)$', 'i')
const reAnyLabel = new RegExp('^(?:' + USER + '|' + PASS + '|' + LINK + ')' + SEP, 'i')
const reInline = new RegExp('[\\s|,;\\/]+(?=(?:' + USER + '|' + PASS + '|' + LINK + ')\\s*[:=])', 'gi')
const reUrlOnly = /^(https?:\/\/\S+|www\.\S+|[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|net|org|io|co|app|us|gov|biz)(\/\S*)?)$/i
const reEmail = /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[a-z]{2,}$/i

/** A token that reads like a password: long enough, and mixed the way typed passwords are. */
export function looksSecret(token: string, knownWords: string[] = []): boolean {
  const t = clean(token).replace(/^[("'\[]+|[)"'\],.;:]+$/g, '')
  if (t.length < 6 || reEmail.test(t) || reUrlOnly.test(t)) return false
  const letters = t.toLowerCase().replace(/[^a-z]/g, '')
  if (!/\d/.test(t) || !letters) return /[a-z]/i.test(t) && /[!$%^*?]/.test(t.slice(1, -1))
  if (/^\d+[a-z]?[-/]\d+[a-z]?$/i.test(t) || /^#?\d+[a-z]{0,2}$/i.test(t)) return false      // unit numbers: 302, 302A, 302-304
  if (knownWords.some(w => w.replace(/[^a-z]/g, '') === letters && letters)) return false      // Salato302, 17West
  return /[!@#$%^&*?+=_~]/.test(t) || (/[a-z]/.test(t) && /[A-Z]/.test(t)) || /^[a-z]+\d{3,}$/i.test(t)
}

const BANKISH = /\b(routing|aba|account\s*(number|no\.?|#)|acct\s*(number|no\.?|#)|iban|swift|cvv|cvc|card\s*(number|no\.?|#)|ssn|social security|ein)\b/i
const LONG_NUMBER = /(?:\d[ -]?){12,}/

/** Only the address: a link can carry a password or a one-time token, and links show on the list. */
export function safeUrl(raw: string): { url: string; dropped: boolean } {
  let s = clean(raw).replace(/^<|>$/g, '')
  if (!s) return { url: '', dropped: false }
  const m = s.match(/https?:\/\/\S+/i)
  if (m) s = m[0]
  if (!/^https?:\/\//i.test(s)) { if (!reUrlOnly.test(s)) return { url: '', dropped: true }; s = 'https://' + s }
  try {
    const u = new URL(s)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { url: '', dropped: true }
    const dropped = !!(u.username || u.password || u.search || u.hash)
    const path = u.pathname === '/' ? '' : u.pathname
    return { url: (u.protocol + '//' + u.host + path).slice(0, 500), dropped }
  } catch { return { url: '', dropped: true } }
}

type Block = { heading: string; username: string; password: string; url: string; extra: string[]; guessed: boolean }
const block = (): Block => ({ heading: '', username: '', password: '', url: '', extra: [], guessed: false })

/** "name@x.com / Pass1!" → the two halves, when it plainly is a pair. */
function pair(v: string): [string, string] | null {
  const m = clean(v).match(/^(\S+)\s*(?:\s\/\s|\s\|\s|,\s+|\s+-\s+|\s+)\s*(\S+)$/)
  return m ? [m[1], m[2]] : null
}

/** Read the notes of one task into one or more logins. Nothing is lost: what no rule claims lands in `extra`. */
export function readNotes(text: string): Block[] {
  const lines: string[] = []
  for (const raw of String(text || '').split(/\r?\n/)) {
    const l = clean(raw).replace(/^[-*\u2022\u25aa]\s+/, '')
    if (!l) { lines.push(''); continue }
    // "User: a  Password: b" on one line. Split only a line that starts with a label, so "Old password: x" stays whole.
    if (reAnyLabel.test(l) && !reBoth.test(l)) lines.push(...l.split(reInline).map(clean).filter(Boolean)); else lines.push(l)
  }
  const out: Block[] = []
  let cur = block(), waiting: 'username' | 'password' | 'url' | null = null, lastPlain = ''
  const push = () => { if (cur.username || cur.password || cur.url || cur.extra.length) out.push(cur) }
  const next = () => {
    let heading = ''
    // A short line just above a second login is its name ("Guest network").
    if (lastPlain && cur.extra[cur.extra.length - 1] === lastPlain && lastPlain.length <= 60) { heading = lastPlain; cur.extra.pop() }
    push(); cur = block(); cur.heading = heading.replace(/[:\-\u2013\u2014\s]+$/, '')
  }
  const setUser = (v: string) => {
    if (cur.username && (cur.password || cur.username !== v)) next()
    else if (cur.password && lastPlain && cur.extra[cur.extra.length - 1] === lastPlain) next()
    cur.username = v; lastPlain = ''
  }
  const setPass = (v: string, guessed = false) => { if (cur.password && cur.password !== v) next(); cur.password = v; cur.guessed = cur.guessed || guessed; lastPlain = '' }
  const setUrl = (v: string) => {
    const s = safeUrl(v)
    if (s.url && !cur.url) cur.url = s.url; else if (!s.url || s.url !== cur.url) { cur.extra.push(v); return }
    if (s.dropped) cur.extra.push(v)
  }
  for (const l of lines) {
    if (!l) { lastPlain = ''; continue }
    if (waiting && !reAnyLabel.test(l)) {
      const w = waiting; waiting = null
      if (w === 'password') setPass(l); else if (w === 'username') setUser(l); else setUrl(l)
      continue
    }
    waiting = null
    let m = l.match(reBoth)
    if (m) { const p = pair(m[1]); if (p) { setUser(p[0]); setPass(p[1]) } else cur.extra.push(l); continue }
    m = l.match(rePass)
    if (m) { if (clean(m[1])) setPass(clean(m[1])); else waiting = 'password'; continue }
    m = l.match(reLink)
    if (m) { if (clean(m[1])) setUrl(clean(m[1])); else waiting = 'url'; continue }
    m = l.match(reUser)
    if (m) {
      const v = clean(m[1])
      if (!v) { waiting = 'username'; continue }
      if (/^https?:\/\//i.test(v)) { setUrl(v); continue }          // "Login: https://…" is the link
      const p = /\s/.test(v) ? pair(v) : null
      // Anything with a space in it that is not a clear pair is sealed: a username shows on the list, and half of it may be a password.
      if (p && (reEmail.test(p[0]) || /\s[\/|]\s/.test(v) || looksSecret(p[1]))) { setUser(p[0]); setPass(p[1]) } else if (/\s/.test(v)) cur.extra.push(l); else setUser(v)
      continue
    }
    if (reUrlOnly.test(l) && !reEmail.test(l)) { setUrl(l); continue }
    if (reEmail.test(l)) { setUser(l); continue }
    const p = pair(l)
    if (p && reEmail.test(p[0])) { setUser(p[0]); setPass(p[1], true); continue }
    // An unlabelled single word right after a username: the usual two-line note.
    if (cur.username && !cur.password && !/\s/.test(l) && l.length >= 4) { setPass(l, true); continue }
    cur.extra.push(l); lastPlain = l
  }
  push()
  return out
}

/** Pull a login typed into the task's name out of it: "Comcast – user: a pw: b" → "Comcast". */
export function readTitle(title: string): { title: string; username: string; password: string; url: string; extra: string } {
  const t = clean(title)
  const at = t.search(new RegExp('(?:^|[\\s|,;(\\/-])(?:' + USER + '|' + PASS + ')\\s*[:=]', 'i'))
  if (at < 0) return { title: t, username: '', password: '', url: '', extra: '' }
  const head = t.slice(0, at).replace(/[\s|,;(\/:\-\u2013\u2014]+$/, '')
  const b = readNotes(t.slice(at).replace(/^[\s|,;(\/-]+/, '').replace(/\)$/, ''))
  const one = b[0] || block()
  return { title: head, username: one.username, password: one.password, url: one.url, extra: [...one.extra, ...b.slice(1).flatMap(x => [x.username, x.password, ...x.extra].filter(Boolean))].join('\n') }
}

// ── Sorting ──────────────────────────────────────────────────────────────────────────────────────
// Keys match the ones the vault already uses, so new logins sit beside the old ones.
export const PROPERTIES: { key: string; label: string; re: RegExp }[] = [
  { key: '17west', label: '17 West', re: /\b17\s*-?\s*west(?=\d|\b)/i }, { key: 'elser', label: 'Elser', re: /\belser(?=\d|\b)/i },
  { key: 'arya', label: 'Arya', re: /\bar[yi]a(?=\d|\b)/i }, { key: 'salato', label: 'Salato', re: /\bsalato(?=\d|\b)/i },
  { key: 'eden', label: 'Eden', re: /\beden(?=\d|\b)/i }, { key: 'capri', label: 'Capri', re: /\bcapri(?=\d|\b)/i },
  { key: 'lucerne', label: 'Lucerne', re: /\blucerne(?=\d|\b)/i }, { key: 'botanica', label: 'Botanica', re: /\bbotanica(?=\d|\b)/i },
  { key: 'park-towers', label: 'Park Towers', re: /\bpark\s*towers?\b/i }, { key: 'nomad', label: 'Nomad', re: /\bnomad(?=\d|\b)/i },
  { key: 'crosby', label: 'Crosby', re: /\bcrosby(?=\d|\b)/i }, { key: 'icon-brickell', label: 'Icon Brickell', re: /\bicon(\s*brickell)?(?=\d|\b)/i },
  { key: 'surfside', label: 'Surfside', re: /\bsurfside(?=\d|\b)/i }, { key: 'amrit', label: 'Amrit', re: /\bamrit(?=\d|\b)/i },
  { key: 'gale', label: 'Gale', re: /\bgale(?=\d|\b)/i }, { key: 'bunkhouse', label: 'Bunkhouse', re: /\bbunk\s*house(?=\d|\b)/i },
  { key: 'hendricks', label: 'Hendricks', re: /\bhendricks(?=\d|\b)/i }, { key: 'rustic', label: 'Rustic', re: /\brustic(?=\d|\b)/i },
  { key: 'waves', label: 'Waves', re: /\bwaves(?=\d|\b)/i }, { key: 'oasis', label: 'Oasis', re: /\boasis(?=\d|\b)/i },
  { key: 'garden', label: 'Garden Hotel', re: /\bgarden(\s*hotel)?\b/i }, { key: 'lana-ave', label: 'Lana Ave', re: /\blana(\s*ave(nue)?)?\b/i },
  { key: 'pompano', label: 'Pompano', re: /\bpompano\b/i }, { key: 'office', label: 'Office', re: /\boffice\b(?!\s*365)/i },
]
export function propertyLabel(key: string | null | undefined): string {
  const k = clean(key)
  if (!k) return ''
  const hit = PROPERTIES.find(p => p.key === k.toLowerCase())
  return hit ? hit.label : k.split(/[-_]/).map(w => w ? w[0].toUpperCase() + w.slice(1) : w).join(' ')
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function guessProperty(text: string, known: string[] = []): string {
  const t = ' ' + clean(text) + ' '
  for (const p of PROPERTIES) if (p.re.test(t)) return p.key
  for (const k of known) {
    const key = lower(k)
    if (key.length < 3 || PROPERTIES.some(p => p.key === key)) continue
    if (new RegExp('\\b' + key.split(/[-_\s]+/).map(escapeRe).join('[-_\\s]*') + '\\b', 'i').test(t)) return key
  }
  return ''
}
export function guessUnit(title: string, property: string): string {
  const m = clean(title).match(/\b(?:unit|apt|apartment|suite|ste)\.?\s*#?\s*([a-z]?\d{1,5}[a-z]?)\b/i) || clean(title).match(/#\s*(\d{1,5}[a-z]?)\b/i)
  if (m) return m[1].toUpperCase()
  const p = PROPERTIES.find(x => x.key === property)
  const n = p ? clean(title).match(new RegExp(p.re.source + '\\s*-?\\s*([a-z]?\\d{1,5}[a-z]?)\\b', 'i')) : null
  return n ? n[n.length - 1].toUpperCase() : ''
}

const TYPE_RULES: [string, RegExp][] = [
  ['archive', /\b(old|inactive|unused|do not use|deprecated|closed|cancell?ed|former|archived?)\b/i],
  ['channel', /\b(air\s?bnb|vrbo|homeaway|booking(\.com)?|expedia|hotels\.com|hopper|marriott|whimstay|trip\s?advisor|blueground|agoda|channels?|otas?)\b/i],
  ['utility', /\b(comcast|xfinity|fpl|florida power|at&t|att|internet|wi-?fi|router|modem|electric(ity)?|water|waste|trash|verizon|t-?mobile|spectrum|utilit(y|ies)|gas|breezeline|hotwire)\b/i],
  ['revenue', /\b(pricelabs|wheelhouse|beyond pricing|quickbooks|stripe|payroll|paylocity|bill\.com|ramp|brex|airdna|key data|accounting|bank(ing)?|chase|finance|tax(es)?|merchant)\b/i],
  ['building', /\b(doors?|gates?|lock\s?box(es)?|locks?|fobs?|keypad|access|garage|parking|front desk|elevator|hoa|building\s?link|building|alarm|schlage|kwikset|operto|latch|butterfly(mx)?|registration|condo)\b/i],
  ['owner', /\b(owners?|payouts?)\b/i],
  ['company', /\b(llc|sunbiz|permits?|insurance|legal|dbpr|irs|licen[sc]es?|state of florida|city of|county)\b/i],
  ['email', /\b(gmail|outlook|google workspace|e-?mail|mailbox|office 365|microsoft 365|yahoo|icloud)\b/i],
]
/** The type, from the name first, then the link, then the section it sat in. */
export function guessType(title: string, url: string, section: string, given = ''): string {
  const g = lower(given)
  if (g) { const hit = IMPORT_TYPES.find(t => t.id === g || t.label.toLowerCase() === g); if (hit) return hit.id }
  let host = ''
  try { host = url ? new URL(url).host.replace(/^www\./, '').replace(/[.-]/g, ' ') + ' ' + new URL(url).host : '' } catch { /* not a link */ }
  if (TYPE_RULES[0][1].test(title) || TYPE_RULES[0][1].test(section)) return 'archive'
  for (const text of [title, host, section]) if (text) for (const [id, re] of TYPE_RULES.slice(1)) if (re.test(text)) return id
  return 'apps'
}

export const siteOf = (url: string): string => { try { return url ? new URL(url).host.toLowerCase().replace(/^www\./, '').split('.').slice(-2).join('.') : '' } catch { return '' } }

// ── The whole file ───────────────────────────────────────────────────────────────────────────────
export type ParsedFile = { headers: string[]; roles: Role[]; rows: string[][]; problem: string }

export function openFile(text: string): ParsedFile {
  const grid = parseCsv(text)
  const none = { headers: [], roles: [], rows: [] }
  if (!grid.length) return { ...none, problem: 'The file is empty.' }
  if (/^\s*[{\[]/.test(text)) return { ...none, problem: 'This is a JSON file. Export it as CSV instead.' }
  if (/^PK/.test(text)) return { ...none, problem: 'This is an Excel file. Export it as CSV instead.' }
  const headers = grid[0].map(clean)
  const roles = headers.map(guessRole)
  // One column per role: a second "Email" column is kept in the notes rather than overwriting the first.
  const seen = new Set<Role>()
  roles.forEach((r, i) => { if (r === 'extra' || r === 'ignore') return; if (seen.has(r)) roles[i] = 'extra'; else seen.add(r) })
  if (!roles.includes('name')) return { ...none, headers, problem: 'No name column found. The first line should be the column names.' }
  return { headers, roles, rows: grid.slice(1), problem: '' }
}

export function readLogins(file: ParsedFile, known: string[] = []): { logins: ImportLogin[]; skipped: { line: number; title: string }[] } {
  const col = (r: string[], role: Role) => { const i = file.roles.indexOf(role); return i >= 0 ? clean(r[i]) : '' }
  type Task = { line: number; title: string; section: string; parent: string; notes: string; f: Record<string, string>; extra: string[] }
  const tasks: Task[] = []
  file.rows.forEach((r, n) => {
    const title = col(r, 'name'), parent = col(r, 'parent')
    const extra = file.roles.map((role, i) => role === 'extra' && clean(r[i]) ? file.headers[i] + ': ' + clean(r[i]) : '').filter(Boolean)
    const notesAt = file.roles.indexOf('notes')
    const t: Task = {
      line: n + 2, title, parent, section: col(r, 'section'), notes: notesAt >= 0 ? String(r[notesAt] || '') : '', extra,
      f: { username: col(r, 'username'), password: col(r, 'password'), url: col(r, 'url'), building: col(r, 'building'), unit: col(r, 'unit'), category: col(r, 'category'), tags: col(r, 'tags') },
    }
    // A subtask that is only "Password: x" belongs to the login above it.
    if (parent && reAnyLabel.test(title)) {
      for (let i = tasks.length - 1; i >= 0; i--) if (tasks[i].title === parent) { tasks[i].notes += '\n' + title + (t.notes.trim() ? '\n' + t.notes : ''); return }
    }
    tasks.push(t)
  })

  const words = PROPERTIES.flatMap(p => [p.label.toLowerCase(), p.key]).concat(known.map(lower))
  const logins: ImportLogin[] = [], skipped: { line: number; title: string }[] = []
  for (const t of tasks) {
    const head = readTitle(t.title)
    const blocks = readNotes(t.notes)
    const first = blocks[0] || block()
    const spare = (kept: string, v: string, label: string) => { if (v && kept && v !== kept) first.extra.push(label + ': ' + v) }
    // A column beats the name, the name beats the notes; the one that loses is kept in the locked notes.
    if (/\s/.test(t.f.username)) { first.extra.push('Username: ' + t.f.username); t.f.username = '' }
    const user = t.f.username || head.username || first.username
    const pass = t.f.password || head.password || first.password
    spare(user, first.username, 'Also in the notes, username'); spare(pass, first.password, 'Also in the notes, password')
    const fu = safeUrl(t.f.url), link = fu.url || head.url || first.url
    if (t.f.url && (fu.dropped || !fu.url)) first.extra.push('Link: ' + t.f.url)
    first.username = user; first.guessed = first.guessed && pass === first.password; first.password = pass; first.url = link
    if (head.extra) first.extra.push(head.extra)
    first.extra.push(...t.extra)
    const all = blocks.length ? blocks : [first]
    if (!all.some(b => b.username || b.password || b.extra.length || b.url)) { skipped.push({ line: t.line, title: t.title }); continue }

    const base = [t.parent && t.parent !== t.title ? t.parent : '', head.title].filter(Boolean).join(' \u2013 ') || t.section || 'Login on line ' + t.line
    all.forEach((b, i) => {
      if (i > 0 && !b.username && !b.password && !b.url) { all[0].extra.push(...b.extra); b.extra = []; return }
    })
    const real = all.filter((b, i) => i === 0 || b.username || b.password || b.url)
    real.forEach((b, i) => {
      const title = (base + (real.length > 1 && (i > 0 || b.heading) ? ' \u2013 ' + (b.heading || (i + 1)) : '')).slice(0, 160)
      const notes = b.extra.join('\n').trim().slice(0, 4000)
      const building = t.f.building ? (guessProperty(t.f.building, known) || lower(t.f.building).replace(/\s+/g, '-').slice(0, 60)) : guessProperty(title, known) || guessProperty(t.section, known)
      const flags: Flag[] = []
      if (!b.password) flags.push('no-password')
      if (b.guessed) flags.push('guessed')
      if (/\s/.test(b.password)) flags.push('long-password')
      if (title.split(/[\s|/,()]+/).some(w => looksSecret(w, words))) flags.push('secret-in-name')
      const bank = BANKISH.test(title + '\n' + notes + '\n' + t.section) || LONG_NUMBER.test(notes + '\n' + b.password + '\n' + title)
      if (bank) flags.push('bank')
      logins.push({
        id: t.line + '-' + i, line: t.line, title, username: b.username.slice(0, 200), password: b.password.slice(0, 4000), url: b.url,
        building, unit: (t.f.unit || guessUnit(title, building)).slice(0, 40), category: guessType(title, b.url, t.section, t.f.category),
        tags: t.f.tags.split(/[,;|]/).map(clean).filter(x => x && !looksSecret(x, words)).map(x => x.slice(0, 40)).slice(0, 12),
        notes, flags, include: !bank,
      })
    })
  }
  return markRepeats({ logins, skipped })
}

/** The same login twice in one file: an exact copy goes, two different passwords are flagged for a person to pick. */
function markRepeats(x: { logins: ImportLogin[]; skipped: { line: number; title: string }[] }) {
  const by = new Map<string, ImportLogin[]>()
  const out: ImportLogin[] = []
  for (const l of x.logins) {
    const key = lower(l.title) + '|' + lower(l.username), list = by.get(key) || []
    if (list.some(o => o.password === l.password && o.notes === l.notes)) { x.skipped.push({ line: l.line, title: l.title }); continue }
    if (list.length && l.password && list.some(o => o.password && o.password !== l.password)) {
      for (const o of [...list, l]) if (!o.flags.includes('two-passwords')) o.flags.push('two-passwords')
    }
    list.push(l); by.set(key, list); out.push(l)
  }
  return { logins: out, skipped: x.skipped }
}

/** Is there still something only a person can settle on this row? */
export const nameNeedsLook = (l: { title: string }, known: string[] = []): boolean => {
  const words = PROPERTIES.flatMap(p => [p.label.toLowerCase(), p.key]).concat(known.map(lower))
  return clean(l.title).split(/[\s|/,()]+/).some(w => looksSecret(w, words))
}
