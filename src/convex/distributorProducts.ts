import { ConvexError, v } from "convex/values";
import { query, mutation, internalMutation } from "./_generated/server";
import type { GenericDatabaseWriter } from "convex/server";
import type { DataModel, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";

// ─── MONTH LOCK ───────────────────────────────────────────────────────────
// Once a distributor's rotation reaches 7+ products it is frozen until the
// month ends. `lockedUntil` is stamped on every row at selection time
// (selection time + 30 days); rows from before that field existed fall back
// to their own selection date + 30 days, so an old rotation ages out the
// same way. The lock LIFTS by itself when the window passes — "wait for
// month end" is a real deadline, not a permanent padlock — and the main
// cycle (scheduling / smart narrowing) keeps running on the saved selection
// the whole time. "We don't change, we just continue".
const MONTH_LOCK_MS = 30 * 24 * 60 * 60 * 1000;

// USER-FACING REFUSALS are thrown as ConvexError, never as a plain Error:
// Convex redacts ordinary Error messages in production deployments, so a
// distributor would only ever see "Server Error" instead of the reason.
// A ConvexError's payload is always forwarded to the client, where
// describeError() turns it into the friendly "Changes locked" message.
const LOCK_REFUSAL =
  "Changes locked - wait for month end. Your rotation cannot be edited until the month ends.";

type LockRow = { selectedAt: number; lockedUntil?: number };

/** When this selection's month lock ends (0 = no rows → nothing to lock). */
function lockWindowEnds(rows: LockRow[]): number {
  return rows.reduce(
    (ends, row) => Math.max(ends, row.lockedUntil ?? row.selectedAt + MONTH_LOCK_MS),
    0,
  );
}

/**
 * True when the rotation is inside its month lock: 7+ products saved, the
 * window still open. This is the server-side refusal behind "Changes locked -
 * wait for month end" — there is deliberately no client argument that skips
 * it, so the UI can never make this write succeed on its own.
 */
function isInMonthLock(rows: LockRow[]): boolean {
  if (rows.length < 7) return false;
  return lockWindowEnds(rows) > Date.now();
}

/**
 * THE STOREFRONT FOLLOWS THE ROTATION.
 *
 * `miniStores.selectedProducts` is what the PUBLIC shop shows. It used to be
 * filled once, at profile setup, with EVERY product in the catalogue — so a
 * premium distributor who then chose their own 7–20 products still opened a
 * shop listing all 40. The rotation the distributor actually picked
 * (`distributorProducts`, ordered by when they chose) is the source of truth,
 * so every selection change mirrors itself into the storefront row HERE and
 * the customer sees exactly what this distributor decided to sell.
 *
 * Called by selectProducts / addProduct / removeProduct / smartNarrow, so the
 * public store changes on the next query read — no sweep, no redeploy.
 */
export async function syncStorefrontSelection(
  db: GenericDatabaseWriter<DataModel>,
  userId: Id<"users">,
): Promise<{ synced: number; storeId: Id<"miniStores"> | null }> {
  const store = await db
    .query("miniStores")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  if (!store) return { synced: 0, storeId: null };

  const active = await db
    .query("distributorProducts")
    .withIndex("by_user_active", (q) => q.eq("userId", userId).eq("isActive", true))
    .collect();
  // A distributor who has not chosen yet keeps the catalogue fallback from
  // signup (their store is locked until premium anyway). Once they HAVE a
  // rotation, the shop is exactly that rotation, in the order they chose it.
  if (active.length === 0) return { synced: 0, storeId: store._id };

  const selectedProducts = active
    .slice()
    .sort((a, b) => a.selectedAt - b.selectedAt)
    .map((row) => row.productId);

  const unchanged =
    selectedProducts.length === store.selectedProducts.length &&
    selectedProducts.every((id, i) => store.selectedProducts[i] === id);
  if (unchanged) return { synced: selectedProducts.length, storeId: store._id };

  await db.patch(store._id, { selectedProducts, updatedAt: Date.now() });
  return { synced: selectedProducts.length, storeId: store._id };
}

/**
 * ROTATION FEEDBACK LOOP — stamp the rotation state the moment a post for a
 * product ACTUALLY goes out. Callers: the scheduled publisher's markPublished
 * (all platforms/lanes), autoPublish (direct AI posts), and the manual
 * updateStatus path. ALWAYS guarded by the caller: the stamp fires only on
 * the FIRST transition into "published", so publish retries and status
 * re-sets can never double-count postCount.
 *
 * Best-effort BY DESIGN: a rotation stamp must never fail a publish. If the
 * user never selected the product (or it was removed), this is a no-op.
 */
export async function applyRotationPublishStamp(
  db: GenericDatabaseWriter<DataModel>,
  userId: Id<"users">,
  productId: Id<"products">,
): Promise<void> {
  try {
    const item = await db
      .query("distributorProducts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
      .then((items) => items.find((i) => i.productId === productId));
    if (!item) return;
    await db.patch(item._id, {
      lastPostedAt: Date.now(),
      postCount: item.postCount + 1,
    });
  } catch {
    // Never let a rotation stamp break a publish.
  }
}

/**
 * Get all selected products for the current distributor.
 */
export const listSelected = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    return await ctx.db
      .query("distributorProducts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
  },
});

/**
 * Get only active selected products.
 */
export const listActive = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    return await ctx.db
      .query("distributorProducts")
      .withIndex("by_user_active", (q) =>
        q.eq("userId", userId).eq("isActive", true),
      )
      .collect();
  },
});

/**
 * Get the count of selected products for the current distributor.
 */
export const selectedCount = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return 0;
    // ACTIVE selections only — deactivated rows (smartNarrow keeps the best
    // 14) are not "chosen products" any more, and the trial gate reads this
    // same count.
    const products = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user_active", (q) =>
        q.eq("userId", userId).eq("isActive", true),
      )
      .collect();
    return products.length;
  },
});

/**
 * Get rotation stats: today's product, weekly schedule, engagement summary.
 */
export const rotationStatus = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const selected = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user_active", (q) =>
        q.eq("userId", userId).eq("isActive", true),
      )
      .collect();

    if (selected.length === 0) return null;

    // Sort by lastPostedAt ascending (least recently posted first)
    const sorted = [...selected].sort((a, b) => {
      if (!a.lastPostedAt) return -1;
      if (!b.lastPostedAt) return 1;
      return a.lastPostedAt - b.lastPostedAt;
    });

    // Today's product is the one least recently posted
    const todayProduct = sorted[0];
    const todayProductDoc = await ctx.db.get(todayProduct.productId);

    // Build weekly schedule (next 7 days)
    const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const now = new Date();
    const schedule = [];

    for (let i = 0; i < 7; i++) {
      const targetDate = new Date(now);
      targetDate.setDate(now.getDate() + i);
      const dayOfWeek = targetDate.getDay();
      const productIndex = i % sorted.length;
      const productDoc = await ctx.db.get(sorted[productIndex].productId);
      schedule.push({
        day: dayNames[dayOfWeek],
        date: targetDate.toISOString().split("T")[0],
        isToday: i === 0,
        product: productDoc
          ? { id: productDoc._id, name: productDoc.name, category: productDoc.category }
          : null,
      });
    }

    // Engagement summary
    const totalViews = selected.reduce((sum, p) => sum + p.totalViews, 0);
    const totalClicks = selected.reduce((sum, p) => sum + p.totalClicks, 0);
    const totalPosts = selected.reduce((sum, p) => sum + p.postCount, 0);

    // Top and bottom performers
    const withEngagement = selected
      .map((p) => ({
        ...p,
        score: p.totalViews + p.totalClicks * 3 + p.totalEngagement * 2,
      }))
      .sort((a, b) => b.score - a.score);

    return {
      totalSelected: selected.length,
      isIdealCount: selected.length === 14,
      recommendation:
        selected.length < 7
          ? "Select at least 7 products to enable daily rotation."
          : selected.length < 14
            ? `You have ${selected.length} products. 14 is ideal for balanced rotation.`
            : selected.length === 14
              ? "Perfect! 14 products is the ideal number for effective promotion."
              : selected.length > 20
                ? `You have ${selected.length} products. The AI will track engagement and focus on the top 14 performers.`
                : `${selected.length} products selected. Consider adding up to 14 for optimal rotation.`,
      todayProduct: todayProductDoc
        ? {
            id: todayProductDoc._id,
            name: todayProductDoc.name,
            category: todayProductDoc.category,
            daysSinceLastPosted: todayProduct.lastPostedAt
              ? Math.floor(
                  (Date.now() - todayProduct.lastPostedAt) / (1000 * 60 * 60 * 24),
                )
              : null,
          }
        : null,
      schedule,
      stats: { totalViews, totalClicks, totalPosts },
      topPerformers: withEngagement.slice(0, 5).map((p) => ({
        productId: p.productId,
        score: p.score,
        views: p.totalViews,
        clicks: p.totalClicks,
        posts: p.postCount,
      })),
    };
  },
});

/**
 * Select products for promotion. Minimum 7.
 *
 * Month lock: a distributor who has chosen 7+ products cannot change the
 * rotation for the rest of the month. After a month ends the selection is
 * fully editable again, and the main cycle (scheduling / smart narrowing)
 * keeps running on the current selection all along - so "we don't change,
 * we just continue" is the default, never a hard stop.
 */
export const selectProducts = mutation({
  args: {
    productIds: v.array(v.id("products")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    if (args.productIds.length < 7) {
      throw new ConvexError("You must select at least 7 products.");
    }

    const existing = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    // Month lock: if the distributor has already chosen 7+ products this
    // month and is not allowed to change yet, reject the save BEFORE any row
    // is touched and let the UI show the permanent "Changes locked - wait for
    // month end" state. This is a real guard, not an assumption: the server
    // refuses a write the client has no permission to make, and the saved
    // selection is left untouched (it survives reloads).
    if (isInMonthLock(existing)) {
      throw new ConvexError(LOCK_REFUSAL);
    }

    // Clear existing selections (only after the lock check passed)
    for (const item of existing) {
      await ctx.db.delete(item._id);
    }

    // Insert new selections
    const now = Date.now();
    const lockedUntil = Date.now() + MONTH_LOCK_MS;
    for (const productId of args.productIds) {
      await ctx.db.insert("distributorProducts", {
        userId,
        productId,
        selectedAt: now,
        lockedUntil,
        totalViews: 0,
        totalClicks: 0,
        totalEngagement: 0,
        postCount: 0,
        isActive: true,
        hashtagHistory: [],
      });
    }

    // THE SHOP SHOWS EXACTLY THIS ROTATION — immediately (see
    // syncStorefrontSelection). This is the line that made the public store
    // list the whole catalogue instead of the distributor's own products.
    await syncStorefrontSelection(ctx.db, userId);

    // INSTANT SCHEDULE (owner's rule): picking products IS the go-button for
    // auto-posting. Run this user's planner NOW so TODAY's next scheduled
    // slot already has their post queued — never "wait for the next sweep".
    // The planner skips platforms not connected yet; connecting one fires
    // the same trigger.
    try {
      await ctx.scheduler.runAfter(0, internal.postPlanner.planPage, {
        onlyUserId: userId,
      });
    } catch (schedError) {
      console.error("instant post scheduling failed:", schedError);
    }

    // THE WELCOME RULE (owner's, forever): picking products is one of the
    // events that completes a welcome condition — whoever connected a
    // platform first gets their immediate welcome reel the moment the
    // rotation is chosen. Guarded like every trigger here.
    try {
      await ctx.scheduler.runAfter(0, internal.welcomePosts.ensureUserSweep, {
        userId,
      });
    } catch (welcomeError) {
      console.error("welcome post scheduling failed:", welcomeError);
    }

    // TRIAL AUTO-START (owner's rule, server-side): if the social account was
    // connected first, THIS save finishes onboarding. The client hook starts
    // the trial at once with real IP/device signals; this delayed server call
    // is the safety net for a tab that closes before the hook runs. The core
    // is idempotent, so whichever lane wins the other one no-ops.
    try {
      await ctx.scheduler.runAfter(45_000, internal.subscriptions._autoStartTrial, {
        userId,
      });
    } catch (trialError) {
      console.error("trial auto-start scheduling failed:", trialError);
    }

    return { selected: args.productIds.length };
  },
});

/**
 * Add a single product to the distributor's selection.
 */
export const addProduct = mutation({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Month lock: a distributor who has chosen 7+ products cannot change the
    // rotation for the rest of the month. After a month ends the selection is
    // fully editable again, and the main cycle (scheduling / smart narrowing)
    // keeps running on the current selection all along - so "we don't change,
    // we just continue" is the default, never a hard stop.
    const existing = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    if (isInMonthLock(existing)) {
      throw new ConvexError(LOCK_REFUSAL);
    }

    // Check if already selected (reuses the selection loaded above)
    if (existing.some((p) => p.productId === args.productId)) {
      return { alreadySelected: true };
    }

    const now = Date.now();
    await ctx.db.insert("distributorProducts", {
      userId,
      productId: args.productId,
      selectedAt: now,
      lockedUntil: now + MONTH_LOCK_MS,
      totalViews: 0,
      totalClicks: 0,
      totalEngagement: 0,
      postCount: 0,
      isActive: true,
      hashtagHistory: [],
    });
    await syncStorefrontSelection(ctx.db, userId);

    // Same instant trigger as selectProducts — the rotation changed, so the
    // missing slots for THIS user are filled immediately. PRODUCTS chosen: a
    // welcome-rule condition completes too, so fire the same welcome sweep.
    try {
      await ctx.scheduler.runAfter(0, internal.postPlanner.planPage, {
        onlyUserId: userId,
      });
    } catch (schedError) {
      console.error("instant post scheduling failed:", schedError);
    }
    try {
      await ctx.scheduler.runAfter(0, internal.welcomePosts.ensureUserSweep, {
        userId,
      });
    } catch (welcomeError) {
      console.error("welcome post scheduling failed:", welcomeError);
    }

    // TRIAL AUTO-START (owner's rule, server-side): same safety net as
    // selectProducts — a connection-first newcomer who reaches their rotation
    // through this path still starts the trial even if the tab is gone.
    try {
      await ctx.scheduler.runAfter(45_000, internal.subscriptions._autoStartTrial, {
        userId,
      });
    } catch (trialError) {
      console.error("trial auto-start scheduling failed:", trialError);
    }

    return { added: true, total: existing.length + 1 };
  },
});

/**
 * Remove a product from the distributor's selection.
 *
 * Month lock: once 7+ products are selected, a removal is just another
 * change the distributor is not allowed to make until the month ends. The
 * same guard as the initial selection - a real server-side refusal, not a
 * UI-only block.
 */
export const removeProduct = mutation({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Before deleting, check whether this change is still inside the lock
    // window. If so, refuse it and leave the saved selection untouched.
    const existing = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    if (isInMonthLock(existing)) {
      throw new ConvexError(LOCK_REFUSAL);
    }

    const item = existing.find((p) => p.productId === args.productId);
    if (item) {
      await ctx.db.delete(item._id);
      // Removed from the rotation = removed from the public shop.
      await syncStorefrontSelection(ctx.db, userId);
    }

    return { removed: true, total: existing.length - 1 };
  },
});

/**
 * Smart rotation: deactivate low-performers when count > 20.
 * Keeps top 14 by engagement score.
 */
export const smartNarrow = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const selected = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user_active", (q) =>
        q.eq("userId", userId).eq("isActive", true),
      )
      .collect();

    if (selected.length <= 20) return { narrowed: false, count: selected.length };

    // Score each product: views + 3*clicks + 2*engagement
    const scored = selected.map((p) => ({
      ...p,
      score: p.totalViews + p.totalClicks * 3 + p.totalEngagement * 2,
    }));

    // Sort by score descending
    scored.sort((a, b) => b.score - a.score);

    // Keep top 14, deactivate the rest
    const toKeep = scored.slice(0, 14);
    const toDeactivate = scored.slice(14);

    for (const item of toDeactivate) {
      await ctx.db.patch(item._id, { isActive: false });
    }
    await syncStorefrontSelection(ctx.db, userId);

    return {
      narrowed: true,
      kept: toKeep.length,
      deactivated: toDeactivate.length,
    };
  },
});

/**
 * Manual/authenticated entry point for recording a product post. The
 * automatic paths (scheduled publisher, autoPublish) stamp the rotation
 * inline at publish time via applyRotationPublishStamp; the weekly
 * syncEngagementPage cron then reconciles ALL totals against the posts
 * table as the source of truth. This mutation remains for any direct
 * caller that wants to report views/clicks/engagement explicitly.
 */
export const recordPost = mutation({
  args: {
    productId: v.id("products"),
    views: v.optional(v.number()),
    clicks: v.optional(v.number()),
    engagement: v.optional(v.number()),
    hashtagsUsed: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const item = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
      .then((items) => items.find((i) => i.productId === args.productId));

    if (item) {
      // Merge new hashtags into history, keep last 30 to avoid unbounded growth
      const newHistory = [...item.hashtagHistory, ...(args.hashtagsUsed ?? [])].slice(-30);
      await ctx.db.patch(item._id, {
        lastPostedAt: Date.now(),
        postCount: item.postCount + 1,
        totalViews: item.totalViews + (args.views ?? 0),
        totalClicks: item.totalClicks + (args.clicks ?? 0),
        totalEngagement: item.totalEngagement + (args.engagement ?? 0),
        hashtagHistory: newHistory,
      });
    }
  },
});

// ─── WEEKLY ENGAGEMENT SYNC

// ─── WEEKLY ENGAGEMENT SYNC (the "smart" in Smart Rotation) ────────────────
// The planner prioritizes the pool by engagementScore(totalViews + clicks +
// engagement). Those numbers live on the posts table; this cron mirrors them
// into distributorProducts so the rotation's ordering is driven by REAL
// performance instead of zeros. Fully RECOMPUTED each run from published
// posts — idempotent and self-healing (a missed run or a manual selection
// reset can never leave stale totals behind).

const SYNC_PAGE = 60; // per-page write budget stays far under Convex caps
const SYNC_MAX_PAGES = 5000; // covers 300k users with headroom

export const syncEngagementPage = internalMutation({
  args: {
    cursor: v.optional(v.id("users")),
    updated: v.optional(v.number()),
    pageCount: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ updated: number; nextCursor?: Id<"users"> }> => {
    let updated = args.updated ?? 0;

    const users = args.cursor
      ? await ctx.db
          .query("users")
          .withIndex("by_id", (q) => q.gt("_id", args.cursor!))
          .order("asc")
          .take(SYNC_PAGE)
      : await ctx.db.query("users").order("asc").take(SYNC_PAGE);

    for (const user of users) {
      const selections = await ctx.db
        .query("distributorProducts")
        .withIndex("by_user", (q) => q.eq("userId", user._id))
        .collect();
      if (selections.length === 0) continue;

      // ONE indexed read per user: their published posts. Sum per product.
      // NO early-exit when empty: a user whose posts were deleted must have
      // their stale totals driven back to zero (self-healing) — the diff
      // guard below makes that a no-op write when they already are.
      const published = await ctx.db
        .query("posts")
        .withIndex("by_user_status", (q) =>
          q.eq("userId", user._id).eq("status", "published"),
        )
        .collect();

      const byProduct = new Map<Id<"products">, { views: number; clicks: number; engagement: number }>();
      for (const p of published) {
        if (!p.productId) continue;
        const agg = byProduct.get(p.productId) ?? { views: 0, clicks: 0, engagement: 0 };
        agg.views += p.views ?? 0;
        agg.clicks += p.whatsappClicks ?? 0;
        agg.engagement += p.engagement ?? 0;
        byProduct.set(p.productId, agg);
      }

      for (const sel of selections) {
        const agg = byProduct.get(sel.productId);
        const next = {
          totalViews: agg?.views ?? 0,
          totalClicks: agg?.clicks ?? 0,
          totalEngagement: agg?.engagement ?? 0,
        };
        if (
          sel.totalViews !== next.totalViews ||
          sel.totalClicks !== next.totalClicks ||
          sel.totalEngagement !== next.totalEngagement
        ) {
          await ctx.db.patch(sel._id, next);
          updated++;
        }
      }
    }

    const nextCursor =
      users.length === SYNC_PAGE && (args.pageCount ?? 0) + 1 < SYNC_MAX_PAGES
        ? users[users.length - 1]._id
        : undefined;
    if (nextCursor) {
      ctx.scheduler.runAfter(0, internal.distributorProducts.syncEngagementPage, {
        cursor: nextCursor,
        updated,
        pageCount: (args.pageCount ?? 0) + 1,
      });
    }
    return { updated, nextCursor };
  },
});

/**
 * ONE-TIME BACKFILL of the storefront catalogue (see syncStorefrontSelection).
 *
 * Every store created before the sync existed was filled at signup with the
 * whole catalogue, so a distributor who later chose 19 products still showed
 * 40. Paginated and self-scheduling, so it is safe at any table size; stores
 * whose owner has no rotation yet are left untouched.
 */
export const _backfillStoreSelections = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("miniStores").paginate({
      numItems: 100,
      cursor: args.cursor ?? null,
    });
    let synced = 0;
    for (const store of page.page) {
      const res = await syncStorefrontSelection(ctx.db, store.userId);
      if (res.synced > 0) synced += 1;
    }
    const next = page.isDone ? null : page.continueCursor;
    if (next) {
      await ctx.scheduler.runAfter(0, internal.distributorProducts._backfillStoreSelections, {
        cursor: next,
      });
    }
    return { stores: page.page.length, synced, more: !!next };
  },
});

/** Cron entry — chains all pages internally. */
export const cronSyncEngagement = internalMutation({
  args: {},
  handler: async (ctx) => {
    const result: { updated: number } = await ctx.runMutation(
      internal.distributorProducts.syncEngagementPage,
      {},
    );
    return { updated: result.updated };
  },
});
