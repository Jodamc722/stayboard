// SAFE CUSTOM-FIELD WRITES.
//
// THE BUG THIS EXISTS TO PREVENT — learned the hard way on 2026-07-31:
// Guesty's `PUT /reservations/{id}` with `{ customFields: [...] }` REPLACES the reservation's
// entire custom-field array. It does NOT merge. Sending one field therefore DELETES every other
// custom field on that booking. We proved it: writing the "email sent" flag and a note to Elser
// 4604 silently wiped that reservation's Elser Confirmation Number, while an untouched Elser
// booking still had its own.
//
// So every write goes through here. We READ the reservation back from Guesty first — not from our
// local mirror, which can be minutes stale or missing fields — merge our changes into whatever is
// actually there, and PUT the complete array back.
//
// If the read fails we DO NOT WRITE. A write built on a guess about what else is on the booking is
// exactly the thing that destroyed data the first time. Failing to record a note is recoverable;
// erasing a field nobody notices for a month is not.
import { guestyFetch, isRateLimited } from './guesty-retry'

const BASE = process.env.GUESTY_BASE_URL || 'https://open-api.guesty.com/v1'

/** Custom-field entries come back with fieldId as a string OR as a populated `{_id}` object. */
export function fieldIdOf(c: any): string | null {
  return (c?.fieldId?._id) || (typeof c?.fieldId === 'string' ? c.fieldId : null) || c?._id || null
}

/** `append` adds a line under the field's LIVE value (read in the same call) instead of replacing it;
 *  a line already present is not stacked twice. */
export type CustomFieldWrite = { fieldId: string; value?: any; append?: string }

export type WriteResult = {
  ok: boolean
  /** The full merged array as sent to Guesty — mirror this locally on success. */
  fields?: any[]
  note?: string
  /** Guesty asked us to slow down. Nothing was written, and pressing again is safe. */
  rateLimited?: boolean
}

/**
 * Merge `updates` into the reservation's existing custom fields and write the whole set back.
 * Returns the merged array so callers can mirror it into guesty_reservations without re-reading.
 */
export async function writeCustomFields(
  reservationId: string,
  token: string,
  updates: CustomFieldWrite[],
): Promise<WriteResult> {
  if (!token) return { ok: false, note: 'no Guesty token' }
  if (!reservationId) return { ok: false, note: 'no reservation id' }
  if (!updates.length) return { ok: false, note: 'nothing to write' }

  // GUESTY V3 (2026-12-16, behind the `guesty_v3.customFields` switch — off by default). The legacy
  // PUT below retires on 1 March 2027 and is served "limited" from January.
  if (await v3CustomFieldsOn()) return writeCustomFieldsV3(reservationId, token, updates)

  // 1. What is actually on the booking right now, straight from Guesty.
  let existing: any[] = []
  try {
    // guestyFetch, not fetch: a 429 here is Guesty asking us to slow down, and it used to end the
    // whole operation. CCS lost a day of welcome calls to exactly this — read refused, so the
    // write never happened, so the call showed as never made.
    const r = await guestyFetch(
      BASE + '/reservations/' + encodeURIComponent(reservationId) + '?fields=customFields',
      { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } },
    )
    if (!r.ok) {
      if (isRateLimited(r.status)) {
        return { ok: false, rateLimited: true, note: 'Guesty is rate-limiting us right now, so nothing was written. Give it a minute and press it again — this cannot double-record anything.' }
      }
      return { ok: false, note: 'could not read the booking first (Guesty ' + r.status + '), so nothing was written' }
    }
    const j: any = await r.json().catch(() => null)
    if (!j || typeof j !== 'object') {
      return { ok: false, note: 'Guesty returned an unreadable booking, so nothing was written' }
    }
    existing = Array.isArray(j.customFields) ? j.customFields : []
  } catch (e: any) {
    return { ok: false, note: 'could not read the booking first (' + String(e?.message || e).slice(0, 80) + '), so nothing was written' }
  }

  // 2. Merge — every field that was there stays there, ours are upserted.
  const merged: any[] = existing.map((c) => ({ ...c }))
  for (const u of updates) {
    const i = merged.findIndex((c) => String(fieldIdOf(c) || '') === u.fieldId)
    let value = u.value
    if (typeof u.append === 'string' && u.append) {
      const prior = i >= 0 && typeof merged[i].value === 'string' ? merged[i].value : ''
      value = prior.includes(u.append) ? prior : (prior ? prior + '\n' + u.append : u.append)
    }
    if (i >= 0) merged[i] = { ...merged[i], value }
    else merged.push({ fieldId: u.fieldId, value })
  }

  // 3. Send the COMPLETE array, flattened to the {fieldId, value} shape the API accepts. A
  //    populated fieldId object here is rejected, so normalise every entry, not just ours.
  const payload = merged
    .map((c) => ({ fieldId: String(fieldIdOf(c) || ''), value: c.value }))
    .filter((c) => c.fieldId)

  try {
    const r = await guestyFetch(BASE + '/reservations/' + encodeURIComponent(reservationId), {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ customFields: payload }),
    })
    if (!r.ok) {
      if (isRateLimited(r.status)) {
        return { ok: false, rateLimited: true, note: 'Guesty is rate-limiting us right now, so nothing was written. Give it a minute and press it again — this cannot double-record anything.' }
      }
      return { ok: false, note: 'Guesty said ' + r.status + ' ' + (await r.text().catch(() => '')).slice(0, 140) }
    }
    return { ok: true, fields: merged }
  } catch (e: any) {
    return { ok: false, note: String(e?.message || e).slice(0, 140) }
  }
}

/** Read one custom field's current value straight from Guesty. */
export async function readCustomFields(reservationId: string, token: string): Promise<any[] | null> {
  if (await v3CustomFieldsOn()) {
    try {
      const { readCustomFieldsV3 } = await import('./guesty-v3')
      const r = await readCustomFieldsV3(reservationId, token)
      return r.ok ? r.fields : null
    } catch { return null }
  }
  try {
    const r = await guestyFetch(
      BASE + '/reservations/' + encodeURIComponent(reservationId) + '?fields=customFields',
      { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } },
    )
    if (!r.ok) return null
    const j: any = await r.json().catch(() => null)
    return Array.isArray(j?.customFields) ? j.customFields : []
  } catch { return null }
}

// ─── GUESTY V3 ──────────────────────────────────────────────────────────────────────────────────

/** Is the v3 custom-field path switched on? Any doubt (no setting, no database) means NO: legacy stays. */
async function v3CustomFieldsOn(): Promise<boolean> {
  try { const { v3Switches } = await import('./guesty-v3'); return (await v3Switches()).customFields } catch { return false }
}

/**
 * The same write on /reservations-v3/{id}/custom-fields. That PUT is PARTIAL (only the fields sent
 * change), so the July 2026 wipe cannot happen there — but the live read still comes first, for two
 * reasons: `append` needs the field's current value, and callers mirror the full merged array.
 * Same rule as legacy: no read, no write.
 */
async function writeCustomFieldsV3(reservationId: string, token: string, updates: CustomFieldWrite[]): Promise<WriteResult> {
  const { readCustomFieldsV3, putCustomFieldsV3 } = await import('./guesty-v3')
  let existing: any[] = []
  try {
    const r = await readCustomFieldsV3(reservationId, token)
    if (!r.ok) {
      if (isRateLimited(r.status)) return { ok: false, rateLimited: true, note: 'Guesty is rate-limiting us right now, so nothing was written. Give it a minute and press it again — this cannot double-record anything.' }
      return { ok: false, note: 'could not read the booking first (Guesty ' + r.status + '), so nothing was written' }
    }
    existing = r.fields
  } catch (e: any) {
    return { ok: false, note: 'could not read the booking first (' + String(e?.message || e).slice(0, 80) + '), so nothing was written' }
  }
  // A value that is undefined (and no append) would be dropped from the JSON and send a bare {fieldId}:
  // refuse it rather than guess what Guesty does with that. An explicit null or '' is sent as given.
  if (updates.some(u => u.value === undefined && !(typeof u.append === 'string' && u.append))) return { ok: false, note: 'a field had no value to write, so nothing was written' }
  const merged: any[] = existing.map((c) => ({ ...c }))
  const send: { fieldId: string; value: any }[] = []
  for (const u of updates) {
    const i = merged.findIndex((c) => String(fieldIdOf(c) || '') === u.fieldId)
    let value = u.value
    if (typeof u.append === 'string' && u.append) {
      const prior = i >= 0 && typeof merged[i].value === 'string' ? merged[i].value : ''
      value = prior.includes(u.append) ? prior : (prior ? prior + '\n' + u.append : u.append)
    }
    if (i >= 0) merged[i] = { ...merged[i], value }
    else merged.push({ fieldId: u.fieldId, value })
    const j = send.findIndex(x => x.fieldId === u.fieldId)
    if (j >= 0) send[j] = { fieldId: u.fieldId, value }
    else send.push({ fieldId: u.fieldId, value })
  }
  try {
    const r = await putCustomFieldsV3(reservationId, token, send)
    if (!r.ok) {
      if (isRateLimited(r.status)) return { ok: false, rateLimited: true, note: 'Guesty is rate-limiting us right now, so nothing was written. Give it a minute and press it again — this cannot double-record anything.' }
      return { ok: false, note: 'Guesty said ' + r.status + ' ' + r.text.slice(0, 140) }
    }
    return { ok: true, fields: merged }
  } catch (e: any) {
    return { ok: false, note: String(e?.message || e).slice(0, 140) }
  }
}
