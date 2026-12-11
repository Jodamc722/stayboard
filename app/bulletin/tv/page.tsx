'use client'
// THE OFFICE TV (Bulletin revamp; screensaver since Jon, 2026-12-09: "make it more of like a screensaver
// mode"). The Bulletin screensaver with team scenes only: no "needs a hand", no people status, no $.
// It never ends on a mouse move (only a key or click, which toggles fullscreen here). Signed-in only,
// same access as Today. Everything on the wall goes through the house scrubber (cleanText).
import { Screensaver } from '@/components/command/Screensaver'

export default function BulletinTv() {
  return <Screensaver mode="team" tv standalone />
}
