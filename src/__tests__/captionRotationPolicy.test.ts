import { describe, it, expect } from "vitest";
import {
  markCaptionUsed,
  pickLeastRecentlyUsedCaption,
  type CaptionRotationRow,
} from "../convex/captionRotationPolicy";

/**
 * OWNER'S CAPTION + HASHTAG RECYCLING RULE.
 *
 * He uploaded 76 caption rows across 16 products — every row carries its own
 * caption, its own hashtag line and its own CTA. The promise is that all of it
 * keeps circulating: the next post must NOT carry the caption (and therefore
 * the tags) the previous post carried.
 *
 * The publisher calls `pickLeastRecentlyUsedCaption` before every post and
 * `markCaptionUsed` after it ships, so these two functions ARE the guarantee.
 */

interface Row extends CaptionRotationRow {
  id: string;
  caption: string;
  hashtags: string[];
}

function library(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `row-${i}`,
    caption: `Caption variant ${i}`,
    hashtags: [`#variant${i}`, `#tag${i}a`, `#tag${i}b`],
    lastUsedAt: null,
    usageCount: 0,
  }));
}

/** Replay the publisher: pick → ship → mark, `times` publishes in a row. */
function replay(rows: Row[], times: number, startMs = 1_000): { picked: Row[]; rows: Row[] } {
  const state = rows.map((r) => ({ ...r }));
  const picked: Row[] = [];
  let now = startMs;
  for (let i = 0; i < times; i++) {
    const choice = pickLeastRecentlyUsedCaption(state);
    if (!choice) break;
    picked.push(choice);
    const next = markCaptionUsed(choice, now);
    choice.lastUsedAt = next.lastUsedAt;
    choice.usageCount = next.usageCount;
    now += 1_000;
  }
  return { picked, rows: state };
}

describe("caption rotation — every uploaded row gets its turn", () => {
  it("returns null only for an empty library (the AI fallback signal)", () => {
    expect(pickLeastRecentlyUsedCaption([])).toBeNull();
    expect(pickLeastRecentlyUsedCaption([] as Row[])).toBeNull();
    expect(pickLeastRecentlyUsedCaption(undefined as unknown as Row[])).toBeNull();
  });

  it("never ships the same row twice in a row", () => {
    const { picked } = replay(library(5), 40);
    expect(picked.length).toBe(40);
    for (let i = 1; i < picked.length; i++) {
      expect(picked[i].id, `post ${i} repeated ${picked[i].id}`).not.toBe(picked[i - 1].id);
    }
  });

  it("drains the whole library before coming back to the first row", () => {
    const five = library(5);
    const { picked } = replay(five, 5);
    expect(new Set(picked.map((r) => r.id)).size).toBe(5);
    // Sixth publish starts a second lap, on the row that opened the first.
    const { picked: lap2 } = replay(five, 6);
    expect(lap2[5].id).toBe(lap2[0].id);
    const times = new Map<string, number>();
    for (const row of lap2) times.set(row.id, (times.get(row.id) ?? 0) + 1);
    expect(times.get(lap2[0].id)).toBe(2); // only the lap-opener repeats so far
    for (const row of lap2.slice(1, 5)) expect(times.get(row.id)).toBe(1);
  });

  it("spreads evenly — nobody hogs the feed", () => {
    const { rows } = replay(library(5), 100);
    const counts = rows.map((r) => r.usageCount ?? 0);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    for (const c of counts) expect(c).toBe(20);
  });

  it("moves the hashtag line with the caption — no two posts carry the same tags", () => {
    const { picked } = replay(library(4), 12);
    for (let i = 1; i < picked.length; i++) {
      expect(picked[i].hashtags).not.toEqual(picked[i - 1].hashtags);
    }
    // All four tag sets actually go out inside four posts.
    const sets = new Set(picked.slice(0, 4).map((r) => r.hashtags.join(",")));
    expect(sets.size).toBe(4);
  });

  it("breaks a recency tie on whoever has shipped the fewest times", () => {
    const now = 5_000;
    const rows: Row[] = [
      { id: "a", caption: "a", hashtags: [], lastUsedAt: now, usageCount: 3 },
      { id: "b", caption: "b", hashtags: [], lastUsedAt: now, usageCount: 1 },
      { id: "c", caption: "c", hashtags: [], lastUsedAt: now, usageCount: 2 },
    ];
    expect(pickLeastRecentlyUsedCaption(rows)?.id).toBe("b");
  });

  it("treats a never-used row (no lastUsedAt at all) as the oldest", () => {
    const rows: Row[] = [
      { id: "used", caption: "u", hashtags: [], lastUsedAt: 900, usageCount: 1 },
      { id: "new", caption: "n", hashtags: [] },
    ];
    expect(pickLeastRecentlyUsedCaption(rows)?.id).toBe("new");
  });

  it("markCaptionUsed stamps recency and bumps usage without touching the row", () => {
    const row: Row = { id: "x", caption: "c", hashtags: [], lastUsedAt: 10, usageCount: 4 };
    const next = markCaptionUsed(row, 999);
    expect(next).toEqual({ lastUsedAt: 999, usageCount: 5 });
    expect(row.usageCount).toBe(4); // pure — the caller applies the patch
    expect(row.lastUsedAt).toBe(10);
  });

  it("survives a missing timestamp (a row saved before the field existed)", () => {
    const row = { usageCount: undefined, lastUsedAt: undefined };
    expect(markCaptionUsed(row, 1_234).usageCount).toBe(1);
    expect(markCaptionUsed(row, Number.NaN).lastUsedAt).toBeGreaterThan(0);
  });
});
