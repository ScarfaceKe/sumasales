import { v } from "convex/values";
import { query, mutation } from "./_generated/server";
import { requireAdminPassword } from "./adminAuth";

/**
 * Get current platform mode. Returns "dev" if no settings exist yet (safe default).
 */
export const getMode = query({
  args: {},
  handler: async (ctx) => {
    const settings = await ctx.db.query("platformSettings").first();
    return settings?.mode ?? "dev";
  },
});

/**
 * Seed platform settings if the table is empty. Must be called from a mutation.
 */
export const seedSettingsIfEmpty = mutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db.query("platformSettings").first();
    if (!existing) {
      await ctx.db.insert("platformSettings", {
        mode: "dev",
        updatedAt: Date.now(),
      });
    }
    return { success: true };
  },
});

/**
 * Set platform mode. Only admin can toggle.
 */
export const setMode = mutation({
  args: {
    mode: v.union(v.literal("dev"), v.literal("business")),
    adminPassword: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const existing = await ctx.db.query("platformSettings").first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        mode: args.mode,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("platformSettings", {
        mode: args.mode,
        updatedAt: Date.now(),
      });
    }
    return { success: true, mode: args.mode };
  },
});
