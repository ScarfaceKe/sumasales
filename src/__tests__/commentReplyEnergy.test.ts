import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");

/**
 * THE SMART-REPLY RULE (owner's, mandatory, forever):
 *
 *   "We should be having automated responses that match the same energy —
 *    smart replies that make the commenter feel safe and feel human."
 *
 * Every AI reply brain in the system carries the same three behaviors,
 * pinned here so a future prompt rewrite can never quietly drop them:
 *   1. MATCH THEIR ENERGY — mirror tone, length, pace.
 *   2. FEEL SAFE — acknowledge the worry first, never pressure, doubt met
 *      with patience (a pushed person disappears; a safe one stays).
 *   3. FEEL HUMAN — no robot tells, one remembered person per thread.
 */

/** Every comment-reply prompt surface in the system. */
const REPLY_BRAINS: { file: string; note: string }[] = [
  { file: "../convex/igEngagement.ts", note: "Instagram comment engine" },
  { file: "../convex/tiktokEngagement.ts", note: "TikTok comment engine" },
  { file: "../convex/commentConversation.ts", note: "Facebook native + Zernio comment conduct" },
  { file: "../convex/ai.ts", note: "Shop consultant chat brain" },
  { file: "../convex/likeLeadsPolicy.ts", note: "Like-DM reply brain" },
];

for (const { file, note } of REPLY_BRAINS) {
  describe(`${note} (${file})`, () => {
    const prompt = read(file);

    it("matches the commenter's energy", () => {
      expect(prompt).toContain("MATCH THEIR ENERGY");
    });

    it("makes the commenter feel safe: worry acknowledged first, no pressure", () => {
      expect(prompt).toContain("MAKE THEM FEEL SAFE");
      // Wrap-tolerant: prompt files wrap lines mid-phrase, so pin the
      // intent pieces, not a single unbroken phrase.
      expect(prompt.toLowerCase()).toContain("never rush them");
      expect(prompt.toLowerCase()).toContain("never pressure");
      expect(prompt.toLowerCase()).toContain("acknowledge");
    });

    it("doubt is met with patience, never defensiveness", () => {
      expect(prompt.toLowerCase()).toContain("doubt is a question, not an attack");
    });

    it("stays human: no robot tells, one remembered person", () => {
      expect(prompt.toLowerCase()).toContain("no templates");
      expect(prompt).toContain('"Thanks for reaching out"');
    });

    it("mirrors the message's LENGTH — long in, long out; short in, short out", () => {
      // THEIR LENGTH, MIRRORED: a long comment (several questions, a story)
      // gets a long, substantive reply answering everything; a short "nice"
      // gets a short one. Never the reverse in either direction.
      expect(prompt).toContain("THEIR LENGTH, MIRRORED");
      expect(prompt.toLowerCase()).toContain("long");
      expect(prompt.toLowerCase()).toContain("substantive reply");
    });

    it("replies in the language and mix the message came in with (owner's rule)", () => {
      // THEIR LANGUAGE, THEIR VIBE: pure Swahili → Swahili; Sheng → Sheng/
      // English mix; pure English → English — with the same vibe (formality,
      // emoji habit, shortness) mirrored back.
      expect(prompt).toContain("THEIR LANGUAGE, THEIR VIBE");
      expect(prompt.toLowerCase()).toContain("pure swahili in → pure swahili out");
      expect(prompt.toLowerCase()).toContain("pure english in → pure english out");
      expect(prompt.toLowerCase()).toContain("mirror their formality");
    });
  });
}
