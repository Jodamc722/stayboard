// WHERE A DOOR CODE MAY BE ASKED FOR IN SLACK (Jon, 2026-09-29): "Door codes can be requested by any
// Customer Service team member in CCS and Jon Channel, VR Customer Care channel. Never in team
// channels with field team."
//
// So Slack has exactly one room where a code can be asked for (two until 2026-10-01), Customer Service's own
// private rooms: #vr-customercareteam. In either one, anyone in the room may ask —
// through Eve or /doorcode — including the CCS agents who have no Lighthouse login, because the room
// IS the team. What asking gets them is unchanged: the three checks still run (lib/eve/door-code.ts),
// and a release still needs an approver ("all codes released must be approved, except for me, Jon
// the owner"). So in these rooms nobody is below Ask, and Direct (Jon, and whoever he set to Direct)
// stays Direct. Either way the code NEVER goes into the room: it goes to the person who asked, by
// direct message, or in /doorcode's reply that only they can see.
//
// Everywhere else in Slack — every housekeeping, maintenance, building and vendor channel, every group
// DM — a code cannot be asked for at all, by anyone: Eve does not get the tool there and /doorcode says
// where to go. A one-to-one DM keeps the person's own setting, as before.
//
// NO IMPORTS, ON PURPOSE: lib/eve/__tests__/door-code-rooms.test.mjs loads this with plain node. The
// #vr-customercareteam id is the one lib/slack-rules.ts keeps as CH.ccsJon; the test fails if the two drift.

export type DoorCodeSetting = 'off' | 'ask' | 'direct'
/** room = the Customer Service room; dm = a one-to-one DM; elsewhere = any other conversation. */
export type DoorCodeSurface = 'room' | 'dm' | 'elsewhere'

export const DOOR_CODE_ROOMS: ReadonlyArray<{ id: string; name: string }> = [
  // Jon, 2026-10-01: "move Eve from ccs-and-jon to VR-Customercareteam" — one room now.
  { id: 'G01TT278P2L', name: '#vr-customercareteam' },
]

/** "#vr-customercareteam" — for the one-line pointer wherever a code is refused. */
export const DOOR_CODE_ROOM_NAMES = DOOR_CODE_ROOMS.map(r => r.name).join(' or ')

const idOf = (channelId: unknown): string => String(channelId == null ? '' : channelId).trim().toUpperCase()

/** The room's name when this is the Customer Service room, else null. */
export function doorCodeRoomName(channelId: unknown): string | null {
  const id = idOf(channelId)
  if (!id) return null
  const r = DOOR_CODE_ROOMS.find(x => x.id === id)
  return r ? r.name : null
}

export function isDoorCodeRoom(channelId: unknown): boolean {
  return doorCodeRoomName(channelId) !== null
}

/** A one-to-one DM (Slack ids that start with D). A group DM is not one: it has other people in it. */
export function isDirectMessage(channelId: unknown): boolean {
  return /^D[A-Z0-9]{2,}$/.test(idOf(channelId))
}

export function doorCodeSurface(channelId: unknown): DoorCodeSurface {
  if (isDoorCodeRoom(channelId)) return 'room'
  if (isDirectMessage(channelId)) return 'dm'
  return 'elsewhere'
}

/**
 * The setting a request made in Slack runs at, from the person's own setting and where they asked.
 * 'refused' — not in this conversation, whoever asks. In a Customer Service room nobody is below Ask
 * and nobody is raised to Direct; in a one-to-one DM the person's own setting stands.
 */
export function slackDoorCodeSetting(personal: DoorCodeSetting, surface: DoorCodeSurface): DoorCodeSetting | 'refused' {
  if (surface === 'elsewhere') return 'refused'
  if (surface === 'room') return personal === 'direct' ? 'direct' : 'ask'
  return personal === 'direct' || personal === 'ask' ? personal : 'off'
}

/**
 * ONE Slack person, and nothing else (2026-09-29 review). A code is only ever sent to the Slack id of
 * whoever asked; `conversations.open` given "U1,U2" opens a GROUP DM, so anything that is not exactly
 * one user id (U… or W…) is refused rather than sent.
 */
export function isSlackUserId(id: unknown): boolean {
  return /^[UW][A-Z0-9]{2,}$/.test(String(id == null ? '' : id).trim())
}

/**
 * Who in Slack may be handed the door-code tool (lib/eve/slack-tier.ts enforceDoorCodes): anyone in
 * the Customer Service room; in a one-to-one DM an admin, AND anyone Jon has switched on for door
 * codes; nobody anywhere else — and never in a vendor-run room, whatever it is configured as.
 *
 * THE DM USED TO BE ADMINS ONLY (until 2026-12-07). Jon: "Eve needs to give me codes, can give CCS
 * codes, can give Guillermo codes, and Roberto codes and Karla codes, and Bernadette codes, please
 * allow this moving forward." Guillermo, Roberto and Karla are not admins, so their own setting
 * (Users & admin → People → Door codes) never got as far as being read in a DM: Eve did not have the
 * tool. Now the person's own setting opens their DM. An unrecognised Slack person is still never.
 */
/**
 * THE SHARE LIST ASKS ANYWHERE, AND IT GOES BY DM (Jon, 2026-12-09: "If i ask for door code it should send to me
 * in dms. Or if the team i approved should send"). Eve refused Jon four times in team channels. Now someone on
 * the code-sharing list (lib/code-share, matched by Slack id, or by a login not matched on name alone) may ask
 * in any of our channels: 'shared'. Every check still runs (occupancy, guest permission, their own Direct / Ask
 * setting, approvals), and the code never goes in the channel: it goes to them by direct message. A
 * vendor-run room stays 'never', whoever asks.
 */
export function doorCodeAccessFor(input: { channelId: unknown; tier: 'admin' | 'staff' | 'vendor'; vendorRoom?: boolean; personal?: DoorCodeSetting; shareListed?: boolean }): 'room' | 'dm' | 'shared' | 'never' {
  if (input.vendorRoom) return 'never'
  const surface = doorCodeSurface(input.channelId)
  if (surface === 'room') return 'room'
  if (surface === 'elsewhere' && input.shareListed && input.tier !== 'vendor') return 'shared'
  if (surface === 'dm' && input.tier === 'admin') return 'dm'
  if (surface === 'dm' && input.tier === 'staff' && (input.personal === 'direct' || input.personal === 'ask')) return 'dm'
  return 'never'
}

/** The one line said wherever a code cannot be asked for. */
export const NOT_HERE_LINE = `Door codes go only to the people on Jon's code-sharing list, by direct message. Customer Service requests them in ${DOOR_CODE_ROOM_NAMES}, and the code goes to whoever asked, privately.`

// ---- A guest in the unit is a WARNING for the people Jon approved, not a wall (2026-12-07) ----------------
//
// Jon: "you should release code to the people listed as approved but let them know if guest is in unit."
// Until now an occupied unit (or one that could not be proven empty) was refused to everyone, the owner
// included. The people set to Direct are the managers and Customer Care: they are the ones who have to get
// in when a guest is locked out or something is leaking. So for Direct, and only Direct, those three
// verdicts release the code WITH the warning on top. For everyone else nothing changes: an approver is
// never asked to release into an occupied unit without the guest's yes.

export const OCCUPANCY_VERDICTS: ReadonlyArray<string> = ['blocked_occupied', 'blocked_inconclusive', 'blocked_contradicted']

/** The line a Direct person is shown with the code, or null when this verdict is not about occupancy. */
export function guestInUnitWarning(input: { verdict: unknown; policy: unknown; unit?: string | null; guest?: string | null; checkOut?: string | null }): string | null {
  if (input.policy !== 'direct') return null
  const v = String(input.verdict || '')
  if (OCCUPANCY_VERDICTS.indexOf(v) < 0) return null
  const unit = String(input.unit || 'this unit').trim() || 'this unit'
  if (v === 'blocked_occupied') {
    const g = String(input.guest || '').trim()
    const until = String(input.checkOut || '').slice(0, 10)
    return `⚠️ GUEST IN THE UNIT: ${g || 'a guest'} is staying in ${unit}${until ? ` until ${until}` : ''}. Message the guest first, then knock and announce yourself before you use this code.`
  }
  if (v === 'blocked_contradicted') return `⚠️ SOMEONE MAY BE INSIDE ${unit}: the calendar says empty but a guest message says otherwise. Knock and announce yourself before you use this code.`
  return `⚠️ I COULD NOT CONFIRM ${unit} IS EMPTY. Treat it as occupied: knock and announce yourself before you use this code.`
}
