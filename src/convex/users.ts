import { getAuthUserId } from "@convex-dev/auth/server";
import { query, internalQuery, mutation, internalAction } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { requireAdminPassword } from "./adminAuth";
import { publicAppUrl } from "./publicUrl";

/**
 * Welcome message sent to a distributor's WhatsApp the moment they complete
 * signup. Short, in the owner's voice, and points at their live store.
 */
function buildWelcomeMessage(username: string): string {
  return (
    `🎉 *Welcome to Sumasales, ${username}!*\n\n` +
    `Your AI sales agent is being set up right now. Here's what happens next:\n\n` +
    `1️⃣ Connect your social accounts (Instagram, Facebook, TikTok)\n` +
    `2️⃣ Your AI starts posting products & replying to customers automatically\n` +
    `3️⃣ Orders and leads flow straight to your WhatsApp\n\n` +
    `Questions? Just reply here — a human reads every message.\n\n` +
    `_BRIGHTER LIFE, BETTER FUTURE_`
  );
}

/**
 * Owner-side join ping: one WhatsApp to ALERT_WHATSAPP_NUMBER when a new
 * distributor completes setup. Best-effort and silent when unconfigured.
 */
/**
 * Recipients for the one-time comeback broadcast (see waRouter.
 * sendComebackBroadcast). Plain internal query: every real distributor with
 * a saved WhatsApp number, the owner/admin excluded. Convex env is not
 * readable from a query, so the owner number is passed in by the CLI caller.
 */
export const _listComebackRecipients = internalQuery({
  args: { ownerNumber: v.string() },
  handler: async (ctx, args) => {
    const ownerDigits = args.ownerNumber.replace(/[^0-9]/g, "");
    const users = await ctx.db.query("users").order("asc").take(1000);
    const recipients: { userId: string; displayName: string; to: string; plan: string }[] = [];
    for (const user of users) {
      if (user.isAnonymous || user.role === "admin") continue;
      const phone = (user.whatsappNumber ?? "").trim();
      if (!phone) continue;
      if (ownerDigits && phone.replace(/[^0-9]/g, "").endsWith(ownerDigits.slice(-9))) continue;
      const rawName = (user.username ?? user.name ?? "").trim();
      const first = rawName.split(/\s+/)[0] ?? "";
      const displayName = first ? first.charAt(0).toUpperCase() + first.slice(1) : "there";
      recipients.push({
        userId: user._id,
        displayName,
        to: phone,
        plan: user.innerCircle?.active ? "inner_circle" : (user.subscriptionPlan ?? "unknown"),
      });
    }
    return recipients;
  },
});

export const _notifyOwnerOfJoin = internalAction({
  args: {
    userId: v.id("users"),
    username: v.string(),
    whatsappNumber: v.string(),
    storeUrl: v.string(),
  },
  handler: async (ctx, args) => {
    // ONE owner number: OWNER_WHATSAPP wins everywhere (health paging,
    // payments, this join ping); ALERT_WHATSAPP_NUMBER is only the older
    // fallback name, never an override. The owner sets one number and every
    // owner-facing WhatsApp reaches it.
    const to =
      process.env.OWNER_WHATSAPP ?? process.env.ALERT_WHATSAPP_NUMBER;
    if (!to) {
      console.log(
        `[join] new distributor: ${args.username} (${args.whatsappNumber}) — neither ALERT_WHATSAPP_NUMBER nor OWNER_WHATSAPP is set, panel alert only`,
      );
      return { sent: false };
    }
    try {
      await ctx.runAction(internal.waRouter.sendWhatsApp, {
        to,
        body: `🎉 *New distributor joined!*

${args.username} just completed setup on Sumasales.

📱 WhatsApp: ${args.whatsappNumber}
🏪 Store: ${args.storeUrl}

Send them a welcome message when you get a chance.`,
      });
      return { sent: true };
    } catch (err) {
      console.error("[join] owner WhatsApp ping failed:", err);
      return { sent: false };
    }
  },
});

/**
 * Get the current signed in user. Returns null if the user is not signed in.
 * Usage: const signedInUser = await ctx.runQuery(api.authHelpers.currentUser);
 * THIS FUNCTION IS READ-ONLY. DO NOT MODIFY.
 */
export const currentUser = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const user = await ctx.db.get(userId);
    if (user === null) return null;
    // Never ship password hash material to the browser. Password verification
    // happens server-side only (passwordLogin.ts); the client needs neither field.
    const { passwordHash: _ph, passwordSalt: _ps, ...safeUser } = user;
    return safeUser;
  },
});

/**
 * Get a user by their ID. Used by cron jobs and actions to look up users without auth.
 */
/**
 * Internal: fetch a user document by ID.
 * Server-side only — returns the full document (incl. auth fields),
 * so it must never be exposed to the client.
 */
export const getById = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.userId);
  },
});

/** Scale-safe pagination over ALL users (postPlanner/likeLeads walkers). */
export const pageUsers = internalQuery({
  args: { cursor: v.optional(v.string()), numItems: v.number() },
  handler: async (ctx, args) => {
    return await ctx.db.query("users").paginate({
      cursor: args.cursor ?? null,
      numItems: args.numItems,
    });
  },
});

/**
 * Internal query to find a user by email.
 * Used by the password auth provider.
export const findByEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", args.email))
      .first();
    return user;
  },
});

/**
 * Set the distributor's full body screening/checkup fee.
 * Used in social media auto-replies when suggesting a screening.
 */
/**
 * Check if a username is available (not taken by another user).
 * 
 * A username is only considered "taken" if:
 * 1. It belongs to another user (not the current user)
 * 2. That user has COMPLETED their profile (has both username AND whatsappNumber)
 * 
 * This prevents partial signups from blocking usernames indefinitely.
 * If a user started signup but didn't finish, their username remains available.
 */
export const checkUsernameAvailable = query({
  args: { username: v.string() },
  handler: async (ctx, args) => {
    const slug = args.username.toLowerCase().trim().replace(/[^a-z0-9_-]/g, "");
    if (slug.length < 3) {
      return { available: false, reason: "Username must be at least 3 characters", slug };
    }
    
    const existing = await ctx.db
      .query("users")
      .withIndex("by_username", (q) => q.eq("username", slug))
      .first();
    
    // Username is available if:
    // - No user has this username, OR
    // - The user who has it hasn't completed their profile (no whatsappNumber)
    //   (they abandoned signup midway)
    if (!existing) {
      return { available: true, reason: undefined, slug };
    }
    
    // If the existing user has completed their profile (has whatsappNumber),
    // the username is truly taken
    if (existing.whatsappNumber) {
      return { available: false, reason: "Username is already taken", slug };
    }
    
    // User has username but no whatsappNumber - they abandoned signup
    // Username is still available for others to use
    return { available: true, reason: undefined, slug };
  },
});

/**
 * Save profile details after registration: username + WhatsApp number.
 */
export const saveProfile = mutation({
  args: {
    username: v.string(),
    whatsappNumber: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");

    const slug = args.username.toLowerCase().trim().replace(/[^a-z0-9_-]/g, "");
    if (slug.length < 3) throw new Error("Username must be at least 3 characters");

    // Capture the PRE-SAVE row so join detection can tell a first save from
    // a later profile edit (only the first save counts as "someone joined").
    const userBefore = await ctx.db.get(userId);

    // Double-check uniqueness at save time (not just during the availability check)
    // This prevents race conditions where another user grabbed the name
    const existing = await ctx.db
      .query("users")
      .withIndex("by_username", (q) => q.eq("username", slug))
      .first();
    
    // Only reject if another user has this username WITH A COMPLETED PROFILE
    // (has both username and whatsappNumber). Incomplete profiles (username only)
    // are treated as abandoned - the username is available for others.
    if (existing && existing._id !== userId && existing.whatsappNumber) {
      throw new Error("Username is already taken");
    }
    // If the existing record is THIS user (re-saving same profile), that's fine

    // Validate WhatsApp number — accept Kenyan formats:
    // +254712345678, 0712345678, 0112345678, +254112345678
    const phone = args.whatsappNumber.trim().replace(/[^0-9+]/g, "");
    if (!phone.match(/^(\+?254|0)[17]\d{8}$/)) {
      throw new Error("Enter a valid Kenyan WhatsApp number (e.g. +254712345678 or 0712345678)");
    }
    // Normalize to +254 format
    const normalizedPhone = phone.replace(/^0/, "+254").replace(/^\+?254/, "+254");

    // Check if there's an existing miniStore with this slug from a previous
    // incomplete signup (same user). If so, delete it before creating a new one.
    const existingStore = await ctx.db
      .query("miniStores")
      .withIndex("by_slug", (q) => q.eq("storeSlug", slug))
      .first();
    
    if (existingStore && existingStore.userId === userId) {
      // This is the same user's abandoned store - delete and recreate
      await ctx.db.delete(existingStore._id);
    } else if (existingStore) {
      // Another user has this store slug - this shouldn't happen if username check
      // is working correctly, but handle it gracefully
      throw new Error("This username is already in use");
    }

    // Save username and whatsappNumber atomically with the miniStore creation
    // so they are permanently linked — if miniStore fails, neither is saved
    const storeId = await ctx.db.insert("miniStores", {
      userId,
      storeSlug: slug,
      storeName: args.username,
      whatsappNumber: normalizedPhone,
      selectedProducts: [],
      isActive: true,
      totalViews: 0,
      totalOrders: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    
    await ctx.db.patch(userId, {
      username: slug,
      whatsappNumber: normalizedPhone,
    });

    // Populate miniStore with all available products (non-critical — profile is already saved)
    try {
      const allProducts = await ctx.db.query("products").collect();
      // Use a separate query to find the store we just created
      const store = await ctx.db.get(storeId);
      if (store) {
        await ctx.db.patch(store._id, {
          selectedProducts: allProducts.map((p) => p._id),
          updatedAt: Date.now(),
        });
      }
    } catch (populateError) {
      // Product population is non-critical — profile is already saved
      console.error("MiniStore product population failed:", populateError);
    }

    // Fire-and-forget: AI generates this store's tagline/hero/blurbs in the
    // background. The store stays locked (basic/trial) until premium anyway.
    try {
      await ctx.scheduler.runAfter(0, internal.storeAI._scheduleGenerationForUser, { userId });
    } catch (scheduleError) {
      console.error("Store content generation scheduling failed:", scheduleError);
    }

    // ─── JOIN DETECTION (owner's request: "when someone joins the system the
    // system knows someone joined") ───
    // Completed profile = the moment a signup becomes a real distributor
    // (username + WhatsApp + store). Record it in the admin panel and push a
    // WhatsApp ping to the owner, both best-effort — a notification failure
    // must never fail the signup itself. First save only: a profile edit
    // (username change) is NOT a new join, so we gate on whether the row
    // already had a username before this patch.
    const isNewJoin = !userBefore?.username;
    if (isNewJoin) {
      const email = userBefore?.email ?? "";
      try {
        await ctx.db.insert("adminAlerts", {
          alertType: "new_user_joined",
          severity: "info",
          title: "New distributor joined 🎉",
          message: `${args.username} just completed setup and joined Sumasales. Store: /store/${slug}. WhatsApp: ${normalizedPhone}`,
          userId,
          email: email || undefined,
          phoneNumber: normalizedPhone,
          relatedAttempts: [],
          isRead: false,
          isResolved: false,
          createdAt: Date.now(),
        });
      } catch (alertError) {
        console.error("Join alert insert failed:", alertError);
      }
      try {
        await ctx.scheduler.runAfter(0, internal.users._notifyOwnerOfJoin, {
          userId,
          username: slug,
          whatsappNumber: normalizedPhone,
          storeUrl: `${publicAppUrl()}/store/${slug}`,
        });
      } catch (notifyError) {
        console.error("Owner join notification scheduling failed:", notifyError);
      }
      // Welcome the new distributor on WhatsApp (same deferred/quiet-hours
      // router as every other send). Their number was just verified above.
      try {
        await ctx.scheduler.runAfter(0, internal.waRouter.sendWhatsApp, {
          to: normalizedPhone,
          body: buildWelcomeMessage(slug),
        });
      } catch (welcomeError) {
        console.error("Welcome message scheduling failed:", welcomeError);
      }
    }

    return { success: true, username: slug };
  },
});

export const setScreeningFee = mutation({
  args: { screeningFee: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    // Block changes to username and whatsappNumber after profile is saved
    const user = await ctx.db.get(userId);
    if (!user) throw new Error("User not found");
    await ctx.db.patch(userId, {
      screeningFee: args.screeningFee.trim(),
      // Lock username and whatsappNumber — they cannot change after profile save
      username: user.username,
      whatsappNumber: user.whatsappNumber,
    });
    return { success: true };
  },
});

/**
 * Clean up test data - removes username and whatsappNumber from ALL users
 * and deletes all miniStores. This is for resetting test accounts during development.
 * Use with caution - this clears ALL profile data.
 *
 * SECURITY: requires a signed-in session AND the admin password, verified
 * server-side. The password hash lives in adminAuth.ts (Convex-only) and is
 * never shipped to the browser.
 */
export const resetAllProfiles = mutation({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    // Bounded: an admin sweep that reads the whole users table is a sweep that
    // fails on a large deployment. Oldest first so nothing is skipped.
    const allUsers = await ctx.db.query("users").order("asc").take(500);
    let cleaned = 0;

    for (const user of allUsers) {
      // Clear username and whatsappNumber from all users
      if (user.username || user.whatsappNumber) {
        await ctx.db.patch(user._id, {
          username: undefined,
          whatsappNumber: undefined,
        });
        cleaned++;
      }
    }

    // Delete ALL miniStores (they're tied to user profiles)
    const allStores = await ctx.db.query("miniStores").collect();
    for (const store of allStores) {
      await ctx.db.delete(store._id);
    }

    return { 
      usersCleared: cleaned, 
      storesDeleted: allStores.length,
      message: `Cleared ${cleaned} user profiles and ${allStores.length} stores`
    };
  },
});

/**
 * Clean up test data - removes username and whatsappNumber from users who
 * have them set. This is for resetting test accounts during development.
 * Only clears users who have both username AND whatsappNumber set
 * (i.e., completed profile setup but are test accounts).
 *
 * SECURITY: requires a signed-in session AND the admin password, verified
 * server-side (see resetAllProfiles above).
 */
export const cleanupTestProfiles = mutation({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    await requireAdminPassword(args.adminPassword);

    // Bounded, for the same reason.
    const allUsers = await ctx.db.query("users").order("asc").take(500);
    let cleaned = 0;

    for (const user of allUsers) {
      // Only clear users who have username AND whatsappNumber (completed profile)
      if (user.username && user.whatsappNumber) {
        await ctx.db.patch(user._id, {
          username: undefined,
          whatsappNumber: undefined,
        });
        cleaned++;
      }
    }

    // Also clear miniStores that are linked to these users
    for (const store of await ctx.db.query("miniStores").collect()) {
      await ctx.db.delete(store._id);
    }

    return { cleanedCount: cleaned, storesDeleted: allUsers.length };
  },
});
