// NO LIGHTHOUSE EMAIL TO THESE ADDRESSES (Jon, 2026-12-23: "block all emails ... for Bethany ... from Lighthouse").
// Applied at the two places Lighthouse sends mail (lib/gmail-send sendGmail, lib/resend-send sendResendEmail), so every
// automation honours it without each list being edited. app_settings `mail_blocklist` ({ emails: string[] }) replaces
// the default when set. Rules only, no imports, so the test runs it directly.
export const MAIL_BLOCK_KEY = 'mail_blocklist'
export const DEFAULT_BLOCKED = ['bethany@stay-hospitality.com']

export function cleanBlocklist(v: unknown): string[] {
  const list = v && typeof v === 'object' && Array.isArray((v as any).emails) ? (v as any).emails : DEFAULT_BLOCKED
  return list.map((x: unknown) => String(x || '').trim().toLowerCase()).filter((x: string) => x.includes('@'))
}

/** What a blocked address still gets (Jon, 2026-12-23: "Owner onboarding emails keep the ones that say ACH and W9 info is
 *  filled. Then send 1 weekly email with all new owners"): the setup handoff once the W-9 and ACH are in, the weekly
 *  new-owners email, and the Friday list of owners to add to the Guesty portal, which Jon asked for the same day
 *  (lib/guesty-portal-weekly-email). Matched on the subject's start. */
export const ALLOW_SUBJECTS: RegExp[] = [/^W-9 and ACH received\b/i, /^New owner ready for setup\b/i, /^New owners this week\b/i, /^Owners to add to the Guesty portal\b/i]
export const allowedSubject = (subject: string) => ALLOW_SUBJECTS.some(re => re.test(String(subject || '').trim()))

const addr = (s: string) => { const m = String(s || '').match(/<([^>]+)>/); return (m ? m[1] : String(s || '')).trim().toLowerCase() }

/** The recipient lists with blocked addresses taken out. When `to` empties, cc moves up so the email still has a To. */
export function stripBlocked(blocked: string[], to: string[], cc: string[] = [], bcc: string[] = [], subject = ''): { to: string[]; cc: string[]; bcc: string[]; removed: string[] } {
  if (allowedSubject(subject)) return { to, cc, bcc, removed: [] }
  const set = new Set(blocked.map(b => b.toLowerCase()))
  const removed: string[] = []
  const keep = (xs: string[]) => xs.filter(x => { if (set.has(addr(x))) { removed.push(addr(x)); return false } return true })
  let t = keep(to), c = keep(cc)
  const b = keep(bcc)
  if (!t.length && c.length) { t = c; c = [] }
  return { to: t, cc: c, bcc: b, removed }
}
