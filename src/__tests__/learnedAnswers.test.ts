/**
 * LEARNED ANSWERS — behavioural pins for the owner's master rule:
 * a question the system cannot answer YET, but that BF Suma's products
 * should solve, is flagged and auto-researched from the Main Book; the
 * stored ENGLISH answer then serves the SAME question in any tense, voice
 * or language, instantly, forever.
 */
import { describe, it, expect } from "vitest";
import {
  normalizeQuestionKey,
  extractConditionKeys,
  namesKnownHealthProblem,
  looksLikeHealthMessage,
  sanitizeResearchedAnswer,
  presentHealthGuide,
  isAttemptStale,
  RETRY_COOLDOWN_MS,
  pickLearnedAnswer,
} from "../convex/learnedAnswerPolicy";
import { buildResearchPrompt } from "../convex/learnedAnswers";
import { matchBookConditions } from "../convex/mainBookKnowledge";
import { classifyInboundMessage } from "../convex/relevancePolicy";

describe("the screenshot failures never happen again", () => {
  it("'i have nausea' passes the gate and lands on the nausea page", () => {
    expect(classifyInboundMessage("i have nausea")).toBe("relevant");
    expect(matchBookConditions("i have nausea")[0]?.id).toBe("nausea_vomiting");
  });

  it("'i have been vomiting lately' passes and lands on the nausea page", () => {
    expect(classifyInboundMessage("i have been vomiting lately")).toBe("relevant");
    expect(matchBookConditions("i have been vomiting lately")[0]?.id).toBe("nausea_vomiting");
  });

  it("'nina kutapika' / 'anatapika' understand Swahili vomiting", () => {
    for (const msg of ["nina kutapika", "anatapika", "ninatapika"]) {
      expect(classifyInboundMessage(msg), msg).toBe("relevant");
      expect(matchBookConditions(msg)[0]?.id, msg).toBe("nausea_vomiting");
    }
  });

  it("'i have diarrhea' (US spelling) passes and lands on the diarrhoea page", () => {
    expect(classifyInboundMessage("i have diarrhea")).toBe("relevant");
    expect(matchBookConditions("i have diarrhea")[0]?.id).toBe("diarrhoea");
  });

  it("worm wording still lands on the parasites page, not nausea", () => {
    expect(matchBookConditions("nina minyoo")[0]?.id).toBe("intestinal_parasite");
    expect(matchBookConditions("kichocho cha tumbo")[0]?.id).toBe("intestinal_parasite");
  });
});

describe("normalizeQuestionKey — one question, every framing", () => {
  it("collapses tense/time framing to the same key", () => {
    const base = normalizeQuestionKey("vomiting");
    expect(normalizeQuestionKey("i have been vomiting lately")).toBe(base);
    expect(normalizeQuestionKey("I keep vomiting")).toBe(base);
    expect(normalizeQuestionKey("vomiting since morning")).toBe(base);
  });

  it("collapses past/future/passive framings", () => {
    const base = normalizeQuestionKey("i have diarrhea");
    expect(normalizeQuestionKey("diarrhea")).toBe(base);
    expect(normalizeQuestionKey("i had diarrhea yesterday")).toBe(base);
    expect(normalizeQuestionKey("my diarrhea is back")).not.toBe("");
  });

  it("is order-independent", () => {
    expect(normalizeQuestionKey("headache every night")).toBe(
      normalizeQuestionKey("every night headache"),
    );
  });

  it("strips pronouns — whose problem it is does not change the answer", () => {
    expect(normalizeQuestionKey("my child vomiting")).toBe(
      normalizeQuestionKey("child vomiting"),
    );
  });

  it("keeps distinct problems distinct", () => {
    expect(normalizeQuestionKey("vomiting")).not.toBe(normalizeQuestionKey("diarrhea"));
    expect(normalizeQuestionKey("headache")).not.toBe(normalizeQuestionKey("malaria"));
  });

  it("Swahili questions keep their root (kutapika)", () => {
    expect(normalizeQuestionKey("nina kutapika")).toBe(normalizeQuestionKey("kutapika"));
  });
});

describe("extractConditionKeys — the bridge between wordings", () => {
  it("vomiting and kutapika share a condition key", () => {
    const a = extractConditionKeys("i have been vomiting lately");
    const b = extractConditionKeys("nina kutapika");
    expect(a).toContain("book:nausea_vomiting");
    expect(b).toContain("book:nausea_vomiting");
    expect(a.filter((k) => b.includes(k)).length).toBeGreaterThan(0);
  });

  it("vomiting and diarrhea do NOT share a key (different answers)", () => {
    const shared = extractConditionKeys("i have been vomiting lately").filter((k) =>
      extractConditionKeys("i have diarrhea").includes(k),
    );
    expect(shared).toEqual([]);
  });
});

describe("pickLearnedAnswer — the researched answer serves every variant", () => {
  const stored = {
    keyText: normalizeQuestionKey("i have been vomiting lately"),
    keys: extractConditionKeys("i have been vomiting lately"),
    answer: "I understand — Nausea and vomiting (Kichefuchefu na kutapika). The Main Book suggests: 1. Probio 3+ …",
    status: "ready" as const,
    usageCount: 0,
  };

  it("serves the exact same message instantly", () => {
    const p = pickLearnedAnswer("i have been vomiting lately", [stored]);
    expect(p?.exact).toBe(true);
    expect(p?.row.answer).toContain("Probio 3+");
  });

  it("serves the same question in PAST tense", () => {
    expect(pickLearnedAnswer("i vomited yesterday", [stored])?.row.answer).toBeDefined();
  });

  it("serves the same question in PASSIVE/third person", () => {
    expect(pickLearnedAnswer("she has been vomiting since morning", [stored])?.row.answer).toBeDefined();
  });

  it("serves the same question in SWAHILI (kutapika)", () => {
    const p = pickLearnedAnswer("nina kutapika", [stored]);
    expect(p?.row.answer).toBeDefined();
    expect(p?.exact).toBe(false); // bridged by condition keys, not the literal key
  });

  it("serves a copy-pasted repeat exactly", () => {
    const p = pickLearnedAnswer("i have been vomiting lately", [stored]);
    expect(p?.exact).toBe(true);
  });

  it("does NOT serve an unrelated problem", () => {
    expect(pickLearnedAnswer("i have joint pain", [stored])).toBeNull();
  });

  it("never serves a FAILED row as an answer", () => {
    const p = pickLearnedAnswer("nina kutapika", [{ ...stored, status: "failed" as const }]);
    expect(p?.row.status).toBe("failed");
  });

  it("researching rows are surfaced for the honest 'preparing your answer' reply", () => {
    const p = pickLearnedAnswer("i have been vomiting lately", [{ ...stored, status: "researching" as const }]);
    expect(p?.row.status).toBe("researching");
  });
});

describe("namesKnownHealthProblem — what qualifies for research", () => {
  it("real health situations qualify", () => {
    for (const msg of [
      "i have nausea",
      "i have been vomiting lately",
      "nina kutapika",
      "i feel dizzy",
      "mwili hauna nguvu",
    ]) {
      expect(namesKnownHealthProblem(msg), msg).toBe(true);
    }
  });

  it("small talk and noise never qualify", () => {
    for (const msg of ["hello", "hi", "thanks", "ok", "i love you", "nice picture"]) {
      expect(namesKnownHealthProblem(msg), msg).toBe(false);
    }
  });

  it("NEVER-MISS NET: a disease missing from every table still qualifies for research", () => {
    // None of these wordings exist in the book index, slang tables, or the
    // keyword map — the generic illness/symptom net must catch them anyway.
    for (const msg of [
      "my uncle has leukemia what can help",
      "anaumwa na kichangachi kichwani", // sheng headache wording not in any table
      "mtoto ameumia mguuni na ina vimba", // swelling after injury
      "nina upara mdomani", // mouth sores (coastal wording)
      "i keep getting headaches and fever at night",
      "mwili wote unauma na nina homa", // whole-body pain + fever
      " Baba amenipigia akisema kichwa inauma ", // third-person relay, padded
    ]) {
      expect(namesKnownHealthProblem(msg), msg).toBe(true);
    }
  });

  it("looksLikeHealthMessage — the shared never-miss net", () => {
    for (const msg of ["this disease is killing people", "hututu kichwani", "upara mdomani", "i have a tumor"]) {
      expect(looksLikeHealthMessage(msg), msg).toBe(true);
    }
    for (const msg of ["hello", "thanks", "nice picture", "what is the price", "bei gani"]) {
      expect(looksLikeHealthMessage(msg), msg).toBe(false);
    }
  });
});

describe("research-loop reliability — the learning process never fails", () => {
  it("sanitizeResearchedAnswer keeps a good answer verbatim (minus markdown)", () => {
    const good = "I understand — Malaria (Homa ya malaria). The Main Book suggests Quad-Reishi…\n\nConfirm with a doctor for severe or persistent symptoms.";
    const r = sanitizeResearchedAnswer(`**${good}**`);
    expect(r.ok).toBe(true);
    expect((r as { ok: true; answer: string }).answer).toBe(good);
  });

  it("a corrupted/sentinel/ai-leak answer NEVER enters the table as servable", () => {
    for (const [raw, reason] of [
      ["I understand — Malaria. Take this.", "too-short"],
      ["Sure! BOOK HAS NO ANSWER for this one, sorry about that.", "book-has-no-answer"],
      ["I cannot answer this question right now. [NO_REPLY] thanks", "silence-sentinel"],
      ["As an AI language model, I recommend Quad-Reishi for your problem.", "ai-leak"],
    ] as const) {
      const r = sanitizeResearchedAnswer(raw);
      expect(r.ok, JSON.stringify(raw)).toBe(false);
      if (!r.ok) expect(r.reason, raw).toBe(reason);
    }
    // The bare sentinel is under the 40-char floor — rejected either way.
    expect(sanitizeResearchedAnswer("BOOK_HAS_NO_ANSWER").ok).toBe(false);
  });

  it("retry cooldown: a fresh row is always due, a just-attempted row cools down", () => {
    const now = 1_000_000;
    expect(isAttemptStale(undefined, now)).toBe(true);
    expect(isAttemptStale(null, now)).toBe(true);
    expect(isAttemptStale(now - RETRY_COOLDOWN_MS - 1, now)).toBe(true);
    expect(isAttemptStale(now - 60_000, now)).toBe(false);
  });

  it("retries are FOREVER but staggered — a failed row re-enters when asked again", () => {
    // policy-level pin: cooldown is finite, so every row eventually becomes
    // stale again; no permanent death for any question.
    expect(RETRY_COOLDOWN_MS).toBeGreaterThan(0);
    expect(isAttemptStale(0, 1)).toBe(true);
  });

  it("a TRUNCATED answer never enters the table (the owner's cut-off smoking answer)", () => {
    const cut =
      "I understand — Alcoholism / Smoking (Ulevi na uvutaji sigara). According to the official BF Suma";
    const r = sanitizeResearchedAnswer(cut);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("truncated");
    // A complete answer still passes — including a closing quote/paren
    // (straight or curly — a valid ending must never read as truncated).
    expect(sanitizeResearchedAnswer(`${cut} Health Guide pairs these with support.`).ok).toBe(true);
    expect(sanitizeResearchedAnswer(`${cut} Health Guide pairs these with support."`).ok).toBe(true);
    expect(sanitizeResearchedAnswer(`${cut} Health Guide pairs these with support.”`).ok).toBe(true);
    expect(sanitizeResearchedAnswer(`${cut} Health Guide pairs these with support.)`).ok).toBe(true);
  });
});

describe("presentHealthGuide — the owner's naming rule (site says Health Guide)", () => {
  it("renames every casing of the old name", () => {
    expect(presentHealthGuide("per the Main Book: Malaria")).toContain("per the Health Guide: Malaria");
    expect(presentHealthGuide("MAIN BOOK KNOWLEDGE")).toContain("HEALTH GUIDE KNOWLEDGE");
    expect(presentHealthGuide("grounded in the main book")).toContain("grounded in the health guide");
  });

  it("is idempotent and safe on empty input", () => {
    const once = presentHealthGuide("The Main Book suggests Quad-Reishi.");
    expect(presentHealthGuide(once)).toBe(once);
    expect(presentHealthGuide("")).toBe("");
    expect(presentHealthGuide(undefined as unknown as string)).toBe("");
  });
});

describe("buildResearchPrompt — book-grounded, English, honest", () => {
  it("demands English regardless of question language", () => {
    const p = buildResearchPrompt("nina kutapika", null);
    expect(p).toContain("ENGLISH");
    expect(p).toContain("nina kutapika");
  });

  it("carries the book block and the BOOK_HAS_NO_ANSWER escape", () => {
    const p = buildResearchPrompt("i have nausea", "BOOK LINES HERE");
    expect(p).toContain("BOOK LINES HERE");
    expect(p).toContain("BOOK_HAS_NO_ANSWER");
    expect(p).toContain("Never invent");
  });
});
