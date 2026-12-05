import { describe, it, expect } from "vitest";
import {
  orderWelcomeCandidates,
  pickWelcomeMedia,
  type WelcomeCandidate,
} from "../convex/welcomeAssetPolicy";

/**
 * THE NEWCOMER'S FIRST POST (owner's rule): a person who chose products gets a
 * post — and when a product they chose already has a video ad uploaded, that
 * post is the VIDEO (a reel), not a photo from whichever product happened to
 * sort first in the rotation.
 */

const candidate = (over: Partial<WelcomeCandidate> = {}): WelcomeCandidate => ({
  productId: "p1",
  productName: "Immune Booster",
  lastPostedAt: 1_000,
  ...over,
});

describe("welcome asset pick: a chosen product with a video ad becomes a reel", () => {
  it("wins even when a photo-only product sorts AHEAD of it in the rotation", () => {
    // The bug: the old picker returned the first product with ANY media, so a
    // never-posted photo product shadowed a video product further down.
    const photoFirst = candidate({
      productId: "photo",
      productName: "Photo Only",
      lastPostedAt: null, // sorts first
      adImageUrls: ["https://cdn.example/photo.jpg"],
    });
    const videoSecond = candidate({
      productId: "video",
      productName: "Has Video Ad",
      lastPostedAt: 5_000,
      videoAdUrls: ["https://cdn.example/reel.mp4"],
      adImageUrls: ["https://cdn.example/other.jpg"],
    });

    const pick = pickWelcomeMedia([photoFirst, videoSecond]);
    expect(pick).not.toBeNull();
    expect(pick).toMatchObject({
      productId: "video",
      productName: "Has Video Ad",
      assetUrl: "https://cdn.example/reel.mp4",
      mediaType: "video",
      format: "reel",
    });
  });

  it("picks the first real video among several uploaded ads, ignoring blanks", () => {
    const pick = pickWelcomeMedia([
      candidate({ videoAdUrls: ["", "  ", "https://cdn.example/a.mp4", "https://cdn.example/b.mp4"] }),
    ]);
    expect(pick?.assetUrl).toBe("https://cdn.example/a.mp4");
    expect(pick?.mediaType).toBe("video");
    expect(pick?.format).toBe("reel");
  });

  it("a single chosen product WITH a video is enough — the post is a reel", () => {
    const pick = pickWelcomeMedia([candidate({ videoAdUrls: ["https://cdn.example/one.mp4"] })]);
    expect(pick).toMatchObject({ mediaType: "video", format: "reel", assetUrl: "https://cdn.example/one.mp4" });
  });
});

describe("welcome asset pick: the distributor's OWN uploaded video also makes a reel", () => {
  it("an ad video still wins over their own upload", () => {
    const pick = pickWelcomeMedia([
      candidate({
        videoAdUrls: ["https://cdn.example/ad.mp4"],
        ownVideo: { videoGalleryId: "vid1" },
      }),
    ]);
    expect(pick).toMatchObject({
      mediaType: "video",
      format: "reel",
      assetUrl: "https://cdn.example/ad.mp4",
    });
    expect(pick?.videoGalleryId).toBeUndefined();
  });

  it("with no ad video, their own ready video carries the reel — never a photo", () => {
    const pick = pickWelcomeMedia([
      candidate({
        adImageUrls: ["https://cdn.example/ad.jpg"],
        ownVideo: { videoGalleryId: "vid1" },
      }),
    ]);
    expect(pick).toMatchObject({
      mediaType: "video",
      format: "reel",
      videoGalleryId: "vid1",
    });
    // No URL is invented at scheduling time: the publisher resolves the file
    // from the gallery row and re-checks its owner before sending.
    expect(pick?.assetUrl).toBeUndefined();
  });

  it("a photo-only product does not shadow ANOTHER chosen product's own video", () => {
    const photoFirst = candidate({
      productId: "photo",
      productName: "Photo Only",
      lastPostedAt: null,
      adImageUrls: ["https://cdn.example/photo.jpg"],
    });
    const ownVideoSecond = candidate({
      productId: "mine",
      productName: "My Upload",
      lastPostedAt: 9_000,
      ownVideo: { videoGalleryId: "vid2" },
    });
    const pick = pickWelcomeMedia([photoFirst, ownVideoSecond]);
    expect(pick).toMatchObject({ productId: "mine", mediaType: "video", videoGalleryId: "vid2" });
  });

  it("TikTok (videoOnly) may use their own video, and still refuses a photo", () => {
    const own = pickWelcomeMedia(
      [candidate({ ownVideo: { videoGalleryId: "vid3" } })],
      { videoOnly: true },
    );
    expect(own).toMatchObject({ mediaType: "video", videoGalleryId: "vid3" });

    const photoOnly = pickWelcomeMedia(
      [candidate({ adImageUrls: ["https://cdn.example/ad.jpg"] })],
      { videoOnly: true },
    );
    expect(photoOnly).toBeNull();
  });
});

describe("welcome asset pick: nobody is left without a post", () => {
  it("falls back to the product's own photo when no chosen product has a video", () => {
    const pick = pickWelcomeMedia([
      candidate({ adImageUrls: ["https://cdn.example/ad.jpg"] }),
    ]);
    expect(pick).toMatchObject({ mediaType: "image", format: "feed", assetUrl: "https://cdn.example/ad.jpg" });
  });

  it("uses the catalogue photo when the product has no uploaded ad images", () => {
    const pick = pickWelcomeMedia([
      candidate({ officialPhotoUrl: "https://cdn.example/official.jpg", imageUrl: "https://cdn.example/seed.jpg" }),
    ]);
    expect(pick?.assetUrl).toBe("https://cdn.example/official.jpg");
    expect(pick?.mediaType).toBe("image");
  });

  it("skips a media-less first choice and posts the next product that has media", () => {
    const pick = pickWelcomeMedia([
      candidate({ productId: "empty", productName: "No Media", lastPostedAt: null }),
      candidate({ productId: "photo", productName: "Photo", adImageUrls: ["https://cdn.example/p.jpg"] }),
    ]);
    expect(pick?.productId).toBe("photo");
  });

  it("returns null (no invented media) only when NOTHING chosen is postable", () => {
    expect(pickWelcomeMedia([candidate({ productId: "empty" })])).toBeNull();
    expect(pickWelcomeMedia([])).toBeNull();
  });
});

describe("welcome asset pick: platform honesty", () => {
  it("TikTok (videoOnly) takes a video and refuses to fake one with a photo", () => {
    const photo = candidate({ adImageUrls: ["https://cdn.example/p.jpg"] });
    const video = candidate({ productId: "v", videoAdUrls: ["https://cdn.example/v.mp4"] });

    expect(pickWelcomeMedia([photo, video], { videoOnly: true })).toMatchObject({
      productId: "v",
      format: "reel",
    });
    expect(pickWelcomeMedia([photo], { videoOnly: true })).toBeNull();
  });

  it("prefers the other product for the second platform", () => {
    const a = candidate({ productId: "a", videoAdUrls: ["https://cdn.example/a.mp4"] });
    const b = candidate({ productId: "b", videoAdUrls: ["https://cdn.example/b.mp4"] });
    expect(pickWelcomeMedia([a, b], { excludeProductId: "a" })?.productId).toBe("b");
  });

  it("keeps the VIDEO promise ahead of the different-product preference", () => {
    // Only one chosen product has a video; the other has a photo. The second
    // platform must still be a video post (the same product) rather than a
    // photo from a different one — "a chosen product with a video ad becomes
    // a reel" outranks "use a different product".
    const onlyVideo = candidate({ productId: "v", videoAdUrls: ["https://cdn.example/v.mp4"] });
    const photoOnly = candidate({ productId: "p", adImageUrls: ["https://cdn.example/p.jpg"] });
    const pick = pickWelcomeMedia([onlyVideo, photoOnly], { excludeProductId: "v" });
    expect(pick).toMatchObject({ productId: "v", mediaType: "video", format: "reel" });
  });

  it("a different product's PHOTO is preferred when no chosen product has a video", () => {
    const a = candidate({ productId: "a", adImageUrls: ["https://cdn.example/a.jpg"] });
    const b = candidate({ productId: "b", adImageUrls: ["https://cdn.example/b.jpg"] });
    expect(pickWelcomeMedia([a, b], { excludeProductId: "a" })?.productId).toBe("b");
  });

  it("falls back to the same product rather than leaving the platform blank", () => {
    // Single-product newcomer: a different product does not exist, so the
    // second platform repeats it instead of posting nothing.
    const only = candidate({ productId: "only", videoAdUrls: ["https://cdn.example/only.mp4"] });
    expect(pickWelcomeMedia([only], { excludeProductId: "only" })).toMatchObject({
      productId: "only",
      mediaType: "video",
    });
  });
});

describe("welcome rotation order", () => {
  it("puts never-posted products before posted ones, then orders by staleness", () => {
    const ordered = orderWelcomeCandidates([
      candidate({ productId: "old", lastPostedAt: 100 }),
      candidate({ productId: "never", lastPostedAt: null }),
      candidate({ productId: "recent", lastPostedAt: 9_000 }),
    ]);
    expect(ordered.map((c) => c.productId)).toEqual(["never", "old", "recent"]);
  });

  it("does not mutate the caller's array", () => {
    const input = [
      candidate({ productId: "a", lastPostedAt: 5 }),
      candidate({ productId: "b", lastPostedAt: null }),
    ];
    orderWelcomeCandidates(input);
    expect(input.map((c) => c.productId)).toEqual(["a", "b"]);
  });
});
