/**
 * AD ROTATION POLICY — pure (non-Convex) smart rotation across the WHOLE
 * catalogue, for PHOTO ads and VIDEO ads alike.
 *
 * THE BUG THIS CLOSES (owner's screenshot): the planner's two pointers simply
 * cycled a fixed pool —
 *
 *     pickNextProduct()      -> pool[productPointer++ % pool.length]         // photos
 *     pickNextVideoProduct() -> videoPool[videoPointer++ % videoPool.length] // videos
 *
 * Both pointers start at 0 and BOTH pools are prefixes of the same
 * engagement-sorted list, so the same top product served the 09:00 Facebook
 * photo AND the 09:00 TikTok video, and the top product stayed first forever
 * because `lastPostedAt` was only the LAST tiebreak, after recBoost and
 * engagementScore. Result: one product — and one identical ad image — posted
 * three times in a row.
 *
 * THE RULE, in one place: a product and its ad asset stay off the board for
 * the next N PICKS after they are used, so the next ad is always a different
 * product running a different ad file — and the OWNER'S HARD RULE on top of
 * it: a product that already served on the Kenyan day being filled is not a
 * candidate at all (`blockedProductIds` + `createDayUseTracker`), so no
 * viewer ever sees the same product twice in one day, on any platform.
 *
 * WHY PICKS AND NOT A CLOCK: the plan is 13 posts/day. With 19 products, the
 * average natural gap between two posts of the same product is 19/13 = 1.5
 * days, so any wall-clock cooldown near that size is violated by design and
 * the "cooldown" becomes meaningless. A window measured in picks is exact: the
 * scheduler fills the week in chronological order, so pick N is exactly the
 * Nth post that goes out, and "the last 13 picks" is exactly "the last day".
 * The clock still does one job — ordering the history the ledger is seeded
 * with, so a run never repeats what the user's feed already shows.
 *
 * Degradation is deliberate and never a lie:
 *   - a product inside its window scores worse than any product outside it;
 *   - if EVERY product is inside its window (tiny catalogue, 13 posts/day) the
 *     least-recently-used product wins — rotation, not stalling;
 *   - a product with no ad for the requested media type is not a candidate at
 *     all, so a photo slot can never come out as a video (or vice versa).
 *
 * Kept out of postPlanner.ts (which imports the Convex runtime) so the
 * rotation contract can be unit-tested in isolation — same split as
 * adMediaPolicy.ts / trendFetchPolicy.ts.
 */

/** A product that can serve one lane, with the ad assets it owns for it. */
export interface RotationCandidate {
  productId: string;
  assets: string[];
  /**
   * PERSISTED round-robin cursor for THIS lane (distributorProducts.
   * imageCursor / videoCursor): the next asset to serve is
   * `assets[cursor % assets.length]`.
   *
   * Why not plain LRU: rotation state was re-seeded from only the newest 60
   * posts each run, and a product that serves photos once a fortnight falls
   * outside that window. Its assets then looked "never used", the tie-break
   * fell back to array order, and the FIRST image was re-served every single
   * run — measured at 11 of 50 images never shown after 16 weeks. A counter
   * that survives between runs is the only thing that guarantees every
   * uploaded file is eventually served, and it guarantees it in exactly
   * `assets.length` serves.
   *
   * When absent (tests, callers with no persisted state) the ledger LRU below
   * is used instead.
   */
  assetCursor?: number;
}

export type RotationMediaType = "image" | "video";

export interface RotationPick {
  productId: string;
  asset: string;
  mediaType: RotationMediaType;
  /**
   * Index of the file actually served. The planner advances the persisted
   * cursor from THIS index, not blindly from the old cursor: when the cursor
   * skipped past a recently-used file, the next post must continue after the
   * file that really went out.
   */
  assetIndex?: number;
}

/**
 * The ledger. Plain records (not Maps) so it stays structurally clonable and
 * trivially assertable in tests.
 */
export interface RotationLedger {
  /** Pick index of each product's last use. */
  productLastPick: Record<string, number>;
  /**
   * Pick index of each product's last use IN A GIVEN LANE — `${mediaType}:${productId}`.
   *
   * WHY A SECOND, LANE-SCOPED MAP: with a hard one-post-a-day rule, product
   * recency measured across BOTH lanes starves the photo lane. A product that
   * owns a video posts almost every day in the 8 video slots, so its GLOBAL
   * recency always looks fresh and it never wins a photo slot — measured at
   * 6-8 photo serves per 16 weeks for dual-lane products versus ~82 for
   * photo-only ones, i.e. their photos barely rotated at all. Ranking a photo
   * slot on "when did this product last run a PHOTO" (and a video slot on
   * videos) hands each lane its own fair share of the day.
   *
   * An entry whose media type is unknown (a caller or legacy row that did not
   * say) is recorded against BOTH lanes: ambiguous history must count as
   * "used", never as "never used", or it would wrongly look brand new.
   */
  productMediaLastPick: Record<string, number>;
  /** Pick index of each ad file's last use. */
  assetLastPick: Record<string, number>;
  /** How many picks have been recorded (seeded history included). */
  picks: number;
}

/** One real post, as the ledger history sees it. */
export interface RotationSeedEntry {
  productId?: string | null;
  asset?: string | null;
  mediaType?: RotationMediaType | null;
  at?: number | null;
}

export function createRotationLedger(
  seed?: Partial<RotationLedger> | null,
): RotationLedger {
  return {
    productLastPick: { ...(seed?.productLastPick ?? {}) },
    productMediaLastPick: { ...(seed?.productMediaLastPick ?? {}) },
    assetLastPick: { ...(seed?.assetLastPick ?? {}) },
    picks: seed?.picks ?? 0,
  };
}

/** Drop empty/blank entries so a stray "" never becomes the chosen media. */
export function cleanAssets(urls: unknown): string[] {
  if (!Array.isArray(urls)) return [];
  return urls.filter((u): u is string => typeof u === "string" && u.trim().length > 0);
}

/** Record one pick against the ledger. Callers must fill the slots in order. */
export function recordRotationUse(
  ledger: RotationLedger,
  pick: Pick<RotationPick, "productId" | "asset"> & { mediaType?: RotationMediaType },
): void {
  ledger.picks += 1;
  ledger.productLastPick[pick.productId] = ledger.picks;
  ledger.assetLastPick[pick.asset] = ledger.picks;
  if (pick.mediaType) {
    ledger.productMediaLastPick[mediaKey(pick.mediaType, pick.productId)] = ledger.picks;
  } else {
    // Unknown lane: count it in both, so ambiguous history never looks new.
    ledger.productMediaLastPick[mediaKey("image", pick.productId)] = ledger.picks;
    ledger.productMediaLastPick[mediaKey("video", pick.productId)] = ledger.picks;
  }
}

/** Ledger key for "product X's last run in lane Y". */
function mediaKey(mediaType: RotationMediaType, productId: string): string {
  return `${mediaType}:${productId}`;
}

/**
 * The product of the immediately preceding pick, if the ledger has one.
 * Its `productLastPick` equals the current pick count, because every pick
 * increments `picks` as it is recorded.
 */
export function previousPickId(ledger: RotationLedger): string | null {
  for (const [productId, lastPick] of Object.entries(ledger.productLastPick)) {
    if (lastPick === ledger.picks) return productId;
  }
  return null;
}

/**
 * Seed the ledger from what the user ALREADY has in the feed, so the first
 * slot of a planning run cannot re-serve the ad that went out an hour ago.
 * Entries are applied oldest-first, so the NEWEST post carries the highest
 * pick index — exactly as if this run had produced it.
 */
export function seedRotationFromPosts(
  ledger: RotationLedger,
  posts: RotationSeedEntry[],
): RotationLedger {
  const usable = (posts ?? [])
    .filter((p) => !!p && typeof p.at === "number" && Number.isFinite(p.at))
    .sort((a, b) => (a.at as number) - (b.at as number));
  for (const post of usable) {
    if (post.productId) {
      recordRotationUse(ledger, {
        productId: post.productId,
        asset: post.asset ?? post.productId,
        mediaType: post.mediaType ?? undefined,
      });
    }
  }
  return ledger;
}

export interface RotationOptions {
  /**
   * How many PICKS a product / ad asset stays off the board for. The planner
   * passes one day's worth of slots, which is a strong "not twice in one day"
   * preference — but only a preference. It ranks an already-used product
   * below an unused one; on the real catalogue it still repeated a product
   * twice in one day (probe: 2 days in 22) whenever the lane ran short of
   * fresh candidates. The hard rule is `blockedProductIds` below.
   */
  window: number;
  /**
   * Deterministic tie-break cursor, advanced once per slot. Not random: a
   * distributor's week must not reshuffle between re-runs.
   */
  rotationIndex?: number;
  /**
   * OWNER'S HARD RULE: products that already served on the calendar day being
   * filled (see `createDayUseTracker`). They are removed from the candidate
   * pool entirely — not merely ranked lower — so a user can never be shown the
   * same product twice in one day, and therefore never on two platforms in
   * one day either.
   *
   * Falls back to the full lane ONLY when every candidate is blocked (a
   * catalogue smaller than the day's slot count). A repeated product is a
   * worse outcome than a slot that never ships.
   */
  blockedProductIds?: ReadonlySet<string> | null;

  /**
   * Products that have ALREADY served twice on the day being filled (only
   * relevant when the catalogue is smaller than the day's slot count and the
   * hard one-post-a-day rule runs out of fresh candidates). They are skipped
   * while any candidate on its first repeat remains, so the unavoidable
   * repeats spread evenly — "at most two posts of one product per day"
   * whenever products × 2 covers the day. Dropped last of the gates, just
   * before ranking, so every earlier expansion re-narrows here first.
   */
  twiceUsedIds?: ReadonlySet<string> | null;
  /**
   * Products held back so ANOTHER lane can still fill its slots today — the
   * video lane the photo slots would otherwise drain (see `exclusionsForSlot`).
   *
   * Ordered strictly after the day rule: dropped as soon as no unreserved
   * candidate remains, and never allowed to make the day rule fail.
   */
  reservedProductIds?: ReadonlySet<string> | null;
}

/** Nairobi is UTC+3 all year (no DST) — "one day" means one Kenyan day. */
export const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The Kenyan calendar day containing `at`. All plan slots (09:00–19:00 NBT) share it. */
export function nairobiDayKey(at: number): number {
  return Math.floor((at + NAIROBI_OFFSET_MS) / DAY_MS);
}

/** One already-scheduled / already-published post, as the day tracker sees it. */
export interface DayUseEntry {
  productId?: string | null;
  at?: number | null;
}

/**
 * Tracks WHICH product served on WHICH Kenyan day, so the planner can enforce
 * "no product twice in a day" as a hard exclusion rather than a ranking hint.
 *
 * Seeded from the posts already in the feed (published AND upcoming), then
 * marked as this run fills slots. The day key is independent of the pick
 * counter on purpose: a post scheduled for TOMORROW must not block today.
 */
export interface DayUseTracker {
  /** Products that already served on the day containing `at` — pass straight to `blockedProductIds`. */
  blockedFor(at: number): ReadonlySet<string> | null;
  /**
   * Serve counts for the day containing `at`. The planner uses this so a
   * catalogue smaller than the day's slot count spreads its unavoidable
   * repeats evenly instead of heaping extra posts on one unlucky product —
   * with the story slot added, 14 slots over 8 products means every product
   * may serve twice, but nobody needs three.
   */
  countsFor(at: number): ReadonlyMap<string, number>;
  /** Record that `productId` now serves at `at`. */
  mark(productId: string, at: number): void;
}

export function createDayUseTracker(seed?: DayUseEntry[] | null): DayUseTracker {
  const byDay = new Map<number, Map<string, number>>();
  const add = (productId: string, at: number): void => {
    if (!productId || !Number.isFinite(at)) return;
    const day = nairobiDayKey(at);
    let map = byDay.get(day);
    if (!map) {
      map = new Map<string, number>();
      byDay.set(day, map);
    }
    map.set(productId, (map.get(productId) ?? 0) + 1);
  };
  for (const entry of seed ?? []) {
    if (!entry || typeof entry.productId !== "string" || !entry.productId) continue;
    add(entry.productId, entry.at as number);
  }
  return {
    blockedFor: (at) => {
      if (!Number.isFinite(at)) return null;
      const map = byDay.get(nairobiDayKey(at));
      return map ? new Set(map.keys()) : null;
    },
    countsFor: (at) => {
      if (!Number.isFinite(at)) return new Map();
      return byDay.get(nairobiDayKey(at)) ?? new Map();
    },
    mark: add,
  };
}

/**
 * THE SECOND HALF OF THE SAME RULE — WHY A PHOTO SLOT MUST LEAVE THE VIDEO
 * LANE ALONE.
 *
 * The premium plan runs 8 video slots a day but a distributor may own as few
 * as 9 video ads, and most of those products also own a photo. If the photo
 * lane is free to take them, it spends them in the morning and the evening
 * reels find the lane empty — the only way to fill them then is a product
 * that already ran today, which breaks rule 1.
 *
 * So a non-video slot may take a video-lane product only while the video lane
 * still has one to spare AFTER this pick:
 *
 *     videoLaneSize - usedToday - 1 >= video slots still to fill today
 *
 * Otherwise the video lane is RESERVED for its own slots and the photo slot
 * picks from the photo-only products. The reserve is a preference, not a rule
 * — `pickRotatedAd` drops it before it ever drops the day rule.
 */
export interface SlotExclusions {
  /** Already served today — the hard rule. */
  dayBlocked: ReadonlySet<string> | null;
  /** Held back for another lane today — dropped first under pressure. */
  reserved: ReadonlySet<string> | null;
}

export function exclusionsForSlot(input: {
  /** Products already served on the Kenyan day being filled. */
  dayBlocked?: ReadonlySet<string> | null;
  mediaType: RotationMediaType;
  /** Every product id in the VIDEO lane (they may also serve photos). */
  videoLaneIds: ReadonlySet<string>;
  /** How many video slots remain today AFTER this one. */
  remainingVideoSlots: number;
}): SlotExclusions {
  const dayBlocked = input.dayBlocked ?? null;
  if (input.mediaType === "video") return { dayBlocked, reserved: null };
  if (input.videoLaneIds.size === 0) return { dayBlocked, reserved: null };

  let usedVideo = 0;
  if (dayBlocked) for (const id of input.videoLaneIds) if (dayBlocked.has(id)) usedVideo++;

  // One product of slack: this pick may itself be a video-lane product, and
  // after it the lane must still cover every video slot left today.
  if (input.videoLaneIds.size - usedVideo - 1 >= input.remainingVideoSlots) {
    return { dayBlocked, reserved: null }; // spare video products — take one
  }
  return { dayBlocked, reserved: input.videoLaneIds };
}

/**
 * Ranking tuple, lowest wins:
 *   [globalInWindow, laneInWindow, assetInWindow, -laneAge, -assetAge, priorityIndex]
 *
 * Global freshness decides who opens a new day; inside a day — where the hard
 * one-post-a-day rule has already removed everyone who served — the photo and
 * video lanes each rank on THEIR OWN history, so a product that posts daily as
 * a video still gets its photos out.
 *
 * LANE-FAIRNESS OVERRIDE (measured, not theoretical): global freshness is
 * only allowed to decide between candidates whose LANE ages are comparable.
 * With the story slot added to the premium day, the old global-first order
 * let products that do not own a video-drain (photo-only products cycle in
 * and out of the global window every day) out-rank a dual-lane product whose
 * PHOTO lane was massively starved — measured at ZERO photo serves over six
 * weeks for products that owned photos and post daily as videos. When a
 * candidate's lane age is at least the window beyond everyone else's, the
 * lane deficit decides BEFORE global freshness — the whole point of the
 * one-post-a-day rule is a fair spread, not a permanent deference.
 *
 * WHY A TUPLE AND NOT A PENALTY SUM: with the real catalogue only 8 products
 * own a video ad and the premium plan runs 8 video slots a day, so that lane is
 * saturated and every candidate is inside the window most of the time. A
 * penalty sum fell back to the priority order there and could hand the same
 * product to two consecutive slots. Ranking strictly least-recently-used first
 * makes the saturated lane a clean round-robin instead: with N candidates the
 * Nth pick can never be the one just made, so consecutive slots always differ
 * as long as the lane has more than one product.
 */
type Rank = [number, number, number, number, number, number, number];

function isBetter(candidate: Rank, best: Rank): boolean {
  for (let i = 0; i < candidate.length; i++) {
    if (candidate[i] !== best[i]) return candidate[i] < best[i];
  }
  return false;
}

/** How a product / ad asset ranks: in-window first, then oldest use first. */
function usageRank(
  lastPick: number | undefined,
  picks: number,
  window: number,
): [penalty: number, age: number] {
  if (lastPick === undefined) return [0, Number.MAX_SAFE_INTEGER]; // never used — best
  const age = picks - lastPick;
  return [age <= window ? 1 : 0, age];
}

interface CandidateAssetChoice {
  asset: string;
  index: number;
  /** True only when this file has NEVER been served before. */
  unseen: boolean;
}

/**
 * Pick the best file for ONE candidate.
 *
 * The persisted cursor is the starting point, not a blind answer. Walk forward
 * to the first file that has NEVER been served; only when every file has been
 * served fall back to the first file outside the recent window. This is the
 * difference between "every uploaded video eventually rotates" and the real
 * production failure: a product with one video re-served the same file, while
 * products with 5-7 videos left most of them unused because the cursor's next
 * file happened to be recent.
 *
 * When every file has been served, keep the cursor file. A saturated lane must
 * still fill its slot instead of stalling; the caller's gate may then pick a
 * different product that still has an unseen file.
 */
function chooseCandidateAsset(
  candidate: RotationCandidate,
  ledger: RotationLedger,
  window: number,
): CandidateAssetChoice {
  const assets = cleanAssets(candidate.assets);
  if (typeof candidate.assetCursor === "number") {
    const len = assets.length;
    const start = ((Math.trunc(candidate.assetCursor) % len) + len) % len;
    let firstFresh = -1;
    for (let offset = 0; offset < len; offset++) {
      const index = (start + offset) % len;
      const lastPick = ledger.assetLastPick[assets[index]];
      if (lastPick === undefined) return { asset: assets[index], index, unseen: true };
      const rank = usageRank(lastPick, ledger.picks, window);
      if (firstFresh < 0 && rank[0] === 0) firstFresh = index;
    }
    if (firstFresh >= 0) return { asset: assets[firstFresh], index: firstFresh, unseen: false };
    return { asset: assets[start], index: start, unseen: false };
  }

  let unseenIndex = -1;
  let bestIndex = 0;
  let bestRank: [number, number] = [2, Number.MAX_SAFE_INTEGER];
  for (let index = 0; index < assets.length; index++) {
    const lastPick = ledger.assetLastPick[assets[index]];
    if (lastPick === undefined) {
      unseenIndex = index;
      break;
    }
    const rank = usageRank(lastPick, ledger.picks, window);
    if (rank[0] < bestRank[0] || (rank[0] === bestRank[0] && rank[1] > bestRank[1])) {
      bestRank = rank;
      bestIndex = index;
    }
  }
  if (unseenIndex >= 0) {
    return { asset: assets[unseenIndex], index: unseenIndex, unseen: true };
  }
  return { asset: assets[bestIndex], index: bestIndex, unseen: false };
}

/**
 * Choose the product + ad asset for ONE slot and record it on the ledger.
 * Returns null when the lane has no candidate with an ad (the caller skips the
 * slot honestly — it never downgrades to an official photo).
 */
export function pickRotatedAd(
  ledger: RotationLedger,
  candidates: RotationCandidate[],
  mediaType: RotationMediaType,
  options: RotationOptions,
): RotationPick | null {
  const lane = (Array.isArray(candidates) ? candidates : []).filter(
    (c): c is RotationCandidate =>
      !!c && typeof c.productId === "string" && c.productId.length > 0 && cleanAssets(c.assets).length > 0,
  );
  if (lane.length === 0) return null;

  const window = Number.isFinite(options.window) ? Math.max(0, Math.trunc(options.window)) : 0;

  // THREE GATES, IN ORDER.
  //   0. "never the one we just took" — applied ONLY when nothing in the lane
  //      is globally fresh. When something is fresh, freshness wins anyway and
  //      the guard would only cost something: a product that has gone the
  //      longest without running in THIS lane is exactly the one the owner
  //      wants served next (its photos are the ones not rotating), and it is
  //      often also the product that closed yesterday — so an unconditional
  //      guard starved it forever (measured: one product with photos that
  //      never ran once in 4 weeks). With nothing fresh, every candidate is
  //      equal on freshness, so "anything but the one we just had" is the only
  //      signal left — and that is where it earns its keep.
  //   1. products that already served today are gone outright — the owner's
  //      "never twice in one day" rule;
  //   2. products held back for the video lane are gone while any candidate
  //      outside the reserve remains (the reserve is a preference — it must
  //      never be able to empty a slot);
  //   only when a gate empties the pool do we keep the previous pool: a
  //   catalogue smaller than the day's slots must still fill its slots.
  const dayBlocked = options.blockedProductIds;
  const reserved = options.reservedProductIds;
  let pool = lane;
  const assetChoices = new Map<string, CandidateAssetChoice>();
  for (const candidate of lane) {
    assetChoices.set(candidate.productId, chooseCandidateAsset(candidate, ledger, window));
  }
  const anyGloballyFresh = lane.some((c) => {
    const lastPick = ledger.productLastPick[c.productId];
    return lastPick === undefined || ledger.picks - lastPick > window;
  });
  const anyUnseenAsset =
    mediaType === "video" && lane.some((c) => assetChoices.get(c.productId)?.unseen);
  if (!anyGloballyFresh && !anyUnseenAsset) {
    const previous = previousPickId(ledger);
    if (previous) {
      const withoutPrevious = lane.filter((c) => c.productId !== previous);
      if (withoutPrevious.length > 0) pool = withoutPrevious;
    }
  }
  if (dayBlocked && dayBlocked.size > 0) {
    const fresh = pool.filter((c) => !dayBlocked.has(c.productId));
    if (fresh.length > 0) pool = fresh;
  }
  if (reserved && reserved.size > 0) {
    const free = pool.filter((c) => !reserved.has(c.productId));
    if (free.length > 0) pool = free;
  }
  // LAST gate: skip twice-used candidates while anyone is still on their
  // first repeat (see the option's doc). Runs after every earlier gate —
  // including the day-rule fallback — so a fallback pool is re-narrowed here
  // instead of heaping extra posts on whichever product aged out first.
  const twiceUsed = options.twiceUsedIds;
  if (twiceUsed && twiceUsed.size > 0) {
    const firstRepeat = pool.filter((c) => !twiceUsed.has(c.productId));
    if (firstRepeat.length > 0) pool = firstRepeat;
  }

  // FILE-FRESHNESS GATE (video lane): while any eligible product still has a
  // NEVER-SERVED video, a product whose next file has been served before does
  // not get the slot. This is a hard gate rather than another ranking term
  // because the production report was exact: a one-video product repeated
  // while other products had unseen uploads. If every eligible candidate has
  // already been served, keep the pool and fall back to the normal cursor
  // rotation so a small catalogue never goes silent. The photo lane stays on
  // the existing rotation: gating both lanes here concentrated photo slots on
  // the same products and used up their video days (the Betinah replay caught
  // it).
  const unseenAssetPool = pool.filter((c) => assetChoices.get(c.productId)?.unseen);
  if (mediaType === "video" && unseenAssetPool.length > 0) pool = unseenAssetPool;

  // Scan the priority-sorted lane in order, so `priorityIndex` (last tiebreak)
  // keeps engagement and recommendations meaningful when two products are
  // genuinely equally fresh.
  let best: RotationPick | null = null;
  let bestRank: Rank = [2, 2, 2, 2, 0, 0, Number.MAX_SAFE_INTEGER];

  // LANE-STARVATION MEASUREMENT (see the ranking comment above): the oldest
  // finite lane age in the pool, and whether anyone has never served in this
  // lane. A candidate is lane-starved when its own lane age trails the pool's
  // leader by at least one full window (a day of picks) — or it has never
  // served here at all while others have.
  let maxFiniteLaneAge = 0;
  let anyNeverInLane = false;
  for (const candidate of lane) {
    const lastPick = ledger.productMediaLastPick[mediaKey(mediaType, candidate.productId)];
    if (lastPick === undefined) {
      anyNeverInLane = true;
      continue;
    }
    const age = ledger.picks - lastPick;
    if (age > maxFiniteLaneAge) maxFiniteLaneAge = age;
  }
  const laneStarvationOf = (candidate: RotationCandidate): number => {
    // The override serves ONE purpose — spreading fair share across days among
    // products the day rule still allows. It must NEVER help a product that
    // already served today (a catalogue smaller than the day keeps day-blocked
    // candidates in the fallback pool): the day rule outweighs lane fairness,
    // so in that situation everyone's flag is equal and the ordinary ranking
    // decides. That keeps the "at most two posts of one product per day"
    // guarantee intact.
    if (dayBlocked && dayBlocked.size > 0 && dayBlocked.has(candidate.productId)) return 1;
    const lastPick = ledger.productMediaLastPick[mediaKey(mediaType, candidate.productId)];
    if (lastPick === undefined) return anyNeverInLane && maxFiniteLaneAge > 0 ? 0 : 1;
    const age = ledger.picks - lastPick;
    return maxFiniteLaneAge - age >= window ? 0 : 1;
  };

  for (let priorityIndex = 0; priorityIndex < pool.length; priorityIndex++) {
    const candidate = pool[priorityIndex];
    const choice = assetChoices.get(candidate.productId)!;
    const asset = choice.asset;

    // Rank the asset we are ABOUT to serve, so a product whose next file just
    // ran still sits below one whose file is fresh — the same freshness signal
    // the LRU path derives while choosing.
    const assetRank = usageRank(ledger.assetLastPick[asset], ledger.picks, window);

    // Product freshness is measured IN THIS LANE (see productMediaLastPick):
    // a photo slot compares photo history, a video slot video history.
    const laneRank = usageRank(
      ledger.productMediaLastPick[mediaKey(mediaType, candidate.productId)],
      ledger.picks,
      window,
    );
    // …while global freshness comes first among the NOT-starved candidates, so
    // the first slots of a new day go to a product that had a full day off —
    // that is what keeps 19:00 yesterday from rolling straight into 09:00
    // today. A catastrophic lane deficit (the starved flag below) outranks
    // even that: fairness inside the lane is the deeper promise.
    const globalRank = usageRank(ledger.productLastPick[candidate.productId], ledger.picks, window);
    const rank: Rank = [
      laneStarvationOf(candidate),
      globalRank[0],
      laneRank[0],
      assetRank[0],
      -laneRank[1],
      -assetRank[1],
      priorityIndex,
    ];
    if (isBetter(rank, bestRank)) {
      bestRank = rank;
      best = {
        productId: candidate.productId,
        asset,
        mediaType,
        assetIndex: choice.index,
      };
    }
  }

  if (!best) return null;
  recordRotationUse(ledger, best);
  return best;
}