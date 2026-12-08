"use node";

import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  HEARTBEAT_COMPONENTS,
  shouldRaiseAlert,
  severityFor,
  shouldPageWhatsApp,
  alertTitleFor,
  isHeartbeatComponent,
  type HealthAssessment,
} from "./healthPolicy";

/**
 * SYSTEM HEALTH — runtime plane (Node actions only).
 *
 * The reel that prompted this: "Your app crashed at 2 AM. You found out
 * from a customer. That is not monitoring." Sumasales runs ~30 cron
 * pipelines and a WhatsApp bridge; until now a silently-dead cron or an
 * unpaired bridge was only visible if the owner happened to open the
 * admin panel. Now:
 *
 *  1. HEARTBEATS — the two highest-stakes frequent crons (post publisher,
 *     reply processor) stamp `systemHeartbeats` on every run (see
 *     facebookActions.ts) — an EMPTY sweep stamps too, so "quiet" is
 *     never confused with "dead".
 *  2. WATCHDOG — every 15 min this action probes the WhatsApp bridge,
 *     measures every component against its expected cadence, and only
 *     when something is actually wrong writes a DEDUPLICATED alert into
 *     the existing admin-alerts feed (new "system_health" type, surfaced
 *     by the type-agnostic admin query — no new admin UI needed).
 *  3. PAGING — for the two components that hurt paying customers
 *     overnight (post publisher, WhatsApp bridge) a deep outage also
 *     WhatsApp-pages the owner via OWNER_WHATSAPP.
 *  4. /health HTTP endpoint (public, read-only; systemHealthData.ts)
 *     for external uptime monitors: 200 while healthy, 503 otherwise.
 *
 * Convex only allows actions in "use node" files, so queries/mutations
 * (heartbeat upsert, assessment, alert rows) live in systemHealthData.ts.
 */

/** Probe the WhatsApp bridge /health endpoint and stamp the result. */
export const probeBridge = internalAction({
  args: {},
  handler: async (ctx) => {
    const bridgeUrl = process.env.WA_BRIDGE_URL;
    const sharedSecret = process.env.WA_SHARED_SECRET;
    if (!bridgeUrl || !sharedSecret) {
      // POLITE, not just honest: an unconfigured bridge is a deliberate
      // owner choice, not an outage. Stamp fresh + healthy (paused) so the
      // watchdog stays quiet until the bridge is actually wired up — the
      // moment WA_BRIDGE_URL/WA_SHARED_SECRET exist, probing becomes real.
      await ctx.runMutation(internal.systemHealthData.stampHeartbeat, {
        component: "whatsapp_bridge",
        result: "paused — bridge not configured (WA_BRIDGE_URL / WA_SHARED_SECRET missing)",
        failed: false,
      });
      return { ok: false };
    }
    try {
      const controller = new AbortController();
      // 6s timeout: a HUNG bridge is an outage, not a pass.
      const timeout = setTimeout(() => controller.abort(), 6_000);
      const res = await fetch(`${bridgeUrl.replace(/\/$/, "")}/health`, {
        headers: { "X-WA-Secret": sharedSecret },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) throw new Error(`bridge /health returned HTTP ${res.status}`);
      const data = (await res.json()) as { paired?: boolean; queue?: number };
      if (!data.paired) {
        await ctx.runMutation(internal.systemHealthData.stampHeartbeat, {
          component: "whatsapp_bridge",
          result: "reachable but NOT paired (WhatsApp session down)",
          failed: true,
        });
        return { ok: false };
      }
      await ctx.runMutation(internal.systemHealthData.stampHeartbeat, {
        component: "whatsapp_bridge",
        result: `paired, queue ${data.queue ?? 0}`,
        failed: false,
      });
      return { ok: true };
    } catch (err) {
      await ctx.runMutation(internal.systemHealthData.stampHeartbeat, {
        component: "whatsapp_bridge",
        result: `probe failed: ${err instanceof Error ? err.message.slice(0, 80) : "unknown error"}`,
        failed: true,
      });
      return { ok: false };
    }
  },
});

/**
 * WATCHDOG — the reel's core: measure, decide, alert (deduplicated), page.
 * Registered in crons.ts every 15 minutes.
 */
export const cronWatchdog = internalAction({
  args: {},
  handler: async (ctx): Promise<{ checked: number; alertsRaised: number; pagesSent: number }> => {
    const now = Date.now();

    // 0) Probe the bridge first so its stamp is current when we assess.
    await ctx.runAction(internal.systemHealth.probeBridge);

    // 1) Assess every component against its cadence.
    const assessments: HealthAssessment[] = await ctx.runQuery(
      internal.systemHealthData.assessHealth,
      { now },
    );

    // 2) For each unhealthy component: dedup-check, alert, maybe page.
    let alertsRaised = 0;
    let pagesSent = 0;
    for (const a of assessments) {
      if (!a.unhealthy) continue;
      const openAlert = await ctx.runQuery(internal.systemHealthData.findOpenAlert, {
        component: a.component,
      });
      if (!shouldRaiseAlert(openAlert, a, now)) continue;

      const staleAfterMs = isHeartbeatComponent(a.component)
        ? HEARTBEAT_COMPONENTS[a.component as keyof typeof HEARTBEAT_COMPONENTS].staleAfterMs
        : 0;
      // Polite phrasing: "failing: <status>" for a running-but-broken probe,
      // "silent for X min" for a dead cron. Both honest, neither shouty.
      const title = alertTitleFor(a, staleAfterMs);
      await ctx.runMutation(internal.systemHealthData.raiseAlert, {
        component: a.component,
        reason: a.reason,
        severity: severityFor(a),
        title,
        lastResult: a.lastResult,
        consecutiveFailures: a.consecutiveFailures,
      });
      alertsRaised++;

      // OWNER_WHATSAPP is the owner line everywhere; ALERT_WHATSAPP_NUMBER is
      // only the older fallback name.
      const ownerNumber =
        process.env.OWNER_WHATSAPP ?? process.env.ALERT_WHATSAPP_NUMBER;
      if (shouldPageWhatsApp(a.component, a) && ownerNumber) {
        const res = await ctx.runAction(internal.waRouter.sendWhatsApp, {
          to: ownerNumber,
          body: `🚨 SumaSales alert: ${title}. Last status: ${a.lastResult}. Check the admin panel.`,
        });
        if (res.ok) pagesSent++;
      }
    }

    // 3) Stamp the watchdog LAST: a mid-sweep crash leaves the previous
    // stamp aging, which the /health endpoint and admin snapshot will show.
    await ctx.runMutation(internal.systemHealthData.stampHeartbeat, {
      component: "watchdog",
      result: `sweep ok — ${assessments.length} checked, ${alertsRaised} alerts, ${pagesSent} pages`,
      failed: false,
    });

    return { checked: assessments.length, alertsRaised, pagesSent };
  },
});
