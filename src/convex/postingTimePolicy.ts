/**
 * BEST-TIME EMPLOYEE — deterministic learning policy.
 *
 * This is the brain behind the daily posting-time routine. It is deliberately
 * pure so the experiment can be tested without a clock, database or network.
 *
 * The employee starts from a defensible evening slot (19:00 Nairobi), then:
 *   1. reads measured views and WhatsApp clicks for the store's published
 *      posts, grouped by the Nairobi hour they were scheduled for;
 *   2. keeps a slot that reaches the target click-through rate;
 *   3. moves to the best measured slot when the current one underperforms;
 *   4. otherwise tests the next slot after enough posts, with a cooldown so it
 *      cannot thrash the schedule every day.
 *
 * It never counts a view without a measurement and never invents a click. A
 * post with no measured views is treated as unknown, not as a zero.
 */

export const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

export const POSTING_CANDIDATES = [
  { hourEat: 7, minuteEat: 30 },
  { hourEat: 10, minuteEat: 0 },
  { hourEat: 12, minuteEat: 30 },
  { hourEat: 17, minuteEat: 0 },
  { hourEat: 19, minuteEat: 0 },
  { hourEat: 20, minuteEat: 30 },
] as const;

export const DEFAULT_POSTING = { hourEat: 19, minuteEat: 0 } as const;
export const TARGET_CTR_PERCENT = 2.5;
export const LOOKBACK_DAYS = 45;
export const MIN_SAMPLE_POSTS = 3;
export const MIN_SAMPLE_VIEWS = 60;
export const MIN_BEST_POSTS = 2;
export const MIN_BEST_VIEWS = 40;
export const MIN_SHIFT_INTERVAL_MS = 3 * DAY_MS;
export const STABLE_REVIEW_MS = 7 * DAY_MS;
export const LEARNING_REVIEW_MS = 3 * DAY_MS;

export type PostingSource = "default" | "performance" | "paperclip";
export type PostingStatus = "learning" | "testing" | "stable";

export type PostingSample = {
  id: string;
  scheduledAt?: number;
  publishedAt?: number;
  views: number;
  taps: number;
};

export type PostingSlot = {
  hourEat: number;
  minuteEat: number;
  key: string;
  posts: number;
  views: number;
  taps: number;
  ctr: number;
};

export type PostingDecision = {
  hourEat: number;
  minuteEat: number;
  label: string;
  source: PostingSource;
  reason: string;
  status: PostingStatus;
  samples: number;
  views: number;
  taps: number;
  ctr: number;
  targetCtr: number;
  changed: boolean;
  nextReviewAt: number;
};

export type PostingDecisionInput = {
  now: number;
  currentHour?: number;
  currentMinute?: number;
  samples: PostingSample[];
  lastShiftedAt?: number;
  lastEvaluatedAt?: number;
  stable?: boolean;
  force?: boolean;
};

function safeNumber(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function eatClock(timestamp: number): {
  hourEat: number;
  minuteEat: number;
  dateKey: string;
} {
  const local = new Date(timestamp + EAT_OFFSET_MS);
  return {
    hourEat: local.getUTCHours(),
    minuteEat: local.getUTCMinutes(),
    dateKey: local.toISOString().slice(0, 10),
  };
}

export function postingKey(hourEat: number, minuteEat: number): string {
  return `${hourEat}:${String(minuteEat).padStart(2, "0")}`;
}

export function postingLabel(hourEat: number, minuteEat: number): string {
  return `${String(hourEat).padStart(2, "0")}:${String(minuteEat).padStart(2, "0")} EAT`;
}

export function normalisePostingClock(
  hour?: number,
  minute?: number,
): { hourEat: number; minuteEat: number } {
  const h = typeof hour === "number" && Number.isInteger(hour) ? hour : DEFAULT_POSTING.hourEat;
  const m = typeof minute === "number" && Number.isInteger(minute) ? minute : DEFAULT_POSTING.minuteEat;
  if (h < 0 || h > 23 || m < 0 || m > 59) return { ...DEFAULT_POSTING };
  return { hourEat: h, minuteEat: m };
}

/** Group measured posts by their scheduled Nairobi clock slot. */
export function summarisePostingSamples(
  samples: PostingSample[],
  now: number,
): PostingSlot[] {
  const since = now - LOOKBACK_DAYS * DAY_MS;
  const groups = new Map<string, PostingSlot>();

  for (const sample of samples) {
    const at = sample.scheduledAt ?? sample.publishedAt;
    if (!at || at > now || at < since) continue;
    const views = Math.max(0, safeNumber(sample.views));
    // No measured impressions means the post cannot tell us which time
    // performs. It is unknown, not a zero-CTR result.
    if (views <= 0) continue;
    const taps = Math.max(0, safeNumber(sample.taps));
    const clock = eatClock(at);
    const key = postingKey(clock.hourEat, clock.minuteEat);
    const current = groups.get(key);
    if (current) {
      current.posts += 1;
      current.views += views;
      current.taps += taps;
      current.ctr = current.views > 0 ? (current.taps / current.views) * 100 : 0;
    } else {
      groups.set(key, {
        hourEat: clock.hourEat,
        minuteEat: clock.minuteEat,
        key,
        posts: 1,
        views,
        taps,
        ctr: views > 0 ? (taps / views) * 100 : 0,
      });
    }
  }

  return [...groups.values()]
    .map((slot) => ({ ...slot, ctr: Number(slot.ctr.toFixed(2)) }))
    .sort((a, b) => b.ctr - a.ctr || b.views - a.views);
}

function sameSlot(
  a: { hourEat: number; minuteEat: number },
  b: { hourEat: number; minuteEat: number },
): boolean {
  return a.hourEat === b.hourEat && a.minuteEat === b.minuteEat;
}

function nextCandidate(
  current: { hourEat: number; minuteEat: number },
): { hourEat: number; minuteEat: number } {
  const currentIndex = POSTING_CANDIDATES.findIndex((slot) => sameSlot(slot, current));
  if (currentIndex >= 0) return POSTING_CANDIDATES[(currentIndex + 1) % POSTING_CANDIDATES.length];
  const next = POSTING_CANDIDATES.find(
    (slot) => slot.hourEat > current.hourEat ||
      (slot.hourEat === current.hourEat && slot.minuteEat > current.minuteEat),
  );
  return next ?? POSTING_CANDIDATES[0];
}

function makeDecision(args: {
  now: number;
  clock: { hourEat: number; minuteEat: number };
  source: PostingSource;
  reason: string;
  status: PostingStatus;
  slot?: PostingSlot;
  changed: boolean;
  samples: number;
}): PostingDecision {
  const slot = args.slot;
  return {
    ...args.clock,
    label: postingLabel(args.clock.hourEat, args.clock.minuteEat),
    source: args.source,
    reason: args.reason,
    status: args.status,
    samples: slot?.posts ?? args.samples,
    views: slot?.views ?? 0,
    taps: slot?.taps ?? 0,
    ctr: slot?.ctr ?? 0,
    targetCtr: TARGET_CTR_PERCENT,
    changed: args.changed,
    nextReviewAt:
      args.now + (args.status === "stable" ? STABLE_REVIEW_MS : LEARNING_REVIEW_MS),
  };
}

/**
 * Decide the next posting slot for one store.
 *
 * The output is intentionally conservative: a bad-looking sample needs both
 * measured views and enough posts before it can move a seller's schedule.
 */
export function decidePostingWindow(input: PostingDecisionInput): PostingDecision {
  const now = input.now;
  const current = normalisePostingClock(input.currentHour, input.currentMinute);
  const slots = summarisePostingSamples(input.samples, now);
  const totalPosts = input.samples.filter((sample) => {
    const at = sample.scheduledAt ?? sample.publishedAt;
    return !!at && at <= now && at >= now - LOOKBACK_DAYS * DAY_MS && sample.views > 0;
  }).length;
  const currentSlot = slots.find((slot) => sameSlot(slot, current));
  const best = slots.find(
    (slot) =>
      slot.posts >= MIN_BEST_POSTS &&
      slot.views >= MIN_BEST_VIEWS &&
      slot.ctr > 0,
  );

  const shiftedRecently =
    !!input.lastShiftedAt &&
    now - input.lastShiftedAt < MIN_SHIFT_INTERVAL_MS &&
    !input.force;

  if (input.stable && !input.force && input.lastEvaluatedAt) {
    if (now - input.lastEvaluatedAt < STABLE_REVIEW_MS) {
      return makeDecision({
        now,
        clock: current,
        source: "performance",
        reason: `Stable at ${postingLabel(current.hourEat, current.minuteEat)}. The next review is in ${Math.max(
          1,
          Math.ceil((STABLE_REVIEW_MS - (now - input.lastEvaluatedAt)) / DAY_MS),
        )} day(s).`,
        status: "stable",
        slot: currentSlot,
        changed: false,
        samples: totalPosts,
      });
    }
  }

  if (shiftedRecently) {
    return makeDecision({
      now,
      clock: current,
      source: currentSlot ? "performance" : "default",
      reason: `Testing ${postingLabel(current.hourEat, current.minuteEat)} before the next change. The employee waits at least three days so one unusual post cannot move the schedule.`,
      status: currentSlot ? "testing" : "learning",
      slot: currentSlot,
      changed: false,
      samples: totalPosts,
    });
  }

  if (totalPosts < MIN_SAMPLE_POSTS || !currentSlot || currentSlot.views < MIN_SAMPLE_VIEWS) {
    if (best && !sameSlot(best, current) && totalPosts >= MIN_SAMPLE_POSTS) {
      return makeDecision({
        now,
        clock: { hourEat: best.hourEat, minuteEat: best.minuteEat },
        source: "performance",
        reason: `Measured ${best.posts} posts at ${postingLabel(best.hourEat, best.minuteEat)}: ${best.taps} WhatsApp taps from ${best.views} views (${best.ctr.toFixed(1)}%). Starting there because the store's own data is stronger than the default.`,
        status: "testing",
        slot: best,
        changed: !sameSlot(best, current),
        samples: totalPosts,
      });
    }
    return makeDecision({
      now,
      clock: current,
      source: best ? "performance" : "default",
      reason: `Learning ${postingLabel(current.hourEat, current.minuteEat)}. ${currentSlot?.posts ?? 0} measured post${(currentSlot?.posts ?? 0) === 1 ? "" : "s"} and ${currentSlot?.views ?? 0} views at this slot; the employee needs ${MIN_SAMPLE_POSTS} posts and ${MIN_SAMPLE_VIEWS} measured views before it moves your slot.`,
      status: "learning",
      slot: currentSlot,
      changed: false,
      samples: totalPosts,
    });
  }

  if (currentSlot.ctr >= TARGET_CTR_PERCENT) {
    return makeDecision({
      now,
      clock: current,
      source: "performance",
      reason: `Keeping ${postingLabel(current.hourEat, current.minuteEat)}. It is producing ${currentSlot.taps} WhatsApp taps from ${currentSlot.views} measured views (${currentSlot.ctr.toFixed(1)}%), above the ${TARGET_CTR_PERCENT.toFixed(1)}% target.`,
      status: "stable",
      slot: currentSlot,
      changed: false,
      samples: totalPosts,
    });
  }

  if (best && !sameSlot(best, current) && best.ctr >= TARGET_CTR_PERCENT && best.ctr >= currentSlot.ctr * 1.2) {
    return makeDecision({
      now,
      clock: { hourEat: best.hourEat, minuteEat: best.minuteEat },
      source: "performance",
      reason: `${postingLabel(current.hourEat, current.minuteEat)} is below target at ${currentSlot.ctr.toFixed(1)}%. Moving to ${postingLabel(best.hourEat, best.minuteEat)}, which measured ${best.ctr.toFixed(1)}% from ${best.views} views.`,
      status: "testing",
      slot: best,
      changed: true,
      samples: totalPosts,
    });
  }

  if (currentSlot.posts >= 6) {
    const next = nextCandidate(current);
    return makeDecision({
      now,
      clock: next,
      source: "performance",
      reason: `${postingLabel(current.hourEat, current.minuteEat)} is still below the ${TARGET_CTR_PERCENT.toFixed(1)}% target after ${currentSlot.posts} posts (${currentSlot.ctr.toFixed(1)}%). Testing ${postingLabel(next.hourEat, next.minuteEat)} next.`,
      status: "testing",
      slot: currentSlot,
      changed: true,
      samples: totalPosts,
    });
  }

  return makeDecision({
    now,
    clock: current,
    source: "performance",
    reason: `Testing ${postingLabel(current.hourEat, current.minuteEat)}. ${currentSlot.taps} WhatsApp taps from ${currentSlot.views} views so far; the employee will move it if it stays below target after ${MIN_SAMPLE_POSTS} posts.`,
    status: "testing",
    slot: currentSlot,
    changed: false,
    samples: totalPosts,
  });
}

/** A compact current-slot summary for the dashboard. */
export function postingSlotSummary(
  samples: PostingSample[],
  hour: number,
  minute: number,
  now: number,
): PostingSlot | null {
  return (
    summarisePostingSamples(samples, now).find(
      (slot) => slot.hourEat === hour && slot.minuteEat === minute,
    ) ?? null
  );
}
