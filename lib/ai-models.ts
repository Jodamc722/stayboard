// WHICH MODEL DOES WHICH JOB — one registry, editable from Users & admin without a deploy.
//
// Jon, 2026-09-09: "create a setting where we can update the model that performs this task."
//
// Every AI call in the app is one of the TASKS below. Each task has a default (what the cost pass
// on 2026-09-09 chose) and can be overridden in app_settings under AI_MODELS_KEY. Code asks
// `modelFor('sentiment')` and gets the override if there is one, the default if not. The read is
// cached in memory for a minute per server instance, so a change on the settings page reaches every
// call within about a minute and costs nothing per request.
//
// The tiers, so the setting page can say what a change means:
//   UPDATED 2026-11-09 (Jon: "the model selection is not up to date on Lighthouse") against the
//   Claude Platform models page: Opus 5.5 and Sonnet 5.5 are current; Fable 5.1 is priced $10/$50.
//   fable   — Fable 5.1. The Mythos-class tier above Opus; the judgement calls (Jon, 2026-09-09:
//             "make sure the suggestions use fable to determine real things to focus on"). $10 / $50.
//   opus    — Opus 5.5 (was Opus 4.8). Deepest reasoning of the everyday tiers. $4 in / $20 out per
//             million tokens — cheaper than Opus 4.8 was ($5/$25).
//   sonnet  — Sonnet 5.5 (was Sonnet 5). Very strong, the workhorse. $2 / $10.
//   sonnet-prev — Sonnet 5 (was Sonnet 4.6). The previous Sonnet, same price; kept as an option and as
//             the fallback for an account that cannot see Sonnet 5.5.
//   haiku   — Haiku 5.5 (was Haiku 4.5 until 2026-10-29). Fast and cheap for classification and short
//             answers. $0.10 / $0.50 — a tenth of Haiku 4.5. lib/ai-usage adapts the request (no
//             sampling params, low effort) so callers written for 4.5 need no change.
//
// RULE FOR CHOOSING: put the money where a miss has a cost. A flagged guest, a review reply, the
// words on a listing, an owner report — those are read by someone who decides something. A reworded
// task title is not. Eve is the exception in both directions: she reasons across tools for many
// turns, so she gets the deepest model AND the prompt cache that makes it affordable.
import 'server-only'
import { getSetting } from '@/lib/app-settings'

export const AI_MODELS_KEY = 'ai_models'

export type ModelTier = 'fable' | 'opus' | 'sonnet' | 'sonnet-prev' | 'haiku'
export const MODEL_IDS: Record<ModelTier, string> = {
  fable: 'claude-fable-5-1',
  opus: 'claude-opus-5-5',
  sonnet: 'claude-sonnet-5-5',
  'sonnet-prev': 'claude-sonnet-5',
  haiku: 'claude-haiku-5-5',
}
export const MODEL_LABEL: Record<ModelTier, string> = {
  fable: 'Fable 5.1', opus: 'Opus 5.5', sonnet: 'Sonnet 5.5', 'sonnet-prev': 'Sonnet 5', haiku: 'Haiku 5.5',
}
/** $ per million tokens, in / out — for the settings page to show what a change costs. */
export const MODEL_PRICE: Record<ModelTier, { in: number; out: number }> = {
  fable: { in: 10, out: 50 }, opus: { in: 4, out: 20 }, sonnet: { in: 2, out: 10 }, 'sonnet-prev': { in: 2, out: 10 }, haiku: { in: 0.1, out: 0.5 },
}
/** If the account cannot see a tier's model id, the call retries once on this one (lib/anthropic-call). */
export const MODEL_FALLBACK: Record<ModelTier, string> = {
  fable: MODEL_IDS.opus, opus: 'claude-opus-5', sonnet: MODEL_IDS['sonnet-prev'], 'sonnet-prev': 'claude-sonnet-4-6', haiku: 'claude-haiku-4-5-20251001',
}

export type AiTask = {
  key: string
  title: string
  what: string          // what the model is asked to do
  matters: string       // who reads the output, and what a bad one costs
  def: ModelTier
  group: 'Guests' | 'Eve' | 'Listings & reports' | 'Operations' | 'Background' | 'Garden Hotel'
  /** true = the call runs on a schedule with nobody watching; cost per day, not per click */
  background?: boolean
  /** Until this task has a tier of its own set here, it runs on this other task's tier. */
  inherit?: string
}

export const AI_TASKS: AiTask[] = [
  // ── Eve ──
  // THE COST PASS OF 2026-09-15. Eve was the Anthropic bill, and not because she is used a lot —
  // she is used about four times a day and averages 2.6 turns. She was the bill because each call
  // is roughly 100,000 tokens (tool schemas, the atlas, memories, tool results) and it was ALL
  // paying Opus list price.
  //
  // The reason the prompt cache was not saving us: it lives for five minutes. Four conversations
  // spread across a working day means nearly every call is a cache MISS, writing a fresh 100k
  // prefix at full price and never reading it back. Caching is a real win inside one conversation
  // and does nothing at all between them, which is exactly the pattern Eve has.
  //
  // So the lever is price per token, not calls and not turns. Sonnet 5 is $2/$10 against Opus
  // 4.8's $5/$25 for the same 100k — and orchestrating tools and summarising what they return is
  // what Sonnet is good at. Reverse it in Users & admin in ten seconds if her judgement slips.
  // QUICK QUESTIONS ON THE SMALL MODEL (Jon, 2026-11-09: "fix the Eve chat, make it more efficient
  // and cheaper"). A plain lookup ("who cleans 1105 tomorrow", "what's the door code process") runs
  // here; anything that asks for judgement — why, compare, plan, money, a report — goes to 'eve'.
  // A quick question that turns into a long tool hunt moves up to 'eve' after four rounds.
  { key: 'eve-fast', title: 'Eve — quick questions', group: 'Eve', def: 'haiku',
    what: 'Short lookups and how-to questions in Eve chat, Slack and Telegram.',
    matters: 'Most of what people ask Eve. A fraction of the price of the full model; hard questions still go to Eve’s main model.' },
  { key: 'eve', title: 'Eve — chat & Telegram', group: 'Eve', def: 'sonnet',
    what: 'Answers questions by reasoning across up to sixteen tool calls: reservations, tasks, money, Slack, the web.',
    matters: 'Jon and the managers act on what she says. Every call is large, so the tier is where the money is.' },
  // ── The Garden Hotel ── (Jon, 2026-09-28: "new business, new model"). Adam is the hotel's own
  // agent with his own memory and chat log; he starts on the newest Sonnet, changeable here.
  { key: 'adam', title: 'Adam — the Garden Hotel\'s agent', group: 'Garden Hotel', def: 'sonnet',
    what: 'Answers hotel questions from the garden_* tables (today, rooms, cleans, calls, verifications, reports) and remembers what he is taught about the hotel.',
    matters: 'The hotel team acts on what he says. Separate brain from Eve by design.' },
  { key: 'eve-review', title: "Eve — the operator's review", group: 'Eve', def: 'fable',
    what: 'Once a week (and on demand from chat or the Review tab) reads one evidence pack — the week\'s KPI tiles vs last week, anomalies, sweep findings, open audits, Slack items, glitches, low reviews, checklist ticks, app usage, her own track record — and writes what moved and why, three to six ranked plans, critiques of checklists, pages and automations, and at most four questions the data cannot answer.',
    matters: 'This is the plan Jon reads on Monday morning and the plans he accepts get graded. One large call a week; the top tier is where the reasoning lives, and a weak review is a wasted week.' },
  // THE MONDAY QUALITY AUDIT (2026-09-29, 04 F42b). lib/eve/quality-audit billed as `eve-review`, so its
  // cost hid inside the operator review's row. Its own key, same pattern as `slack-watch`: until a tier
  // is set for it here it runs on whatever `eve-review` runs on, exactly as before.
  { key: 'quality-audit', title: 'Eve — Monday quality audit', group: 'Eve', def: 'fable', inherit: 'eve-review',
    what: 'Rides the Monday review: one call over a 90-day quality pack that names the three weaknesses costing reviews, each with evidence, a root cause, an action and a metric.',
    matters: 'Its plans are graded in 21 days. Runs on the operator review\'s model until a tier is set here.' },
  { key: 'eve-vision', title: 'Eve — reading photos', group: 'Eve', def: 'sonnet',
    what: 'Looks at unit photos and describes condition, damage, staging.',
    matters: 'Feeds inspection notes; a wrong read sends a cleaner back for nothing.' },
  // PARKING — THE SCANNER (Jon, 2026-10-26: "scanner type mode, quick, scan multiple"). One call per
  // car: the plate, state, make, model, colour and how sure it is. Rides eve-vision's tier until one
  // is set here — a cheaper tier is a fair trade for speed in the lot if its reads hold up.
  { key: 'plate-read', title: 'Parking — reading a plate', group: 'Guests', def: 'sonnet', inherit: 'eve-vision',
    what: 'Reads one photo of a parked car on the staff lot link: plate characters, state, make, model, colour, with a confidence.',
    matters: 'A misread plate flags the wrong car; an unreadable one just asks for another shot.' },
  // DIRECT BOOKING ID CHECK (Jon, 2026-10-13). One call per booking attempt on /book: reads the ID and
  // the selfie and says retake / pass / desk-review. Never decides on face similarity alone.
  { key: 'direct-booking-id', title: 'Direct booking — ID + selfie check', group: 'Guests', def: 'sonnet',
    what: 'On the public booking page, looks at the guest\'s ID photo and selfie: is it a real, unexpired government ID, does the name match the booking, is there a live face in the selfie.',
    matters: 'Too strict loses a booking; too loose lets an unverified guest in. Face resemblance is only ever a flag for the desk.' },
  // THE ID LINK READS THE ID (Jon, 2026-10-21: "verifying that it matches the reservation name … if
  // photo added but unsure flag to check"). Same check as the booking page, on the link a Vrbo /
  // Direct / Google guest gets before arrival; one call per submission, one per desk re-check.
  { key: 'guest-id-link', title: 'ID link — read the ID against the booking', group: 'Guests', def: 'sonnet', inherit: 'direct-booking-id',
    what: 'Reads the ID photo and selfie a guest sends through the verification link: real current ID, the name on it against the booking, a live face. Verified only when they agree; otherwise flagged for the desk.',
    matters: 'A wrong pass lets the wrong person into a unit; a wrong flag costs the desk thirty seconds. It errs toward the flag.' },
  // ASK OR DELEGATE ON A BOARD CARD (Jon, 2026-12-12; lib/board-prompt.ts). The route call runs only when no
  // keyword in the work-type table matched; the answer call is Eve replying to a question typed on a card.
  // A SAFETY PAGE IS AN INCIDENT HAPPENING NOW (Jon, 2026-12-14; lib/safety-incident.ts). Only on guest issues whose words
  // pass the safety prefilter: is it injury, lockout, leak, fire, walk-in or security, and is it happening now?
  { key: 'safety-check', title: 'Guest issue — is it a safety incident now?', group: 'Operations', def: 'haiku', background: true,
    what: 'Reads a guest issue that mentions a safety word and decides if it is one of injury, lockout, leak, fire, walk-in or security happening now.',
    matters: 'A wrong no could leave a real emergency as an ordinary issue, so if the check cannot run the old word rule decides. A wrong yes pages customer care for nothing.' },
  // SPANISH BRIEF FREE TEXT (Bree, 2026-12-18; lib/brief-free-text.ts): one call per Spanish Field Run for the lines
  // written in English (recap, inspection reason, DECIDE why, guest issue).
  { key: 'brief-translate', title: 'Spanish Field Run — translate the free text', group: 'Operations', def: 'haiku', background: true,
    what: 'Translates the free-text lines of a Spanish morning brief (recap, reasons, issue notes) in one batch, keeping units, names and numbers as written.',
    matters: 'The Spanish readers act on these lines. A bad or failed reply leaves that line in English; a line whose tags or numbers changed is not used.' },
  { key: 'board-route', title: 'Board card — pick the agent for a job', group: 'Operations', def: 'haiku', background: true,
    what: 'When a job typed on a board card matches no work-type word, picks which agent should take it and says why in a few words.',
    matters: 'A wrong pick costs one tap on Change. A few hundred tokens a call, only on the jobs the word table missed.' },
  { key: 'board-ask', title: 'Board card — Eve answers a question', group: 'Operations', def: 'sonnet', background: true,
    what: 'Answers a question typed on a board card from the card, its notes and the agent activity on it.',
    matters: 'Jon reads it right away in the drawer. It answers only from the card; anything it cannot see it says so.' },
  { key: 'learn', title: 'Eve — nightly learning pass', group: 'Background', def: 'sonnet', background: true,
    what: 'Summarises 30 days of guest messages and reviews into FAQs and complaint themes.',
    matters: 'Shapes what Eve knows tomorrow. Runs once a night.' },
  // THE SLACK READER (2026-09-28 audit, F41). The hourly pass over the team rooms (lib/eve/slack-watch)
  // billed as `learn`, so its cost hid inside the nightly row. It has its own key now; until a tier is
  // set for it here it runs on whatever `learn` runs on, exactly as before.
  { key: 'slack-watch', title: 'Eve — reading the Slack rooms', group: 'Background', def: 'sonnet', background: true, inherit: 'learn',
    what: 'Every hour, reads what was said in the team rooms since the last pass (only messages a free filter kept) and returns the open loops — promises, problems, questions, guest asks — and the facts worth keeping. Up to eight calls an hour.',
    matters: 'This is the open-loops list and what she learns from the rooms. A weak model misses loops or invents them; the cost is per hour, not per question.' },
  // THE LEARNING AUDIT (2026-09-21). Jon: "how do we audit and ensure Eve is really learning?"
  // Two tiny calls per taught fact: one turns the memory into a question with an expected answer
  // when it is filed, one judges her tool-less answer against it when the probe comes due. Both
  // are classification-sized; the expensive part (her own answer) is billed to 'eve'.
  { key: 'probe-writer', title: 'Eve — learning probe writer', group: 'Background', def: 'haiku', background: true,
    what: 'Turns a memory Jon taught her into one test question and the answer it should get ("Who cleans Park Towers?" → "an outside vendor crew, not our roster").',
    matters: 'One call per taught fact, a few hundred tokens. A weak question makes a probe too easy; nothing reaches a person.' },
  { key: 'probe-judge', title: 'Eve — learning probe judge', group: 'Background', def: 'haiku', background: true,
    what: 'Reads her tool-less answer to a probe next to the expected answer and says pass or fail, with one line why.',
    matters: 'Decides the retention number on the Learning tab. Up to fifteen calls a night, each a few hundred tokens.' },
  // THE ANSWER CHECK (2026-11-10, lib/eve/evals.ts). Retention asks "does she still know what she was
  // told" with tools off; this asks "does she answer a real question correctly" with her read-only
  // tools on. Approved questions only, at most twenty a run, weekly and on demand. Both keys are
  // automatic (not on the interactive list), so the automatic daily cap stops them.
  { key: 'eval-run', title: 'Eve — answer check (asking the questions)', group: 'Background', def: 'sonnet', background: true, inherit: 'eve',
    what: 'Asks up to twenty approved questions through Eve’s real chat loop with only her read-only tools, once a week and when an admin presses Run now. Her model choice inside the loop is unchanged; this key is what the run is metered as.',
    matters: 'Decides the answer-accuracy number on How Eve is doing. Each question is a full Eve answer, so a run costs about what twenty chat questions cost.' },
  { key: 'eval-judge', title: 'Eve — answer check (the judge)', group: 'Background', def: 'haiku', background: true, inherit: 'probe-judge',
    what: 'Reads her answer next to the approved expected answer — or, for a seeded question, the method it must follow (which tools, which caveats) — and says pass or fail with one line why.',
    matters: 'Up to twenty small calls a run. A lenient judge flatters the accuracy number; nothing reaches a person or a guest.' },
  // THE LIVING MIND (2026-09-23, lib/eve/brain.ts). Jon: "operate like a neural network … constantly
  // updating, learning, improving." Two or three calls a night: the reflection on yesterday, today's
  // checkable predictions, and one read of every building for the dossiers.
  { key: 'eve-brain', title: 'Eve — nightly reflection & predictions', group: 'Background', def: 'sonnet', background: true,
    what: 'Each night reads a digest of yesterday next to the beliefs it touches and writes her journal, the patterns worth keeping, which beliefs the day bore out or contradicted; makes today\'s checkable calls (late cleans, guest issues) against the base rate; and writes a two-line read of each building for the dossiers.',
    matters: 'This is how her confidence in what she believes moves. Three calls a night; a weak model here learns the wrong lessons slowly.' },
  // RECALL (2026-09-28, lib/eve/memory.ts rerankByQuestion). Before an answer, reads the question
  // next to the thirty-odd memories that share words with it and picks the ones a colleague would
  // want in mind. Word overlap alone loaded the same sixty heavy lines every turn; 0.4% were used.
  // Learning PR 2 (2026-12-10): one call per qualifying cluster of edits, nightly, at most 5 per agent.
  // Lighthouse revamp PR 1 (2026-12-10): the 2-3 sentence summary on top of the Glitches board, cached 10 min.
  // Lighthouse revamp PR 6 (2026-12-10): the 2-3 sentence summary on top of Claims; the phrasing is cached by its facts.
  { key: 'claims-summary', title: 'Claims — the summary on top of the board', group: 'Background', def: 'haiku', background: true,
    what: 'Rewrites the claims board\'s counts (likely ready to close, waiting on the channel and the oldest wait, still to file, HK reports to review) as two or three plain sentences. Rephrased only when the counts change, at most every 10 minutes.',
    matters: 'One short call when the counts change. If the model fails or adds a number the board did not give it, the plain count line shows instead. It changes no claim.' },
  // Lighthouse revamp PR 5 (2026-12-10): the 2-3 sentence summary on top of Properties, cached 10 min.
  { key: 'properties-summary', title: 'Properties — the summary on top of the page', group: 'Background', def: 'haiku', background: true,
    what: 'Rewrites the Fix next facts (units with a fix worth a point, the biggest clusters by building, new units being set up) as two or three plain sentences. Cached 10 minutes.',
    matters: 'One short call per 10 minutes at most. If the model fails or adds a number the page did not give it, the plain line shows instead. It changes no listing.' },
  // Lighthouse revamp PR 4 (2026-12-10): the 2-3 sentence summary on top of the owner onboarding list, cached 10 min.
  { key: 'owner-onboard-summary', title: 'Owner onboarding — the summary on top of the list', group: 'Background', def: 'haiku', background: true,
    what: 'Rewrites the list\'s facts (owners past their live date and why, paperwork owed and when the next reminder goes, who needs a call) as two or three plain sentences. First names only. Cached 10 minutes, rebuilt after any owner-onboarding change.',
    matters: 'One short call per 10 minutes at most. If the model fails or adds a number the list did not give it, the plain line shows instead. Nothing is sent to owners.' },
  { key: 'glitch-summary', title: 'Glitches — the summary on top of the board', group: 'Background', def: 'haiku', background: true,
    what: 'Rewrites the board\'s counts (open, past due, guests in house, likely to close, refunds waiting, issues Eve heard) as two or three plain sentences. Cached 10 minutes, rebuilt after any glitch change.',
    matters: 'One short call per 10 minutes at most. If the model fails or adds a number the board did not give it, the plain count line shows instead.' },
  // Lighthouse revamp PR 1b (2026-12-10): a question typed in the Glitches search box.
  { key: 'glitch-ask', title: 'Glitches — answering a question in the search box', group: 'Background', def: 'haiku', background: true,
    what: 'When someone types a question ("AC issues at Eden this month?") in the Glitches search, reads up to 250 matching glitches (unit, category, status, date, a short line of the overview) and answers in one or two sentences with the cards it used. Read-only.',
    matters: 'One call per question asked. The cards it names are checked against the ones it was given.' },
  // Lighthouse revamp PR 2 (2026-12-10): the Ask box on Today.
  { key: 'today-ask', title: 'Today — answering a question in the Ask box', group: 'Background', def: 'haiku', background: true,
    what: 'When someone asks about today on the Today page ("who is late?", "what is at risk at Eden?"), reads the day picture they are allowed to see (cleans, glitches, claims, calls, team) and answers in a few sentences. It can draft a note for the person to send themselves; it never sends anything.',
    matters: 'One call per question, at most 15 a minute per person. Rows the person cannot open are never sent to the model.' },
  // ASK THE SCHEDULER (Jon, 2026-12-16: "please assign an inspection for every unit at 17 West and assign it to a
  // person … then asks: 'Would you like to assign 17 West 403, 407, 408, 409 to Guillermo?'").
  { key: 'schedule-prompt', title: 'Scheduler — reading an "Ask the scheduler" request', group: 'Operations', def: 'haiku',
    what: 'Reads one sentence typed in the Scheduler ("an inspection for every unit at 17 West to Guillermo next week") and returns only its parts as JSON: task type, building or units, person, and when. Units, dates and people are then worked out by plain code from the calendar and the Breezeway roster; nothing is created until a person presses Yes.',
    matters: 'A few hundred tokens per request. If it is unavailable a keyword reader takes over; a misread shows up in the proposal the person checks before anything is created.' },
  { key: 'learning-trainer', title: 'Trainer — proposing a house rule from repeated edits', group: 'Background', def: 'haiku', background: true,
    what: 'Nightly, after the memory fade: reads a cluster of 3+ edits people made to one agent\'s drafts and proposes ONE rule (or none). The rule waits for a person\'s approval on /learning; nothing goes live by itself.',
    matters: 'A few hundred tokens per cluster, at most 5 clusters per agent per night. A weak model here proposes vague rules, which people reject; it cannot change what agents do on its own.' },
  { key: 'memory-recall', title: 'Eve — choosing what to remember for a question', group: 'Background', def: 'haiku', background: true,
    what: 'Given the question and up to 36 candidate memories, returns the numbers of the ones that would change or sharpen the answer. Runs once per turn, capped at six seconds; if it fails the word-overlap order stands.',
    matters: 'A few hundred tokens per turn. This is what turns 300 stored memories into the three that matter right now; a weak model here makes her forgetful, not wrong.' },
  // THE EXPECTATIONS DESK (2026-09-28, lib/eve/expectations.ts). Reads 45 days of reviews, guest
  // messages and flagged threads per building and writes the notes for CS and admin: what guests
  // keep being surprised by, and the sentence for the listing, rules or pre-arrival message that
  // would have spared them.
  { key: 'expectations', title: 'Eve — expectation notes for CS and admin', group: 'Eve', def: 'sonnet', background: true,
    what: 'One call a week over the evidence pack (reviews of every rating, inbound guest messages that ask or complain about things upfront copy should cover, unhappy threads). Returns up to twelve notes: building, theme, what guests hit, their words, the gap, where the fix belongs and the proposed copy.',
    matters: 'The copy it proposes is what a person pastes into the listing or the pre-arrival message. A weak model writes vague notes nobody acts on; nothing reaches a guest without a person.' },
  // THE SCHEDULED TWINS (2026-11-10, lib/ai-budget-rules AUTO_TWIN). The same work as the key each one
  // inherits from, when a schedule does it and nobody is waiting: it bills under its own key so it
  // stops at the automatic daily cap, while the person's button keeps going to the total cap. Each
  // runs on its parent's tier until one is set for it here.
  { key: 'expectations-auto', title: 'Eve — expectation notes (the Monday run)', group: 'Background', def: 'sonnet', background: true, inherit: 'expectations',
    what: 'The same weekly evidence-pack call as the expectations desk, when the Monday schedule runs it rather than a person pressing Run.',
    matters: 'Counts against the automatic daily cap. A run stopped by the cap can be started by hand from the Eve tab → Expectations.' },
  { key: 'leadership_notes', title: 'Tasks & Projects: meeting notes into proposed tasks', group: 'Operations', def: 'sonnet', background: false,
    what: 'Reads pasted meeting notes and proposes action items for Tasks & Projects; each is approved by a person before it exists.',
    matters: 'Leadership reads the list once and approves or skips each line. A weak model invents tasks or misses the commitment that mattered.' },
  // FILE READING (2026-09-29, lib/files/extract.ts). Jon: "Adam and Eve should have file upload…
  // for learning or reference for handbooks, SOPs". A PDF (typed or scanned) or a photo of a page
  // is transcribed to text once, at upload, so the agents can search and quote it.
  // Sales projections reader (Jon, 2026-11-11): a sheet, deck, PDF or screenshot of projections, or a
  // building's website, read into unit types and figures for the Projections library.
  { key: 'sales-read', title: 'Sales — reading projection sheets and building websites', group: 'Listings & reports', def: 'sonnet',
    what: 'Reads an uploaded projection sheet, deck, PDF or screenshot (or a building website) into unit types with yearly, monthly, nightly and occupancy figures.',
    matters: 'These figures go in front of owners. A weak model misreads a column; every figure is shown for review before it is saved. One call per upload or scan.' },
  { key: 'file-read', title: 'Adam & Eve — reading uploaded files', group: 'Background', def: 'sonnet', background: true,
    what: 'Transcribes an uploaded PDF or image of a document into faithful markdown (headings, lists, tables kept) so it can be filed, searched and learned from.',
    matters: 'What the agents quote as written policy is this transcription. A weak model drops lines; a missing line in an SOP is a rule nobody follows. One call per upload.' },
  // Cleaning invoices (Jon, 2026-11-05): the office uploads a vendor invoice, the model reads its lines.
  { key: 'clean-invoice-read', title: 'Cleaning invoices — reading the lines', group: 'Operations', def: 'sonnet',
    what: 'Reads an uploaded cleaning invoice (PDF, photo or spreadsheet) into lines: date, unit, service, amount, plus the vendor, number and period.',
    matters: 'Every line is then checked against the cleans on record. A misread unit or date becomes a false flag the office has to clear by hand. One call per upload.' },
  // The owner letter for a walk (Jon, 2026-12-04: "I don't understand the issues at all. Can we make it clean and easy to understand").
  { key: 'walk-plain', title: 'Walk letter — the flagged lines in plain words', group: 'Operations', def: 'sonnet', background: true,
    what: 'Reads the lines a walker flagged on a property walk (the checklist line, the answer, the note, two photos a line) and writes each as a short title and a sentence an owner can read, says which were fixed and which are the same as an item already open.',
    matters: 'The words go into the weekly letter to the owners and onto their live list of open items. Both are drafts a person approves, and a guess is marked for a person to reword. One call per walk, about twenty small photos.' },
  // Vendor work (Jon, 2026-12-02): the receipt attached to an owner charge is read for who did the work.
  { key: 'vendor-receipt-read', title: 'Vendors — reading a receipt for who did the work', group: 'Operations', def: 'haiku', background: true,
    what: 'Reads page one of the receipt or invoice attached to an owner statement charge: the business that issued it, its phone and email, the invoice number, the date, the total and what was done. Says whether it is an outside vendor, a shop receipt or our own staff.',
    matters: 'The name is matched to the vendor list to build each vendor\'s work history. A misread name lands under "On receipts, not on the list" for a person to sort, so a weak read costs a tap, not a wrong record. Thirty an hour while the back-fill runs, then only new statement lines.' },
  // Team scorecard (Jon, 2026-12-08): "remove reviews that were clearly out of her control".
  { key: 'review-clean-fault', title: 'Team scorecard — was a low cleanliness rating about the clean?', group: 'Operations', def: 'haiku', background: true,
    what: 'Reads each low (4 or under) Airbnb cleanliness rating with its tags, comment, public review and private feedback, in any language, and says whether it was about the departure clean or about something the housekeeper could not control (repairs, broken appliances, pests, the building, noise, mid-stay cleaning, a dispute).',
    matters: 'A "not her clean" verdict takes the rating off that housekeeper\'s scorecard. A manager sees every removed rating with its reason and can put it back, so a wrong call costs a tap. A few dozen ratings a month, read once each.' },
  // Email review (Jon, 2026-11-23): an email forwarded to jon+review@ is read with its attachments.
  { key: 'email-review', title: 'Email review — what it is, the documents, the steps', group: 'Operations', def: 'sonnet', background: true,
    what: 'Reads an email forwarded or copied to jon+review@stay-hospitality.com, with its PDFs, photos, Word and Excel files and the earlier messages of the conversation, and writes what it is, the answer to what Jon asked, what each document is and the steps needed. The answer goes to Jon only.',
    matters: 'Jon acts on the steps. A weak model misreads a date or an amount on a document, or invents a step. One call per email, at most 25 a day.' },
  // Onboarding by email (Jon, 2026-12-08): the email that brings in a new owner, read with its signed agreement.
  { key: 'onboard-mail', title: 'Onboarding by email — the new owner from the email and agreement', group: 'Operations', def: 'sonnet', background: true,
    what: 'Reads an email sent or copied to jon+onboarding@stay-hospitality.com, with the earlier messages and the attached agreement, and picks out the owner, their email and phone, the property, the number of units, the management fee, the live date and whether the agreement is signed.',
    matters: 'Lighthouse adds the owner to Owner onboarding from this and asks the salesperson for what is missing. A misread email or fee lands on the onboarding record, where the team sees it before anything goes to the owner. One call per email, at most 25 a day.' },
  // The Chief of Staff email (Jon, 2026-12-10): which agent takes a team email sent to eve@.
  { key: 'cos-mail', title: 'Chief of Staff email — which agent takes it', group: 'Operations', def: 'haiku', background: true,
    what: 'Reads one team email sent to eve@stay-hospitality.com, with its PDFs and photos, and picks the agent lane it belongs to, a short title and summary, and whether it is an owner handoff for onboarding.',
    matters: 'The email lands on that agent\'s lane of the Agent desk, where Jon sees it. A wrong lane is moved by hand. One call per email, at most 40 a day.' },
  // Boards (Jon, 2026-12-11): the Claude line on an email card of a person's own board.
  { key: 'boards-summary', title: 'Boards — where an email card stands', group: 'Operations', def: 'haiku', background: true,
    what: 'Reads the email thread behind one card on a person\'s board and writes 2–4 sentences: who said what last, what is open, whose move it is.',
    matters: 'Only the board\'s owner reads it, beside the email link. A weak line costs a click into the thread. Runs only when the thread has a new message, at most 8 cards a board an hour, 7 AM–7 PM.' },
  // GM desk (Jon, 2026-12-23): Jon's email sorted into piles, a second pass checking it, and edits he asks for.
  { key: 'gm-desk-sort', title: 'GM desk — sorting Jon\'s email', group: 'Operations', def: 'sonnet', background: true,
    what: 'Reads one email thread from Jon\'s inbox and puts it in a pile (needs you, look into, waiting, close, notification, noise) with one line on what it is, what to do, a short plan and a reply draft.',
    matters: 'Only Jon sees it, on the GM desk. A wrong pile hides something that needs him; the checker pass catches most. At most 25 threads a run, only threads that changed.' },
  { key: 'gm-desk-audit', title: 'GM desk — checking the sort', group: 'Operations', def: 'haiku', background: true,
    what: 'Sorts the same thread again without seeing the first answer. Where the two differ, the thread goes to the more urgent pile and the card says so.',
    matters: 'The safety net for the sort. One short call a thread.' },
  { key: 'gm-desk-draftcheck', title: 'GM desk — checking a reply draft', group: 'Operations', def: 'sonnet', background: true,
    what: 'Reads a reply draft next to the thread and the Lighthouse facts it was given, and checks every fact has a source, nothing is promised that Jon did not say, and no time has passed or clashes.',
    matters: 'A draft that fails is not shown (the item still is), so Jon never gets a weak or wrong reply. One short call per drafted reply.' },
  { key: 'gm-desk-edit', title: 'GM desk — changing a draft as Jon asks', group: 'Operations', def: 'sonnet',
    what: 'Rewrites a reply draft, plan, owner or due date on one desk item the way Jon asks in the box under it.',
    matters: 'Jon reads the result before anything goes anywhere. It cannot approve, add an address or add a dollar amount.' },
  // And what Adam takes from a document: the rules he files as memories.
  { key: 'adam-study', title: 'Adam — learning from an uploaded file', group: 'Garden Hotel', def: 'sonnet', background: true,
    what: 'Reads one uploaded hotel document and lists the rules and facts it states, which become Adam\'s memories.',
    matters: 'These become what Adam believes about the hotel. One call per upload.' },
  // INVESTIGATION (2026-09-30, lib/eve/investigate.ts). Jon: "Eve needs more human-like thinking than
  // this triggers, this triggers". Reads a Slack report with its thread, every Breezeway task and glitch
  // on every unit it could mean, and the guest in the unit, and says which task / glitch / unit belong
  // to it and why. A linked task in the message never reaches the model.
  { key: 'eve-investigate', title: 'Eve — tying a Slack report to its task and glitch', group: 'Eve', def: 'sonnet', background: true,
    what: 'For an open Slack report with no link in it: reads the thread, the tasks and glitches on every unit the report could mean, and the lessons the team has taught her about matching, and returns the matching task / glitch / unit with a confidence and the reasoning. At most six a sweep, and never twice on the same candidate set.',
    matters: 'This is how a report closes itself when the fix is done, and what her nudges say about where things stand. A weak model links the wrong task; below 0.7 confidence it is only a suggestion.' },
  { key: 'eve-investigate-auto', title: 'Eve — tying a Slack report to its task (the hourly pass)', group: 'Background', def: 'sonnet', background: true, inherit: 'eve-investigate',
    what: 'The same judgement as above, made by the hourly Slack pass: at most six a sweep. Every investigation runs here today — nothing calls it from a button.',
    matters: 'Counts against the automatic daily cap, so the hourly pass cannot spend what is kept for people asking Eve questions.' },
  // PLAN WITH EVE (2026-09-30, app/api/projects/plan). Jon: "help us just communicate what we want,
  // and then you organize it, structure it, and then plan it." One call per brief, a person watching.
  { key: 'project-plan', title: 'Eve — turning a brief into a project plan', group: 'Eve', def: 'sonnet',
    what: 'Reads a few lines from Jon ("exterior walkthrough at Pelican: inspect every unit, quotes for…") with the buildings, roster and categories that exist, and returns phases, one-action tasks with an owner and a week, the quotes to chase, and the questions it would ask first.',
    matters: 'This is the project the team then works from, week by week. A weak model writes vague tasks or invents people; the plan is reviewed by hand before it is created, so a miss costs a minute, not a week.' },
  { key: 'eve-correction', title: 'Eve — catching corrections in chat', group: 'Background', def: 'haiku', background: true,
    what: 'When someone replies "no, that\'s wrong…" to one of her answers, works out what was wrong and what is right, so the right thing is kept and the beliefs behind the wrong answer are weakened.',
    matters: 'A few hundred tokens, only when a reply pushes back. A miss loses one lesson; nothing reaches anyone.' },
  // ── Guests ──
  // Translating a Spanish Slack post into English when Eve is tagged on it (2026-09-22). It is a
  // translation and nothing else -- no reasoning, no tools, no judgement -- so it is the cheapest
  // tier there is, and it runs instead of a full Eve turn rather than on top of one.
  { key: 'translate', title: 'Spanish → English in Slack', group: 'Eve', def: 'haiku', background: true,
    what: 'Translates a Spanish message into English when Eve is tagged on it in Slack. Translation only, never an answer.',
    matters: 'The field team writes in Spanish and the office reads English. A wrong unit number or time here is a missed job.' },
  { key: 'sentiment', title: 'Guest sentiment scan', group: 'Background', def: 'sonnet', background: true,
    what: 'Rates each guest thread 1-5 and flags dissatisfaction. Every 30 minutes, guest messages only.',
    matters: 'A frustrated guest nobody flagged becomes a review. Keep this on a full-size model.' },
  { key: 'hk-damage', title: 'HK damage reports → claims', group: 'Guests', def: 'haiku', background: true,
    what: 'Reads each new post in #vr-hkdamagereports: which unit, what was found (itemised), and whether it looks claimable. Every 15 minutes, new posts only.',
    matters: 'A person still decides — Autofill claim or Not claimable. Haiku is enough to sort a line of text; move it up if units get mismatched.' },
  { key: 'lost-found', title: 'Lost & found posts → items', group: 'Guests', def: 'haiku', background: true,
    what: 'Reads each new post in the lost-and-found Slack channel: which unit, what was found, where. Every 15 minutes, new posts only; each find becomes a row on /lost-found.',
    matters: 'A person still attaches the stay and contacts the guest. Haiku is enough to read a line of text; move it up if units get mismatched.' },
  { key: 'call-notes', title: 'Call notes from recordings', group: 'Guests', def: 'haiku', background: true,
    what: 'Reads the transcript of a recorded guest call and writes the two-line note that lands on the booking and in Guesty — plus what was asked, what we promised, and how it went.',
    matters: 'Runs on every recorded call, so the tier is the cost. Haiku is enough to summarise a phone call; move it up if the notes read thin.' },
  { key: 'thread-summary', title: 'Inbox — what is going on (thread summary)', group: 'Guests', def: 'sonnet',
    what: 'A few lines at the top of the booking pane: the situation, what the guest asked, what we promised, the next step. Written when a thread is opened and has changed since the last summary; cached until the next message.',
    matters: 'People decide from it before reading the thread. A wrong summary is a wrong decision — keep it on a full-size model.' },
  { key: 'guest-reply', title: 'Eve — guest reply drafts', group: 'Guests', def: 'sonnet',
    what: 'Drafts a reply to a guest who is past the reply-by time (the guest_unanswered_1h watch) from the thread and the booking. Saved as a draft; a person presses Send.',
    matters: 'Nothing reaches the guest without a person. A weak draft costs a rewrite, not a guest.' },
  { key: 'guest-reply-auto', title: 'Eve — guest reply drafts (written by a watch)', group: 'Background', def: 'sonnet', background: true, inherit: 'guest-reply',
    what: 'The draft the guest_unanswered_1h watch writes on its own every half hour. "Draft with Eve" on a thread is a person asking and stays on the key above.',
    matters: 'Counts against the automatic daily cap. Past the cap the watch still flags the waiting guest; it just does not write the draft.' },
  // SHE PRACTISES ON REAL CASES (2026-12-03, lib/eve/practice.ts). Each night she privately answers
  // guest questions the team already answered, and a separate small call compares the two. Then the
  // lines waiting to be confirmed are checked against what the team actually sends
  // (lib/eve/corroborate.ts). All three are automatic, so the automatic daily cap stops them.
  { key: 'practice-draft', title: 'Eve — practice (her private answer)', group: 'Background', def: 'sonnet', background: true, inherit: 'guest-reply',
    what: 'Each night writes the reply she WOULD have sent to a guest question the team already answered, from the thread as it stood then. Nobody sees it; it is compared with the team\'s reply.',
    matters: 'Same writer as her real drafts, so the practice score means something. About three dozen short calls a night.' },
  { key: 'practice-judge', title: 'Eve — practice (the judge)', group: 'Background', def: 'haiku', background: true, inherit: 'probe-judge',
    what: 'Reads her private answer next to the reply the team sent and says match, close or different on substance, what she lacked, and the durable rule behind a difference if there is one.',
    matters: 'Decides the practice score per specialist and what she takes as a lesson. A lenient judge flatters the score; nothing reaches a person or a guest.' },
  { key: 'corroborate', title: 'Eve — checking what she holds against the records', group: 'Background', def: 'haiku', background: true, inherit: 'probe-judge',
    what: 'Takes a line waiting to be confirmed, finds real replies the team sent on that subject, and says how many support it and how many contradict it.',
    matters: 'A line the team has shown often enough stands as observed; one the team contradicts is flagged for a person. A few dozen small calls a night.' },
  // SHE STUDIES THE HISTORY (2026-12-03, lib/eve/deep-study.ts). One call reads a whole slice of the
  // records (a building's replies on one subject, its guest issues, the claims, a Slack room, its
  // reviews) and a second checks each line against the replies. Its own daily allowance on top of
  // the automatic cap (setting eve_deep_study.dayUsd).
  { key: 'deep-study', title: 'Eve — studying the history', group: 'Background', def: 'haiku', background: true,
    what: 'Reads six months of one slice of the records at a time and writes what it shows as short lines, each naming the records it came from. A line with fewer than three records behind it is dropped.',
    matters: 'This is how she learns what the team has always done without anyone typing it. A weak model proposes weaker lines; the count behind each line and the second reading are what keep a guess out of her memory.' },
  // SHE READS OUTSIDE (2026-12-03, lib/eve/outside-study.ts). One web-searching call per subject of a
  // fixed reading list; its own daily allowance (setting eve_outside_study.dayUsd).
  { key: 'outside-study', title: 'Eve — reading what the best operators do', group: 'Background', def: 'haiku', background: true,
    what: 'Searches the web on one subject of her reading list (housekeeping standards, Airbnb ranking, linen par, owner reporting and so on), writes up to five specific findings with the page each came from, and sets each beside what her records say Stay does.',
    matters: 'Reading for a person to act on, never a house rule and never in a guest draft. A finding whose page the search did not return is dropped. A stronger model reads sources more carefully and costs more per subject.' },
  { key: 'review-removal', title: 'Admin morning — which low reviews are worth disputing', group: 'Background', def: 'sonnet', background: true,
    what: 'Once a morning, reads the last 30 days of low reviews against each channel\'s removal rules and says which could be removed and what proof it would take.',
    matters: 'Only a suggestion in the Admin morning brief. A person decides and files the request. Without it the brief falls back to keyword matching.' },
  { key: 'review-reply', title: 'Review replies', group: 'Guests', def: 'opus',
    what: 'Drafts the public reply to a guest review in the house voice.',
    matters: 'Published under our name; the next prospect reads it before booking.' },
  { key: 'glitch-advise', title: 'Guest issue advice', group: 'Guests', def: 'opus',
    what: 'Recommends how to handle a reported glitch — compensation, wording, next steps.',
    matters: 'Drives a refund or an apology; a bad call costs money or a guest.' },
  { key: 'guidebook', title: 'Guidebooks — write & revise', group: 'Guests', def: 'opus',
    what: 'Writes and rewrites building guidebooks; suggests local recommendations.',
    matters: 'Guests read these on arrival. Long-form, published.' },
  { key: 'guide-activations', title: 'Guide activation emails', group: 'Background', def: 'sonnet', background: true,
    what: 'Drafts the daily guide-activation message. Once a day.',
    matters: 'Guest-facing, but short and templated.' },
  // ── Listings & reports ──
  { key: 'listing-copy', title: 'Listing copy & photos', group: 'Listings & reports', def: 'opus',
    what: 'Rewrites titles, descriptions and amenities; scores and captions photos for the optimizer.',
    matters: 'This is the listing. Ranking and conversion follow the words.' },
  { key: 'photos', title: 'Photo captions, focus, enhance prompts', group: 'Listings & reports', def: 'sonnet',
    what: 'Short captions, focal-point picks and enhance instructions per photo.',
    matters: 'Cosmetic; a weak caption is fixed in a click.' },
  { key: 'reports', title: 'Owner reports', group: 'Listings & reports', def: 'opus',
    what: 'Writes and edits the narrative in owner reports; reads attachments.',
    matters: 'Owners read these. This is the relationship on paper.' },
  // AD STUDIO (Jon, 2026-11-02): writes the script and scene plan for a video ad from a brief. Read
  // by the person building the ad, who edits every line before the voice is made; a few calls a day.
  // Jon, 2026-11-13: "same power as Fable" — the script IS the ad (story, structure, every word on screen), a few
  // calls a day at most, so it gets the top tier by default. Change it here in Settings if the cost matters more.
  { key: 'ad-script', title: 'Ad Studio — write the script', group: 'Listings & reports', def: 'fable',
    what: 'Writes a short video ad from a brief: spoken lines, on-screen headlines, scene types and photo searches, from the house facts only.',
    matters: 'Goes out to prospects once edited and voiced. A made-up figure here is a claim we would be held to, so the prompt allows the house facts only.' },
  // AD STUDIO REBUILD (Jon, 2026-11-20: "Need the same engine that you use here to build them. Rebuild it completely.").
  // The new engine makes a piece in three calls. The composer is the one step where taste decides the result — it
  // is the art director, writing the whole composition for this event and these photographs — so it sits on the top
  // tier by default; the two cheap steps before it do not. All three count toward Ad Studio's own monthly cap
  // (lib/adx/composition ADX_MONTHLY_CAP_USD, enforced in lib/adx/budget). Change any of them here in Settings.
  { key: 'adx-concept', title: 'Ad Studio — three ideas for a piece', group: 'Listings & reports', def: 'sonnet',
    what: 'From the confirmed brief (event, audience, area, vibe, format) and our photographs for that area, proposes three different ideas for a seasonal piece.',
    matters: 'Read by the person making the piece, who picks one. A weak idea costs a click.' },
  { key: 'adx-copy', title: 'Ad Studio — script and copy options', group: 'Listings & reports', def: 'sonnet', inherit: 'adx-concept',
    what: 'Writes three ways to say the chosen idea: a spoken line and an on-screen headline per scene, and a caption, from the house facts only.',
    matters: 'The words go out once chosen and edited. The prompt carries the standing rules (no prices in guest pieces, the sales facts as given).' },
  { key: 'adx-compose', title: 'Ad Studio — design the piece (art director)', group: 'Listings & reports', def: 'fable',
    what: 'Looks at the chosen photographs and writes the whole composition for the piece: palette, type, every scene’s layout, motion and transitions. The result is validated, measured and audited before anyone sees it.',
    matters: 'This is the piece that gets posted. One call per piece (about forty cents on the top tier), plus one repair call when the audit finds something.' },
  { key: 'adx-mia', title: 'Ad Studio — Mia’s review before export', group: 'Listings & reports', def: 'sonnet',
    what: 'Reads the rendered frames of a piece with the brand guide and the free checks, and says Pass or lists the fixes (must or nice), some with a one-click fix.',
    matters: 'A must item blocks the export until it is fixed. Counted against Ad Studio’s monthly cap.' },
  { key: 'adx-chat', title: 'Ad Studio — chat edits under the player', group: 'Listings & reports', def: 'sonnet', inherit: 'adx-mia',
    what: 'Turns a typed request ("shorter second scene", "warmer headline") into small edits of the piece, each checked against the brand rules before it is applied.',
    matters: 'Every edit goes through the editor’s own undo. Counted against Ad Studio’s monthly cap.' },
  { key: 'polish', title: 'Polish wording (everywhere)', group: 'Operations', def: 'sonnet',
    what: 'Rewords a sentence or a description wherever the Polish button appears.',
    matters: 'Internal and quick; the person is still editing.' },
  // ── Operations ──
  // DOWN FROM THE TOP TIER (2026-11-10, Eve reorganisation step 1). This ranks a list of candidate jobs
  // against today's crew several times a day per market — routine work that was paying the judgement
  // tier's price out of the automatic allowance. Sonnet by default now; one click here puts it back.
  { key: 'ops-focus', title: 'Today in Ops — Focus', group: 'Operations', def: 'sonnet',
    what: 'Reads today\'s crew, cleans and every candidate job (cadence suggestions, waiting backlog, duplicates) and picks the few worth doing today, each with a reason; parks the rest under Review.',
    matters: 'This is the plan the coordinator works from. A weak pick sends a person across the county for nothing. Cached for two hours per market; a handful of calls a day.' },
  { key: 'audit', title: 'Audits & walkthroughs', group: 'Operations', def: 'opus',
    what: 'Organises audit findings, suggests items, analyses walkthrough photos and notes.',
    matters: 'Becomes the punch list a crew works from.' },
  { key: 'onboard', title: 'Onboarding — rooms to inventory', group: 'Operations', def: 'sonnet',
    what: 'Turns room answers and photos into the inventory list for a new unit.',
    matters: 'Seeds a unit\'s inventory; errors are caught on the desk before ordering.' },
  // ONBOARDING TO-DOS (Jon, 2026-12-16: "you'll fill in details with AI to organize my thoughts into concrete words not just
  // transcript"). A rough note about an owner becomes a clean internal note and the to-dos in it. Nothing is saved until
  // the person saves it, and nothing reaches an owner.
  { key: 'owner-notes-organize', title: 'Onboarding to-dos — rough notes to a clean note and to-dos', group: 'Operations', def: 'sonnet',
    what: 'Rewrites a rough note or dictation about an owner as a short internal note in plain words, picks which onboarding owner it is about, and lists the to-dos in it with due dates when the note gives one.',
    matters: 'Read by Jon and the team before they save it; a wrong owner or date is caught on the preview. Never shown to owners.' },
  { key: 'orders', title: 'Orders — brief & estimate', group: 'Operations', def: 'opus',
    what: 'Writes the owner-facing order brief and estimates costs.',
    matters: 'Owners approve money off this. Long-form.' },
  { key: 'order-suggest', title: 'Orders — product suggestions', group: 'Operations', def: 'sonnet',
    what: 'Names two or three products for a need and builds retailer search links.',
    matters: 'A starting point for a person who then picks.' },
  { key: 'billing', title: 'Billable hours — titles & translation', group: 'Operations', def: 'sonnet',
    what: 'Tidies task titles for owner statements; translates descriptions.',
    matters: 'Wording on a statement line; the numbers come from elsewhere.' },
  { key: 'links-draft', title: 'Share links — describe to create', group: 'Operations', def: 'sonnet',
    what: 'Turns "a link for the Pompano cleaners, today and tomorrow, no guest names, expires Sunday" into a filled-in link form: kind, audience, scope, expiry. One forced tool call, a few hundred tokens.',
    matters: 'Nothing is created by the model — a person reviews the form and clicks Create. A wrong guess costs one correction.' },
  { key: 'billing-judge', title: 'Billable review — unit checks & strips', group: 'Operations', def: 'fable',
    what: 'Reads a unit check or strip whose description is not the template and says whether real chargeable work happened, with a suggested amount and a reason.',
    matters: 'Decides whether a routine visit reaches an owner statement. Called once per task, a couple of dozen a month; a human still approves every dollar.' },  { key: 'maintenance-troubleshoot', title: 'Maintenance — troubleshoot checklist', group: 'Operations', def: 'haiku',
    what: 'Writes 4–6 safe first-check steps for a reported maintenance issue, added to the Breezeway task description (lib/troubleshoot). A few hundred tokens per task.',
    matters: 'Read by the tech on site before calling a vendor. Capped at 6 s; a keyword library takes over when the model is slow, so a bad or missing answer only costs specificity.' },
  // THE FIX BUTTON (Jon, 2026-12-19, lib/fix/agent.ts): someone flags a wrong number on any page and says
  // what is off; the agent reads the page's own API answer, the data and the code behind it, says why,
  // and proposes a data fix (applied only when an admin approves) or a code fix (built by Claude as a PR).
  { key: 'fix-agent', title: 'Fix button — finding why a number is wrong', group: 'Operations', def: 'opus',
    what: 'Reads what the person flagged, the API answer the page showed, the database (one SELECT at a time) and the code that computes the number, then says what is wrong and why and proposes the fix. Up to about twenty model calls per report.',
    matters: 'Jon wants every number exact. A weak model blames the data when two pages count differently, or proposes the wrong row; every proposed change still waits for an admin\'s Approve.' },
]

const TASK_KEYS = new Set(AI_TASKS.map(t => t.key))
const TIERS: ModelTier[] = ['fable', 'opus', 'sonnet', 'sonnet-prev', 'haiku']
export const isTier = (v: any): v is ModelTier => TIERS.indexOf(v) >= 0

// One-minute in-memory cache per server instance. A settings change reaches every route within a
// minute; a Supabase hiccup never blocks a model call — it just uses the last known or the default.
let _cache: { at: number; map: Record<string, ModelTier> } | null = null
async function overrides(): Promise<Record<string, ModelTier>> {
  if (_cache && Date.now() - _cache.at < 60_000) return _cache.map
  try {
    const raw = await getSetting<Record<string, any>>(AI_MODELS_KEY, {})
    const map: Record<string, ModelTier> = {}
    for (const [k, v] of Object.entries(raw || {})) if (TASK_KEYS.has(k) && isTier(v)) map[k] = v
    _cache = { at: Date.now(), map }
    return map
  } catch {
    return _cache?.map || {}
  }
}
export function bustAiModelsCache() { _cache = null }

/** The tier a task runs on right now — override if set, else the task's default. */
export async function tierFor(task: string): Promise<ModelTier> {
  const t = AI_TASKS.find(x => x.key === task)
  const ov = (await overrides())[task]
  if (ov) return ov
  // A task that inherits follows its parent's tier until it has one of its own.
  if (t?.inherit && t.inherit !== task) return tierFor(t.inherit)
  return t?.def || 'sonnet'
}
/** The model id to send to the API for a task. */
export async function modelFor(task: string): Promise<string> {
  return MODEL_IDS[await tierFor(task)]
}
/** Model id + the one to retry on if the account cannot see it. */
export async function modelPairFor(task: string): Promise<{ model: string; fallback: string }> {
  const tier = await tierFor(task)
  return { model: MODEL_IDS[tier], fallback: MODEL_FALLBACK[tier] }
}
/** The whole current table, for the settings page. */
export async function aiModelTable(): Promise<{ key: string; tier: ModelTier; overridden: boolean }[]> {
  const ov = await overrides()
  const parentTier = (k: string): ModelTier => ov[k] || AI_TASKS.find(x => x.key === k)?.def || 'sonnet'
  return AI_TASKS.map(t => ({ key: t.key, tier: ov[t.key] || (t.inherit ? parentTier(t.inherit) : t.def), overridden: !!ov[t.key] }))
}
