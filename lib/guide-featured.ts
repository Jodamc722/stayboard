// BOOK DIRECT (Jon 12-18): "book your next stay with us directly" and show off the nicer homes. The phone
// guide's "Book direct & save" carousel lists these, then a "See more" card that opens the direct site.
// The photos are hand-picked clean covers (no text, no collage; lib/guide-stay-rules photoRules) from each
// property's live book or Guesty listing. Edit the list here; order is the order guests see.

export const BOOK_DIRECT_URL = 'https://stay-hospitality.com'

export type FeaturedHome = { name: string; city: string; photo: string; url?: string; match: RegExp }

const G = 'https://assets.guesty.com/image/upload/'
const S3 = G + 'listing_images_s3/production/property-photos/37fbddd6576ad6c79b4571dd0bb162d161d8c1d102958ac2/'

export const FEATURED_HOMES: FeaturedHome[] = [
  { name: 'Salato', city: 'Pompano Beach', photo: G + 'v1788818488/production/68af6c6fc3307ffd38a1c2b6/xj47htow2aqwxgavnysk.jpg', match: /salato/i },
  { name: 'The Elser', city: 'Downtown Miami', photo: S3 + '68c04b2c3a3ae20013171d75/03af2bfc-d574-4d-DBO3C', match: /elser/i },
  { name: 'Amrit', city: 'Riviera Beach', photo: G + 'v1785450957/production/68af6c6fc3307ffd38a1c2b6/jkvtcvuv1uogjrdibez0.jpg', match: /amrit/i },
  { name: '17 West', city: 'Miami Beach', photo: '', match: /17\s*west/i },
  { name: 'Arya', city: 'Coconut Grove', photo: G + 'v1765394737/production/68af6c6fc3307ffd38a1c2b6/ijzp8rmbxlbngtkygjmb.jpg', match: /arya/i },
  { name: 'Surfside', city: 'Boynton Beach', photo: S3 + '6ae3cfd4f94e0f001394af96/opt-crisp-179338-WfyDx', match: /surfside/i },
  { name: 'Hendricks Isle', city: 'Fort Lauderdale', photo: S3 + '68c300e1e31eb70013dea373/1705654b-2fbd-4b-w14HS', match: /hendricks/i },
  { name: 'Lucerne', city: 'Lake Worth Beach', photo: G + 'v1768675587/production/68af6c6fc3307ffd38a1c2b6/luvo57nna8mgnpobf1xa.jpg', match: /lucerne/i },
]

/** The homes to show in a book: every featured home except the one the guest is staying in. */
export function featuredFor(gb: any): { name: string; city: string; photo: string; url: string }[] {
  const here = [gb?._building, gb?._nickname, gb?.listing_name, gb?.title, gb?.sections?.guestName].filter(Boolean).join(' ')
  return FEATURED_HOMES.filter(h => !h.match.test(here)).map(h => ({ name: h.name, city: h.city, photo: h.photo, url: h.url || BOOK_DIRECT_URL }))
}
