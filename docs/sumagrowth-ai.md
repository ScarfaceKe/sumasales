# SumaGrowth AI

SumaGrowth AI is the Premium-only growth machine inside SumaSales. It turns a
real storefront product into a complete selling system: **an offer page, a
seven-day content sprint, a WhatsApp sales playbook, and measured first-party
attribution** — then runs a $0 daily organic lane at the store's learned best
time. Every Premium seller skips the approval click for complete $0 campaigns;
paid budgets still stop at human approval. It never spends, changes prices,
changes stock, messages customers, or touches payments.

Tom Daktari (`/store/tomdaktari`) is the first live business and the first
commercial proof of the workflow.

## What to tell a customer

**What is SumaGrowth AI?** It is the Premium growth department inside
SumaSales. It reads your real storefront, products, posts and measured taps,
then turns one product into an offer page, a seven-day content sprint, a
WhatsApp sales script, ad angles and a tracked link.

**How does it work?** One AI cycle produces the campaign plan. The copy is
screened for forbidden health claims before it is saved. Every Premium seller
auto-approves complete $0 campaigns; a campaign that proposes paid spend still
waits for the owner's approval. The approved campaign then queues a launch post
and one organic post a day for the next seven days at the store's learned best
time.

**Where does it post?** To the Facebook Page and Instagram Business account
connected in **Social Connections**. It does not post to WhatsApp Status
(WhatsApp has no status-posting API), and SumaGrowth does not use TikTok in this
workflow. If only Facebook is connected, it posts to Facebook only. The posts
link to the campaign offer page at `/g/<campaignCode>`.

**Why is it $0?** The daily campaign lane is organic reach, not paid ads, so it
authorises no ad budget. SumaGrowth is included in Premium; there is no separate
campaign fee. A paid ad is optional and lives in the Ad Manager — the seller
pays Meta directly, and SumaSales never spends that money.

**Why does the dashboard show 0 views, taps or revenue?** Those are measured
numbers, not guaranteed results. A new post can be published before the next
metrics sync. A view is not a tap, a tap is not a chat, and a chat is not a sale;
confirmed revenue only counts completed M-Pesa payments. Zero with no
measurement stamp means "not measured yet", not a fabricated result.

## What is built

| Area | Implementation |
| --- | --- |
| Runtime | The existing Vite/React app, Convex database, auth, and scheduled functions |
| UI | **Dashboard → SumaGrowth AI** (`src/components/dashboard/SumaGrowthTab.tsx`) |
| Orchestration | `src/convex/sumaGrowth.ts`, with the policy in `src/convex/sumaGrowthPolicy.ts` |
| Model | Gemini via `src/convex/ai.ts`, using the existing `GOOGLE_API_KEY` |
| Data | Existing `miniStores`, `products`, `posts`, `leads`, `customerPayments`, `miniStoreClicks` |
| New persistence | `growthRuns` (execution log), `growthCampaigns` (approval queue + launch kit), `growthEvents` (offer views/taps), and optional `paperclipTasks` (best-time reviews) |
| Public offer | `/g/<campaignCode>` — a mobile-first campaign page with product facts, FAQ and a direct WhatsApp CTA |
| Tracking | Dedicated offer-page events plus UTM links and `miniStoreClicks.campaignCode` on real order taps |
| Sales kit | Seven-day content sprint, first reply, qualification, offer, three objection responses, follow-up and close |

The seven specialist roles (Growth Director, Market Intelligence, SEO, Creative,
Paid Ads, WhatsApp Sales, Growth Analytics) are represented in the prompt and
shown in the dashboard. **One model call produces all seven outputs** for this
milestone. That keeps cost and latency predictable and avoids pretending that
seven independent agents are running when they are not. The output is one
campaign record with specialist sections and the complete launch kit, not seven
separate chat transcripts.

The model is asked for a strict JSON contract. The parser additionally repairs
two observed model slips — a stray CJK token where an opening quote belongs, and
literal control characters inside strings — while still failing closed on a
truncated or genuinely incomplete response. Customer-facing copy is checked for
forbidden cure/treat/heal/prevent/reverse claims before anything is saved.

## Paperclip employee decision

Paperclip is an open-source **self-hosted Node.js/Postgres control plane**, not
an API that can run inside a Vite/Convex deployment. The bridge is therefore an
optional adapter around the native employee, not a second process in this
workspace. The native employee is applied first every day; Paperclip can refine
the slot asynchronously. A Paperclip outage, timeout or malformed callback
never stops the daily lane.

**Architecture**

```
Convex cron / manual review
  → native decision applied immediately
  → optional Paperclip routine webhook (one review per store per Nairobi day)
  → Paperclip agent calls back POST /paperclip/best-time/decision
  → Convex validates task + 48-hour window, then moves only the posting clock
```

The bridge is **dormant until all three Convex environment variables exist**:

| Variable | Purpose |
| --- | --- |
| `PAPERCLIP_ROUTINE_WEBHOOK_URL` | The routine trigger's `/fire` URL from your self-hosted Paperclip, including `/api` |
| `PAPERCLIP_WEBHOOK_SECRET` | The Bearer secret Paperclip returned when the webhook trigger was created |
| `PAPERCLIP_CALLBACK_SECRET` | A separate random shared secret the Paperclip routine uses to authenticate its callback |

`CONVEX_SITE_URL` is a Convex system variable and is used to build the callback
URL. If it is unavailable, the bridge stays dormant rather than guessing a URL.

**Set up a self-hosted instance**

1. Start Paperclip on a computer or server and open its board. Create a routine
   for best-time analysis. Use a routine that has access to its own environment
   for the callback secret. **For this push bridge, Paperclip must have a public
   HTTPS origin that Convex can reach** — `http://localhost:3100` is fine for
   looking around, but it is not reachable from the hosted Convex deployment.
   Either run Paperclip on a small VPS with HTTPS, or put a stable HTTPS tunnel
   in front of it. Do not expose a `local_trusted` instance directly to the
   internet; use Paperclip's authenticated mode behind HTTPS.
2. Create a webhook trigger for the routine:

   ```bash
   curl -X POST "https://YOUR-PAPERCLIP-HOST/api/routines/ROUTINE_ID/triggers" \
     -H "Authorization: Bearer YOUR_BOARD_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"kind":"webhook","label":"SumaGrowth best time","enabled":true,"signingMode":"bearer"}'
   ```

   The response contains `webhookUrl` and `webhookSecret`. Store them in Convex
   (not in this repository):

   ```bash
   bunx convex env set PAPERCLIP_ROUTINE_WEBHOOK_URL "https://YOUR-PAPERCLIP-HOST/api/routine-triggers/public/PUBLIC_ID/fire"
   bunx convex env set PAPERCLIP_WEBHOOK_SECRET "THE_WEBHOOK_SECRET"
   bunx convex env set PAPERCLIP_CALLBACK_SECRET "$(openssl rand -hex 32)"
   ```

   Add the same callback secret to the Paperclip process environment as
   `PAPERCLIP_CALLBACK_SECRET`. The review payload never contains either
   secret; it only contains the literal header template
   `Bearer PAPERCLIP_CALLBACK_SECRET`.
3. Give the routine this task contract:
   - Read `store`, `measurement`, `nativeRecommendation`, and `taskId` from the
     webhook payload.
   - Choose a Nairobi posting hour/minute (0–23 / 0–59) for this store, using
     measured views and WhatsApp taps. A view without a tap is evidence, not a
     failed post.
   - `POST` to `callback.url` within 48 hours with:

     ```json
     {
       "taskId": "<callback.taskId>",
       "hourEat": 20,
       "minuteEat": 30,
       "reason": "Short evidence-based explanation"
     }
     ```

     Send `Authorization: Bearer $PAPERCLIP_CALLBACK_SECRET` and
     `Content-Type: application/json`.
   - Do not change prices, budgets, stock or customer messages. The callback
     schema has no fields for them; the Convex handler rejects anything without
     a valid clock.
4. The next daily review (07:10 EAT) creates a task. The dashboard's
   **SumaGrowth AI** tab shows `Paperclip connected` and the latest task status
   only when all three variables exist. Otherwise the native best-time employee
   runs normally and no Paperclip setup warning is shown to the seller.

**Idempotency and safety**

- One task per store per Nairobi day (`storeId:dateKey`), enforced by an index.
- A callback is accepted once. A duplicate returns the already-applied slot
  without moving the clock again.
- Tasks expire after 48 hours and never apply late.
- The callback only changes `growthPostingHour` / `growthPostingMinute`, moves
  future scheduled campaign and holiday posts, and records the source as
  `paperclip`. It cannot spend, price, stock or message a buyer.
- The native employee remains the fallback and is applied before Paperclip is
  contacted.

**Other tools:** Hermes is for long-running general agents, Ollama needs a GPU
worker, and n8n would duplicate Convex's durable scheduler. Gemini remains the
text model already configured for the campaign copy.

## The workflow

1. The owner opens **SumaGrowth AI** (Premium only) and optionally chooses a
   product.
2. `runGrowthCycle` re-checks the Premium entitlement, loads the storefront,
   products, recent posts, leads, confirmed payments, and store taps, then
   creates a `growthRuns` row with status `running`.
3. `generateGrowthPlan` sends a strict prompt to Gemini. The model must return
   JSON with the seven specialist sections, one campaign, the offer page copy,
   the seven-day sprint, the WhatsApp kit and the ad angles.
4. The parser rejects missing fields, non-JSON output, and invented health
   claims. Provider failures are translated into an owner-readable message and
   saved on the failed run; the UI does not get a raw 503.
5. A `growthCampaigns` row is saved with status `pending_approval`, including a
   public offer path at `/g/<campaignCode>`.
6. Every Premium seller's complete $0 campaign is approved automatically: the
   offer page becomes public **and the $0 organic autopilot is armed** for the
   next seven days. A campaign that proposes paid spend still waits for the
   owner's approval. It does **not** launch paid ads, spend money, change a
   price, or message a customer.
7. `scheduleCampaignPosts` creates one post per Nairobi day on the connected
   Facebook/Instagram accounts, using the AI's seven-day plan and the store's
   learned best-time slot. Auto-approval or manual approval also creates a
   launch post a couple of minutes later. A campaign + date key makes the lane
   idempotent; the daily top-up keeps the next seven days filled from Monday to
   Monday. The owner can pause or resume it from the dashboard.
8. The campaign product is featured on even days; the store's other sellable
   products rotate on odd days with factual, product-specific copy. A non-
   campaign post links to the storefront with the campaign attribution, so a
   real Order Now tap still records against the campaign.
9. The owner still shares the offer link and handles the WhatsApp
   conversation. The first approved public visit stamps `launchedAt`.

## Best-time AI employee

Each store gets its own slot, not a hardcoded company-wide hour.

- **Start:** 19:00 EAT, a defensible evening default for WhatsApp-first buyers.
- **Measure:** published posts' measured views and their per-post WhatsApp tap
  counter (`whatsappClicks`, written by the `/r/<postId>` redirect). A post with
  zero measured views is unknown, not a zero-click failure.
- **Learn:** the employee groups performance by the Nairobi hour the post was
  scheduled for. If the current slot is below the 2.5% click-rate target and
  the store's own data has a better measured hour, it moves there.
- **Explore:** after six posts in a weak slot with no clear winner, it tests the
  next candidate slot (07:30, 10:00, 12:30, 17:00, 19:00 or 20:30 EAT).
- **Do not thrash:** it waits at least three days between changes. A slot at or
  above target becomes stable and is reviewed weekly. A seller can run the same
  review immediately from the dashboard.
- **Reschedule:** future campaign posts and the next holiday post move to the
  new clock. Already-due and published posts never move.

The daily `sumagrowth-best-time-employee` cron runs at 07:10 Nairobi and only
reads that store's rows. It never changes a price, spends money, or messages a
customer. When the optional Paperclip bridge is configured, the same daily
review also sends one aggregate task to Paperclip after the native decision is
saved; Paperclip may refine the clock within 48 hours.

The run log records every step, so the dashboard shows what actually happened.

## Premium gate and security

- `getWorkspace` returns `premium: false` for any user whose resolved tier is
  not Premium. The dashboard tab itself is registered as a Premium feature.
- `gatherContext` and `runGrowthCycle` re-check the entitlement on the server;
  `startRun` and `completeRun` are internal and only reachable after that gate.
  Hiding the UI is not the security boundary.
- Manual approval and rejection require the authenticated owner; the campaign
  is looked up by both campaign ID and user ID.
- Auto-approval happens only inside the server-side complete-run path and only
  for a complete $0 plan; a paid budget still waits for the owner.
- Arming a campaign schedules organic posts only. It never creates a paid ad,
  changes a storefront price, changes stock, touches payments, or sends an
  unsolicited customer message. The daily scheduler writes only `posts` rows on
  platforms the owner already connected.
- A campaign tap alerts the **seller's own** registered WhatsApp number (fast
  reply), never the customer. The seller's reply queue marks a tap handled
  only after a human confirms it.
- Health claims are checked before saving. The campaign explicitly records
  compliance notes and is a draft for human review, not published copy. A
  buyer's question may contain the word "cure"; the gate checks the seller's
  answer, not the customer's concern.
- The public offer page reveals only buyer-safe fields. It never exposes the
  market brief, budget, ad plan, run log or user ID. A pending offer is visible
  only to its owner as a preview.
- API keys stay in Convex environment variables. The dashboard never receives
  the model key.

## Real metrics and attribution

The dashboard reads the database; there are no demo numbers.

- **WhatsApp link taps** are deliberate taps on a post's WhatsApp CTA. The
  `/r/<postId>` page resolves the chat without writing anything; only pressing
  "Open WhatsApp" confirms the count. Previews, crawlers and page reloads do
  not move it. A tap is still not a chat: the customer counts only when they
  send a message in WhatsApp, which the app cannot observe without the
  WhatsApp Business API.
- **Store order taps** are clicks on a storefront's Order Now button. They are
  not orders.
- **Confirmed leads** are `leads` with converted status.
- **Confirmed revenue** is the sum of completed `customerPayments`; it is shown
  separately from taps and leads.
- **Offer page views** are `growthEvents.page_view` rows, deduped per browser
  so a refresh cannot inflate them. They are visits, not people.
- **Offer WhatsApp taps** are `growthEvents.whatsapp_tap` rows from the public
  offer CTA. They are taps, not chats.
- **Offer store taps** are `growthEvents.store_tap` rows when a visitor chooses
  the full storefront. They are taps, not orders.
- **Campaign order taps** come from `miniStoreClicks.campaignCode`, which is read
  from `utm_campaign` when a visitor taps Order Now on a link produced by
  SumaGrowth. This is campaign-attributed intent, not a sale.

A closed loop to revenue requires order/customer identifiers on confirmed
payments and a conversion event from the WhatsApp conversation. Those are not
present yet, so the UI says "confirmed revenue" only for payment records that
actually exist and leaves the gap visible. Campaign revenue is deliberately not
estimated by dividing taps or multiplying a price.

## Offer page and tracked links

Every new campaign gets a dedicated public offer page:

```
https://sumasales.co.ke/g/<campaignCode>
```

The commercial link appended to posts is:

```
/g/<campaignCode>?utm_source=sumagrowth&utm_medium=social&utm_campaign=<campaignCode>&utm_content=<productId>
```

The page records `page_view`, `whatsapp_tap` and `store_tap` events in
`growthEvents`; no customer identity is stored. The full-store link carries the
same `utm_campaign`, so a later Order Now tap is stored on
`miniStoreClicks.campaignCode`. Older campaigns that predate the offer page keep
their original store links and still work.

## Setup and deployment

### Local

```bash
bun install
bun convex dev          # interactive: regenerates Convex types and syncs functions
bun run dev             # Vite frontend
```

The browser runtime supplies the Vite preview; do not start a second server.

### Environment

| Variable | Where | Purpose |
| --- | --- | --- |
| `GOOGLE_API_KEY` | Convex environment | Gemini generation; already used by the app |
| `VITE_CONVEX_URL` | Frontend build | Existing Convex connection |

Set the Convex key with:

```bash
bunx convex env set GOOGLE_API_KEY <key>
```

No new third-party account or paid subscription is required for this milestone.

### Verify

```bash
bunx vitest run src/__tests__/sumaGrowthPolicy.test.ts src/__tests__/sumaGrowthBackend.test.ts src/__tests__/postingTimePolicy.test.ts
bun tsc -b --noEmit
bun convex dev --once
```

For a live Premium account, run the growth cycle from the dashboard. A
successful cycle creates a `ready` run and a campaign: complete $0 campaigns
are approved and armed automatically, while paid campaigns remain
`pending_approval`. The owner can open `/g/<campaignCode>` while signed in to
preview the public page.

## Known limits and next milestones

1. **Organic publishing is live.** Auto-approval or manual approval arms a
   seven-day Facebook/Instagram lane and pushes the launch post; the dashboard
   can pause it and delete its queued posts.
   WhatsApp Status copy still needs a human because the platform has no status-
   posting API.
2. **Best-time learning needs measured data.** It starts with 19:00 EAT and
   needs measured posts before a defensible move; the normal shift threshold is
   three posts and 60 measured views at the current slot, while a clearly
   better measured hour can move it sooner. A platform that returns no insights
   leaves the employee in learning mode rather than inventing a result.
3. **Holiday lane.** An owner can opt in, choose a discount and let the daily
   sweep schedule a holiday post at the learned best time. Only verified immune
   products and the Ginseng, Cordyceps and Reishi coffees are eligible; the
   active campaign's product is excluded. The discount is confirmed in WhatsApp
   and never rewrites a storefront price.
4. **Paid ads.** The Ad Manager remains a separate, human-reviewed flow. No
   budget is spent automatically; the SumaGrowth panel deep-links into it.
5. **Referral loop.** Every store has a deterministic referral link. Visits and
   order taps are counted without storing buyer identity; the reward is copy
   the seller honours in chat.
6. **Fast replies.** A campaign tap sends an immediate WhatsApp alert to the
   seller and enters a 10-minute-target queue. The queue is not a claim that a
   customer sent a message.
7. **Attribution.** Add a stable customer/order ID to confirmed payments and a
   server-side conversion event from WhatsApp. Until then, campaign taps cannot
   be called sales.
8. **WhatsApp CRM.** The follow-up script is a draft. Official WhatsApp Business
   Platform access, consent records, and human-assisted reply review are needed
   before any outbound message.
9. **More agents.** Split specialist calls only when there is a measured reason
   (quality, latency, or cost), and keep a single approval record per campaign.
10. **Multi-business onboarding.** The data model is already user-scoped; a
    reusable onboarding flow needs organization/tenant records before a second
    business can be isolated properly.
11. **Paperclip control plane.** The employee routine is native today. Hosting
    Paperclip itself needs a separate Node.js/Postgres deployment and its own
    credentials; connecting it should be a deliberate infrastructure step, not
    a hidden dependency of the storefront.
12. **Hands-free campaign approval.** Every Premium seller's complete KES 0
    campaign auto-approves. Any campaign that proposes paid spend still
    requires the owner's explicit approval; auto-approval must never become an
    auto-spend path.
