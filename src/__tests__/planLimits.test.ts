import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * ONE PLAN-LIMIT TABLE.
 *
 * The owner's spec is FREE 1 · BASIC 8 · PREMIUM 16 posts a day (basic: 3
 * videos on each platform + 2 stories; premium: 8 videos + 5 photo posts + 3
 * stories), and the scheduler in postPlanner.PLAN_MATRIX implements it exactly.
 * Three other tables disagreed: the guardian's feature matrix said 2/3/3/3 (and
 * the guardian is what the hourly cron and the trial-expiry WhatsApp reason
 * about), and `canPostToday` carried a fourth copy with zero callers.
 *
 * A customer paying KES 2,999 for "16 posts a day" and being told they had hit
 * a limit of 3 is not a rounding error.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const planner = read("src/convex/postPlanner.ts");
const guardian = read("src/convex/subscriptionGuardian.ts");
const subs = read("src/convex/subscriptions.ts");
// The trial-end WhatsApp copy moved out of the guardian into one shared
// builder (trialReport.ts) so both delivery lanes print the same numbers.
const trialReport = read("src/convex/trialReport.ts");

/** Counts the slot entries in each PLAN_MATRIX tier, straight from source. */
function matrixCounts(): Record<string, number> {
  const start = planner.indexOf("export const PLAN_MATRIX");
  const end = planner.indexOf("export function slotsForTier");
  const body = planner.slice(start, end);
  const out: Record<string, number> = {};
  const header = /^ {2}(\w+): \[$/gm;
  const heads: { tier: string; at: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = header.exec(body))) heads.push({ tier: m[1], at: m.index });
  heads.forEach((h, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].at : body.length;
    out[h.tier] = (body.slice(h.at, end).match(/\{ platform:/g) ?? []).length;
  });
  return out;
}

describe("plan limits", () => {
  it("the scheduler implements the owner's spec", () => {
    const counts = matrixCounts();
    expect(counts.free).toBe(1);
    expect(counts.basic).toBe(8);
    expect(counts.premium).toBe(16);
  });

  it("basic's 6 video slots are REELS — 3 a day on each platform (owner's rule)", () => {
    // 3 videos on each platform, at the owner's times, plus the daily story
    // pair — the one photo lane basic has.
    const start = planner.indexOf("basic: [");
    const body = planner.slice(start, planner.indexOf("premium: ["));
    expect((body.match(/mediaType: "video"/g) ?? []).length).toBe(6);
    expect((body.match(/format: "reel"/g) ?? []).length).toBe(6);
    expect((body.match(/format: "story"/g) ?? []).length).toBe(2);
    expect((body.match(/mediaType: "image"/g) ?? []).length).toBe(2);
    expect((body.match(/format: "feed"/g) ?? []).length).toBe(0);
    expect((body.match(/platform: "facebook"/g) ?? []).length).toBe(4);
    expect((body.match(/platform: "instagram"/g) ?? []).length).toBe(4);
    for (const hour of [9, 13, 19]) expect(body).toContain(`hour: ${hour},`);
  });

  it("the guardian derives its limits from the scheduler, not a second table", () => {
    // No literal numbers in the feature matrix any more.
    expect(guardian).toContain("slotsForTier(");
    expect(guardian).toMatch(/dailyPostLimit: DAILY_POST_LIMIT\./);
    expect(guardian).not.toMatch(/dailyPostLimit: \d/);
  });

  it("there is no third copy of the numbers", () => {
    expect(subs).not.toContain("canPostToday");
    // getCurrentPlan is display-only and must not hardcode a rival count.
    expect(subs).toContain("free: 1,");
    expect(subs).toContain("basic: 8,");
    expect(subs).toContain("premium: 16,");
  });

  it("customer-facing copy quotes the same numbers", () => {
    // The trial-expiry WhatsApp used to say "2 photos per day" and "3 posts
    // per day" — both wrong, and both read by paying customers. That copy now
    // comes from the shared report builder, which must quote the real free
    // limit and both paid lineups.
    expect(guardian).not.toContain("2 photos per day");
    expect(guardian).not.toContain("✅ 3 posts per day");
    expect(trialReport).toContain("1 photo per day");
    expect(trialReport).toContain("3 video reels a day");
    expect(trialReport).toContain("16 posts a day");
    expect(subs).toContain("3 video reels a day");
    expect(subs).toContain("16 posts a day");
  });
});
