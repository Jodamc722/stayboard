// GUEST PARKING NOTICE PAUSED (Jon, 2026-12-10, after the Hospitality audit): the notice went to every guest in house
// at the building and listed other guests' plates and cars. Until it is rebuilt to reach only the matching guest with
// their own car, no notice is sent. Flags, lot checks, closing a flag and tow drafts on flags already notified work as
// before. Turn back on only with Jon's yes, by setting this to false in a reviewed PR.
export const GUEST_NOTICE_PAUSED = true
export const GUEST_NOTICE_PAUSED_MSG = 'Guest parking notices are paused (Jon, Dec 10) while they are rebuilt to reach only the guest whose car it is. Call or message that guest directly instead.'
