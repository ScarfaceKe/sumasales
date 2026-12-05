import { describe, expect, it } from "vitest";
import {
  buildReferralLink,
  isValidReferralCode,
  normaliseReferralCode,
  referralCodeForStore,
} from "../convex/referralPolicy";

const store = {
  _id: "nd7666jycbsdabzpr41dsx1sv18gg7rv",
  storeSlug: "tomdaktari",
};

describe("referral policy", () => {
  it("gives every store a deterministic, readable code", () => {
    const code = referralCodeForStore(store);
    expect(code).toBe("SUMAV18GG7RV");
    expect(code).toMatch(/^[A-Z0-9]+$/);
    expect(referralCodeForStore(store)).toBe(code);
  });

  it("normalises and validates only this store's code", () => {
    const code = referralCodeForStore(store);
    expect(normaliseReferralCode(` ${code.toLowerCase()} `)).toBe(code);
    expect(isValidReferralCode(code, store)).toBe(true);
    expect(isValidReferralCode("SOMEONE-ELSE", store)).toBe(false);
    expect(isValidReferralCode("", store)).toBe(false);
  });

  it("builds a URL-encoded referral link", () => {
    const link = buildReferralLink({
      baseUrl: "https://sumasales.co.ke/",
      storeSlug: "tom daktari",
      code: "TOM1234",
    });
    expect(link).toBe("https://sumasales.co.ke/store/tom%20daktari?ref=TOM1234");
  });
});
