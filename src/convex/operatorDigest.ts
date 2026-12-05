/**
 * WEEKLY OPERATOR DIGEST (P3) — "you can't tune what you can't see".
 *
 * Until now the only standing signal was "sweep ran". Once a week this turns
 * the data that already flows through processed-marks, heartbeats and the
 * ledgers into ONE number set the operator can actually act on:
 *
 *   comments   replied vs silenced, by platform, plus P1-8's language alarm
 *   queue      processed / errored, p50 reply latency, Graph (429/613) errors
 *   follow-ups fired vs cancelled vs converted
 *   AI spend   per distributor for the week
 *
 * Delivery is the admin feed the owner already reads (adminAlerts) — no new
 * surface to check, no per-user WhatsApp cost, and it carries severity
 * `info` so it never competes with a real alert.
 *
 * `renderOperatorDigest` is pure: the format is pinned by tests without a
 * Convex harness. Gathering is bounded and indexed (never a full scan).
 */

import { internalMutation } from "./_generated/server";
import { nairobiDayKey } from "./silenceAudit";
import { worstLanguageRatio, LANGUAGE_SILENCE_ALARM_RATIO } from "./silencePolicy";

export const WINDOW_DAYS = 7;

/** Every number in the digest, gathered for one rolling window. */
export type DigestStats = {
  windowDays: number;
  fromDay: string;
  toDay: string;
  comments: {
    total: number;
    replied: number;
    silenced: number;
    byPlatform: Record<string, { total: number; silenced: number }>;
    byLanguage: Record<string, { total: number; silenced: number }>;
  };
  queue: {
    processed: number;
    errored: number;
    /** Median milliseconds from comment received → reply processed. */
    p50LatencyMs: number | null;
    graphErrors: number;
  };
  followUps: { fired: number; cancelled: number; converted: number };
  aiSpend: Array<{ label: string; usd: number }>;
  aiSpendTotalUsd: number;
};

/** Median of a numeric sample; null when there is nothing to measure. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

const fmtUsd = (usd: number) => `$${usd.toFixed(2)}`;
const fmtMs = (ms: number) => (ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 60_000)}m`);

/**
 * The digest itself — plain text, because that is what the admin feed shows.
 * Every figure carries its denominator or its unit: a percentage without a
 * count is a number nobody can act on.
 */
export function renderOperatorDigest(stats: DigestStats): string {
  const lines: string[] = [];
  lines.push(`📊 WEEKLY OPERATOR DIGEST — ${stats.fromDay} → ${stats.toDay} (Nairobi)`);
  lines.push("");

  const { total, replied, silenced } = stats.comments;
  const silenceRate = total > 0 ? ((silenced / total) * 100).toFixed(1) : "0.0";
  lines.push(`💬 COMMENTS: ${total} seen · ${replied} replied · ${silenced} silenced (${silenceRate}%)`);
  const platforms = Object.entries(stats.comments.byPlatform).sort((a, b) => b[1].total - a[1].total);
  if (platforms.length > 0) {
    lines.push(
      `   by platform: ${platforms.map(([p, c]) => `${p} ${c.total - c.silenced}/${c.total}`).join(" · ")}`,
    );
  }
  const ratio = worstLanguageRatio(stats.comments.byLanguage);
  if (ratio && ratio.ratio >= LANGUAGE_SILENCE_ALARM_RATIO) {
    lines.push(
      `   ⚠️ LANGUAGE ALARM: ${ratio.worst} is silenced ${ratio.ratio}x more than ${ratio.best} — the gate is eating revenue in one language`,
    );
  }

  lines.push(
    `📤 QUEUE: ${stats.queue.processed} processed · ${stats.queue.errored} errored · ` +
      `p50 latency ${stats.queue.p50LatencyMs === null ? "n/a" : fmtMs(stats.queue.p50LatencyMs)} · ` +
      `Graph/rate-limit errors ${stats.queue.graphErrors}`,
  );

  const f = stats.followUps;
  lines.push(
    `🔁 FOLLOW-UPS: ${f.fired} fired · ${f.cancelled} cancelled · ${f.converted} converted` +
      (f.fired > 0 ? ` (${((f.converted / f.fired) * 100).toFixed(1)}% of sends)` : ""),
  );

  lines.push(
    `🤖 AI SPEND: ${fmtUsd(stats.aiSpendTotalUsd)} across ${Math.max(1, stats.aiSpend.length)} distributor(s) this week`,
  );
  for (const row of stats.aiSpend.slice(0, 10)) {
    lines.push(`   ${row.label} — ${fmtUsd(row.usd)}`);
  }

  return lines.join("\n");
}

// ─── Gathering (bounded + indexed, never a full scan) ───────────────────────

/** Error strings the Graph/limit family produces (P0-3's 429/613). */
const GRAPH_ERROR_RE = /rate|limit|429|613|too many|graph|throttl/i;

async function gatherWeeklyStats(ctx: any, now: number = Date.now()): Promise<DigestStats> {
  const since = now - WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const fromDay = nairobiDayKey(since);
  const toDay = nairobiDayKey(now);

  // 1. Comments: one indexed window over the per-day counters.
  const total: Record<string, { total: number; silenced: number }> = {};
  const byLanguage: Record<string, { total: number; silenced: number }> = {};
  let seen = 0;
  let silenced = 0;
  const counters = await ctx.db
    .query("commentVerdictDays")
    .withIndex("by_day", (q: any) => q.gte("day", fromDay))
    .take(5000);
  for (const row of counters) {
    seen += row.total;
    silenced += row.silenced;
    const bucket = total[row.platform] ?? { total: 0, silenced: 0 };
    bucket.total += row.total;
    bucket.silenced += row.silenced;
    total[row.platform] = bucket;
    const lang = byLanguage[row.language] ?? { total: 0, silenced: 0 };
    lang.total += row.total;
    lang.silenced += row.silenced;
    byLanguage[row.language] = lang;
  }

  // 2. Queue: processed marks carry latency AND errors (native FB lane, plus
  //    every DM that rides the same queue).
  let processed = 0;
  let errored = 0;
  let graphErrors = 0;
  const latencies: number[] = [];
  for (const isProcessed of [true, false]) {
    const rows = await ctx.db
      .query("pendingReplies")
      .withIndex("by_processed", (q: any) => q.eq("processed", isProcessed).gte("createdAt", since))
      .take(5000);
    for (const row of rows) {
      if (row.error) {
        errored++;
        if (GRAPH_ERROR_RE.test(row.error)) graphErrors++;
      }
      if (isProcessed && !row.error && typeof row.processedAt === "number") {
        processed++;
        latencies.push(Math.max(0, row.processedAt - row.createdAt));
      }
    }
  }

  // 3. Follow-ups: sent/converted come from the outcome ledger (both lanes),
  //    cancellations from the two schedulers' own status index.
  let fired = 0;
  let converted = 0;
  const outcomes = await ctx.db
    .query("followUpOutcomes")
    .withIndex("by_at", (q: any) => q.gte("at", since))
    .take(5000);
  for (const row of outcomes) {
    if (row.outcome === "sent") fired++;
    else if (row.outcome === "converted") converted++;
  }
  let cancelled = 0;
  for (const table of ["followUps", "fbFollowUps"]) {
    const rows = await ctx.db
      .query(table)
      .withIndex("by_status", (q: any) => q.eq("status", "cancelled").gte("scheduledFor", since))
      .take(2000);
    cancelled += rows.length;
  }

  // 4. AI spend per distributor. `day` is denormalised for this query, but
  //    rows written before that field existed only carry the day inside the
  //    key — so BOTH sources are read and de-duplicated by row id.
  const spendByKey = new Map<string, number>();
  const seenRowIds = new Set<string>();
  const addRows = (rows: Array<Record<string, unknown>>) => {
    for (const row of rows) {
      const id = String(row._id);
      if (seenRowIds.has(id)) continue;
      seenRowIds.add(id);
      const key = String(row.key ?? "");
      const dayInKey = key.slice(key.lastIndexOf(":") + 1);
      if (dayInKey < fromDay || dayInKey > toDay) continue;
      const micro = Number(row.costUsdMicro);
      if (!Number.isFinite(micro)) continue;
      spendByKey.set(key, (spendByKey.get(key) ?? 0) + micro);
    }
  };
  addRows(
    await ctx.db
      .query("aiCostDays")
      .withIndex("by_day", (q: any) => q.gte("day", fromDay))
      .take(5000),
  );
  addRows(await ctx.db.query("aiCostDays").take(8000));

  const perUser = new Map<string, number>();
  let totalMicro = 0;
  for (const [key, micro] of spendByKey) {
    totalMicro += micro;
    if (!key.startsWith("user:")) continue;
    const rest = key.slice("user:".length);
    const userId = rest.slice(0, rest.lastIndexOf(":"));
    perUser.set(userId, (perUser.get(userId) ?? 0) + micro);
  }
  const top = [...perUser.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  const aiSpend: Array<{ label: string; usd: number }> = [];
  for (const [userId, micro] of top) {
    let label = userId;
    try {
      const user = await ctx.db.get(userId);
      label = user?.name || user?.email || userId;
    } catch {
      // identity is cosmetic — the number still ships
    }
    aiSpend.push({ label, usd: micro / 1_000_000 });
  }

  return {
    windowDays: WINDOW_DAYS,
    fromDay,
    toDay,
    comments: { total: seen, replied: Math.max(0, seen - silenced), silenced, byPlatform: total, byLanguage },
    queue: { processed, errored, p50LatencyMs: median(latencies), graphErrors },
    followUps: { fired, cancelled, converted },
    aiSpend,
    aiSpendTotalUsd: totalMicro / 1_000_000,
  };
}

// ─── The cron ───────────────────────────────────────────────────────────────

/**
 * Monday 06:00 UTC (09:00 Nairobi) — before the 08:00 UTC escalation report,
 * so the operator reads the numbers first. One digest row per week: if last
 * week's is still unread it is REPLACED, never stacked (the feed is a
 * surface, not a log).
 */
export const cronWeeklyDigest = internalMutation({
  args: {},
  handler: async (ctx) => {
    const stats = await gatherWeeklyStats(ctx);
    const message = renderOperatorDigest(stats);
    const now = Date.now();

    const existing = await ctx.db
      .query("adminAlerts")
      .withIndex("by_type", (q: any) => q.eq("alertType", "operator_digest"))
      .order("desc")
      .first();
    if (existing && now - existing.createdAt < 8 * 24 * 60 * 60 * 1000) {
      await ctx.db.patch(existing._id, {
        title: `Weekly operator digest — ${stats.fromDay} → ${stats.toDay}`,
        message,
        createdAt: now, // newest week sorts to the top of the feed
      });
      return { ok: true as const, updated: true as const, stats };
    }

    await ctx.db.insert("adminAlerts", {
      alertType: "operator_digest",
      severity: "info",
      title: `Weekly operator digest — ${stats.fromDay} → ${stats.toDay}`,
      message,
      relatedAttempts: [],
      isRead: false,
      isResolved: false,
      createdAt: now,
    });
    return { ok: true as const, updated: false as const, stats };
  },
});
