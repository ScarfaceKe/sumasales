/**
 * ONE MESSAGE PER NUMBER PER WINDOW (owner's rule, 21 Oct 2026).
 *
 * The owner's report: distributors got TWO or THREE identical "good morning"
 * WhatsApps, and the Monday report arrived as more than one message saying the
 * same thing. These tests pin the three layers that make that impossible:
 *
 *   1. the pure key policy — one key per number, per WhatsApp window
 *      (morning / 3-hour interval / goodnight / Monday);
 *   2. the router + bridge — the key travels with the send, and a key the
 *      bridge has already DELIVERED is answered as a duplicate instead of
 *      being delivered a second time;
 *   3. Monday — the escalation questions ride inside the weekly report, so a
 *      distributor gets ONE Monday message, not two.
 *
 * The root cause they close: the bridge sends one message at a time with a
 * 3–9s gap and only answers when its message is out, so a digest fan-out
 * outlived the old 12s HTTP timeout; the retry ladder then re-sent the very
 * same body and the bridge (whose dedupe only looked at jobs still waiting)
 * delivered the copy.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  nairobiDayKey,
  nairobiHourKey,
  nairobiWeekKey,
  normalizeWaDigits,
  outboundFamily,
  outboundIdempotencyKey,
  outboundSlot,
} from "../convex/waOutboxPolicy";

const convex = (file: string) => readFileSync(resolve(__dirname, "../convex", file), "utf8");
const read = (...parts: string[]) =>
  readFileSync(resolve(__dirname, "..", "..", ...parts), "utf8");

/**
 * A Nairobi wall-clock moment in October 2026 → the UTC instant it is.
 * Nairobi is UTC+3 year-round, and Date.UTC rolls a negative hour back a day,
 * so 06:00 Nairobi = 03:00 UTC on the same date.
 */
const atNairobi = (day: number, hour: number, minute = 0) =>
  Date.UTC(2026, 9, day, hour - 3, minute);

describe("the number is normalised exactly like the bridge normalises it", () => {
  it("local, international and bare Kenyan formats collapse to one identity", () => {
    expect(normalizeWaDigits("0712 345 678")).toBe("254712345678");
    expect(normalizeWaDigits("+254 712 345 678")).toBe("254712345678");
    expect(normalizeWaDigits("712345678")).toBe("254712345678");
  });

  it("junk is junk — it never becomes a key", () => {
    expect(normalizeWaDigits("")).toBe("");
    expect(outboundIdempotencyKey("", "digest")).toBeUndefined();
  });
});

describe("one message per number per WhatsApp window", () => {
  const morning = atNairobi(21, 6, 10); // 06:10 Nairobi — the good morning
  const nine = atNairobi(21, 9, 10); // 09:10 — the 3-hour report
  const noon = atNairobi(21, 12, 10);
  const night = atNairobi(21, 21, 10); // 21:10 — the goodnight

  it("the morning, each 3-hour interval and the goodnight are DIFFERENT slots", () => {
    const slots = [morning, nine, noon, night].map((t) => outboundSlot("digest", t));
    expect(new Set(slots).size).toBe(4);
  });

  it("every retry inside the same window reuses the SAME key", () => {
    // 06:10, 06:20 and 06:50 Nairobi are one window, one message.
    const a = outboundIdempotencyKey("+254712345678", "digest", atNairobi(21, 6, 10));
    const b = outboundIdempotencyKey("254712345678", "digest", atNairobi(21, 6, 20));
    const c = outboundIdempotencyKey("0712345678", "digest", atNairobi(21, 6, 50));
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(a).toBe("254712345678:digest:2026-10-21T06");
  });

  it("the closing digest is the goodnight, and it is its own slot", () => {
    expect(outboundIdempotencyKey("254712345678", "closing_digest", night)).toBe(
      "254712345678:digest:2026-10-21T21",
    );
    // Same family as the interval reports, different hour → different key.
    expect(outboundIdempotencyKey("254712345678", "digest", night)).not.toBe(
      outboundIdempotencyKey("254712345678", "digest", noon),
    );
  });

  it("two distributors are two different keys — one number never eats another's", () => {
    const a = outboundIdempotencyKey("+254712345678", "digest", morning);
    const b = outboundIdempotencyKey("+254700000001", "digest", morning);
    expect(a).not.toBe(b);
  });

  it("tomorrow's good morning is a NEW message, not a blocked one", () => {
    const today = outboundIdempotencyKey("254712345678", "digest", morning);
    const tomorrow = outboundIdempotencyKey("254712345678", "digest", atNairobi(22, 6, 10));
    expect(tomorrow).not.toBe(today);
    expect(nairobiDayKey(atNairobi(22, 6, 10))).toBe("2026-10-22");
    expect(nairobiHourKey(morning)).toBe("06");
  });
});

describe("one Monday report, never two", () => {
  // Monday 19 Oct 2026, 08:00 and 11:00 Nairobi.
  const weeklySend = atNairobi(19, 8, 0);
  const escalationSend = atNairobi(19, 11, 0);

  it("every Monday path shares ONE slot per number", () => {
    const key = outboundIdempotencyKey("254712345678", "weekly_report", weeklySend);
    expect(outboundIdempotencyKey("254712345678", "monday_report", escalationSend)).toBe(key);
    expect(outboundIdempotencyKey("254712345678", "upgrade_pitch", weeklySend)).toBe(key);
    expect(outboundIdempotencyKey("254712345678", "trial_weekly_report", weeklySend)).toBe(key);
  });

  it("the Monday slot lasts the whole week, so a re-run cannot send a second report", () => {
    const monday = outboundIdempotencyKey("254712345678", "weekly_report", weeklySend);
    const thursday = outboundIdempotencyKey(
      "254712345678",
      "weekly_report",
      atNairobi(22, 8, 0),
    );
    expect(thursday).toBe(monday);
    expect(monday).toContain(`:w${nairobiWeekKey(weeklySend)}`);
    // …but next Monday is next Monday.
    expect(
      outboundIdempotencyKey("254712345678", "weekly_report", atNairobi(26, 8, 0)),
    ).not.toBe(monday);
  });

  it("the weekly report carries the questions the separate Monday message used to", () => {
    const src = convex("smartRecommendations.ts");
    expect(src).toContain("QUESTIONS I COULD NOT ANSWER");
    // Folded into the numbered sections of the paid report…
    const sections = src.slice(src.indexOf("const reportSections"));
    expect(sections).toContain("openQuestions.count > 0");
    // …and named in the trial report's evidence block.
    expect(src).toContain("Questions I could not answer:");
    // The separate Monday message shares the monday slot instead of adding one.
    const esc = convex("escalations.ts");
    expect(esc).toContain('kind: "monday_report"');
  });

  it("the escalation cron still exists and still routes through the router", () => {
    const esc = convex("escalations.ts");
    expect(esc).toContain("internal.waRouter.sendWhatsApp");
    expect(esc).toContain("isDigest: true");
    expect(convex("crons.ts")).toContain('"escalations-monday-report"');
  });
});

describe("non-digest notices collapse to one per day (and keep distinct ones)", () => {
  const morning = atNairobi(21, 6, 5);
  const laterSameDay = atNairobi(21, 15, 40);

  it("a notice scheduled twice on one day lands once", () => {
    expect(
      outboundIdempotencyKey("254712345678", "expiry_warning", morning),
    ).toBe(outboundIdempotencyKey("254712345678", "expiry_warning", laterSameDay));
  });

  it("a tag keeps genuinely different alerts of the same kind distinct", () => {
    const one = outboundIdempotencyKey("254712345678", "restock_alert", morning, "rec-a");
    const two = outboundIdempotencyKey("254712345678", "restock_alert", morning, "rec-b");
    expect(one).not.toBe(two);
    // …while the SAME alert repeated is still one message.
    expect(outboundIdempotencyKey("254712345678", "restock_alert", laterSameDay, "rec-a")).toBe(
      one,
    );
  });

  it("the families are explicit, not accidental", () => {
    expect(outboundFamily("digest")).toBe("digest");
    expect(outboundFamily("closing_digest")).toBe("digest");
    expect(outboundFamily("weekly_report")).toBe("monday");
    expect(outboundFamily("monday_report")).toBe("monday");
    expect(outboundFamily("restock_alert")).toBe("daily");
  });
});

describe("the router hands the key to the bridge and believes its duplicate verdict", () => {
  const router = convex("waRouter.ts");

  it("computes the window key and forwards it with the send", () => {
    expect(router).toContain("outboundIdempotencyKey");
    expect(router).toContain("...(idempotencyKey ? { idempotencyKey } : {})");
    expect(router).toContain("kind: v.optional(v.string())");
    expect(router).toContain("dedupeTag: v.optional(v.string())");
  });

  it("a deduped answer is a DELIVERED message, not a failure", () => {
    expect(router).toContain("duplicate: data.deduped === true");
    expect(router).toContain("ok: true, via: \"baileys\"");
  });

  it("a message still waiting on the bridge is honest — it is NOT claimed as sent", () => {
    expect(router).toContain("res.status === 409");
    expect(router).toContain("duplicate already queued on the bridge");
  });

  it("the bridge timeout tolerates a queue, so a healthy send is not reported failed", () => {
    // 12s could not cover a fan-out behind 3–9s gaps; that timeout WAS the
    // duplicate factory.
    expect(router).toContain("const BRIDGE_TIMEOUT_MS = 45_000;");
  });

  it("a quiet-hours deferral keeps the KIND (so tomorrow's key is tomorrow's)", () => {
    const deferBlock = router.slice(
      router.indexOf("const gate = deferIfQuietHours(Date.now())"),
      router.indexOf("const idempotencyKey ="),
    );
    expect(deferBlock).toContain("kind: args.kind");
    expect(deferBlock).not.toContain("idempotencyKey");
  });
});

describe("the bridge remembers what it DELIVERED (survives a restart)", () => {
  const bridge = read("worker", "whatsapp-bridge.mjs");

  it("keeps a durable, bounded ledger next to the session", () => {
    expect(bridge).toContain("sent-keys.json");
    expect(bridge).toContain("SENT_KEY_TTL_MS");
    expect(bridge).toContain("SENT_KEYS_MAX");
    expect(bridge).toContain("function loadSentKeys()");
  });

  it("records the key only after the message is on the wire", () => {
    const drainAt = bridge.indexOf("await sock.sendMessage(job.jid");
    const rememberAt = bridge.indexOf("rememberSentKey(job.key)");
    expect(drainAt).toBeGreaterThan(-1);
    expect(rememberAt).toBeGreaterThan(drainAt);
  });

  it("refuses a delivered key and never enqueues it again", () => {
    const sendAt = bridge.indexOf('app.post("/send"');
    const block = bridge.slice(sendAt, bridge.indexOf('app.post("/send-batch"'));
    expect(block).toContain("keyAlreadySent(key)");
    expect(block).toContain("ok: true, deduped: true");
    expect(block).toContain("409");
    // The queue stores the key, so a pending duplicate is detectable too.
    expect(block).toContain("queue.push({ jid, text, key, resolve })");
  });

  it("the batch endpoint applies the same two guards", () => {
    const batchAt = bridge.indexOf('app.post("/send-batch"');
    const batch = bridge.slice(batchAt, bridge.indexOf('app.post("/check"'));
    expect(batch).toContain("normalizeKey(m.idempotencyKey)");
    expect(batch).toContain("keyAlreadySent(key)");
    expect(batch).toContain("duplicate already queued");
  });
});

describe("the window key is fixed when the message is BUILT", () => {
  const miniAi = convex("miniAi.ts");
  const dispatch = convex("digestDispatch.ts");
  const leads = convex("leads.ts");

  it("sendForAgent derives the key once and hands it to the dispatch", () => {
    expect(miniAi).toContain("outboundIdempotencyKey(");
    expect(miniAi).toContain("idempotencyKey,");
  });

  it("every digest retry reuses that key — the retry cannot become a second message", () => {
    expect(dispatch).toContain("idempotencyKey: v.optional(v.string())");
    expect(dispatch).toContain("idempotencyKey: args.idempotencyKey");
    // A duplicate is committed exactly like a first success (the message IS
    // on the phone) and never triggers another send.
    expect(dispatch).toContain("duplicate: res.duplicate === true");
  });

  it("still exactly ONE digest send per distributor per window", () => {
    expect((leads.match(/internal\.miniAi\.sendForAgent/g) ?? []).length).toBe(1);
    expect(leads.match(/internal\.waRouter\.sendWhatsApp/g) ?? []).toHaveLength(0);
  });
});
