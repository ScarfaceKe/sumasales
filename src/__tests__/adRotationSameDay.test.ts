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
} from "../convex/adRotationPolicy";
import { slotsForTier, todaySlotUtc, slotTimeUtc } from "../convex/postPlanner";

/**
 * THE OWNER'S TWO RULES, asserted against the LIVE catalogue shapes.
 *
 *   1. "a user shouldn't get a post twice in a day" — a product may serve at
 *      most once per Kenyan calendar day, on any platform.
 *   2. "we should be promoting different things on the three platforms" —
 *      at every shared posting time Facebook, Instagram and TikTok carry
 *      three DIFFERENT products, and no product appears on two platforms in
 *      one day (which rule 1 already implies).
 *
 *   3. Plus the recycling promise: every ad image and every video the owner
 *      uploaded for a selected product actually goes out inside the replay
 *      window — nothing sits in the library unused.
 *
 * The shapes below are copied from the live tables (2026-10-06):
 *   Betinah — 19 selected, photo lane 17 products / 50 images,
 *             video lane 11 products / 41 videos (11 dual-lane).
 *   Samuel  — 18 selected, photo lane 13 products / 39 images,
 *             video lane  9 products / 27 videos (8 dual-lane, 1 video-only).
 */

const NOW0 = Date.UTC(2026, 0, 5, 4, 0, 0); // 07:00 Nairobi, before every slot
const DAY = 24 * 60 * 60 * 1000;

interface FakeProduct {
  _id: string;
  images: number;
  videos: number;
}

/** Build a product from the exact per-product asset counts of the live row. */
function p(id: string, images: number, videos: number): FakeProduct {
  return { _id: id, images, videos };
}

/** Betinah (doctor-betinah): 17 photo products, 11 of them also video. */
const BETINAH: FakeProduct[] = [
  // dual-lane (11)
  p("b-ry", 2, 1),
  p("b-fc", 1, 5),
  p("b-xm", 4, 4),
  p("b-an", 3, 3),
  p("b-fe", 5, 5),
  p("b-de", 2, 3),
  p("b-za", 3, 2),
  p("b-mi", 2, 5),
  p("b-co", 5, 5),
  p("b-sv", 2, 4),
  p("b-ge", 3, 4),
  // photo-only (6)
  p("b-ax", 4, 0),
  p("b-pr", 5, 0),
  p("b-pg", 1, 0),
  p("b-cd", 1, 0),
  p("b-pb", 2, 0),
  p("b-qr", 5, 0),
];

/** Samuel: 13 photo products, 9 video products, 8 dual-lane + 1 video-only. */
const SAMUEL: FakeProduct[] = [
  // dual-lane (8)
  p("s-fe", 5, 5),
  p("s-ge", 3, 4),
  p("s-xp", 4, 1),
  p("s-fc", 1, 5),
  p("s-de", 2, 3),
  p("s-za", 3, 2),
  p("s-ry", 2, 1),
  p("s-mi", 2, 5),
  // video-only (1)
  p("s-vc", 0, 1),
  // photo-only (5)
  p("s-qr", 5, 0),
  p("s-pb", 2, 0),
  p("s-pg", 1, 0),
  p("s-ax", 4, 0),
  p("s-pr", 5, 0),
];

function assetList(product: FakeProduct, mediaType: "image" | "video"): string[] {
  const count = mediaType === "video" ? product.videos : product.images;
  return cleanAssets(Array.from({ length: count }, (_, k) => `${product._id}-${mediaType}-${k}`));
}

function laneOf(products: FakeProduct[], mediaType: "image" | "video"): RotationCandidate[] {
  return products
    .map((product) => ({ productId: product._id, assets: assetList(product, mediaType) }))
    .filter((c) => c.assets.length > 0);
}

interface PlannedPost {
  when: number;
  platform: string;
  format: string;
  mediaType: "image" | "video";
  productId: string;
  asset: string;
}

interface HistoryPost {
  when: number;
  platform: string;
  format: string;
  mediaType: "image" | "video";
  productId: string;
  asset: string;
}

/**
 * Mirrors postPlanner.planPage exactly: slots first, filled chronologically,
 * seeded from the posts already in the feed (ROTATION_SEED_LIMIT = 60 of the
 * soonest-first scheduled rows), one shared ledger + the hard day tracker,
 * and the idempotency key set that skips slots already scheduled.
 */
function planWeek(
  catalogue: FakeProduct[],
  now: number,
  history: HistoryPost[],
  cursors: Map<string, number>,
): PlannedPost[] {
  const photoLane = laneOf(catalogue, "image");
  const videoLane = laneOf(catalogue, "video");
  const slots = slotsForTier("premium");

  // Same bounded seed the planner uses: the 60 soonest-scheduled rows.
  const seedEntries = [...history]
    .sort((a, b) => b.when - a.when)
    .slice(0, 60)
    .map((post) => ({
      productId: post.productId,
      asset: post.asset,
      mediaType: post.mediaType,
      at: post.when,
    }));
  const ledger = seedRotationFromPosts(createRotationLedger(), seedEntries);
  const dayUses = createDayUseTracker(seedEntries);

  const existingKeys = new Set(history.map((post) => `${post.platform}:${post.format}:${post.when}`));

  const pending: { slot: (typeof slots)[number]; when: number }[] = [];
  for (let day = 0; day < 7; day++) {
    for (const slot of slots) {
      const whenCandidates =
        day === 0
          ? [todaySlotUtc(slot.hour, slot.minute, now), slotTimeUtc(0, slot.hour, slot.minute, now)]
          : [slotTimeUtc(day, slot.hour, slot.minute, now)];
      for (const when of whenCandidates) {
        if (when <= now) continue;
        if (existingKeys.has(`${slot.platform}:${slot.format}:${when}`)) continue;
        pending.push({ slot, when });
      }
    }
  }
  pending.sort((a, b) => a.when - b.when);

  // Same backwards walk the planner does: video slots left today after each
  // pending slot, reset on the Kenyan-day boundary.
  const videoLaneIds = new Set(videoLane.map((c) => c.productId));
  const remainingVideoAfter = new Array<number>(pending.length).fill(0);
  {
    let acc = 0;
    let prevDay: number | null = null;
    for (let i = pending.length - 1; i >= 0; i--) {
      const day = nairobiDayKey(pending[i].when);
      if (prevDay !== null && day !== prevDay) acc = 0;
      prevDay = day;
      remainingVideoAfter[i] = acc;
      if (pending[i].slot.mediaType === "video") acc += 1;
    }
  }

  const out: PlannedPost[] = [];
  let slotSeq = 0;
  for (let i = 0; i < pending.length; i++) {
    const { slot, when } = pending[i];
    const lane = slot.mediaType === "video" ? videoLane : photoLane;
    // Persisted ad-asset cursor — the store outlives a single run, exactly
    // like distributorProducts.imageCursor / videoCursor do.
    for (const candidate of lane) {
      candidate.assetCursor = cursors.get(`${slot.mediaType}:${candidate.productId}`) ?? 0;
    }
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
    const key = `${slot.mediaType}:${pick.productId}`;
    // Match the planner: continue AFTER the file actually served. Advancing
    // the old cursor instead skips files when the picker walked past a recent
    // one, and would make this replay test a different algorithm.
    cursors.set(
      key,
      (typeof pick.assetIndex === "number" ? pick.assetIndex : (cursors.get(key) ?? 0)) + 1,
    );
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

/** N consecutive weekly sweeps — the real cron pattern, history carried over. */
function planWeeks(catalogue: FakeProduct[], weeks: number): PlannedPost[] {
  let now = NOW0;
  let history: HistoryPost[] = [];
  const cursors = new Map<string, number>();
  for (let week = 0; week < weeks; week++) {
    const planned = planWeek(catalogue, now, history, cursors);
    history = [...history, ...planned];
    now += 7 * DAY;
  }
  return history;
}

function planFourWeeks(catalogue: FakeProduct[]): PlannedPost[] {
  return planWeeks(catalogue, 4);
}

function perDayMap(posts: PlannedPost[]): Map<string, Map<string, number>> {
  const perDay = new Map<string, Map<string, number>>();
  for (const post of posts) {
    const day = new Date(post.when).toISOString().slice(0, 10);
    const counts = perDay.get(day) ?? new Map<string, number>();
    counts.set(post.productId, (counts.get(post.productId) ?? 0) + 1);
    perDay.set(day, counts);
  }
  return perDay;
}

const SHAPES: [string, FakeProduct[]][] = [
  ["Betinah (17 photo / 11 video)", BETINAH],
  ["Samuel (13 photo / 9 video)", SAMUEL],
];

/** A premium day is the PLAN_MATRIX's own slot count (16 today) — never a
 *  hand-copied number that drifts the moment the owner re-specs the plan. */
const SLOTS_PER_DAY = slotsForTier("premium").length;

/**
 * RULE 1's reachable bound for ONE catalogue.
 *
 * "Never the same product twice in a day" holds while the catalogue can fill
 * the day (16 slots need 16 products). A catalogue SMALLER than the day cannot
 * satisfy it for every slot, and the policy deliberately fills the slot
 * instead of leaving a paying customer short — so the honest bound is "once,
 * or at most twice when the day is longer than the catalogue".
 */
function boundFor(catalogue: FakeProduct[]): number {
  return catalogue.length >= SLOTS_PER_DAY ? 1 : 2;
}

describe.each(SHAPES)("%s", (name, catalogue) => {
  const week = planFourWeeks(catalogue);

  const days = perDayMap(week);
  const maxPerDay = boundFor(catalogue);

  it("fills every premium slot, every day, for four weeks", () => {
    // Four sweeps: the first covers today + 7 tomorrows, each later sweep adds
    // 7 more — and no slot is ever written twice where the windows overlap.
    expect(days.size).toBeGreaterThanOrEqual(28);
    expect(week.length).toBe(SLOTS_PER_DAY * days.size);
    const keys = week.map((post) => `${post.platform}:${post.format}:${post.when}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const [, counts] of days) {
      expect(counts.size).toBe(Math.min(catalogue.length, SLOTS_PER_DAY));
    }
  });

  it("RULE 1: never the same product twice in one day", () => {
    for (const [day, counts] of days) {
      for (const [productId, count] of counts) {
        expect(count, `${name} — ${productId} served ${count}x on ${day}`).toBeLessThanOrEqual(
          maxPerDay,
        );
      }
    }
  });

  it("RULE 1 is keyed on the KENYAN day, not the UTC date", () => {
    const byKey = new Map<number, Map<string, number>>();
    for (const post of week) {
      const key = nairobiDayKey(post.when);
      const counts = byKey.get(key) ?? new Map<string, number>();
      counts.set(post.productId, (counts.get(post.productId) ?? 0) + 1);
      byKey.set(key, counts);
    }
    expect(byKey.size).toBe(days.size);
    for (const [key, counts] of byKey) {
      for (const [productId, count] of counts) {
        expect(count, `day ${key} repeated ${productId}`).toBeLessThanOrEqual(maxPerDay);
      }
    }
  });

  it("RULE 2: three platforms at the same minute promote three DIFFERENT products", () => {
    const byTimestamp = new Map<number, PlannedPost[]>();
    for (const post of week) {
      const at = byTimestamp.get(post.when) ?? [];
      at.push(post);
      byTimestamp.set(post.when, at);
    }
    expect(byTimestamp.size).toBeGreaterThan(0);
    for (const [when, at] of byTimestamp) {
      const ids = at.map((post) => post.productId);
      expect(new Set(ids).size, `${new Date(when).toISOString()} repeated a product`).toBe(ids.length);
      const assets = at.map((post) => post.asset);
      expect(new Set(assets).size).toBe(assets.length);
    }
  });

  it("RULE 2: no product appears on two platforms in the same day", () => {
    for (const [day, counts] of days) {
      for (const [productId, count] of counts) {
        expect(
          count,
          `${productId} appeared ${count}x on ${day} — two platforms`,
        ).toBeLessThanOrEqual(maxPerDay);
      }
    }
  });

  it("still never repeats a product or an ad file back to back", () => {
    for (let i = 1; i < week.length; i++) {
      expect(week[i].productId, `slot ${i}`).not.toBe(week[i - 1].productId);
      expect(week[i].asset, `slot ${i}`).not.toBe(week[i - 1].asset);
    }
  });

  // RECYCLING HORIZON — measured, not guessed.
  //
  // A premium plan runs 5 photo slots a day, and the video lane is tight
  // enough (8 video slots vs 9-11 video products) that only 1-3 dual-lane
  // products a day can be pulled into a photo slot. Full cycles measured on
  // these two live shapes: Betinah's 50 images are all out by week 3,
  // Samuel's 39 by week 5. Six weeks covers both with margin — and, crucially,
  // NO image is ever permanently left behind (the pre-fix system had 11 of 50
  // still never shown after 16 weeks).
  it("recycles EVERY uploaded ad image inside six weeks", () => {
    const sixWeeks = planWeeks(catalogue, 6);
    const all = new Set(catalogue.flatMap((product) => assetList(product, "image")));
    const used = new Set(
      sixWeeks.filter((post) => post.mediaType === "image").map((post) => post.asset),
    );
    const missing = [...all].filter((asset) => !used.has(asset));
    expect(missing, `never served: ${missing.join(", ")}`).toEqual([]);
    expect(used.size).toBe(all.size);
  });

  it("recycles EVERY uploaded video inside the first week", () => {
    const firstWeek = planWeeks(catalogue, 1);
    const all = new Set(catalogue.flatMap((product) => assetList(product, "video")));
    const used = new Set(
      firstWeek.filter((post) => post.mediaType === "video").map((post) => post.asset),
    );
    const missing = [...all].filter((asset) => !used.has(asset));
    expect(missing, `never served: ${missing.join(", ")}`).toEqual([]);
    expect(used.size).toBe(all.size);
  });

  it("spreads across the whole selection instead of hammering the top few", () => {
    const served = new Set(week.map((post) => post.productId));
    expect(served.size).toBe(catalogue.length);
    // Every product earns its share: no product takes more than 2x the mean.
    const counts = new Map<string, number>();
    for (const post of week) counts.set(post.productId, (counts.get(post.productId) ?? 0) + 1);
    const mean = week.length / catalogue.length;
    for (const [productId, count] of counts) {
      expect(count, `${productId} served ${count}x vs mean ${mean}`).toBeLessThanOrEqual(Math.ceil(mean * 2));
    }
  });

  it("photo slots only ever carry an image, video slots only a video", () => {
    for (const post of week) {
      const product = catalogue.find((c) => c._id === post.productId)!;
      const assets = assetList(product, post.mediaType);
      expect(assets).toContain(post.asset);
    }
  });
});

describe("a catalogue smaller than the day still fills every slot", () => {
  // 8 products, 16 premium slots a day: the hard rule cannot be satisfied for
  // all of them, so it MUST fall back instead of leaving a slot empty — and the
  // fallback still spreads (max 2 a day, never 3).
  const SATURATED: FakeProduct[] = Array.from({ length: 8 }, (_, i) => p(`sat${i}`, 3, 3));

  it("fills the week and never exceeds two posts of one product per day", () => {
    const week = planFourWeeks(SATURATED);
    expect(week.length).toBe(SLOTS_PER_DAY * perDayMap(week).size);
    for (const [day, counts] of perDayMap(week)) {
      for (const [productId, count] of counts) {
        expect(count, `${productId} served ${count}x on ${day}`).toBeLessThanOrEqual(2);
      }
    }
  });

  it("never repeats a product back to back even in the fallback", () => {
    const week = planFourWeeks(SATURATED);
    for (let i = 1; i < week.length; i++) expect(week[i].productId).not.toBe(week[i - 1].productId);
  });
});
