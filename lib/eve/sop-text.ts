// Company SOPs brought in from the onboarding app (lib/eve/sop-study.ts): the pure parts, so they can be tested.

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: '...', bull: '-' }

/** The SOP editor's HTML as plain text: headings as "## ", list items as "- ", one block a line. Pure. */
export function sopText(html: string): string {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<h[1-6][^>]*>/gi, '\n\n## ').replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '\n- ').replace(/<\/(li|ol|ul)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ').replace(/<\/tr>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|blockquote|table)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(Number(n)) } catch { return ' ' } })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)) } catch { return ' ' } })
    .replace(/&([a-z]+);/gi, (m, k) => ENT[String(k).toLowerCase()] ?? m)
    .replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}


/** eve_docs.source of a document imported from the `sops` table: "sops:<id> · v3 · Guest Communication, Reference". */
export function isSopSource(source: any): boolean { return /^sops:/.test(String(source || '')) }

/** Which teaching teams would know whether a line of this SOP still holds. [] = anyone. */
export function teamsOfSop(title: string, source: string): string[] {
  const t = title.toLowerCase(), tags = source.toLowerCase()
  if (/ccs|guest|inbound call|talkroute|reservation|cancell|overstay|\bpets?\b|walk-?in|unpaid|registration|check-?in/.test(t)) return ['ccs']
  if (/refund|deposit|claims?/.test(t)) return ['ccs', 'admin']
  if (/lost and found|parking/.test(t)) return ['ops', 'ccs']
  if (/guest communication|reservations/.test(tags)) return ['ccs']
  if (/finance|onboarding|compliance/.test(tags)) return ['admin']
  if (/operations|safety/.test(tags)) return ['ops']
  return []
}


// ---- Learned from the records (2026-12-01) ------------------------------------------------------------------
// Jon: "Even non SOP she needs to understand based on actual data. SOP can be a bit outdated, please review
// all data, and help her learn." A RECORDS STUDY is a document written from the business's own records (what
// the team really told guests, how long things really took, where work is really tracked). It is not read
// by a model: every bullet in it is one thing she holds, word for word, so nothing is reworded on the way in.

/** eve_docs.source of a study written from the records: "records:guest-care · Sep 2 to Nov 30, 2026". */
export function isRecordsSource(source: any): boolean { return /^records:/.test(String(source || '')) }

export type RecordsLine = { section: string; text: string; kind: 'rule' | 'insight' }

/**
 * The bullets of a records study, each with its section. Only a section that says what the team does or
 * tells people ("What we tell guests", "What we do when …") gives RULES she can answer from. Every other
 * section (counts, timings, where the records show we fall short) gives INSIGHTS: true, worth knowing,
 * and never something to copy or to follow as an instruction.
 */
export function recordsLines(body: string): RecordsLine[] {
  const out: RecordsLine[] = []
  let section = ''
  for (const raw of String(body || '').split(/\r?\n/)) {
    const line = raw.trim()
    const h = /^#{1,4}\s+(.*)$/.exec(line)
    if (h) { section = h[1].trim().slice(0, 120); continue }
    const b = /^[-*]\s+(.*)$/.exec(line)
    if (!b) continue
    const text = b[1].replace(/\s+/g, ' ').trim()
    if (text.length < 20) continue
    out.push({ section, text: text.slice(0, 600), kind: /^what we (tell|say|do|offer|charge|quote)\b/i.test(section) ? 'rule' : 'insight' })
  }
  return out.slice(0, 80)
}

/**
 * What the records say about a line read in a written SOP, when the line leans on something the records
 * show is no longer how the work runs. Shown beside the line on Teach Eve so the person checking it sees
 * both. Tool names only: the evidence itself lives in the records studies, not here.
 */
export function recordsNote(text: string): string | null {
  const t = String(text || '')
  if (/hostaway/i.test(t)) return 'The records: reservations and guest messages run in Guesty. Nothing in the records is kept in Hostaway.'
  if (/asana/i.test(t)) return 'The records: guest issues, claims, lost and found and Eden parking are logged in Lighthouse. Check whether Asana is still used for this step.'
  return null
}
