/**
 * SILENCE AUDIT (P1-8) — make a lost sale through silence visible.
 *
 * The relevance gate (and the Case-D ignore list) decide total silence with
 * deterministic rules. Deterministic means predictable — and predictable in
 * one direction: Sheng variants misfire, the customer gets nothing, and
 * because silence produces no reply, no lead and no error, NOTHING in the
 * product ever notices. This module is the thing that notices.
 *
 * It does four jobs:
 *   1. recordVerdict     — one row per comment decision: the denominator
 *                          (commentVerdictDays) and, when silenced, one row
 *                          in silencedComments carrying the REASON CODE.
 *   2. cronWeeklyReview  — every Monday, sample the week's silences for the
 *                          owner and send the BORDERLINE ones to a cheap
 *                          second opinion (one flash call each).
 *   3. _secondOpinion    — that cheap call: "would a human have answered
 *                          this?" Its verdict is stored on the row, so a
 *                          gate that keeps producing `should_have_replied`
 *                          has evidence stacked against it.
 *   4. rates             — silence rate sliced by platform AND language, with
 *                          the owner's alarm: Sheng running 3x English means
 *                          the gate is eating revenue, not filtering noise.
 */

import { v } from "convex/values";
import { internalQuery, internalMutation, internalAction, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import {
  detectCommentLanguage,
  isBorderlineReason,
  worstLanguageRatio,
  LANGUAGE_SILENCE_ALARM_RATIO,
  weeklySampleSize,
  type CommentLanguage,
  type SilenceSource,
} from "./silencePolicy";

const internalApi = internal as any;

const PLATFORMS = v.union(
  v.literal("facebook"),
  v.literal("instagram"),
  v.literal("tiktok"),
  v.literal("messenger"),
  v.literal("whatsapp"),
);
const SOURCES = v.union(
  v.literal("relevance"),
  v.literal("case_d"),
  v.literal("ai_refused"),
  v.literal("budget"),
  v.literal("compulsory_ack"),
);

/** Nairobi YYYY-MM-DD — the day the distributor actually reads about. */
export function nairobiDayKey(ts: number): string {
  return new Date(ts + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// ─── 1. Recording ────────────────────────────────────────────────────────────

/**
 * The single write every comment gate calls before it walks away.
 * `reason: null` means the comment WAS answered — it still counts, because a
 * silence rate without a denominator is a number with no meaning.
 *
 * Duplicated comments are not possible by construction: this is called once
 * per gate decision, on the path that actually returns.
 */
export const recordVerdict = internalMutation({
  args: {
    userId: v.id("users"),
    platform: PLATFORMS,
    text: v.string(),
    silenced: v.boolean(),
    source: SOURCES,
    // The reason code. Required when silenced, ignored otherwise.
    reason: v.optional(v.string()),
    commenterId: v.optional(v.string()),
    commenterName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const language: CommentLanguage = detectCommentLanguage(args.text);
    const day = nairobiDayKey(now);

    // Denominator + numerator, per (day, platform, language).
    const counter = await ctx.db
      .query("commentVerdictDays")
      .withIndex("by_key", (q) =>
        q.eq("userId", args.userId).eq("day", day).eq("platform", args.platform).eq("language", language),
      )
      .first();
    if (counter) {
      await ctx.db.patch(counter._id, {
        total: counter.total + 1,
        silenced: counter.silenced + (args.silenced ? 1 : 0),
      });
    } else {
      await ctx.db.insert("commentVerdictDays", {
        userId: args.userId,
        day,
        platform: args.platform,
        language,
        total: 1,
        silenced: args.silenced ? 1 : 0,
      });
    }

    if (!args.silenced) return { ok: true as const, logged: false as const };

    const reason = args.reason || "unknown";
    await ctx.db.insert("silencedComments", {
      userId: args.userId,
      platform: args.platform,
      commenterId: args.commenterId,
      commenterName: args.commenterName,
      text: args.text.slice(0, 500),
      source: args.source as SilenceSource,
      reason,
      language,
      borderline: isBorderlineReason(reason),
      createdAt: now,
    });
    return { ok: true as const, logged: true as const };
  },
});

// ─── 2. The weekly review ────────────────────────────────────────────────────

/**
 * Every Monday 04:00 UTC (07:00 Nairobi, before the 08:00 weekly report):
 * sample the week's silences and send the borderline ones for a cheap second
 * opinion. Elastic by design — the `by_created` walk stops at the 7-day edge.
 */
export const cronWeeklyReview = internalMutation({
  args: {},
  handler: async (ctx) => {
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const rows = await ctx.db
      .query("silencedComments")
      .withIndex("by_created", (q) => q.gte("createdAt", weekAgo))
      .order("desc")
      .take(5000);

    const byUser = new Map<string, typeof rows>();
    for (const row of rows) {
      const list = byUser.get(row.userId) ?? [];
      list.push(row);
      byUser.set(row.userId, list);
    }

    let sampled = 0;
    let opinionated = 0;
    for (const list of byUser.values()) {
      // (a) THE WEEKLY SAMPLE — a deterministic stride through the week's
      // silences, so the owner reviews a representative slice (oldest-first
      // coverage, newest-first order) rather than whatever happened to be
      // first in the table.
      const n = weeklySampleSize(list.length);
      const stride = Math.max(1, Math.floor(list.length / Math.max(1, n)));
      const picks = list.filter((_, i) => i % stride === 0).slice(0, n);
      for (const row of picks) {
        if (row.sampledAt) continue;
        await ctx.db.patch(row._id, { sampledAt: Date.now() });
        sampled++;
      }
      // (b) SECOND OPINION — only the borderline ones: exactly where a
      // deterministic rule is most likely to have eaten a sale. Capped per
      // user per week so the review can never become a bill.
      const borderline = list.filter((r) => r.borderline && !r.secondOpinion).slice(0, 20);
      for (const row of borderline) {
        await ctx.scheduler.runAfter(0, internalApi.silenceAudit._secondOpinion, {
          rowId: row._id,
        });
        opinionated++;
      }
    }
    return { users: byUser.size, sampled, opinionated };
  },
});

// ─── 3. The cheap second opinion ─────────────────────────────────────────────

export const _secondOpinion = internalAction({
  args: { rowId: v.id("silencedComments") },
  handler: async (ctx, args) => {
    const row: any = await ctx.runQuery(internalApi.silenceAudit._getRow, { rowId: args.rowId });
    if (!row || row.secondOpinion) return { ok: false, skipped: "already_done" as const };

    let verdict: "should_have_replied" | "silence_ok" | "unsure" = "unsure";
    try {
      const apiKey = process.env.GOOGLE_API_KEY;
      if (!apiKey) throw new Error("GOOGLE_API_KEY not configured");
      const genAI = new GoogleGenerativeAI(apiKey);
      const model = genAI.getGenerativeModel({
        model: "gemini-3.8-flash",
        generationConfig: { temperature: 0, maxOutputTokens: 8 },
      });
      await ctx.runQuery(internalApi.aiBudget.preflightGate, { userId: row.userId });
      await ctx.runMutation(internalApi.aiBudget.recordSpend, { userId: row.userId, calls: 1 });
      const result = await Promise.race([
        model.generateContent({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text:
                    `You are checking whether an automated sales gate correctly stayed silent ` +
                    `on a customer's comment for a Kenyan supplement shop.\n\n` +
                    `Comment: ${JSON.stringify(row.text)}\n` +
                    `Language: ${row.language}\n` +
                    `Gate's reason for silence: ${row.reason}\n\n` +
                    `Could this comment plausibly be from someone who might BUY (a question about ` +
                    `price, delivery, availability, a health problem, or a product)?\n` +
                    `Answer with EXACTLY one word: REPLY, SILENCE, or UNSURE.`,
                },
              ],
            },
          ],
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 15_000)),
      ]);
      const word = (result.response.text() ?? "").trim().toUpperCase();
      verdict = word.startsWith("REPLY")
        ? "should_have_replied"
        : word.startsWith("SILENCE")
          ? "silence_ok"
          : "unsure";
    } catch {
      // A failed opinion is recorded as "unsure" — never as a pass for the
      // gate, and never a crash that loses the row.
      verdict = "unsure";
    }

    await ctx.runMutation(internalApi.silenceAudit._stampSecondOpinion, {
      rowId: args.rowId,
      verdict,
    });
    return { ok: true, verdict };
  },
});

export const _getRow = internalQuery({
  args: { rowId: v.id("silencedComments") },
  handler: async (ctx, args) => await ctx.db.get(args.rowId),
});

export const _stampSecondOpinion = internalMutation({
  args: {
    rowId: v.id("silencedComments"),
    verdict: v.union(
      v.literal("should_have_replied"),
      v.literal("silence_ok"),
      v.literal("unsure"),
    ),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.rowId);
    if (!row || row.secondOpinion) return { ok: false };
    await ctx.db.patch(args.rowId, { secondOpinion: { verdict: args.verdict, at: Date.now() } });
    return { ok: true };
  },
});

// ─── 4. The surface — rates by platform and language ─────────────────────────

export type SilenceRates = {
  windowDays: number;
  byPlatform: Record<string, { total: number; silenced: number }>;
  byLanguage: Record<string, { total: number; silenced: number }>;
  byReason: Record<string, number>;
  // The owner's alarm: is one language being silenced much harder than another?
  languageRatio: { ratio: number; worst: string; best: string } | null;
  alarm: boolean;
  alarmThreshold: number;
  secondOpinions: { checked: number; shouldHaveReplied: number };
};

/**
 * Silence rate for the last `windowDays`, sliced by platform and language.
 * `byReason` ranks the codes that produced the most silence, so "why are we
 * quiet?" is answered with a number, not an opinion.
 */
export const rates = query({
  args: { windowDays: v.optional(v.number()) },
  handler: async (ctx, args): Promise<SilenceRates> => {
    const userId = await getAuthUserId(ctx);
    const empty: SilenceRates = {
      windowDays: args.windowDays ?? 7,
      byPlatform: {},
      byLanguage: {},
      byReason: {},
      languageRatio: null,
      alarm: false,
      alarmThreshold: LANGUAGE_SILENCE_ALARM_RATIO,
      secondOpinions: { checked: 0, shouldHaveReplied: 0 },
    };
    if (!userId) return empty;

    const days = Math.min(90, Math.max(1, args.windowDays ?? 7));
    const fromDay = nairobiDayKey(Date.now() - days * 24 * 60 * 60 * 1000);
    const counters = await ctx.db
      .query("commentVerdictDays")
      .withIndex("by_user_day", (q) => q.eq("userId", userId).gte("day", fromDay))
      .collect();

    const bump = (map: Record<string, { total: number; silenced: number }>, key: string, t: number, s: number) => {
      const cur = map[key] ?? { total: 0, silenced: 0 };
      cur.total += t;
      cur.silenced += s;
      map[key] = cur;
    };

    const byPlatform: Record<string, { total: number; silenced: number }> = {};
    const byLanguage: Record<string, { total: number; silenced: number }> = {};
    for (const c of counters) {
      bump(byPlatform, c.platform, c.total, c.silenced);
      bump(byLanguage, c.language, c.total, c.silenced);
    }

    const reasonRows = await ctx.db
      .query("silencedComments")
      .withIndex("by_user_created", (q) => q.eq("userId", userId).gte("createdAt", Date.now() - days * 24 * 60 * 60 * 1000))
      .take(4000);
    const byReason: Record<string, number> = {};
    let checked = 0;
    let shouldHaveReplied = 0;
    for (const r of reasonRows) {
      byReason[r.reason] = (byReason[r.reason] ?? 0) + 1;
      if (r.secondOpinion) {
        checked++;
        if (r.secondOpinion.verdict === "should_have_replied") shouldHaveReplied++;
      }
    }

    const ratio = worstLanguageRatio(byLanguage);
    return {
      windowDays: days,
      byPlatform,
      byLanguage,
      byReason,
      languageRatio: ratio,
      alarm: !!ratio && ratio.ratio >= LANGUAGE_SILENCE_ALARM_RATIO,
      alarmThreshold: LANGUAGE_SILENCE_ALARM_RATIO,
      secondOpinions: { checked, shouldHaveReplied },
    };
  },
});

/**
 * The weekly sample the owner actually reads: every silence picked by the
 * review cron in the last 7 days, newest first, with the second opinion
 * (when it ran) alongside the reason code.
 */
export const weeklySample = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const rows = await ctx.db
      .query("silencedComments")
      .withIndex("by_user_created", (q) => q.eq("userId", userId).gte("createdAt", weekAgo))
      .order("desc")
      .take(200);
    return rows.filter((r) => r.sampledAt);
  },
});
