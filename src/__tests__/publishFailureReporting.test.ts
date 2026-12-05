import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  renderActivitySection,
  summarizeActivity,
} from "../convex/digestActivity";

/**
 * "SOME POSTS DIDN'T GO THROUGH — THE REASON IS ON YOUR DASHBOARD."
 *
 * The WhatsApp digest says exactly that, but two things were broken behind it:
 *
 *  1. The most-used failure lanes recorded NO reason at all. Instagram, the
 *     Facebook Zernio-only lane, both story transports and the publisher's
 *     final catch all called markFailedInternal with just the post id, so the
 *     row carried `status: "failed"` and nothing else.
 *  2. The dashboard had nowhere to show a reason even if one existed:
 *     recentActivity did not project publishError, and OverviewTab rendered
 *     only the status chip.
 *
 * A distributor therefore got a message telling them to check the dashboard
 * and found no explanation there. These pins hold the whole chain: provider
 * error → post row → dashboard surface.
 */

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");
const fb = read("convex/facebookActions.ts");
const zc = read("convex/zernioConnect.ts");
const posts = read("convex/posts.ts");
const planner = read("convex/postPlanner.ts");
const overview = read("components/dashboard/OverviewTab.tsx");

function sliceBetween(src: string, startMarker: string, endMarker: string): string {
  const start = src.indexOf(startMarker);
  expect(start, startMarker).toBeGreaterThan(-1);
  const end = src.indexOf(endMarker, start + startMarker.length);
  expect(end, endMarker).toBeGreaterThan(start);
  return src.slice(start, end);
}

function sliceExport(src: string, marker: string): string {
  const start = src.indexOf(marker);
  expect(start, marker).toBeGreaterThan(-1);
  const next = src.indexOf("export const", start + marker.length);
  return src.slice(start, next === -1 ? undefined : next);
}

/** Every `markFailedInternal` call in a body, cut at its own closing `});`. */
function failedCalls(body: string): string[] {
  const calls: string[] = [];
  const needle = "markFailedInternal";
  let i = body.indexOf(needle);
  while (i !== -1) {
    const end = body.indexOf("});", i);
    calls.push(body.slice(i, end === -1 ? i + 300 : end + 3));
    i = body.indexOf(needle, i + needle.length);
  }
  return calls;
}

describe("every publish failure records WHY", () => {
  it("the publisher's lanes all pass a reason through markFailedInternal", () => {
    const publish = sliceExport(fb, "export const publishDuePosts");
    const calls = failedCalls(publish);
    expect(calls.length).toBeGreaterThanOrEqual(6);
    for (const call of calls) {
      expect(call, call.slice(0, 120)).toContain("reason:");
    }
  });

  it("the story lane keeps both transports' errors", () => {
    const story = sliceBetween(fb, "async function publishStory(", "export const subscribePageToApp");
    expect(story).toContain("const reasons: string[] = []");
    expect(story).toContain("reasons.push(`native:");
    expect(story).toContain("reasons.push(`Zernio:");
    // …and the failure row carries them instead of a bare status flip.
    // (The body also mentions the mutation by name in a comment, so look for
    // the call that actually invokes it.)
    const calls = failedCalls(story).filter((c) => c.includes("postId:"));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("reason:");
    expect(calls[0]).toContain("reasons.join");
  });

  it("the Facebook Zernio-only lane no longer swallows the provider error", () => {
    const publish = sliceExport(fb, "export const publishDuePosts");
    expect(publish).toContain("let zernioErrMsg = \"\"");
    expect(publish).toContain("catch (zernioErr)");
    expect(publish).toContain("zernioErrMsg = zernioErr instanceof Error");
    expect(publish).toContain("reason: `Facebook: ${zernioErrMsg");
  });

  it("the Instagram lane and the publisher's final catch say why", () => {
    const publish = sliceExport(fb, "export const publishDuePosts");
    expect(publish).toContain("reason: `Instagram: ${igErr");
    expect(publish).toContain("reason: `${post.platform}: ${error");
  });

  it("the publisher checks the connection BEFORE any work and says so plainly", () => {
    const publish = sliceExport(fb, "export const publishDuePosts");
    expect(publish).toContain("internal.postPlanner.isPlatformConnected");
    expect(publish).toContain("connectionCache");
    expect(publish).toContain("is not connected — reconnect it from Connect Social");
    // The check has to come first: generating a caption (and paying for it)
    // for a post that cannot leave is the waste this removes.
    expect(publish.indexOf("isPlatformConnected")).toBeLessThan(
      publish.indexOf("generateDailyPost"),
    );
  });

  it("connection truth covers all three lanes, like the planner does", () => {
    const q = sliceExport(planner, "export const isPlatformConnected");
    expect(q).toContain("connectedPlatforms(ctx, args.userId)");
    expect(q).toContain("connected.has(args.platform");
  });

  it("a Zernio story rejection carries the provider's own words", () => {
    const story = sliceExport(zc, "export const _publishStoryPost");
    expect(story).toContain("platforms?.[0]?.error");
    expect(story).toContain("Zernio reported story publish failure: ${why}");
  });
});

describe("the WhatsApp digest carries the reason itself", () => {
  const now = Date.UTC(2026, 9, 23, 8, 0);
  const failed = (
    platform: string,
    publishError?: string,
  ) => ({
    platform,
    status: "failed",
    scheduledAt: now - 60_000,
    publishError,
    _creationTime: now - 3_600_000,
  });

  it("prints the platform's own reason instead of only pointing at the dashboard", () => {
    const a = summarizeActivity(
      [
        failed("instagram", "Instagram: the media was rejected as too small"),
        failed("tiktok", "  TikTok:   rate\nlimit reached  "),
        failed("facebook"),
      ],
      { since: now - 3_600_000, now },
    );
    expect(a.failed).toBe(3);
    // Only the two rows that actually recorded a reason carry detail.
    expect(a.failedDetails).toHaveLength(2);

    const text = renderActivitySection(a, "window");
    expect(text).toContain("3 posts could not publish");
    // The platform name is never printed twice…
    expect(text).toContain("• Instagram: the media was rejected as too small");
    expect(text).not.toContain("Instagram: Instagram:");
    // …and a provider's line breaks become one clean line.
    expect(text).toContain("• TikTok: rate limit reached");
    expect(text).toContain("The full list is on your dashboard.");
  });

  it("An unrecorded reason still sends them to the dashboard (never invented)", () => {
    const a = summarizeActivity([failed("facebook")], { since: now - 3_600_000, now });
    const text = renderActivitySection(a, "window");
    expect(text).toContain("The reason is on your dashboard.");
    expect(text).not.toContain("• Facebook:");
  });

  it("keeps the message short — at most three reasons inline", () => {
    const a = summarizeActivity(
      [
        failed("facebook", "Facebook: media rejected"),
        failed("instagram", "Instagram: media rejected"),
        failed("tiktok", "TikTok: media rejected"),
        failed("facebook", "Facebook: fourth reason"),
      ],
      { since: now - 3_600_000, now },
    );
    expect(a.failedDetails).toHaveLength(3);
    const text = renderActivitySection(a, "window");
    expect(text).not.toContain("fourth reason");
    expect(text).toContain("4 posts could not publish");
  });
});

describe("the dashboard actually shows the reason", () => {
  it("recentActivity projects publishError", () => {
    const recent = sliceExport(posts, "export const recentActivity");
    expect(recent).toContain("publishError: p.publishError ?? null");
  });

  it("failedPosts is owner-scoped, bounded, and newest failure first", () => {
    const failed = sliceExport(posts, "export const failedPosts");
    expect(failed).toContain("getAuthUserId(ctx)");
    expect(failed).toContain('.eq("userId", userId).eq("status", "failed")');
    expect(failed).toContain(".take(50)");
    expect(failed).toContain("reason: p.publishError ?? null");
    expect(failed).toContain(".sort((a, b) => b.failedAt - a.failedAt)");
    // `_creationTime` alone is not failure time — a week-old planned row can
    // fail this morning.
    expect(failed).toContain("failedAt: p.scheduledAt ?? p._creationTime");
  });

  it("OverviewTab renders the failed-post panel and the inline reason", () => {
    expect(overview).toContain("api.posts.failedPosts");
    expect(overview).toContain("could not publish");
    expect(overview).toContain("post.reason ??");
    expect(overview).toContain("post.publishError ??");
  });
});
