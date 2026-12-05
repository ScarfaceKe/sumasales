import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * OWNER'S MANDATORY WATCH RULE (pinned contract):
 *
 *   The system only ever watches over and auto-replies to posts THAT IT
 *   PUBLISHED ITSELF. It can and will never watch or reply to any other post
 *   found on the account — old posts, hand-made posts, or any post that will
 *   ever be posted but not through this system.
 *
 * Every inbound comment lane must enforce this, and enforcement must be
 * FAIL-CLOSED: no verifiable system-post identity → no reply, ever.
 */

const read = (p: string) => readFileSync(resolve(__dirname, "../../", p), "utf-8");

describe("the watch-list matcher (posts.isSystemPost)", () => {
  const posts = read("src/convex/posts.ts");

  it("only ever matches PUBLISHED system posts, across every platform id column", () => {
    expect(posts).toContain("export const isSystemPost");
    expect(posts).toContain('p.status === "published"');
    expect(posts).toContain("p.platformPostIds?.includes(args.platformPostId)");
    expect(posts).toContain("p.facebookPostId === args.platformPostId");
    expect(posts).toContain("p.instagramPostId === args.platformPostId");
    expect(posts).toContain("p.tiktokPostId === args.platformPostId");
  });
});

describe("lane 1 — native Facebook webhook replies", () => {
  const fb = read("src/convex/facebookActions.ts");

  it("skips comments on posts that are not in the Sumasales posts table", () => {
    expect(fb).toContain("Not a SumaSales post — skipping auto-reply");
  });

  it("skips posts the user created directly (creator must be sumasales)", () => {
    expect(fb).toContain('post.creator !== "sumasales"');
    expect(fb).toContain("Post not created by SumaSales — no auto-reply");
  });
});

describe("lane 2 — Zernio pipeline (TikTok, Facebook, Instagram)", () => {
  const z = read("src/convex/zernioConnect.ts");

  it("gates ALL THREE platform lanes on isSystemPost before any reply work", () => {
    const gates = z.match(/internal\.posts\.isSystemPost/g) ?? [];
    expect(gates.length).toBeGreaterThanOrEqual(3);
    expect(z).toContain("reason=not_a_system_post");
  });

  it("logs the owner's rule verbatim when it skips", () => {
    expect(z).toContain("only posts Sumasales published are watched");
  });
});

describe("lane 3 — OpenReply comment webhook (fail-closed)", () => {
  const ig = read("src/convex/igEngagement.ts");

  it("demands the post id the comment landed on", () => {
    expect(ig).toContain("postId?: string;");
    expect(ig).toContain('ignored: "missing_post_id"');
  });

  it("ignores events that carry no post identity — no proof, no reply", () => {
    // The gate must exist BEFORE any AI generation or thread write.
    const gateAt = ig.indexOf('ignored: "missing_post_id"');
    expect(gateAt).toBeGreaterThan(-1);
    expect(gateAt).toBeLessThan(ig.indexOf("_generateReply"));
  });

  it("matches the post against the system watch-list and ignores the rest", () => {
    expect(ig).toContain("internal.posts.isSystemPost");
    expect(ig).toContain('ignored: "not_a_system_post"');
    expect(ig).toContain("OWNER'S MANDATORY RULE");
  });
});

describe("lane 4 — outbound campaign sync (OpenReply fork)", () => {
  const store = read("src/convex/storeAI.ts");

  it("NEVER sends matchAnyPost: true — the fork must not watch any-post", () => {
    expect(store).not.toContain("matchAnyPost: true");
    expect(store).toContain("matchAnyPost: false");
  });

  it("documents why any-post matching is forbidden", () => {
    expect(store).toContain("OWNER'S WATCH RULE");
    expect(store).toContain("never any-post");
  });
});

describe("fork patch docs — post identity flows end to end", () => {
  it("the sync route defaults any-post matching to OFF", () => {
    const route = read("docs/openreply-integration/campaign-sync/route.ts");
    expect(route).toContain("matchAnyPost: z.boolean().default(false)");
    expect(route).not.toContain("matchAnyPost: z.boolean().default(true)");
  });

  it("the README sample ships matchAnyPost false and states the rule", () => {
    const readme = read("docs/openreply-integration/README.md");
    expect(readme).toContain('"matchAnyPost": false');
    expect(readme).toContain("OWNER'S WATCH RULE");
    expect(readme).not.toContain('"matchAnyPost": true');
  });

  it("the event helper carries postId to Sumasales", () => {
    const events = read("docs/openreply-integration/campaign-sync/sumasales-events.ts");
    expect(events).toContain("postId?: string;");
    expect(events).toContain("never omit it at the call site");
  });

  it("the gate forwards postId to the AI endpoint", () => {
    const gate = read("docs/openreply-integration/sumasales-gate.ts");
    expect(gate).toContain("postId?: string;");
    expect(gate).toContain("postId: input.postId");
  });

  it("the worker edit passes the job's mediaId", () => {
    const edits = read("docs/openreply-integration/WORKER-EDITS.md");
    expect(edits).toContain("postId: mediaId,");
    expect(edits).toContain("OWNER'S RULE: name the post");
  });
});

describe("like-leads lane", () => {
  it("only reads likers of posts the system published", () => {
    const store = read("src/convex/likeLeadsStore.ts");
    expect(store).toContain("p.facebookPostId && p.publishedAt");
  });
});
