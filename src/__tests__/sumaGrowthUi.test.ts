import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ui = readFileSync(
  resolve(__dirname, "../components/dashboard/SumaGrowthTab.tsx"),
  "utf8",
);
const featureGate = readFileSync(
  resolve(__dirname, "../components/FeatureGate.tsx"),
  "utf8",
);

describe("SumaGrowth dashboard copy", () => {
  it("does not show a Paperclip setup warning when the bridge is dormant", () => {
    expect(ui).not.toContain("Paperclip adapter is ready");
    expect(ui).not.toContain("adapter ready");
    expect(ui).toContain("Best-time AI employee");
  });

  it("describes the Premium hands-free lane without an outdated approval promise", () => {
    expect(featureGate).toContain("Complete $0 campaigns arm automatically");
    expect(featureGate).not.toContain("Campaigns wait in the Approval Centre");
    expect(featureGate).toContain('requiredPlan: "premium"');
  });
});
