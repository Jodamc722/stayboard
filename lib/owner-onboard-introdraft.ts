// THE WELCOME EMAIL WAITS FOR JON (Jon, 2026-12-10: "The automation for emails, can you please stop sending when new
// units is added by email. Should not be automated. Need to be approved", then "Meaning the welcome email needs to get
// approved by me. It could sit in my drafts and you can send a note in lighthouse and via email").
// The email intake (lib/onboard-mail.ts) no longer sends the owner's welcome email. It writes it as a draft in Jon's
// Gmail, exactly as it would have gone (same text, same copies), marks the onboarding "welcome drafted", and tells Jon
// twice: a Lighthouse notification (the bell) and a short email to himself. Jon reads it and presses Send in Gmail.
// Server-only.
import 'server-only'
import { draftGmail, sendGmail } from './gmail-send'
import { notify } from './notify'
import { escHtml } from './email-layout'
import type { OORecord } from './owner-onboard'

/** Who approves the welcome email. It is drafted in this mailbox, and he gets the notes. */
export const WELCOME_APPROVER = 'jon@stay-hospitality.com'

export async function draftWelcomeForJon(r: OORecord, m: { box: string; to: string; cc: string[]; subject: string; html: string; text?: string }, origin: string, by: string, lines: string[] = []): Promise<{ ok: boolean; draftId?: string; error?: string }> {
  const d = await draftGmail({ fromEmail: m.box, to: [m.to], cc: m.cc, subject: m.subject, html: m.html, text: m.text }).catch((e: any) => ({ ok: false, error: String(e?.message || e) } as { ok: boolean; draftId?: string; error?: string }))
  if (!d.ok) return { ok: false, error: String(d.error || 'the draft was not saved').slice(0, 200) }
  r.introDraft = { id: String(d.draftId || ''), at: new Date().toISOString(), to: m.to, box: m.box, by: String(by || '').slice(0, 160) }
  const owner = r.custom.ownerName || 'the new owner'
  const page = origin.replace(/\/$/, '') + '/owner-onboarding/' + r.code
  // 1. Lighthouse: the bell. Never fails the draft.
  await notify([WELCOME_APPROVER], { kind: 'welcome_draft', title: `Welcome email for ${owner} is waiting in your Gmail drafts`, body: `To ${m.to}.${lines.length ? ' ' + lines.join(' ') : ''} Read it and press Send in Gmail when it is right.`.slice(0, 900), link: '/owner-onboarding/' + r.code, actor: 'onboard-mail', entity: { type: 'owner-onboarding', id: r.code } }).catch(() => null)
  // 2. Email: a note to Jon himself, nobody else. Never fails the draft.
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#1f2937"><p style="margin:0 0 12px">The welcome email for <b>${escHtml(owner)}</b> is drafted in your Gmail and has not been sent.</p><p style="margin:0 0 12px">To: ${escHtml(m.to)}${m.cc.length ? '<br>Cc: ' + escHtml(m.cc.join(', ')) : ''}<br>Subject: ${escHtml(m.subject)}</p>${lines.length ? '<p style="margin:0 0 4px"><b>The review noticed:</b></p><ul style="margin:0 0 12px;padding-left:20px">' + lines.map(l => '<li>' + escHtml(l) + '</li>').join('') + '</ul>' : ''}<p style="margin:0 0 12px">Read it over and press Send in Gmail when it is right: <a href="https://mail.google.com/mail/u/0/#drafts">your drafts</a>. The owner in Lighthouse: <a href="${escHtml(page)}">${escHtml(page)}</a></p><p style="margin:0;color:#6b7280;font-size:12px">Lighthouse no longer sends welcome emails by itself (your ask, Dec 10).</p></div>`
  await sendGmail({ fromEmail: m.box, to: [WELCOME_APPROVER], subject: `Welcome email to approve: ${owner}`, html, source: 'owner-onboarding', inboxCopy: true }).catch(() => null)
  return { ok: true, draftId: d.draftId }
}

/** THE REVIEW HELD THE WELCOME: nothing is drafted. Jon hears why, in Lighthouse and by email, with the owner's page. */
export async function tellJonHeld(r: OORecord, lines: string[], origin: string, box: string): Promise<void> {
  const owner = r.custom.ownerName || 'the new owner'
  const page = origin.replace(/\/$/, '') + '/owner-onboarding/' + r.code
  await notify([WELCOME_APPROVER], { kind: 'welcome_draft', title: `Welcome email for ${owner} is on hold: ${lines.length} thing${lines.length === 1 ? '' : 's'} to check`, body: lines.join(' ').slice(0, 900), link: '/owner-onboarding/' + r.code, actor: 'onboard-mail', entity: { type: 'owner-onboarding', id: r.code } }).catch(() => null)
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#1f2937"><p style="margin:0 0 12px">The welcome email for <b>${escHtml(owner)}</b> was <b>not drafted</b>. The intake review found things that do not match what Lighthouse knows:</p><ul style="margin:0 0 12px;padding-left:20px">${lines.map(l => '<li>' + escHtml(l) + '</li>').join('')}</ul><p style="margin:0 0 12px">Nothing was changed. Fix the owner's page, then send the welcome from there: <a href="${escHtml(page)}">${escHtml(page)}</a></p><p style="margin:0;color:#6b7280;font-size:12px">The salesperson got the same list.</p></div>`
  await sendGmail({ fromEmail: box, to: [WELCOME_APPROVER], subject: `Welcome email on hold: ${owner}`, html, source: 'owner-onboarding', inboxCopy: true }).catch(() => null)
}
