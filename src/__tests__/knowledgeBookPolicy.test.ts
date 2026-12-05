import { describe, expect, it } from "vitest";
import {
  ALLOWED_BOOK_MIME_TYPES,
  MAX_BOOK_MB,
  validateBookUpload,
  chunkBookText,
  rankBookChunks,
  buildBookGroundingBlock,
  isBookTextUseful,
  BOOK_RETRIEVAL_TOP_K,
} from "../convex/knowledgeBookPolicy";

describe("validateBookUpload — Main Book upload rules", () => {
  it("accepts only application/pdf", () => {
    expect(validateBookUpload("application/pdf", 1024)).toEqual({ ok: true });
    expect(ALLOWED_BOOK_MIME_TYPES).toEqual(["application/pdf"]);
  });

  it("rejects the formats the owner does NOT want (.txt / .csv / images / videos)", () => {
    for (const t of ["text/plain", "text/csv", "image/jpeg", "video/mp4", ""]) {
      const v = validateBookUpload(t, 1024);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.error).toMatch(/PDF/i);
    }
  });

  it("rejects zero, negative, and non-finite sizes", () => {
    for (const size of [0, -1, NaN, Infinity]) {
      expect(validateBookUpload("application/pdf", size).ok).toBe(false);
    }
  });

  it("rejects files over 40MB", () => {
    const tooBig = (MAX_BOOK_MB + 1) * 1024 * 1024;
    expect(validateBookUpload("application/pdf", tooBig).ok).toBe(false);
  });

  it("caps sit at the exact boundary (at limit passes, one byte fails)", () => {
    const at = MAX_BOOK_MB * 1024 * 1024;
    expect(validateBookUpload("application/pdf", at).ok).toBe(true);
    expect(validateBookUpload("application/pdf", at + 1).ok).toBe(false);
  });
});

describe("chunkBookText — overlapping retrieval chunks", () => {
  it("returns [] for empty/whitespace text", () => {
    expect(chunkBookText("")).toEqual([]);
    expect(chunkBookText("   \n\n  ")).toEqual([]);
  });

  it("keeps a short book as a single chunk", () => {
    const chunks = chunkBookText("Take 2 capsules daily with warm water.");
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toContain("2 capsules");
  });

  it("splits long text into target-sized overlapping chunks", () => {
    const para = "BF Suma products help the body naturally. ";
    const long = Array.from({ length: 80 }, (_, i) => `Section ${i}: ${para.repeat(6)}`).join("\n\n");
    const chunks = chunkBookText(long);
    expect(chunks.length).toBeGreaterThan(1);
    // Every chunk stays within a sane band around the target size.
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(1400);
    }
    // Consecutive chunks share text (the overlap guard).
    expect(chunks[1]).toContain(chunks[0].slice(-40));
  });

  it("merges tiny tails into the previous chunk instead of emitting fragments", () => {
    const body = Array.from({ length: 30 }, (_, i) => `Section ${i}: ${"word ".repeat(60)}`).join("\n\n");
    const chunks = chunkBookText(body);
    for (const c of chunks) expect(c.length).toBeGreaterThan(150);
  });
});

describe("rankBookChunks — retrieval ranking", () => {
  const chunks = [
    { index: 0, text: "ArthroXtra supports joint health and cartilage. Take 2 capsules daily after meals." },
    { index: 1, text: "NMN DUO RELEASE boosts energy and cellular repair. Take 1 sachet every morning." },
    { index: 2, text: "Probio 3+ aids digestion and gut balance. Avoid if allergic to dairy." },
    { index: 3, text: "Shipping and delivery cover Kenya only. Pay on delivery available." },
  ];

  it("ranks the most relevant chunk first for a joint-pain question", () => {
    const ranked = rankBookChunks("my knee joints are painful, what helps arthritis?", chunks);
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked[0].index).toBe(0);
  });

  it("respects TOP_K and drops zero-overlap chunks", () => {
    const ranked = rankBookChunks("joint pain arthritis", chunks);
    expect(ranked.length).toBeLessThanOrEqual(BOOK_RETRIEVAL_TOP_K);
    expect(ranked.find((r) => r.index === 3)).toBeUndefined();
  });

  it("returns [] when the question has no usable tokens", () => {
    expect(rankBookChunks("?? !!", chunks)).toEqual([]);
  });

  it("breaks score ties by book order", () => {
    const ranked = rankBookChunks("products health take", chunks);
    for (let i = 1; i < ranked.length; i++) {
      if (ranked[i].score === ranked[i - 1].score) {
        expect(ranked[i].index).toBeGreaterThan(ranked[i - 1].index);
      }
    }
  });
});

describe("buildBookGroundingBlock — the 80% contract", () => {
  it("with a book: injects text + mandates 80% grounding and book-wins rule", () => {
    const block = buildBookGroundingBlock("ArthroXtra dosage: 2 capsules daily.");
    expect(block).toContain("MAIN BOOK");
    expect(block).toContain("80%");
    expect(block).toContain("ArthroXtra dosage: 2 capsules daily.");
    expect(block).toMatch(/book WINS/i);
  });

  it("without a book: instructs the AI to refuse from general knowledge", () => {
    const block = buildBookGroundingBlock(null);
    expect(block).toContain("not uploaded");
    expect(block).toMatch(/DO NOT answer/i);
  });
});

describe("isBookTextUseful — scan-PDF guard", () => {
  it("rejects image-only PDF output (tiny/whitespace text)", () => {
    expect(isBookTextUseful("")).toBe(false);
    expect(isBookTextUseful("   \n\t ")).toBe(false);
    expect(isBookTextUseful("too short")).toBe(false);
  });

  it("accepts real extracted text", () => {
    expect(isBookTextUseful("Take 2 capsules daily. ".repeat(30))).toBe(true);
  });
});
