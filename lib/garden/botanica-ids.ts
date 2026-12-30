// Every Guesty listing that is Botanica's (lib/garden/botanica-rule isBotanicaListing), active or not, so a report can
// apply Botanica's rules to its stays. Throws when the read fails: without the list a report would quietly leave
// Botanica's cleaning fee out of ADR.
import { supabaseAdmin } from '../supabase-admin'
import { isBotanicaListing } from './botanica-rule'

export async function botanicaIds(): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin().from('guesty_listings').select('id,nickname,title,building')
    .or('building.ilike.%botanica%,nickname.ilike.%botanica%,title.ilike.%botanica%').limit(1000)
  if (error) throw new Error('Botanica listings did not load: ' + error.message)
  return new Set(((data || []) as any[]).filter(isBotanicaListing).map(l => String(l.id)))
}
