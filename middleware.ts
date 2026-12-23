import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { gardenLevels, gardenLanding, gardenPageForPath } from './lib/garden/pages'
import { featureForPath, pageAllowed, firstEnabled, levelsForRole, legacyLevels, landingFor, workspaceDef, normWorkspace, isOpenPath as openPath, type RoleDef } from './lib/features'

type CookieToSet = { name: string; value: string; options: CookieOptions }

const SUPERADMIN = 'jon@stay-hospitality.com'

// Allowlist check via Supabase REST with the service key.
// FAIL CLOSED (2026-09-18 audit). This used to answer `allowed: true` on any REST error, a missing
// key, or a non-array body, while getAccess() on the API side has denied on the same errors since
// 2026-08-29 — so during a Supabase blip the pages opened for everyone and the data behind them
// answered 401. The two layers now agree: an error is `error: true`, the request goes to /login,
// and the result is NOT cached so the next request retries. The one deliberate fail-open that
// remains is the empty allowlist (fresh install, nobody set up yet). The superadmin never reaches
// this function at all.
type Member = { allowed: boolean; features: Record<string, any> | null; workspace: string | null; role: string | null; access_role: string | null; businesses?: string[] | null; garden_role?: string | null; error?: boolean }
const DENY: Member = { allowed: false, features: null, workspace: null, role: null, access_role: null, error: true }
const _memberCache = new Map<string, { at: number; val: Member }>()
const _MEMBER_TTL = 60_000
// STALE-ON-ERROR (2026-09-18 review). Fail-closed is right, but a 2.5s REST timeout during a deploy
// or a Supabase blip used to bounce every page for everyone to /login at once. A verdict this
// instance reached in the last ten minutes is a better answer than "try again" — it is the same
// row the person was just allowed (or refused) on. Beyond that window, or with no prior verdict,
// the error stands and the request goes to /login.
const _MEMBER_STALE_OK = 10 * 60_000
async function getMember(email: string): Promise<Member> {
  const _c = _memberCache.get(email)
  if (_c && Date.now() - _c.at < _MEMBER_TTL) return _c.val
  const _v = await getMemberRaw(email)
  if (!_v.error) _memberCache.set(email, { at: Date.now(), val: _v })
  else if (_c && Date.now() - _c.at < _MEMBER_STALE_OK) return _c.val
  return _v
}
async function getMemberRaw(email: string): Promise<Member> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY1 || process.env.SUPABASE_SERVICE_ROLE || process.env.SUPABASE_SERVICE_KEY
  if (!url || !key) return DENY
  try {
    const headers = { apikey: key, Authorization: `Bearer ${key}` }
    // select=* so optional columns (workspace, migration 013) are read when present and absent otherwise.
    const r = await fetch(`${url}/rest/v1/app_users?select=*&email=eq.${encodeURIComponent(email)}`, { headers, signal: AbortSignal.timeout(2500) })
    // Activity trail: stamp last_seen_at, fire-and-forget. Runs at most once per member-cache TTL
    // (60s) per edge instance; silently a no-op before migration 013 adds the column.
    fetch(`${url}/rest/v1/app_users?email=eq.${encodeURIComponent(email)}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ last_seen_at: new Date().toISOString() }),
      signal: AbortSignal.timeout(2500),
    }).catch(() => {})
    if (!r.ok) return DENY
    const rows = await r.json().catch(() => null)
    if (!Array.isArray(rows)) return DENY
    if (rows.length > 0) {
      const row = rows[0] || {}
      return {
        allowed: row.status === 'active',
        features: (row.features && typeof row.features === 'object') ? row.features : null,
        workspace: typeof row.workspace === 'string' ? row.workspace : null,
        role: typeof row.role === 'string' ? row.role : null,
        access_role: typeof row.access_role === 'string' ? row.access_role : null,
        // Business units (migration 118). undefined before the migration → VR-only, legacy hotel key.
        businesses: Array.isArray(row.businesses) ? row.businesses : null,
        garden_role: row.garden_role === undefined ? undefined : (typeof row.garden_role === 'string' && row.garden_role ? row.garden_role : null),
      }
    }
    // No row for this user. Allow only if the allowlist is still empty (pre-setup); otherwise deny.
    const r2 = await fetch(`${url}/rest/v1/app_users?select=email&status=eq.active&limit=1`, { headers, signal: AbortSignal.timeout(2500) })
    if (!r2.ok) return DENY
    const any = await r2.json().catch(() => null)
    if (!Array.isArray(any)) return DENY
    return { allowed: any.length === 0, features: null, workspace: null, role: null, access_role: null }
  } catch { return DENY }
}


// ---- app_roles cache (migration 022). Same REST + fail-open pattern as the member cache.
// null = table missing / error → callers fall back to the legacy workspace gate.
let _rolesAt = 0
let _rolesVal: RoleDef[] | null = null
async function getRolesEdge(): Promise<RoleDef[] | null> {
  if (Date.now() - _rolesAt < _MEMBER_TTL) return _rolesVal
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY1 || process.env.SUPABASE_SERVICE_ROLE || process.env.SUPABASE_SERVICE_KEY
  if (!url || !key) return null
  try {
    const r = await fetch(`${url}/rest/v1/app_roles?select=*&order=sort.asc`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(2500) })
    _rolesAt = Date.now()
    if (!r.ok) { _rolesVal = null; return null }
    const rows = await r.json().catch(() => null)
    _rolesVal = Array.isArray(rows) ? (rows as RoleDef[]) : null
  } catch { _rolesAt = Date.now(); _rolesVal = null }
  return _rolesVal
}

// ---- garden_roles cache (migration 118) — the hotel's own roles, same pattern as app_roles.
let _gRolesAt = 0
let _gRolesVal: any[] | null = null
async function getGardenRolesEdge(): Promise<any[] | null> {
  if (Date.now() - _gRolesAt < _MEMBER_TTL) return _gRolesVal
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY1 || process.env.SUPABASE_SERVICE_ROLE || process.env.SUPABASE_SERVICE_KEY
  if (!url || !key) return null
  try {
    const r = await fetch(`${url}/rest/v1/garden_roles?select=key,perms,landing`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(2500) })
    _gRolesAt = Date.now()
    const rows = r.ok ? await r.json().catch(() => null) : null
    _gRolesVal = Array.isArray(rows) ? rows : null
  } catch { _gRolesAt = Date.now(); _gRolesVal = null }
  return _gRolesVal
}

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request })
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return request.cookies.getAll() },
        setAll(toSet: CookieToSet[]) {
          toSet.forEach((c) => request.cookies.set(c.name, c.value))
          response = NextResponse.next({ request })
          toSet.forEach((c) => response.cookies.set(c.name, c.value, c.options))
        }
      }
    }
  )
  const user: any = await Promise.race([supabase.auth.getUser().then((r: any) => (r && r.data && r.data.user) || null).catch(() => null), new Promise<any>((res) => setTimeout(() => res(null), 2500))])

  const path = request.nextUrl.pathname
  // The open-path list lives in lib/features.ts (OPEN_EXACT / OPEN_PREFIXES) so the build-time
  // tab check and the middleware can never disagree about what is public.
  const isOpenPath = openPath(path)

  // Lock the whole app behind auth: any visitor without a session on a non-public path is sent to /login.
  // The public guest guidebook (/g/) stays open, so a shared book link can never expose the app itself.
  if (!user && !isOpenPath) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = ''
    return NextResponse.redirect(url)
  }
  if (user && !isOpenPath) {
    const email = String(user.email || '').toLowerCase()
    if (email && email !== SUPERADMIN) {
      const { allowed, features, workspace, role, access_role, businesses, garden_role, error } = await getMember(email)
      if (error) {
        // The allowlist could not be read. Deny, like getAccess() does, and send them to /login
        // rather than /no-access: this is not a verdict on the person, and a retry usually clears it.
        const url = request.nextUrl.clone()
        url.pathname = '/login'
        url.search = ''
        return NextResponse.redirect(url)
      }
      if (!allowed) {
        const url = request.nextUrl.clone()
        url.pathname = '/no-access'
        url.search = ''
        return NextResponse.redirect(url)
      }
      // BUSINESS UNITS (migration 118). The hotel is gated by the hotel role alone — a VR admin is
      // not a hotel member — and a hotel-only person never lands on a VR page.
      const redirectTo = (p: string) => { const url = request.nextUrl.clone(); url.pathname = p; url.search = ''; return NextResponse.redirect(url) }
      const inGarden = path === '/garden' || path.startsWith('/garden/')
      const vrMember = !Array.isArray(businesses) || businesses.includes('vr')
      if (inGarden) {
        if (garden_role === undefined) {
          // Pre-118: the old hand-picked per-person key.
          const lv = String((features as any)?.garden || 'off')
          if (!['view', 'edit', 'full'].includes(lv)) return redirectTo(vrMember ? '/command' : '/no-access')
          return response
        }
        const gRoles = garden_role ? await getGardenRolesEdge() : null
        const def = gRoles && garden_role ? gRoles.find(r => r.key === garden_role) : null
        if (!def) return redirectTo(vrMember ? '/command' : '/no-access')
        const gl = gardenLevels(def.perms)
        const page = gardenPageForPath(path)
        // Users & admin opens for anyone who can see one of its panels, as it does on the VR side.
        const consoleOk = page?.key === 'users' && ['settings', 'setup', 'staff', 'adam'].some(k => gl[k as keyof typeof gl] !== 'off')
        if (page && gl[page.key] === 'off' && !consoleOk) return redirectTo(gardenLanding(gl, def.landing))
        return response
      }
      if (!vrMember) {
        // Hotel-only: every VR tab sends them to the hotel. Non-tab paths (account, no-access) pass.
        if (featureForPath(path)) {
          if (!garden_role) return redirectTo('/no-access')
          const gRoles = await getGardenRolesEdge()
          const def = gRoles ? gRoles.find(r => r.key === garden_role) : null
          return redirectTo(def ? gardenLanding(gardenLevels(def.perms), def.landing) : '/garden')
        }
        return response
      }
      // Page gate (2026-08-04, roles + levels): the user's DB role assigns off/view/edit/full per
      // tab — 'off' blocks here. Admins always pass. If app_roles is missing or the user has no
      // access_role yet, fall back to the LEGACY workspace-bundle gate (fail-open, pre-021).
      const feat = featureForPath(path)
      if (feat && role !== 'admin') {
        const roles = await getRolesEdge()
        const roleDef = roles && access_role ? roles.find(r => r.key === access_role) || null : null
        if (roleDef) {
          const levels = levelsForRole(roleDef, features)
          if (levels[feat.key] === 'off') {
            const url = request.nextUrl.clone()
            url.pathname = landingFor(levels, roleDef.landing)
            url.search = ''
            return NextResponse.redirect(url)
          }
        } else if (!pageAllowed(workspace, features, feat.key)) {
          const url = request.nextUrl.clone()
          url.pathname = firstEnabled(features, workspace)
          url.search = ''
          return NextResponse.redirect(url)
        }
      }
    }
  }
  return response
}

export const config = {
  // /api is excluded entirely: the middleware already declared /api an open path and ignored its
  // own auth result there, so every API call was paying a wasted network auth round-trip (and the
  // 2.5s worst-case stall) for nothing. Route handlers do their own auth.
  // STATIC IMAGES ARE PUBLIC, BY EXTENSION RATHER THAN BY NAME — BUT ONLY AT THE ROOT.
  //
  // The list used to be three icon filenames, so /stay-logo.png — the mark on every owner-facing
  // document — was being caught by auth and answered with a 307 to the login page. The share link
  // renders for an owner who is not signed in, so the logo was a broken image on every slide of
  // every deck and every report, and nobody noticed because the <img> was present in the DOM.
  //
  // THE `[^/]+` IS THE WHOLE GATE, NOT TIDINESS. The first version of this fix was `.*\.(?:png|…)$`,
  // which has no anchor, so it exempted every NESTED path ending in an image extension too. From
  // 16:53 to 23:0x on 2026-09-16, signed out, /claims/abc.png answered 200 with the whole app shell
  // — the full internal navigation, every tab name — on all 34 dynamic page routes, on both
  // domains. Record data held (pages that call getAccess still redirected and the API routes still
  // answered 401), so it was a broken gate and a structure leak rather than a breach, but
  // /claims/[id] and /g/[id] have no auth of their own and rendered in full: the middleware IS
  // their gate. `[^/]+` cannot cross a slash, so the exemption now reaches root-level files only.
  //
  // This holds because public/ is flat — icon-180/192/512.png, stay-logo.png, manifest.json, and
  // nothing else. A static asset added in a SUBDIRECTORY of public/ would be gated by this and must
  // be named here explicitly rather than by widening the pattern back out.
  //
  // public/i18n/ (2026-12-23): the Spanish words of the app. Phone links without a login need them, and they hold
  // nothing but the screens' own labels.
  // public/guides/ (2026-11-03): the maps shown inside the public guest guidebook (/g/) — the Boynton
  // walk-to-the-beach and parking maps. Guests are signed out, so these files are exempted by folder,
  // one level deep, images only; nothing else under public/ is.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|manifest.json|api/|i18n/[a-z]+\\.json$|guides/[^/]+\\.(?:png|jpe?g|webp)$|[^/]+\\.(?:png|jpe?g|gif|svg|webp|ico|avif|woff2?)$).*)']
}
