# TikTok layer — social-studio now, replying bot later

TikTok is the one platform with **no official API for organic comments or DMs**
(Business API = ads, Shop API = commerce, Content Posting API = upload only).
Unofficial scraping bridges risk the distributor's account being banned, so the
strategy is split in two:

1. **Content (NOW)** — [trngochan/social-studio](https://github.com/trngochan/social-studio)
   (MIT) generates AI video scripts via Gemini, produces UGC videos, schedules
   them, and auto-posts to TikTok through the **official Content Posting API**
   (`video.upload`, `video.publish`). Ban-safe, and the same scopes Sumasales
   already uses for its own publishing.
2. **Engagement (LATER)** — the catalog-aware replying bot is already built
   (`src/convex/tiktokEngagement.ts`): same sweet-talk brain as Instagram and
   Facebook (stage-aware natural replies, 0-100 interest scoring, phone
   capture, three-layer store-link lock). It stays **parked** behind an env
   var until a safe bridge exists — activating it later requires **zero code
   changes**, only configuration.

## Part 1 — Deploy social-studio (content engine)

1. Clone `trngochan/social-studio` and follow its README: React frontend +
   FastAPI backend (port 8200) + its `ai-social-pipeline` service (port 8100).
2. Create a TikTok Developer app with the **Content Posting API** scopes
   (`video.upload`, `video.publish`) and complete OAuth so social-studio can
   post. Note TikTok requires app approval for public posting — test with
   `SELF_ONLY` privacy first.
3. In Sumasales → **Settings → Environment**, add:

| Variable | Meaning |
| --- | --- |
| `SOCIAL_STUDIO_URL` | Base URL of your social-studio backend (e.g. `http://your-vm:8200`) |
| `SOCIAL_STUDIO_CHANNEL_ID` | The social-studio channel id that should receive the briefs |
| `SOCIAL_STUDIO_API_KEY` | Optional, if you front the backend with an auth proxy |

## What Sumasales sends

When a distributor **connects TikTok** (and on demand from the dashboard),
Sumasales pushes one script-generation request per **selected product** to
`POST /scripts/generate`. Each brief carries:

- the product's real name, **price in KSh**, benefits, honest cautions, how
  and when to take it — pulled live from the `products` table
- a native Sheng/Swahili opening hook and Kenya reach tags (from the Market
  Kit research) so the video reads local, not translated
- the compliance guardrails (wellness language only, never cure claims)
- the WhatsApp / pay-on-delivery CTA — and the online store link **only when
  that distributor's store is unlocked (premium)**

social-studio's own scheduler daemon then posts the produced videos on the
EAT lunch window (highest TikTok activity) via the official API.

## Part 2 — The replying bot (parked, zero-code later)

The engine lives in `src/convex/tiktokEngagement.ts` and its webhook is
already registered at `POST /tiktok/event`. It is **inert (HTTP 503)** until
`TIKTOK_BRIDGE_WEBHOOK_SECRET` is set. When you later choose or build a safe
TikTok bridge, it needs exactly three things:

1. Post signed events to `<convex-site>/tiktok/event`:
   `{ type: "comment.received" | "dm.received", workspaceRef, commenterId,
   commenterName, message, productName? }`
   with header `X-TikTok-Bridge-Signature: hex(HMAC-SHA256(rawBody, secret))`.
2. Read `{ reply }` from the response and post it back on TikTok.
3. Optionally accept rule syncs at `POST /internal/rules/sync` (one keyword
   reply per selected product, same premium-only store-link policy).

Then in Sumasales → Settings → Environment set `TIKTOK_BRIDGE_URL`,
`TIKTOK_BRIDGE_API_KEY`, and `TIKTOK_BRIDGE_WEBHOOK_SECRET` — the bot wakes
up: comments get AI sweet-talk replies that know the full BF Suma catalog
(prices, benefits, dosage, timing), threads feed the unified 3-hour WhatsApp
report (📸 Instagram + 📘 Facebook + 🎵 TikTok in one message), and phones
captured on TikTok alert the distributor instantly.

Until then, TikTok comments can be answered from the dashboard — the AI reply
is one click away, the distributor just pastes it manually.
