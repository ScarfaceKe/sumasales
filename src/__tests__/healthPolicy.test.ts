import { describe, expect, it } from "vitest";
import {
  HEARTBEAT_COMPONENTS,
  PAGE_WORTHY,
  alertTitleFor,
  componentHealth,
  isHeartbeatComponent,
  outageTitle,
  severityFor,
  shouldPageWhatsApp,
  shouldRaiseAlert,
  stalenessVerdict,
} from "../convex/healthPolicy";

const MIN = 60_000;

describe("stalenessVerdict — cadence bands", () => {
  it("fresh: ran within its expected cadence", () => {
    const v = stalenessVerdict(0, 20 * MIN, 35 * MIN);
    expect(v.stale).toBe(false);
    expect(v.band).toBe("fresh");
  });

  it("at exactly the boundary it flags — real cron jitter never lands there", () => {
    // elapsed >= cadence counts as stale; exact equality is a knife's edge
    // that real schedules never hit, so the strict comparison is safe.
    const v = stalenessVerdict(0, 35 * MIN, 35 * MIN);
    expect(v.stale).toBe(true);
    expect(v.band).toBe("stale");
  });

  it("stale: 1–4× cadence late (missed a run or two)", () => {
    const v = stalenessVerdict(0, 2 * 35 * MIN, 35 * MIN);
    expect(v.stale).toBe(true);
    expect(v.band).toBe("stale");
  });

  it("critical: ≥4× cadence late (pipeline down, not just late)", () => {
    const v = stalenessVerdict(0, 4 * 35 * MIN, 35 * MIN);
    expect(v.stale).toBe(true);
    expect(v.band).toBe("critical");
  });

  it("just under 4× is still only stale", () => {
    const v = stalenessVerdict(0, 4 * 35 * MIN - 1, 35 * MIN);
    expect(v.band).toBe("stale");
  });
});

describe("componentHealth — both failure modes", () => {
  const STALE_AFTER = 10 * MIN;

  it("a silent cron is caught by ABSENCE of fresh stamps (stale)", () => {
    const h = componentHealth(
      "post_publisher",
      { lastRunAt: 0, lastResult: "ok", consecutiveFailures: 0 },
      2 * STALE_AFTER,
      STALE_AFTER,
    );
    expect(h.unhealthy).toBe(true);
    expect(h.reason).toBe("stale");
  });

  it("a running-but-failing probe is flagged even when fresh (bridge paired:false)", () => {
    const h = componentHealth(
      "whatsapp_bridge",
      { lastRunAt: 0, lastResult: "reachable but NOT paired", consecutiveFailures: 1 },
      MIN, // well within cadence
      STALE_AFTER,
    );
    expect(h.unhealthy).toBe(true);
    expect(h.reason).toBe("failing");
  });

  it("a single failure blip that recovers is healthy again", () => {
    const h = componentHealth(
      "whatsapp_bridge",
      { lastRunAt: 0, lastResult: "paired, queue 0", consecutiveFailures: 0 },
      MIN,
      STALE_AFTER,
    );
    expect(h.unhealthy).toBe(false);
    expect(h.reason).toBe("ok");
  });

  it("staleness wins over the failure counter when both apply", () => {
    const h = componentHealth(
      "post_publisher",
      { lastRunAt: 0, lastResult: "probe failed", consecutiveFailures: 5 },
      5 * STALE_AFTER,
      STALE_AFTER,
    );
    expect(h.reason).toBe("stale");
    expect(h.verdict.band).toBe("critical");
    expect(h.consecutiveFailures).toBe(5);
  });
});

describe("shouldRaiseAlert — dedup without swallowing real signal", () => {
  const unhealthy = {
    component: "post_publisher",
    unhealthy: true,
    reason: "stale" as const,
    verdict: stalenessVerdict(0, 40 * MIN, 35 * MIN),
    consecutiveFailures: 0,
    lastResult: "ok",
  };

  it("raises when nothing is open", () => {
    expect(shouldRaiseAlert(null, unhealthy, 1000)).toBe(true);
  });

  it("does NOT spam: an already-open alert silences repeat warnings for an hour", () => {
    const open = { severity: "warning", createdAt: 0 };
    expect(shouldRaiseAlert(open, unhealthy, 30 * MIN)).toBe(false);
    expect(shouldRaiseAlert(open, unhealthy, 61 * MIN)).toBe(true);
  });

  it("deepening outage (critical band) always re-alerts — escalation, not dup", () => {
    const critical = {
      ...unhealthy,
      verdict: stalenessVerdict(0, 5 * 35 * MIN, 35 * MIN),
    };
    expect(critical.verdict.band).toBe("critical");
    expect(shouldRaiseAlert({ severity: "warning", createdAt: 0 }, critical, MIN)).toBe(true);
  });

  it("3+ consecutive failures always re-alert", () => {
    const failing = {
      ...unhealthy,
      consecutiveFailures: 3,
      reason: "failing" as const,
    };
    expect(shouldRaiseAlert({ severity: "warning", createdAt: 0 }, failing, 5_000)).toBe(true);
  });

  it("healthy components never alert", () => {
    const ok = { ...unhealthy, unhealthy: false, reason: "ok" as const };
    expect(shouldRaiseAlert(null, ok, 1000)).toBe(false);
  });
});

describe("severity + paging", () => {
  it("critical band or 3+ failures → critical severity", () => {
    const critical = {
      component: "x",
      unhealthy: true,
      reason: "stale" as const,
      verdict: stalenessVerdict(0, 10 * 35 * MIN, 35 * MIN),
      consecutiveFailures: 0,
      lastResult: "",
    };
    expect(severityFor(critical)).toBe("critical");

    const failing = {
      ...critical,
      verdict: stalenessVerdict(0, MIN, 35 * MIN),
      consecutiveFailures: 3,
      reason: "failing" as const,
    };
    expect(severityFor(failing)).toBe("critical");

    const warning = {
      ...critical,
      verdict: stalenessVerdict(0, 40 * MIN, 35 * MIN),
      consecutiveFailures: 1,
    };
    expect(severityFor(warning)).toBe("warning");
  });

  it("only post_publisher and whatsapp_bridge ever page, and only when deep", () => {
    const shallow = {
      component: "post_publisher",
      unhealthy: true,
      reason: "stale" as const,
      verdict: stalenessVerdict(0, 40 * MIN, 35 * MIN),
      consecutiveFailures: 0,
      lastResult: "",
    };
    expect(shouldPageWhatsApp("post_publisher", shallow)).toBe(false);

    const deep = { ...shallow, consecutiveFailures: 3 };
    expect(shouldPageWhatsApp("post_publisher", deep)).toBe(true);
    expect(shouldPageWhatsApp("reply_processor", deep)).toBe(false); // not page-worthy
    expect(shouldPageWhatsApp("watchdog", deep)).toBe(false);
  });

  it("PAGE_WORTHY stays deliberately tiny (owner mandate)", () => {
    expect(PAGE_WORTHY.size).toBe(2);
    expect(PAGE_WORTHY.has("whatsapp_bridge")).toBe(true);
  });
});

describe("registry integrity", () => {
  it("every declared component is recognized by its own guard", () => {
    for (const name of Object.keys(HEARTBEAT_COMPONENTS)) {
      expect(isHeartbeatComponent(name)).toBe(true);
    }
    expect(isHeartbeatComponent("mystery_component")).toBe(false);
  });

  it("cadences are sane: watchdog outlives its own 15-min cron; reply processor is tightest", () => {
    expect(HEARTBEAT_COMPONENTS.watchdog.staleAfterMs).toBeGreaterThan(15 * MIN);
    expect(HEARTBEAT_COMPONENTS.reply_processor.staleAfterMs).toBeLessThan(
      HEARTBEAT_COMPONENTS.post_publisher.staleAfterMs,
    );
  });
});

describe("outageTitle — human-readable alarm lines", () => {
  it("renders minutes late + expected cadence", () => {
    const title = outageTitle("post_publisher", 35 * MIN, 70 * MIN);
    expect(title).toContain("post_publisher");
    expect(title).toContain("70 min");
    expect(title).toContain("35 min");
  });

  it("POLITE phrasing: a failing probe is not called 'silent'", () => {
    const failing = {
      component: "whatsapp_bridge",
      unhealthy: true,
      reason: "failing" as const,
      verdict: stalenessVerdict(0, MIN, 20 * MIN),
      consecutiveFailures: 2,
      lastResult: "reachable but NOT paired (WhatsApp session down)",
    };
    const title = alertTitleFor(failing, 20 * MIN);
    expect(title).toContain("failing");
    expect(title).toContain("NOT paired");
    expect(title).not.toContain("silent");
  });

  it("a dead cron still gets the 'silent' alarm", () => {
    const stale = {
      component: "post_publisher",
      unhealthy: true,
      reason: "stale" as const,
      verdict: stalenessVerdict(0, 70 * MIN, 35 * MIN),
      consecutiveFailures: 0,
      lastResult: "ok",
    };
    expect(alertTitleFor(stale, 35 * MIN)).toContain("silent for");
  });
});
