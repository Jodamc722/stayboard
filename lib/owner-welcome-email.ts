// THE OWNER WELCOME EMAIL (Jon, 2026-12-11: hyperlinked text, never the full link; he picked look "B -stay").
// Pure, no imports, so the plain-node tests load it. The plain-text version goes with it as the text/plain part.

export type WelcomeParts = {
  /** "Nick", "Dr Challa", or "there" */
  first: string
  /** what the home is called, already chosen: "The Amrit, unit H1101" · "9 homes at Surfside" · '' */
  home: string
  many: boolean
  /** intro-call booking link; '' when the call is off */
  callLink: string
  /** the owner portal link */
  joinLink: string
  /** the team is copied: say a reply-all reaches everyone */
  copied: boolean
  gm: { name: string; role: string; phone: string; email: string }
}

// Stay navy (Jon 2026-12-11 "cohesive theme across"; Mia's spec marketing/email-navy-spec.md). Same values as
// lib/email-brand.ts, inlined because the plain-node tests load this file bare. No gold anywhere.
const NAVY = '#0A175F', BUTTON = '#07185F', SAND = '#F3EADB', ON_NAVY = '#C9CFE6'
export const escW = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c])
/** A link we put in an href: http(s) only, else nothing. */
const safeUrl = (u: string) => (/^https?:\/\//i.test(String(u || '').trim()) ? escW(String(u).trim()) : '')
/** "(954) 391-2116" → "+19543912116"; anything without 10 digits → '' (no tel link, the number shows as text). */
export function telHref(phone: string): string {
  const d = String(phone || '').replace(/\D/g, '')
  if (d.length === 10) return 'tel:+1' + d
  if (d.length === 11 && d.startsWith('1')) return 'tel:+' + d
  return ''
}

// THE LOOK JON PICKED (2026-12-11, "B -stay"): /mnt/project-files/owners/welcome-redesign/looks-signature/B-stay.html.
// Now in Stay navy: cream page, white card, navy header with the white Stay logo and a short sand rule, plain
// paragraphs, navy buttons with white labels, the photo signature, a navy footer. Inline styles only: no <style> block, no data: images.
const PAPER = '#FBF7F4', RULE = '#E6E1D6', COAL = '#142143', SLATE = '#6D7480', INK = '#142143'
const FONT = 'font-family:Arial,Helvetica,sans-serif;'
const P = `margin:0 0 16px 0;${FONT}font-size:15px;line-height:1.6;color:${COAL};`
const para = (html: string, extra = '') => `<p style="${P}${extra}">${html}</p>`
const btn = (label: string, url: string) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px 0;"><tr><td bgcolor="${BUTTON}" style="background:${BUTTON};border-radius:6px;"><a href="${url}" style="display:inline-block;padding:12px 22px;${FONT}font-size:15px;font-weight:bold;color:#ffffff;letter-spacing:.5px;text-decoration:none;">${escW(label)}</a></td></tr></table>`
/** Signature photos we host, by the signer's email. Anyone else signs without a photo. */
const SIG_PHOTO: Record<string, string> = { 'jon@stay-hospitality.com': '/sig-jon-mcgill.png' }
/** Where the logo and photo are served: the portal link's own origin (always this app), else the production host. Never the call link, which may be an outside booking page. */
function siteOf(...links: string[]): string {
  for (const l of links) { try { const u = new URL(l); if (/^https?:$/.test(u.protocol)) return u.origin } catch { /* next */ } }
  return 'https://lighthouse-stay.vercel.app'
}

export function welcomeHtml(p: WelcomeParts): string {
  const call = safeUrl(p.callLink), join = safeUrl(p.joinLink)
  const site = escW(siteOf(p.joinLink))
  const g = p.gm, tel = telHref(g.phone)
  const yours = p.home ? (p.many ? `your ${escW(p.home)}` : `your home at ${escW(p.home)}`) : (p.many ? 'your homes' : 'your home')
  const take = p.many ? 'your homes from signed agreement to their first guests' : 'your home from signed agreement to its first guest'
  // TWO STEPS, HOME DETAILS FIRST (Jon, 2026-12-14: "Finish your home details and schedule your call"). The first button
  // opens the portal on the home step; the W-9 and payout details are in the same portal, after the home.
  const homeWhat = p.many
    ? 'for each home, the unit number, bedrooms, bathrooms, and how many beds of each size (king, queen, full, twin). A unit laid out like the one before copies in one tap'
    : 'the unit number, bedrooms, bathrooms, and how many beds of each size (king, queen, full, twin)'
  const homeLink = join ? join + (join.includes('?') ? '&amp;' : '?') + 'step=home' : ''
  const homeBtn = homeLink ? btn('Finish my home details', homeLink) : ''
  const steps = para(call ? 'Two things to do now:' : 'Your first step:')
    + para(`<strong>1. Finish your home details.</strong> About ten minutes, and it saves as you go: ${homeWhat}. In the same portal you will also send your W-9 and payout details securely.`, 'margin-bottom:10px;') + homeBtn
    + (call ? para('<strong>2. Schedule your call.</strong> Pick a time for a 15-minute intro phone call, and I will call you then.', 'margin-bottom:10px;') + btn('Schedule my call', call) : '')
  const phoneLink = g.phone ? (tel ? `<a href="${tel}" style="color:inherit;white-space:nowrap;">${escW(g.phone)}</a>` : escW(g.phone)) : ''
  const photo = SIG_PHOTO[String(g.email || '').toLowerCase()]
  const line = (html: string, style: string) => `<div style="${FONT}font-size:13px;line-height:20px;${style}">${html}</div>`
  const sigLines = `<div style="${FONT}font-size:17px;line-height:22px;font-weight:bold;color:${INK};">${escW(g.name)}</div>`
    + (g.role ? `<div style="${FONT}font-size:13px;line-height:18px;color:${SLATE};">${escW(g.role)}</div>` : '')
    + (g.phone ? line(tel ? `<a href="${tel}" style="color:${INK};text-decoration:none;">${escW(g.phone).replace(' ', '&nbsp;')}</a>` : escW(g.phone), 'padding-top:6px;') : '')
    + (g.email ? line(`<a href="mailto:${escW(g.email)}" style="color:${INK};text-decoration:none;">${escW(g.email)}</a>`, g.phone ? '' : 'padding-top:6px;') : '')
    + line(`<a href="https://www.stay-hospitality.com/" style="color:${INK};text-decoration:none;font-weight:bold;">stay-hospitality.com</a>`, '')
  const sig = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:14px 0 18px 0;border-top:1px solid ${RULE};"><tr><td style="padding-top:20px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`
    + (photo ? `<td valign="top" width="68" style="padding:2px 14px 0 0;"><img src="${site}${photo}" width="68" height="68" alt="${escW(g.name)}" style="display:block;width:68px;height:68px;border:0;border-radius:50%;"></td>` : '')
    + `<td valign="top" style="padding:0 0 0 14px;border-left:2px solid ${NAVY};">${sigLines}</td></tr></table></td></tr></table>`
  const body = para(`Hi ${escW(p.first || 'there')},`)
    + para(`Welcome to Stay Hospitality, and thank you for trusting us with ${yours}.`)
    + para(`I'm ${escW(g.name)}${g.role ? ', ' + escW(g.role) : ''}. My team and I will take ${take}, and I'm your point of contact the whole way.${p.copied ? ' A reply-all reaches everyone copied here.' : ''}`)
    + steps
    + para("You'll also get a private sign-in link in a separate email, sent only to you.")
    + para(`Then we get to work on photography and your ${p.many ? 'listings' : 'listing'}. When ${p.many ? 'they are' : 'both are'} ready, you'll get a link to book a 30-minute onboarding call with me to walk through the ${p.many ? 'listings' : 'listing'} and pricing before your ${p.many ? 'homes go' : 'home goes'} live.`)
    + para(`Questions? Reply here${phoneLink ? ' or call me at ' + phoneLink : ''}. I look forward to working with you.`)
    + `<p style="margin:0 0 4px 0;${FONT}font-size:15px;line-height:1.6;color:${COAL};">Best regards,</p>`
    + sig
    + `<p style="margin:16px 0 0 0;${FONT}line-height:1.6;font-size:13px;color:${SLATE};">Your tax ID and bank details are encrypted the moment you send them. We will never ask for them by email.</p>`
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'
    + `<body bgcolor="${PAPER}" style="margin:0;background:${PAPER};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${PAPER}" style="background:${PAPER};"><tr><td align="center" bgcolor="${PAPER}" style="padding:24px 12px;background:${PAPER};">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid ${RULE};">`
    + `<tr><td bgcolor="${NAVY}" style="background:${NAVY};padding:28px 32px 24px 32px;"><img src="${site}/stay-logo-white.png" width="150" height="63" alt="STAY HOSPITALITY" style="display:block;width:150px;height:auto;border:0;color:#ffffff;${FONT}font-size:14px;letter-spacing:3px;font-weight:bold;">`
    + `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:18px;"><tr><td width="48" height="2" bgcolor="${SAND}" style="background:${SAND};width:48px;height:2px;font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr>`
    + `<tr><td bgcolor="#ffffff" style="padding:30px 32px 0 32px;"></td></tr><tr><td bgcolor="#ffffff" style="padding:8px 32px 28px 32px;">${body}</td></tr>`
    + `<tr><td bgcolor="${NAVY}" align="center" style="background:${NAVY};padding:22px 32px;"><div style="${FONT}font-size:11px;letter-spacing:3px;font-weight:bold;color:#ffffff;">STAY HOSPITALITY</div>`
    + `<div style="${FONT}font-size:12px;line-height:18px;padding-top:6px;"><a href="https://www.stay-hospitality.com/" style="color:${ON_NAVY};text-decoration:none;">stay-hospitality.com</a></div></td></tr>`
    + '</table></td></tr></table></body></html>'
}
