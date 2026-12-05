import { describe, expect, it } from "vitest";
import {
  resolveProductName,
  pickCurrentMedia,
  pickNextUnpostedMedia,
  mediaRotationSeed,
  type CatalogEntry,
} from "../convex/mediaIngestPolicy";

/**
 * The owner's rules for the external media ingest, pinned as tests so the
 * code can never drift from them:
 *
 *  1. NEVER Q-AS-J: an ad attaches to the product it was made for — exact
 *     name matching only, unknown/ambiguous names REJECT (nothing stored).
 *  2. ALWAYS-CURRENT MEDIA: due posts re-pick from the product's live pools;
 *     a video that arrives mid-week feeds the very next scheduled post.
 */

const catalog: CatalogEntry[] = [
  { id: "p1", name: "BF Suma Omega 3" },
  { id: "p2", name: "Vitamin C" },
  { id: "p3", name: "Omega 3" },
  { id: "p4", name: "Spirulina+" },
  { id: "p5", name: "OMEGA 3" }, // duplicate of p3 modulo case — a REAL ambiguity
];

describe("resolveProductName — the never-Q-as-J rule", () => {
  it("matches an exact catalog name (case-insensitive, trimmed)", () => {
    const r = resolveProductName(catalog, "  bf suma OMEGA 3  ");
    expect(r).toEqual({
      ok: true,
      productId: "p1",
      productName: "BF Suma Omega 3",
    });
  });

  it("REJECTS an unknown name with 404 — nothing is stored, no guess", () => {
    const r = resolveProductName(catalog, "Omega-3 Plus");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(404);
      expect(r.error).toContain("Product not found");
      expect(r.error).toContain("EXACT name");
    }
  });

  it("REJECTS a truly ambiguous name with 409 (two catalog rows identical modulo case)", () => {
    const r = resolveProductName(catalog, "omega 3");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(409);
      expect(r.error).toContain("Ambiguous");
    }
  });

  it("a whitespace-variant name is NOT guessed — rejected as unknown (404)", () => {
    // "omega  3" (double space) is a DIFFERENT name from "Omega 3": exact
    // matching rejects it rather than guessing, so nothing is ever stored
    // under the wrong product.
    const r = resolveProductName(catalog, "omega  3");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(404);
  });

  it("never fuzzy-matches: a prefix or substring of a real name fails", () => {
    expect(resolveProductName(catalog, "Omega").ok).toBe(false);
    expect(resolveProductName(catalog, "mega 3").ok).toBe(false);
  });

  it("rejects an empty name honestly", () => {
    const r = resolveProductName(catalog, "   ");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(404);
  });
});

describe("pickCurrentMedia — always-current rotation", () => {
  const videos = ["v-a.mp4", "v-b.mp4", "v-c.mp4"];
  const images = ["i-a.jpg", "i-b.jpg"];

  it("a video slot draws ONLY from the video pool", () => {
    const out = pickCurrentMedia(
      { mediaType: "video", videos, images, plannedUrl: "old.mp4" },
      0,
    );
    expect(videos).toContain(out);
  });

  it("a NEW video arrival immediately joins the rotation", () => {
    // Seed 1: one-video pool → index 0; two-video pool → index 1 (the NEW
    // file). The pool length changing is what pulls new media into rotation.
    const before = pickCurrentMedia(
      { mediaType: "video", videos: ["v-a.mp4"], images: [], plannedUrl: "old.mp4" },
      1,
    );
    const after = pickCurrentMedia(
      { mediaType: "video", videos: ["v-a.mp4", "v-new.mp4"], images: [], plannedUrl: "old.mp4" },
      1,
    );
    expect(before).toBe("v-a.mp4");
    expect(after).toBe("v-new.mp4");
  });

  it("an emptied video pool keeps the planned URL — never blank, never a photo", () => {
    const out = pickCurrentMedia(
      { mediaType: "video", videos: [], images: ["i-a.jpg"], plannedUrl: "old.mp4" },
      0,
    );
    expect(out).toBe("old.mp4");
  });

  it("a photo slot rotates promo photos and falls back to the official photo", () => {
    expect(pickCurrentMedia({ mediaType: "image", videos: [], images }, 0)).toBe("i-a.jpg");
    expect(pickCurrentMedia({ mediaType: "image", videos: [], images }, 1)).toBe("i-b.jpg");
    const fallback = pickCurrentMedia(
      { mediaType: "image", videos: [], images: [], officialPhotoUrl: "official.jpg" },
      0,
    );
    expect(fallback).toBe("official.jpg");
  });

  it("photo slot with nothing at all keeps the planned URL", () => {
    const out = pickCurrentMedia(
      { mediaType: "image", videos: [], images: [], plannedUrl: "planned.jpg" },
      0,
    );
    expect(out).toBe("planned.jpg");
  });

  it("is deterministic for the same seed (double-check picks the same file)", () => {
    const pools = { mediaType: "video" as const, videos, images: [], plannedUrl: "old.mp4" };
    expect(pickCurrentMedia(pools, 7)).toBe(pickCurrentMedia(pools, 7));
  });
});

describe("pickNextUnpostedMedia — new uploads jump the old queue", () => {
  it("serves the newest video that is not already scheduled or published", () => {
    const out = pickNextUnpostedMedia(
      {
        mediaType: "video",
        videos: ["v-old-1.mp4", "v-old-2.mp4", "v-new.mp4"],
        images: [],
        plannedUrl: "v-old-1.mp4",
      },
      ["v-old-1.mp4", "v-old-2.mp4"],
    );
    expect(out).toBe("v-new.mp4");
  });

  it("walks each unposted file once, newest first, before reusing the plan", () => {
    const pools = {
      mediaType: "video" as const,
      videos: ["v1.mp4", "v2.mp4", "v3-new.mp4", "v4-new.mp4"],
      images: [],
      plannedUrl: "v1.mp4",
    };
    const used = new Set(["v1.mp4", "v2.mp4"]);
    const picked: string[] = [];
    for (let i = 0; i < 2; i++) {
      const next = pickNextUnpostedMedia(pools, used)!;
      picked.push(next);
      used.add(next);
    }
    expect(picked).toEqual(["v4-new.mp4", "v3-new.mp4"]);
  });

  it("keeps the planner's choice when every live file is already used", () => {
    const out = pickNextUnpostedMedia(
      {
        mediaType: "video",
        videos: ["v1.mp4", "v2.mp4"],
        images: [],
        plannedUrl: "v2.mp4",
      },
      ["v1.mp4", "v2.mp4"],
    );
    expect(out).toBe("v2.mp4");
  });

  it("applies the same freshness rule to photo ads", () => {
    const out = pickNextUnpostedMedia(
      {
        mediaType: "image",
        videos: [],
        images: ["old.jpg", "new.jpg"],
        plannedUrl: "old.jpg",
      },
      ["old.jpg"],
    );
    expect(out).toBe("new.jpg");
  });

  it("falls back honestly when the pool is empty", () => {
    expect(
      pickNextUnpostedMedia(
        { mediaType: "video", videos: [], images: [], plannedUrl: "planned.mp4" },
        [],
      ),
    ).toBe("planned.mp4");
    expect(
      pickNextUnpostedMedia(
        {
          mediaType: "image",
          videos: [],
          images: [],
          officialPhotoUrl: "official.jpg",
          plannedUrl: "gone.jpg",
        },
        [],
      ),
    ).toBe("official.jpg");
  });
});

describe("mediaRotationSeed", () => {
  it("is stable for the same post and spreads across the hour bucket", () => {
    expect(mediaRotationSeed("abc", 1_700_000_040_000)).toBe(
      mediaRotationSeed("abc", 1_700_000_040_000),
    );
    // Same hour → same seed; different hour → different seed.
    expect(mediaRotationSeed("abc", 1_700_000_040_000)).toBe(
      mediaRotationSeed("abc", 1_700_000_100_000),
    );
    expect(mediaRotationSeed("abc", 1_700_000_040_000)).not.toBe(
      mediaRotationSeed("abc", 1_700_003_640_000),
    );
  });
});
