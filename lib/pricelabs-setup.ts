// PRICELABS SET UP, MARKED BY A PERSON (Jon, 2026-12-16: "before live, we get pricing setup in pricelabs").
// PriceLabs has no API in Lighthouse, so the launch check is a mark someone sets on /photos/import once the unit's
// pricing is built in PriceLabs. Stored in app_settings 'pricelabs_setup' as { ids: { [listingId]: { by, at } } }.
import 'server-only'
import { getSettingFresh, setSetting } from '@/lib/app-settings'

export const PRICELABS_KEY = 'pricelabs_setup'
export type PriceLabsMark = { by: string; at: string }
type Store = { ids: Record<string, PriceLabsMark> }

async function store(): Promise<Store> {
  const v = await getSettingFresh<any>(PRICELABS_KEY, { ids: {} })
  return { ids: v && typeof v.ids === 'object' && v.ids ? v.ids : {} }
}

export async function priceLabsMarks(): Promise<Record<string, PriceLabsMark>> { return (await store()).ids }

export async function priceLabsMark(listingId: string): Promise<PriceLabsMark | null> {
  return (await store()).ids[listingId] || null
}

export async function setPriceLabsMark(listingId: string, done: boolean, by: string): Promise<{ ok: boolean; error?: string }> {
  if (!/^[0-9a-f]{24}$/i.test(listingId)) return { ok: false, error: 'bad listing id' }
  const s = await store()
  if (done) s.ids[listingId] = { by, at: new Date().toISOString() }
  else delete s.ids[listingId]
  return setSetting(PRICELABS_KEY, s, by || 'pricelabs-setup')
}
