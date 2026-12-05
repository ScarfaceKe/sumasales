/**
 * REAL-TIME BOOK SEARCH — pins for the owner's rule that a question the
 * engine does not know is searched in the Main Book IMMEDIATELY and the
 * answer rendered in the SAME reply — never a "we'll get back to you" as
 * the primary experience.
 *
 * The research step itself (researchFromBook) is a Convex action doing a
 * live model call, so these are source-level pins (the established pattern
 * in this repo for provider-calling code: see megapayFlow.test.ts and
 * paymentIntegrity.test.ts) plus behavioural pins on the pure pieces.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildResearchPrompt } from "../convex/learnedAnswers";
import {
  namesKnownHealthProblem,
  sanitizeResearchedAnswer,
} from "../convex/learnedAnswerPolicy";

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");
const learnedAnswers = read("../convex/learnedAnswers.ts");
const ai = read("../convex/ai.ts");
const messengerBot = read("../convex/messengerBot.ts");

describe("researchFromBook — the inline research step exists and is reusable", () => {
  it("the engine/field/DM lanes call a single reusable research action", () => {
    expect(learnedAnswers).toContain("export const researchFromBook = internalAction(");
    expect(learnedAnswers).toContain("export type InlineResearchResult =");
  });

  it("researchFromBook retrieves BOTH book layers before asking the model", () => {
    const block = learnedAnswers.slice(
      learnedAnswers.indexOf("export const researchFromBook"),
      learnedAnswers.indexOf("export const researchOne"),
    );
    expect(block).toContain("retrieveBookContext");
    expect(block).toContain("getMainBookKnowledgeBlock");
    expect(block).toContain("sanitizeResearchedAnswer");
  });

  it("researchFromBook stamps the attempt BEFORE the model call (cooldown)", () => {
    const block = learnedAnswers.slice(
      learnedAnswers.indexOf("export const researchFromBook"),
      learnedAnswers.indexOf("export const researchOne"),
    );
    const stamp = block.indexOf("_markResearchAttempt");
    const model = block.indexOf("GoogleGenerativeAI");
    expect(stamp).toBeGreaterThan(-1);
    expect(model).toBeGreaterThan(stamp);
  });

  it("the background researcher delegates to the same core (one code path)", () => {
    const block = learnedAnswers.slice(learnedAnswers.indexOf("export const researchOne"));
    expect(block).toContain("internal.learnedAnswers.researchFromBook");
    // only "unusable" marks failed — transient errors keep the row researching
    expect(block).toContain('outcome.reason === "unusable"');
    expect(block).toContain("_storeResearchedAnswer");
  });

  it("a TRUNCATED generation is its own reason — retryable, never the permanent 'unusable' verdict", () => {
    const block = learnedAnswers.slice(
      learnedAnswers.indexOf("export const researchFromBook"),
      learnedAnswers.indexOf("export const researchOne"),
    );
    // The sanitiser's "truncated" verdict is surfaced so researchOne keeps
    // the row "researching" (sweeps retry) instead of stamping failed.
    expect(block).toContain('clean.reason === "truncated" ? "truncated" : "unusable"');
    expect(learnedAnswers).toContain('"unusable" | "truncated" | "budget" | "no-key" | "error"');
  });
});

describe("ensureLearnedAnswer returns the rowId so callers can research inline", () => {
  it("flagged and researching results carry rowId", () => {
    expect(learnedAnswers).toContain('{ kind: "flagged", rowId: existing._id }');
    expect(learnedAnswers).toContain('{ kind: "researching", rowId: existing._id }');
    expect(learnedAnswers).toContain('{ kind: "flagged", rowId }');
  });
});

describe("the engine answers unknown questions in the SAME reply", () => {
  it("the paid engine runs the inline research before any deferral line", () => {
    expect(ai).toContain("internal.learnedAnswers.researchFromBook");
    expect(ai).toContain("REAL-TIME SEARCH");
    // The deferral text still exists (fallback), but the inline call is
    // attempted first in the same code path.
    const engineBlock = ai.slice(
      ai.indexOf("LEARNED ANSWERS (owner's master rule, REAL-TIME)"),
      ai.indexOf("return geminiText.trim()"),
    );
    expect(engineBlock).toContain("researchFromBook");
    expect(engineBlock).toContain("Let me confirm the right guidance from our Health Guide");
  });

  it("the field auto-reply lane researches inline too", () => {
    const fieldBlock = ai.slice(ai.indexOf("LEARNED ANSWERS (owner's master rule, field side)"));
    expect(fieldBlock).toContain("researchFromBook");
    expect(fieldBlock).toContain("outcome.answer");
  });

  it("the Messenger DM lane researches inline too", () => {
    expect(messengerBot).toContain("internal.learnedAnswers.researchFromBook");
  });

  it("the old deferral message is never the primary path (inline call precedes it)", () => {
    // Each lane keeps its own deferral wording; in BOTH the inline research
    // call appears in the source BEFORE the fallback line.
    const lanes: Array<[string, string]> = [
      [ai, "I'll get back with the precise answer"],
      [messengerBot, "I'll come back to you with the precise answer"],
    ];
    for (const [lane, deferText] of lanes) {
      const inline = lane.indexOf("researchFromBook");
      const defer = lane.indexOf(deferText);
      expect(inline).toBeGreaterThan(-1);
      expect(defer).toBeGreaterThan(inline);
    }
  });
});

describe("the real-time answer keeps every safety guard", () => {
  it("BOOK_HAS_NO_ANSWER never reaches a customer", () => {
    expect(sanitizeResearchedAnswer("BOOK_HAS_NO_ANSWER").ok).toBe(false);
    expect(sanitizeResearchedAnswer("The book has no answer for this.").ok).toBe(false);
  });

  it("AI self-reference and silence sentinels never reach a customer", () => {
    expect(sanitizeResearchedAnswer("As an AI language model, I suggest Ginseng Coffee.").ok).toBe(false);
    expect(sanitizeResearchedAnswer("[NO_REPLY]").ok).toBe(false);
  });

  it("a researched answer is still stored permanently (the next ask is instant)", () => {
    expect(learnedAnswers).toContain("_storeResearchedAnswer");
    expect(learnedAnswers).toContain('status: "ready"');
  });

  it("only genuinely solvable health questions trigger research at all", () => {
    expect(namesKnownHealthProblem("what is the price of ginseng coffee")).toBe(false);
  });
});

describe("the research prompt is book-grounded (unchanged contract)", () => {
  it("forbids invented products, prices and dosages", () => {
    const prompt = buildResearchPrompt("my joints ache at night", "BOOK: joint page");
    expect(prompt).toContain("Answer ONLY from the Health Guide material above");
    expect(prompt).toContain("BOOK_HAS_NO_ANSWER");
    expect(prompt).toContain("my joints ache at night");
  });
});
