// Owner Report generator. POST { listingIds?, buildings?, periodStart, periodEnd, asOf?, title?,
// pacingUrl?, statementIds?, heroImageUrl? }
// -> assembles all sections from the Supabase mirrors (deterministic math in lib/owner-report),
// runs ONE AI pass for narrative (headlines, quote picks, hearing/doing themes, project
// categorization) in the deck's voice, inserts an owner_reports row and returns { id, code }.
// Performance vs Plan is included ONLY when owner_budgets rows exist for the scope (17 West today).
// pacingUrl (PriceLabs PDF, uploaded via /api/guidebook/upload) is AI-parsed into the Pacing vs
// Market section. statementIds are REAL Guesty owner statements picked in the generator (see
// /api/reports/statements); the Owner Statement section is computed from the recognised
// Owners-ledger mirror, with no AI anywhere near the figures. Both sections stay null when
// nothing is supplied, so they simply don't render.
import { slideStyleFromTheme } from '@/lib/brand-fonts'
import { isBackdropUrl } from '@/lib/sales-cma'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import {
  resolveScope, pullReservations, metricsFor, fmtK, ytdStats, monthsAhead,
  pullReviews, pullTasks, weekBuckets, makeCode, etToday, planSectionFor, bookingsSince, lastReportDate, calendarFor, REPORT_ENGINE,
} from '@/lib/owner-report'
import type { ReportContent, ReportListing, MetricSet, CalcOpts } from '@/lib/owner-report'
import { basisTriple, BASIS_LABEL, BASIS_NOTE, type Basis } from '@/lib/basis'
import { paceStatus, paceGuidance } from '@/lib/pacing'
import { reconcilePacing, seriesRows, crossCheckAdr, seriesAvg } from '@/lib/pacing-check'
import { checkWindow, truthForWindow } from '@/lib/pacing-truth'
import { measurePacingPdf } from '@/lib/pacing-pixels'
import { coverageFor } from '@/lib/owner-statements'
import { buildStatementSection } from '@/lib/statement-section'
import { yoySection } from '@/lib/report-yoy'
import { cleanNoteSlides } from '@/lib/report-notes'
import { reviewDataset, unitTableFor } from '@/lib/report-dataset'
import { sumFig, metricSetFromFig } from '@/lib/report-by-building'
import { buildingSplitFor } from '@/lib/report-buildings'
import { projectionSectionFor } from '@/lib/projections'
import { getOnboardingTemplate, buildOnboardingContent, listingCardFrom, type ListingCard, type KV } from '@/lib/onboarding-report'
import { buildSalesContent } from '@/lib/sales-deck'
import { riderTemplate, blankCma } from '@/lib/sales-cma'
import { getBuilding } from '@/lib/sales-library'
import { attachComps } from '@/lib/sales-comps'
import { AUDIENCES, type Audience } from '@/lib/sales-audience'
import { measureEdge } from '@/lib/sales-edge'
import { proofListings, proofRows, monthLabel as proofMonth, effectiveFee, completedMonths, ownersForListings } from '@/lib/sales-proof'
import { marketIntel } from '@/lib/sales-market'
import { getSetting } from '@/lib/app-settings'
import { SALES_CONTACT_KEY, type SalesContactSetting } from '@/lib/sales-copy'
import { linenDeckFor } from '@/lib/linen-deck'
import { buildingPhotos, buildingPhotoPools, fillPropertyPics, portfolioProperties } from '@/lib/building-photos'
import { withoutCollages } from '@/lib/photo-filter'
import { picUrls } from '@/lib/pic-url'
import { computeScore, ratingToStars, isBeachListing } from '@/lib/optimize-score'
import { getStaff } from '@/lib/staffing'
import { marketOf } from '@/lib/segments'
import { requireLevel, getAccess } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { readRecord } from '@/lib/owner-onboard-server'
import type { OORecord } from '@/lib/owner-onboard'
import { homeWhere } from '@/lib/owner-onboard-where'
import { applyProgress } from '@/lib/onboarding-progress'
import { recordListings, recordForListings, progressOf, notMigrated } from '@/lib/onboarding-reports'
import { modelFor } from '@/lib/ai-models'
import { aiFetch } from '@/lib/ai-usage'
import { pageRows } from '@/lib/db-page'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// MODEL is resolved per request via modelFor('reports') — see lib/ai-models (editable on Users & admin).

function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }
function addDaysIso(iso: string, n: number): string {
  const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
function prettyDate(iso: string): string {
  return new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

async function anthropic(payload: any): Promise<string | null> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return null
  try {
    const r = await aiFetch('reports', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const d: any = await r.json().catch(() => ({}))
    if (!r.ok) return null
    return Array.isArray(d?.content) ? d.content.map((x: any) => x?.text || '').join('').trim() : null
  } catch { return null }
}

function parseJson(text: string | null): any | null {
  if (!text) return null
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) return null
  try { return JSON.parse(m[0]) } catch { return null }
}

const DOC_MODEL = 'claude-sonnet-5-5' // was claude-sonnet-4-6; current Sonnet (2026-11-09)

async function fetchDocBlock(url: string): Promise<any | null> {
  try {
    const r = await fetch(url)
    if (!r.ok) return null
    const buf = Buffer.from(await r.arrayBuffer())
    if (buf.length > 8 * 1024 * 1024) return null
    return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') } }
  } catch { return null }
}

// PriceLabs pacing PDF -> Pacing vs Market rows (us vs comp set).
async function parsePacing(url: string, scopeLabel: string, periodLabel: string, scope: { listingIds: string[]; periodStart: string; periodEnd: string }) {
  const block = await fetchDocBlock(url)
  if (!block) return null
  const pdfBuf: Buffer | null = (() => { try { return Buffer.from(String(block?.source?.data || ''), 'base64') } catch { return null } })()
  const text = await anthropic({
    model: DOC_MODEL, max_tokens: 2400,
    system: 'You extract market-pacing figures from PriceLabs reports for an owner report. Output STRICT JSON only.',
    messages: [{ role: 'user', content: [block, { type: 'text', text: 'This is a PriceLabs pacing/market report for the property "' + scopeLabel + '" (period: ' + periodLabel + '). Extract OUR property vs the market/comp set. CRITICAL chart-reading rules: in PriceLabs "Pacing vs Market" charts the legend maps each line - the "Your Occupancy"/"Your ADR"/"Your RevPAR" series (solid dark/black line) is OUR property, and the "Market ..." series (solid red line) is the comp set; dash-dot lines are last year - ignore them (in the ADR chart the dash-dot red "Market ADR (last year)" line often rises ABOVE both solid lines - it is never the market; the market is the SOLID red line). The RevPAR series is used only to cross-check your occupancy and ADR reads. Read each series at the most recent stay dates (at or after the "This Week" marker). Before answering, double-check you have NOT swapped the two: "ours" must come from the "Your ..." series only. DO NOT report RevPAR - it is occupancy x ADR and we compute it ourselves; reading a third line off the chart is where this goes wrong. Report Occupancy and ADR only, and prefer a printed/labelled number over estimating the height of a line against the axis. If a value is not printed and you are estimating, still give your best read - but never invent a metric the document does not show. Return JSON: {"subtitle": one line naming the pull window + comp set (e.g. "Jul 2026 pacing - vs PriceLabs ABB comp set (13 listings)"), "window": {"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"} - the first and last STAY DATE the figures you report cover (null if the document does not say), "charts": [{"metric": "occupancy"|"adr"|"revpar"|"other", "yTicks": [every printed y-axis tick value, TOP to BOTTOM, plain numbers, include 0], "xDates": [every printed x-axis date label, LEFT to RIGHT, as YYYY-MM-DD]}] - one entry for EVERY chart image in the document, in page order (the Listed Price chart and booking-curve charts are "other"); these are printed labels, copy them exactly, "series": {"occupancy": [{"date": "YYYY-MM-DD", "ours": number, "market": number}], "adr": [same shape], "revpar": [same shape]} - read BOTH SOLID lines (the Your line and the Market line) at EVERY labelled stay date on the x axis inside the window, and at its first and last day, as plain numbers (percent without the % sign, dollars without the $ sign); we average them ourselves, so do not average, "rows": [{"metric": "RevPAR"|"ADR"|"Occupancy", "ours": display value like "$265" or "82%", "comps": same format, "delta": signed advantage like "+56%" or "+25 pts" (negative if behind)}]}. Include only metrics actually present. If the document has no usable comparison, return {"rows": []}.' }] }],
  })
  const j = parseJson(text)
  if (!j || !Array.isArray(j.rows) || !j.rows.length) return null
  const rows = j.rows.slice(0, 4).map((r: any) => ({
    metric: str(r?.metric).slice(0, 20), ours: str(r?.ours).slice(0, 16), comps: str(r?.comps).slice(0, 16), delta: str(r?.delta).slice(0, 16),
  })).filter((r: any) => r.metric && r.ours)
  if (!rows.length) return null
  // EVERY NUMBER ON THIS SLIDE IS RECONCILED BEFORE AN OWNER SEES IT (2026-09-22). The model
  // reads a chart; reconcilePacing checks the result against arithmetic and against our own
  // board, derives RevPAR rather than trusting a third eyeballed line, recomputes the deltas,
  // and drops anything that still cannot be true. See lib/pacing-check.ts for the 17WEST case
  // that forced this.
  // OUR NUMBERS FOR THE SAME WINDOW (2026-10-06): the PDF's own stay dates, else month-to-date —
  // never the whole report period, whose unbooked weeks once flipped a correct read.
  const win = checkWindow(str(j.subtitle), j.window, scope.periodStart, scope.periodEnd)
  // The averaged series, when the model gave one, replaces its single-number guess for those rows.
  // MEASURED, NOT EYEBALLED (2026-10-06): the lines' heights are read from the chart pixels, calibrated
  // on the printed axis labels the model copied (lib/pacing-pixels). When that works it replaces the
  // model's own series; when it can't calibrate, the model's read stands and the guards still run.
  let measured: any = null
  if (win.source === 'pdf' && pdfBuf) { try { measured = measurePacingPdf(pdfBuf, Array.isArray(j.charts) ? j.charts : [], win.from, win.to) } catch { measured = null } }
  if (measured) j.series = { ...(j.series || {}), ...measured }
  const fromSeries = seriesRows(j.series, win.source === 'pdf' ? win : null)
  // occupancy x ADR must land on the PDF's own RevPAR chart; an ADR read the wrong way round is exchanged.
  const xc = crossCheckAdr(fromSeries || rows, seriesAvg(j?.series?.revpar, win.source === 'pdf' ? win : null))
  const xcNote = xc.note
  if (fromSeries) { fromSeries.splice(0, fromSeries.length, ...xc.rows) } else if (xc.note) { rows.splice(0, rows.length, ...xc.rows) }
  if (fromSeries) for (const sr of fromSeries) { const i = rows.findIndex((r: any) => String(r.metric).toLowerCase().slice(0, 3) === sr.metric.toLowerCase().slice(0, 3)); if (i >= 0) rows[i] = sr; else rows.push(sr) }
  const truth = await truthForWindow(scope.listingIds, win)
  const fixed = reconcilePacing(rows, truth || {})
  if (xcNote) fixed.notes.unshift(xcNote)
  if (measured) fixed.notes.unshift('Measured from the PDF chart lines (' + [measured.occupancy ? 'occupancy' : '', measured.adr ? 'ADR' : '', measured.revpar ? 'RevPAR' : ''].filter(Boolean).join(', ') + '), averaged over ' + win.from.slice(5).replace('-', '/') + '–' + win.to.slice(5).replace('-', '/') + '.')
  if (truth && truth.occPct) fixed.notes.push('Checked against our own ' + win.from.slice(5).replace('-', '/') + '–' + win.to.slice(5).replace('-', '/') + (win.source === 'to-date' ? ' (month to date)' : '') + ': ' + truth.occPct + '% occupancy · $' + Math.round(truth.adr || 0) + ' ADR.')
  if (!fixed.rows.length) return null
  const ahead = fixed.ahead

  return {
    headline: ahead ? 'Ahead of the market across the board.' : 'How we stack up against the market.',
    subtitle: str(j.subtitle).slice(0, 140) || 'vs. PriceLabs comp set',
    rows: fixed.rows,
    notes: fixed.notes,
  }
}

// Selected Guesty owner statements -> the Statement section, built from the recognised
// Owners-ledger mirror rather than from a parsed PDF. No AI touches these numbers.
//
// The figures are the ones the account-wide audit established: AF is owner earnings before
// expenses, CMS is Stay's commission, PO is the payout that actually moved. `dueToOwner` on
// the statement is a settlement balance, so it is shown as a cross-check, never as earnings.
export async function POST(req: NextRequest) {
  // Roles+levels write gate (2026-08-04): below-edit access on 'reports' is rejected here,
  // whatever the UI shows. requireLevel also covers the signed-out 401.
  const __gate = await requireLevel('reports', 'edit')
  if (!__gate.ok) return __gate.res
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => ({} as any))
  const listingIds: string[] = Array.isArray(body?.listingIds) ? body.listingIds.map((x: any) => String(x)).filter(Boolean) : []
  const buildings: string[] = Array.isArray(body?.buildings) ? body.buildings.map((x: any) => String(x)).filter(Boolean) : []
  const periodStart = str(body?.periodStart)
  const periodEnd = str(body?.periodEnd)
  const asOf = str(body?.asOf) || etToday()
  const theme = str(body?.theme) || (str(body?.kind) === 'sales' ? 'stayModern' : 'capri')
  const pacingUrl = str(body?.pacingUrl)
  // Owner statements are now SELECTED from the Guesty mirror rather than uploaded as PDFs.
  // Cap matches the picker's own fetch limit (listStatements(ids, 60)) so choosing "All
  // statements" pulls everything the picker offered instead of silently dropping the tail.
  const statementIds: string[] = Array.isArray(body?.statementIds) ? body.statementIds.map((x: any) => String(x)).filter(Boolean).slice(0, 60) : []
  const heroImageUrl = str(body?.heroImageUrl)
  // SCOPE LABEL OVERRIDE (Jon, 2026-09-16). resolveScope names a report after the buildings its
  // units fall in, which is right for a building report and wrong for an owner's: an owner with
  // units in two buildings would get "17WEST + 906" on the cover of their own report. When the
  // desk scopes by owner it sends the owner's name, and that is what the document is called.
  const scopeLabelIn = str(body?.scopeLabel).slice(0, 120)
  // kind 'projection' (Jon, 2026-08-22: "i just want to be able to create a customizable report
  // for owners based on projections") builds a SEASON PROJECTION report: hero + snapshot tiles +
  // the Next Season table and upsides, everything else omitted (an editor can un-hide sections
  // later — that is the customizable part). No period needed: the season IS the period.
  // kind 'onboarding' (Jon, 2026-09-16) builds the WELCOME PRESENTATION for a new owner — the
  // kickoff call as a document. Like 'projection' it has no period: the unit has no history yet,
  // which is the entire point of the exercise.
  const KINDS = ['review', 'projection', 'onboarding', 'sales']
  const kind = KINDS.indexOf(str(body?.kind)) >= 0 ? str(body?.kind) : 'review'
  if (kind === 'review' && (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd) || periodStart > periodEnd)) {
    return NextResponse.json({ error: 'periodStart/periodEnd (YYYY-MM-DD) required' }, { status: 400 })
  }
  // A SALES DECK NEEDS NO SCOPE (2026-10-27): the prospect's property is usually not on our
  // account yet, so that deck is allowed through on a name alone and validates its own input.
  // Nor does an onboarding report made from the owner's onboarding page: that says which owner, and checks access itself.
  if (kind !== 'sales' && !(kind === 'onboarding' && str(body?.ooCode)) && !listingIds.length && !buildings.length) {
    return NextResponse.json({ error: 'listingIds or buildings required' }, { status: 400 })
  }

  // ── THE SALES DECK (Jon, 2026-10-27) ──────────────────────────────────────
  // A management proposal for someone who has NOT signed. It is an owner_reports row like every
  // other document here, which is how it arrives with a share link, PDF and PowerPoint export,
  // Present mode and the full inline editor on day one — see lib/sales-deck for what it borrows
  // from the onboarding deck and what it adds.
  //
  // A SCOPE IS OPTIONAL HERE, and that is the one real difference from onboarding. A prospect's
  // property is usually not on our account yet, so the deck can be generated against nothing but
  // a name; pick a building we DO run and the deck fills with that building's own photographs,
  // which is the right move when pitching a second owner in a building we already operate.
  if (kind === 'sales') {
    const { listings: sListings, scopeLabel: sAuto } = await resolveScope(listingIds, buildings)
    const sIds = sListings.map(l => l.id)
    const prospect = str(body?.ownerName) || str(body?.prospect)
    const scopeLabel = scopeLabelIn || (sIds.length ? sAuto : prospect)
    if (!scopeLabel) return NextResponse.json({ error: 'Name the property or the prospect this deck is for.' }, { status: 400 })
    const dbS = supabaseAdmin()

    let cards: ListingCard[] = []
    if (sIds.length) {
      const { data: fullS } = await dbS.from('guesty_listings')
        .select('id, title, nickname, building, unit, status, bedrooms, bathrooms, max_occupancy, amenities, pictures, raw')
        .in('id', sIds)
      const rowsS: any[] = (fullS || []) as any[]
      const cleanedS = await Promise.all(rowsS.map(async l => {
        const pictures = picUrls(l.pictures)
        return { ...l, pictures, clean: await withoutCollages(pictures, 30) }
      }))
      cards = cleanedS.map(l => listingCardFrom(l, [], [], l.clean))
    }

    const tplS = await getOnboardingTemplate()
    const marketS = sListings.length ? marketOf(sListings[0].building || '') : str(body?.market)
    // The house team, so the deck shows faces without anyone filling it in first. Same fallback
    // the onboarding deck uses: saved cards win, the live roster stands in until they exist.
    if (!tplS.team.length) {
      try {
        const staff = await getStaff()
        tplS.team = staff
          .filter((p: any) => p.field !== false && ['supervision', 'maintenance', 'ccs'].indexOf(String(p.dept || '')) >= 0)
          .slice(0, 6)
          .map((p: any) => ({ name: p.name, role: p.title || p.role || String(p.dept || ''), blurb: '', photo: null, market: p.area || '' }))
      } catch { /* the slide renders with whatever the template has */ }
    }

    const pStartS = etToday()
    // THE PRESENTER IS SAVED ONCE, NOT RETYPED PER DECK (Jon, 2026-10-27: "better customization
    // tools"). The house default lives in app_settings; whatever the desk sends wins over it.
    const houseContact = await getSetting<SalesContactSetting>(SALES_CONTACT_KEY, { name: '', role: '', phone: '', email: '', photo: '', blurb: '' })
    const sentContact = (body?.contact && typeof body.contact === 'object') ? body.contact : {}
    const contactIn: Record<string, string> = {}
    for (const k of ['name', 'role', 'phone', 'email', 'photo', 'blurb']) {
      const v = str((sentContact as any)[k]) || str((houseContact as any)[k])
      if (v) contactIn[k] = v
    }

    // WHAT THE DESK ASKED BEFORE GENERATING (Jon, 2026-10-27: "it should ask you some basic
    // questions, maybe property address, building name, number of units, bed type"). The answers
    // build the property slide, and the bedroom count picks the comparable set the market slide is
    // measured against.
    const intakeIn = (body?.intake && typeof body.intake === 'object') ? body.intake : {}
    const intake: Record<string, string> = {}
    for (const k of ['address', 'building', 'kind', 'units', 'bedrooms', 'baths', 'sleeps', 'beds', 'furnished', 'goal']) {
      const v = str((intakeIn as any)[k]).slice(0, 160)
      if (v) intake[k] = v
    }
    // THEIR MARKET, MEASURED FROM OUR OWN BOOK (lib/sales-market). The market comes from the
    // building this deck was scoped to, or from what the desk was told; with neither we have
    // nothing honest to put on the slide and it stays out.
    let intel = null
    try {
      const bedN = intake.bedrooms ? Number(intake.bedrooms) : (cards[0] && cards[0] ? null : null)
      intel = await marketIntel({
        market: str(body?.market),
        building: sListings.length ? sListings[0].building : intake.building,
        bedrooms: Number.isFinite(Number(bedN)) ? Number(bedN) : null,
        to: asOf,
      })
    } catch { intel = null }

    // THE FEE THIS PROPERTY'S BUILDING IS ACTUALLY ON (Jon, 2026-10-27). The house template says
    // 20%; 17WEST's completed statements say 10.1%, and Jon confirmed 17WEST is the ~10% one. A
    // proposal that prints a fee the owner's own statements will contradict is worse than one
    // that prints no fee, so the terms slide now reads what the ledger charged for this scope and
    // falls back to the template only when there is nothing to measure.
    let feePct: number | null = null
    if (sIds.length) {
      try {
        const owners = await ownersForListings(sIds)
        if (owners.length) {
          const toM = asOf.slice(0, 7)
          const d12 = new Date(asOf + 'T12:00:00Z'); d12.setUTCMonth(d12.getUTCMonth() - 12)
          const fee = await effectiveFee(sIds, await completedMonths(owners, d12.toISOString().slice(0, 7), toM))
          if (fee && fee.pct > 0) feePct = fee.pct
        }
      } catch { feePct = null }
    }

    const contentS = buildSalesContent(tplS, {
      length: str(body?.length) === 'full' ? 'full' : 'short',
      feePct,
      intake,
      intel,
      scopeLabel,
      asOf,
      market: marketS,
      ownerName: prospect,
      ownerEmail: str(body?.ownerEmail),
      ownerPhone: str(body?.ownerPhone),
      cards,
      heroImage: heroImageUrl || (cards[0] && cards[0].photos[0] ? cards[0].photos[0] : null),
      contact: contactIn,
    })
    // THE BUILDING PAGES (Jon, 2026-11-11). body.cma 'rider' starts the deck with The Rider example
    // (comps, every floor plan, partner program, second option); 'blank' starts them empty for this
    // building; nothing leaves a plain proposal. Edited afterwards on the Sales tab.
    // 'lib:<id>' starts from a copy of that building in the projections library (lib/sales-library),
    // so the deck can be tuned for this owner without touching the library.
    let cmaPick = str(body?.cma)
    const libEntry = cmaPick.startsWith('lib:') ? await getBuilding(cmaPick.slice(4)) : null
    // The Rider example still works if its library entry was removed.
    if (!libEntry && cmaPick === 'lib:rider') cmaPick = 'rider'
    // WHO IT IS FOR (lib/sales-audience): one owner, buyers and agents, or a building's sales team.
    const audience: Audience = (AUDIENCES as any)[str(body?.audience)] ? (str(body?.audience) as Audience) : 'owner'
    ;(contentS as any).audience = audience
    if (cmaPick === 'rider' || cmaPick === 'blank' || libEntry) {
      // Only the unit types picked on the form (body.planIds); none picked = every floor plan.
      const pickPlans = Array.isArray(body?.planIds) ? (body.planIds as any[]).map(String) : []
      ;(contentS as any).cma = libEntry ? { ...structuredClone(libEntry.cma), plans: pickPlans.length ? libEntry.cma.plans.filter(p => pickPlans.includes(p.id)) : libEntry.cma.plans, libraryId: libEntry.id } : cmaPick === 'rider' ? riderTemplate() : blankCma(str(intake?.building) || scopeLabel, str(body?.market) || String(marketS || ''))
      ;(contentS as any).cma.sections = { ...(contentS as any).cma.sections, ...AUDIENCES[audience].sections }
      // Comparables picked on the new-deck form, from the library or typed in (body.extraComps).
      const extra = (Array.isArray(body?.extraComps) ? body.extraComps : []).filter((c: any) => c && String(c.name || '').trim() && Number(c.lo) > 0).slice(0, 20).map((c: any) => ({
        id: String(c.id || Math.random().toString(36).slice(2, 9)), name: String(c.name).slice(0, 80), market: String(c.market || '').slice(0, 60), basis: String(c.basis || '').slice(0, 60),
        lo: Number(c.lo) || 0, hi: Number(c.hi) || Number(c.lo) || 0, nightlyLo: Number(c.nightlyLo) || 0, nightlyHi: Number(c.nightlyHi) || 0, occLo: Number(c.occLo) || 0, occHi: Number(c.occHi) || 0,
      }))
      if (extra.length) (contentS as any).cma = attachComps((contentS as any).cma, extra)
      if (libEntry?.website) (contentS as any).magazine = { ...((contentS as any).magazine || {}), brandSource: libEntry.website }
      // A building package is one photograph-led cover: the Miami skyline when no photo was chosen.
      if ((cmaPick === 'rider' || libEntry) && !heroImageUrl && (contentS as any).hero) (contentS as any).hero.heroImage = libEntry?.photo || '/deck-img/miami-skyline.jpg'
      // THE REVAMP (Jon, 2026-11-17: "too long"). A package for a sales team or agents is about the
      // floor plans and the program; the Lighthouse tour and the owner-portal demo are for an owner
      // deciding who runs their home, so they start switched off here (Slides turns them back on).
      if (audience !== 'owner') (contentS as any).omit = Array.from(new Set([...(((contentS as any).omit || []) as string[]), 'lighthouse', 'guesty']))
      // The cover leads with the building, over its backdrop when it has one (lib/sales-cma buildingCover).
      if (audience !== 'owner' && (contentS as any).hero && (contentS as any).cma.building) (contentS as any).hero.title = (contentS as any).cma.building
      // A building package already carries the projections, so the close asks for a call (Jon, 2026-11-11).
      if ((contentS as any).close) (contentS as any).close.headline = 'Book a call to learn more'
    }
    // THE BUILDING'S OWN LOOK, read from its website on the new-deck form (components/SmartBuilding → body.brand):
    // the magazine opens in that theme, with the building's logo and lead picture.
    const br = body?.brand
    if (br && typeof br === 'object' && br.theme && typeof br.theme === 'object' && /^#[0-9a-f]{3,8}$/i.test(String(br.theme.navy || ''))) {
      ;(contentS as any).magazine = { ...((contentS as any).magazine || {}), style: 'custom', custom: br.theme, brandLogo: str(br.logo).slice(0, 500), brandImage: str(br.image).slice(0, 500), brandSource: str(br.source).slice(0, 300) }
      // THE SAME LOOK IN EVERY VIEW (Jon, 2026-11-18: "styles should pull font style, photos from their website for
      // design and colour themes for sales decks"): the slides take the building's colours and typefaces too, and
      // its pictures come in as backdrops (blurred and darkened, never the photograph: lib/sales-backdrop).
      ;(contentS as any).style = { ...((contentS as any).style || {}), ...slideStyleFromTheme(br.theme) }
      const gal = (Array.isArray(br.gallery) ? br.gallery : []).map((u: any) => String(u)).filter(isBackdropUrl).slice(0, 2)
      const cmaB: any = (contentS as any).cma
      if (gal.length && cmaB && !(Array.isArray(cmaB.gallery) && cmaB.gallery.length)) {
        cmaB.gallery = gal; cmaB.gallerySource = str(br.gallerySource).slice(0, 80)
        if ((contentS as any).hero && (!(contentS as any).hero.heroImage || (contentS as any).hero.heroImage === '/deck-img/miami-skyline.jpg') && !heroImageUrl) (contentS as any).hero.heroImage = gal[0]
      }
    }
    // OUR HOMES AGAINST THE MARKET (lib/sales-edge). Measured now so the deck arrives carrying it;
    // a market with no published benchmark, or where we do not win, simply has no rows.
    try {
      const ed: any = (contentS as any).edge
      const mk = str(body?.market) || String(marketS || '')
      const edge = mk ? await measureEdge({ market: mk, to: asOf }) : null
      if (ed && edge) {
        ed.rows = edge.rows; ed.benchLabel = edge.benchLabel; ed.window = edge.window
        ed.source = edge.source; ed.pro = edge.pro
      }
    } catch { /* the slide's own Measure button still works */ }
    // A PROSPECT'S DECK HAS NO LISTING OF OURS TO PHOTOGRAPH (2026-10-27 sales audit). Every
    // section photo is drawn from the listing pool, so a deck for a unit we do not run yet arrived
    // as fourteen slides of flat navy and cream — the About slide's photo half was a blank
    // gradient. Best-in-class decks are photograph-led, so the pool falls back to the homes we
    // run, best buildings first, and the cover takes the first of them until someone picks the
    // prospect's own photo with "Change cover photo".
    try {
      const cs: any = contentS
      if (!Array.isArray(cs.photoPool) || !cs.photoPool.length) {
        const pools = await buildingPhotoPools(3)
        const lead = ['17WEST', 'Elser', 'Arya', 'Botanica', 'Capri', 'Eden']
        const names = lead.filter(b => pools[b] && pools[b].length).concat(Object.keys(pools).filter(b => lead.indexOf(b) < 0))
        const pool: string[] = []
        for (let k = 0; k < 3; k++) for (const b of names) { const p = (pools[b] || [])[k]; if (p && pool.indexOf(p) < 0) pool.push(p) }
        // Guesty's first frames are sometimes amenity collages with words printed on them — the
        // one kind of picture a section photo must never be — so the pool is screened first.
        const clean = pool.length ? await withoutCollages(pool, pool.length) : []
        pool.splice(0, pool.length, ...clean)
        if (pool.length) {
          cs.photoPool = pool
          if (cs.hero && !cs.hero.heroImage) cs.hero.heroImage = pool[0]
        }
      }
    } catch { /* flat slides, and every photo slot still has its picker */ }
    // OUR PROPERTIES gets a picture per building, exactly as the onboarding deck does.
    try {
      const ex: any = (contentS as any).experience
      // THE LIVE PORTFOLIO (Jon, 2026-10-29): the tiles come from Lighthouse's own buildings; the
      // Garden and the Monroe keep their house tiles. Falls back to the house list if the pull fails.
      if (ex && Array.isArray(ex.items)) {
        const live = await portfolioProperties(ex.items).catch(() => [])
        const keepPics: Record<string, string> = {}; ex.items.forEach((it: any) => { if (it.b && it.pic) keepPics[it.b] = it.pic })
        if (live.length >= 4) ex.items = live.map(({ units, ...x }) => ({ ...x, pic: keepPics[x.b] || x.pic }))
        ex.items = fillPropertyPics(ex.items, await buildingPhotos())
      }
    } catch { /* blank tiles; the editor's Change chip still works */ }

    // A PROPOSAL FOR A BUILDING WE RUN ARRIVES CARRYING THAT BUILDING'S NUMBERS (2026-10-27).
    // The proof slide used to open empty with an instruction to go and press a button, which is a
    // slide nobody fills under time pressure. Revenue only and labelled by unit — see
    // lib/sales-proof for why that is structural rather than a setting.
    if (sIds.length) {
      try {
        const picked = await proofListings({ listingIds: sIds })
        if (picked.length) {
          const toP = asOf
          const d = new Date(toP + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 12)
          const fromP = d.toISOString().slice(0, 10)
          const { rows, totals } = await proofRows(picked, fromP, toP)
          const pf: any = (contentS as any).proof
          if (pf && rows.length) {
            pf.rows = rows; pf.totals = totals
            pf.window = proofMonth(fromP) + ' \u2013 ' + proofMonth(toP)
          }
        }
      } catch { /* the slide stays empty and the pull panel still works */ }
    }

    const codeS = makeCode()
    const titleS = str(body?.title) || (scopeLabel + ' \u2014 Management Proposal \u2014 ' + prettyDate(asOf))
    const { data: insS, error: errS } = await supabaseAdmin().from('owner_reports').insert({
      code: codeS, title: titleS, scope_label: scopeLabel, listing_ids: sIds,
      period_start: pStartS, period_end: pStartS, as_of: asOf,
      theme, status: 'draft', content: contentS, created_by: user.email || null,
    }).select('id, code').limit(1)
    if (errS) return NextResponse.json({ error: errS.message }, { status: 500 })
    return NextResponse.json({ ok: true, id: (insS || [])[0]?.id, code: codeS, aiUsed: false })
  }

  if (kind === 'onboarding') {
    // THE OWNER'S ONBOARDING FEEDS THE REPORT (Jon, 2026-12-29). Made from the onboarding page it says which owner
    // (ooCode); made here, the units say it, when exactly one onboarding has them all. Either way the maker needs
    // Owner onboarding access, because the report then carries what is on that page.
    let oo: OORecord | null = null
    const ooAccess = await getAccess().then(a => !!a.allowed && atLeast(a.levels['owner-onboarding'], 'edit')).catch(() => false)
    if (str(body?.ooCode)) {
      if (!ooAccess) return NextResponse.json({ error: 'You need Owner onboarding access to make a report from an onboarding.' }, { status: 403 })
      oo = await readRecord(str(body.ooCode))
      if (!oo || oo.archived) return NextResponse.json({ error: 'That onboarding is not active.' }, { status: 404 })
    }
    const askedIds = oo ? recordListings(oo) : listingIds
    const { listings, scopeLabel: autoLabel } = askedIds.length || buildings.length ? await resolveScope(askedIds, oo ? [] : buildings) : { listings: [], scopeLabel: '' }
    const ids0 = listings.map(l => l.id)
    // No listing in Guesty yet is fine from an onboarding: the report has the progress, and no listing slide.
    if (!ids0.length && !oo) return NextResponse.json({ error: 'Pick at least one unit to onboard.' }, { status: 400 })
    if (!oo && ooAccess) oo = await recordForListings(ids0).catch(() => null)
    const scopeLabel = scopeLabelIn || (oo ? homeWhere(oo).subject : '') || autoLabel || 'Your home'
    const db0 = supabaseAdmin()

    // The full rows — we need `raw` for the channel links, the description and the photos, which
    // are the three things this document is actually built to review.
    const { data: full } = await db0.from('guesty_listings')
      .select('id, title, nickname, building, unit, status, bedrooms, bathrooms, max_occupancy, amenities, pictures, raw')
      .in('id', ids0)
    const rows: any[] = (full || []) as any[]

    // NO SCORE AND NO AMENITY GRID (Jon, 2026-09-16: "clean up the amenity section — let's just
    // remove that for now. We can view it on Airbnb, and I can have one of my admins do it on
    // the backend"). Which means this branch no longer needs the reviews, the optimize score, or
    // the amenity diff it was computing — the owner's document is the photos, the links and
    // the copy, and the amenity work goes back to being an internal job on the unit page.
    // NO COLLAGES ON A DECORATIVE SLIDE, BUT THE LISTING SLIDE IS NOT DECORATION (Jon,
    // 2026-09-16, corrected 2026-09-18: "I know I said not collage, but I meant on slides — not
    // on the actual listing slide, the first-five-photo one"). Guesty's picture array mixes real
    // photographs with marketing collages the manager uploaded. Under a section headline a
    // collage lands as a four-up contact sheet, which is what we removed. On the listing review
    // slide it is simply photo three of their gallery, and hiding it there means reviewing a
    // listing the owner does not have.
    //
    // So the filtered list travels ALONGSIDE the pictures instead of replacing them: `pictures`
    // stays exactly as Guesty holds it and feeds the review strip and the picker, `clean` feeds
    // the auto-placement. It used to overwrite `pictures`, which is how one rule ended up
    // governing two things that wanted opposite answers.
    //
    // CHECK DEEPER THAN THE FIRST TEN. withoutCollages only decodes the first `limit` images and
    // passes the rest through unverified, which was fine when the deck used five photos per
    // listing and wrong now that the picker offers the whole set (Jon, 2026-09-17). Thirty
    // covers a typical Guesty listing end to end.
    const cleaned = await Promise.all(rows.map(async l => {
      const pictures = picUrls(l.pictures)
      return { ...l, pictures, clean: await withoutCollages(pictures, 30) }
    }))

    // AMENITIES ARE BACK, AS A SLIDE OF THEIR OWN (Jon, 2026-09-16: "add the listed amenities,
    // have a list of recommended amenities, also non-selected amenities… option to select and
    // push the changes to the actual listing"). They were pulled in the first pass because they
    // sat as a grid of chips under the listing copy and made that slide unreadable. The content
    // was never the problem; the placement was. The optimize score still supplies what is
    // missing and why — the owner sees the list and the work, never the grade.
    // EVERY AMENITY THE OWNER CAN PICK (Jon, 2026-09-17: "we need to be able to see all
    // selectable amenities and be able to scroll down"). Guesty does not publish its amenity
    // vocabulary on the open API, so the honest source is the portfolio itself: every distinct
    // amenity string in use across our own listings. Each one is a value Guesty has already
    // accepted on a PUT, so anything ticked here pushes back cleanly.
    const amenityCatalog: string[] = []
    try {
      const { data: allAm } = await db0.from('guesty_listings').select('amenities').limit(1000) // deliberate cap: one row per listing, ~290
      const seenAm = new Set<string>()
      for (const r of ((allAm || []) as any[])) {
        for (const a of (Array.isArray(r.amenities) ? r.amenities : [])) {
          const v = String(a == null ? '' : a).trim()
          if (!v || v.length > 60) continue
          const k = v.toLowerCase()
          if (seenAm.has(k)) continue
          seenAm.add(k); amenityCatalog.push(v)
        }
      }
      amenityCatalog.sort((x, y) => x.localeCompare(y))
    } catch { /* the recommended list still stands on its own */ }

    // Every review of these units, paged (was one unordered read capped at 1,000 — a building scope
    // averaged an arbitrary sample of its reviews).
    const revs = await pageRows<any>((a, b) => db0.from('guesty_reviews')
      .select('listing_id, rating, excluded_from_score').in('listing_id', ids0).order('id').range(a, b))
    if (revs.truncated) console.error('reports/generate: review read stopped early — unit averages may be off')
    const ratingsBy: Record<string, number[]> = {}
    for (const r of revs.rows) {
      if (r.excluded_from_score) continue
      // On one 0-5 scale: a Booking 9/10 is 4.5★, not 9 (audit 2026-10-26).
      const n = ratingToStars(Number(r.rating))
      if (n != null) (ratingsBy[String(r.listing_id)] = ratingsBy[String(r.listing_id)] || []).push(n)
    }

    const cards: ListingCard[] = cleaned.map(l => {
      const rl = ratingsBy[String(l.id)] || []
      const avg = rl.length ? Math.round((rl.reduce((a, b) => a + b, 0) / rl.length) * 10) / 10 : null
      let have: string[] = Array.isArray(l.amenities) ? l.amenities.map(String).filter(Boolean) : []
      let suggest: { name: string; reason: string }[] = []
      try {
        const sc = computeScore(l, { avgRating: avg, reviewCount: rl.length, isBeach: isBeachListing(l) })
        if (Array.isArray(sc.amenities?.have) && sc.amenities.have.length) have = sc.amenities.have.map(String)
        suggest = (sc.amenities?.suggestions || []).map((x: any) => ({ name: String(x.name), reason: String(x.reason || '') }))
      } catch { /* the listing's own amenity array still stands */ }
      return listingCardFrom(l, Array.from(new Set(have)).sort((a, b) => a.localeCompare(b)), suggest, (l as any).clean)
    }).sort((a, b) => a.name.localeCompare(b.name))

    // Facts about the unit itself. The onboarding WALK is the better source when one exists —
    // it is the only place that knows what is actually in the unit — so it wins over the listing.
    const first = rows[0] || {}
    const market = String(marketOf(first.nickname || first.title || '', first.building || '') || '')
    let unitLine = ''
    const unitFacts: KV[] = []
    try {
      const { data: walks } = await db0.from('onboarding_units')
        .select('name, details, status, owner_name, listing_id').in('listing_id', ids0).limit(5)
      const w: any = (walks || [])[0]
      if (w) {
        const { describeUnit } = await import('@/lib/onboarding')
        try { unitLine = String(describeUnit(w.details || {}) || '') } catch { unitLine = '' }
        if (w.status) unitFacts.push({ k: 'Inventory walk', v: String(w.status) })
      }
    } catch { /* no walk yet — fall back to the listing's own shape */ }
    if (!unitLine) {
      unitLine = [
        first.bedrooms != null ? `${first.bedrooms} BR` : null,
        first.bathrooms != null ? `${first.bathrooms} BA` : null,
        first.max_occupancy != null ? `sleeps ${first.max_occupancy}` : null,
      ].filter(Boolean).join(' \u00b7 ')
    }
    unitFacts.unshift({ k: 'Units in this onboarding', v: String(cards.length) })
    if (market) unitFacts.push({ k: 'Market', v: market })

    // The owner's own contact details, from the Guesty owner record that holds these units.
    // Whatever Guesty has is the starting point; the call is where it gets corrected.
    let ownerEmail = '', ownerPhone = '', ownerFullName = ''
    try {
      const { data: ow } = await db0.from('guesty_owners').select('full_name, email, phone, listing_ids').limit(1000) // deliberate cap: one row per owner, ~60
      const hit = ((ow || []) as any[]).find(o => (Array.isArray(o.listing_ids) ? o.listing_ids : []).some((x: any) => ids0.indexOf(String(x)) >= 0))
      if (hit) { ownerEmail = str(hit.email); ownerPhone = str(hit.phone); ownerFullName = str(hit.full_name) }
    } catch { /* the section renders empty and gets filled in on the call */ }

    // THE LINEN PACKAGE (Jon, 2026-09-30): three tiers for these units' beds, the picked one
    // highlighted. Null — so no slide — until the linen standard has prices. A failure here costs
    // the slide, never the deck.
    let linens: Awaited<ReturnType<typeof linenDeckFor>> = null
    try { linens = await linenDeckFor(db0, rows) } catch { linens = null }

    const tpl = await getOnboardingTemplate()
    // No team saved in settings yet: fall back to the live roster so the section is never empty
    // on the first run. Once Jon writes the cards once, the saved ones win.
    if (!tpl.team.length) {
      try {
        const staff = await getStaff()
        tpl.team = staff
          .filter((p: any) => p.field !== false && ['supervision', 'maintenance', 'ccs'].indexOf(String(p.dept || '')) >= 0)
          .filter((p: any) => !market || !p.area || String(p.area).toLowerCase() === market.toLowerCase())
          .slice(0, 6)
          .map((p: any) => ({ name: p.name, role: p.title || p.role || String(p.dept || ''), blurb: '', photo: null, market: p.area || '' }))
      } catch { /* the section renders with whatever the template has */ }
    }

    const pStart = etToday()
    const content = buildOnboardingContent(tpl, {
      scopeLabel,
      asOf,
      market,
      ownerName: str(body?.ownerName) || oo?.custom.ownerName || ownerFullName,
      ownerEmail,
      ownerPhone,
      goLive: str(body?.goLive),
      cards,
      unitLine,
      unitFacts,
      bedrooms: first.bedrooms != null ? Number(first.bedrooms) : null,
      heroImage: heroImageUrl || (cards[0] && cards[0].photos[0] ? cards[0].photos[0] : null),
      amenityCatalog,
      linens,
    })

    // OUR PROPERTIES (boss, 2026-09-24): a picture next to each building, from its own Guesty
    // photos. Fills blank pics only, so a template with uploaded pictures keeps them.
    try {
      const ex: any = (content as any).experience
      // THE LIVE PORTFOLIO (Jon, 2026-10-29): the tiles come from Lighthouse's own buildings; the
      // Garden and the Monroe keep their house tiles. Falls back to the house list if the pull fails.
      if (ex && Array.isArray(ex.items)) {
        const live = await portfolioProperties(ex.items).catch(() => [])
        const keepPics: Record<string, string> = {}; ex.items.forEach((it: any) => { if (it.b && it.pic) keepPics[it.b] = it.pic })
        if (live.length >= 4) ex.items = live.map(({ units, ...x }) => ({ ...x, pic: keepPics[x.b] || x.pic }))
        ex.items = fillPropertyPics(ex.items, await buildingPhotos())
      }
    } catch { /* blank tiles; the editor's Change chip still works */ }

    // WHERE THEY ARE UP TO: the onboarding's own progress, as a slide (lib/onboarding-progress).
    let content0: any = content
    if (oo) {
      try { content0 = applyProgress(content, await progressOf(oo)) } catch { /* the report's Update progress button reads it again */ }
      if (!cards.length) content0.omit = Array.from(new Set([...(content0.omit || []), 'listings']))
    }

    const code0 = makeCode()
    const title0 = scopeLabel + ' \u2014 Owner Onboarding \u2014 ' + prettyDate(asOf)
    const row0 = {
      code: code0, title: title0, scope_label: scopeLabel, listing_ids: ids0,
      period_start: pStart, period_end: pStart, as_of: asOf,
      theme, status: 'draft', content: content0, created_by: user.email || null,
    }
    const put0 = (r: any) => supabaseAdmin().from('owner_reports').insert(r).select('id, code').limit(1)
    let { data: ins0, error: err0 } = await put0(oo ? { ...row0, oo_code: oo.code } : row0)
    if (err0 && oo && notMigrated(err0.message)) ({ data: ins0, error: err0 } = await put0(row0))   // before migration 260
    if (err0) return NextResponse.json({ error: err0.message }, { status: 500 })
    return NextResponse.json({ ok: true, id: (ins0 || [])[0]?.id, code: code0, aiUsed: false })
  }

  if (kind === 'projection') {
    const { listings, scopeLabel: autoLabel } = await resolveScope(listingIds, buildings)
    const scopeLabel = scopeLabelIn || autoLabel
    const ids2 = listings.map(l => l.id)
    if (!ids2.length) return NextResponse.json({ error: 'No active listings in that scope.' }, { status: 400 })
    let proj: ReportContent['projection'] = null
    try { proj = await projectionSectionFor(ids2) } catch (e: any) {
      return NextResponse.json({ error: 'Projection build failed: ' + String(e?.message || e).slice(0, 200) }, { status: 500 })
    }
    if (!proj) return NextResponse.json({ error: 'No projection data for that scope yet — open Money → Projections first.' }, { status: 400 })
    const money0 = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
    const seasonLabel = proj.monthLabels[0] + ' – ' + proj.monthLabels[proj.monthLabels.length - 1]
    const pStart = etToday()
    const content: ReportContent = {
      meta: { scopeLabel, periodStart: pStart, periodEnd: pStart, asOf, activeListings: ids2.length, daysRemaining: 0, generatedAt: new Date().toISOString(), kind: 'projection', engine: REPORT_ENGINE },
      hero: {
        eyebrow: prettyDate(asOf).toUpperCase(),
        title: scopeLabel,
        headline: 'Projecting ' + money0(proj.total) + ' net to you across next season (' + seasonLabel + ').',
        preparedFor: 'Prepared for the owners of ' + scopeLabel,
        dateLabel: 'SEASON PROJECTION',
        heroImage: heroImageUrl || null,
      },
      snapshot: {
        headline: 'Next season at a glance.',
        subtitle: seasonLabel + '  ·  ' + ids2.length + ' active listing' + (ids2.length === 1 ? '' : 's') + '  ·  assumptions as of ' + prettyDate(asOf),
        cards: [
          { key: 'net', label: 'NET TO OWNER', value: money0(proj.total), sub: 'After the ' + proj.mgmtPct + '% management fee' },
          { key: 'nights', label: 'PROJECTED NIGHTS', value: String(proj.nights), sub: 'Across the season' },
          { key: 'permonth', label: 'AVG PER MONTH', value: money0(proj.total / Math.max(1, proj.monthLabels.length)), sub: 'Net owner revenue' },
          { key: 'basis', label: 'BASELINE', value: 'Last season', sub: 'Same months last year × market outlook' },
        ],
        ytd: null,
      },
      pacing: null, plan: null, statement: null,
      ahead: { headline: '', subtitle: '', months: [], strip: [] },
      voices: { headline: '', subtitle: '', quotes: [], themes: [] },
      projects: { headline: '', subtitle: '', weeks: [], tracking: [] },
      projection: proj,
      basis: { default: 'netota' },
      omit: ['pacing', 'plan', 'statement', 'ahead', 'voices', 'projects'],
    }
    const code2 = makeCode()
    const title2 = str(body?.title) || (scopeLabel + ' — Next Season Projection — ' + prettyDate(asOf))
    const { data: ins2, error: err2 } = await supabaseAdmin().from('owner_reports').insert({
      code: code2, title: title2, scope_label: scopeLabel, listing_ids: ids2,
      period_start: pStart, period_end: pStart, as_of: asOf,
      theme, status: 'draft', content, created_by: user.email || null,
    }).select('id, code').limit(1)
    if (err2) return NextResponse.json({ error: err2.message }, { status: 500 })
    return NextResponse.json({ ok: true, id: (ins2 || [])[0]?.id, code: code2, aiUsed: false })
  }

  // A selected statement whose month has not been swept into the ledger mirror would aggregate
  // to $0 without anything looking wrong. Refuse the generate rather than show an owner a
  // number that is silently missing its ledger.
  if (statementIds.length) {
    const { data: chk } = await supabaseAdmin()
      .from('guesty_owner_statements').select('period_month').in('id', statementIds)
    const wantMonths = Array.from(new Set(((chk || []) as any[]).map(s => String(s.period_month || '')).filter(Boolean)))
    const cov = await coverageFor(wantMonths)
    if (!cov.ready) {
      return NextResponse.json({
        error: 'Owner-ledger data is not synced for ' + cov.missing.join(', ') + '. Run the owner-statement sync, then generate.',
      }, { status: 409 })
    }
  }

  // ---- scope ----
  const scope = await resolveScope(listingIds, buildings)
  if (!scope.listings.length) return NextResponse.json({ error: 'no active listings matched the scope' }, { status: 400 })
  // ONE FROZEN DATASET (design audit, Jon approved 2026-12-16). Which units sit in the denominator
  // and which stays count is decided ONCE, here (lib/report-dataset): combined / FULL listings hand
  // their stays to their units instead of adding nights of their own, unlisted or long-stay-only
  // units with no stay leave available nights. Every figure below — the per-unit table, the
  // snapshot, the cover sentence — comes from this, and the per-unit table is stored with the
  // report so nothing is recomputed live afterwards.
  const toExcl = addDaysIso(periodEnd, 1)
  const ds = await reviewDataset(scope.listings, periodStart, toExcl, REPORT_ENGINE)
  const listings = ds.listings
  const ids = listings.map(l => l.id)
  const byId: Record<string, ReportListing> = {}
  for (const l of listings) byId[l.id] = l
  const units = listings.length
  const scopeLabel = str(body?.scopeLabel) || scope.scopeLabel

  // ---- period metrics ----
  // Every review generated from here on is computed under the current engine, and says so on
  // itself (meta.engine) so later recomputes on this report keep using it — see lib/owner-report.
  const calc: CalcOpts = { engine: REPORT_ENGINE, listings, combos: ds.combos }
  const resv = ds.resv
  // The headline numbers ARE the per-unit table's total (lib/report-by-building), so the cover,
  // the snapshot and the table cannot disagree. The whole-scope pass is kept only for its owner /
  // excluded-night footnote counts.
  const unitTable = unitTableFor(ds, periodStart, toExcl, periodEnd, REPORT_ENGINE)
  const period: MetricSet = metricSetFromFig(sumFig(unitTable.rows), metricsFor(resv, units, periodStart, toExcl, calc))
  const daysRemaining = asOf >= periodStart && asOf <= periodEnd ? Math.max(0, Math.round((Date.parse(periodEnd + 'T00:00:00Z') - Date.parse(asOf + 'T00:00:00Z')) / 86_400_000)) : 0

  // ---- ONE source of truth for the four headline numbers ----
  // ReportView renders the snapshot cards live from `snapshot.metrics` via basisTriple(), so the
  // strings we persist here — and the numbers we hand the copywriter — must come from the SAME
  // function on the SAME basis. Writing them from period.accomRevenue/adr/revpar (the legacy
  // after-channel-fee figures) is what put a $238 ADR in the hero sentence over a $280 card.
  const SNAP_PRIMARY: Basis = 'netota'
  const snapRaw = {
    accomNum: period.accomRevenue, accomGrossNum: period.accomGrossRevenue,
    cleaningNum: period.cleaningRevenue, feeNum: period.channelFees,
    occNights: period.occupiedNights, availNights: period.availableNights,
  }
  const shown = basisTriple(snapRaw, SNAP_PRIMARY)
  const shownGross = basisTriple(snapRaw, 'gross')

  // ---- everything the report reads, in ONE round of parallel pulls (2026-11-09 audit) ----
  // YTD, the months ahead, reviews, tasks, the pacing PDF, the statement section and the
  // bookings-since slide are independent of one another. They used to run one after the other —
  // seven-plus sequential database round-trips (and a PDF read) before the AI pass even started,
  // which is most of why "Generate" felt like thirty seconds.
  const reviewFrom = addDaysIso(periodStart, -14) // small lookback so a slow review week still fills the section
  const buckets = weekBuckets(periodStart, periodEnd)
  const periodLabel = prettyDate(periodStart) + ' - ' + prettyDate(periodEnd)
  // BOOKINGS SINCE THE LAST OWNER REPORT (Jon, 2026-11-03: "a slide before that … a big Bookings
  // since last owner report"). Since the last report on these units; 30 days back when there is none.
  const newBookingsFor = async (): Promise<ReportContent['newBookings']> => {
    try {
      const since = (await lastReportDate(ids, scopeLabel, asOf)) || new Date(Date.parse(asOf + 'T12:00:00Z') - 30 * 86400000).toISOString().slice(0, 10)
      const nm: Record<string, string> = {}
      for (const l of listings) nm[l.id] = l.unit || l.name
      return await bookingsSince(ids, since, asOf, nm)
    } catch { return null }
  }
  // THE MULTI-CALENDAR + BIG DATES (Jon, 2026-11-10) — the report month and the next two.
  const calendarSafe = async (): Promise<ReportContent['calendar']> => {
    try { return await calendarFor(listings, periodStart, asOf) } catch { return null }
  }
  // A YEAR APART (Jon, 2026-12-08) — the report month against the same month last year. Null, and
  // no slide, when these units had no stays then.
  const yoySafe = async (): Promise<ReportContent['yoy']> => {
    try { return await yoySection(listings, periodStart, asOf, calc, 'netota') } catch { return null }
  }
  // Per building, frozen with everything else (null for a single-building review).
  const splitSafe = async (withYoy: boolean) => {
    try { return await buildingSplitFor(listings, REPORT_ENGINE, asOf, periodStart, withYoy, ds.combos) } catch { return null }
  }
  const [ytd, mAhead, reviews, tasks, pacingSection, statementSection, newBookings, calendar, yoy, splitWithYoy] = await Promise.all([
    ytdStats(ids, asOf, units, calc),
    monthsAhead(ids, asOf, units, 6, calc), // [prev, current, +1..+5]
    pullReviews(ids, reviewFrom, asOf),
    pullTasks(ids, byId, periodStart, periodEnd),
    // PriceLabs pacing PDF (optional upload) + selected owner statements (from the mirror)
    pacingUrl ? parsePacing(pacingUrl, scopeLabel, periodLabel, { listingIds: ids, periodStart, periodEnd }) : Promise.resolve(null),
    statementIds.length ? buildStatementSection(statementIds, scopeLabel) : Promise.resolve(null),
    newBookingsFor(),
    calendarSafe(),
    yoySafe(),
    splitSafe(true),
  ])
  // The by-building YoY slide only exists alongside the YoY slide.
  const buildingSplit = splitWithYoy && !yoy ? { ...splitWithYoy, yoy: null } : splitWithYoy

  // ---- budgets (Performance vs Plan only if rows exist) ----
  // The section itself is built by planSectionFor() in lib/owner-report, shared with the per-slide
  // Refresh on a live report — see that function for why.
  const scopeBuildings: string[] = []
  for (const l of listings) if (scopeBuildings.indexOf(l.building) < 0) scopeBuildings.push(l.building)
  const plan = await planSectionFor(ids, scopeBuildings, asOf, units, mAhead, calc)

  // OWNER STAYS, SAID OUT LOUD (engine 2, Jon approved 2026-11-09). No-rate owner and
  // friends-and-family nights are out of both occupied and available nights, so ADR is the paid
  // rate and occupancy is the share of sellable nights. The report states how many were removed.
  const ownerNights = period.excludedNights || 0
  const ownerNightsNote = ownerNights > 0
    ? ownerNights + ' owner-stay night' + (ownerNights === 1 ? '' : 's') + ' excluded'
    : ''

  // ---- AI narrative pass (single call; template fallback) ----
  const goodReviews = reviews.filter(r => (r.rating == null || r.rating >= 4.2) && r.content && r.content.length > 15).slice(0, 30)
  const reviewLines = goodReviews.map((r, i) => {
    const l = r.listing_id ? byId[r.listing_id] : undefined
    const unit = l ? (l.unit || l.name) : ''
    const br = l && l.bedrooms != null ? l.bedrooms + 'BR' : ''
    return i + ' | ' + (r.guest_name || 'Guest') + ' | Unit ' + unit + ' | ' + br + ' | rating ' + (r.rating == null ? '?' : r.rating) + ' | ' + r.content.slice(0, 260)
  }).join('\n')
  const taskLines = tasks.completed.slice(0, 120).map(t => t.date + ' | Unit ' + t.unit + ' | ' + t.name + (t.department ? ' [' + t.department + ']' : '')).join('\n')
  const openLines = tasks.open.slice(0, 30).map(t => t.date + ' | Unit ' + t.unit + ' | ' + t.name).join('\n')

  const factBlock = [
    'Property: ' + scopeLabel,
    'Period: ' + prettyDate(periodStart) + ' to ' + prettyDate(periodEnd) + ', as of ' + prettyDate(asOf) + (daysRemaining ? ' (' + daysRemaining + ' days remaining)' : ''),
    'Active listings: ' + units,
    'Accommodation revenue (' + BASIS_LABEL[SNAP_PRIMARY] + '): ' + fmtK(shown.revenue)
      + ' | Gross (incl cleaning + channel fees): ' + fmtK(shownGross.revenue),
    'Occupancy: ' + period.occupancyPct + '% | ADR: $' + shown.adr + ' (gross $' + shownGross.adr + ')'
      + ' | RevPAR: $' + shown.revpar + ' (gross $' + shownGross.revpar + ')',
    'USE ONLY THESE FIGURES. Any dollar or percent you write must match one of them exactly.',
    'Months ahead (OTB occupancy): ' + mAhead.map(m => m.short + ' ' + m.m.occupancyPct + '%').join(', '),
    ownerNightsNote ? 'Note: ' + ownerNightsNote + ' from both occupied and available nights — the owner\'s own use is neither sold nor for sale. Do not describe these as discounted or unsold nights.' : '',
  ].filter(Boolean).join('\n')

  const sys = 'You write owner-report copy for Stay Hospitality, a Florida short-term-rental operator. Voice: data-forward, confident, zero fluff, short declarative sentences. Never admit fault or liability, never mention pests/bed bugs/security incidents, never disparage a guest. Output STRICT JSON only, no markdown.'
  const prompt = 'FACTS:\n' + factBlock
    + '\n\nRECENT GUEST REVIEWS (index | guest | unit | BR | rating | text):\n' + (reviewLines || '(none)')
    + '\n\nCOMPLETED WORK (date | unit | task):\n' + (taskLines || '(none)')
    + '\n\nOPEN ITEMS (date | unit | task):\n' + (openLines || '(none)')
    + '\n\nWEEK BUCKETS: ' + buckets.map(b => b.label).join(' ; ')
    + '\n\n' + paceGuidance()
    + '\n\nReturn JSON with exactly these keys:\n'
    + '{"heroHeadline": one punchy sentence on the period, '
    + '"snapshotHeadline": one short sentence, '
    + '"aheadHeadline": one short sentence on pickup/pacing, '
    + '"aheadNotes": {"current": 1-2 sentences on the current month, "next": 1-2 sentences on next month, "third": 1-2 sentences on the month after next (only used when included)}, '
    + '"quotes": [up to 4 objects {"i": review index number, "text": lightly trimmed quote max 220 chars}] pick the most specific, credible, positive quotes across DIFFERENT units, '
    + '"themes": [2-3 objects {"title": short theme name like "Communication - a highlight", "body": 1 sentence on what guests are saying, "action": 1 sentence on what we are doing}], '
    + '"projectWeeks": [one object per week bucket {"label": the bucket label EXACTLY as given, "groups": [{"category": UPPERCASE grouping like "DEEP CLEAN + PM" or "REPAIRS + MAINTENANCE" or "COMMON AREAS", "items": [concise task lines, merge duplicates, max 6 per group]}]}] -- EXCLUDE routine departure/turnover cleans and unit strips (linen/trash walkthroughs); ALWAYS include Maintenance-department work (HVAC, plumbing, electrical, appliance, preventive maintenance); include repairs, maintenance, installs & replacements, deliveries, deep cleans, inspections and real projects an owner cares about, '
    + '"tracking": [up to 3 objects {"title": short item title, "body": 1 sentence status} from open items worth telling an owner about], '
    + '"planNotes": {optional, one entry PER BUDGET MONTH keyed by the month name in UPPERCASE (e.g. "MAY", "JUNE", "JULY"), value = one short sentence about THAT month only}}'

  const aiText = await anthropic({
    model: await modelFor('reports'), max_tokens: 3000,
    system: sys,
    messages: [{ role: 'user', content: prompt }],
  })
  const ai = parseJson(aiText) || {}

  // ---- assemble content ----
  const quotes: { text: string; guest: string; unit: string; br: string }[] = []
  const aiQuotes: any[] = Array.isArray(ai.quotes) ? ai.quotes : []
  for (const q of aiQuotes.slice(0, 4)) {
    const src = goodReviews[Number(q?.i)]
    if (!src) continue
    const l = src.listing_id ? byId[src.listing_id] : undefined
    quotes.push({
      text: str(q?.text || src.content).slice(0, 240),
      guest: (src.guest_name || 'Guest').toUpperCase(),
      unit: l ? 'Unit ' + (l.unit || l.name) : '',
      br: l && l.bedrooms != null ? l.bedrooms + 'BR' : '',
    })
  }
  if (!quotes.length) {
    for (const src of goodReviews.slice(0, 4)) {
      const l = src.listing_id ? byId[src.listing_id] : undefined
      quotes.push({ text: src.content.slice(0, 240), guest: (src.guest_name || 'Guest').toUpperCase(), unit: l ? 'Unit ' + (l.unit || l.name) : '', br: l && l.bedrooms != null ? l.bedrooms + 'BR' : '' })
    }
  }

  // Routine turn work (departure/turnover cleans, unit strips, linen/trash walkthroughs) does not belong on an owner report.
  const isRoutineTurn = (s: string | null | undefined) => /(departure|turnover|\bturn\b|strip|walk\s?through|walkthrough|linen|\btrash\b)/i.test(s || '')
  const weeks: { label: string; groups: { category: string; items: string[] }[] }[] = []
  const aiWeeks: any[] = Array.isArray(ai.projectWeeks) ? ai.projectWeeks : []
  for (const b of buckets) {
    const match = aiWeeks.find((w: any) => str(w?.label).trim() === b.label)
    if (match && Array.isArray(match.groups) && match.groups.length) {
      weeks.push({
        label: b.label,
        groups: match.groups.slice(0, 5).map((g: any) => ({
          category: str(g?.category).toUpperCase().slice(0, 40) || 'WORK COMPLETED',
          items: (Array.isArray(g?.items) ? g.items : []).map((x: any) => str(x).slice(0, 140)).filter(Boolean).filter((x: string) => !isRoutineTurn(x)).slice(0, 6),
        })).filter((g: any) => g.items.length && !isRoutineTurn(g.category)),
      })
    } else {
      const inWeek = tasks.completed.filter(t => t.date >= b.start && t.date <= b.endIncl && !isRoutineTurn(t.department) && !isRoutineTurn(t.name))
      const byDept: Record<string, string[]> = {}
      for (const t of inWeek.slice(0, 24)) {
        const k = (t.department || 'work completed').toUpperCase()
        ;(byDept[k] = byDept[k] || []).push(('Unit ' + t.unit + ' — ' + t.name).slice(0, 140))
      }
      weeks.push({ label: b.label, groups: Object.keys(byDept).map(k => ({ category: k, items: byDept[k].slice(0, 6) })) })
    }
  }

  // Maintenance backstop: an owner report must surface real Maintenance-department work. If a week has no
  // maintenance/repairs group at all (the AI dropped it), inject the completed maintenance tasks for that week.
  // Only fires when maintenance is entirely absent, so it never duplicates work the AI already grouped. Routine
  // turns (departure/turnover cleans, strips) stay excluded.
  for (let wi = 0; wi < weeks.length && wi < buckets.length; wi++) {
    if (weeks[wi].groups.some(g => /maint|repair|hvac|plumb/i.test(g.category))) continue
    const b = buckets[wi]
    const maint = tasks.completed.filter(t => t.date >= b.start && t.date <= b.endIncl && /maint/i.test(t.department || '') && !isRoutineTurn(t.name) && !isRoutineTurn(t.department))
    if (!maint.length) continue
    const seen = new Set<string>()
    for (const g of weeks[wi].groups) for (const it of g.items) seen.add(it.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
    const fresh: string[] = []
    for (const t of maint) { const line = ('Unit ' + t.unit + ' — ' + t.name).slice(0, 140); const k = line.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); if (!seen.has(k)) { seen.add(k); fresh.push(line) } }
    if (fresh.length) weeks[wi].groups.push({ category: 'MAINTENANCE', items: fresh.slice(0, 8) })
  }

  const themes: { title: string; body: string; action: string }[] = (Array.isArray(ai.themes) ? ai.themes : []).slice(0, 3).map((t: any) => ({
    title: str(t?.title).slice(0, 80), body: str(t?.body).slice(0, 200), action: str(t?.action).slice(0, 200),
  })).filter((t: any) => t.title)

  const tracking: { title: string; body: string }[] = (Array.isArray(ai.tracking) ? ai.tracking : []).slice(0, 3).map((t: any) => ({
    title: str(t?.title).slice(0, 80), body: str(t?.body).slice(0, 200),
  })).filter((t: any) => t.title)

  if (plan && ai.planNotes && typeof ai.planNotes === 'object' && !Array.isArray(ai.planNotes)) {
    for (let i = 0; i < plan.months.length; i++) {
      // Keep the on-the-books note on the PACING card; the AI can't see it's a forward month and may
      // mislabel it as closed actuals, so it only annotates closed / in-month cards.
      if (plan.months[i].status === 'PACING') continue
      const note = ai.planNotes[plan.months[i].label]
      if (note) plan.months[i].note = str(note).slice(0, 200)
    }
  }

  const cur = mAhead[1]; const nxt = mAhead[2]
  // Once we're past the 19th of the current month, look one further month ahead (3rd card).
  const asOfDay = Number(String(asOf).slice(8, 10)) || 1
  const nxt2 = asOfDay > 19 ? mAhead[3] : null

  // Month-by-month breakdown (powers the "view by month" toggle). Reuses the period reservations; each
  // calendar month in the period gets its own metrics. Only surfaced when the period spans 2+ months.
  const byMonth: {
    label: string; monthIso: string; revenue: string; grossRevenue: string
    occPct: number; adr: string; grossAdr: string; revpar: string
    accomNum: number; accomGrossNum: number; cleaningNum: number; feeNum: number
    occNights: number; availNights: number
  }[] = []
  {
    const nextMonthIso = (iso: string) => { const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)); return (m >= 12 ? (y + 1) + '-01' : y + '-' + String(m + 1).padStart(2, '0')) + '-01' }
    let mIso = periodStart.slice(0, 7) + '-01'
    let guard = 0
    while (mIso <= periodEnd && guard++ < 36) {
      const mNext = nextMonthIso(mIso)
      const mFrom = mIso < periodStart ? periodStart : mIso
      const mToExcl = mNext > toExcl ? toExcl : mNext
      const mm = metricsFor(resv, units, mFrom, mToExcl, calc)
      const label = new Date(mIso.slice(0, 7) + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).toUpperCase()
      byMonth.push({
        label, monthIso: mIso,
        revenue: fmtK(mm.accomRevenue), grossRevenue: fmtK(mm.grossRevenue),
        occPct: mm.occupancyPct, adr: '$' + mm.adr, grossAdr: '$' + mm.grossAdr, revpar: '$' + mm.revpar,
        // Raw components so the monthly cards render in the selected basis rather than staying
        // frozen to legacy Net while the snapshot above shows Net + channel fees.
        accomNum: mm.accomRevenue, accomGrossNum: mm.accomGrossRevenue, cleaningNum: mm.cleaningRevenue,
        feeNum: mm.channelFees, occNights: mm.occupiedNights, availNights: mm.availableNights,
      })
      mIso = mNext
    }
  }

  // Raw basis components for an on-the-books month, so the MONTHS AHEAD cards follow the
  // basis picker instead of always reporting legacy Net.
  const aheadRaw = (m: MetricSet) => ({
    accomNum: m.accomRevenue, accomGrossNum: m.accomGrossRevenue, cleaningNum: m.cleaningRevenue,
    feeNum: m.channelFees, occNights: m.occupiedNights, availNights: m.availableNights,
  })

  // NO PROJECTION ON THE OWNER REVIEW (Jon, 2026-09-08: "the projection part in the owner report
  // is terrible. remove that please"). This used to run projectionSectionFor(ids) on every review
  // and freeze a month-by-unit forecast grid into a report about what already happened. Owners
  // could not tell the modelled column from the settled one. The season projection report
  // (kind 'projection') still builds it — that report says PROJECTION on its face.
  const projection: ReportContent['projection'] = null

  const content: ReportContent = {
    meta: {
      scopeLabel, periodStart, periodEnd, asOf,
      activeListings: units, daysRemaining, generatedAt: new Date().toISOString(),
      engine: REPORT_ENGINE,
    },
    hero: {
      eyebrow: prettyDate(asOf).toUpperCase(),
      title: scopeLabel,
      headline: str(ai.heroHeadline) || (period.occupancyPct + '% on the books with ' + fmtK(shown.revenue) + ' in accommodation revenue.'),
      preparedFor: 'Prepared for the owners of ' + scopeLabel,
      dateLabel: 'OWNER REVIEW',
      heroImage: heroImageUrl || null,
    },
    snapshot: {
      headline: str(ai.snapshotHeadline) || 'Where the period stands today.',
      subtitle: 'On-the-books as of ' + prettyDate(asOf) + '  ·  ' + units + ' active listing' + (units === 1 ? '' : 's') + (daysRemaining ? '  ·  ' + daysRemaining + ' day' + (daysRemaining === 1 ? '' : 's') + ' remaining' : '') + (ownerNightsNote ? '  ·  ' + ownerNightsNote : ''),
      cards: [
        { key: 'revenue', label: 'REVENUE', value: fmtK(shown.revenue), sub: BASIS_NOTE[SNAP_PRIMARY] + ' · Gross (incl. cleaning + channel fees): ' + fmtK(shownGross.revenue), gross: fmtK(shownGross.revenue) },
        { key: 'occupancy', label: 'OCCUPANCY', value: period.occupancyPct + '%', sub: 'Occupied ÷ sellable nights' },
        { key: 'adr', label: 'ADR', value: '$' + shown.adr, sub: 'Accommodation ÷ occupied nights · Gross ADR: $' + shownGross.adr, gross: '$' + shownGross.adr },
        { key: 'revpar', label: 'REVPAR', value: '$' + shown.revpar, sub: 'Accommodation ÷ available nights · Gross RevPAR: $' + shownGross.revpar, gross: '$' + shownGross.revpar },
      ],
      ytd: ytd.reservations > 0 ? {
        // "stays", not "booked": the count is reservations that have STAYED this year to date, not
        // bookings made this year (future stays booked this year are not in it).
        text: ytd.reservations + ' reservation' + (ytd.reservations === 1 ? '' : 's') + ' stayed year to date, averaging ' + ytd.avgStay + ' nights and booked ' + ytd.avgWindow + ' days ahead.',
        stats: [
          { value: ytd.occupancyPct + '%', label: 'OCCUPANCY' },
          { value: ytd.avgStay + ' d', label: 'AVG STAY' },
          { value: ytd.avgWindow + ' d', label: 'BOOK WINDOW' },
        ],
      } : null,
      metrics: { accomNum: period.accomRevenue, accomGrossNum: period.accomGrossRevenue, cleaningNum: period.cleaningRevenue, feeNum: period.channelFees, occNights: period.occupiedNights, availNights: period.availableNights, reservations: period.reservations, units, occPct: period.occupancyPct },
    },
    pacing: pacingSection,
    plan,
    statement: statementSection,
    ahead: {
      headline: str(ai.aheadHeadline) || 'On-the-books by stay month.',
      subtitle: 'On-the-books occupancy by stay month, as of ' + prettyDate(asOf),
      months: [
        cur ? { label: cur.label.toUpperCase(), status: paceStatus(cur.m.occupancyPct, true), occPct: cur.m.occupancyPct, adr: '$' + cur.m.adr, revpar: '$' + cur.m.revpar, note: str(ai.aheadNotes?.current).slice(0, 260), ...aheadRaw(cur.m) } : null,
        nxt ? { label: nxt.label.toUpperCase(), status: paceStatus(nxt.m.occupancyPct, false, 1), occPct: nxt.m.occupancyPct, adr: '$' + nxt.m.adr, revpar: '$' + nxt.m.revpar, note: str(ai.aheadNotes?.next).slice(0, 260), ...aheadRaw(nxt.m) } : null,
        nxt2 ? { label: nxt2.label.toUpperCase(), status: paceStatus(nxt2.m.occupancyPct, false, 2), occPct: nxt2.m.occupancyPct, adr: '$' + nxt2.m.adr, revpar: '$' + nxt2.m.revpar, note: str(ai.aheadNotes?.third).slice(0, 260), ...aheadRaw(nxt2.m) } : null,
      ].filter(Boolean) as any,
      // THE STRIP CARRIES ITS OWN NUMBERS (fixed 2026-09-22). It used to be {month, occPct} and
      // nothing else, while `months` above held rate and revenue for only the current month and
      // the two after it. The deck draws six columns off the strip, so four of them had a bar and
      // an occupancy and no way to answer "what rate are those bookings at?" — even though
      // monthsAhead() had already computed the full MetricSet for every month in the horizon and
      // we were throwing it away. Jon, 2026-09-22: "there is a booking so we shoild see the actual
      // gorss adr right". Right.
      strip: mAhead.map(m => ({
        month: m.short, label: m.label, iso: m.iso,
        occPct: m.m.occupancyPct,
        adr: '$' + m.m.adr, revpar: '$' + m.m.revpar,
        grossAdr: '$' + m.m.grossAdr, grossRevpar: '$' + m.m.grossRevpar,
        reservations: m.m.reservations,
        ...aheadRaw(m.m),
        mix: m.mix || null,
      })),
    },
    newBookings,
    calendar,
    yoy,
    // OWNER NOTES SLIDES from the builder (lib/report-notes): plain text, trimmed and capped here;
    // absent when none were written, so the deck draws nothing.
    ...(cleanNoteSlides(body?.noteSlides).length ? { noteSlides: cleanNoteSlides(body?.noteSlides), noteSlidesAt: new Date().toISOString() } : {}),
    // THE FROZEN FIGURES (2026-12-16): the per-unit table and the per-building parts, as of `asOf`.
    // /r/[code] reads these instead of recomputing, so every slide shows the same dataset.
    unitTable: { ...unitTable, asOf, engine: REPORT_ENGINE },
    buildingSplit,
    bigDates: {
      headline: 'The dates that matter, and how they are selling.',
      subtitle: 'Holidays and Miami event weekends in this report month and the next two — booked occupancy and rate on each.',
    },
    voices: {
      headline: "What guests said — and what we're addressing.",
      subtitle: 'Highlights from recent reviews  ·  Plus the themes we’re acting on',
      quotes, themes,
    },
    projects: {
      headline: 'Recent work at ' + scopeLabel + '.',
      subtitle: 'Completed work by reporting period  ·  plus open items we’re tracking',
      weeks, tracking,
    },
    projection,
    byMonth: byMonth.length >= 2 ? byMonth : undefined,
    // Default revenue basis: big number = accommodation before channel fees (matches PriceLabs),
    // with Gross written beneath on the snapshot. Editable per section in the report UI.
    basis: { default: 'netota', snapshotPrimary: 'netota', snapshotSecondary: 'gross', snaps: 'netota', byListing: 'netota', byMonth: 'netota', ahead: 'netota' },
    omit: [],
  }

  const code = makeCode()
  const db = supabaseAdmin()
  const title = str(body?.title) || (scopeLabel + ' — Owner Review — ' + prettyDate(asOf))
  const { data: ins, error } = await db.from('owner_reports').insert({
    code, title, scope_label: scopeLabel, listing_ids: ids,
    period_start: periodStart, period_end: periodEnd, as_of: asOf,
    theme, status: 'draft', content, created_by: user.email || null,
  }).select('id, code').limit(1)
  if (error) return NextResponse.json({ error: error.message + ' (run supabase/migrations/011_owner_reports.sql first?)' }, { status: 500 })
  return NextResponse.json({ ok: true, id: (ins || [])[0]?.id, code, aiUsed: !!aiText })
}
