// Google OAuth callback for Send-to-Drive (P6). Exchanges the auth code for tokens and
// upserts the refresh token into google_tokens keyed by the logged-in user's email.
// Run supabase/migrations/012_google_tokens.sql once before first use.
import { NextRequest, NextResponse } from 'next/server'
import { setModifyGrant } from '@/lib/mail-grant'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireUser, isSuperadmin } from '@/lib/access'
import { setGoogleReadGrant } from '@/lib/google-read'

export const dynamic = 'force-dynamic'

function page(msg: string): NextResponse {
  const html = '<!doctype html><html><head><meta charset="utf-8"></head><body style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:90vh;background:#FAF6EF;color:#102A43">'
    + '<div style="text-align:center"><p style="font-size:18px;font-weight:700">' + msg + '</p>'
    + '<p style="font-size:13px;color:#6b7c8d">You can close this window and go back to Lighthouse.</p></div>'
    + '<script>try { window.close() } catch (e) {}</script></body></html>'
  return new NextResponse(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
}

export async function GET(req: NextRequest) {
  const gate = await requireUser()
  if (!gate.ok) return gate.res
  const user = gate.access.user
  const isAdmin = isSuperadmin(gate.access.email) || gate.access.role === 'admin'
  const sp = new URL(req.url).searchParams
  const code = sp.get('code')
  if (!code) return page('Google authorization was cancelled.')
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) return page('Google credentials are not configured.')
  const host = req.headers.get('host') || ''
  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: 'https://' + host + '/api/google/callback',
    grant_type: 'authorization_code',
  })
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  const d: any = await r.json().catch(() => ({}))
  if (!r.ok || !d?.refresh_token) return page('Google connection failed — try again.')
  // STORE UNDER THE GOOGLE ACCOUNT THAT ACTUALLY AUTHORIZED, not the app login. The old code keyed
  // the token to whoever was signed into Lighthouse — which made connecting a shared mailbox like
  // support@ impossible, and could silently file support@'s token under jon@. The id_token carries
  // the authorized account's email (we ask for the openid+email scopes); decode it, key on that.
  // Fallback to the app login only when the id_token is absent (older consent screens).
  let googleEmail = ''
  try {
    const idt = String(d.id_token || '')
    const payload = idt.split('.')[1]
    if (payload) {
      const claims = JSON.parse(Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
      if (claims && typeof claims.email === 'string') googleEmail = claims.email.trim().toLowerCase()
    }
  } catch { /* fall through to app login */ }
  const storeAs = googleEmail || String(user.email).toLowerCase()
  // A team member connects their own account only: the Google account has to be the one they sign in to Lighthouse
  // with. Nothing is stored otherwise. (An admin may connect a shared mailbox.)
  if (!isAdmin && storeAs !== String(user.email).toLowerCase()) {
    return page('That was ' + storeAs + '. Connect the Google account you sign in to Lighthouse with (' + String(user.email).toLowerCase() + ') and try again.')
  }
  // state is "mailbox;scopes=read" (either part optional) — see app/api/google/auth.
  const stateParts = String(sp.get('state') || '').trim().toLowerCase().split(';').filter(Boolean)
  const wanted = stateParts.find(p => /@/.test(p)) || ''
  const wantedRead = stateParts.indexOf('scopes=read') >= 0
  const wantedMail = stateParts.indexOf('scopes=mail') >= 0
  const wantedBox = stateParts.indexOf('scopes=mailbox') >= 0
  const { error } = await supabaseAdmin().from('google_tokens').upsert({
    user_email: storeAs,
    refresh_token: d.refresh_token,
    updated_at: new Date().toISOString(),
  })
  if (error) return page('Could not save the Google connection (run migration 012_google_tokens.sql?).')
  // Eve's read consent: record which read scopes Google actually granted (a person can untick
  // them on the consent screen), keyed to the account that authorized. Ingest is a later step.
  if (wantedRead) {
    const grantedScopes = String(d.scope || '').split(/\s+/).filter(Boolean)
    try { await setGoogleReadGrant(storeAs, grantedScopes, String(user.email).toLowerCase()) } catch { /* the token is saved; the flag is cosmetic */ }
    const readOk = grantedScopes.some(s => /\.readonly$/.test(s))
    if (!readOk) return page('Connected ' + storeAs + ', but the read permissions were not granted. Connect again and leave the read boxes ticked.')
  }
  // My board's email cards: say plainly whether Gmail read was granted (a person can untick it on the consent screen).
  if (wantedMail) {
    const grantedScopes = String(d.scope || '').split(/\s+/).filter(Boolean)
    if (!grantedScopes.some(s => /gmail\.readonly$/.test(s))) return page('Connected ' + storeAs + ', but Gmail read was not granted. Connect again from My board and leave the Gmail box ticked.')
    return page('Gmail connected for My board ✓ Starred email will show up as cards within the hour.')
  }
  // The GM desk inbox permission (gmail.modify): record what Google granted, and keep the read grant in step, since the
  // new token replaces the old one. Only for the account that asked for it (state carries it).
  if (wantedBox) {
    const grantedScopes = String(d.scope || '').split(/\s+/).filter(Boolean)
    if (wanted && wanted !== storeAs) return page('That was ' + storeAs + '. Connect ' + wanted + ' and try again.')
    let ok = false
    try { ok = await setModifyGrant(storeAs, grantedScopes, String(user.email).toLowerCase()) } catch { /* the token is saved; the flag is what the page reads */ }
    if (grantedScopes.some(s => /\.readonly$/.test(s))) { try { await setGoogleReadGrant(storeAs, grantedScopes, String(user.email).toLowerCase()) } catch { /* keep going */ } }
    if (!ok) return page('Connected ' + storeAs + ', but the inbox permission was not granted. Connect again and leave the Gmail box ticked.')
    return page('Inbox permission granted for ' + storeAs + '. Nothing changes in Gmail until you tap Done, Snooze or Star on an email.')
  }
  // If they meant to connect support@ but authorized a personal account, say so — the drafts
  // button would keep failing and nothing on screen would explain why.
  if (wanted && googleEmail && wanted !== googleEmail) {
    return page('Connected ' + googleEmail + ' — but you meant to connect ' + wanted + '. Sign into Google as ' + wanted + ' and connect again.')
  }
  return page('Google connected for ' + storeAs + ' ✓')
}
