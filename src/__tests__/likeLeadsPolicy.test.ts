import { describe, expect, it } from "vitest";
import {
  buildLikerIntroDm,
  buildLikerFollowupDm,
  classifyLikerReply,
  asksForOurNumber,
  isFollowupEligible,
  isLikerRefusal,
  isQuietHoursNairobi,
  FOLLOWUP_AFTER_HOURS,
  LIKE_DM_PER_DAY_HOURS,
  LIKE_REPLY_RULES,
  LIKER_DMS_PER_SWEEP,
  LIKE_LEAD_DEDUPE_DAYS,
} from "../convex/likeLeadsPolicy";

/**
 * The owner's rules for the premium-only Like-to-Customer engine. The AI
 * writes the words; these tests pin the OUTCOMES so the rules can never be
 * talked out of:
 *
 *  1. The intro DM carries the like, the product, the WhatsApp link, the
 *     online store link, and the open door.
 *  2. Unknown info → no guessing → flag + ship ("please let me confirm").
 *  3. A refusal to share the number (or "I'll call you instead") is RESPECTED
 *     and never asked again.
 *  4. If THEY ask for OUR number → the smart flip, never the number.
 */

describe("buildLikerIntroDm", () => {
  it("uses the owner's message structure: like, product, WhatsApp link, store link, open door", () => {
    const dm = buildLikerIntroDm({
      likerName: "Amina Hassan",
      productName: "BF Suma Omega 3",
      waLink: "https://wa.me/254711223344",
      storeUrl: "https://sumasales.co.ke/store/amina",
    });
    expect(dm).toContain("liked a post I made on BF Suma Omega 3");
    expect(dm).toContain("how you'd like us to proceed");
    expect(dm).toContain("https://wa.me/254711223344");
    expect(dm).toContain("https://sumasales.co.ke/store/amina");
    expect(dm).toContain("reach us any time");
  });

  it("greets the liker by first name", () => {
    const dm = buildLikerIntroDm({
      likerName: "Amina Hassan",
      productName: null,
      waLink: "https://wa.me/254711223344",
      storeUrl: null,
    });
    expect(dm).toContain("Hi Amina");
  });

  it("falls back to 'our product' and asks them to reply when there is no number", () => {
    const dm = buildLikerIntroDm({
      likerName: "Test",
      productName: null,
      waLink: "",
      storeUrl: null,
    });
    expect(dm).toContain("our product");
    // No number → NO dead "https://wa.me/" tap; the DM asks them to reply.
    expect(dm).not.toContain("wa.me");
    expect(dm).toContain("Reply here with your number");
    expect(dm).not.toContain("order online");
  });

  it("signs off with the distributor name when provided", () => {
    const dm = buildLikerIntroDm({
      likerName: "Test",
      productName: "Product",
      waLink: "https://wa.me/254700000000",
      storeUrl: null,
      distributorName: "Amina",
    });
    expect(dm).toContain("— Amina");
  });

  it("caps the DM at 640 characters", () => {
    const dm = buildLikerIntroDm({
      likerName: "x".repeat(300),
      productName: "y".repeat(600),
      waLink: "https://wa.me/254700000000",
      storeUrl: "https://example.com/store/very-long-slug",
    });
    expect(dm.length).toBeLessThanOrEqual(640);
  });
});

describe("classifyLikerReply — phone privacy rules", () => {
  it("flags unknown info: AI must say 'let me confirm' and ship to distributor", () => {
    // Empty/whitespace reply → nothing to answer → confirm_flag path.
    const empty = classifyLikerReply("", { alreadyRefused: false });
    expect(empty.decision).toBe("confirm_flag");
  });

  it("a normal question continues the chat for the AI to answer", () => {
    const q = classifyLikerReply("how much is it and how do i take it?", {
      alreadyRefused: false,
    });
    expect(q.decision).toBe("capture_phone");
  });

  it("respects 'I can't give my number' — declined, never asked again", () => {
    const r = classifyLikerReply("sorry I can't give my number", {
      alreadyRefused: false,
    });
    expect(r.decision).toBe("declined");
  });

  it("respects 'I will call you instead' — declined, respected", () => {
    const r = classifyLikerReply("no need, I will call you instead", {
      alreadyRefused: false,
    });
    expect(r.decision).toBe("declined");
  });

  it("respects Sheng/Swahili refusals (sitoa number)", () => {
    const r = classifyLikerReply("siezi kupa number", { alreadyRefused: false });
    expect(r.decision).toBe("declined");
  });

  it("marks the refusal so it is never asked again", () => {
    const r = classifyLikerReply("cant give my number", { alreadyRefused: false });
    expect(r.decision).toBe("declined");
    // With alreadyRefused the result must stay declined (never flip again).
    const again = classifyLikerReply("cant give my number", { alreadyRefused: true });
    expect(again.decision).toBe("declined");
  });
});

describe("classifyLikerReply — the smart flip", () => {
  it("asks for OUR number → flip: ask for THEIRS, never give ours", () => {
    const r = classifyLikerReply("what's your number, I'd rather call", {
      alreadyRefused: false,
    });
    expect(r.smartFlip).toBe(true);
    expect(r.decision).toBe("capture_phone");
  });

  it("detects the flip in Sheng (namba yako)", () => {
    expect(asksForOurNumber("nipee namba yako tafadhali")).toBe(true);
    expect(asksForOurNumber("nipigie simu")).toBe(true);
  });

  it("does not flip on unrelated number talk", () => {
    expect(asksForOurNumber("my number is 0712 345 678")).toBe(false);
  });

  it("once refused, the flip never fires again — their number is never asked again", () => {
    const r = classifyLikerReply("your number please", { alreadyRefused: true });
    expect(r.smartFlip).toBe(false);
    // The chat itself can continue (they reached out), but the engine's prompt
    // forbids asking for THEIR number again — the refusal is respected.
    expect(r.decision).toBe("capture_phone");
  });

  it("'I can't share my number, I'll call you instead' is respected (declined)", () => {
    const r = classifyLikerReply("I can't share my number, can I call you?", {
      alreadyRefused: false,
    });
    expect(r.decision).toBe("declined");
  });
});

describe("refusal + repel layering", () => {
  it("a firm 'stop messaging me' is declined via the repel layer", () => {
    const r = classifyLikerReply("stop messaging me", { alreadyRefused: false });
    expect(r.decision).toBe("declined");
  });

  it("isLikerRefusal does not swallow ordinary conversation", () => {
    expect(isLikerRefusal("how does it work?")).toBe(false);
    expect(isLikerRefusal("price?")).toBe(false);
  });
});

describe("engine guardrails (constants)", () => {
  it("intro DMs are capped at a human cadence, never a burst", () => {
    expect(LIKER_DMS_PER_SWEEP).toBe(2);
  });

  it("one intro DM per liker per product per dedupe window", () => {
    expect(LIKE_LEAD_DEDUPE_DAYS).toBe(30);
  });

  it("the AI prompt carries the no-guessing rule", () => {
    expect(LIKE_REPLY_RULES).toContain("let me confirm");
    expect(LIKE_REPLY_RULES).toContain("NEVER guess");
  });

  it("the AI prompt carries the smart-flip rule", () => {
    expect(LIKE_REPLY_RULES).toContain("Smart flip");
  });
});

describe("quiet hours", () => {
  it("never pages the distributor at night (21:00–06:00 Nairobi)", () => {
    // 22:00 Nairobi = 19:00 UTC
    expect(isQuietHoursNairobi(Date.UTC(2026, 8, 19, 19, 0, 0))).toBe(true);
    // 03:00 Nairobi = 00:00 UTC
    expect(isQuietHoursNairobi(Date.UTC(2026, 8, 19, 0, 0, 0))).toBe(true);
  });

  it("pages during the day (06:00–21:00 Nairobi)", () => {
    // 10:00 Nairobi = 07:00 UTC
    expect(isQuietHoursNairobi(Date.UTC(2026, 8, 19, 7, 0, 0))).toBe(false);
    // 20:59 Nairobi = 17:59 UTC
    expect(isQuietHoursNairobi(Date.UTC(2026, 8, 19, 17, 59, 0))).toBe(false);
  });
});

describe("the ONE follow-up (owner's rule)", () => {
  it("fires only after a FULL day of silence past the intro", () => {
    const now = Date.now();
    // 23h59m after the intro → too soon: the day-1 budget is spent.
    expect(
      isFollowupEligible({ status: "dmed", dmedAt: now - (FOLLOWUP_AFTER_HOURS * 3600 * 1000 - 60_000) }, now),
    ).toBe(false);
    // 24h exactly → the day-2 nudge is due.
    expect(isFollowupEligible({ status: "dmed", dmedAt: now - FOLLOWUP_AFTER_HOURS * 3600 * 1000 }, now)).toBe(true);
    expect(LIKE_DM_PER_DAY_HOURS).toBe(24);
  });

  it("never fires for a lead that already replied (status left 'dmed')", () => {
    const now = Date.now();
    expect(isFollowupEligible({ status: "replied", dmedAt: now - 3 * 24 * 3600 * 1000 }, now)).toBe(false);
    expect(isFollowupEligible({ status: "converted", dmedAt: now - 3 * 24 * 3600 * 1000 }, now)).toBe(false);
    expect(isFollowupEligible({ status: "flagged", dmedAt: now - 3 * 24 * 3600 * 1000 }, now)).toBe(false);
  });

  it("never fires for a refusal — honored forever", () => {
    const now = Date.now();
    expect(
      isFollowupEligible({ status: "dmed", dmedAt: now - 2 * 24 * 3600 * 1000, whatsappRefused: true }, now),
    ).toBe(false);
  });

  it("requires an intro to have actually gone out", () => {
    const now = Date.now();
    expect(isFollowupEligible({ status: "pending" }, now)).toBe(false);
    expect(isFollowupEligible({ status: "dmed" }, now)).toBe(false); // no dm time
    expect(isFollowupEligible(null, now)).toBe(false);
  });

  it("the follow-up copy is human, one-per-product energy: product, WhatsApp, no pressure, no robot", () => {
    const dm = buildLikerFollowupDm({
      likerName: "Amina Hassan",
      productName: "BF Suma Omega 3",
      waLink: "https://wa.me/254711223344",
      distributorName: "Amina",
    });
    expect(dm).toContain("Amina Hassan".split(" ")[0]);
    expect(dm).toContain("BF Suma Omega 3");
    expect(dm).toContain("https://wa.me/254711223344");
    // No guilt-trip, no "just reminding", no template robot speak.
    expect(dm.toLowerCase()).not.toContain("just following up");
    expect(dm.toLowerCase()).not.toContain("as an ai");
    expect(dm.length).toBeLessThanOrEqual(640);
  });

  it("survives missing names, products and links — never a dead one", () => {
    const dm = buildLikerFollowupDm({ likerName: "", productName: null, waLink: "" });
    expect(dm).toContain("there");
    expect(dm).toContain("that product");
    // No number → invite a reply instead of shipping "https://wa.me/".
    expect(dm).not.toContain("wa.me");
    expect(dm).toContain("reply here");
  });
});

describe("MATCH THEIR ENERGY — the reply-brain rule (owner's rule)", () => {
  it("pins mirroring into LIKE_REPLY_RULES so the AI can never drop it", () => {
    expect(LIKE_REPLY_RULES).toContain("MATCH THEIR ENERGY");
    // Mirroring tone AND length, never automated filler.
    expect(LIKE_REPLY_RULES.toLowerCase()).toContain("mirror their tone");
    expect(LIKE_REPLY_RULES.toLowerCase()).toContain("never sound automated");
  });
});
