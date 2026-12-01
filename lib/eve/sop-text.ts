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

