// Google OAuth kickoff — Drive + Gmail for the app's sender mailboxes.
//
// ?mailbox=support@stay-hospitality.com preselects that Google account on the consent screen
// (login_hint) and carries it through state so the callback can warn when somebody authorizes a
// DIFFERENT account than the one they meant to connect. Without a mailbox param it behaves as
// before: connect whatever account you pick.
//
// Scopes: drive.file (Send-to-Drive, least-privilege) + gmail.send (the Morning Ops Brief) +
// gmail.compose (create drafts — the front-desk "Add to drafts" button; compose can draft and
// send as the connected mailbox but still cannot READ any mail) + openid email (so the callback
// knows which Google account actually authorized, instead of guessing).
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, isSuperadmin } from '@/lib/access'
import { GOOGLE_READ_SCOPES } from '@/lib/google-read'
import { GMAIL_MODIFY } from '@/lib/mail-grant'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  // EVERYONE CONNECTS THEIR OWN (Jon, 2026-11-20: "allow users to… link their Google accounts… Anyone should have
  // access"). A signed-in person connects the Google account that matches their Lighthouse login, and only that one.
  // An admin can also connect a shared mailbox (support@) by naming it, as before.
  const gate = await requireUser()
  if (!gate.ok) return gate.res
  const isAdmin = isSuperadmin(gate.access.email) || gate.access.role === 'admin'
  const clientId = process.env.GOOGLE_CLIENT_ID
  if (!clientId) return NextResponse.json({ error: 'GOOGLE_CLIENT_ID not set in env' }, { status: 500 })
  const sp = new URL(req.url).searchParams
  const own = String(gate.access.email || '').trim().toLowerCase()
  const mailbox = isAdmin ? String(sp.get('mailbox') || '').trim().toLowerCase() || (sp.get('me') ? own : '') : own
  // ?scopes=read — Eve's learning consent (2026-09-18). Adds gmail/drive/calendar READ-ONLY on top
  // of the usual grant, and marks the state so the callback records it. Owner only: this is the
  // company's mail, and only Jon gets to hand it to her.
  const wantRead = sp.get('scopes') === 'read'
  if (wantRead && gate.access.email !== 'jon@stay-hospitality.com') {
    return NextResponse.json({ error: 'forbidden', message: 'Only the owner can grant Eve read access to Google.' }, { status: 403 })
  }
  // ?scopes=mail — My board's email cards (Jon, 2026-12-11). Anyone, for their OWN account only: adds gmail.readonly so
  // the hourly run can turn their starred mail into cards. Nothing is sent, starred, labelled or archived with it.
  const wantMail = !wantRead && sp.get('scopes') === 'mail'
  // ?scopes=inbox — onboarding emails also land in the sender's Inbox (Jon, 2026-12-14). Own account only: adds
  // the write-only gmail.insert, used only to file a copy of a message Lighthouse just sent in Inbox (lib/gmail-send putInInbox).
  const wantInbox = !wantRead && !wantMail && sp.get('scopes') === 'inbox'
  // ?scopes=mailbox — the GM desk inbox's archive, star and snooze (Jon's yes 2026-12-30, his own mailbox only): adds
  // gmail.modify (read, labels, archive; never permanent delete) plus the read scopes he already gave, so nothing he
  // has today drops off. Owner only, own account only, for now.
  const wantBox = !wantRead && !wantMail && !wantInbox && sp.get('scopes') === 'mailbox'
  if (wantBox && !isSuperadmin(gate.access.email)) {
    return NextResponse.json({ error: 'forbidden', message: 'The inbox permission is on for the owner\'s own mailbox only for now.' }, { status: 403 })
  }
  const host = req.headers.get('host') || ''
  const redirect = 'https://' + host + '/api/google/callback'
  let url = 'https://accounts.google.com/o/oauth2/v2/auth'
    + '?client_id=' + encodeURIComponent(clientId)
    + '&redirect_uri=' + encodeURIComponent(redirect)
    + '&response_type=code'
    + '&scope=' + encodeURIComponent('openid email https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy' + (wantRead ? ' ' + GOOGLE_READ_SCOPES.join(' ') : '') + (wantMail ? ' https://www.googleapis.com/auth/gmail.readonly' : '') + (wantInbox ? ' https://www.googleapis.com/auth/gmail.insert' : '') + (wantBox ? ' ' + GOOGLE_READ_SCOPES.join(' ') + ' ' + GMAIL_MODIFY : ''))
    + '&access_type=offline'
    + '&prompt=consent'
  if (wantRead || wantMail || wantInbox || wantBox) url += '&include_granted_scopes=true'
  // state carries the intended mailbox and, for the read grant, a marker the callback reads.
  const state = [wantMail || wantInbox || wantBox ? own : mailbox && /@/.test(mailbox) ? mailbox : '', wantRead ? 'scopes=read' : '', wantMail ? 'scopes=mail' : '', wantBox ? 'scopes=mailbox' : ''].filter(Boolean).join(';')
  const hint = wantMail || wantInbox || wantBox ? own : mailbox
  if (hint && /@/.test(hint)) url += '&login_hint=' + encodeURIComponent(hint)
  if (state) url += '&state=' + encodeURIComponent(state)
  return NextResponse.redirect(url)
}
