import { describe, it, expect } from "vitest";
import { pickAdMedia, hasAdAsset, planStillOwned } from "../convex/adMediaPolicy";

/**
 * THE PHOTO-LANE RULE (owner's update).
 *
 * The old defect this file still pins shut: media could cross products — a
 * caption selling one product over a photo of another. That can never happen:
 * every asset a post carries belongs to the SAME product. The photo lane now
 * has TWO valid sources, in order — the product's uploaded ads, then (with
 * no ads at all) the product's OWN catalogue photo — so every product the
 * distributor chose actually rotates (owner: "all products one chooses get
 * round auto posts"), while video slots stay strictly video-ad-only.
 */

describe("pickAdMedia — own ads first, own catalogue photo when there are none", () => {
  it("uses the product's own ad image for an image slot", () => {
    const p = {
      adImageUrls: ["https://cdn/ad1.jpg", "https://cdn/ad2.jpg"],
      officialPhotoUrl: "https://cdn/official.jpg",
      imageUrl: "https://cdn/plain.jpg",
    };
    expect(pickAdMedia(p, { mediaType: "image" }, 0)).toEqual({
      imageUrl: "https://cdn/ad1.jpg",
      mediaType: "image",
    });
    expect(pickAdMedia(p, { mediaType: "image" }, 1)).toEqual({
      imageUrl: "https://cdn/ad2.jpg",
      mediaType: "image",
    });
  });

  it("a product with NO ad image still serves its OWN catalogue photo (rotation fairness)", () => {
    // NMN Coffee is exactly this shape: a real product the distributor chose,
    // but no ad ever produced for it. It must still post — carrying its own
    // picture so the caption and the photo agree on the product.
    const nmn = {
      adImageUrls: [],
      videoAdUrls: [],
      officialPhotoUrl: "https://cdn/nmn-official.jpg",
      imageUrl: "https://cdn/nmn.jpg",
    };
    expect(pickAdMedia(nmn, { mediaType: "image" }, 0)).toEqual({
      imageUrl: "https://cdn/nmn-official.jpg",
      mediaType: "image",
    });
  });

  it("a product with neither ads nor any own photo is out of the photo lane", () => {
    expect(pickAdMedia({ adImageUrls: [], officialPhotoUrl: undefined, imageUrl: undefined }, { mediaType: "image" }, 0)).toBeNull();
    expect(pickAdMedia({}, {}, 0)).toBeNull();
    expect(pickAdMedia(null, { mediaType: "image" }, 0)).toBeNull();
  });

  it("a video slot takes video ads only and never downgrades to a photo", () => {
    const p = { adImageUrls: ["https://cdn/ad.jpg"], videoAdUrls: ["https://cdn/v.mp4"] };
    expect(pickAdMedia(p, { mediaType: "video" }, 0)).toEqual({
      imageUrl: "https://cdn/v.mp4",
      mediaType: "video",
    });
    // Video slot, image-only product (TikTok is 24/7 video) -> skip, not downgrade.
    expect(pickAdMedia({ adImageUrls: ["https://cdn/ad.jpg"] }, { mediaType: "video" }, 0)).toBeNull();
  });

  it("never crosses products: media always comes from the product passed in", () => {
    const j = { adImageUrls: ["https://cdn/J-ad.jpg"], officialPhotoUrl: "https://cdn/J.jpg" };
    const k = { adImageUrls: ["https://cdn/K-ad.jpg"], officialPhotoUrl: "https://cdn/K.jpg" };
    // Picking for J can only ever yield J's ad.
    expect(pickAdMedia(j, { mediaType: "image" }, 0)!.imageUrl).toBe("https://cdn/J-ad.jpg");
    expect(pickAdMedia(k, { mediaType: "image" }, 0)!.imageUrl).toBe("https://cdn/K-ad.jpg");
  });

  it("ignores blank ad entries so an empty string never becomes the media", () => {
    const p = { adImageUrls: ["", "   ", "https://cdn/real.jpg"] };
    expect(pickAdMedia(p, { mediaType: "image" }, 0)!.imageUrl).toBe("https://cdn/real.jpg");
  });

  it("handles missing products and negative rotation safely", () => {
    expect(pickAdMedia(null, { mediaType: "image" }, 0)).toBeNull();
    expect(pickAdMedia(undefined, { mediaType: "image" }, 0)).toBeNull();
    const p = { adImageUrls: ["https://cdn/a.jpg", "https://cdn/b.jpg"] };
    expect(pickAdMedia(p, { mediaType: "image" }, -1)!.imageUrl).toBe("https://cdn/b.jpg");
  });
});

describe("planStillOwned — the rule that stopped the same ad going out twice", () => {
  const noAdProduct = {
    adImageUrls: [],
    officialPhotoUrl: "https://cdn/own.jpg",
  };

  it("a catalogue-photo post stays owned while the product still lacks ads", () => {
    expect(planStillOwned("https://cdn/own.jpg", noAdProduct, "image")).toBe(true);
  });

  it("a new ad arriving takes the lane back from the catalogue photo", () => {
    expect(
      planStillOwned("https://cdn/own.jpg", { adImageUrls: ["https://cdn/ad.jpg"], officialPhotoUrl: "https://cdn/own.jpg" }, "image"),
    ).toBe(false);
  });
});

describe("hasAdAsset — the gate the scheduler asks", () => {
  it("reports real ad availability per media type", () => {
    const p = { adImageUrls: ["https://cdn/a.jpg"], videoAdUrls: [] };
    expect(hasAdAsset(p, "image")).toBe(true);
    expect(hasAdAsset(p, "video")).toBe(false);
    expect(hasAdAsset(p)).toBe(true);
  });

  it("a product with only an official photo has NO ad asset", () => {
    const nmn = { officialPhotoUrl: "https://cdn/official.jpg", imageUrl: "https://cdn/plain.jpg" };
    expect(hasAdAsset(nmn, "image")).toBe(false);
    expect(hasAdAsset(nmn)).toBe(false);
    expect(hasAdAsset(null)).toBe(false);
  });
});

describe("planStillOwned — the rule that stopped the same ad going out twice", () => {
  const product = {
    adImageUrls: ["https://cdn/a.jpg", "https://cdn/b.jpg"],
    videoAdUrls: ["https://cdn/v1.mp4"],
  };

  it("keeps the planner's choice while the product still owns it", () => {
    expect(planStillOwned("https://cdn/b.jpg", product, "image")).toBe(true);
    expect(planStillOwned("https://cdn/v1.mp4", product, "video")).toBe(true);
  });

  it("re-picks once that exact asset is gone", () => {
    expect(planStillOwned("https://cdn/deleted.jpg", product, "image")).toBe(false);
    expect(planStillOwned("https://cdn/deleted.mp4", product, "video")).toBe(false);
  });

  it("never treats another media type's asset as owned", () => {
    // A video URL in an image post (or vice versa) is not this lane's ad.
    expect(planStillOwned("https://cdn/v1.mp4", product, "image")).toBe(false);
    expect(planStillOwned("https://cdn/a.jpg", product, "video")).toBe(false);
  });

  it("is safe on empty input", () => {
    expect(planStillOwned(undefined, product, "image")).toBe(false);
    expect(planStillOwned("", product, "image")).toBe(false);
    expect(planStillOwned("https://cdn/a.jpg", null, "image")).toBe(false);
    expect(planStillOwned("https://cdn/a.jpg", {}, "image")).toBe(false);
  });

  it("ignores blank entries in the pool", () => {
    expect(planStillOwned("https://cdn/a.jpg", { adImageUrls: ["", "  "] }, "image")).toBe(false);
  });
});