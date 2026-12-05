import { Email } from "@convex-dev/auth/providers/Email";
import { sendAuthEmail } from "./emailTransport";

/**
 * Convex Auth email providers for the Password provider's `verify` and
 * `reset` flows. Sends a short, human-friendly 6-digit code (much easier
 * to type on a phone than the default 32-char token).
 *
 * Two instances with distinct ids ("resend-email-verify" /
 * "resend-email-reset") so the email template knows which flow it's in.
 * If RESEND_API_KEY is not configured (local dev), the code is logged to
 * the server console and the flow still completes.
 */
function makeEmailProvider(id: "resend-email-verify" | "resend-email-reset") {
  const kind = id === "resend-email-reset" ? "reset" : "verify";
  return Email({
    id,
    apiKey: "unused-local", // not a real provider key; we send via our own action
    from: process.env.AUTH_EMAIL_FROM ?? "Sumasales <onboarding@resend.dev>",
    maxAge: 60 * 30, // 30 minutes
    generateVerificationToken: async () => {
      // 6-digit OTP — 1,000,000 combinations with short expiry is the
      // industry-standard tradeoff between usability and security.
      return String(Math.floor(100000 + Math.random() * 900000));
    },
    sendVerificationRequest: async (params) => {
      await sendAuthEmail({
        to: params.identifier,
        subject:
          kind === "reset"
            ? "Reset your Sumasales password"
            : "Verify your email — Sumasales AI Assistant",
        heading: kind === "reset" ? "Password reset code" : "Verify your email",
        intro:
          kind === "reset"
            ? "We received a request to reset your password. Enter this code in the app to choose a new password."
            : "Welcome to Sumasales AI Assistant! Enter this code in the app to verify your email and activate your account.",
        code: params.token,
        expiresInMinutes: 30,
        kind,
      });
    },
  });
}

export const ResendEmailVerify = makeEmailProvider("resend-email-verify");
export const ResendEmailReset = makeEmailProvider("resend-email-reset");
