// THE OWNER WELCOME, AS A DESIGNED EMAIL (Jon, 2026-12-11: "a hyperlink versus the full link… much more professional
// and nice looking"). The approved design (Joy + Mia, /mnt/project-files/owners/welcome-redesign/welcome-v2.html):
// black and gold #D2B077, a text wordmark (no image to block), steps as cards with one button each, full-width
// buttons on a phone. Built the way email has to be (tables, inline styles, web-safe fonts). The plain-text
// version still goes with it as the text/plain part. Pure, no imports, so the plain-node tests load it.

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

const GOLD = '#D2B077', BLACK = '#111111'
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

const button = (label: string, url: string) => `<table role="presentation" cellpadding="0" cellspacing="0" class="btn"><tr><td style="border-radius:6px;background:${BLACK};">
          <a href="${url}" style="display:inline-block;padding:13px 24px;font-size:15px;font-weight:bold;color:${GOLD};text-decoration:none;text-align:center;">${escW(label)}</a>
        </td></tr></table>`

const card = (eyebrow: string, title: string, inner: string, top: number) => `<tr><td class="pad" style="padding:${top}px 40px 0 40px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #ece6d8;border-radius:8px;">
      <tr><td style="padding:20px 22px;">
        <div style="font-size:12px;color:${BLACK};font-weight:bold;letter-spacing:1px;">${escW(eyebrow)}</div>
        <div style="font-size:17px;font-weight:bold;margin-top:6px;color:${BLACK};">${escW(title)}</div>
        ${inner}
      </td></tr>
    </table>
  </td></tr>`

export function welcomeHtml(p: WelcomeParts): string {
  const named = p.first && p.first !== 'there'
  const heading = 'Welcome to Stay Hospitality' + (named ? ', ' + p.first : '')
  const homeHtml = p.home ? (p.many ? `your <strong>${escW(p.home)}</strong>` : `your home at <strong>${escW(p.home)}</strong>`) : 'your home'
  const team = p.copied ? ' The people copied on this email are working on your home with me, so a reply-all reaches all of us.' : ''
  const call = safeUrl(p.callLink), join = safeUrl(p.joinLink)
  const two = !!call
  const pre = p.home ? `${two ? 'Two quick steps' : 'Your first step'} to get ${p.home} ready for ${p.many ? 'their first guests' : 'its first guest'}.` : `${two ? 'Two quick steps' : 'Your first step'} to get started with Stay Hospitality.`
  const list = (p.many ? ['Tell us about each home', 'Confirm what’s already in each home, so we only order what’s missing'] : ['Tell us about the home', 'Confirm what’s already there, so we only order what’s missing']).concat('Send your W-9 and payout details securely')
  const portal = `<p style="margin:6px 0 4px 0;font-size:15px;line-height:1.55;color:#444444;">In the portal you'll:</p>
        <ul style="margin:0 0 16px 18px;padding:0;font-size:15px;line-height:1.7;color:#444444;">
${list.map(x => `          <li>${escW(x)}</li>`).join('\n')}
        </ul>
        ${join ? button('Open my owner portal', join) : ''}
        <p style="margin:14px 0 0 0;font-size:13px;line-height:1.5;color:#777777;">Your progress saves as you go. You'll also get a private sign-in email, sent only to you. Use it the first time to create your password.</p>`
  const steps = two
    ? card('STEP 1 · 15 MIN', 'Say hello', `<p style="margin:6px 0 16px 0;font-size:15px;line-height:1.55;color:#444444;">Pick a time for a short introductory call with me.</p>
        ${button('Book my intro call', call)}`, 16) + '\n  ' + card('STEP 2 · ABOUT 10 MIN', 'Set up your owner portal', portal, 14)
    : card('ABOUT 10 MIN', 'Set up your owner portal', portal, 16)
  const g = p.gm, tel = telHref(g.phone)
  const phoneHtml = g.phone ? (tel ? `<a href="${tel}" style="color:${BLACK};text-decoration:none;">${escW(g.phone)}</a>` : escW(g.phone)) : ''
  const mailHtml = g.email ? `<a href="mailto:${escW(g.email)}" style="color:${BLACK};text-decoration:none;">${escW(g.email)}</a>` : ''
  const contact = [phoneHtml, mailHtml].filter(Boolean).join(' &nbsp;·&nbsp; ')
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only">
<title>Welcome to Stay Hospitality</title>
<style>
@media (max-width:620px){ .wrap{width:100%!important} .pad{padding-left:22px!important;padding-right:22px!important} .h1{font-size:24px!important} .btn{width:100%!important} .btn td{width:100%!important} .btn a{display:block!important} }
</style></head>
<body style="margin:0;padding:0;background:#f4f1ea;">
<div style="display:none;max-height:0;overflow:hidden;">${escW(pre)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ea;"><tr><td align="center" style="padding:28px 12px;">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden;font-family:Helvetica,Arial,sans-serif;color:#1c1c1c;">
  <tr><td class="pad" style="background:${BLACK};padding:26px 40px;">
    <div style="font-size:13px;letter-spacing:3px;color:${GOLD};font-weight:bold;">STAY HOSPITALITY</div>
  </td></tr>
  <tr><td style="height:4px;background:${GOLD};line-height:4px;font-size:0;">&nbsp;</td></tr>
  <tr><td class="pad" style="padding:36px 40px 8px 40px;">
    <div style="font-size:12px;letter-spacing:2px;color:${BLACK};font-weight:bold;text-transform:uppercase;">Owner onboarding</div>
    <h1 class="h1" style="margin:8px 0 0 0;font-size:28px;line-height:1.25;font-weight:bold;color:${BLACK};">${escW(heading)}</h1>
    <p style="margin:16px 0 0 0;font-size:16px;line-height:1.6;color:#333333;">Thank you for trusting us with ${homeHtml}. My team and I will take ${p.many ? 'them from signed agreement to their first guests' : 'it from signed agreement to its first guest'}, and I'll be your point of contact the whole way.${escW(team)}</p>
  </td></tr>
  <tr><td class="pad" style="padding:28px 40px 0 40px;">
    <div style="font-size:15px;font-weight:bold;color:${BLACK};">${two ? 'Two quick steps to get started' : 'Your first step'}</div>
  </td></tr>
  ${steps}
  <tr><td class="pad" style="padding:14px 40px 0 40px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#faf7f0;border-radius:8px;">
      <tr><td style="padding:14px 18px;font-size:13px;line-height:1.5;color:#5a5a5a;">&#128274;&nbsp; Your tax ID and bank details are encrypted the moment you send them. We'll never ask for them by email.</td></tr>
    </table>
  </td></tr>
  <tr><td class="pad" style="padding:28px 40px 0 40px;">
    <div style="font-size:15px;font-weight:bold;color:${BLACK};">What happens next</div>
    <p style="margin:8px 0 0 0;font-size:15px;line-height:1.6;color:#444444;">Next, we schedule photography and build your ${p.many ? 'listings' : 'listing'}. When ${p.many ? 'they are' : 'both are'} ready, you'll get a link to book a 30-minute onboarding call with me, where we walk through the ${p.many ? 'listings' : 'listing'} and pricing before your ${p.many ? 'homes go' : 'home goes'} live. Your portal shows every step, so you always know where things stand.</p>
  </td></tr>
  <tr><td class="pad" style="padding:24px 40px 32px 40px;">
    <p style="margin:0;font-size:15px;line-height:1.6;color:#444444;">Questions at any point? Just reply to this email${g.phone ? ' or call me' : ''}. I look forward to working with you.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:22px;border-top:1px solid #ece6d8;"><tr><td style="padding-top:16px;">
      <div style="font-size:16px;font-weight:bold;color:${BLACK};">${escW(g.name)}</div>
      <div style="font-size:14px;color:${BLACK};margin-top:2px;">${escW([g.role, 'Stay Hospitality'].filter(Boolean).join(', '))}</div>
      ${contact ? `<div style="font-size:14px;margin-top:8px;">${contact}</div>` : ''}
    </td></tr></table>
  </td></tr>
  <tr><td class="pad" style="background:${BLACK};padding:18px 40px;font-size:12px;line-height:1.5;color:#b9b9b9;">
    <span style="color:${GOLD};font-weight:bold;">Stay Hospitality</span> &nbsp;·&nbsp; Vacation rental management across South Florida &nbsp;·&nbsp; <a href="https://www.stay-hospitality.com/" style="color:#b9b9b9;">stay-hospitality.com</a>
  </td></tr>
</table>
</td></tr></table>
</body></html>`
}
