import { describe, expect, it } from "vitest";
import {
  containsPhoneNumber,
  classifyInboundMessage,
  buildFieldRelevanceRules,
  buildEngineRelevanceRules,
  isBareGreeting,
  FIELD_SILENCE_TOKEN,
  ENGINE_DECLINE_MESSAGE,
} from "../convex/relevancePolicy";

const CATALOG = ["ArthroXtra", "NMN Duo Release", "Quad-Reishi", "Probio 3+"];

describe("relevancePolicy — FIELD silence (comments/DMs, outside the system)", () => {
  it("silences the owner's literal examples on the field", () => {
    for (const text of ["I love you", "I hate you", "It's AI made", "you're a bot"]) {
      expect(classifyInboundMessage(text, { catalogProductNames: CATALOG })).toBe("irrelevant");
    }
  });

  it("silences pure chat and unrecognizable noise on the field", () => {
    for (const text of ["Hmm", "😂😂😂", "What's the weather tomorrow?"]) {
      expect(classifyInboundMessage(text)).toBe("irrelevant");
    }
    // A bare greeting gets its own verdict: field lanes still silence it
    // (anything not "relevant" stays unanswered), while the paid engine
    // answers it with a friendly welcome — "HELLO" must never read as the
    // off-topic decline (owner's screenshot).
    for (const text of ["Good morning", "Mambo", "HELLO"]) {
      expect(classifyInboundMessage(text)).toBe("greeting");
    }
    expect(isBareGreeting("Hi!")).toBe(true);
    expect(isBareGreeting("Mambo vipi")).toBe(true);
  });

  it("silences bare 'it's fake' objections with NO product context", () => {
    expect(classifyInboundMessage("It's fake")).toBe("irrelevant");
    expect(classifyInboundMessage("It's a scam!")).toBe("irrelevant");
  });

  it("NEVER silences a customer who shares a phone number (hot lead)", () => {
    expect(containsPhoneNumber("0712345678 please call me")).toBe(true);
    expect(classifyInboundMessage("0712345678")).toBe("relevant");
    expect(classifyInboundMessage("even if I typed nonsense +254712345678 call")).toBe("relevant");
  });

  it("NEVER-MISS OVERRIDE: a real health message is never silenced or declined", () => {
    // Illness wording that no table holds — the generic net must still pass
    // it, even when wrapped around objection/greeting-shaped noise.
    for (const msg of [
      "my uncle has leukemia what can help",
      "hututu kichwani kila siku",
      "mwili wote unauma na nina homa",
      "mtoto ameumia mguuni na ina vimba",
      "this disease is fake, but my mother is sick with it", // objection + health
      "niaje, nimekosa usingizi na kichwa inauma", // greeting + health
    ]) {
      expect(classifyInboundMessage(msg), msg).toBe("relevant");
    }
  });

  it("keeps short follow-ups relevant mid-conversation", () => {
    expect(classifyInboundMessage("ok sawa", { hasAnyPriorCustomerMessage: true })).toBe("relevant");
    expect(classifyInboundMessage("yes, continue", { hasAnyPriorCustomerMessage: true })).toBe("relevant");
    // but the owner's hard-silence examples still win mid-conversation
    expect(classifyInboundMessage("I love you", { hasAnyPriorCustomerMessage: true })).toBe("irrelevant");
  });

  it("marks product/health questions relevant in plain English and Sheng/Swahili", () => {
    for (const text of [
      "How do I take it?",
      "How many cycles do I need?",
      "What is this product?",
      "price for 2 bottles?",
      "I have joint pain and knee pain",
      "bei ya hii kitu ngapi?",
      "nataka dawa ya tumbo",
      "does it help with diabetes?",
    ]) {
      expect(classifyInboundMessage(text)).toBe("relevant");
    }
  });

  it("a catalog product name mention is ALWAYS relevant — even 'is X fake?'", () => {
    expect(classifyInboundMessage("is ArthroXtra fake?", { catalogProductNames: CATALOG })).toBe("relevant");
    expect(classifyInboundMessage("is it fake? ArthroXtra", { catalogProductNames: CATALOG })).toBe("relevant");
    // objection with NO product signal at all → field silence
    // objection on a product post → sales objection, handled
    expect(classifyInboundMessage("hii ni fake", { hasProductContext: true })).toBe("relevant");
  });
});

describe("relevancePolicy — ENGINE (Product Recommendation Engine, paid)", () => {
  it("exposes the polite decline contract pieces", () => {
    expect(FIELD_SILENCE_TOKEN).toBe("[NO_REPLY]");
    expect(ENGINE_DECLINE_MESSAGE).toContain("BF Suma");
    expect(ENGINE_DECLINE_MESSAGE).toContain("supplements");
  });

  it("engine rules embed the decline message verbatim and the 80% book rule", () => {
    const rules = buildEngineRelevanceRules();
    expect(rules).toContain(`"${ENGINE_DECLINE_MESSAGE}"`);
    expect(rules).toContain("80%");
    expect(rules).toContain("HEALTH GUIDE");
    expect(rules).toContain("Never answer unrelated questions");
  });

  it("field rules carry the silence token and the no-guessing contract", () => {
    const rules = buildFieldRelevanceRules(null);
    expect(rules).toContain(FIELD_SILENCE_TOKEN);
    expect(rules).toContain("80%");
    expect(rules).toContain("HEALTH GUIDE");
    expect(rules).toContain("never invent product facts");
  });

  it("field rules append the book grounding block when provided", () => {
    const rules = buildFieldRelevanceRules("MAIN BOOK (…):\nArthroXtra dosage: 2×2 daily");
    expect(rules).toContain("ArthroXtra dosage: 2×2 daily");
  });
});

describe("relevancePolicy — spaced-out product names still count as mentions", () => {
  it('"youth ever" is the catalog\'s YouthEver — relevant, never declined', () => {
    expect(classifyInboundMessage("youth ever", { catalogProductNames: ["YouthEver"] })).toBe(
      "relevant",
    );
    expect(
      classifyInboundMessage("how do i take youth ever", { catalogProductNames: ["YouthEver"] }),
    ).toBe("relevant");
  });

  it("the space-insensitive pass does not make off-topic chatter relevant", () => {
    expect(classifyInboundMessage("who will win the World Cup", { catalogProductNames: ["YouthEver"] })).toBe(
      "irrelevant",
    );
  });
});

describe("relevancePolicy — strict default (no guessing in either direction)", () => {
  it("long unrelated messages stay irrelevant even mid-conversation", () => {
    expect(
      classifyInboundMessage("Can you write me a poem about politics in Kenya please", {
        hasAnyPriorCustomerMessage: true,
      }),
    ).toBe("irrelevant");
  });

  it("empty messages are irrelevant", () => {
    expect(classifyInboundMessage("")).toBe("irrelevant");
    expect(classifyInboundMessage("   ")).toBe("irrelevant");
  });

  it("typing quirks do not dodge the gate (contractions, capitals, punctuation)", () => {
    for (const text of ["ITS FAKE!!", "You’re a bot.", "IS THIS AI??", "AI MADE"]) {
      expect(classifyInboundMessage(text)).toBe("irrelevant");
    }
  });
});
