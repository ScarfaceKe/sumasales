import { describe, it, expect } from "vitest";
import {
  pickRotatedAd,
  createRotationLedger,
  createDayUseTracker,
  exclusionsForSlot,
  nairobiDayKey,
  previousPickId,
  recordRotationUse,
  seedRotationFromPosts,
  cleanAssets,
  type RotationCandidate,
} from "../convex/adRotationPolicy";

const HOUR = 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 5, 6, 0, 0); // 09:00 Nairobi

function lane(products: { id: string; assets: string[] }[]): RotationCandidate[] {
  return products.map((p) => ({ productId: p.id, assets: p.assets }));
}

const CATALOGUE = lane([
  { id: "p1", assets: ["a1.jpg", "a2.jpg"] },
  { id: "p2", assets: ["b1.jpg"] },
  { id: "p3", assets: ["c1.jpg"] },
]);

/** 13 picks = one premium day. */
const WINDOW = 13;

describe("adRotationPolicy — the next ad is a DIFFERENT ad", () => {
  it("never serves the same product twice inside the window", () => {
    const ledger = createRotationLedger();
    const seen: string[] = [];
    for (let i = 0; i < 13; i++) {
      const pick = pickRotatedAd(ledger, CATALOGUE, "image", { window: WINDOW, rotationIndex: i });
      expect(pick).not.toBeNull();
      seen.push(pick!.productId);
    }
    for (let i = 1; i < seen.length; i++) expect(seen[i]).not.toBe(seen[i - 1]);
  });

  it("never serves the same ad file twice inside the window", () => {
    const ledger = createRotationLedger();
    const seen: string[] = [];
    for (let i = 0; i < 13; i++) {
      seen.push(pickRotatedAd(ledger, CATALOGUE, "image", { window: WINDOW, rotationIndex: i })!.asset);
    }
    for (let i = 1; i < seen.length; i++) expect(seen[i]).not.toBe(seen[i - 1]);
  });

  it("prefers a fresh product over the top-ranked one", () => {
    const ledger = createRotationLedger();
    // p1 ran one pick ago; p2 is brand new. p2 must win.
    recordRotationUse(ledger, { productId: "p1", asset: "a1.jpg" });
    const pick = pickRotatedAd(ledger, CATALOGUE, "image", { window: WINDOW });
    expect(pick!.productId).toBe("p2");
  });

  it("uses the product's OTHER asset before repeating one", () => {
    const ledger = createRotationLedger();
    const one = lane([{ id: "only", assets: ["x.jpg", "y.jpg"] }]);
    const first = pickRotatedAd(ledger, one, "image", { window: WINDOW });
    const second = pickRotatedAd(ledger, one, "image", { window: WINDOW });
    expect(second!.asset).not.toBe(first!.asset);

    // Once BOTH ads are inside the window it still returns something valid —
    // rotation degrades, it never stalls.
    const third = pickRotatedAd(ledger, one, "image", { window: WINDOW });
    expect(["x.jpg", "y.jpg"]).toContain(third!.asset);
  });

  it("walks past a recently-used cursor file to an unseen video", () => {
    const ledger = createRotationLedger();
    recordRotationUse(ledger, { productId: "p", asset: "v0.mp4", mediaType: "video" });
    const product: RotationCandidate = {
      productId: "p",
      assets: ["v0.mp4", "v1.mp4", "v2.mp4"],
      assetCursor: 0,
    };
    const pick = pickRotatedAd(ledger, [product], "video", { window: WINDOW });
    expect(pick).toMatchObject({ productId: "p", asset: "v1.mp4", assetIndex: 1 });
  });

  it("does not repeat a one-video product while another product has an unseen video", () => {
    const ledger = createRotationLedger();
    // Both products ran; the single-video product is the older one, so without
    // the file-freshness gate it would be chosen again and serve the same file.
    recordRotationUse(ledger, { productId: "only", asset: "only.mp4", mediaType: "video" });
    recordRotationUse(ledger, { productId: "multi", asset: "a.mp4", mediaType: "video" });
    const single: RotationCandidate = { productId: "only", assets: ["only.mp4"], assetCursor: 0 };
    const multi: RotationCandidate = {
      productId: "multi",
      assets: ["a.mp4", "b.mp4"],
      assetCursor: 0,
    };

    const pick = pickRotatedAd(ledger, [single, multi], "video", { window: WINDOW });
    expect(pick).toMatchObject({ productId: "multi", asset: "b.mp4" });
  });

  it("degrades to least-recently-used when the whole catalogue is in-window", () => {
    const ledger = createRotationLedger();
    // Two products, 13 posts/day -> repeats are unavoidable; they must still
    // alternate rather than hammering the first one.
    const small = lane([
      { id: "p1", assets: ["a1.jpg"] },
      { id: "p2", assets: ["b1.jpg"] },
    ]);
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      seen.push(pickRotatedAd(ledger, small, "image", { window: WINDOW, rotationIndex: i })!.productId);
    }
    expect(seen).toEqual(["p1", "p2", "p1", "p2", "p1", "p2"]);
  });

  it("returns null when the lane has no ad at all — never an official photo", () => {
    const ledger = createRotationLedger();
    expect(pickRotatedAd(ledger, [], "image", { window: WINDOW })).toBeNull();
    expect(pickRotatedAd(ledger, lane([{ id: "p1", assets: [] }]), "image", { window: WINDOW })).toBeNull();
    expect(pickRotatedAd(ledger, lane([{ id: "p1", assets: ["  "] }]), "video", { window: WINDOW })).toBeNull();
  });

  it("keeps the video lane on video ads and the photo lane on image ads", () => {
    const ledger = createRotationLedger();
    const photoOnly = lane([{ id: "p1", assets: ["a1.jpg"] }]);
    const videoOnly = lane([{ id: "p2", assets: ["v1.mp4"] }]);
    expect(pickRotatedAd(ledger, photoOnly, "image", { window: WINDOW })!.asset).toBe("a1.jpg");
    const videoPick = pickRotatedAd(ledger, videoOnly, "video", { window: WINDOW });
    expect(videoPick!.asset).toBe("v1.mp4");
    expect(videoPick!.mediaType).toBe("video");
  });

  it("is deterministic — the same inputs always plan the same week", () => {
    const run = () => {
      const ledger = createRotationLedger();
      return Array.from({ length: 13 }, (_, i) =>
        pickRotatedAd(ledger, CATALOGUE, "image", { window: WINDOW, rotationIndex: i })!.asset,
      );
    };
    expect(run()).toEqual(run());
  });
});

describe("adRotationPolicy — the ledger carries state across runs", () => {
  it("does not repeat what the user already has in the feed", () => {
    // Seeded exactly like planPage seeds it: real posts, newest last.
    const ledger = seedRotationFromPosts(createRotationLedger(), [
      { productId: "p1", asset: "a1.jpg", at: T0 - 2 * HOUR },
      { productId: "p2", asset: "b1.jpg", at: T0 - HOUR },
    ]);
    expect(ledger.picks).toBe(2);
    // p1 and p2 are both inside a 13-pick window; p3 is free.
    const pick = pickRotatedAd(ledger, CATALOGUE, "image", { window: WINDOW });
    expect(pick!.productId).toBe("p3");
    expect(pick!.asset).toBe("c1.jpg");
  });

  it("ignores seed entries with no usable timestamp", () => {
    const ledger = seedRotationFromPosts(createRotationLedger(), [
      { productId: "p1", asset: "a1.jpg", at: null },
      { productId: "p1", asset: "a1.jpg" },
    ]);
    expect(ledger.picks).toBe(0);
  });

  it("seeded history that is older than the window stops blocking", () => {
    const ledger = seedRotationFromPosts(createRotationLedger(), [
      { productId: "p1", asset: "a1.jpg", at: T0 - 40 * 24 * HOUR },
    ]);
    expect(ledger.picks).toBe(1);
    const pick = pickRotatedAd(ledger, CATALOGUE, "image", { window: 0 });
    expect(["p1", "p2", "p3"]).toContain(pick!.productId);
  });

  it("createRotationLedger copies its seed instead of aliasing it", () => {
    const seed = { productLastPick: { p1: 1 }, assetLastPick: {}, picks: 1 };
    const ledger = createRotationLedger(seed);
    recordRotationUse(ledger, { productId: "p2", asset: "z.jpg" });
    expect(seed.productLastPick.p2).toBeUndefined();
    expect(ledger.picks).toBe(2);
  });

  it("recordRotationUse advances the pick counter", () => {
    const ledger = createRotationLedger();
    recordRotationUse(ledger, { productId: "p1", asset: "a.jpg" });
    expect(ledger.picks).toBe(1);
    expect(ledger.productLastPick.p1).toBe(1);
    expect(ledger.assetLastPick["a.jpg"]).toBe(1);
  });

  it("cleanAssets drops blanks and non-strings", () => {
    expect(cleanAssets(["a", "", "  ", null, 3, "b"])).toEqual(["a", "b"]);
    expect(cleanAssets(undefined)).toEqual([]);
  });
});

describe("adRotationPolicy — the HARD same-day rule", () => {
  it("never picks a blocked product, even when it is the freshest candidate", () => {
    const ledger = createRotationLedger();
    // p1 was never used, so under the soft window it would win outright —
    // the block must still keep it off the board.
    const pick = pickRotatedAd(ledger, CATALOGUE, "image", {
      window: WINDOW,
      blockedProductIds: new Set(["p1"]),
    });
    expect(pick!.productId).toBe("p2");
  });

  it("a product already served today stays out for every slot left today", () => {
    const ledger = createRotationLedger();
    const blocked = new Set<string>();
    const served: string[] = [];
    for (let i = 0; i < 3; i++) {
      const pick = pickRotatedAd(ledger, CATALOGUE, "image", {
        window: WINDOW,
        blockedProductIds: blocked,
      });
      expect(pick).not.toBeNull();
      expect(blocked.has(pick!.productId), `${pick!.productId} repeated today`).toBe(false);
      blocked.add(pick!.productId);
      served.push(pick!.productId);
    }
    expect(new Set(served).size).toBe(3);
  });

  it("falls back to the whole lane instead of leaving the slot empty", () => {
    const ledger = createRotationLedger();
    const pick = pickRotatedAd(ledger, CATALOGUE, "image", {
      window: WINDOW,
      blockedProductIds: new Set(["p1", "p2", "p3"]),
    });
    expect(pick).not.toBeNull();
    expect(["p1", "p2", "p3"]).toContain(pick!.productId);
    // …and even in the fallback the LEAST recently used one wins, so the
    // repeat spreads instead of hammering the top-ranked product.
    expect(pick!.productId).toBe("p1");
  });

  it("an empty or absent block changes nothing", () => {
    const a = pickRotatedAd(createRotationLedger(), CATALOGUE, "image", { window: WINDOW });
    const b = pickRotatedAd(createRotationLedger(), CATALOGUE, "image", {
      window: WINDOW,
      blockedProductIds: new Set<string>(),
    });
    const c = pickRotatedAd(createRotationLedger(), CATALOGUE, "image", {
      window: WINDOW,
      blockedProductIds: null,
    });
    expect(b!.productId).toBe(a!.productId);
    expect(c!.productId).toBe(a!.productId);
  });

  it("blocking also keeps that product's ad files off the board", () => {
    const ledger = createRotationLedger();
    const pick = pickRotatedAd(ledger, CATALOGUE, "image", {
      window: WINDOW,
      blockedProductIds: new Set(["p1"]),
    });
    expect(pick!.asset).not.toBe("a1.jpg");
    expect(pick!.asset).not.toBe("a2.jpg");
  });
});

describe("adRotationPolicy — the day tracker that feeds the hard rule", () => {
  it("blocks only the Kenyan day being filled", () => {
    const tracker = createDayUseTracker([{ productId: "p1", at: T0 }]);
    // Same Kenyan day (09:00 → 19:00 NBT) is blocked…
    expect(tracker.blockedFor(T0)?.has("p1")).toBe(true);
    expect(tracker.blockedFor(T0 + 10 * HOUR)?.has("p1")).toBe(true);
    // …the next day is not: a post scheduled for tomorrow must not block today.
    expect(tracker.blockedFor(T0 + 24 * HOUR)).toBeNull();
    expect(tracker.blockedFor(T0 - 24 * HOUR)).toBeNull();
  });

  it("marks new picks as this run fills slots", () => {
    const tracker = createDayUseTracker();
    expect(tracker.blockedFor(T0)).toBeNull();
    tracker.mark("p2", T0);
    expect(tracker.blockedFor(T0)?.has("p2")).toBe(true);
    expect(tracker.blockedFor(T0 + 25 * HOUR)).toBeNull();
  });

  it("ignores seed rows with no product or no usable time", () => {
    const tracker = createDayUseTracker([
      { productId: null, at: T0 },
      { productId: "p3" },
      { productId: "p1", at: null },
      {},
    ]);
    expect(tracker.blockedFor(T0)).toBeNull();
  });

  it("exclusionsForSlot: video slots never reserve, photo slots reserve only when the lane is tight", () => {
    const videoLaneIds = new Set(["v1", "v2", "v3"]);
    // Spare capacity: 3 video products, 1 video slot left after this photo
    // slot → 3 - 0 - 1 = 2 >= 1 → a photo may take a video-lane product.
    expect(
      exclusionsForSlot({
        dayBlocked: null,
        mediaType: "image",
        videoLaneIds,
        remainingVideoSlots: 1,
      }).reserved,
    ).toBeNull();
    // Tight: 3 video products, 3 video slots still to fill → the photo slot
    // must leave the video lane alone.
    const tight = exclusionsForSlot({
      dayBlocked: null,
      mediaType: "image",
      videoLaneIds,
      remainingVideoSlots: 3,
    });
    expect(tight.reserved).toBe(videoLaneIds);
    // A product already used today spends the spare: with 3 video products
    // and 2 video slots still to fill, the photo slot must wait its turn.
    const usedUp = exclusionsForSlot({
      dayBlocked: new Set(["v1"]),
      mediaType: "image",
      videoLaneIds,
      remainingVideoSlots: 2,
    });
    expect(usedUp.reserved).toBe(videoLaneIds);
    // …and video slots never reserve their own lane.
    expect(
      exclusionsForSlot({
        dayBlocked: null,
        mediaType: "video",
        videoLaneIds,
        remainingVideoSlots: 9,
      }).reserved,
    ).toBeNull();
  });

  it("keys the day on Nairobi time, so both of a day's slots share a key", () => {
    // 06:00 UTC = 09:00 NBT and 16:00 UTC = 19:00 NBT — same Kenyan day.
    expect(nairobiDayKey(T0)).toBe(nairobiDayKey(T0 + 10 * HOUR));
    // 21:30 UTC = 00:30 NBT the NEXT morning — a different Kenyan day even
    // though it is the same UTC date as 19:00 NBT.
    expect(nairobiDayKey(T0 + 10 * HOUR)).not.toBe(nairobiDayKey(T0 + 15.5 * HOUR));
  });
});

describe("adRotationPolicy — the persisted ad-asset cursor", () => {
  it("round-robins the product's own files, in order", () => {
    const ledger = createRotationLedger();
    const lane: RotationCandidate[] = [
      { productId: "p1", assets: ["a.jpg", "b.jpg", "c.jpg"], assetCursor: 0 },
    ];
    const seen: string[] = [];
    for (let cursor = 0; cursor < 7; cursor++) {
      lane[0].assetCursor = cursor;
      seen.push(pickRotatedAd(ledger, lane, "image", { window: WINDOW })!.asset);
    }
    // Every file once, then straight back to the first — two consecutive
    // serves can never share a file, and none is ever forgotten.
    expect(seen).toEqual(["a.jpg", "b.jpg", "c.jpg", "a.jpg", "b.jpg", "c.jpg", "a.jpg"]);
  });

  it("a cursor never blocks the product from being chosen", () => {
    const ledger = createRotationLedger();
    const lane: RotationCandidate[] = [{ productId: "p1", assets: ["a.jpg"], assetCursor: 5 }];
    const pick = pickRotatedAd(ledger, lane, "image", { window: WINDOW });
    expect(pick!.asset).toBe("a.jpg");
  });
});

describe("adRotationPolicy — the conditional 'never the one we just took' guard", () => {
  it("reports the immediately preceding pick", () => {
    const ledger = createRotationLedger();
    expect(previousPickId(ledger)).toBeNull();
    pickRotatedAd(ledger, CATALOGUE, "image", { window: WINDOW });
    expect(previousPickId(ledger)).toBe("p1");
  });

  it("stops the previous pick winning on lane history when everything is in-window", () => {
    const ledger = createRotationLedger();
    // p2 and p3 run photos all day — everyone ends up inside the window.
    for (let i = 0; i < 10; i++) {
      recordRotationUse(ledger, { productId: "p2", asset: "b1.jpg", mediaType: "image" });
      recordRotationUse(ledger, { productId: "p3", asset: "c1.jpg", mediaType: "image" });
    }
    // p1 closes the day on a VIDEO: globally fresh, but its PHOTO history is
    // still pristine, so lane freshness alone would hand it the next photo —
    // the exact back-to-back the owner saw in his feed.
    recordRotationUse(ledger, { productId: "p1", asset: "x.mp4", mediaType: "video" });
    expect(previousPickId(ledger)).toBe("p1");

    const pick = pickRotatedAd(ledger, CATALOGUE, "image", { window: WINDOW });
    expect(pick!.productId).not.toBe("p1");
    expect(pick!.productId).toBe("p2"); // least recently used in THIS lane
  });

  it("stays out of the way when a candidate is fresher than the window", () => {
    const ledger = createRotationLedger();
    recordRotationUse(ledger, { productId: "p1", asset: "a1.jpg", mediaType: "image" });
    recordRotationUse(ledger, { productId: "p2", asset: "b1.jpg", mediaType: "image" });
    // p3 has never run — it is outside every window, so freshness decides and
    // the guard never needs to speak.
    const pick = pickRotatedAd(ledger, CATALOGUE, "image", { window: WINDOW });
    expect(pick!.productId).toBe("p3");
  });
});
