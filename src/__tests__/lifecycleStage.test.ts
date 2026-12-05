import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";

const modules = import.meta.glob("../convex/**/*.ts");
const DAY = 24 * 60 * 60 * 1000;

describe("lifecycle cron on unscored leads", () => {
  it("treats intentLevel none as curious instead of crashing", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx: any) => {
      const userId = await ctx.db.insert("users", {
        email: "lifecycle-none@example.com",
        name: "Lifecycle None",
        username: "lifecycle_none",
        whatsappNumber: "+254712345678",
        subscriptionPlan: "basic",
      });
      const now = Date.now();
      await ctx.db.insert("leads", {
        userId,
        name: "Unscored Lead",
        platform: "facebook",
        message: "hello",
        interestedProducts: [],
        status: "new",
        whatsappRedirected: false,
        createdAt: now - 30 * DAY,
        updatedAt: now - 30 * DAY,
        intentLevel: "none",
        conversationHistory: [
          { role: "customer", message: "hello", timestamp: now - 30 * DAY },
        ],
      });
    });

    const result = await t.mutation(internal.lifecycle.cronProcessLifecycle, {});
    expect(result.transitions).toBe(0);
    expect(result.messagesSent).toBe(0);
  });
});
