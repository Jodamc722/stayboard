// ONE JOB PER FRONT DOOR, FOR WORK COUNTED IN DOORS AND NOT IN LISTINGS (lock batteries).
//
// The same rooms are often listed more than once: a pair ("Grove 115/116") beside its rooms ("Grove
// 115", "Grove 116"), or a whole house ("12 Palm FULL") beside its parts ("12/1 Palm"). lib/linked-units
// links those by the building FIELD, and a pair can be filed under another building than its rooms, so
// it does not see every one. It also always gives the work to the parts, which is wrong when a part has
// no listing of its own: with only "Grove 109/110" and "Grove 109" listed, room 110 would be left out.
//
// So: when every room of a whole is listed, the rooms carry the job. When one is missing, the whole
// carries it and its rooms do not. The caller passes the canonical building (lib/segments buildingOf).
//
// Pure, no imports: lib/__tests__/battery-rounds.test.mjs runs this very file.

export type DoorUnit = { listingId: string; unit: string; building: string }
export type FrontDoors = {
  /** A listing that does not carry the job → the listing that does (one of them, when rooms share it). */
  carriedBy: Record<string, string>
  /** A room → the pairs or houses it is part of. A job done on the whole was done on the room. */
  wholesOf: Record<string, string[]>
  /** Every other listing that opens onto the same rooms. An open job on one of them is the job. */
  sameDoor: Record<string, string[]>
}

export function frontDoors(units: DoorUnit[]): FrontDoors {
  const out: FrontDoors = { carriedBy: {}, wholesOf: {}, sameDoor: {} }
  type U = DoorUnit & { b: string; kind: 'pair' | 'full' | 'room'; rooms: string[]; no: string }
  const parsed: U[] = []
  for (const u of units) {
    const b = String(u.building || '').trim().toLowerCase(), name = String(u.unit || '')
    const pair = name.match(/\b(\d{3,4})\s*\/\s*(\d{3,4})\b/), no = (name.match(/\b(\d{2,5})\b/) || [])[1] || ''
    if (!b || !no) continue
    if (pair) parsed.push({ ...u, b, kind: 'pair', rooms: [pair[1], pair[2]], no })
    else if (/\bfull\b/i.test(name)) parsed.push({ ...u, b, kind: 'full', rooms: [], no })
    else parsed.push({ ...u, b, kind: 'room', rooms: [no], no })
  }
  const rooms = parsed.filter(u => u.kind === 'room')
  const link = (whole: U, parts: U[]) => {
    for (const p of parts) {
      ;(out.wholesOf[p.listingId] = out.wholesOf[p.listingId] || []).push(whole.listingId)
      ;(out.sameDoor[p.listingId] = out.sameDoor[p.listingId] || []).push(whole.listingId)
      ;(out.sameDoor[whole.listingId] = out.sameDoor[whole.listingId] || []).push(p.listingId)
    }
  }
  for (const w of parsed) {
    if (w.kind === 'room') continue
    // A house's parts carry its number ("12/1" of "12 FULL"); a pair's rooms are the two it names.
    const parts = rooms.filter(r => r.b === w.b && (w.kind === 'full' ? r.no === w.no : w.rooms.indexOf(r.no) >= 0))
    if (!parts.length) continue
    link(w, parts)
    const allListed = w.kind === 'full' || w.rooms.every(no => parts.some(p => p.no === no))
    if (allListed) out.carriedBy[w.listingId] = parts[0].listingId
    else for (const p of parts) out.carriedBy[p.listingId] = w.listingId
  }
  return out
}
