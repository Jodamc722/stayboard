// SHARED INBOX: the gmail.modify grant per mailbox (GM desk spec "Connecting a mailbox"; Jon's yes 2026-12-30 on card
// cmsg_01TLkxVSaMyT8E9pjAAXLsWqGp8Bk53hYz676PVqKA7R9H, his own mailbox only). Recorded from what Google actually granted
// on the consent screen (a person can untick a box), so archive, star and snooze (a later step) can say plainly when
// the permission is missing. Nothing uses gmail.modify yet.
import 'server-only'
import { getSetting, setSetting } from './app-settings'

export const MAIL_MODIFY_KEY = 'mail_modify_grants'
export const GMAIL_MODIFY = 'https://www.googleapis.com/auth/gmail.modify'
export type ModifyGrant = { email: string; at: string; scopes: string[] }

export async function getModifyGrant(email: string): Promise<ModifyGrant | null> {
  const v = await getSetting<any>(MAIL_MODIFY_KEY, {})
  const g = v && typeof v === 'object' ? v[String(email || '').toLowerCase()] : null
  return g && Array.isArray(g.scopes) && g.scopes.includes(GMAIL_MODIFY) ? { email: String(email).toLowerCase(), at: String(g.at || ''), scopes: g.scopes } : null
}

export async function setModifyGrant(email: string, scopes: string[], by: string): Promise<boolean> {
  const e = String(email || '').toLowerCase()
  const v = await getSetting<any>(MAIL_MODIFY_KEY, {})
  const next = { ...(v && typeof v === 'object' ? v : {}) }
  const ok = scopes.includes(GMAIL_MODIFY)
  if (ok) next[e] = { at: new Date().toISOString(), scopes: scopes.filter(s => /^https:\/\/www\.googleapis\.com\/auth\/[a-z.]+$/.test(s)).slice(0, 20) }
  else delete next[e]
  await setSetting(MAIL_MODIFY_KEY, next, by)
  return ok
}
