// THE WEEKLY RECOMMENDATIONS — the pure half (no database; tested in practice.test.mjs).
//
// Jon, 2026-12-03: "Just learn and send a recommendation report once a week via email, make it simple
// and easy to understand."
//
// One email on Monday morning. Everything she studied in the week (the team's own records, the web,
// the buildings, the app's own logs) comes down to at most five things to do, each one sentence of
// what and one of why, the most urgent first. No model writes it: every line is counted or quoted
// from what is on record, so nothing in it is a guess.

export type RecInput = {
  practice: { rate: number | null; graded: number; prevRate: number | null; prevGraded: number }
  broken: { name: string; fails: number; lastError: string; since: string; always: boolean; recovered?: boolean }[]
  twoWays: { text: string; note: string }[]
  outside: { text: string; idea: string; ours: string; source: string; url: string; area: string }[]
  briefs: { page: string; people: number; days: number }[]
  quiet: { page: string; people: number }[]
  learned: { rules: number; insights: number; outside: number; buildings: number }
  spend7: number | null
  windowDays: number
}
export type Rec = { kind: 'fix' | 'decide' | 'try' | 'look'; what: string; why: string; link?: string }

const day = (iso: string) => { try { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) } catch { return '' } }
const strip = (t: string) => String(t || '').replace(/^Outside practice \([^)]*\):\s*/, '').replace(/\s+/g, ' ').trim()

/** At most five, in this order: what is broken, what needs your decision, what to try, what to look at. */
export function pickRecs(i: RecInput, max = 5): Rec[] {
  const out: Rec[] = []
  i = { ...i, broken: i.broken.filter(b => !b.recovered) }
  for (const b of i.broken.filter(b => b.always).slice(0, 2)) out.push({ kind: 'fix', what: `Fix the "${b.name}" job.`, why: `It has not worked once this week (${b.fails} failures since ${day(b.since)}): ${b.lastError.slice(0, 110)}` })
  for (const t of i.twoWays.slice(0, 2)) out.push({ kind: 'decide', what: `Decide which answer is right: ${t.text.slice(0, 150)}`, why: t.note.slice(0, 170) || 'The team has answered this both ways.' })
  for (const o of i.outside.filter(o => o.idea).slice(0, 2)) out.push({ kind: 'try', what: o.idea.slice(0, 190), why: `${strip(o.text).slice(0, 150)} (${o.source})${o.ours ? '. We: ' + o.ours.slice(0, 110) : ''}`, link: o.url })
  const weakBrief = i.briefs.filter(b => b.days <= Math.ceil(i.windowDays / 3) || b.people <= 1).sort((a, b) => a.people - b.people)[0]
  if (weakBrief) out.push({ kind: 'look', what: `Look at the ${weakBrief.page} page.`, why: `${weakBrief.people === 1 ? 'One person' : weakBrief.people + ' people'} opened it on ${weakBrief.days} of the last ${i.windowDays} days. It may not be reaching the people it is written for.` })
  for (const b of i.broken.filter(b => !b.always).slice(0, 1)) out.push({ kind: 'fix', what: `Check the "${b.name}" job.`, why: `It failed ${b.fails} times this week: ${b.lastError.slice(0, 110)}` })
  if (i.quiet.length) out.push({ kind: 'look', what: `Consider retiring or fixing ${i.quiet.slice(0, 3).map(q => q.page).join(', ')}.`, why: `${i.quiet.length === 1 ? 'This page' : 'These pages'} had regular readers and almost nobody opened ${i.quiet.length === 1 ? 'it' : 'them'} in the last ${i.windowDays} days.` })
  return out.slice(0, Math.max(1, max))
}

/** The one-line headline: how Eve did against the team this week. */
export function headline(i: RecInput): string {
  const p = i.practice
  if (p.rate == null || p.graded < 10) return 'Eve did not practise enough this week to score.'
  const move = p.prevRate == null || p.prevGraded < 10 ? '' : p.rate > p.prevRate ? `, up from ${p.prevRate}%` : p.rate < p.prevRate ? `, down from ${p.prevRate}%` : ', the same as last week'
  return `Eve's practice answers matched the team ${p.rate}% of the time this week (${p.graded} graded)${move}. The bar for letting her propose replies is 80%.`
}

const esc = (s: string) => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c])
const KIND: Record<Rec['kind'], string> = { fix: 'Fix', decide: 'Decide', try: 'Try', look: 'Look' }
const TONE: Record<Rec['kind'], string> = { fix: '#be123c', decide: '#b45309', try: '#0369a1', look: '#475569' }

export function recsEmail(i: RecInput, recs: Rec[], weekOf: string, origin: string): { subject: string; html: string; text: string } {
  const subject = `Lighthouse this week: ${recs.length} ${recs.length === 1 ? 'recommendation' : 'recommendations'} (${weekOf})`
  const rows = recs.map((r, k) => `<tr><td style="padding:10px 0;border-top:1px solid #e5e7eb;vertical-align:top;width:28px;font:600 15px system-ui;color:#111">${k + 1}.</td><td style="padding:10px 0;border-top:1px solid #e5e7eb;font:15px/1.45 system-ui;color:#111"><span style="display:inline-block;font:600 11px system-ui;color:#fff;background:${TONE[r.kind]};border-radius:4px;padding:2px 6px;margin-right:6px">${KIND[r.kind]}</span><b>${esc(r.what)}</b><div style="color:#4b5563;margin-top:3px">${esc(r.why)}${r.link ? ` <a href="${esc(r.link)}" style="color:#0369a1">source</a>` : ''}</div></td></tr>`).join('')
  const l = i.learned
  const html = `<div style="max-width:620px;margin:0 auto;padding:8px 4px;font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:#111">
<div style="font:600 19px system-ui;margin-bottom:6px">Lighthouse this week</div>
<div style="color:#374151;margin-bottom:14px">${esc(headline(i))}</div>
<div style="font:600 13px system-ui;color:#6b7280;text-transform:uppercase;letter-spacing:.04em">What I recommend</div>
<table style="width:100%;border-collapse:collapse;margin:4px 0 16px">${rows || '<tr><td style="padding:10px 0;color:#4b5563">Nothing needs you this week.</td></tr>'}</table>
<div style="font:600 13px system-ui;color:#6b7280;text-transform:uppercase;letter-spacing:.04em">What she learned</div>
<div style="color:#374151;margin:4px 0 16px">${l.rules} new house rules from the team's own replies · ${l.insights} findings from claims, guest issues, Slack and reviews · ${l.outside} findings from outside reading · ${l.buildings} facts about our buildings from their own websites.${i.spend7 != null ? ` Her learning cost $${i.spend7.toFixed(2)} this week.` : ''}</div>
<div style="color:#6b7280;font-size:13px">Everything here is counted from the records. Nothing was sent to a guest or changed on its own. The detail is on <a href="${esc(origin)}/eve?tab=team" style="color:#0369a1">Eve, Her team</a>.</div>
</div>`
  const text = [`Lighthouse this week (${weekOf})`, headline(i), '', ...recs.map((r, k) => `${k + 1}. [${KIND[r.kind]}] ${r.what}\n   ${r.why}`)].join('\n')
  return { subject, html, text }
}
