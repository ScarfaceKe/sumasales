import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  decidePostingWindow,
  postingLabel,
  summarisePostingSamples,
  type PostingSample,
} from "../convex/postingTimePolicy";

const NOW = Date.UTC(2026, 10, 3, 6, 43); // 09:43 EAT

function atEat(dayOffset: number, hour: number, minute = 0): number {
  return Date.UTC(2026, 10, 3 + dayOffset, hour - 3, minute);
}

function sample(
  id: string,
  dayOffset: number,
  hour: number,
  views: number,
  taps: number,
): PostingSample {
  return {
    id,
    scheduledAt: atEat(dayOffset, hour),
    views,
    taps,
  };
}

describe("best-time employee policy", () => {
  it("starts at the defensible evening default while it learns", () => {
    const decision = decidePostingWindow({
      now: NOW,
      samples: [],
    });
    expect(decision).toMatchObject({
      hourEat: 19,
      minuteEat: 0,
      source: "default",
      status: "learning",
      changed: false,
      targetCtr: 2.5,
    });
  });

  it("keeps a slot that is above the target click rate", () => {
    const decision = decidePostingWindow({
      now: NOW,
      currentHour: 19,
      currentMinute: 0,
      samples: [
        sample("a", -3, 19, 120, 4),
        sample("b", -2, 19, 80, 3),
        sample("c", -1, 19, 100, 3),
      ],
    });
    // Three posts / 300 views is enough evidence; 3.3% beats the 2.5% target.
    expect(decision.status).toBe("stable");
    expect(decision.hourEat).toBe(19);
    expect(decision.changed).toBe(false);
    expect(decision.views).toBe(300);
    expect(decision.ctr).toBeCloseTo(3.3, 1);
  });

  it("moves away from an underperforming slot when another hour is better", () => {
    const decision = decidePostingWindow({
      now: NOW,
      currentHour: 9,
      currentMinute: 0,
      samples: [
        sample("a", -3, 9, 100, 1),
        sample("b", -2, 9, 100, 1),
        sample("c", -1, 9, 100, 1),
        sample("d", -3, 19, 100, 5),
        sample("e", -2, 19, 100, 4),
        sample("f", -1, 19, 100, 5),
      ],
    });
    expect(decision.hourEat).toBe(19);
    expect(decision.source).toBe("performance");
    expect(decision.changed).toBe(true);
    expect(decision.reason).toMatch(/below target/i);
  });

  it("uses the store's own best measured hour when the current slot has no data", () => {
    const decision = decidePostingWindow({
      now: NOW,
      currentHour: 19,
      currentMinute: 0,
      samples: [
        sample("a", -3, 13, 100, 4),
        sample("b", -2, 13, 100, 4),
        sample("c", -1, 13, 100, 4),
      ],
    });
    expect(decision.hourEat).toBe(13);
    expect(decision.changed).toBe(true);
    expect(decision.source).toBe("performance");
  });

  it("waits three days before moving again", () => {
    const decision = decidePostingWindow({
      now: NOW,
      currentHour: 9,
      currentMinute: 0,
      lastShiftedAt: NOW - DAY_MS,
      samples: [
        sample("a", -3, 9, 100, 1),
        sample("b", -2, 9, 100, 1),
        sample("c", -1, 9, 100, 1),
        sample("d", -3, 19, 100, 5),
        sample("e", -2, 19, 100, 4),
        sample("f", -1, 19, 100, 5),
      ],
    });
    expect(decision.hourEat).toBe(9);
    expect(decision.changed).toBe(false);
    expect(decision.reason).toMatch(/waits at least three days/i);
  });

  it("ignores unmeasured posts instead of treating them as zero", () => {
    const slots = summarisePostingSamples(
      [
        { id: "a", scheduledAt: atEat(-1, 19), views: 0, taps: 0 },
        { id: "b", scheduledAt: atEat(-1, 19), views: 0, taps: 3 },
      ],
      NOW,
    );
    expect(slots).toHaveLength(0);

    const decision = decidePostingWindow({
      now: NOW,
      currentHour: 19,
      currentMinute: 0,
      samples: [{ id: "c", scheduledAt: atEat(-1, 19), views: 0, taps: 0 }],
    });
    expect(decision.status).toBe("learning");
    expect(decision.changed).toBe(false);
  });

  it("formats the Nairobi slot the seller sees", () => {
    expect(postingLabel(9, 5)).toBe("09:05 EAT");
    expect(postingLabel(19, 0)).toBe("19:00 EAT");
  });
});
