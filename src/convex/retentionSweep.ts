/**
 * RETENTION SWEEP (P2-4) — the schedule in consentPolicy.ts, executed.
 *
 * Runs once a day from its own cron. For every rule in PII_RETENTION_RULES
 * it walks the OLDEST rows first (Convex's default scan order is insertion
 * order, which is exactly the order retention expires in), compares each
 * row's anchor — the consent stamp when we have one, otherwise the activity
 * timestamp — against the rule's window, and then either REDACTS the
 * contact fields (the row stays as an anonymised activity record, so
 * dashboards and counters keep working) or DELETES the row (when the row is
 * the PII itself).
 *
 * Idempotent by construction: a redacted row has nothing left to clear, so
 * the patch comes back empty and the sweep skips it. The scan is bounded per
 * table, so a big backlog is worked through over a few days instead of one
 * long transaction.
 *
 * Payment records are deliberately ABSENT — M-Pesa receipts and amounts are
 * financial records (7-year retention, see consentPolicy.PAYMENT_RETENTION_DAYS).
 */

import { internalMutation } from "./_generated/server";
import {
  PII_RETENTION_RULES,
  isPastRetention,
  redactPatch,
  retentionAnchor,
} from "./consentPolicy";

/** Rows examined per table per run — enough to clear a week's expiry. */
const PER_TABLE_SCAN = 3000;

export const cronDailySweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const redacted: Record<string, number> = {};
    const deleted: Record<string, number> = {};
    const scanned: Record<string, number> = {};

    for (const rule of PII_RETENTION_RULES) {
      const rows = (await ctx.db
        .query(rule.table as never)
        .take(PER_TABLE_SCAN)) as Array<Record<string, unknown> & { _id: string }>;
      scanned[rule.table] = rows.length;
      for (const row of rows) {
        const anchor = retentionAnchor(rule, row);
        if (!isPastRetention(anchor, rule.days, now)) continue;
        if (rule.mode === "delete") {
          await ctx.db.delete(row._id as never);
          deleted[rule.table] = (deleted[rule.table] ?? 0) + 1;
        } else {
          const patch = redactPatch(rule, row);
          if (Object.keys(patch).length === 0) continue; // already clean
          await ctx.db.patch(row._id as never, patch as never);
          redacted[rule.table] = (redacted[rule.table] ?? 0) + 1;
        }
      }
    }

    return { at: now, scanned, redacted, deleted };
  },
});
