// THE STAY EMAIL PALETTE (Jon 2026-12-11: "cohesive theme across"; Mia's spec
// marketing/email-navy-spec.md). One source for every owner and staff email: navy bands, cream page,
// sand panels, ink text. No gold anywhere. Urgency colours stay, and always come with a word.
// Email-safe: inline hex only, and every coloured band also carries a bgcolor attribute because
// Gmail strips CSS backgrounds on some wrappers.
export const BRAND = {
  navy: '#0A175F',     // header, footer, section bands
  button: '#07185F',   // primary button (white label)
  deep: '#080F3B',     // rare deep band
  cream: '#FBF7F4',    // page background
  sand: '#F3EADB',     // panels, tiles, notes
  ink: '#142143',      // body text
  slate: '#6D7480',    // small print, labels
  rule: '#E6E1D6',     // hairlines and borders
  white: '#FFFFFF',
  onNavy: '#C9CFE6',   // secondary text on a navy band
  red: '#B42318', redBg: '#FEE4E2',
  amber: '#B54708', amberBg: '#FEF0C7',
  green: '#067647', greenBg: '#DCFAE6',
  blue: '#175CD3',
} as const

/** Helvetica/Arial everywhere (Gmail strips web fonts; Julius Sans One is the web/brand face). */
export const BRAND_FONT = 'Helvetica,Arial,sans-serif'
/** Headlines: uppercase, tracked, regular weight. Replaces the old serif. */
export const HEAD = `font-family:${BRAND_FONT};font-weight:400;text-transform:uppercase;letter-spacing:2px`
