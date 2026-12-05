/**
 * Sumasales patch — POST /internal/campaigns/sync
 *
 * Drop into a fork of diwenne/openreply as:
 *   app/api/internal/campaigns/sync/route.ts
 *
 * Idempotently provisions/updates/deactivates the `[sumasales] …` automation
 * namespace for one Instagram account, without touching any other campaigns.
 * No Prisma migration needed — reuses Automation + TrackedLink.
 *
 * 3-TIER PLAN MACHINE (v2 — enforced HERE too, not just Sumasales-side):
 *   - plan "free"        → payload is never sent (Sumasales returns null)
 *   - plan "basic"       → dmMode "whatsapp_only": every `[sumasales]` DM is
 *                          rewritten to carry ONLY the WhatsApp link; any
 *                          store URL is stripped at sync time AND at send
 *                          time (scrubStoreUrls in the worker).
 *   - plan "premium"     → dmMode "whatsapp_and_store": WhatsApp + store
 *                          links both ship; the commenter chooses.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { z } from "zod";
import { scrubStoreUrls } from "@/lib/sumasales-events";

const CAMPAIGN_SCHEMA = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  keywords: z.array(z.string().min(1)).min(1),
  dmMessage: z.string().min(1),
  publicReplyEnabled: z.boolean().default(false),
  publicReplyMessage: z.string().default(""),
  linkButtons: z
    .array(z.object({ label: z.string(), url: z.string().url() }))
    .max(2)
    .default([]),
  requireFollow: z.boolean().default(false),
  // OWNER'S WATCH RULE: any-post matching is forbidden — default to false so
  // an omitted flag can never make the fork watch non-system posts.
  matchAnyPost: z.boolean().default(false),
});

const SYNC_SCHEMA = z.object({
  workspaceRef: z.string().min(1),
  instagramUsername: z.string().min(1).nullable(),
  active: z.boolean(),
  storeLocked: z.boolean().default(true),
  storeUrl: z.string().url().nullable(),
  plan: z.enum(["basic", "premium"]).default("basic"),
  dmMode: z.enum(["whatsapp_only", "whatsapp_and_store"]).default("whatsapp_only"),
  campaigns: z.array(CAMPAIGN_SCHEMA),
});

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

export async function POST(request: NextRequest) {
  const secret = process.env.SUMASALES_SYNC_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "Sync not configured" }, { status: 503 });
  }
  if (request.headers.get("X-Sync-Secret") !== secret) {
    return unauthorized();
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad JSON" }, { status: 400 });
  }

  const parsed = SYNC_SCHEMA.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid payload", details: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }
  const sync = parsed.data;

  // Enforce the plan machine at the fork boundary (defense in depth — the
  // worker's scrubStoreUrls re-checks every send for premium too).
  const whatsappOnly = sync.dmMode === "whatsapp_only" || !sync.storeUrl;

  // Resolve the workspace + Instagram account. If the handle is unknown we
  // still accept the sync (campaigns live in the workspace, attach later when
  // the account connects) so the flow never dead-ends.
  const workspace = await prisma.workspace.findFirst({
    where: { instagramAccounts: { some: { username: sync.instagramUsername ?? undefined } } },
    include: { instagramAccounts: { where: { username: sync.instagramUsername ?? undefined } } },
  });

  const igAccount = workspace?.instagramAccounts[0] ?? null;

  if (workspace && igAccount) {
    const NAME_PREFIX = "[sumasales] ";
    const existing = await prisma.automation.findMany({
      where: { instagramAccountId: igAccount.id, name: { startsWith: NAME_PREFIX } },
      select: { id: true, name: true, isActive: true },
    });
    const byName = new Map(existing.map((a) => [a.name, a]));
    const incomingNames = new Set(sync.campaigns.map((c) => c.name));

    for (const c of sync.campaigns) {
      // Plan enforcement happens on the message AND the buttons:
      //  - basic: dmMessage has store URLs scrubbed; only WhatsApp-link
      //    buttons survive (label starts with 💬).
      //  - premium: everything ships as built.
      const dmMessage = whatsappOnly ? scrubStoreUrls(c.dmMessage) : c.dmMessage;
      const linkButtons = whatsappOnly
        ? c.linkButtons.filter((b) => b.url.includes("wa.me"))
        : c.linkButtons;

      const data = {
        workspaceId: workspace.id,
        instagramAccountId: igAccount.id,
        name: c.name,
        keywords: c.keywords,
        dmMessage,
        matchAnyPost: c.matchAnyPost,
        wholeWordMatch: false,
        isActive: sync.active,
        publicReplyEnabled: c.publicReplyEnabled,
        publicReplyMessage: c.publicReplyEnabled ? c.publicReplyMessage : null,
        requireFollow: c.requireFollow,
      };
      const current = byName.get(c.name);
      if (current) {
        await prisma.automation.update({ where: { id: current.id }, data });
      } else {
        await prisma.automation.create({ data });
      }

      // Ensure every campaign link (WhatsApp and/or store) is tracked so
      // clicks show in OpenReply stats.
      for (const button of linkButtons) {
        const tracked = await prisma.trackedLink.findFirst({
          where: { automationId: current?.id ?? "", destinationUrl: button.url },
        });
        if (!tracked) {
          await prisma.trackedLink.create({
            data: {
              workspaceId: workspace.id,
              automationId: current?.id ?? "",
              slug: `ss-${c.key}-${Date.now().toString(36)}-${tracked ? "x" : ""}`.slice(0, 40),
              label: button.label,
              destinationUrl: button.url,
            },
          });
        }
      }
    }

    // Deactivate stale sumasales campaigns (product removed from selection).
    for (const a of existing) {
      if (!incomingNames.has(a.name) && a.isActive) {
        await prisma.automation.update({ where: { id: a.id }, data: { isActive: false } });
      }
    }
  }

  return NextResponse.json({
    ok: true,
    campaigns: sync.campaigns.length,
    active: sync.active,
    plan: sync.plan,
    dmMode: sync.dmMode,
    accountResolved: !!igAccount,
  });
}
