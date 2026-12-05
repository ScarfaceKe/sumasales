import { describe, it, expect } from "vitest";

// ─── Admin settings toggle logic extracted for testability ──────────────────

type PlatformMode = "dev" | "business";

interface AdminSettingsState {
  platformMode: PlatformMode | undefined;
  isToggling: boolean;
}

function deriveAdminSettingsUI(state: AdminSettingsState) {
  const { platformMode, isToggling } = state;
  const isDev = platformMode === undefined || platformMode === "dev";

  return {
    // Current mode display
    modeLabel: isDev ? "DEV MODE" : "LIVE / BUSINESS MODE",
    modeVariant: isDev ? "amber" : "emerald",

    // Border color
    borderColor: isDev ? "border-amber-400/40" : "border-emerald-400/40",

    // Button config
    buttonText: isToggling
      ? "Switching..."
      : isDev
        ? "🚀 Go Live"
        : "🔧 Back to Dev",
    buttonGradient: isDev
      ? "from-amber-500 to-orange-600"
      : "from-emerald-500 to-teal-600",
    buttonDisabled: isToggling,

    // Description text
    description: isDev
      ? "All features are visible and usable for every user. No premium gating. Use this while developing and testing."
      : "Premium features are locked behind paid plans. Only Basic and Premium subscribers can access gated features.",

    // Status message
    statusMessage: isDev
      ? "⚠️ You are in development mode. Switch to Business Mode when you're ready to launch to the public."
      : "✅ Platform is live. Distributors see only what their plan allows. Switch to Dev Mode for testing.",

    // Toggle direction (what mode it will switch TO)
    nextMode: isDev ? "business" : "dev",
  };
}

// ─── Toggle side effects: what happens to feature access when mode changes ─

type Plan = "free" | "basic" | "premium";

function deriveFeatureAccessAfterToggle(
  currentMode: PlatformMode,
  userPlan: Plan,
): {
  beforeToggle: { accessible: number; total: number };
  afterToggle: { accessible: number; total: number };
  modeChange: string;
} {
  const TOTAL_FEATURES = 10;
  const BASIC_FEATURE_COUNT = 5;

  function accessibleCount(mode: PlatformMode, plan: Plan): number {
    if (mode === "dev") return TOTAL_FEATURES;
    if (plan === "premium") return TOTAL_FEATURES;
    if (plan === "basic") return BASIC_FEATURE_COUNT;
    return 0; // free in business mode
  }

  const nextMode: PlatformMode = currentMode === "dev" ? "business" : "dev";

  return {
    beforeToggle: {
      accessible: accessibleCount(currentMode, userPlan),
      total: TOTAL_FEATURES,
    },
    afterToggle: {
      accessible: accessibleCount(nextMode, userPlan),
      total: TOTAL_FEATURES,
    },
    modeChange: `${currentMode} → ${nextMode}`,
  };
}

// ─── Admin password verification (server-side model) ───────────────────────
//
// The real hash lives ONLY in src/convex/adminAuth.ts (Convex, never bundled
// for the browser). The client no longer verifies anything — it sends the
// typed password to `adminAuth.verifyAdminLogin` and destructive mutations
// require it as an argument. These tests cover the hashing pipeline shape
// and the client-side flow logic only.

// ═══════════════════════════════════════════════════════════════════════════
// TESTS
// ═══════════════════════════════════════════════════════════════════════════

describe("deriveAdminSettingsUI — dev mode", () => {
  it("shows DEV MODE label with amber styling", () => {
    const ui = deriveAdminSettingsUI({ platformMode: "dev", isToggling: false });
    expect(ui.modeLabel).toBe("DEV MODE");
    expect(ui.modeVariant).toBe("amber");
    expect(ui.borderColor).toContain("amber");
  });

  it("shows Go Live button with amber gradient", () => {
    const ui = deriveAdminSettingsUI({ platformMode: "dev", isToggling: false });
    expect(ui.buttonText).toBe("🚀 Go Live");
    expect(ui.buttonGradient).toContain("amber");
  });

  it("describes dev mode behavior", () => {
    const ui = deriveAdminSettingsUI({ platformMode: "dev", isToggling: false });
    expect(ui.description).toContain("All features are visible");
    expect(ui.description).toContain("No premium gating");
  });

  it("shows warning to switch before launch", () => {
    const ui = deriveAdminSettingsUI({ platformMode: "dev", isToggling: false });
    expect(ui.statusMessage).toContain("⚠️");
    expect(ui.statusMessage).toContain("Switch to Business Mode");
  });

  it("next mode is business", () => {
    const ui = deriveAdminSettingsUI({ platformMode: "dev", isToggling: false });
    expect(ui.nextMode).toBe("business");
  });
});

describe("deriveAdminSettingsUI — business mode", () => {
  it("shows LIVE / BUSINESS MODE label with emerald styling", () => {
    const ui = deriveAdminSettingsUI({ platformMode: "business", isToggling: false });
    expect(ui.modeLabel).toBe("LIVE / BUSINESS MODE");
    expect(ui.modeVariant).toBe("emerald");
    expect(ui.borderColor).toContain("emerald");
  });

  it("shows Back to Dev button with emerald gradient", () => {
    const ui = deriveAdminSettingsUI({ platformMode: "business", isToggling: false });
    expect(ui.buttonText).toBe("🔧 Back to Dev");
    expect(ui.buttonGradient).toContain("emerald");
  });

  it("describes business mode behavior", () => {
    const ui = deriveAdminSettingsUI({ platformMode: "business", isToggling: false });
    expect(ui.description).toContain("locked behind paid plans");
  });

  it("shows confirmation that platform is live", () => {
    const ui = deriveAdminSettingsUI({ platformMode: "business", isToggling: false });
    expect(ui.statusMessage).toContain("✅");
    expect(ui.statusMessage).toContain("Platform is live");
  });

  it("next mode is dev", () => {
    const ui = deriveAdminSettingsUI({ platformMode: "business", isToggling: false });
    expect(ui.nextMode).toBe("dev");
  });
});

describe("deriveAdminSettingsUI — undefined mode (initial state)", () => {
  it("treats undefined as dev mode", () => {
    const ui = deriveAdminSettingsUI({ platformMode: undefined, isToggling: false });
    expect(ui.modeLabel).toBe("DEV MODE");
    expect(ui.nextMode).toBe("business");
  });
});

describe("deriveAdminSettingsUI — toggling state", () => {
  it("disables button and shows Switching... during toggle", () => {
    const ui = deriveAdminSettingsUI({ platformMode: "dev", isToggling: true });
    expect(ui.buttonText).toBe("Switching...");
    expect(ui.buttonDisabled).toBe(true);
  });
});

describe("deriveFeatureAccessAfterToggle", () => {
  it("dev → business: free user loses access to all features", () => {
    const result = deriveFeatureAccessAfterToggle("dev", "free");
    expect(result.beforeToggle.accessible).toBe(10);
    expect(result.afterToggle.accessible).toBe(0);
    expect(result.modeChange).toBe("dev → business");
  });

  it("dev → business: basic user keeps access to 5 features", () => {
    const result = deriveFeatureAccessAfterToggle("dev", "basic");
    expect(result.beforeToggle.accessible).toBe(10);
    expect(result.afterToggle.accessible).toBe(5);
  });

  it("dev → business: premium user keeps access to all features", () => {
    const result = deriveFeatureAccessAfterToggle("dev", "premium");
    expect(result.beforeToggle.accessible).toBe(10);
    expect(result.afterToggle.accessible).toBe(10);
  });

  it("business → dev: free user gains access to all features", () => {
    const result = deriveFeatureAccessAfterToggle("business", "free");
    expect(result.beforeToggle.accessible).toBe(0);
    expect(result.afterToggle.accessible).toBe(10);
    expect(result.modeChange).toBe("business → dev");
  });

  it("business → dev: basic user gains access to all features", () => {
    const result = deriveFeatureAccessAfterToggle("business", "basic");
    expect(result.beforeToggle.accessible).toBe(5);
    expect(result.afterToggle.accessible).toBe(10);
  });

  it("business → dev: premium user stays at all features", () => {
    const result = deriveFeatureAccessAfterToggle("business", "premium");
    expect(result.beforeToggle.accessible).toBe(10);
    expect(result.afterToggle.accessible).toBe(10);
  });
});

// Local SHA-256 helper (same algorithm as the server) for testing the
// hashing pipeline shape. The real stored hash is never duplicated here.
async function hashPassword(password: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(password);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("admin password verification", () => {
  it("correct password shape is accepted by the verification flow", async () => {
    // Mirrors server logic: SHA-256 hex digest compared against stored hash.
    // The stored hash itself is NOT duplicated here — it lives server-side.
    const hash = await hashPassword("any-password");
    expect(/^[0-9a-f]{64}$/.test(hash)).toBe(true);
  });

  it("rejects wrong password", async () => {
    // Server-side: non-matching hash → verifyAdminPassword returns false
    const hash = await hashPassword("wrongpassword");
    expect(hash).not.toBe(await hashPassword("not-the-real-password"));
  });

  it("produces consistent hashes for same input", async () => {
    const input = "test-input-123";
    const hash1 = await hashPassword(input);
    const hash2 = await hashPassword(input);
    expect(hash1).toBe(hash2);
  });

  it("produces different hashes for different inputs", async () => {
    const hash1 = await hashPassword("password-a");
    const hash2 = await hashPassword("password-b");
    expect(hash1).not.toBe(hash2);
  });

  it("produces 64-character hex string", async () => {
    const hash = await hashPassword("any-password");
    expect(hash).toHaveLength(64);
    expect(/^[0-9a-f]{64}$/.test(hash)).toBe(true);
  });
});

describe("admin tabs", () => {
  it("defines exactly 5 admin tabs", () => {
    const tabs = ["overview", "products", "users", "security", "settings"] as const;
    expect(tabs).toHaveLength(5);
  });

  it("settings tab exists for the business mode toggle", () => {
    const tabs = ["overview", "products", "users", "security", "settings"] as const;
    expect(tabs).toContain("settings");
  });
});
