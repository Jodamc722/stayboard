// THE ADDRESS THAT GOES INTO ANYTHING SENT OUTSIDE THE TEAM (owner emails, magic links, the logo in an email).
// 2026-12-01: a reminder reached an owner with its logo broken and its links on
// stayboard-<hash>-jodamc722s-projects.vercel.app. NEXT_PUBLIC_SITE_URL was never set, so the address fell back to
// whatever host the request arrived on, and that was a per-deployment Vercel URL. Those sit behind Vercel's own
// sign-in, so the logo would not load and the button led the owner to a Vercel login page.
// Rule: an outside link never uses a *.vercel.app deployment host. NEXT_PUBLIC_SITE_URL wins when set; a custom
// domain or localhost is kept as it arrived; anything else becomes the public production address.
export const PUBLIC_SITE = 'https://lighthouse-stay.vercel.app'

export function siteOrigin(reqOrigin?: string | null): string {
  const env = String(process.env.NEXT_PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '')
  if (env) return env
  const o = String(reqOrigin || '').trim().replace(/\/+$/, '')
  try {
    const h = new URL(o).hostname.toLowerCase()
    if (h === 'localhost' || h === '127.0.0.1') return o
    if (!h.endsWith('.vercel.app')) return o
  } catch {}
  return PUBLIC_SITE
}
