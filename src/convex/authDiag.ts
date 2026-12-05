/**
 * EMAIL DELIVERY E2E — sends ONE real verification email through the exact
 * same code path the app's auth flow uses (the Email provider → sendAuthEmail
 * → Resend API), then reports delivery truthfully.
 *
 * Run: bun convex run authDiag:sendTestEmail '{ "to": "you@example.com" }'
 * (Never run in CI; requires a real recipient address passed explicitly.)
 */
"use node";

import { internalAction } from "./_generated/server";
import { v } from "convex/values";
import { sendAuthEmail } from "./emailTransport";

export const sendTestEmail = internalAction({
  args: { to: v.string() },
  handler: async (_ctx, args) => {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    try {
      const result = await sendAuthEmail({
        to: args.to,
        subject: "Sumasales test — email delivery check",
        heading: "Email delivery check",
        intro:
          "This is a one-time delivery test of the Sumasales verification email pipeline. No action needed — the code below proves the pipeline works.",
        code,
        expiresInMinutes: 30,
        kind: "verify",
      });
      return {
        ok: true,
        delivered: result.delivered,
        resendId: result.id ?? null,
        note: result.delivered
          ? "Email accepted by Resend — check the inbox (and spam folder) for the 6-digit code."
          : "RESEND_API_KEY missing — nothing was sent (dev-log mode).",
      };
    } catch (err) {
      return {
        ok: false,
        delivered: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },
});
