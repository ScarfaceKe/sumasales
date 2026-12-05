import { describe, it, expect } from "vitest";
import {
  rotateHashtags,
  activeAwarenessDays,
  AWARENESS_DAYS,
  nairobiDayIndex,
} from "../convex/hashtagRotationPolicy";

/**
 * HASHTAG ROTATION.
 *
 * Every auto post used to be written with the same two brand tags. These pins
 * hold three things the owner asked for: tags that are RELEVANT to the
 * product, awareness days that fire on their real date but never ALONE, and a
 * rotation that genuinely turns over instead of repeating one fixed set.
 */

const BRAND = ["#bfsuma", "#bfsumakenya"];
const D = (m: number, d: number) => Date.UTC(2026, m - 1, d, 10, 0, 0);

const JOINT = {
  name: "ArthroXtra",
  category: "Joint Health",
  benefits: ["Joint pain relief", "Sports recovery"],
  keyIngredients: ["Glucosamine"],
};
const ENERGY = {
  name: "Ginseng Coffee",
  category: "Energy",
  benefits: ["Low energy", "Male performance"],
  keyIngredients: ["Ginseng"],
};

describe("rotateHashtags — relevance, not decoration", () => {
  it("always leads with the product's own name", () => {
    expect(rotateHashtags(JOINT, D(7, 20), 1, { brand: BRAND })[0]).toBe("#Arthroxtra");
  });

  it("never puts a tag on a product it has nothing to do with", () => {
    // THE REGRESSION: tags were picked by rotation alone, so a JOINT product
    // came out carrying #DigestiveIssues and #EyeStrain.
    const tags = rotateHashtags(JOINT, D(7, 20), 5, { brand: BRAND }).map((t) => t.toLowerCase());
    expect(tags).not.toContain("#digestiveissues");
    expect(tags).not.toContain("#eyestrain");
    expect(tags).not.toContain("#hairloss");
    expect(tags).not.toContain("#pcossupport");
  });

  it("gives DIFFERENT products different, honest tags", () => {
    const joint = rotateHashtags(JOINT, D(7, 20), 1, { brand: BRAND });
    const energy = rotateHashtags(ENERGY, D(7, 20), 1, { brand: BRAND });
    expect(joint.join()).not.toBe(energy.join());
    // The joint product reaches the sports crowd; the energy product does not
    // pretend to be a joint supplement.
    expect(joint.some((t) => /recovery|running|football/i.test(t))).toBe(true);
    expect(energy.some((t) => /lowenergy|fitness|marathon/i.test(t))).toBe(true);
  });

  it("keeps the compulsory brand tags, and keeps them", () => {
    const tags = rotateHashtags(JOINT, D(7, 20), 1, { brand: BRAND });
    expect(tags).toContain("#bfsuma");
    expect(tags).toContain("#bfsumakenya");
  });

  it("is deterministic — same product, same day, same tags", () => {
    expect(rotateHashtags(JOINT, D(7, 20), 42, { brand: BRAND }))
      .toEqual(rotateHashtags(JOINT, D(7, 20), 42, { brand: BRAND }));
  });

  it("survives a missing product without throwing", () => {
    expect(() => rotateHashtags(null, D(7, 20), 1, { brand: BRAND })).not.toThrow();
    expect(() => rotateHashtags(undefined, D(7, 20), 1, { brand: BRAND })).not.toThrow();
  });
});

describe("awareness days — on the day, never alone", () => {
  it("activates inside its real date window only", () => {
    const onDay = activeAwarenessDays(D(10, 12)).map((d) => d.hashtag);
    expect(onDay).toContain("#WorldArthritisDay");
    // Far from any awareness date.
    const offDay = activeAwarenessDays(D(7, 20)).map((d) => d.hashtag);
    expect(offDay).not.toContain("#WorldArthritisDay");
  });

  it("never appears without the product's own tags underneath", () => {
    // OWNER'S RULE: tag the day, but not the day ALONE.
    for (const day of AWARENESS_DAYS) {
      const tags = rotateHashtags(JOINT, D(day.month, day.day), 1, { brand: BRAND });
      expect(tags.length).toBeGreaterThan(4);
      expect(tags[0]).toBe("#Arthroxtra");
      expect(tags.filter((t) => t.startsWith("#World") || t.startsWith("#International")).length)
        .toBeLessThanOrEqual(1);
    }
  });

  it("only tags a day the product actually relates to", () => {
    // A joint supplement must not claim World Diabetes Day.
    const jointTags = rotateHashtags(JOINT, D(11, 14), 1, { brand: BRAND });
    expect(jointTags).not.toContain("#WorldDiabetesDay");
    const sugar = { name: "GlucoCare", category: "Diabetes", benefits: ["Blood sugar"], keyIngredients: [] };
    expect(rotateHashtags(sugar, D(11, 14), 1, { brand: BRAND })).toContain("#WorldDiabetesDay");
  });
});

describe("rotation — the set genuinely turns over", () => {
  it("produces DIFFERENT tag sets on consecutive days", () => {
    // THE REGRESSION: the seed was a raw timestamp, which advances by
    // 86_400_000 per day — divisible by the band size, so the offset never
    // moved and every day came out identical.
    const days = [8, 9, 10, 11, 12, 13].map((d) =>
      rotateHashtags(JOINT, D(10, d), D(10, d), { brand: BRAND }).join(" "),
    );
    expect(new Set(days).size).toBeGreaterThan(3);
  });

  it("but never rotates AWAY from relevance", () => {
    for (let d = 8; d <= 20; d++) {
      const tags = rotateHashtags(JOINT, D(10, d), D(10, d), { brand: BRAND });
      expect(tags).toContain("#Arthroxtra");
      expect(tags.some((t) => /recovery|running|football|basketball/i.test(t))).toBe(true);
    }
  });

  it("the Nairobi day index advances by exactly one per day", () => {
    expect(nairobiDayIndex(D(10, 12)) + 1).toBe(nairobiDayIndex(D(10, 13)));
  });
});