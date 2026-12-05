# Session log — Sumasales reply / rotation / conversion-quality batches

Closed session boundary. Everything below is on disk, typechecked, codegen'd,
linted (0 errors) and covered by the full test suite.

---

## Batch 1 — P0 fixes: sumasales Facebook reply lane

The seven priority findings from the prior digest, addressed in the FB reply
pipeline plus the two downstream consumers it touches (purge + like DMs).

### P0-1 — one comment, one queued reply
- `src/convex/schema.ts`: `pendingReplies` is now indexed by `commentId`
  (`by_comment`). `contactOptOuts` is a new table (`by_user_commenter`).
- `src/convex/facebookWebhookStore.ts`: `storePendingReply` checks that index
  first and returns the existing `_id` if the comment already sits in the queue
  (processed or not). New `deferReply` mutation lets a rate-limited row stay
  unprocessed until a Retry-After window opens.
- `src/convex/messengerBot.ts`: both DM writers now dedup too. `storeIncomingDm`
  takes a `messageId`; `http.ts` passes Facebook's stable `mid` so a redelivered
  webhook event collides on the same index and is dropped instead of answered
  twice.

### P0-2 — escalation + thread pause reach the FB lane
- `src/convex/facebookActions.ts`: a single `maybeEscalate()` hook now runs on
  BOTH FB paths (comment + DM), grounded on the same `igEngagement._getProductContext`
  block the IG/TikTok lanes use and fed the same `detectEscalationNeed` detector.
- `src/convex/escalations.ts`: new `hasOpenEscalation` query; the callers use it
  to pause follow-ups (`pauseFollowUpsWhileEscalated`) so the bot never races a
  human who now owns the conversation.

### P0-3 — pacing
- `src/convex/facebookActions.ts`: jittered human-ish gap between queue items, a
  per-page send cap inside one sweep, and a `graphRetryAfterMs()` helper that
  recognizes both a 429 with `Retry-After` and body-level "too many calls" /
  "rate limit" errors (code 613). A rate-limited send defers the row and stops
  the sweep so it survives Retry-After intact.
- `src/convex/fbFollowUps.ts`: each send gets its own jittered slot instead of
  50 `runAfter(0)` bursts. The always-on opt-out check lives here too.

### P0-4 — product anchor reaches the brain
- `src/convex/ai.ts`: `autoReplyArgs` gained an optional `productName` plus an
  optional `conductRules` string, both riding the VARIABLE turn so they never
  poison the catalogue-cached system prompt. The FB lanes pass the intent
  brain's recommendation first, then `findMatchingCatalogProduct`.

### P0-5 — conduct engine on the native FB lane
- `src/convex/facebookActions.ts`: case D silenced, the 5-reply budget drives a
  reply-6 DM handoff, ask-once location stamped, Kenya phones/redacted locations
  captured, cross-product rule flips the thread product.
- `fbThread.messages` now grows (sliced to 50), and a phone posted publicly
  flips the thread to `converted` and stops the ladder.

### P0-6 — opt-out is permanent
- `src/convex/fbFollowUps.ts`: `OPT_OUT_PATTERNS`/`isOptOut`, plus `recordOptOut`
  (ledger, idempotent) and `hasOptOut`. An opt-out is recorded as `"declined"`
  — permanent across the whole engine, not `"failed"`. One confirmation DM per
  person per distributor, on the first opt-out only.

### P0-7 — free-plan leads recorded
- Comment and DM free-plan branches now record a lead BEFORE they bail, using
  the deterministic `intentLevelFromComment` classifier — filling the hole where
  a free commenter vanished from every digest and the Monday report.

---

## Batch 2 — ad rotation

- `src/convex/adRotationPolicy.ts`: the owner's HARD same-day rule
  (`blockedProductIds` + `createDayUseTracker`), a persisted per-lane round-robin
  `assetCursor`, a lane-scoped `productMediaLastPick` map, and `previousPickId`.
- `src/convex/postPlanner.ts`: builds the rotation lane with the day tracker and
  the video-lane reserve (`exclusionsForSlot`).
- `src/convex/captionRotationPolicy.ts`: caption rotation extracted into its own
  pure policy (same split as `adRotationPolicy` / `postCopyPolicy`).
- Tests: `adRotationPolicy.test.ts`, `adRotationWeek.test.ts`,
  `adRotationSameDay.test.ts`, `captionRotationPolicy.test.ts`.

---

## Batch 3 — P1: Conversion & quality (this batch)

### P1-9 — the follow-up ladder is Kenyan and stays inside working hours
- New `src/convex/followUpCopy.ts` (pure):
  - `clampToEatSendWindow` / `isWithinEatSendWindow` — 08:00–20:00 EAT, applied
    **when the row is written**, not only when it fires. A 1am chat now
    schedules an 08:00 follow-up; an evening schedule rolls to the next morning.
    The crons re-check the window so any pre-existing row is pushed, never sent
    while the customer sleeps.
  - `formatKshPrice` / `productAnchor` — each rung names THE product they asked
    about and its live catalogue price; `null` means "confirm", never invent.
  - `kenyanNextQuestions` / `buildStepBrief` — the three things every Kenyan
    buyer asks next (pay on delivery, countrywide delivery, county timing:
    "Nairobi same-day, upcountry 24–48h") are baked into every step.
- Wired into `followUps.ts` and `fbFollowUps.ts` at schedule time, at cron time
  and in both AI prompts (plus both deterministic fallbacks).

### P1-8 — silence is visible
- New `src/convex/silencePolicy.ts` (pure): language labelling
  (`english` / `swahili` / `sheng`, incl. code-switching), the borderline flag,
  `worstLanguageRatio` and the 3x alarm threshold.
- `commentConversation.ignorableReason` — Case D now returns *why* it stayed
  quiet (`isIgnorableComment` is a thin wrapper over it).
- `relevancePolicy.classifyInboundDetailed` — the relevance gate returns a
  reason code alongside the verdict; `classifyInboundMessage` is a wrapper, so
  existing behaviour is unchanged.
- New `src/convex/silenceAudit.ts`:
  - `recordVerdict` — one row per comment decision (denominator) in
    `commentVerdictDays`, plus one `silencedComments` row carrying the reason
    code, source, language and borderline flag when it was silenced.
  - `cronWeeklyReview` (Monday 04:00 UTC, new cron) — deterministic weekly
    sample stamped for the owner, and up to 20 borderline silences per
    distributor sent to `_secondOpinion` (one Gemini flash call each: REPLY /
    SILENCE / UNSURE), stored on the row.
  - `rates` and `weeklySample` queries — silence rate sliced by platform and
    language, the reason ranking, the ratio alarm and the second-opinion tally.
- Recorded at every comment-lane gate: `igEngagement.handleCommentEvent`
  (case D + relevance + AI refusal + answered), `zernioConnect._processComment`,
  `_processFbComment`, `_aiPublicReply`, and the native Facebook comment path in
  `facebookActions`. DM lanes are out of scope — this item is about comments.

### P1-10 — one person, one cap
- New `src/convex/followUpIdentity.ts` + `followUpLedger` table: follow-up
  state keyed by NORMALISED PHONE, not by platform id. `GLOBAL_LIFETIME_FOLLOW_UP_CAP
  = 3` across every lane.
- Linked at both capture points (`igEngagement._updateThread`,
  `zernioAccounts._updateThreadByCommenter`) and at both schedulers.
- Enforced at schedule time (`skipped: "global_cap"`) and re-checked at send
  time in both `_sendOne` lanes, because the number may land on the other
  platform between scheduling and dispatch.

### P1-11 — the ladder learns what worked
- `followUpOutcomes` table: one `sent` event per successful rung (both lanes)
  and one `converted` event when a thread flips to Case A — credited to the rung
  that was actually in flight.
- `orderLadder` / `angleIndexForSlot` (in `followUpCopy.ts`): the rung whose
  angle converts best for THIS product is re-ordered to day+1. Laplace-smoothed
  with a minimum of 8 sends per rung, so one lucky close can never reshuffle a
  ladder that has been working.

### P1-12 — surgical Case A handoff
- `commentConversation.extractAgreedPrice` (the customer's own figure wins over
  the catalogue; a phone number is never reported as a price) and
  `caseAThreadTail` (both sides, last 6 turns).
- `renderDigestSections` gained a `caseA` section rendered **first**, so the
  fixed-size digest slice can never truncate it: product, 📱 number, 📍 location,
  💰 agreed price and the thread tail — the distributor answers from the middle
  of the conversation instead of reopening it.
- `leads.digestPage` splits converted / phone-shared threads into that section.

### P1-13 — two IG engines, one set of gates
- Decision: keep both bridges live and make them enforce the SAME gates, then
  pin it. `/openreply/comment` (+ `/openreply/webhook-ai`) and
  `/zernio/webhook/*` now both run:
  1. fail-closed system-post ownership,
  2. the Case-D silence gate (`ignorableReason`) — newly added to the OpenReply
     lane, which used to answer insults, competitor plugs and URLs,
  3. the deterministic relevance gate (`classifyInboundDetailed`) — newly added
     to the Zernio Facebook brain (`_processFbComment`), which used to answer
     "I love you" / politics that the native pipeline silenced,
  4. the silence audit (P1-8) on both.
- `threePlatformParity.test.ts` grew a "TWO IG ENGINES, ONE SET OF GATES"
  block that pins all five gates plus the shared cross-lane follow-up cap.

### Session-boundary cleanup
- `src/convex/postPlanner.ts`: the ad-availability comment's trailing clause
  ("…pushed products (NMN Coffee) that have no ad.") was truncated mid-thought;
  completed it.
- `src/__tests__/adRotationPolicy.test.ts`: repaired a run-together
  `});  it(` from the previous session's edit.
- This file: rewritten as an accurate closed-session log.

---

## Verification

- `bun convex dev --once` — passes (4 new tables: `silencedComments`,
  `commentVerdictDays`, `followUpLedger`, `followUpOutcomes`; new cron
  `silence-audit-weekly-review`; new tables added to `purgeTestData`).
- `bun tsc -b --noEmit` — passes.
- `bunx eslint <touched files>` — **0 errors**, 75 warnings (all pre-existing
  `no-explicit-any` style).
- `bunx vitest run` — **1869 passed, 0 failed (111 files)**.

## Intentionally NOT in this batch
- **WhatsApp follow-up pacing (429/Retry-After on Zernio + native follow-ups)** —
  still paused as a sub-item of P0-3.
- **Silence auditing for DM lanes** — P1-8 asked for silenced *comments*; DM
  silences are logged by neither the ledger nor the counters yet.
- **Kenya compliance edge cases** (Data Protection Act 2019 handling, Pharmacy &
  Poisons Board wording, Meta page-quality behaviour on comment volume) — still
  professional judgment from the code, not legal review. Get counsel first.

---

## Batch 4 — delivery-confirmed digests (owner: every lead → the DISTRIBUTOR's WhatsApp)

- `src/convex/miniAi.ts`: `sendForAgent` gained `confirmedDelivery`
  (leadUpdates + escalationIds). Present → schedules the new dispatch
  action; absent → legacy fire-and-forget router send (non-digests unchanged).
- New `src/convex/digestDispatch.ts`: `deliverConfirmed` re-asserts the tier
  guard, sends via waRouter, and commits ONLY on the bridge's ok. On failure
  it logs a durable `digest_failed` agent row and commits NOTHING — the old
  code stamped LEAD RADAR memory before the send, so an outage marked leads
  "delivered" and LEAD RADAR never re-shipped them (silent loss).
- `src/convex/leads.ts`:
  - new `commitDigestShip` holds the radar writes; `digestPage` hands the
    payload to the confirmed dispatch (send → mark-notified order intact).
  - **Self-chaining pagination** — digestPage schedules its own next page;
    the cron now only triggers page 1. The old chain scheduled page 2 and
    NOTHING beyond: only the first 400 users ever received a digest. Same
    fix on `autoConvertPage`.
  - per-user closure `handleOne` + try/catch: a throwing distributor is
    counted (`errored`) and logged, never aborts the page or the chain.
  - paid distributor with no `whatsappNumber` counted as `missingNumber`
    (check moved AFTER the paid gate); both counters ride `DigestStats`.
- `src/convex/escalations.ts`: `_markNotified` doc comment → new call site.
- Tests: new `src/__tests__/digestDelivery.test.ts` (8 pins);
  `interestEngine.test.ts` paid-gate pin `continue` → `return` (same rule,
  closure extraction).

### Verification (batch 4)

- Full offline Convex typecheck (`bunx convex@1.27.0 codegen`) — **passes**;
  local `convex dev` cannot run here (local-backend binary needs glibc ≥2.38,
  sandbox has 2.35; newer CLIs also require CONVEX_DEPLOYMENT). The checked-in
  1.45 `_generated` files were restored untouched; the platform's
  `convex dev --once` regenerates them (1 expected stale-api error locally:
  `miniAi.ts(221)` `digestDispatch` unknown until codegen runs).
- `bun run test` — **114 files, 1947 passed, 0 failed**.
- `bunx eslint <touched files>` — **0 errors**, 2 pre-existing `any` warnings.

---

## Batch 5 — every post carries a working WhatsApp CTA (all tiers) + plan volumes

Owner's report: after paying, posts went out on TikTok and every connected
platform with **no tappable WhatsApp link** landing at that distributor.

- **One resolver, both sources** (`postMetrics._whatsappDigitsForUser`,
  `postCopyPolicy.resolveWhatsappDigits`): the mini-store number first, then the
  number given at signup. A store row without a usable number used to mean "no
  CTA at all" on every lane — and a redirect that answered "link isn't active"
  for a post that DID ship a link. The publisher and the redirect now read the
  same resolver, so they can never disagree.
- **Prefilled chat** (`whatsappChatUrl`): `wa.me/<digits>?text=…` — opens in
  WhatsApp or WhatsApp Business (nothing prefers one), with the first message
  already written, plus a WhatsApp Web fallback the redirect page offers when a
  webview blocks the hop.
- **TikTok gets the real link too**: the old "DM only" variant shipped a post
  with no address. It now carries the same tracked link AND a bio pointer, and
  the native `publishToTiktok` rebuild resolves the link itself.
- **Stable bio link**: new public `postMetrics.whatsappDestination` +
  `/wa/<handle>` page — one address per distributor for TikTok bios, QR codes
  and cards. Surfaced with a copy button on the connections page.
- **Plan volumes** (`PLAN_MATRIX`): basic = 3 video reels on EACH of FB + IG +
  2 stories (8 slots); premium = 8 videos + 5 photo posts + 3 stories (16).
  Publish gate, `postLimits`, Chamber copy, trial report and `PLANNER_PAGE`
  (write-cap safe at 56 users/page) follow.

### Verification (batch 5)

- `bun convex dev --once` — **ready** (functions + typecheck).
- `bun tsc -b --noEmit` — **passes**.
- `bunx vitest run` — **132 files, 2253 passed, 0 failed** (both shards).

---

## Batch 6 — "78 / 14" explained + the free-Premium switch (owner's request)

Owner's question: *"why do we have 78/14 free trials?"* — the Scale Pulse card
printed `Free / Trials 78 / 14`, which reads like one broken figure. It was two
real numbers: 78 accounts with no live trial, 14 accounts inside their 7 days.

- **Four honest buckets** (`pulseBucket`, exported from `adminScale.ts`): a trial
  is its own count, never a free user and never a paid user. `paid` stays
  `basic + premium + innerCircleOnly`; trials are limitless by design and the
  card now says so (`trialRule`, printed under the tiles).
- **`pausedGrants`**: grants parked by the new switch are not counted as free
  users either.
- **The switch** (`platformSettings.freePremiumAccess`, missing = ON):
  - ON → every granted email runs Premium free (today's behaviour).
  - OFF → `_applyFreePremiumSwitch` parks each grant (`innerCircle.active`
    false, new `innerCircle.suspendedByOwner` true, batched 200/run and
    self-rescheduling, sparse index `by_suspended_grant`). Every existing
    premium gate reads the same predicate, so OFF is enforced everywhere —
    dashboard, planner, TikTok quota, store lock — with no second rule.
  - ON again restores exactly the parked accounts; an account the owner removed
    on purpose is never resurrected.
  - Pausing also re-syncs the store/comment lane per account (same follow-up a
    single removal did).
- **Paste-a-list grant** (`setPremiumAccessForEmails`, internal twin
  `_grantEmails`): newlines / commas / semicolons / spaces, deduped, junk
  dropped, capped at `MAX_EMAILS_PER_GRANT` (50) with the overflow REPORTED,
  and a per-address verdict (`granted` / `already` / `paused` / `no_account`).
  Invited while OFF → recorded as parked, activates when the switch goes ON.
- **Admin panel**: the Premium access tab opens on a big auto-focused box, then
  the ON/OFF switch with live counts, then the member list (PAUSED badge for
  switch-parked accounts). Paid Basic/Premium customers are untouched by the
  switch and the copy says so.

---
### Verification (batch 6)

- `bun convex dev --once` — **ready**; new index `users.by_suspended_grant`
  deployed.
- `bun tsc -b --noEmit` — **passes**.
- `bunx vitest run` — **133 files, 2271 passed, 0 failed** (both shards); new
  `src/__tests__/freePremiumSwitch.test.ts` (18 pins) runs the real backend.

---

## Batch 7 — ONE message per WhatsApp number per window (owner, 21 Oct)

Owner's report: *"some people complaining they got three WhatsApp good-morning
messages and they all had the same info"*, and the Monday report arriving as
more than one message.

### What the live data showed (21 Oct, 06:10 Nairobi morning digest)

`agentActionLog` for the day: **12 distributors** had a morning digest built;
**10 of the 12** were logged `digest_failed` and re-sent **twice** (three total
attempts each) — the exact "some got 2, some got 3" pattern. The body was
built once per distributor, so every attempt was the SAME text.

### Root cause

- The bridge sends **one message at a time** with a 3–9s human-like gap and
  only answers `/send` when ITS message is out. A digest run schedules every
distributor at once, so request N waits behind N-1 sends.
- `BRIDGE_TIMEOUT_MS` was **12s** — shorter than that queue for the 5th
  distributor onward. Convex saw a timeout (`ok:false`) and the retry ladder
  fired `deliverConfirmed` again with the identical body.
- The bridge's dedupe only looked at jobs **still waiting in the queue** by
  text. The retried copy arrived after the first job had already been handed
  to the socket, so nothing caught it — and it was delivered again.

### The fix (three layers)

1. **`src/convex/waOutboxPolicy.ts` (new, pure)** — one deterministic key per
   number per window: `<digits>:<digest|monday|daily>:<slot>`.
   - digest / closing_digest → the 3-hour window (`2026-10-21T06`, `…T09`,
     `…T21`): the 06 slot IS the good morning, the 21 slot IS the goodnight.
   - weekly_report / upgrade_pitch / trial_weekly_report / monday_report →
     the week (`w2026-10-19`): every Monday path collides on purpose.
   - everything else → the day; an optional `dedupeTag` keeps genuinely
     different alerts of one kind distinct (`restock_alert:<customer row>`).
2. **`waRouter.ts`** — routes the key to the bridge, treats
   `{ok:true,deduped:true}` as a **delivered** message (`duplicate: true`),
   reports 409 (still queued) honestly so nothing is claimed that was not
   sent, keeps the KIND on a quiet-hours deferral (so tomorrow's key is
   tomorrow's), and `BRIDGE_TIMEOUT_MS` is now 45s — a fan-out behind 3–9s
   gaps no longer manufactures false failures.
3. **`worker/whatsapp-bridge.mjs`** — a durable delivered-key ledger
   (`sent-keys.json` beside the session, 36h TTL, 5 000-key cap): a key it has
   SENT is answered `ok:true, deduped:true` without sending again; a key still
   QUEUED gets 409. Keys are recorded only after `sendMessage` resolves, so a
   job that never leaves the queue stays retryable.
4. **`miniAi.sendForAgent` / `digestDispatch`** — the key is fixed when the
   message is BUILT and travels through every retry, so the ladder can no
   longer turn one good morning into three. A `duplicate` verdict commits the
   LEAD RADAR payload exactly like a first success (the message IS on the
   phone) and schedules nothing further.

### One Monday message

- `smartRecommendations.openQuestionsBlock` — the week's still-open customer
  questions now ride INSIDE the weekly report (new section
  "QUESTIONS I COULD NOT ANSWER"; the trial report gets a one-line count).
- `escalations._sendMondayReport` sends with `kind: "monday_report"`, i.e. the
  SAME `monday` slot as the weekly report: whichever path lands first is the
  distributor's one Monday WhatsApp, and the bridge refuses the other. It is
  kept as the fallback for a distributor whose weekly report never reached
  them (no second message when it did).
- `crons.ts` comments now say so (schedules unchanged — the pins hold).

### Admin visibility

- `waRouter.bridgeHealth` / `getBridgeStatus` report `dedupeSupported` (the
  bridge exposes `sentKeys`), and the Scale Pulse card shows
  **"One-message guard: on"** or **"bridge update needed"** so an un-redeployed
  worker is visible instead of silently unprotected.

### Verification (batch 7)

- `bun convex dev --once` — **ready**.
- `bun tsc -b --noEmit` — **passes**.
- `bunx vitest run --shard=1/3|2/3|3/3` — **134 files, all pass** (the host caps
  a single command at 180s, so the suite runs in three shards). New
  `src/__tests__/whatsappOncePerWindow.test.ts` (**26 pins**).
- `node --check worker/whatsapp-bridge.mjs` — **passes**.

### Still required from the owner

The bridge is a separate Render service: `worker/whatsapp-bridge.mjs` must be
**redeployed** for the durable delivered-key ledger to be live. Until then the
router still sends the key and the 45s timeout stops most false failures, but
the hard "never deliver the same window twice" guarantee comes from the
bridge's ledger.

---

## Batch 8 — premium grant from the admin panel, by email OR username OR phone

Owner's question: *"after I enter a certain email … if this email exists on
that part then it will use premium features with no excuses … and the toggle
should also be working in real time."*

### What the live deployment showed

- `platformSettings` has **no `freePremiumAccess` field** → the master switch
  reads **ON** (missing = ON, so a deployment that predates the switch never
  silently loses access).
- 94 accounts; **1** granted (`betinahmtk@gmail.com`, `active: true`,
  `suspendedByOwner` absent) → that account resolves Premium today.
- **53 of 94 accounts have NO email on file** (username + WhatsApp only). The
  grant was email-only, so those distributors could not be granted — and, worse,
  the member list's Remove/Restore buttons were `disabled` for them, so a grant
  could not be undone either. That is the real "no excuses" gap.

### What changed

- **`innerCircle.classifyIdentifier` / `findUserByIdentifier`** — the box now
  accepts an EMAIL, an `@username` or a WHATSAPP NUMBER. Each branch is an
  INDEX point lookup: `email`, `by_username`, and the new **`users.by_whatsapp`**
  index (added to `schema.ts`, deployed). A leading `@` is always a username, a
  digits/phone-punctuation string is always a number — so an `@handle` can never
  be sent to the email index.
- **`phoneCandidates`** — `+254712345678`, `254712345678` and `0712345678` all
  resolve to the one account, whichever shape was stored at signup.
- **`preferLiveAccount`** — when one email matches two rows (a half-finished
  signup plus the real one), the account WITH a WhatsApp number wins, so the
  grant lands on the account the distributor actually uses.
- **`parseAccessList`** — the paste box reads emails, handles and numbers in one
  go; a number typed with spaces stays one item instead of three tokens.
  `parseEmailList` is untouched (its pins still hold).
- **`getAdminOverview`** now returns `username`, `whatsappNumber` and a single
  `identifier`, and the panel's **Remove/Restore** buttons use it — a distributor
  with no email is finally revocable.
- Panel copy/placeholder: "the exact email, username or WhatsApp number on their
  Sumasales account"; the per-item verdict reads "no Sumasales account uses
  this" instead of "no account with this email".

### Why the toggle is real time

- A **grant** patches the `users` row in the SAME transaction, so every gate
  (`premiumGrant`, `resolveTier`, the store lock, the planner, TikTok quota,
  digest pacing) flips on the next reactive read — no re-login, no sweep. The
  grant also schedules `postPlanner.planPage({onlyUserId})` and the welcome
  sweep, so the new plan is ACTED on immediately.
- The **switch** writes `platformSettings.freePremiumAccess` first, then
  schedules `_applyFreePremiumSwitch` at `runAfter(0)`. That sweep parks or
  restores grants through the same `innerCircle.active` predicate every gate
  already reads (≤200 per run, self-rescheduling), so OFF and ON can never
  disagree with the badge.

### Verification (batch 8)

- `bun convex dev --once` — **ready**, `[+] users.by_whatsapp` index deployed.
- `bun tsc -b --noEmit` — **passes**.
- `bunx vitest run --shard=1/3|2/3|3/3` — **135 files, all pass**.
- New `src/__tests__/premiumGrantAdminFlow.test.ts` (**17 pins**, real backend +
  file pins): grant by mixed-case email / `@username` / three phone shapes, a
  paste of all three, duplicate sign-up preference, immediate tier + store-lock
  flip, OFF parks every gate, ON restores, an invite saved while OFF, and the
  panel's Remove/Restore path.
- Updated four wording/structure pins in `innerCircle.test.ts` and
  `freePremiumSwitch.test.ts` to the new contract (they asserted the old
  email-only strings).

---

## Batch 9 — the mini-store purchase path (owner: "is it working for real?")

### What the live deployment showed

- **23 storefronts**, all active, 40 catalogue products each, every one with the
  distributor's own number — but only **2 are open to customers today**
  (`dr_philiphkim` paid Premium, `doctor-betinah` the granted account). The other
  21 render "Opening soon" with no products because the store is Premium-only
  and those accounts are free / expired trial / basic. That is the plan rule
  working, not a bug — but it is why the store "looks off" for 21 distributors.
- Catalogue quality inside the open store: 29/40 products have a photo, 25/40 a
  price, 40/40 a description.
- **Analytics were dead**: `recordView` existed and nothing ever called it, so
  `totalViews` stayed 0 forever and the "conversion rate" was meaningless;
  `miniStoreClicks` was empty (no customer has pressed Order Now yet).

### The CTA (there is no checkout)

The purchase path is: product card → **Order Now** → WhatsApp chat with that
store's own distributor, the message prefilled with the product name. No cart,
no card form, no STK push, no order record — the sale closes in the chat.

What was BROKEN about it and is now fixed:

- `miniStore.trackProductClick` built `wa.me/<digits>` by stripping characters,
  so a store number saved as `0712…` produced a dead link (wa.me rejects a
  leading 0), and there was no fallback to the signup number.
  → now uses the ONE resolver (`resolveWhatsappDigits(store, owner)` +
  `whatsappChatUrl`), and returns `whatsappUrl: null` when no number exists.
- The page's failure fallback was `wa.me/?text=…` — WhatsApp opens with NOBODY
  in it. → the fallback is the store's own `orderWhatsappUrl`, and when there is
  none the page says "This shop has no WhatsApp number yet" instead of opening
  an empty chat.
- The hero's "Chat to order on WhatsApp" was a non-clickable chip. → a real
  button (`orderWhatsappUrl`, built server-side in `storeWithLock`), so a
  customer can start the chat before picking a product.
- `/shop` and `/product/:id` shipped `wa.me/` and `wa.me/?text=…` as their
  "Chat on WhatsApp" / "Order on WhatsApp" buttons. → new public
  `postMetrics.platformWhatsapp` query (env `SALES_WHATSAPP_NUMBER`, falling
  back to `ALERT_WHATSAPP_NUMBER`); ordering CTAs render only when a real line
  exists (sharing keeps the recipient-less share sheet, which is what sharing
  means).
- Visits are counted now (`recordView` fired once per storefront mount).

### Verification (batch 9)

- `bun convex dev --once` — **ready**; `bun tsc -b --noEmit` — **passes**;
  `bunx vitest run --shard=1/3|2/3|3/3` — **136 files, all pass** (new
  `src/__tests__/miniStoreCheckout.test.ts`, 13 pins); eslint **0 errors**.
- Live: `getPublicStoreBySlug dr_philiphkim` → `locked: false`, 40 products,
  `orderWhatsappUrl: https://wa.me/254724379652?text=…`.
- Live: `postMetrics.platformWhatsapp` → `null` — **no sales line configured**,
  so the /shop + /product order buttons are currently hidden. Set one with
  `bunx convex env set SALES_WHATSAPP_NUMBER +2547XXXXXXXX --prod`.

### Still open (owner decision)

- A real checkout (M-Pesa STK via MegaPay with the distributor as payee),
  delivery-address capture and an orders table do not exist. The current CTA
  hands the sale to WhatsApp on purpose.

### Not touched

- `subscriptionGuardian.getUserPlanStatus` / `checkPlanPermission` still resolve
  the effective plan WITHOUT `premiumGrant`. Both are currently unreferenced
  (no callers anywhere), so no gate is affected today — flagged here because a
  future caller would limit a granted account.

---

## Batch 10 — the shop is the rotation, and Order opens on the tap

**Owner's ask:** no MegaPay/checkout — the storefront itself must be real: a
premium distributor picks products, opens the link, and sees a mini store with
ONLY those products plus a CTA that actually works when they tap Order.

### The defect

`miniStores.selectedProducts` was written once at profile setup with the WHOLE
catalogue, and `selectProducts` wrote only to `distributorProducts`. Live proof
before the fix: `dr_philiphkim` chose 37 and showed 40; `doctor-betinah` chose
19 and showed 41. The shop was showing the catalogue, not the rotation.

### The fix

- **Read-time truth.** New `storeAI.storefrontProductIds(ctx, store)` resolves
  the shop from the ACTIVE `distributorProducts` rows (ordered by when the
  distributor picked them), falling back to the signup catalogue only when no
  rotation exists yet. Every product walk in storeAI now uses it — public store
  (slug + username), AI blurbs, DM replies, keyword campaigns — so a missed
  sync, a legacy row or an admin edit can never show the old catalogue.
  `syncStorefrontSelection` stays as the write-side mirror.
- **Dashboard count is the same truth.** `miniStore.getMyStore` returns the
  rotation-derived `selectedProducts`, so "N products — exactly what you chose
  to sell" is never the catalogue count.
- **Order opens immediately.** The old handler awaited `trackProductClick` and
  then opened WhatsApp on an 800 ms timer — popup blockers eat a delayed
  `window.open`, so a perfect number still produced a dead Order button. The
  page now derives the chat synchronously from the server-resolved
  `orderWhatsappUrl` (`src/lib/whatsapp.ts`), opens it inside the click, and
  records the click in the background. Tracking failure no longer affects the
  order at all.
- **Picker shows the store.** `/select-products?edit=1` now carries the premium
  user's live store card ("These are the products on your online store") with
  an "Open my store" link, so the link is reachable from the picker, not only
  from the dashboard overview.

### Verification (batch 10)

- New `src/__tests__/miniStoreEndToEnd.test.ts` (8 pins): chosen rotation only,
  month-lock refusal leaves the shop intact, removal leaves the shop, stale
  mirror still serves the rotation, dashboard count, order chat URL with the
  store's own number + product name, premium open vs free locked.
- New `src/__tests__/miniStorePage.test.tsx` (3 pins, real MiniStore render):
  the page lists only the chosen products, "Order Now" calls `window.open`
  synchronously with `wa.me/<store digits>?text=…<product>`, and a locked shop
  renders no products and no order button.
- `storeLock.test.ts` pins updated to the new read path (same guarantees).
- `bun convex dev --once` ready; `bun tsc -b --noEmit` passes; all three
  vitest shards pass (137 files, 2 335 tests); eslint 0 errors (warnings only).
- Live after the fix: `dr_philiphkim` → 37 products (was 40),
  `doctor-betinah` → 19 (was 41), each with its own `wa.me` link.
- Vite serves the changed modules (200) with the helper import resolved.

### Deliberately not added

- Checkout, M-Pesa STK, orders table — owner declined. WhatsApp is the closing
  channel for the storefront.

---

## Batch 11 — every public chat goes to a distributor's own number

**Owner's ask:** the "Chat on WhatsApp" button must open the specific
DISTRIBUTOR's number — the one they gave at registration — not a platform line.

### The defect

`/shop` and `/product/:id` read `postMetrics.platformWhatsapp`, a platform line
from `SALES_WHATSAPP_NUMBER`. Nothing was configured, so both pages rendered NO
chat button at all; had it been set, a buyer would have messaged the platform
instead of a seller.

### The fix

- **`storeAI.getProductSellers({ productId })`** — the open storefronts whose
  live rotation carries that product, best viewed first, each with
  `chatBaseUrl: https://wa.me/<digits>`. Digits come from the shop's own
  `whatsappNumber`, falling back to the number typed at registration
  (`users.whatsappNumber`), normalised to the 254… shape wa.me accepts. A shop
  with no usable number is not offered (no chat with nobody).
- **`storeAI.getOpenStorefronts()`** — the open shops for the /shop strip, each
  with its own number and product count.
- `/product/:id`: primary CTA is "Order from <distributor>" on their number;
  up to three sellers are listed; with no sellers the page says so and shows no
  order button. `/shop`: one button per open shop, labelled with the shop name.
- The platform line is no longer read by either page.

### Verification (batch 11)

- `miniStoreEndToEnd.test.ts` +4: two open sellers returned with their own
  numbers (0722… normalised to 254722…), a free (locked) distributor is NOT
  offered, registration-number fallback when the shop row is blank, empty list
  for a product nobody stocks, and `getOpenStorefronts` numbers/counts.
- New `productSellerCta.test.tsx` (2 pins, real ProductDetail render): every
  order link is `wa.me/<digits>?text=…`, primary names the seller, second
  seller offered separately, and no order link at all when nobody stocks it.
- `miniStoreCheckout.test.ts` catalogue-page pins rewritten to the new path.
- Live: `getProductSellers` for GymEffect → Betinah Kimote (wa.me/254720754565)
  and Philiph Kimuyu (wa.me/254724379652); `getOpenStorefronts` → 3 open shops.
- Convex ready, `tsc` clean, all three vitest shards pass (139 files, 2 345
  tests), eslint 0 errors.

### Note

- `SALES_WHATSAPP_NUMBER` is no longer needed by the catalogue pages. It is
  still read by `postMetrics.platformWhatsapp`, which nothing now calls — left
  in place rather than deleted.

---

## Batch 12 — the storefront's Order button is the owner's own number

**Owner's ask:** pressing Order on a mini store must chat with the distributor
who registered THAT store — the number they entered at signup — for the
products they chose, with no dead ends.

### What was thin

- The page only knew the number through `orderWhatsappUrl`; it never showed the
  buyer who they were messaging.
- A shop with no usable number still rendered an enabled Order button that
  could only produce a toast.
- `+254 0722 000 111` / `254-0722-000111` (country code **plus** the local 0)
  normalised to a 13-digit number: wa.me accepts it and then reports "phone
  number shared via link is invalid" — a dead chat from a correct-looking
  number.

### The fix

- `normalizeWhatsappDigits` now drops that duplicate local 0 (`25x` + `0` +
  9 digits → `25x` + 9 digits). Every WhatsApp link in the product inherits it:
  storefronts, catalogue CTAs, DMs, post links.
- `storeWithLock` returns `orderWhatsappDigits` and `distributorName`, so the
  shopfront shows "Connecting you with Betinah Kimote about GymEffect Tablets —
  doctor-betinah · +254 720 754 565" in the order modal.
- The Order button is disabled with an honest banner when neither the shop nor
  its owner has a number ("This shop has not added a WhatsApp number yet"),
  instead of failing on tap. With a number, the tap opens that distributor's
  chat with the product already named.
- Products remain exactly the distributor's rotation (storefrontProductIds).

### Verification (batch 12)

- `miniStorePage.test.tsx` → 5 pins: only chosen products render; Order opens
  `wa.me/<digits>?text=<product>`; the modal names the distributor and shows
  the formatted number; no-number shop shows the banner + disabled buttons and
  opens nothing; locked shop has no products and no button.
- `postCopyPolicy.test.ts` → country code + local 0 cases for 254 and 256.
- Live: every open shop resolves to its owner's number — doctor-betinah
  `254720754565` (19 products), dr_philiphkim `254724379652` (37), tomdaktari
  `254701946682` (40), with `distributorName` alongside.
- Convex ready, `tsc` clean, vitest shards green (139 files, 2 348 tests),
  eslint 0 errors.

---

## Batch 13 — find a member by email, recover their password (owner, 21 Oct)

Owner, verbatim: *"the inner circle … should [not] have any button like generate
code it should have a place to enter the email … with a toggle"* and *"a place
where i can search a email and get to see or recover a password for any member
… after they enter this code they get an error message … make sure as the admin
can access the password of any user after i enter the email"*.

### Premium access — already done, verified live

No code generation exists anywhere (the `innerCircle` code lane was deleted in
Batch 8). `/admin → Premium access` already has exactly what was asked for: an
email/username/WhatsApp box and the Free Premium **toggle**. Checked against the
production bundle, not just the source: `Admin-Cm-0CYcy.js` contains
"Give Premium access" and "Free Premium access" and zero occurrences of
`generateCode`. Nothing changed here.

### The password truth (why "recover" means "set a new one")

`@convex-dev/auth` stores `salt:scrypt-hash` in `authAccounts.secret`. It is
one-way: the old password cannot be read by the panel, the database or the
owner. So the new admin card (`Distributors → Find a member`) does the only
safe equivalent, after the owner enters the email (or @username / WhatsApp
number):

- shows **which** account it is — name, email, username, number, plan, granted
  premium, verified state, active devices, join date;
- offers a strong suggestion (no `0/O/1/l/I`) and writes it on one click;
- writes the hash through **lucia's Scrypt with the provider's exact parameters**
  (`N=16384, r=16, p=1, dkLen=64`, 16-byte salt, NFKC) — proven in the test by
  verifying the stored hash with the same verifier the Password provider uses;
- confirms the address (otherwise the member would be bounced into an email
  verification they cannot receive) and **kills every session + refresh token**
  in the same transaction;
- shows the new password once, with Copy and "Send on WhatsApp" (the member's
  own number, prefilled) — the old one is never claimable as readable.

Guest / social-only accounts are refused in plain language (no dead button).

**Stale-target guard:** the write uses the term that produced the card, never
the live search box, and "Set password" is held with a "press Search again"
note as soon as the box is edited — so a half-typed address can never reset the
person the card is still describing.

### The reset-code error members hit

Evidence from the live DB: a `resend-email-reset` code was issued and never
consumed — i.e. the submitted digits did not match the only live code. The
auth layer keeps **one** code per account, so a second "send code" cancels the
first, and the first email often arrives first. Three fixes:

1. `withSingleAttempt` replaces `withConnectionRetry` for the confirmation: a
   reset code is single-use, so retrying after a timeout re-sent a spent code
   and produced "Invalid code" even when the password had already been saved.
2. A failed attempt clears the six digits (no more re-tapping the same doomed
   submission, which burns the 8/minute per-account bucket) and the copy
   distinguishes wrong/expired code, too-many-tries, and a lost connection
   ("try signing in with the new password first").
3. The copy states the only-newest-email rule, the reset step can send a fresh
   code without leaving the screen, and the dead end points at the admin reset
   above. A non-email entry is refused before it reaches the provider.

### Verification (batch 13)

- `adminPasswordRecovery.test.ts` — 14 backend tests: lookup by email/case/
  username/WhatsApp; guest honesty; admin gate (wrong password writes nothing);
  hash verifies with the provider's Scrypt and the old one no longer does;
  address confirmed; sessions + refresh tokens gone; short/mixed/unknown/
  guest refusals.
- `adminMemberRecovery.test.tsx` — 5 render pins: search call args, member
  card, strong suggestion, set → password handed back once + WhatsApp link,
  guest refusal, no-ambiguity alphabet.
- `passwordResetFlow.test.ts` — 8 pins on the single-use/no-retry rule and the
  new copy.
- Full suite, 3 shards: **142 files, 2 376 tests**, all pass (835/770/771).
  `bun convex dev --once` ready, `tsc -b --noEmit` clean, eslint 0 errors
  (warnings are the existing `any`-in-convex convention).

### Left for the owner

- The admin card is frontend code: it appears on the live site after the next
  deploy. The Convex functions are already pushed.
- Passwords remain unreadable by design. If a member is locked out, use
  `Distributors → Find a member` and hand them the new one.

---

## Batch 14 — one switch per granted account (owner, 21 Oct)

Owner: *"Add a per-member on/off switch next to each granted account in the
Premium access tab."*

Each row in `Premium access → Granted accounts` now ends with the same kind of
switch as the master control, named for that person
(`aria-label="Premium access for <name>"`, `role="switch"`). Flipping it calls
the existing `setPremiumAccessByEmail` with `active: !granted`:

- **Premium on** — the row's badge says `PREMIUM · granted`, switch green.
- **Saved · master switch off** — a grant parked while Free Premium is OFF is
  still ON: turning it off REMOVES the person (so the master switch never
  resurrects someone the owner removed); it is not counted as removed.
- **Premium off** — switch grey; flipping it on grants (or parks) again.

The old Remove/Restore button pair is gone, and the grant copy now says
"until you switch that person off below" instead of naming a button that no
longer exists. Rows with no identifier at all (no email/username/number) keep
the switch disabled rather than offering a control the server cannot resolve.

### Verification (batch 14)

- `freePremiumSwitch.test.ts` → 2 new pins (per-member switch wiring, parked
  grant counts as ON) and no `Remove access` / `Restore access` left.
- `innerCircle.test.ts` → the panel pin now checks the switch instead of the
  removed button.
- `adminMemberRecovery.test.tsx` also guards the stale-target rule and pins
  that the card is really mounted in the Distributors tab.
- Full suite 3 shards: **142 files, 2 380 tests** (835 / 774 / 771).
  `tsc -b --noEmit` clean, eslint 0 errors.
