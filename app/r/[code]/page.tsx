// PUBLIC owner report — the unguessable code doubles as the share token (guidebook
// pattern); robots noindex. Logged-in team members get the Edit toolbar on the same URL.
import { notFound } from 'next/navigation'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { createClient } from '@/lib/supabase-server'
import { hasEditCookie } from '@/lib/edit-access'
import nextDynamic from 'next/dynamic'
import { reword } from '@/lib/sales-reword'
import { buildingCover } from '@/lib/sales-cma'
import { DeckViewSwitch } from '@/components/DeckViewSwitch'
import { reportGallery } from '@/lib/report-gallery'
import { reportByListingForEngine } from '@/lib/report-listings-v2'
import { reportRecommendations } from '@/lib/report-recommendations'
import { reportDelta } from '@/lib/report-delta'
import { reportBuildingSplit } from '@/lib/report-buildings'
import { etToday } from '@/lib/owner-report'
import { picsAsUrls } from '@/lib/pic-url'
// SPLIT, SO A MAGAZINE READER NEVER DOWNLOADS THE DECK EDITOR (2026-11-11 performance pass). Both are
// client components; importing them statically put ReportView (the whole keynote and its editor, about
// 700 KB of script) into the bundle of every magazine page. Loaded on demand, each view ships only itself.
const ReportView = nextDynamic(() => import('@/components/ReportView').then(m => m.ReportView))
const SalesMagazine = nextDynamic(() => import('@/components/SalesMagazine').then(m => m.SalesMagazine))
const CalcReportPage = nextDynamic(() => import('@/components/CalcReportPage').then(m => m.CalcReportPage))
import { publicContent } from '@/lib/calc-report'
import { OnboardingReportBar } from '@/components/OnboardingReports'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: { code: string } }) {
  const code = String(params.code || '')
  const base = { robots: { index: false, follow: false } }
  if (!/^[0-9a-f]{12,32}$/i.test(code)) return base
  const { data } = await supabaseAdmin().from('owner_reports').select('*').eq('code', code).limit(1)
  const rep = (data || [])[0] as any
  if (!rep) return base
  // a report connected to an owner's onboarding says nothing about itself in a link preview
  if (rep.oo_code) return { ...base, title: 'Owner onboarding · Stay Hospitality' }
  // A SALES PACKAGE SHARES LIKE A MAGAZINE (Jon, 2026-11-11: "that should be shareable like a link"):
  // pasted into a text or an email, the link shows the building, a line about it and the cover photo.
  const ct: any = rep.content || {}
  if (String(ct?.meta?.kind || '') === 'sales') {
    const origin = process.env.NEXT_PUBLIC_SITE_URL || 'https://lighthouse-stay.vercel.app'
    const building = String(ct?.cma?.building || ct?.hero?.title || rep.scope_label || 'Stay Hospitality')
    const area = String(ct?.cma?.area || '')
    const aud = String(ct?.audience || 'building')
    const pic = String(ct?.magazine?.photos?.cover || ct?.hero?.heroImage || '/deck-img/miami-skyline.jpg')
    const image = /^https?:\/\//.test(pic) ? pic : origin + (pic.startsWith('/') ? pic : '/' + pic)
    const title = building + ' · Stay Hospitality'
    const description = aud === 'owner' ? `Your residence${area ? ' in ' + area : ''}, and what it could earn. A proposal from Stay Hospitality.`
      : aud === 'agents' ? `Every floor plan at ${building}, and what each could earn. For agents and their buyers, from Stay Hospitality.`
      : `What a residence at ${building} could earn, and who would run it. The building package from Stay Hospitality.`
    return { ...base, title, description, openGraph: { title, description, images: [{ url: image, width: 1200, height: 800 }], type: 'article', siteName: 'Stay Hospitality' }, twitter: { card: 'summary_large_image', title, description, images: [image] } }
  }
  if (String(ct?.meta?.kind || '') === 'calc') {
    const t = String(rep.title || 'Rental projection') + ' · Stay Hospitality'
    const description = 'What this home could earn as a short-term rental, from Stay Hospitality’s South Florida projections.'
    return { ...base, title: t, description, openGraph: { title: t, description, type: 'article', siteName: 'Stay Hospitality' } }
  }
  const title = rep.title || ((rep.scope_label || 'Owner') + ' — Owner Review')
  return { ...base, title, description: 'Owner performance review prepared by Stay Hospitality.' }
}

function InYourPortal() {
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#F7F5F0', padding: 24, font: '400 15px/1.55 Inter,system-ui,sans-serif', color: '#3A3B40' }}>
      <div style={{ maxWidth: 440 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/stay-logo.png" alt="Stay Hospitality" style={{ height: 26, marginBottom: 28 }} />
        <h1 style={{ fontSize: 28, lineHeight: 1.15, color: '#121316', margin: '0 0 10px', fontWeight: 600 }}>Reports are in your owner portal</h1>
        <p style={{ margin: '0 0 20px' }}>Sign in to see your onboarding and any report we have shared with you.</p>
        <a href="/portal" style={{ display: 'inline-flex', alignItems: 'center', height: 48, padding: '0 22px', borderRadius: 99, background: '#14161B', color: '#fff', fontWeight: 600, textDecoration: 'none' }}>Go to my owner portal</a>
      </div>
    </main>
  )
}

export default async function PublicReportPage({ params, searchParams }: { params: { code: string }; searchParams?: { view?: string } }) {
  const code = String(params.code || '')
  if (!/^[0-9a-f]{12,32}$/i.test(code)) notFound()
  const { data } = await supabaseAdmin().from('owner_reports').select('*').eq('code', code).limit(1)
  const rep = (data || [])[0]
  if (!rep) notFound()
  // A deck built while guesty_listings.pictures held JSON text instead of URLs (lib/pic-url) has
  // those strings in its content; they render as URLs here, so the deck shows its photos whether
  // or not the row has been rewritten yet.
  if (rep.content && typeof rep.content === 'object') rep.content = picsAsUrls(rep.content)
  // Sales decks made before the wording pass read with the new default sentences (lib/sales-reword).
  if (String((rep.content as any)?.meta?.kind || '') === 'sales') rep.content = reword(rep.content)
  // A building package's cover leads with the building, over its backdrop (lib/sales-cma).
  if (String((rep.content as any)?.meta?.kind || '') === 'sales') rep.content = buildingCover(rep.content)
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const unlocked = hasEditCookie()
  // AN OWNER'S ONBOARDING REPORT IS READ IN THEIR PORTAL (Jon, 2026-12-29). Once a report is connected to an onboarding
  // this link is the team's working copy, drafts included, so it opens for the team only. Everyone else is pointed to
  // the portal, where the owner finds the approved copy after signing in. Reports that are not connected are unchanged.
  if ((rep as any).oo_code && !user && !unlocked) return <InYourPortal />
  // THE PROJECTION PAGE (lib/calc-report): its own layout. The team edits it in place; everyone else reads it.
  if (String((rep.content as any)?.meta?.kind || '') === 'calc') {
    const team = !!user
    return <CalcReportPage code={rep.code} initial={team ? rep.content : publicContent(rep.content)} canEdit={team} createdAt={rep.created_at} />
  }
  // THE MAGAZINE (Jon, 2026-11-11): the same sales deck laid out as letter pages to print, leave at a
  // building or read on a phone. Same row, same link, ?view=magazine. The team gets the projection builder.
  if (String((rep.content as any)?.meta?.kind || '') === 'sales' && searchParams?.view === 'magazine') return <SalesMagazine report={rep} canEdit={!!user || unlocked} />
  if (String((rep.content as any)?.meta?.kind || '') === 'sales' && searchParams?.view === 'digital') return <SalesMagazine report={rep} canEdit={!!user || unlocked} digital />
  if (String((rep.content as any)?.meta?.kind || '') === 'sales' && searchParams?.view === 'onepage') return <SalesMagazine report={rep} canEdit={!!user || unlocked} onePager />
  // Section photography for the owner review, resolved from the report's own listings rather than
  // stored on it — see lib/report-gallery. A failure here costs the pictures, never the report.
  // Section photography and the per-unit table, both derived from the report row rather than
  // stored on it, so every review that already exists gets them. Either failing costs its own
  // slide, never the report.
  // ONLY A REVIEW READS THE REVIEW'S TABLES (2026-11-09 audit). The per-unit table, the guest
  // recommendations and the since-last-time chips are owner-REVIEW slides. An onboarding deck, a
  // sales proposal or a projection never draws them, yet every open of those links — including
  // every time a prospect opened a proposal — still pulled the period's reservations and paged
  // every review the units have ever had before the page could render.
  //
  // A PROJECTION keeps the guest slide (a 90-day read of what guests raise is fair context for a
  // forecast) but loses the per-unit table: its "period" is the single day it was generated, so
  // that slide was printing one night of performance per unit under a season forecast.
  const docKind = String((rep.content as any)?.meta?.kind || '')
  const isDeckDoc = docKind === 'onboarding' || docKind === 'sales'
  const isReview = !isDeckDoc && docKind !== 'projection'
  // SPLIT BY BUILDING (Jon, 2026-12-16): a review whose units span two or more buildings also gets
  // each building's months on the books and year over year (lib/report-buildings). Null — and no
  // extra read — for a single-building review. A failure costs those slides, never the report.
  // ONE SOURCE OF TRUTH (2026-12-16): a review generated since then carries its own frozen per-unit
  // table and per-building parts (content.unitTable / content.buildingSplit), and those are what
  // every slide reads — nothing is recomputed on view. Older reviews still read them live.
  const ct: any = rep.content || {}
  const frozenTable = isReview && ct.unitTable && Array.isArray(ct.unitTable.rows) ? ct.unitTable : null
  const frozenSplit = isReview && frozenTable && Object.prototype.hasOwnProperty.call(ct, 'buildingSplit')
  const [gallery, listingTable, recs, delta, buildingSplit] = await Promise.all([
    reportGallery(rep).catch(() => [] as string[]),
    isReview ? (frozenTable ? Promise.resolve(frozenTable) : reportByListingForEngine(rep).catch(() => null)) : Promise.resolve(null),
    !isDeckDoc ? reportRecommendations(rep).catch(() => null) : Promise.resolve(null),
    isReview ? reportDelta(rep).catch(() => null) : Promise.resolve(null),
    isReview ? (frozenSplit ? Promise.resolve(ct.buildingSplit || null) : reportBuildingSplit(rep).catch(() => null)) : Promise.resolve(null),
  ])
  const view = <ReportView initial={rep} canEdit={!!user || unlocked} isTeam={!!user} gallery={gallery} listingTable={listingTable} recs={recs} delta={delta} buildingSplit={buildingSplit} today={etToday()} />
  // The team approves an onboarding report from the report itself (components/OnboardingReports).
  if (docKind === 'onboarding' && user && (rep as any).oo_code) return <>{view}<OnboardingReportBar code={String((rep as any).oo_code)} id={String(rep.id)} version={String((rep as any).updated_at || '')} /></>
  if (docKind !== 'sales') return view
  // One control for the deck's four presentations, the same one the magazine carries (components/DeckViewSwitch).
  return (
    <>
      {view}
      <DeckViewSwitch code={code} current="slides" float onePage={!!(rep.content as any)?.cma} />
    </>
  )
}
