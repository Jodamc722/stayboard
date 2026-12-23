// THE 6:20 AM CHECK BEFORE THE FIELD RUNS GO (Team Briefs/Bree, Jon's "Yes do it", 2026-12-11).
// The Miami and Broward Field Runs are built, NOT sent, and read back for three things a person caught by eye this week:
//   1. no mask printed: "[redacted]" or a run of "•" (a door code that was scrubbed instead of left out);
//   2. the counts agree: the "NO ONE ASSIGNED · N" and "TO CONFIRM … · N" headers match the brief's own counts, and the
//      header is there exactly when the count is above zero;
//   3. no clean is called unassigned on a unit whose confirmed guest stays past today (that one is "to confirm").
// Pure, so it is tested (lib/__tests__/brief-gate-rules.test.mjs). Only the result is kept, never the HTML.

export type GateStay = { listing_id: string; check_in: string; check_out: string; status: string }
export type GateResult = { pass: boolean; failures: string[] }

const MASK = /\[redacted\]|•{2,}|(?:&bull;){2,}|(?:&#8226;){2,}/i
// The section headers as they render (English and Spanish), each followed by "· N".
const HEAD = {
  unassigned: /(?:NO ONE ASSIGNED|NADIE ASIGNADO|SIN ASIGNAR)<\/b>\s*<span[^>]*>\s*·\s*(\d+)/i,
  toConfirm: /(?:TO CONFIRM, GUEST IN HOUSE|POR CONFIRMAR, HUÉSPED DENTRO)<\/b>\s*<span[^>]*>\s*·\s*(\d+)/i,
}

/** The number a section header shows, or null when the header is not in the brief. */
export function headerCount(html: string, which: keyof typeof HEAD): number | null {
  const m = HEAD[which].exec(String(html || ''))
  return m ? Number(m[1]) : null
}

/** Units the brief calls unassigned whose confirmed or checked-in guest arrived BEFORE `today` and leaves after it. A guest
 *  arriving today is the next stay of a same-day turn, so that clean is rightly unassigned (Bree 12-23, Pompano 906). */
export function staysPastToday(lids: string[], stays: GateStay[], today: string): string[] {
  const want = new Set(lids.map(String))
  const out = new Set<string>()
  for (const s of stays || []) {
    const lid = String(s.listing_id || '')
    if (!want.has(lid) || !/^(confirmed|checked_in)$/i.test(String(s.status || ''))) continue
    if (String(s.check_in).slice(0, 10) < today && String(s.check_out).slice(0, 10) > today) out.add(lid)
  }
  return Array.from(out)
}

export function checkBrief(b: { html: string; counts: Record<string, number> }, unassignedLids: string[], stays: GateStay[], today: string, unitName: (lid: string) => string = l => l): GateResult {
  const f: string[] = []
  const html = String(b.html || '')
  if (MASK.test(html)) f.push('A masked value is printed ("[redacted]" or "••").')
  for (const k of ['unassigned', 'toConfirm'] as const) {
    const want = Number(b.counts?.[k] || 0), got = headerCount(html, k)
    const label = k === 'unassigned' ? 'No one assigned' : 'To confirm'
    if (want > 0 && got == null) f.push(`${label}: the count says ${want} but the section is missing.`)
    else if (want === 0 && got != null) f.push(`${label}: the section shows ${got} but the count is 0.`)
    else if (got != null && got !== want) f.push(`${label}: the section header says ${got}, the count says ${want}.`)
  }
  const bad = staysPastToday(unassignedLids, stays, today)
  if (bad.length) f.push(`Called unassigned while a confirmed guest stays past today: ${bad.map(unitName).join(', ')}.`)
  return { pass: !f.length, failures: f }
}
