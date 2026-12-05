/**
 * PAPERCLIP BRIDGE POLICY — pure contracts for the optional integration.
 *
 * Paperclip is a self-hosted control plane. Convex sends it one bounded
 * best-time review per store per day; the Paperclip agent calls back with the
 * chosen Nairobi clock time. This module owns the wire contract and validation
 * so the HTTP handler, action and tests cannot drift.
 *
 * Safety:
 *  - no secret is ever put in the review payload;
 *  - a callback only carries a posting hour/minute, never a price or budget;
 *  - the native employee has already run, so Paperclip is an enhancement, not
 *    a dependency that can stop a seller's daily lane.
 */

export const PAPERCLIP_TASK_TTL_MS = 48 * 60 * 60 * 1000;
export const PAPERCLIP_MAX_REASON = 600;

export const PAPERCLIP_ENV = {
  webhookUrl: "PAPERCLIP_ROUTINE_WEBHOOK_URL",
  webhookSecret: "PAPERCLIP_WEBHOOK_SECRET",
  callbackSecret: "PAPERCLIP_CALLBACK_SECRET",
} as const;

export type PaperclipReviewPayload = {
  event: "sumagrowth.best_time.review";
  taskId: string;
  dateKey: string;
  createdAt: string;
  store: {
    id: string;
    name: string;
    slug: string;
    products: string[];
  };
  measurement: {
    currentHour: number;
    currentMinute: number;
    currentLabel: string;
    samples: number;
    views: number;
    taps: number;
    ctr: number;
    targetCtr: number;
  };
  nativeRecommendation: {
    hourEat: number;
    minuteEat: number;
    label: string;
    reason: string;
  };
  callback: {
    method: "POST";
    url: string;
    taskId: string;
    auth: "Bearer PAPERCLIP_CALLBACK_SECRET";
  };
  instruction: string;
};

export type PaperclipDecision = {
  taskId: string;
  hourEat: number;
  minuteEat: number;
  reason: string;
};

export function paperclipCallbackUrl(siteUrl: string | undefined): string | null {
  const base = (siteUrl ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) return null;
  return `${base}/paperclip/best-time/decision`;
}

export function isPaperclipConfigured(
  env: Record<string, string | undefined>,
): boolean {
  return Boolean(
    (env[PAPERCLIP_ENV.webhookUrl] ?? "").trim() &&
      (env[PAPERCLIP_ENV.webhookSecret] ?? "").trim() &&
      (env[PAPERCLIP_ENV.callbackSecret] ?? "").trim() &&
      paperclipCallbackUrl(env.CONVEX_SITE_URL),
  );
}

export function isValidPostingClock(hour: unknown, minute: unknown): boolean {
  return (
    typeof hour === "number" &&
    Number.isInteger(hour) &&
    hour >= 0 &&
    hour <= 23 &&
    typeof minute === "number" &&
    Number.isInteger(minute) &&
    minute >= 0 &&
    minute <= 59
  );
}

/**
 * Parse an inbound callback. This is deliberately strict: unknown fields are
 * ignored, but a missing task id or an out-of-range clock is rejected before
 * any database write.
 */
export function parsePaperclipDecision(
  body: unknown,
):
  | { ok: true; decision: PaperclipDecision }
  | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Body must be a JSON object." };
  }
  const record = body as Record<string, unknown>;
  const taskId =
    typeof record.taskId === "string" ? record.taskId.trim() : "";
  if (!taskId || taskId.length > 128) {
    return { ok: false, error: "taskId is required." };
  }
  if (!isValidPostingClock(record.hourEat, record.minuteEat)) {
    return {
      ok: false,
      error: "hourEat must be 0-23 and minuteEat must be 0-59.",
    };
  }
  const reason =
    typeof record.reason === "string"
      ? record.reason.replace(/\s+/g, " ").trim().slice(0, PAPERCLIP_MAX_REASON)
      : "";
  return {
    ok: true,
    decision: {
      taskId,
      hourEat: record.hourEat as number,
      minuteEat: record.minuteEat as number,
      reason: reason || "Paperclip selected this slot from the measured performance.",
    },
  };
}

export function buildPaperclipReviewPayload(input: {
  taskId: string;
  dateKey: string;
  now: number;
  store: { id: string; name: string; slug: string; products: string[] };
  measurement: {
    currentHour: number;
    currentMinute: number;
    currentLabel: string;
    samples: number;
    views: number;
    taps: number;
    ctr: number;
    targetCtr: number;
  };
  nativeRecommendation: {
    hourEat: number;
    minuteEat: number;
    label: string;
    reason: string;
  };
  callbackUrl: string;
}): PaperclipReviewPayload {
  return {
    event: "sumagrowth.best_time.review",
    taskId: input.taskId,
    dateKey: input.dateKey,
    createdAt: new Date(input.now).toISOString(),
    store: input.store,
    measurement: input.measurement,
    nativeRecommendation: input.nativeRecommendation,
    callback: {
      method: "POST",
      url: input.callbackUrl,
      taskId: input.taskId,
      auth: "Bearer PAPERCLIP_CALLBACK_SECRET",
    },
    instruction:
      "Review the measured posting slots. Call the callback within 48 hours with taskId, hourEat, minuteEat and a short reason. Use the PAPERCLIP_CALLBACK_SECRET from the routine's environment as the Bearer token. Do not change prices, budgets or customer messages. The native employee already applied a safe fallback, so a late or failed reply must not block posting.",
  };
}
