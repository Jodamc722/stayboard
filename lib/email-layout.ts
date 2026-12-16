// ONE LOOK FOR EVERY EMAIL STAY SENDS FROM OWNER ONBOARDING (navy 2026-12-11; Jon, 2026-11-13: "the emails that get sent are so
// bad, we need to make it more professional"). A single branded layout: logo, a short eyebrow and headline, the
// message, one clear button, a tidy details table, a proper signature and a quiet footer. Built the way email
// has to be built (tables, inline styles, web-safe fonts) so it holds up in Gmail, Outlook and Apple Mail, on a
// phone and in dark mode. Isomorphic (no secrets), so it can be previewed in the browser.

export type EmailPerson = { name: string; role?: string; phone?: string; email?: string; /** absolute URL of a square headshot */ photo?: string }
export type StayEmail = {
  origin: string                         // for the logo
  preheader?: string                     // the grey preview line in the inbox
  eyebrow?: string
  heading: string
  /** Paragraphs, already safe HTML (use escHtml on anything a person typed). */
  paragraphs: string[]
  /** A short list after the paragraphs (safe HTML items); numbered when `ordered`. */
  list?: string[]; ordered?: boolean
  /** Paragraphs between the list and the button (safe HTML). */
  lead?: string[]
  cta?: { label: string; url: string }
  /** Small print under the button (e.g. how long the link works). */
  ctaNote?: string
  details?: { title?: string; rows: [string, string][] }
  /** Several titled lists, one after another, before the button (the weekly owner note to accounting, 2026-12-16). Each row:
   *  a bold first line and a muted second line, both safe HTML. An empty section is left out. */
  sections?: { title: string; count?: number; rows: { main: string; sub?: string }[] }[]
  /** A full-width table (already safe HTML cells): the linen quantities. */
  table?: { head: string[]; rows: string[][]; alignRight?: number[] }
  note?: string                          // a tinted box, safe HTML
  after?: string[]                       // paragraphs after the details/table
  sign?: EmailPerson
  footer?: string
}
export const escHtml = (s: any) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c])
// Stay navy (Jon 2026-12-11 "cohesive theme across"; Mia's spec marketing/email-navy-spec.md). Same values as
// lib/email-brand.ts, inlined so this file stays import-free for previews and tests. No gold anywhere.
const INK = '#142143', BODY = '#142143', MUT = '#6D7480', RULE = '#E6E1D6', NAVY = '#0A175F', BUTTON = '#07185F', PAPER = '#FBF7F4', SAND = '#F3EADB', ON_NAVY = '#C9CFE6'
const SANS = 'Helvetica,Arial,sans-serif'
const p = (html: string) => `<p style="margin:0 0 16px;font:400 15px/1.65 ${SANS};color:${BODY}">${html}</p>`

function sections(e: StayEmail, cap: string): string {
  return (e.sections || []).filter(x => x.rows.length).map(x => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 22px">
<tr><td style="padding:0 0 8px;border-bottom:2px solid ${NAVY};${cap};color:${NAVY}">${escHtml(x.title)}${x.count != null ? `<span style="float:right;color:${MUT}">${x.count}</span>` : ''}</td></tr>
${x.rows.map(r => `<tr><td style="padding:11px 0;border-bottom:1px solid ${RULE}"><div style="font:600 14.5px/1.45 ${SANS};color:${INK}">${r.main}</div>${r.sub ? `<div style="margin-top:2px;font:400 13px/1.5 ${SANS};color:${MUT}">${r.sub}</div>` : ''}</td></tr>`).join('\n')}
</table>`).join('')
}

export function stayEmail(e: StayEmail): string {
  const logo = e.origin.replace(/\/$/, '') + '/stay-logo-white.png'
  const cap = `font:600 10.5px/1.3 ${SANS};letter-spacing:.14em;text-transform:uppercase;color:${MUT}`
  const details = e.details && e.details.rows.filter(([, v]) => v).length ? `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 22px;border-top:1px solid ${RULE}">
${e.details.title ? `<tr><td colspan="2" style="padding:14px 0 6px;${cap};color:${NAVY}">${escHtml(e.details.title)}</td></tr>` : ''}
${e.details.rows.filter(([, v]) => v).map(([k, v]) => `<tr><td width="34%" valign="top" style="padding:10px 12px 10px 0;border-bottom:1px solid ${RULE};${cap}">${escHtml(k)}</td><td valign="top" style="padding:10px 0;border-bottom:1px solid ${RULE};font:400 14.5px/1.5 ${SANS};color:${INK}">${escHtml(v)}</td></tr>`).join('\n')}
</table>` : ''
  const right = new Set(e.table?.alignRight || [])
  const table = e.table && e.table.rows.length ? `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 22px;border-collapse:collapse">
<tr>${e.table.head.map((h, i) => `<th align="${right.has(i) ? 'right' : 'left'}" style="padding:9px 10px;background:${SAND};${cap};border-bottom:1px solid ${RULE}">${h}</th>`).join('')}</tr>
${e.table.rows.map(r => `<tr>${r.map((c, i) => `<td align="${right.has(i) ? 'right' : 'left'}" style="padding:9px 10px;border-bottom:1px solid ${RULE};font:${i === r.length - 1 && right.has(i) ? '600' : '400'} 14px/1.4 ${SANS};color:${INK}">${c}</td>`).join('')}</tr>`).join('\n')}
</table>` : ''
  const cta = e.cta ? `
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 ${e.ctaNote ? 10 : 24}px"><tr><td bgcolor="${BUTTON}" style="border-radius:6px;background:${BUTTON}"><a href="${escHtml(e.cta.url)}" style="display:inline-block;padding:14px 28px;font:700 15px/1 ${SANS};color:#ffffff;letter-spacing:.5px;text-decoration:none;border-radius:6px">${escHtml(e.cta.label)}</a></td></tr></table>
${e.ctaNote ? `<p style="margin:0 0 24px;font:400 12.5px/1.55 ${SANS};color:${MUT}">${e.ctaNote}</p>` : ''}` : ''
  const s = e.sign
  const sign = s ? `
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 0;border-top:1px solid ${RULE};width:100%"><tr>${s.photo ? `<td width="76" valign="top" style="padding-top:18px"><img src="${escHtml(s.photo)}" alt="${escHtml(s.name)}" width="60" height="60" style="display:block;width:60px;height:60px;border-radius:50%;object-fit:cover;border:0"></td>` : ''}<td valign="top" style="padding-top:18px">
<p style="margin:0;font:700 16px/1.4 ${SANS};color:${INK}">${escHtml(s.name)}</p>
<p style="margin:2px 0 0;font:400 13.5px/1.5 ${SANS};color:${MUT}">${escHtml([s.role, 'Stay Hospitality'].filter(Boolean).join(' · '))}</p>
${s.phone || s.email ? `<p style="margin:2px 0 0;font:400 13.5px/1.5 ${SANS};color:${MUT}">${[s.phone ? escHtml(s.phone) : '', s.email ? `<a href="mailto:${escHtml(s.email)}" style="color:${MUT};text-decoration:underline">${escHtml(s.email)}</a>` : ''].filter(Boolean).join(' &nbsp;·&nbsp; ')}</p>` : ''}
</td></tr></table>` : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${escHtml(e.heading)}</title></head>
<body bgcolor="${PAPER}" style="margin:0;padding:0;background:${PAPER}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${PAPER};font-size:1px;line-height:1px">${escHtml(e.preheader || '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${PAPER}" style="background:${PAPER}"><tr><td align="center" style="padding:28px 14px 36px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px">
<tr><td bgcolor="${NAVY}" style="background:${NAVY};border-radius:10px 10px 0 0;padding:26px 32px 22px"><img src="${escHtml(logo)}" alt="STAY HOSPITALITY" width="150" style="display:block;width:150px;height:auto;border:0;color:#ffffff;font:700 14px ${SANS};letter-spacing:3px"></td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${RULE};border-top:0;padding:32px 32px 30px">
${e.eyebrow ? `<p style="margin:0 0 10px;font:600 11px/1.3 ${SANS};letter-spacing:.16em;text-transform:uppercase;color:${MUT}">${escHtml(e.eyebrow)}</p>` : ''}
<h1 style="margin:0 0 18px;font:400 22px/1.3 ${SANS};text-transform:uppercase;letter-spacing:2px;color:${INK}">${escHtml(e.heading)}</h1>
${e.paragraphs.map(p).join('\n')}
${e.list?.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px">${e.list.map((x, i) => `<tr><td width="26" valign="top" style="padding:4px 0;font:700 14px/1.6 ${SANS};color:${NAVY}">${e.ordered ? i + 1 + '.' : '&bull;'}</td><td valign="top" style="padding:4px 0;font:400 15px/1.6 ${SANS};color:${BODY}">${x}</td></tr>`).join('')}</table>` : ''}
${(e.lead || []).map(p).join('\n')}
${sections(e, cap)}${cta}${details}${table}
${e.note ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px"><tr><td bgcolor="${SAND}" style="background:${SAND};border-radius:8px;padding:14px 16px;font:400 13.5px/1.6 ${SANS};color:${BODY}">${e.note}</td></tr></table>` : ''}
${(e.after || []).map(p).join('\n')}
${sign}
</td></tr>
<tr><td bgcolor="${NAVY}" style="background:${NAVY};border-radius:0 0 10px 10px;padding:20px 32px;font:400 12px/1.6 ${SANS};color:${ON_NAVY};text-align:center"><div style="font:700 11px/1.4 ${SANS};letter-spacing:3px;color:#ffffff;padding-bottom:4px">STAY HOSPITALITY</div>${escHtml(e.footer || 'Vacation rental management across South Florida')}</td></tr>
</table></td></tr></table></body></html>`
}
