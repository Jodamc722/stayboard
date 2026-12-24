// Which Cloudbeds reservation holds each channel code (Adam 12-24). Botanica's Guesty listings are inactive, so a
// cancellation made in Cloudbeds or at the channel no longer syncs into Guesty: Guesty can still say "confirmed"
// for a stay Cloudbeds holds only as canceled. That is not a missing reservation and must never be re-ported;
// it is labelled "check the channel" instead. Pure, so it can be tested.

export const CHECK_CHANNEL = 'Cloudbeds has this booking canceled while Guesty still shows it confirmed (Guesty no longer syncs Botanica cancellations): check the channel; do not re-port'

/** live: code -> a non-canceled Cloudbeds id. canceled: code -> a canceled id, only where no live row has that code. */
export function cbByCode(rows: { id: string; status: string; code: string }[], key: (c: string) => string = c => c) {
  const live: Record<string, string> = {}, canceled: Record<string, string> = {}
  for (const r of rows) {
    const k = key(String(r.code || '')); if (!k) continue
    if (/cancel/i.test(String(r.status || ''))) { if (!canceled[k]) canceled[k] = String(r.id) } else live[k] = String(r.id)
  }
  for (const k of Object.keys(live)) delete canceled[k]
  return { live, canceled }
}
