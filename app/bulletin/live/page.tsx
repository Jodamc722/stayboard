'use client'
// BULLETIN LIVE (Jon, 2026-12-09: "move it to another screen … like a screen saver … live data"). Since
// the screensaver change (2026-12-10) this is the same screensaver as Today's, with the leader scenes
// (phones, guest messages, arrivals before clean, people), opened in its own window from the band's Live
// button so it can sit on a second monitor. Leaders only: /api/command/bulletin/live refuses anyone else,
// and without it only the team scenes show. A click toggles fullscreen; nothing here ends it.
import { Screensaver } from '@/components/command/Screensaver'

export default function BulletinLive() {
  return <Screensaver mode="leader" standalone />
}
