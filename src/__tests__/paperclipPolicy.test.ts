import { describe, expect, it } from "vitest";
import {
  PAPERCLIP_ENV,
  PAPERCLIP_TASK_TTL_MS,
  buildPaperclipReviewPayload,
  isPaperclipConfigured,
  isValidPostingClock,
  paperclipCallbackUrl,
  parsePaperclipDecision,
} from "../convex/paperclipPolicy";

const configuredEnv = {
  [PAPERCLIP_ENV.webhookUrl]: "https://paperclip.example/api/routine-triggers/public/abc/fire",
  [PAPERCLIP_ENV.webhookSecret]: "webhook-secret",
  [PAPERCLIP_ENV.callbackSecret]: "callback-secret",
  CONVEX_SITE_URL: "https://calculating-caiman-257.convex.site/",
};

describe("Paperclip bridge policy", () => {
  it("builds a normalized callback URL and rejects missing sites", () => {
    expect(paperclipCallbackUrl("https://example.convex.site/")).toBe(
      "https://example.convex.site/paperclip/best-time/decision",
    );
    expect(paperclipCallbackUrl("http://localhost:3210")).toBe(
      "http://localhost:3210/paperclip/best-time/decision",
    );
    expect(paperclipCallbackUrl(undefined)).toBeNull();
    expect(paperclipCallbackUrl("not-a-url")).toBeNull();
  });

  it("requires the webhook, both secrets and a callback site", () => {
    expect(isPaperclipConfigured(configuredEnv)).toBe(true);
    expect(isPaperclipConfigured({})).toBe(false);
    expect(
      isPaperclipConfigured({ ...configuredEnv, [PAPERCLIP_ENV.callbackSecret]: "" }),
    ).toBe(false);
    expect(
      isPaperclipConfigured({ ...configuredEnv, CONVEX_SITE_URL: "" }),
    ).toBe(false);
  });

  it("accepts only real 24-hour clock values", () => {
    expect(isValidPostingClock(0, 0)).toBe(true);
    expect(isValidPostingClock(23, 59)).toBe(true);
    expect(isValidPostingClock(24, 0)).toBe(false);
    expect(isValidPostingClock(12, 60)).toBe(false);
    expect(isValidPostingClock(12.5, 0)).toBe(false);
    expect(isValidPostingClock("12", 0)).toBe(false);
  });

  it("parses a bounded decision and supplies a safe reason", () => {
    const parsed = parsePaperclipDecision({
      taskId: "task-1",
      hourEat: 20,
      minuteEat: 30,
      reason: "  Evening   buyers click more. ",
    });
    expect(parsed).toEqual({
      ok: true,
      decision: {
        taskId: "task-1",
        hourEat: 20,
        minuteEat: 30,
        reason: "Evening buyers click more.",
      },
    });

    const withoutReason = parsePaperclipDecision({
      taskId: "task-2",
      hourEat: 7,
      minuteEat: 30,
    });
    expect(withoutReason.ok).toBe(true);
    if (withoutReason.ok) {
      expect(withoutReason.decision.reason).toMatch(/selected this slot/i);
    }
  });

  it("rejects malformed calls instead of applying a partial clock", () => {
    expect(parsePaperclipDecision(null).ok).toBe(false);
    expect(parsePaperclipDecision([]).ok).toBe(false);
    expect(parsePaperclipDecision({ hourEat: 19, minuteEat: 0 }).ok).toBe(false);
    expect(parsePaperclipDecision({ taskId: "t", hourEat: 25, minuteEat: 0 }).ok).toBe(false);
    expect(parsePaperclipDecision({ taskId: "t", hourEat: 19, minuteEat: -1 }).ok).toBe(false);
  });

  it("does not leak either secret into the review payload", () => {
    const payload = buildPaperclipReviewPayload({
      taskId: "task-1",
      dateKey: "2026-11-03",
      now: Date.UTC(2026, 10, 3, 4, 30),
      store: {
        id: "store-1",
        name: "Tom's Store",
        slug: "tomdaktari",
        products: ["GymEffect"],
      },
      measurement: {
        currentHour: 19,
        currentMinute: 0,
        currentLabel: "19:00 EAT",
        samples: 2,
        views: 47,
        taps: 0,
        ctr: 0,
        targetCtr: 2.5,
      },
      nativeRecommendation: {
        hourEat: 19,
        minuteEat: 0,
        label: "19:00 EAT",
        reason: "Keep learning.",
      },
      callbackUrl: "https://example.convex.site/paperclip/best-time/decision",
    });

    const text = JSON.stringify(payload);
    expect(text).not.toContain(configuredEnv[PAPERCLIP_ENV.webhookSecret]);
    expect(text).not.toContain(configuredEnv[PAPERCLIP_ENV.callbackSecret]);
    expect(text).not.toContain("webhook-secret");
    expect(text).not.toContain("callback-secret");
    expect(payload.callback.auth).toBe("Bearer PAPERCLIP_CALLBACK_SECRET");
    expect(payload.callback.taskId).toBe("task-1");
    expect(payload.instruction).toMatch(/48 hours/i);
    expect(PAPERCLIP_TASK_TTL_MS).toBe(48 * 60 * 60 * 1000);
  });
});
