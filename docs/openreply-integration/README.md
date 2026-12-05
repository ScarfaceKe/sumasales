# Sumasales patch for OpenReply

Tiny add-on for the MIT-licensed [diwenne/openreply](https://github.com/diwenne/openreply)
fork that lets Sumasales provision campaigns automatically.

## What it adds

`POST /internal/campaigns/sync` — protected by the `X-Sync-Secret` header
(env: `SUMASALES_SYNC_SECRET`).

Sumasales' Convex backend calls it with:

```json
{
  "workspaceRef": "<sumasales userId>",
  "instagramAccountRef": "<platformUserId or null>",
  "instagramUsername": "<handle or null>",
  "active": true,
  "storeLocked": false,
  "storeUrl": "https://sumasales.app/store/<slug>",
  "distributor": { "name": "Jane", "whatsappNumber": "+2547..." },
  "campaigns": [
    {
      "key": "product-<id>",
      "name": "[sumasales] Product Name",
      "keywords": ["PRODUCT NAME", "PRODUCT", "NAME"],
      "dmMessage": "full product knowledge DM",
      "publicReplyEnabled": true,
      "publicReplyMessage": "Check your DM 📩",
      "linkButtons": [{ "label": "🛒 Order …", "url": "…" }],        "requireFollow": false,
        "matchAnyPost": false
    }
  ]
}
```

Behaviour:
- Campaigns are matched by `name` (the `[sumasales] …` prefix namespaces them),
  scoped to the workspace that owns `instagramUsername`.
- OWNER'S WATCH RULE (mandatory): `matchAnyPost` must stay `false`. Sumasales
  publishes posts itself and its AI only ever watches/replies to those — never
  to hand-made or legacy posts on the account. The fork's comment legs are
  therefore post-bound only; comment watching for system posts runs in
  Sumasales' own pipeline (the `posts.isSystemPost` gate), and every
  `comment.received` event must carry the `postId` it landed on or Sumasales
  ignores it (fail-closed).
- Idempotent: existing campaigns are updated in place, new ones created,
  stale `[sumasales]` campaigns for that account are deactivated (never deleted,
  so DM history stays intact).
- `active: false` (locked store / expired subscription) deactivates every
  `[sumasales]` campaign for the account — the store link never ships while
  the distributor's Sumasales store is locked.
- When `storeUrl` is present and the campaign has no tracked link yet, one is
  created automatically so click stats keep working.

## Emitting events back to Sumasales

When a DM is sent or the commenter replies with a phone number, the fork posts
an HMAC-signed event to Sumasales (env: `SUMASALES_WEBHOOK_URL`,
`SUMASALES_WEBHOOK_SECRET`). Three event types flow back:

- `dm.sent` — a `[sumasales]` campaign DM went out (lead + digest)
- `lead.phone_captured` — the commenter replied with a phone number
- `comment.received` — forwarded to `SUMASALES_WEBHOOK_URL` + `-ai`
  (e.g. `https://…convex.site/openreply/comment`); the Sumasales AI classifies
  the commenter's stage and interest %, returns `{reply, stage, interestScore}`
  and the fork posts that reply back on Instagram and keeps the metrics for
  the 3-hour reports. If the AI is unreachable, fall back to the campaign's
  static DM text so commenting never dead-ends.

STORE-LINK LOCK (mandatory, enforced in BOTH systems): Sumasales only ever
marks campaigns `active: true` for premium distributors, and the fork must
also run `scrubStoreUrls()` on every DM it sends when the last sync for that
account had `storeLocked: true`. A basic/trial/free distributor's comments
and DMs therefore can never carry an online-store link, even if a stale
campaign still contains one.

```json
{
  "type": "dm.sent" | "lead.phone_captured",
  "workspaceRef": "…",
  "campaignKey": "product-…",
  "campaignName": "[sumasales] Product Name",
  "commenterName": "…",
  "phone": "07…",          // only on lead.phone_captured
  "message": "…",
  "matchedKeyword": "…"
}
```

Signed as `X-OpenReply-Signature: hex(HMAC-SHA256(rawBody, secret))`.
Sumasales turns each event into a lead and a WhatsApp digest to the
distributor's registered number.

## Install into a fork

1. Copy `campaign-sync/route.ts` into `app/api/internal/campaigns/sync/route.ts`.
2. Copy `campaign-sync/sumasales-events.ts` into `lib/sumasales-events.ts`.
3. In the worker (where a DM send succeeds), call
   `notifySumasalesDmSent({...})`; where an inbound DM text parses as a phone
   number, call `notifySumasalesPhoneCaptured({...})`.
4. Set env vars on both web app and worker:
   - `SUMASALES_SYNC_SECRET` (shared with Sumasales)
   - `SUMASALES_WEBHOOK_URL` (Sumasales Convex URL + `/openreply/webhook`)
   - `SUMASALES_WEBHOOK_SECRET` (shared with Sumasales)
5. `npx prisma generate && npm run build` — no schema migration needed; the
   sync endpoint reuses the existing Automation/TrackedLink models.

Keep the patch to these files so upstream merges stay easy (MIT allows this).
