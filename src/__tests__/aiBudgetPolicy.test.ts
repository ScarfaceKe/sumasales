import { describe, it, expect } from "vitest";
import {
  GLOBAL_DAILY_LIMIT_USD,
  USER_DAILY_LIMIT_USD,
  EST_COST_PER_1K_CALLS_USD,
  estimateCallCostUsd,
  dayKeyUtc,
  decideBudget,
  cacheKeyFor,
  CACHE_TTL_MS,
  DEFAULT_EMERGENCY,
  type EmergencyState,
} from "../convex/aiBudgetPolicy";

const alive: EmergencyState = { ...DEFAULT_EMERGENCY, aiKilled: false };
const killed: EmergencyState = { ...DEFAULT_EMERGENCY, aiKilled: true, killReason: "maintenance" };

describe("aiBudgetPolicy — cost model", () => {
  it("estimates per-call cost from the 1k-calls rate", () => {
    expect(estimateCallCostUsd(1)).toBeCloseTo(EST_COST_PER_1K_CALLS_USD / 1000, 10);
    expect(estimateCallCostUsd(1000)).toBeCloseTo(EST_COST_PER_1K_CALLS_USD, 6);
  });

  it("has sane default limits", () => {
    expect(GLOBAL_DAILY_LIMIT_USD).toBeGreaterThan(USER_DAILY_LIMIT_USD.premium);
    expect(USER_DAILY_LIMIT_USD.free).toBeLessThan(USER_DAILY_LIMIT_USD.premium);
  });
});

describe("aiBudgetPolicy — day keys", () => {
  it("formats UTC calendar days", () => {
    expect(dayKeyUtc(Date.UTC(2026, 8, 21, 0, 0, 0))).toBe("2026-09-21");
    expect(dayKeyUtc(Date.UTC(2026, 11, 31, 23, 59, 59))).toBe("2026-12-31");
  });
});

describe("aiBudgetPolicy — decideBudget", () => {
  it("refuses EVERYTHING when the kill switch is on — even at zero spend", () => {
    const v = decideBudget({
      emergency: killed,
      globalSpentUsdToday: 0,
      userSpentUsdToday: 0,
      effectivePlan: "premium",
      now: Date.now(),
    });
    expect(v.allow).toBe(false);
    if (!v.allow) expect(v.code).toBe("killed");
  });

  it("blocks at the global ceiling", () => {
    const v = decideBudget({
      emergency: alive,
      globalSpentUsdToday: GLOBAL_DAILY_LIMIT_USD,
      userSpentUsdToday: 0,
      effectivePlan: "premium",
      now: Date.now(),
    });
    expect(v.allow).toBe(false);
    if (!v.allow) expect(v.code).toBe("global-cap");
  });

  it("allows normal traffic under the ceiling", () => {
    const v = decideBudget({
      emergency: alive,
      globalSpentUsdToday: 1,
      userSpentUsdToday: 0.1,
      effectivePlan: "premium",
      now: Date.now(),
    });
    expect(v.allow).toBe(true);
  });

  it("blocks a user past their plan cap even with global headroom", () => {
    const v = decideBudget({
      emergency: alive,
      globalSpentUsdToday: 1,
      userSpentUsdToday: USER_DAILY_LIMIT_USD.free,
      effectivePlan: "free",
      now: Date.now(),
    });
    expect(v.allow).toBe(false);
    if (!v.allow) expect(v.code).toBe("user-cap");
  });

  it("system calls (no user context) skip the per-user cap", () => {
    const v = decideBudget({
      emergency: alive,
      globalSpentUsdToday: 1,
      userSpentUsdToday: null,
      effectivePlan: "system",
      now: Date.now(),
    });
    expect(v.allow).toBe(true);
  });

  it("honors the admin per-user override", () => {
    const withOverride: EmergencyState = { ...alive, userLimitOverrideUsd: 0.01 };
    const v = decideBudget({
      emergency: withOverride,
      globalSpentUsdToday: 0,
      userSpentUsdToday: 0.01,
      effectivePlan: "premium",
      now: Date.now(),
    });
    expect(v.allow).toBe(false);
    if (!v.allow) expect(v.code).toBe("user-cap");
  });

  it("escalates plan limits — free users get the smaller bucket", () => {
    const freeV = decideBudget({
      emergency: alive,
      globalSpentUsdToday: 0,
      userSpentUsdToday: USER_DAILY_LIMIT_USD.free,
      effectivePlan: "free",
      now: Date.now(),
    });
    expect(freeV.allow).toBe(false);
  });
});

describe("aiBudgetPolicy — cache keys", () => {
  it("is deterministic for identical inputs", () => {
    expect(cacheKeyFor("autoReply", "hello")).toBe(cacheKeyFor("autoReply", "hello"));
  });

  it("separates operations and prompts", () => {
    expect(cacheKeyFor("autoReply", "hello")).not.toBe(cacheKeyFor("hashtags", "hello"));
    expect(cacheKeyFor("autoReply", "hello")).not.toBe(cacheKeyFor("autoReply", "hello!"));
  });

  it("caches for hours, not days", () => {
    expect(CACHE_TTL_MS).toBeGreaterThan(60 * 60_000);
    expect(CACHE_TTL_MS).toBeLessThan(24 * 60 * 60_000);
  });
});
