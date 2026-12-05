import { describe, expect, it } from "vitest";
import { isStorefrontPath } from "../lib/storeRoutes";
import { storeProductPhotos } from "../lib/storeProductPhotos";

describe("storefront route detection", () => {
  it("recognises both premium storefront URL shapes and the confirmation page", () => {
    expect(isStorefrontPath("/store/dr_kim")).toBe(true);
    expect(isStorefrontPath("/store/contact-success")).toBe(true);
    expect(isStorefrontPath("/dr_kim")).toBe(true);
    expect(isStorefrontPath("/store/dr_kim/")).toBe(true);
    // React Router path matching is case-insensitive, so the chrome must be.
    expect(isStorefrontPath("/Store/dr_kim")).toBe(true);
    expect(isStorefrontPath("/Store/contact-success")).toBe(true);
    expect(isStorefrontPath("/g/sg_campaign_123")).toBe(true);
  });

  it("leaves marketing and app routes on the platform chrome", () => {
    for (const path of [
      "/",
      "/shop",
      "/shops",
      "/product/abc",
      "/auth",
      "/dashboard",
      "/chamber",
      "/admin",
      "/privacy",
      "/store",
      "/store/dr_kim/extra",
      "/g",
      "/g/code/extra",
      "/r/post1",
      "/Store",
      "/setup-profile",
      "/accessibility",
    ]) {
      expect(isStorefrontPath(path), path).toBe(false);
    }
  });
});

describe("store product media", () => {
  it("puts the active official photo first, then the other official photo, then ads", () => {
    const photos = storeProductPhotos({
      name: "NMN Coffee",
      officialPhotoUrl: "one.jpg",
      officialPhotoUrl2: "two.jpg",
      activeOfficialPhoto: "2",
      imageUrl: "fallback.jpg",
      adImageUrls: ["ad-1.jpg", "one.jpg"],
    });

    expect(photos.map((photo) => photo.url)).toEqual([
      "two.jpg",
      "one.jpg",
      "fallback.jpg",
      "ad-1.jpg",
    ]);
  });

  it("uses the other official slot when the active one is missing", () => {
    const photos = storeProductPhotos({
      activeOfficialPhoto: "1",
      officialPhotoUrl: null,
      officialPhotoUrl2: "two.jpg",
      adImageUrls: ["ad-1.jpg"],
    });

    expect(photos.map((photo) => photo.url)).toEqual(["two.jpg", "ad-1.jpg"]);
  });

  it("falls back to ad photos when there is no official picture", () => {
    const photos = storeProductPhotos({
      officialPhotoUrl: null,
      officialPhotoUrl2: null,
      imageUrl: null,
      adImageUrls: ["ad-1.jpg", "ad-1.jpg", "ad-2.jpg"],
    });

    expect(photos.map((photo) => photo.url)).toEqual(["ad-1.jpg", "ad-2.jpg"]);
  });
});
