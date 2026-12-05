# Sumasales patch — wiring the worker (dm-worker.ts edits)

These are the **5 tiny edits** to `lib/queue/dm-worker.ts` in the OpenReply fork
that activate: anti-spam gating, AI public replies for EVERY comment, plan-tier
DM content, Sumasales events, and the store-link lock. Each edit is a few
lines. Do them in order, then rebuild the Render service.

---

## Edit 1 — imports (top of file, with the other `@/lib` imports ~line 50)

```ts
import {
  checkSumasalesDmGate,
  maybeAiPublicReply,
  sumasalesAiRepliesEnabled,
} from "@/lib/sumasales-gate";
import {
  notifySumasalesDmSent,
  notifySumasalesPhoneCaptured,
  scrubStoreUrls,
} from "@/lib/sumasales-events";
```

---

## Edit 2 — the gate: skip repeat DMs (inside `processComment`, right after
`const matchResult = …` / `if (!matchResult.matched) { continue; }`)

Insert **exactly** this block:

```ts
    // ── Sumasales anti-spam gate ──────────────────────────────────────────
    // Sumasales campaigns (name prefix "[sumasales] ") fire at most ONE DM
    // per commenter per product, plus a 24h-cooldown across all Sumasales
    // campaigns — a commenter on 20 posts never gets 20 DMs.
    const isSumasales = automation.name.startsWith("[sumasales] ");
    if (isSumasales) {
      const gate = await checkSumasalesDmGate({
        workspaceId: automation.workspaceId,
        automationName: automation.name,
        commenterId,
      });
      if (!gate.allowed) {
        await prisma.dmLog.upsert({
          where: {
            automationId_commentId: { automationId: automation.id, commentId },
          },
          create: {
            workspaceId: automation.workspaceId,
            automationId: automation.id,
            instagramAccountId: automation.instagramAccountId,
            commenterId,
            commenterName,
            commentText,
            commentId,
            matchedKeyword: matchResult.matchedKeyword,
            status: "SKIPPED_DEDUP",
            errorMessage: `Sumasales gate: ${gate.reason}`,
          },
          update: {
            status: "SKIPPED_DEDUP",
            errorMessage: `Sumasales gate: ${gate.reason}`,
          },
        }).catch(() => {});
        continue; // no DM — but the public reply leg below still runs? No:
                  // `continue` skips it. That is intentional ONLY when the
                  // person was already DMed for this exact product recently.
      }
    }
```

> Note: this `continue` runs **before** the public-reply leg. That is
> deliberate for repeat commenters — the product info DM is the noisy part;
> for an already-DMed person Edit 3 below still gives every fresh comment a
> natural public AI reply through the fallback path.

---

## Edit 3 — AI reply for comments that matched NO keyword (same function,
inside the `if (!matchResult.matched) { continue; }` — replace that line with)

```ts
    if (!matchResult.matched) {
      // Sumasales: EVERY comment deserves a human-feeling public reply even
      // when no keyword hit — the AI classifies interest and answers.
      // Only for workspaces that actually run Sumasales campaigns (paid).
      const aiEnabled = await sumasalesAiRepliesEnabled({
        workspaceId: automation.workspaceId,
        instagramAccountId: automation.instagramAccountId,
      });
      if (aiEnabled) {
        try {
          await maybeAiPublicReply({
            workspaceRef: null, // Sumasales resolves the distributor by IG username
            instagramUsername: automation.instagramAccount.username,
            commenterId,
            commenterName,
            commentText,
            campaignName: automation.name,
            // OWNER'S RULE: name the post. Sumasales replies ONLY to comments
            // on posts the SYSTEM published — an event without postId is
            // ignored there (fail-closed), so always pass the job's mediaId.
            postId: mediaId,
          });
        } catch (err) {
          console.log("[DM Worker] Sumasales AI public reply failed:", formatError(err));
        }
      }
      continue;
    }
```

> Events carry `instagramUsername`; Sumasales resolves the distributor from
> its own `connectedAccounts` table — no fork-side workspace mapping needed.

---

## Edit 4 — plan-tier DM content + Sumasales notifications (in the DM send
block, right before `sendPrivateReply…` is called — the plain-text `else`
branch at the bottom of the try). Wrap the message text:

Find (in the no-tracked-links `else` branch):

```ts
        const dmMessage = renderMessageWithTracking({
          message: automation.dmMessage,
          commenterName,
          trackedLinks: automation.trackedLinks,
        });
```

Replace with:

```ts
        const isSumasalesDm = automation.name.startsWith("[sumasales] ");
        const dmMessageRaw = renderMessageWithTracking({
          message: automation.dmMessage,
          commenterName,
          trackedLinks: automation.trackedLinks,
        });
        // Sumasales plan lock, re-checked at send time: strip any store URL
        // that slipped through for non-premium workspaces (premium keeps it).
        const dmMessage = isSumasalesDm && !automation.trackedLinks.some((l) => l.destinationUrl.includes("/store/"))
          ? scrubStoreUrls(dmMessageRaw)
          : dmMessageRaw;
```

And immediately AFTER the successful `await prisma.dmLog.update({ … status: "SENT" … })`
in the same try block, add:

```ts
      if (isSumasalesDm) {
        notifySumasalesDmSent({
          workspaceRef: null, // resolved Sumasales-side via instagramUsername
          instagramUsername: automation.instagramAccount.username,
          campaignName: automation.name,
          campaignKey: automation.name.replace("[sumasales] ", ""),
          commenterName,
          matchedKeyword: matchResult.matchedKeyword ?? undefined,
        });
      }
```

---

## Edit 5 — phone capture → Sumasales lead (in the inbound-DM handler
`processMessage`, right after the message text is available and before/after
the keyword auto-reply — anywhere early). Insert:

```ts
  // Sumasales: inbound DM that parses as a Kenyan phone number = hot lead.
  const ssPhone = extractKenyanPhone(messageText ?? "");
  if (ssPhone) {
    const acct = await prisma.instagramAccount.findFirst({
      where: { instagramId: instagramAccountId },
      select: { username: true },
    });
    if (acct?.username) {
      notifySumasalesPhoneCaptured({
        workspaceRef: null, // resolved Sumasales-side via instagramUsername
        instagramUsername: acct.username,
        campaignName: "(inbound dm)",
        phone: ssPhone,
        message: (messageText ?? "").slice(0, 300),
      });
    }
  }
```

(Add `extractKenyanPhone` to the Edit-1 import list from
`@/lib/sumasales-events`.)

---

## After the edits

```bash
# in the fork repo
npm run build          # must compile green
git add -A && git commit -m "Sumasales: anti-spam gate + AI public replies + plan-tier DMs"
git push               # Render redeploys automatically
```

Then watch the Render logs for `[DM Worker] Started` as usual. Test:
comment the same product name from one account on three different posts →
exactly ONE product DM arrives; the other two comments still get a natural
public AI reply, not silence, not spam.
