/**
 * HEALTH POLICY — the pure decision core of the monitoring watchdog.
 *
 * The reel that prompted this: "Your app crashed at 2 AM. You found out
 * from a customer. That is not monitoring." The rule that prevents that
 * scene is not a dashboard — it is a component declaring how often it
 * MUST run, a watchdog that measures actual run stamps against that
 * cadence, and a deduplicated alert that lands in the owner's existing
 * admin-alerts feed (with a WhatsApp page for the two things that hurt
 * paying customers overnight: the post publisher and the WhatsApp bridge).
 *
 * Everything here is pure so the bands and dedup rules are pinned by unit
 * tests — monitoring logic that silently drifts is the one kind you can't
 * debug after an incident.
 */

/** Components the watchdog expects to see heartbeating, and their cadence. */
export const HEARTBEAT_COMPONENTS = {
  // Every-15-min cron — the revenue path (scheduled posts going out).
  post_publisher: { staleAfterMs: 35 * 60_000 },
  // Every-minute cron — customer-facing auto-replies.
  reply_processor: { staleAfterMs: 8 * 60_000 },
  // The WhatsApp bridge (probed by the watchdog every sweep).
  whatsapp_bridge: { staleAfterMs: 20 * 60_000 },
  // The watchdog stamps itself so its own death is detectable.
  watchdog: { staleAfterMs: 75 * 60_000 },
} as const;

export type HeartbeatComponent = keyof typeof HEARTBEAT_COMPONENTS;

export function isHeartbeatComponent(name: string): name is HeartbeatComponent {
  return Object.prototype.hasOwnProperty.call(HEARTBEAT_COMPONENTS, name);
}

/** Only these components ever page the owner's WhatsApp. Keep the list tiny. */
export const PAGE_WORTHY: ReadonlySet<string> = new Set(["post_publisher", "whatsapp_bridge"]);

export type Staleness = {
  stale: boolean;
  band: "fresh" | "stale" | "critical";
  elapsedMs: number;
  ratio: number;
};

/**
 * Is a component late, and how badly? Verdict is a function of elapsed
 * time only, so tests can pin each band without a clock.
 *   fresh    — ran within its expected cadence
 *   stale    — 1–4× cadence late (missed a run or two)
 *   critical — ≥4× cadence late (the pipeline is down, not just late)
 */
export function stalenessVerdict(lastRunAtMs: number, nowMs: number, staleAfterMs: number): Staleness {
  const elapsedMs = Math.max(0, nowMs - lastRunAtMs);
  const ratio = elapsedMs / staleAfterMs;
  if (elapsedMs < staleAfterMs) return { stale: false, band: "fresh", elapsedMs, ratio };
  if (ratio < 4) return { stale: true, band: "stale", elapsedMs, ratio };
  return { stale: true, band: "critical", elapsedMs, ratio };
}

export type HeartbeatRow = {
  lastRunAt: number;
  lastResult: string;
  consecutiveFailures: number;
};

export type HealthAssessment = {
  component: string;
  unhealthy: boolean;
  /** "missing" = never stamped; "stale" = silent past cadence; "failing" = running but reporting failure. */
  reason: "missing" | "stale" | "failing" | "ok";
  verdict: Staleness;
  consecutiveFailures: number;
  lastResult: string;
};

/**
 * Full verdict for one component from its heartbeat row.
 * Catches BOTH failure modes the reel warns about:
 *  - a silent cron (staleness — caught by ABSENCE of stamps), and
 *  - a running-but-broken probe (the bridge answers /health with paired:false).
 */
export function componentHealth(
  component: string,
  row: HeartbeatRow | null,
  nowMs: number,
  staleAfterMs: number,
): HealthAssessment {
  if (!row) {
    return {
      component,
      unhealthy: true,
      reason: "missing",
      verdict: { stale: true, band: "critical", elapsedMs: nowMs, ratio: Infinity },
      consecutiveFailures: 0,
      lastResult: "no heartbeat ever recorded",
    };
  }
  const verdict = stalenessVerdict(row.lastRunAt, nowMs, staleAfterMs);
  if (row.consecutiveFailures > 0 && !verdict.stale) {
    return {
      component,
      unhealthy: true,
      reason: "failing",
      verdict: { ...verdict, stale: true, band: "stale" },
      consecutiveFailures: row.consecutiveFailures,
      lastResult: row.lastResult,
    };
  }
  return {
    component,
    unhealthy: verdict.stale,
    reason: verdict.stale ? "stale" : "ok",
    verdict,
    consecutiveFailures: row.consecutiveFailures,
    lastResult: row.lastResult,
  };
}

/**
 * Should a NEW alert row be written for this state?
 * Prevents the classic monitoring failure: one outage → hundreds of
 * duplicate alerts → real signal drowned.
 *
 * @param existingOpenAlert Latest non-resolved system_health alert for the
 *                          component, or null.
 */
export function shouldRaiseAlert(
  existingOpenAlert: { severity: string; createdAt: number } | null,
  health: HealthAssessment,
  nowMs: number,
): boolean {
  if (!health.unhealthy) return false;
  // A deepening outage (≥3 consecutive failures or ≥4× cadence late)
  // always re-alerts — that is an escalation, not a duplicate.
  const deepening = health.consecutiveFailures >= 3 || health.verdict.band === "critical";
  if (deepening) return true;
  if (!existingOpenAlert) return true;
  // Already flagged, not yet critical → re-alert at most hourly.
  return nowMs - existingOpenAlert.createdAt >= 60 * 60_000;
}

/** Severity for a new alert row (the admin feed orders/icons by severity). */
export function severityFor(health: HealthAssessment): "warning" | "critical" {
  if (health.verdict.band === "critical" || health.consecutiveFailures >= 3) return "critical";
  return "warning";
}

/** Who gets WhatsApp-paged (owner mandate: keep the list tiny and real). */
export function shouldPageWhatsApp(component: string, health: HealthAssessment): boolean {
  if (!PAGE_WORTHY.has(component)) return false;
  return health.verdict.band === "critical" || health.consecutiveFailures >= 3;
}

/** One human sentence describing the outage, used in alert titles. */
export function outageTitle(component: string, staleAfterMs: number, elapsedMs: number): string {
  const lateMin = Math.round(elapsedMs / 60_000);
  const expectedMin = Math.round(staleAfterMs / 60_000);
  return `⏰ ${component} silent for ${lateMin} min (expected every ~${expectedMin} min)`;
}

/**
 * POLITE alert phrasing: "silent for X min" is the right alarm for a dead
 * cron, but a probe that IS running and reporting failure (the WhatsApp
 * bridge answering with paired:false) is not silent — it's failing. Two
 * honest tones, chosen by the failure mode.
 */
export function alertTitleFor(health: HealthAssessment, staleAfterMs: number): string {
  if (health.reason === "failing") {
    return `🟠 ${health.component} failing: ${health.lastResult.slice(0, 80)}`;
  }
  return outageTitle(health.component, staleAfterMs, health.verdict.elapsedMs);
}
