// SUPPLIES ADMIN API (Jon 2026-12-15; Ivy spec v2). Admin only. Kit rules, property → hub + supply type, par per hub,
// per-unit overrides. Every write is logged in supply_change_log (lib/supplies.ts). Nothing here orders or messages.
//   GET                 config + buildings (with their unit count and setting) + unmapped units
//   GET ?hub=<id>       one hub's shelf: last count, drawn since, expected, par
//   GET ?report=buildings&days=28   per building: checkouts by unit type, what they used, what it cost
//   POST { action: 'rule' | 'delete_rule' | 'property' | 'par' | 'override' | 'item' | 'profile' | 'loss_buffer', ... }
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { isVendorManaged, loadSupplyConfig, loadUnits, hubShelf, saveRule, deleteRule, saveProperty, savePar, saveOverride, saveItem, saveProfile, buildingReport, loadLossBuffer, saveLossBuffer } from '@/lib/supplies'
import { settingFor, unitTypeOf, SLUG_RE } from '@/lib/supplies-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const g = await requireAdmin('admin')
  if (!g.ok) return g.res
  try {
    if (req.nextUrl.searchParams.get('report') === 'buildings') {
      const r = await buildingReport(Number(req.nextUrl.searchParams.get('days') || 28))
      return NextResponse.json({ ok: true, ...r })
    }
    const cfg = await loadSupplyConfig()
    const hub = String(req.nextUrl.searchParams.get('hub') || '')
    if (hub) {
      if (!SLUG_RE.test(hub)) return NextResponse.json({ ok: false, error: 'bad hub' }, { status: 400 })
      const s = await hubShelf(hub, cfg)
      if (!s.hub) return NextResponse.json({ ok: false, error: 'unknown hub' }, { status: 404 })
      return NextResponse.json({ ok: true, hub: s.hub, lines: s.lines.map(l => ({ ...l, item: { id: l.item.id, name: l.item.name, category: l.item.category, pack_label: l.item.pack_label, units_per_pack: l.item.units_per_pack } })), unmappedCleans: s.unmapped.length, truncated: s.truncated })
    }
    const units = await loadUnits()
    const buildings: Record<string, { building: string; units: number; types: Record<string, number>; setting: any }> = {}
    const unmapped: { listingId: string; label: string; building: string | null }[] = []
    for (const u of units) {
      const b = u.building || '(no building)'
      if (!buildings[b]) buildings[b] = { building: b, units: 0, types: { studio: 0, '1br': 0, '2br': 0, '3br': 0 }, setting: cfg.settings.find(s => s.building && s.building.toLowerCase() === b.toLowerCase()) || null }
      buildings[b].units++
      buildings[b].types[unitTypeOf(u.bedrooms)]++
      if (!settingFor(u, cfg.settings) && !isVendorManaged(u.building, u.label)) unmapped.push({ listingId: u.listingId, label: u.label || u.listingId, building: u.building })
    }
    const unitOverrides = cfg.settings.filter(s => s.listing_id).map(s => ({ ...s, label: units.find(u => u.listingId === s.listing_id)?.label || s.listing_id }))
    return NextResponse.json({
      ok: true, bufferPct: await loadLossBuffer(), items: cfg.items, hubs: cfg.hubs, profiles: cfg.profiles, rules: cfg.rules, overrides: cfg.overrides, words: cfg.words,
      buildings: Object.values(buildings).sort((a, b) => a.building.localeCompare(b.building)), unitSettings: unitOverrides,
      unmapped: unmapped.sort((a, b) => a.label.localeCompare(b.label)),
    })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: 'Supplies are not set up yet.' }, { status: 503 })
  }
}

export async function POST(req: NextRequest) {
  const g = await requireAdmin('admin')
  if (!g.ok) return g.res
  const body = await req.json().catch(() => ({} as any))
  const actor = g.access.email || 'admin'
  const a = String(body?.action || '')
  const r = a === 'rule' ? await saveRule(actor, body)
    : a === 'delete_rule' ? await deleteRule(actor, String(body?.id || ''))
    : a === 'property' ? await saveProperty(actor, body)
    : a === 'par' ? await savePar(actor, body)
    : a === 'override' ? await saveOverride(actor, body)
    : a === 'item' ? await saveItem(actor, body)
    : a === 'profile' ? await saveProfile(actor, body)
    : a === 'loss_buffer' ? await saveLossBuffer(actor, body)
    : { ok: false, error: 'unknown action' }
  return NextResponse.json(r, { status: r.ok ? 200 : 400 })
}
