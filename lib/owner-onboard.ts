import { NEED_ITEMS } from './need-list'
import { greetingName } from './onboard-intake-review'
import { homeWhere } from './owner-onboard-where'
import { welcomeHtml } from './owner-welcome-email'
import { PRICING_OWNER_NOTE } from './pricing-owner'
// OWNER ONBOARDING, FROM SCRATCH (Jon, 2026-11-12: "a simple onboarding process for owners… it's been very
// clunky in the past… start fresh"). One link per owner:
//   1. The team makes a link for an owner (customized: greeting, contact, what to ask) and can attach it to a
//      property now and to the unit once the unit exists in Guesty.
//   2. The owner opens it: a few questions about the home (size, bedrooms, beds by type, kitchen, appliances),
//      then the list of everything a rental needs, built for that home, where they tick what they already have.
//   3. The team gets a report: the home, what is there, what needs buying, notes — before anyone visits.
//   4. Both sides follow one timeline: details → supplies → photos → listing → Guesty → onboarding call
//      (scheduled once the listing photos are done, to review the pricing strategy) → live.
// Isomorphic: types, defaults and the timeline; storage and the item list live in lib/owner-onboard-server.

export const OO_PREFIX = 'oo:'
export const OO_INDEX = 'oo_index'
export const OO_BEDS = ['King', 'Queen', 'Full', 'Twin', 'Bunk'] as const
export const OO_APPLIANCES = ['stove', 'oven', 'microwave', 'fridge', 'dishwasher'] as const
export type OOAppliance = typeof OO_APPLIANCES[number]
export const OO_APPLIANCE_LABEL: Record<OOAppliance, string> = { stove: 'Stove / cooktop', oven: 'Oven', microwave: 'Microwave', fridge: 'Refrigerator', dishwasher: 'Dishwasher' }

/** One home. An owner with several units has one of these per unit (Jon, 2026-11-13); `uid` keys a later unit's ticks. */
export type OOHome = { uid?: string; /** which of the owner's LLCs owns it (OOEntity.id); blank = the first */ entity?: string; address: string; unit: string; sqft: number; bedrooms: number; bathrooms: number; guests: number; beds: Record<string, number>; sleeper: boolean; kitchen: boolean; appliances: Record<OOAppliance, boolean>; washer: boolean; parking: string; access: string; wifiName: string; wifiPass: string; /** the address's pin, from the address lookup (lib/geo) */ lat?: number; lng?: number; /** this unit's Guesty listing (team only; lib/owner-onboard-listings). The first unit falls back to attach.listingId. */ listingId?: string }
/** 'skip' is the owner's "Don't want" on a recommended or optional item (Jon, 2026-11-18): it stays off the
 *  walkthrough sheet and the order list. A must-have can never be skipped. */
export type OOMark = 'have' | 'need' | 'skip' | ''
export type OOItem = { key: string; name: string; group: string; qty: number; tier: 'must' | 'recommended' | 'optional'; linen?: boolean; size?: string
  /** Which unit it is for (0 = the first), and that unit's label. */
  unit: number; unitLabel: string }

export type OOStepKey = 'details' | 'supplies' | 'paperwork' | 'photos' | 'listing' | 'guesty' | 'call' | 'live'
export type OOStepStatus = 'todo' | 'doing' | 'done'
export type OOStep = { key: OOStepKey; status: OOStepStatus; date: string; note: string }
export const OO_STEPS: { key: OOStepKey; label: string; owner: string; team: string }[] = [
  { key: 'details', label: 'Your home', owner: 'Tell us about the home: size, bedrooms, beds and kitchen.', team: 'The owner fills in the home.' },
  { key: 'supplies', label: 'Supplies check', owner: 'Tick what the home already has, so we know what to buy.', team: 'The owner ticks what the home has.' },
  { key: 'paperwork', label: 'Payouts and tax', owner: 'Your W-9 and the bank account for your payouts, sent securely.', team: 'W-9 and ACH in; handed to accounting for Guesty.' },
  { key: 'photos', label: 'Photos', owner: 'Our photographer shoots the home.', team: 'Book and shoot the listing photos.' },
  { key: 'listing', label: 'Listing', owner: 'We write the listing and load the photos.', team: 'Write the listing; photos in order.' },
  { key: 'guesty', label: 'Booking system', owner: 'We set the home up in Guesty, our booking and pricing system, and connect the booking sites.', team: 'Create and connect the unit in Guesty. ' + PRICING_OWNER_NOTE },
  { key: 'call', label: 'Onboarding call', owner: 'Once the photos are done, we walk you through the listing and the pricing strategy.', team: 'Once photos are done: the pricing strategy call.' },
  { key: 'live', label: 'Live', owner: 'The home goes live and takes bookings.', team: 'Listing live on every channel.' },
]

export type OOPerson = { name: string; role: string; phone: string; email: string; photo: string }
export type OOCustom = {
  ownerName: string; ownerEmail: string; ownerPhone: string
  greeting: string                  // the opening line the owner reads
  contact: OOPerson                 // who the owner's page names (the GM, by default)
  /** THE WELCOME EMAIL IS FROM THE GM ONLY (Jon, 2026-12-11: "email comes from me only"). Older records may say 'sales';
   *  it is read as 'gm' (cleanCustom). */
  from: 'gm'
  sales: OOPerson
  gm: OOPerson
  askHome: boolean; askSupplies: boolean; askLinen: boolean; askPayout: boolean
  /** PAPERWORK ONLY (Jon, 2026-12-09: "Have a way to bypass all the emails, all we need is ACH and w9"): an owner who is
   *  already set up. The portal asks only for the W-9 and ACH; no welcome, introduction or onboarding-call email goes,
   *  and the portal email asks only for the paperwork. */
  paperworkOnly?: boolean
}
// The GM's direct line is the one already on the owner decks (lib/onboarding-report team). The photo is shown in the
// welcome email and on the owner's page once there is one at this path.
export const DEFAULT_GM: OOPerson = { name: 'Jon McGill', role: 'General Manager', phone: '(954) 391-2116', email: 'jon@stay-hospitality.com', photo: '' }
/** A link's GM card, with anything it was saved without (phone, photo) filled from today's default for the same person. */
/** The onboarding phone setting (oo_settings.phone) over the signer's own number, when it is set. */
export const withPhone = <T extends { custom: OOCustom }>(r: T, phone: string | null | undefined): T => (phone && phone.trim() ? { ...r, custom: { ...r.custom, gm: { ...r.custom.gm, phone: phone.trim() }, contact: r.custom.contact ? { ...r.custom.contact, phone: phone.trim() } : r.custom.contact } } : r)
export const gmOf = (gm: OOPerson): OOPerson => (gm?.email && gm.email.toLowerCase() === DEFAULT_GM.email ? { ...gm, phone: gm.phone || DEFAULT_GM.phone, photo: gm.photo || DEFAULT_GM.photo } : gm)
export const DEFAULT_SALES: OOPerson = { name: 'Nick Carline', role: 'Business Development', phone: '(651) 200-8283', email: 'nicholas@stay-hospitality.com', photo: '/deck-img/nick-carline.jpg' }

/**
 * The introductory (welcome) email, from the GM. `copied` is false when nobody is on the Cc line.
 * REWRITTEN 2026-11-20 (Jon: "let's recreate the emails. The intro email should send a Google Calendar invite to
 * schedule a 15-minute call with me… Onboarding call, Calendly link will get auto sent once everything is completed,
 * once the photos and listing is created"). In order: the welcome, who takes it from here, the 15-minute introductory
 * call to book now (`callLink`, left out when that booking link is switched off), the portal and its three steps,
 * and what happens after, including that the link to book the hour-long onboarding call arrives on its own once the
 * photos and the listing are done. The owner's private sign-in still goes in its own email, to them alone.
 */
/** The welcome: `body` is the plain-text part, `html` the designed email (lib/owner-welcome-email, look "B -stay", Jon 2026-12-11). */
export function introEmail(r: Pick<OORecord, 'custom' | 'attach'> & { home?: OOHome | null; more?: OOHome[] }, link: string, callLink = '', copied = true): { subject: string; body: string; html: string } {
  // FROM THE GM ONLY (Jon, 2026-12-11): there is no from-sales version any more.
  const c = r.custom, gm = gmOf(c.gm)
  // "Dr Sam Rivera" is greeted "Dr Rivera", never "Dr" (Jon, 2026-12-10).
  const first = greetingName(c.ownerName || '')
  const w = homeWhere({ attach: r.attach, home: r.home ?? null, more: r.more })
  const home = w.where
  const gmRole = gm.role || 'General Manager'
  // THE PLAIN-TEXT PART says what the designed email says ("B -stay", Jon 2026-12-11), with the links written out.
  const sig = (p: OOPerson) => [p.name, p.role, p.phone, p.email, 'stay-hospitality.com'].filter(Boolean).join('\n')
  const welcome = `Welcome to Stay Hospitality, and thank you for trusting us with ${w.many ? 'your ' + w.ownerWhere : home ? 'your home at ' + home : 'your home'}.`
  // TWO STEPS, HOME DETAILS FIRST (Jon, 2026-12-14: "Finish your home details and schedule your call").
  const homeWhat = w.many ? `for each home, the unit number, bedrooms, bathrooms, and how many beds of each size (king, queen, full, twin). A unit laid out like the one before copies in one tap` : `the unit number, bedrooms, bathrooms, and how many beds of each size (king, queen, full, twin)`
  const homeLink = link + (link.includes('?') ? '&' : '?') + 'step=home'
  const step1 = `1. Finish your home details. About ten minutes, and it saves as you go: ${homeWhat}. In the same portal you will also send your W-9 and payout details securely.\n${homeLink}`
  const call = callLink ? `Two things to do now:\n\n${step1}\n\n2. Schedule your call. Pick a time for a 15-minute intro phone call, and I will call you then.\n${callLink}` : `Your first step:\n\n${step1}`
  const signIn = `You'll also get a private sign-in link in a separate email, sent only to you.`
  const after = `Then we get to work on photography and your ${w.many ? 'listings' : 'listing'}. When ${w.many ? 'they are' : 'both are'} ready, you'll get a link to book a 30-minute onboarding call with me to walk through the ${w.many ? 'listings' : 'listing'} and pricing before your ${w.many ? 'homes go' : 'home goes'} live.`
  const note = 'Your tax ID and bank details are encrypted the moment you send them. We will never ask for them by email.'
  const team = copied ? ' A reply-all reaches everyone copied here.' : ''
  return {
    subject: 'Welcome to Stay Hospitality: your first steps',
    html: welcomeHtml({ first, home: w.many ? w.ownerWhere : home, many: w.many, callLink, joinLink: link, copied, gm: { name: gm.name, role: gmRole, phone: gm.phone || '', email: gm.email || '' } }),
    body: `Hi ${first},\n\n${welcome}\n\nI'm ${gm.name}, ${gmRole}. My team and I will take ${w.many ? 'your homes from signed agreement to their first guests' : 'your home from signed agreement to its first guest'}, and I'm your point of contact the whole way.${team}\n\n${call}\n\n${signIn}\n\n${after}\n\nQuestions? Reply here${gm.phone ? ' or call me at ' + gm.phone : ''}. I look forward to working with you.\n\nBest regards,\n\n${sig({ ...gm, role: gmRole })}\n\n${note}`,
  }
}
/** One owner account's sign-in: a password hash, one-time link tokens, and when it was invited, created and last used. */
export type OOAuth = { pass?: { salt: string; hash: string }; tokens: { h: string; exp: number }[]; sent: number[]; ver: number; invitedAt?: string; activatedAt?: string; lastSeenAt?: string }
export type OOCoOwner = { id: string; name: string; email: string; phone: string; auth?: OOAuth | null }
/** Every owner on a link, the first one as id 'p'. */
export const ownersOf = (r: Pick<OORecord, 'custom' | 'owners'>) => [{ id: 'p', name: r.custom.ownerName, email: r.custom.ownerEmail, phone: r.custom.ownerPhone }, ...(r.owners || []).map(o => ({ id: o.id, name: o.name, email: o.email, phone: o.phone }))]
export type OODecision = 'no-buy' | 'owner'
export const OO_DECISIONS: { key: OODecision; label: string }[] = [{ key: 'no-buy', label: 'Owner does not want to purchase' }, { key: 'owner', label: 'Owner will supply it' }]
/** ONE ITEM, RECONCILED: what the home needs, what the owner says is there, what the walkthrough found, and what is
 *  left to buy. The walkthrough wins over the owner's answer; a team decision not to buy makes it zero. */
export type OOStock = { need: number; owner: number | null; walk: number | null; onHand: number | null; toBuy: number; decision: OODecision | '' }
export function stockOf(r: Pick<OORecord, 'marks' | 'counts' | 'walk' | 'decisions'>, item: { key: string; qty: number }): OOStock {
  const m = r.marks?.[item.key], c = r.counts?.[item.key]
  const owner = typeof c === 'number' ? c : m === 'have' ? item.qty : m === 'need' ? 0 : null
  const w = r.walk?.counts?.[item.key]
  const walk = typeof w === 'number' ? w : null
  const onHand = walk ?? owner
  // the owner's own "Don't want" counts as a decision not to buy, unless the team has said otherwise
  const decision: OODecision | '' = r.decisions?.[item.key] || (m === 'skip' ? 'no-buy' : '')
  return { need: item.qty, owner, walk, onHand, toBuy: decision ? 0 : Math.max(0, item.qty - (onHand ?? 0)), decision }
}
/**
 * LINEN ON HAND (Jon, 2026-11-17: "when we do the inventory check we should be able to do the same for linen. Its
 * own section. So we can mark what's on hand and it should adjust the order"). Linen at par is what a unit should
 * have; what is already there is counted on the walkthrough sheet's Linen section or typed on the desk, and the
 * quote asks the vendor only for the difference. Counts live with the walkthrough's other counts (walk.counts),
 * under a key made from the unit, the item and its size, so they survive the team editing the quote's lines.
 */
export const linKey = (i: { unit: number; name: string; size?: string }) => 'lin:' + i.unit + '|' + i.name + '|' + (i.size || '')
/** One line per unit, item and size: par, what is there (null = not counted) and what to order. */
export type OOLinenLine = { key: string; unit: number; unitLabel: string; name: string; size: string; par: number; have: number | null; order: number }
export function linenLines(r: Pick<OORecord, 'walk'>, items: OOItem[]): OOLinenLine[] {
  const m = new Map<string, OOLinenLine>()
  for (const i of items) { if (!i.linen) continue
    const key = linKey(i), e = m.get(key) || { key, unit: i.unit, unitLabel: i.unitLabel, name: i.name, size: i.size || '', par: 0, have: null, order: 0 }
    e.par += i.qty; m.set(key, e) }
  const out = Array.from(m.values())
  for (const e of out) { const h = r.walk?.counts?.[e.key]; e.have = typeof h === 'number' ? h : null; e.order = Math.max(0, e.par - (e.have || 0)) }
  return out
}
/** The linen to ORDER, as items: par less what is on hand, lines that need nothing dropped. What the quote sends. */
export function linenToOrder(r: Pick<OORecord, 'walk'>, items: OOItem[]): OOItem[] {
  return linenLines(r, items).filter(e => e.order > 0).map(e => ({ key: e.key, name: e.name, size: e.size || undefined, group: 'Linen', qty: e.order, tier: 'must' as const, linen: true, unit: e.unit, unitLabel: e.unitLabel }))
}
export type OOAttach = { property: string; listingId: string; unitLabel: string }
export type OOCall = { at: string; link: string; note: string; minutes?: number; eventId?: string; eventUrl?: string; host?: string }
/** THE W-9 AND ACH (Jon, 2026-11-12: "ACH and W-9 forms the owner can fill out in an encrypted format"). The
 *  tax ID and the bank numbers are encrypted on the server the moment they arrive (lib/vault, AES-256-GCM);
 *  only the last four digits are ever shown. The filled forms are made on request, for the team, signed in. */
export type OOTaxClass = 'individual' | 'c-corp' | 's-corp' | 'partnership' | 'trust' | 'llc' | 'other'
export const OO_TAX_CLASS: { key: OOTaxClass; label: string }[] = [
  { key: 'individual', label: 'Individual or sole proprietor' }, { key: 'llc', label: 'LLC' }, { key: 'c-corp', label: 'C corporation' }, { key: 's-corp', label: 'S corporation' },
  { key: 'partnership', label: 'Partnership' }, { key: 'trust', label: 'Trust or estate' }, { key: 'other', label: 'Other' },
]
export type OOPayout = {
  w9: { name: string; business: string; taxClass: OOTaxClass; llcCode: string; other: string; address: string; cityStateZip: string; tinType: 'ssn' | 'ein'; tinEnc: string; tinHint: string }
  ach: { holder: string; bank: string; accountType: 'checking' | 'savings'; /** Personal or business account (Jon, 2026-11-13: "ACH has to state if personal or business"). Blank on forms sent before this was asked. */ ownership?: 'personal' | 'business'; routingEnc: string; routingHint: string; accountEnc: string; accountHint: string }
  sign: { name: string; at: string; ip: string }
  /** Which owner sent the forms ('p' = the first owner). Only that owner can download their own copies. */
  by?: string
}
/** THE ORDER LIST (Jon, 2026-11-13: "post owner fill-out we can send our order list with our actual items; the
 *  goal is for that to be reviewed"). Built by the team from Stay's own catalog (the real products, prices and
 *  links), edited, then sent to the owner, who reviews it line by line and approves or asks for changes. */
export type OOOrderLine = { key: string; category: string; name: string; detail: string; url: string; price: number | null; qty: number[]; /** must-have, recommended or optional, from the supplies list */ tier?: 'must' | 'recommended' | 'optional' }   // qty per unit, in unit order
/** How the list was worked out from the owner's supplies answers (team only). */
export type OOOrderBasis = { marked: number; leftOff: string[]; partial: string[]; uncovered: string[]; /** pieces partly there, by count */ short?: string[]; /** pieces the team decided not to buy */ declined?: string[]; /** built after the walkthrough was finished */ walked?: boolean }
export type OOOrder = { basis?: OOOrderBasis; lines: OOOrderLine[]; status: 'draft' | 'sent' | 'approved' | 'changes'; builtAt: string; sentAt?: string; note?: string
  /** `self`: the owner is buying the list themselves (Jon, 2026-11-18: "they should also be able to order themselves");
   *  they tick lines off on their page as things arrive, into the same ticks the shopping link uses (shop.got). */
  review?: { at: string; name: string; skip: string[]; note: string; self?: boolean } }
/** SAY WHICH IT IS (Jon, 2026-11-18: "can we have it say recommended or optional"): the word shown beside an order
 *  line that is not a must-have. A list built before lines carried a tier falls back to the supplies list's own. */
export function orderTierLabel(l: { key: string; tier?: string }): '' | 'Recommended' | 'Optional' {
  const t = l.tier || (String(l.key).startsWith('p:') ? NEED_ITEMS.find(i => i.key === String(l.key).slice(2))?.tier : '')
  return t === 'recommended' ? 'Recommended' : t === 'optional' ? 'Optional' : ''
}
export const orderTotal = (o: OOOrder, skip: string[] = []) => o.lines.filter(l => skip.indexOf(l.key) < 0).reduce((a, l) => a + (l.price || 0) * l.qty.reduce((x, y) => x + y, 0), 0)
/** SEVERAL LLCs, ONE PORTAL (Jon, 2026-12-08: "if they have multiple LLCs, they can add them both and attach the listings
 *  to those; they will need a different email for Guesty, so it asks them for a different email, but it is the same
 *  portal"). Each LLC is its own owner in Guesty (its own email) with its own W-9 and payout account. The first LLC's
 *  W-9 and ACH stay in `payout`; every other LLC carries its own. Homes say which LLC owns them (OOHome.entity). */
export type OOEntity = { id: string; name: string; /** the email Guesty uses for this LLC's owner account; each LLC needs a different one */ guestyEmail: string; payout?: OOPayout | null }
export type OOFile = { path: string; name: string; size: number; at: string; by: string }
// The deal sales signed: live date and management fee (lib/owner-onboard-deal).
export { cleanDeal, daysToLive, liveLabel, liveIn, feeLabel, byLiveDate, DEFAULT_FEE, type OODeal } from './owner-onboard-deal'
import type { OODeal } from './owner-onboard-deal'
export type OORecord = {
  code: string; createdAt: string; createdBy: string; updatedAt: string
  custom: OOCustom; attach: OOAttach
  home: OOHome | null
  /** The owner's other units, after the first (Jon, 2026-11-13: "if they have multiple units we should be able to add"). */
  more?: OOHome[]
  marks: Record<string, OOMark>
  ownerNotes: string
  teamNotes: string
  steps: OOStep[]
  call: OOCall
  submittedAt: string
  payout?: OOPayout | null
  /** The owner's LLCs, when there is more than one (see OOEntity). */
  entities?: OOEntity[]
  agreement?: OOFile | null
  /** Live date and management fee, set by sales when the link is made. Team only. */
  deal?: OODeal | null
  handoff?: { at: string; to: string[]; cc: string[]; error?: string } | null
  /** When the new-owner note went to the handoff list (once per owner). */
  newOwnerNoteAt?: string
  /** The linen order (Jon, 2026-11-13): approved by the team, then sent to the vendor. */
  order?: OOOrder | null
  // THE INVENTORY, CHECKED (Jon, 2026-11-13: "an option on the owner inventory section: have not ordered any inventory /
  // fully stocked… this would then trigger need to inspect the unit, which we need to do either way… a link for our team
  // to mark yes or no so we can get the actual count… on the admin side mark it owner does not want to purchase… then
  // we can generate the order list").
  /** How many of an item the owner says is there (items needed in more than one). A plain Have/Need stays in `marks`. */
  counts?: Record<string, number>
  /** The owner's one-tap answer for the whole home: nothing bought yet, or fully stocked. */
  stock?: 'none' | 'full' | ''
  /** The team's walkthrough of the unit: what is really there. `key` opens the walkthrough link without a login. */
  walk?: { key: string; counts: Record<string, number>; note?: string; by?: string; sentAt?: string; sentTo?: string[]; startedAt?: string; doneAt?: string; /** what closing it out did, for the desk */ closedNote?: string } | null
  /** The shopping list link for whoever is buying the order (Jon, 2026-11-17: "also as a link, like a shopping list
   *  that as they get they can mark"). `key` opens it without a login; `got` is what has been bought, by order-line key. */
  shop?: { key: string; got: Record<string, { at: string; by?: string }>; by?: string; openedAt?: string } | null
  /** Automatic reminders to the owner (lib/owner-onboard-remind): every one sent, and whether they are paused. */
  remind?: { paused?: boolean; log: { at: string; kind: 'start' | 'home' | 'supplies' | 'paperwork' | 'order' | 'call' | 'escalate'; about?: 'start' | 'home' | 'supplies' | 'paperwork' | 'order' | 'call'; owner: string; to?: string }[] } | null
  /** The team's call on an item that is short: not buying it. */
  decisions?: Record<string, OODecision>
  /** Every download of the filled W-9 or ACH form: who, which, when (newest first, last 200). */
  payoutLog?: { at: string; by: string; doc: 'w9' | 'ach' }[]
  /** When this onboarding last fed the attached listing's FAQ, and how many entries it has added. */
  faq?: { at: string; listingId: string; added: number }
  /** Skeleton listings Lighthouse created in Guesty for this owner (Jon 2026-12-17: "mark it in the onboarding process so
   *  we're aware of it"). Written by markGuestySkeleton. Team only. */
  guestySkeletons?: OOSkeleton[]
  linen?: { approvedAt?: string; approvedBy?: string; sentAt?: string; sentTo?: string[]; error?: string
    /** The team's own lines (Jon, 2026-11-13: "should be able to edit the linen quote"): when set, these replace the counts from the linen standard. qty is per unit. */
    rows?: { name: string; size: string; qty: number[] }[]; editedAt?: string; editedBy?: string
    /** A note that goes to the vendor with the quote request. */
    note?: string } | null
  /** The owner's sign-in (lib/owner-onboard-auth): a password hash and one-time email links. Never leaves the server. */
  auth?: OOAuth | null
  /** MORE OWNERS (Jon, 2026-11-13: "option for multiple owners… each will need portal passcode and access"). The first
   *  owner stays in `custom` and `auth`; each owner added here has their own invite, password and sign-in. */
  owners?: OOCoOwner[]
  /** The introductory email (from sales or the GM) is sent from a person's own mailbox, so the team marks it sent. */
  intro?: { at: string; by: string; from: 'sales' | 'gm' } | null
  /** The welcome email the email intake wrote and left in Jon's Gmail drafts for him to approve (Jon, 2026-12-10).
   *  Set once, so the intake never drafts it twice; `intro` is set when it is marked sent. */
  introDraft?: { id: string; at: string; to: string; box: string; by: string } | null
  /** the intake review's findings on this owner (lib/onboard-intake-review.ts); held = the welcome was not drafted */
  intakeReview?: { at: string; held: boolean; lines: string[] } | null
  /** The email that asks the owner to book the onboarding call: sent on its own once the photos and the listing are
   *  done (lib/owner-onboard-callinvite), or by hand from the desk. */
  callInvite?: { at: string; to: string[]; by: string; error?: string } | null
  /** THE 15-MINUTE INTRO CALL (Jon, 2026-12-14): booked from the welcome's link (at = when, bookedAt = when it was
   *  booked), or marked done by the team when it happened another way. Either stops the daily intro-call reminder. */
  introCall?: { at?: string; bookedAt?: string; eventUrl?: string; doneAt?: string; by?: string } | null
  archived?: boolean
  /** MARKED COMPLETE by the team (Jon 12-17: "live and active, remove them from the pending list"): off the open list even with small leftovers (e.g. no agreement file). */
  completedAt?: string; completedBy?: string
}
// WHERE THE OWNER STANDS, AT A GLANCE (Jon, 2026-11-16: "see if the onboarding email was sent or if the onboarding form
// was logged in… super visible in the main page and in the admin page… should show inventory finished and W-9 and ACH
// finished"). One small object, computed from the record on the server (it reads the sign-in data, which never leaves
// it), carried on the list's index row and on the team's view of a record.
export type OOTrack = {
  /** when the introductory email was marked sent, '' if not */ intro: string
  /** when the intake left the welcome email in Jon's drafts, '' if not */ introDraft?: string
  /** owners on the link, how many have been sent the owner-portal email, and the latest send */ owners: number; invited: number; invitedAt: string
  /** how many owners have signed in to the portal, and the latest visit */ signedIn: number; seenAt: string
  home: boolean
  /** the supplies check: 'na' when the link does not ask for it */ inventory: 'na' | 'no' | 'started' | 'done'
  /** 'na' when the link does not ask for the W-9 and bank details */ w9: boolean | 'na'; ach: boolean | 'na'
  agreement: boolean
}
export function trackOf(r: OORecord): OOTrack {
  const accs = [{ auth: r.auth }, ...(r.owners || []).map(o => ({ auth: o.auth }))]
  const latest = (xs: (string | undefined)[]) => xs.filter(Boolean).sort().pop() || ''
  const inv = accs.filter(a => a.auth?.invitedAt)
  const si = accs.filter(a => a.auth?.pass || a.auth?.activatedAt || a.auth?.lastSeenAt)
  const touched = Object.values(r.marks || {}).some(Boolean) || Object.keys(r.counts || {}).length > 0
  const ask = r.custom
  return {
    intro: r.intro?.at || '', introDraft: r.introDraft?.at || '', owners: accs.length, invited: inv.length, invitedAt: latest(inv.map(a => a.auth?.invitedAt)),
    signedIn: si.length, seenAt: latest(si.map(a => a.auth?.lastSeenAt || a.auth?.activatedAt)),
    home: !!(r.home && String(r.home.address || '').trim()),
    inventory: ask.askSupplies === false ? 'na' : r.submittedAt || r.stock ? 'done' : touched ? 'started' : 'no',
    w9: ask.askPayout === false ? 'na' : entityPayouts(r).every(e => !!e.payout?.w9), ach: ask.askPayout === false ? 'na' : entityPayouts(r).every(e => !!e.payout?.ach),
    agreement: !!r.agreement,
  }
}
/** READY FOR THE ONBOARDING CALL: the photos and the listing are both done (Jon, 2026-11-20: "once the photos and
 *  listing is created"). */
// GUESTY SKELETON MARK (Jon 2026-12-17): lib/owner-onboard-skeleton.
export { markGuestySkeleton, skeletonLabel, listingOptimized, OPT_MIN_PHOTOS, type OOSkeleton } from './owner-onboard-skeleton'
import type { OOSkeleton } from './owner-onboard-skeleton'
export const readyForCall = (r: Pick<OORecord, 'steps'>) => ['photos', 'listing'].every(k => r.steps.find(s => s.key === k)?.status === 'done')
/** The booking-link email is owed: ready, no call on the books yet, not sent before, and the onboarding is active. */
export const callInviteDue = (r: Pick<OORecord, 'steps' | 'call' | 'callInvite' | 'archived'> & { custom?: Pick<OOCustom, 'paperworkOnly'> }) => !r.custom?.paperworkOnly && readyForCall(r) && !r.call?.at && !r.callInvite?.at && !r.archived && r.steps.find(s => s.key === 'call')?.status !== 'done'
/** What the list of links shows. */
export type OOIndexRow = { /** newest Guesty skeleton Lighthouse made for this owner: day + nickname */ skeleton?: string; code: string; ownerName: string; property: string; unitLabel: string; listingId: string; createdAt: string; updatedAt: string; createdBy: string; stage: string; submitted: boolean; have: number; need: number; archived?: boolean; /** day the team marked it complete */ completed?: string
  /** Where it stands, for the team's list: each step's status in order (t/g/d), and the paperwork. */
  steps?: string; units?: number; paperwork?: boolean; agreement?: boolean; password?: boolean; /** the owner's email, lower case: how /portal finds their links */ email?: string; /** every owner's email on the link */ emails?: string[]; /** the first home's address and pin, for the properties map */ address?: string; lat?: number; lng?: number; callAt?: string; linen?: 'approved' | 'sent' | ''; /** the unit walkthrough: needed once supplies are in, then sent, then done */ walk?: 'needed' | 'sent' | 'done' | ''; /** where the owner stands (trackOf); missing on rows written before 2026-11-16 until they are rebuilt */ track?: OOTrack; /** when the home can start taking guests (YYYY-MM-DD) and the management fee, from the deal */ liveDate?: string; fee?: number | null
  /** the first check-in on any of the link's Guesty listings, when the live date has passed (added by GET /api/owner-onboarding, not stored) */ liveSince?: string }

export const DEFAULT_HOME: OOHome = { address: '', unit: '', sqft: 0, bedrooms: 0, bathrooms: 1, guests: 2, beds: { King: 0, Queen: 1, Full: 0, Twin: 0, Bunk: 0 }, sleeper: false, kitchen: true, appliances: { stove: true, oven: true, microwave: true, fridge: true, dishwasher: true }, washer: false, parking: '', access: '', wifiName: '', wifiPass: '' }

export function freshSteps(): OOStep[] { return OO_STEPS.map(s => ({ key: s.key, status: s.key === 'details' ? 'doing' : 'todo', date: '', note: '' })) }
export const stepLabel = (k: OOStepKey) => OO_STEPS.find(s => s.key === k)?.label || k
/** Where the onboarding stands: the first step not done. */
export function stageOf(r: Pick<OORecord, 'steps'>): string {
  const s = r.steps.find(x => x.status !== 'done')
  return s ? stepLabel(s.key) : 'Live'
}

const n = (v: any, lo: number, hi: number, d: number) => { const x = Number(v); return Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x * 2) / 2)) : d }
const t = (v: any, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
/** Every unit on a link, the first one first. */
export const unitsOf = (r: { home: OOHome | null; more?: OOHome[] }): OOHome[] => (r.home ? [r.home, ...(r.more || [])] : [])
/** "Unit 306", "unit 306", "#306" and "306" all become "306", so a label never reads "Unit Unit 306". */
export const bareUnit = (u: unknown) => String(u ?? '').trim().replace(/^(unit|apt\.?|apartment|#)\s*/i, '').trim()
/** "Unit 306" from any of those, or '' when there is no unit. */
export const unitWord = (u: unknown) => { const b = bareUnit(u); return b ? 'Unit ' + b : '' }
export const unitName = (h: OOHome, i: number) => unitWord(h.unit) || 'Unit ' + (i + 1)
export function cleanHome(v: any): OOHome {
  const D = DEFAULT_HOME, r = v && typeof v === 'object' ? v : {}
  const beds: Record<string, number> = {}
  for (const b of OO_BEDS) beds[b] = Math.round(n(r.beds?.[b], 0, 12, D.beds[b] || 0))
  const appliances = {} as Record<OOAppliance, boolean>
  for (const a of OO_APPLIANCES) appliances[a] = r.appliances ? !!r.appliances[a] : D.appliances[a]
  return { ...(typeof r.uid === 'string' && /^[a-z0-9]{4,12}$/.test(r.uid) ? { uid: r.uid } : {}), ...(typeof r.entity === 'string' && /^e[a-z0-9]{3,12}$/.test(r.entity) ? { entity: r.entity } : {}), address: t(r.address, 200), unit: t(r.unit, 40), sqft: Math.round(n(r.sqft, 0, 20000, 0)), bedrooms: Math.round(n(r.bedrooms, 0, 12, D.bedrooms)), bathrooms: n(r.bathrooms, 0, 12, D.bathrooms), guests: Math.round(n(r.guests, 1, 30, D.guests)),
    beds, sleeper: !!r.sleeper, kitchen: r.kitchen !== false, appliances, washer: !!r.washer, parking: t(r.parking, 200), access: t(r.access, 300), wifiName: t(r.wifiName, 80), wifiPass: t(r.wifiPass, 80),
    ...(typeof r.listingId === 'string' && /^[A-Za-z0-9]{6,40}$/.test(r.listingId.trim()) ? { listingId: r.listingId.trim() } : {}),
    ...(Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng)) && r.lat !== '' && r.lat != null && Math.abs(Number(r.lat)) <= 90 && Math.abs(Number(r.lng)) <= 180 && !(Number(r.lat) === 0 && Number(r.lng) === 0) ? { lat: Number(r.lat), lng: Number(r.lng) } : {}) }
}

/** Every LLC with its W-9 and ACH (the first LLC's are `payout`). One plain entry when there is no LLC list. */
export function entityPayouts(r: Pick<OORecord, 'payout' | 'entities'>): { id: string; name: string; guestyEmail: string; payout: OOPayout | null }[] {
  const es = r.entities || []
  if (es.length < 2) return [{ id: es[0]?.id || '', name: es[0]?.name || '', guestyEmail: es[0]?.guestyEmail || '', payout: r.payout || null }]
  return es.map((e, i) => ({ id: e.id, name: e.name, guestyEmail: e.guestyEmail, payout: (i === 0 ? r.payout : e.payout) || null }))
}
/** Which LLC owns a home: its own, else the first. */
export const entityOfHome = (r: Pick<OORecord, 'entities'>, h: OOHome) => (r.entities || []).find(e => e.id === h.entity) || (r.entities || [])[0] || null
const entityHints = (r: OORecord) => (r.entities || []).length < 2 ? [] : entityPayouts(r).map(e => ({ id: e.id, name: e.name, guestyEmail: e.guestyEmail, payout: payoutHints(e.payout) }))

/** The payout details without anything encrypted: hints only. */
export function payoutHints(p?: OOPayout | null) {
  if (!p) return null
  const { tinEnc, ...w9 } = p.w9; const { routingEnc, accountEnc, ...ach } = p.ach
  void tinEnc; void routingEnc; void accountEnc
  return { w9, ach, sign: { name: p.sign.name, at: p.sign.at }, by: p.by || 'p' }
}
/** The owner's view: no team notes, no internal fields, nothing encrypted. */
export function ownerView(r: OORecord) {
  const { teamNotes, createdBy, guestySkeletons, completedAt, completedBy, payout, entities, agreement, handoff, auth, linen, order, faq, payoutLog, owners, walk, decisions, remind, shop, deal, callInvite, ...rest } = r
  void deal; void callInvite; void owners; void entities; void walk; void decisions; void remind
  void payoutLog; void faq; void guestySkeletons; void completedAt; void completedBy; void teamNotes; void createdBy; void agreement; void handoff; void linen
  // the owner sees the order list only once the team has sent it
  // the home's place, so the owner page can fill an empty home form from it (the deal itself stays internal)
  const place = { address: deal?.address || '', liveDate: deal?.liveDate || '' }
  return { ...rest, place, order: order && order.status !== 'draft' ? { ...order, basis: undefined, got: order.review?.self ? Object.keys(shop?.got || {}) : undefined } : null, hasPassword: !!auth?.pass, payout: payoutHints(payout), entities: entityHints(r), custom: { ...r.custom, ownerEmail: '', ownerPhone: '' } }
}
/** The team's view: everything but the ciphertext. */
export function teamView(r: OORecord) { const { auth, owners, ...rest } = r; /* the walkthrough key stays: the team copies its link */ const acc = (a?: OOAuth | null) => ({ hasPassword: !!a?.pass, invitedAt: a?.invitedAt || '', activatedAt: a?.activatedAt || '', lastSeenAt: a?.lastSeenAt || '' }); return { ...rest, owners: (owners || []).map(o => ({ id: o.id, name: o.name, email: o.email, phone: o.phone, access: acc(o.auth) })), payout: payoutHints(r.payout), entities: entityHints(r), ownerAccess: { hasPassword: !!auth?.pass, invitedAt: auth?.invitedAt || '', activatedAt: auth?.activatedAt || '', lastSeenAt: auth?.lastSeenAt || '' }, track: trackOf(r) } }

/** A US bank routing number: nine digits with a valid checksum. */
export function routingOk(v: string): boolean {
  const d = String(v || '').replace(/\D/g, '')
  if (d.length !== 9) return false
  const n = d.split('').map(Number)
  return (3 * (n[0] + n[3] + n[6]) + 7 * (n[1] + n[4] + n[7]) + (n[2] + n[5] + n[8])) % 10 === 0
}
