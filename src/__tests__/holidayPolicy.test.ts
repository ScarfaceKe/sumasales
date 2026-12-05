import { describe, expect, it } from "vitest";
import {
  buildHolidayPost,
  clampDiscountPercent,
  holidayPostKey,
  isEligibleHolidayProduct,
  nextHoliday,
  pickHolidayProduct,
} from "../convex/holidayPolicy";
import { findForbiddenHealthClaim } from "../convex/sumaGrowthPolicy";

const products = [
  { id: "p1", name: "Quad-Reishi", category: "Immune Booster" },
  { id: "p2", name: "4 in 1 Ginseng Coffee", category: "Coffee" },
  { id: "p3", name: "4 in 1 Cordyceps Coffee", category: "Coffee" },
  { id: "p4", name: "4 in 1 Reishi Coffee", category: "Coffee" },
  { id: "p5", name: "GymEffect Tablets", category: "Sport Fit" },
  { id: "p6", name: "Detoxilive Pro Oil", category: "Detox" },
];

describe("SumaGrowth holiday policy", () => {
  it("accepts only immune-boosting products and the three named coffees", () => {
    expect(products.map(isEligibleHolidayProduct)).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it("recognises verified immune products even when their category is generic", () => {
    for (const name of [
      "Quad-Reishi",
      "Pure & Broken Ganoderma Spores",
      "Refined Yunzhi Essence",
      "Vitamin C Chewable Tablet",
    ]) {
      expect(isEligibleHolidayProduct({ id: name, name, category: "BF Suma" })).toBe(true);
    }
    expect(
      isEligibleHolidayProduct({ id: "x", name: "Xpower Man Coffee", category: "BF Suma" }),
    ).toBe(false);
  });

  it("normalises the Cordiceps spelling and rejects unrelated coffee", () => {
    expect(
      isEligibleHolidayProduct({
        id: "x",
        name: "4 in 1 Cordiceps Coffee",
        category: "Coffee",
      }),
    ).toBe(true);
    expect(
      isEligibleHolidayProduct({
        id: "x",
        name: "Instant Cappuccino",
        category: "Coffee",
      }),
    ).toBe(false);
  });

  it("picks a different eligible product when the active campaign already has one", () => {
    const picked = pickHolidayProduct(products, "p1");
    expect(picked?.id).toBe("p2");
    expect(pickHolidayProduct([products[0]], "p1")).toBeNull();
    expect(pickHolidayProduct([products[4]], "p5")).toBeNull();
    expect(pickHolidayProduct([products[0]], null)?.id).toBe("p1");
  });

  it("finds the next Kenyan fixed-date holiday and schedules it at 10:30 Nairobi", () => {
    const upcoming = nextHoliday(Date.UTC(2026, 11, 1, 9, 0, 0), "Kenya");
    expect(upcoming?.holiday.name).toBe("Jamhuri Day");
    expect(upcoming?.dateKey).toBe("2026-12-12");
    // 10:30 EAT is 07:30 UTC.
    expect(new Date(upcoming!.scheduledAt).toISOString()).toBe("2026-12-12T07:30:00.000Z");
  });

  it("uses the right country calendar", () => {
    const uganda = nextHoliday(Date.UTC(2026, 9, 1, 9, 0, 0), "Uganda");
    expect(uganda?.holiday.name).toBe("Independence Day");
    expect(uganda?.dateKey).toBe("2026-10-09");
  });

  it("writes a safe discount post with a tracked store link", () => {
    const post = buildHolidayPost({
      storeName: "Tom's Store",
      holiday: { key: "jamhuri", name: "Jamhuri Day", month: 12, day: 12, countries: ["KE"] },
      dateKey: "2026-12-12",
      product: products[1],
      discountPercent: 10,
      storeUrl: "https://sumasales.co.ke/store/tom",
      referralCode: "TOMS1234",
    });
    expect(post.caption).toContain("10% off");
    expect(post.caption).toContain("4 in 1 Ginseng Coffee");
    expect(post.caption).toContain("utm_medium=holiday");
    expect(post.caption).toContain("ref=TOMS1234");
    expect(findForbiddenHealthClaim(post.caption)).toBeNull();
  });

  it("clamps discounts and builds a stable idempotency key", () => {
    expect(clampDiscountPercent(-3)).toBe(0);
    expect(clampDiscountPercent(99)).toBe(50);
    expect(clampDiscountPercent(12.6)).toBe(13);
    expect(holidayPostKey("store1", "2026-12-12")).toBe("holiday:store1:2026-12-12");
  });
});
