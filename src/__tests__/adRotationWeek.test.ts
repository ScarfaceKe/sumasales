import { describe, it, expect } from "vitest";
import {
  pickRotatedAd,
  createRotationLedger,
  createDayUseTracker,
  exclusionsForSlot,
  seedRotationFromPosts,
  cleanAssets,
  nairobiDayKey,
  type RotationCandidate,
  type RotationSeedEntry,
} from "../convex/adRotationPolicy";
import { MAX_PRODUCTS, PLAN_MATRIX, slotsForTier, todaySlotUtc, slotTimeUtc } from "../convex/postPlanner";

/**
 * End-to-end rotation replay: run a REALISTIC premium week (the exact
 * PLAN_MATRIX the scheduler uses) through the rotation ledger and assert the
 * owner's complaint can no longer happen — the next ad is always a different
 * product running a different ad file.
 */

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 5, 4, 0, 0); // 07:00 Nairobi, before every slot

interface FakeProduct {
  _id: string;
  name: string;
  adImageUrls?: string[];
  videoAdUrls?: string[];
}

/** 19 products in the shape Betinah's catalogue actually is. */
const CATALOGUE: FakeProduct[] = [
  { _id: "p01", name: "Xpower Man Coffee", adImageUrls: ["x1.jpg"], videoAdUrls: ["x1.mp4", "x2.mp4"] },
  { _id: "p02", name: "ProstatRelax", adImageUrls: ["pr1.jpg"], videoAdUrls: [] },
  { _id: "p03", name: "ArthroXtra", adImageUrls: ["a1.jpg", "a2.jpg", "a3.jpg"], videoAdUrls: ["a1.mp4"] },
  { _id: "p04", name: "Vitamin C Chewable", adImageUrls: ["v1.jpg"], videoAdUrls: ["v1.mp4"] },
  { _id: "p05", name: "Sharp Vision", adImageUrls: ["s1.jpg"], videoAdUrls: ["s1.mp4", "s2.mp4"] },
  { _id: "p06", name: "Quad-Reishi", adImageUrls: ["q1.jpg"], videoAdUrls: ["q1.mp4"] },
  { _id: "p07", name: "Calcium & D3", adImageUrls: ["c1.jpg", "c2.jpg"], videoAdUrls: [] },
  { _id: "p08", name: "GymEffect", adImageUrls: ["g1.jpg"], videoAdUrls: ["g1.mp4"] },
  { _id: "p09", name: "Suma Grand Beauty Set", adImageUrls: ["b1.jpg"], videoAdUrls: ["b1.mp4"] },
  { _id: "p10", name: "NMN Capsule", adImageUrls: ["n1.jpg"], videoAdUrls: ["n1.mp4"] },
  { _id: "p11", name: "NMN DUO", adImageUrls: ["d1.jpg", "d2.jpg"], videoAdUrls: ["d1.mp4", "d2.mp4"] },
  { _id: "p12", name: "B-Breath", adImageUrls: ["bb1.jpg"], videoAdUrls: ["bb1.mp4"] },
  { _id: "p13", name: "SugarGuard", adImageUrls: ["sg1.jpg", "sg2.jpg"], videoAdUrls: ["sg1.mp4"] },
  { _id: "p14", name: "Liver Cleanse", adImageUrls: ["l1.jpg"], videoAdUrls: [] },
  { _id: "p15", name: "Immunity Shield", adImageUrls: ["im1.jpg"], videoAdUrls: ["im1.mp4"] },
  { _id: "p16", name: "Omega Gold", adImageUrls: ["om1.jpg", "om2.jpg"], videoAdUrls: ["om1.mp4"] },
  { _id: "p17", name: "Kids Tonic", adImageUrls: ["kt1.jpg"], videoAdUrls: [] },
  { _id: "p18", name: "Menopause Ease", adImageUrls: ["me1.jpg", "me2.jpg"], videoAdUrls: ["me1.mp4"] },
  { _id: "p19", name: "Blood Pressure", adImageUrls: ["bp1.jpg"], videoAdUrls: ["bp1.mp4", "bp2.mp4"] },
];

function laneOf(products: FakeProduct[], mediaType: "image" | "video"): RotationCandidate[] {
  return products
    .map((p) => ({
      productId: p._id,
      assets: cleanAssets(mediaType === "video" ? p.videoAdUrls : p.adImageUrls),
    }))
    .filter((c) => c.assets.length > 0);
}

interface ScheduledPost {
  when: number;
  platform: string;
  format: string;
  mediaType: "image" | "video";
  productId: string;
  asset: string;
}

/** Video slots still to fill today AFTER each pending slot (reset per day). */
function walkRemainingVideo(pending: { when: number; slot: { mediaType: "image" | "video" } }[]): number[] {
  const out = new Array<number>(pending.length).fill(0);
  let acc = 0;
  let prevDay: number | null = null;
  for (let i = pending.length - 1; i >= 0; i--) {
    const day = nairobiDayKey(pending[i].when);
    if (prevDay !== null && day !== prevDay) acc = 0;
    prevDay = day;
    out[i] = acc;
    if (pending[i].slot.mediaType === "video") acc += 1;
  }
  return out;
}

/** Mirrors postPlanner.planPage's slot walk exactly, including its ordering. */
function planWeek(history: RotationSeedEntry[] = []): ScheduledPost[] {
  const photoLane = laneOf(CATALOGUE, "image");
  const videoLane = laneOf(CATALOGUE, "video");
  const slots = slotsForTier("premium");
  const ledger = seedRotationFromPosts(createRotationLedger(), history);

  const pending: { slot: (typeof slots)[number]; when: number }[] = [];
  for (let day = 0; day < 7; day++) {
    for (const slot of slots) {
      const whenCandidates =
        day === 0
          ? [todaySlotUtc(slot.hour, slot.minute, NOW), slotTimeUtc(0, slot.hour, slot.minute, NOW)]
          : [slotTimeUtc(day, slot.hour, slot.minute, NOW)];
      for (const when of whenCandidates) {
        if (when <= NOW) continue;
        pending.push({ slot, when });
      }
    }
  }
  pending.sort((a, b) => a.when - b.when);

  const out: ScheduledPost[] = [];
  let slotSeq = 0;
  // Same rotation the planner runs: the pick window, the hard "never twice on
  // the same Kenyan day" tracker, and the video-lane reserve.
  const dayUses = createDayUseTracker(history);
  const videoLaneIds = new Set(videoLane.map((c) => c.productId));
  const remainingVideoAfter = walkRemainingVideo(pending);
  for (let i = 0; i < pending.length; i++) {
    const { slot, when } = pending[i];
    const lane = slot.mediaType === "video" ? videoLane : photoLane;
    const exclusions = exclusionsForSlot({
      dayBlocked: dayUses.blockedFor(when),
      mediaType: slot.mediaType,
      videoLaneIds,
      remainingVideoSlots: remainingVideoAfter[i],
    });
    const twiceUsed = new Set(
      [...dayUses.countsFor(when)].filter(([, n]) => n >= 2).map(([id]) => id),
    );
    const pick = pickRotatedAd(ledger, lane, slot.mediaType, {
      window: slots.length,
      rotationIndex: slotSeq,
      blockedProductIds: exclusions.dayBlocked,
      twiceUsedIds: twiceUsed.size > 0 ? twiceUsed : null,
      reservedProductIds: exclusions.reserved,
    });
    if (!pick) continue;
    slotSeq++;
    dayUses.mark(pick.productId, when);
    out.push({
      when,
      platform: slot.platform,
      format: slot.format,
      mediaType: slot.mediaType,
      productId: pick.productId,
      asset: pick.asset,
    });
  }
  return out;
}

describe("a full premium week never repeats the same ad twice in a row", () => {
  const week = planWeek();

  it("schedules every slot in the matrix", () => {
    // Day 0 offers both today's remaining occurrence and tomorrow's; days 1-6
    // cover tomorrow+1 .. tomorrow+6. Same set as before the rotation work.
    expect(week.length).toBe(16 * 8);
    expect(week.filter((p) => p.mediaType === "video").length).toBe(8 * 8);
    expect(week.filter((p) => p.format === "story").length).toBe(3 * 8);
    expect(week.filter((p) => p.format === "reel").length).toBe(4 * 8);
    expect(week.filter((p) => p.format === "feed" && p.mediaType === "image").length).toBe(5 * 8);
  });

  it("fills the slots in the order they actually publish", () => {
    for (let i = 1; i < week.length; i++) {
      expect(week[i].when).toBeGreaterThanOrEqual(week[i - 1].when);
    }
  });

  it("no two consecutive posts share a product", () => {
    for (let i = 1; i < week.length; i++) {
      const name = CATALOGUE.find((p) => p._id === week[i].productId)?.name;
      expect(week[i].productId, `slot ${i} repeated ${name}`).not.toBe(week[i - 1].productId);
    }
  });

  it("no two consecutive posts share the same ad file", () => {
    for (let i = 1; i < week.length; i++) expect(week[i].asset).not.toBe(week[i - 1].asset);
  });

  it("no product serves twice in the same day (one-day window)", () => {
    const perDay = new Map<string, Set<string>>();
    for (const post of week) {
      const day = new Date(post.when).toISOString().slice(0, 10);
      const set = perDay.get(day) ?? new Set<string>();
      set.add(post.productId);
      perDay.set(day, set);
    }
    // 16 slots a day, 19 products, so every day can be all-different — and
    // with the day tracker wired in it MUST be.
    for (const [day, products] of perDay) {
      expect(products.size, `${day} repeated a product`).toBe(16);
    }
  });

  it("uses the WHOLE catalogue, not just the top few", () => {
    expect(new Set(week.map((p) => p.productId)).size).toBe(CATALOGUE.length);
  });

  it("rotates VIDEO ads as well as photo ads", () => {
    const videos = week.filter((p) => p.mediaType === "video");
    for (let i = 1; i < videos.length; i++) expect(videos[i].asset).not.toBe(videos[i - 1].asset);
    // Every product that owns a video ad gets served, and the multi-ad ones
    // get more than one ad file out.
    const servedVideos = new Set(videos.map((p) => p.productId));
    for (const product of CATALOGUE.filter((p) => (p.videoAdUrls ?? []).length > 0)) {
      expect(servedVideos.has(product._id), `${product.name} never got a video`).toBe(true);
    }
    expect(new Set(videos.map((p) => p.asset)).size).toBeGreaterThanOrEqual(
      CATALOGUE.filter((p) => (p.videoAdUrls ?? []).length > 1).length,
    );
  });

  it("rotates PHOTO ads across the catalogue too", () => {
    const photos = week.filter((p) => p.mediaType === "image");
    for (let i = 1; i < photos.length; i++) expect(photos[i].asset).not.toBe(photos[i - 1].asset);
    const served = new Set(photos.map((p) => p.productId));
    // 5 photo slots/day share the catalogue with 8 video slots/day, so a few
    // products only ever appear as a video in this window. What matters is
    // that the photo lane spreads wide instead of hammering the top product.
    expect(served.size).toBeGreaterThanOrEqual(16);
  });

  it("never puts a video in a photo slot (or the reverse)", () => {
    for (const post of week) {
      const product = CATALOGUE.find((p) => p._id === post.productId)!;
      expect(post.mediaType === "video" ? product.videoAdUrls : product.adImageUrls).toContain(post.asset);
    }
  });
});

describe("the ledger seeded from the live feed stops an immediate repeat", () => {
  it("does not re-serve the ad that went out an hour ago", () => {
    // Betinah's real situation: the 09:00 Facebook photo and the 09:00 TikTok
    // video both carried Xpower Man Coffee + the same ad image.
    const history: RotationSeedEntry[] = [
      { productId: "p01", asset: "x1.jpg", at: NOW + HOUR },
      { productId: "p01", asset: "x1.jpg", at: NOW + 30 * 60 * 1000 },
    ];
    const week = planWeek(history);
    const first = week[0];
    expect(first.productId).not.toBe("p01");
    expect(first.asset).not.toBe("x1.jpg");
    // And every slot is still filled.
    expect(week.length).toBe(16 * 8);
  });
});

describe("a saturated lane still rotates — the REAL catalogue shape", () => {
  /**
   * The live catalogue has only 8 products that own a video ad and the premium
   * plan runs 8 video slots a day, so the video lane is saturated: almost every
   * candidate is inside the window at any moment. A plain penalty score fell
   * back to the priority order there and handed the same product to two
   * consecutive slots — exactly the owner's complaint. Strict least-recently-
   * used turns a saturated lane into a clean round-robin.
   */
  const SATURATED: FakeProduct[] = [
    { _id: "v1", name: "Vitamin C", adImageUrls: ["v1.jpg"], videoAdUrls: ["v1.mp4"] },
    { _id: "v2", name: "Sharp Vision", adImageUrls: ["v2.jpg"], videoAdUrls: ["v2a.mp4", "v2b.mp4", "v2c.mp4"] },
    { _id: "v3", name: "ZaminoCal", adImageUrls: ["v3a.jpg", "v3b.jpg"], videoAdUrls: ["v3a.mp4", "v3b.mp4"] },
    { _id: "v4", name: "Feminergy", adImageUrls: ["v4.jpg"], videoAdUrls: ["v4a.mp4", "v4b.mp4", "v4c.mp4", "v4d.mp4", "v4e.mp4"] },
    { _id: "v5", name: "FemiCare", adImageUrls: ["v5.jpg"], videoAdUrls: ["v5a.mp4", "v5b.mp4", "v5c.mp4", "v5d.mp4", "v5e.mp4"] },
    { _id: "v6", name: "Reishi Coffee", adImageUrls: ["v6a.jpg", "v6b.jpg"], videoAdUrls: ["v6a.mp4", "v6b.mp4", "v6c.mp4", "v6d.mp4", "v6e.mp4", "v6f.mp4"] },
    { _id: "v7", name: "Xpower Man Coffee", adImageUrls: ["v7.jpg"], videoAdUrls: ["v7a.mp4", "v7b.mp4", "v7c.mp4", "v7d.mp4"] },
    { _id: "v8", name: "Xpower Man Plus", adImageUrls: ["v8a.jpg", "v8b.jpg", "v8c.jpg", "v8d.jpg"], videoAdUrls: ["v8.mp4"] },
  ];

  function planSaturated(): ScheduledPost[] {
    const photoLane = laneOf(SATURATED, "image");
    const videoLane = laneOf(SATURATED, "video");
    const slots = slotsForTier("premium");
    const ledger = createRotationLedger();
    const dayUses = createDayUseTracker();
    const videoLaneIds = new Set(videoLane.map((c) => c.productId));
    const pending: { slot: (typeof slots)[number]; when: number }[] = [];
    for (let day = 0; day < 7; day++) {
      for (const slot of slots) {
        const cs =
          day === 0
            ? [todaySlotUtc(slot.hour, slot.minute, NOW), slotTimeUtc(0, slot.hour, slot.minute, NOW)]
            : [slotTimeUtc(day, slot.hour, slot.minute, NOW)];
        for (const when of cs) if (when > NOW) pending.push({ slot, when });
      }
    }
    pending.sort((a, b) => a.when - b.when);
    const remainingVideoAfter = walkRemainingVideo(pending);
    const out: ScheduledPost[] = [];
    let seq = 0;
    for (let i = 0; i < pending.length; i++) {
      const { slot, when } = pending[i];
      const exclusions = exclusionsForSlot({
        dayBlocked: dayUses.blockedFor(when),
        mediaType: slot.mediaType,
        videoLaneIds,
        remainingVideoSlots: remainingVideoAfter[i],
      });
      const twiceUsed = new Set(
        [...dayUses.countsFor(when)].filter(([, n]) => n >= 2).map(([id]) => id),
      );
      const pick = pickRotatedAd(ledger, slot.mediaType === "video" ? videoLane : photoLane, slot.mediaType, {
        window: slots.length,
        rotationIndex: seq,
        blockedProductIds: exclusions.dayBlocked,
        twiceUsedIds: twiceUsed.size > 0 ? twiceUsed : null,
        reservedProductIds: exclusions.reserved,
      });
      if (!pick) continue;
      seq++;
      dayUses.mark(pick.productId, when);
      out.push({ when, platform: slot.platform, format: slot.format, mediaType: slot.mediaType, productId: pick.productId, asset: pick.asset });
    }
    return out;
  }

  const plan = planSaturated();

  it("fills every slot", () => {
    expect(plan.length).toBe(16 * 8);
  });

  it("never repeats a product in consecutive slots, even when saturated", () => {
    for (let i = 1; i < plan.length; i++) {
      expect(plan[i].productId, `slot ${i} repeated ${plan[i].productId}`).not.toBe(plan[i - 1].productId);
    }
  });

  it("never repeats an ad file in consecutive slots, even when saturated", () => {
    for (let i = 1; i < plan.length; i++) expect(plan[i].asset).not.toBe(plan[i - 1].asset);
  });

  it("serves every video product and uses the whole video ad library", () => {
    const videos = plan.filter((p) => p.mediaType === "video");
    expect(new Set(videos.map((p) => p.productId)).size).toBe(SATURATED.length);
    const allVideoAds = new Set(SATURATED.flatMap((p) => p.videoAdUrls ?? []));
    expect(new Set(videos.map((p) => p.asset)).size).toBe(allVideoAds.size);
  });

  it("keeps a product to at most two posts a day", () => {
    const perDay = new Map<string, Map<string, number>>();
    for (const post of plan) {
      const day = new Date(post.when).toISOString().slice(0, 10);
      const m = perDay.get(day) ?? new Map<string, number>();
      m.set(post.productId, (m.get(post.productId) ?? 0) + 1);
      perDay.set(day, m);
    }
    for (const [, m] of perDay) {
      for (const [id, count] of m) expect(count, `${id} posted ${count}x in one day`).toBeLessThanOrEqual(2);
    }
  });
});

describe("the matrix itself is unchanged by the rotation work", () => {
  it("does not cap a 39-product selection at the old 24-product rail", () => {
    // The live report: tomdaktari selected 39 products, but the planner sliced
    // the candidate list at 24, so 15 selected products could never rotate.
    expect(MAX_PRODUCTS).toBeGreaterThanOrEqual(39);
  });

  it("premium still means 16 slots: 5 photo posts + 8 videos + 3 stories", () => {
    expect(PLAN_MATRIX.premium).toHaveLength(16);
    expect(PLAN_MATRIX.premium.filter((s) => s.mediaType === "image")).toHaveLength(8);
    expect(
      PLAN_MATRIX.premium.filter((s) => s.format === "feed" && s.mediaType === "image"),
    ).toHaveLength(5);
    expect(PLAN_MATRIX.premium.filter((s) => s.mediaType === "video")).toHaveLength(8);
    expect(PLAN_MATRIX.premium.filter((s) => s.format === "story")).toHaveLength(3);
    expect(PLAN_MATRIX.premium.filter((s) => s.format === "story").every((s) => s.mediaType === "image")).toBe(true);
  });

  it("basic still means 6 VIDEO REELS (plus 2 stories) and free still 1", () => {
    const basic = slotsForTier("basic");
    expect(basic).toHaveLength(8);
    const reels = basic.filter((s) => s.format === "reel");
    expect(reels).toHaveLength(6);
    expect(reels.every((s) => s.mediaType === "video")).toBe(true);
    const stories = basic.filter((s) => s.format === "story");
    expect(stories).toHaveLength(2);
    expect(stories.every((s) => s.mediaType === "image")).toBe(true);
    expect(slotsForTier("free")).toHaveLength(1);
    expect(slotsForTier("free")[0].mediaType).toBe("image");
  });
});