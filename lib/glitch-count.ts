// ONE COUNT OF OPEN GLITCHES (Lighthouse revamp PR 1, 2026-12-10): the board's "N open" line, its lane
// counts, Today's Glitches tile and the KPI engine all ask this, so they can never disagree.
export const GLITCH_DONE = ['done', 'resolved', 'closed'] as const
/** For PostgREST: .not('status', 'in', GLITCH_DONE_IN) */
export const GLITCH_DONE_IN = '("done","resolved","closed")'
export const isOpenGlitch = (status: string | null | undefined) => !(GLITCH_DONE as readonly string[]).includes(String(status || ''))
