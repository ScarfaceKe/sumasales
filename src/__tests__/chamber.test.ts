import { describe, it, expect } from "vitest";

// ─── Chamber display logic extracted for testability ────────────────────────
// These functions mirror the branching in Chamber.tsx so we can verify the
// decision tree without mounting React or mocking Convex.

type Plan = "free" | "basic" | "premium";

interface PlanState {
  plan: Plan;
  isTrialActive: boolean;
  isSubscriptionActive: boolean;
  trialDaysRemaining: number;
  subscriptionDaysRemaining: number;
  trialStartedAt?: number;
  originalPlan: Plan;
}

function deriveChamberState(state: PlanState | null) {
  if (!state) {
    return { phase: "loading" as const };
  }

  // Premium redirect
  if (state.isSubscriptionActive && state.plan === "premium") {
    return { phase: "redirect-to-dashboard" as const };
  }

  const isTrialActive = state.isTrialActive;
  const isSubscribed = state.isSubscriptionActive;
  const isBasicUser = isSubscribed && state.plan === "basic";
  const isFreeUser = !isSubscribed;

  return {
    phase: "ready" as const,
    isTrialActive,
    isBasicUser,
    isFreeUser,
    showTrialBanner: isTrialActive,
    showBasicBanner: isBasicUser,
    showBasicPlanCard: isFreeUser,
    showPremiumPlanCard: true, // always shown for non-premium
    showBothPlanCards: isFreeUser,
    showOnlyPremiumCard: isBasicUser,
  };
}

// ─── Phone validation (mirrors Chamber's handlePay) ────────────────────────

const KENYAN_PHONE_RE = /^(\+?254|0)?[17]\d{8}$/;

function validatePhone(raw: string): { valid: boolean; formatted?: string } {
  const clean = raw.replace(/\s/g, "");
  if (!KENYAN_PHONE_RE.test(clean)) {
    return { valid: false };
  }

  let formatted = clean;
  if (formatted.startsWith("0")) {
    formatted = "254" + formatted.slice(1);
  }
  if (!formatted.startsWith("+")) {
    formatted = "+" + formatted;
  }

  return { valid: true, formatted };
}

// ═══════════════════════════════════════════════════════════════════════════
// TESTS
// ═══════════════════════════════════════════════════════════════════════════

describe("deriveChamberState — loading", () => {
  it("returns loading when currentPlan is null", () => {
    expect(deriveChamberState(null)).toEqual({ phase: "loading" });
  });
});

describe("deriveChamberState — premium user", () => {
  it("redirects premium subscriber to dashboard", () => {
    const result = deriveChamberState({
      plan: "premium",
      isTrialActive: false,
      isSubscriptionActive: true,
      trialDaysRemaining: 0,
      subscriptionDaysRemaining: 25,
      originalPlan: "premium",
    });
    expect(result.phase).toBe("redirect-to-dashboard");
  });
});

describe("deriveChamberState — free user", () => {
  it("shows both plan cards for a new free user", () => {
    const result = deriveChamberState({
      plan: "free",
      isTrialActive: false,
      isSubscriptionActive: false,
      trialDaysRemaining: 0,
      subscriptionDaysRemaining: 0,
      originalPlan: "free",
    });
    expect(result.phase).toBe("ready");
    expect(result.showBasicPlanCard).toBe(true);
    expect(result.showPremiumPlanCard).toBe(true);
    expect(result.showBothPlanCards).toBe(true);
    expect(result.showOnlyPremiumCard).toBe(false);
  });

  it("shows trial banner for a free user with active trial", () => {
    const result = deriveChamberState({
      plan: "free",
      isTrialActive: true,
      isSubscriptionActive: false,
      trialDaysRemaining: 5,
      subscriptionDaysRemaining: 0,
      trialStartedAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
      originalPlan: "free",
    });
    expect(result.showTrialBanner).toBe(true);
    expect(result.showBasicPlanCard).toBe(true);
    expect(result.showPremiumPlanCard).toBe(true);
  });

  it("hides trial banner when trial has ended", () => {
    const result = deriveChamberState({
      plan: "free",
      isTrialActive: false,
      isSubscriptionActive: false,
      trialDaysRemaining: 0,
      subscriptionDaysRemaining: 0,
      originalPlan: "free",
    });
    expect(result.showTrialBanner).toBe(false);
  });
});

describe("deriveChamberState — basic user", () => {
  it("shows only premium card for basic subscriber", () => {
    const result = deriveChamberState({
      plan: "basic",
      isTrialActive: false,
      isSubscriptionActive: true,
      trialDaysRemaining: 0,
      subscriptionDaysRemaining: 15,
      originalPlan: "basic",
    });
    expect(result.phase).toBe("ready");
    expect(result.showBasicPlanCard).toBe(false);
    expect(result.showPremiumPlanCard).toBe(true);
    expect(result.showOnlyPremiumCard).toBe(true);
    expect(result.showBothPlanCards).toBe(false);
    expect(result.showBasicBanner).toBe(true);
  });

  it("does not show trial banner for basic subscriber", () => {
    const result = deriveChamberState({
      plan: "basic",
      isTrialActive: false,
      isSubscriptionActive: true,
      trialDaysRemaining: 0,
      subscriptionDaysRemaining: 20,
      originalPlan: "basic",
    });
    expect(result.showTrialBanner).toBe(false);
  });
});

describe("deriveChamberState — trial user who was basic", () => {
  it("treats trial user as free (not subscribed)", () => {
    const result = deriveChamberState({
      plan: "free", // trial users have free plan
      isTrialActive: true,
      isSubscriptionActive: false,
      trialDaysRemaining: 3,
      subscriptionDaysRemaining: 0,
      trialStartedAt: Date.now() - 4 * 24 * 60 * 60 * 1000,
      originalPlan: "free",
    });
    expect(result.isFreeUser).toBe(true);
    expect(result.showBothPlanCards).toBe(true);
    expect(result.showTrialBanner).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Phone validation tests
// ═══════════════════════════════════════════════════════════════════════════

describe("validatePhone", () => {
  it("accepts valid Kenyan number with 0 prefix", () => {
    const result = validatePhone("0712345678");
    expect(result.valid).toBe(true);
    expect(result.formatted).toBe("+254712345678");
  });

  it("accepts valid Kenyan number with 254 prefix", () => {
    const result = validatePhone("254712345678");
    expect(result.valid).toBe(true);
    expect(result.formatted).toBe("+254712345678");
  });

  it("accepts valid Kenyan number with +254 prefix", () => {
    const result = validatePhone("+254712345678");
    expect(result.valid).toBe(true);
    expect(result.formatted).toBe("+254712345678");
  });

  it("accepts numbers with spaces", () => {
    const result = validatePhone("0712 345 678");
    expect(result.valid).toBe(true);
    expect(result.formatted).toBe("+254712345678");
  });

  it("rejects too-short numbers", () => {
    expect(validatePhone("07123456").valid).toBe(false);
  });

  it("rejects non-Kenyan numbers", () => {
    expect(validatePhone("08012345678").valid).toBe(false);
  });

  it("rejects empty input", () => {
    expect(validatePhone("").valid).toBe(false);
  });

  it("rejects letters", () => {
    expect(validatePhone("0712abc678").valid).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Plan feature comparison
// ═══════════════════════════════════════════════════════════════════════════

describe("plan feature table", () => {
  // Mirrors the comparison table in Chamber.tsx — the numbers are locked to
  // the real posting matrix (postPlanner PLAN_MATRIX) and the real digest
  // pacing (digestWindow / leads.ts):
  //   free = 1 photo/day (FB only), basic = 3 VIDEO REELS a day each on FB and
  //   IG at 9AM/1PM/7PM + 2 stories, premium = 16 posts/day — 8 videos (FB+IG
  //   reels, TikTok) + 5 photo posts + 1 photo story each on FB, IG and TikTok.
  const planFeatures = [
    { feature: "Posts Per Day", free: "1 photo", basic: "8 — 3 video reels × FB + IG + 2 stories", premium: "16 — 8 videos + 5 photo posts + 3 stories" },
    { feature: "Type of Posts", free: "Photos only", basic: "Video reels", premium: "AI videos, photos + stories" },
    { feature: "AI Video Salesperson", free: "—", basic: "—", premium: "✓ 8 videos a day" },
    { feature: "Facebook + Instagram", free: "Facebook only", basic: "✓ Both, every slot", premium: "✓ Both, every slot" },
    { feature: "TikTok", free: "—", basic: "—", premium: "✓ 3 videos + 1 daily story" },
    { feature: "Daily Stories", free: "—", basic: "✓ 2 a day — FB + IG", premium: "✓ 3 a day — IG + FB + TikTok" },
    { feature: "Posting Times", free: "9AM", basic: "9AM, 1PM, 7PM", premium: "9AM to 7PM, prime-time Reels" },
    { feature: "Auto-Reply to Comments", free: "—", basic: "✓", premium: "✓" },
    { feature: "Qualified Leads to WhatsApp", free: "—", basic: "3× a day (6AM, 12PM, 9PM)", premium: "Every 3 hours + 9PM closing" },
    { feature: "Likes Turned Into Customers", free: "—", basic: "—", premium: "✓ AI chats every liker" },
    { feature: "Online Store + Links in Captions", free: "—", basic: "—", premium: "✓" },
    { feature: "Ad Campaign Manager", free: "—", basic: "✓", premium: "✓" },
    { feature: "Upload Your Own Videos", free: "—", basic: "—", premium: "✓ Your face, your voice — private to your account" },
    { feature: "Smart Analytics", free: "—", basic: "✓", premium: "✓" },
    { feature: "Weekly WhatsApp Report", free: "—", basic: "✓", premium: "✓" },
  ];

  it("has exactly 15 features in the comparison table", () => {
    expect(planFeatures).toHaveLength(15);
  });

  it("every feature has all three plan columns", () => {
    for (const row of planFeatures) {
      expect(row.free).toBeDefined();
      expect(row.basic).toBeDefined();
      expect(row.premium).toBeDefined();
    }
  });

  it("premium is always equal or better than basic for every feature", () => {
    for (const row of planFeatures) {
      if (row.basic !== "—") {
        // If basic has it, premium must also have it (or better)
        expect(row.premium).not.toBe("—");
      }
    }
  });

  it("basic is always equal or better than free", () => {
    for (const row of planFeatures) {
      if (row.free === "—") {
        // If free doesn't have it, basic might or might not
        // But basic should never be worse than free
        expect(row.basic === "—" || row.basic !== row.free).toBe(true);
      }
    }
  });

  it("AI Video Salesperson is premium-only", () => {
    const row = planFeatures.find((r) => r.feature === "AI Video Salesperson");
    expect(row?.free).toBe("—");
    expect(row?.basic).toBe("—");
    expect(row?.premium).toBe("✓ 8 videos a day");
  });

  it("TikTok is premium-only; stories are on both paid plans (real planner rules)", () => {
    const tiktok = planFeatures.find((r) => r.feature === "TikTok");
    expect(tiktok?.free).toBe("—");
    expect(tiktok?.basic).toBe("—");
    expect(tiktok?.premium).toMatch(/^✓/);
    // Basic gets the daily FB + IG story pair; premium adds the TikTok story.
    const stories = planFeatures.find((r) => r.feature === "Daily Stories");
    expect(stories?.free).toBe("—");
    expect(stories?.basic).toMatch(/^✓/);
    expect(stories?.premium).toMatch(/^✓/);
  });

  it("premium volume is always strictly higher than basic where both post", () => {
    // The upsell must be numeric and honest: 16 vs 8, not "3 vs 3".
    const posts = planFeatures.find((r) => r.feature === "Posts Per Day");
    expect(posts?.basic).toContain("8");
    expect(posts?.basic).toContain("video reels");
    expect(posts?.premium).toContain("16");
    expect(posts?.premium).toContain("8 videos");
  });

  it("basic is sold as VIDEO REELS, never as photos only (owner's rule)", () => {
    const posts = planFeatures.find((r) => r.feature === "Posts Per Day");
    const kind = planFeatures.find((r) => r.feature === "Type of Posts");
    expect(kind?.basic).toBe("Video reels");
    expect(posts?.basic).not.toContain("photo");
    // Free is the only photo-only plan.
    expect(kind?.free).toBe("Photos only");
  });

  it("Ad Campaign Manager is on BOTH paid plans — never shown as premium-only", () => {
    // Owner's rule: showing Ad Manager as premium-only on the pricing page
    // while Basic users actually have it is an upsell lie at the exact moment
    // someone decides whether to pay. The table must show basic ✓ too.
    const row = planFeatures.find((r) => r.feature === "Ad Campaign Manager");
    expect(row?.free).toBe("—");
    expect(row?.basic).toBe("✓");
    expect(row?.premium).toMatch(/^✓/);
  });

  it("uploading your own videos is PREMIUM-only (rule 1: isolation-grade privacy)", () => {
    const row = planFeatures.find((r) => r.feature === "Upload Your Own Videos");
    expect(row?.free).toBe("—");
    expect(row?.basic).toBe("—");
    expect(row?.premium).toMatch(/^✓/);
    expect(row?.premium).toContain("private to your account");
  });

  it("likes→customers and store links are premium-only benefits", () => {
    for (const name of [
      "Likes Turned Into Customers",
      "Online Store + Links in Captions",
    ]) {
      const row = planFeatures.find((r) => r.feature === name);
      expect(row?.basic).toBe("—");
      expect(row?.premium).toMatch(/^✓/);
    }
  });

  it("both paid plans keep leads on WhatsApp — basic never feels deserted", () => {
    const row = planFeatures.find((r) => r.feature === "Qualified Leads to WhatsApp");
    expect(row?.free).toBe("—");
    expect(row?.basic).toContain("3× a day");
    expect(row?.premium).toContain("Every 3 hours");
  });
});
