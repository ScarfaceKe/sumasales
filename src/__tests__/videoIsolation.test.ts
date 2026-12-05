import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// RULE 1 — VIDEO CONFIDENTIALITY (owner's words: "it's confidential and
// illegal … we will land in very big problem"). Distributor 8's videos must
// NEVER circulate on distributor 5's accounts. These pins lock the whole
// enforcement chain, plus the plan rule (uploads are PREMIUM-only and the
// pricing page says so), plus the Chamber fixes (Ad Manager on both paid
// plans; Basic button styled like the premium one).
const videoGallery = readFileSync(resolve(__dirname, '../convex/videoGallery.ts'), 'utf8');
const posts = readFileSync(resolve(__dirname, '../convex/posts.ts'), 'utf8');
const facebookActions = readFileSync(resolve(__dirname, '../convex/facebookActions.ts'), 'utf8');
const schema = readFileSync(resolve(__dirname, '../convex/schema.ts'), 'utf8');
const featureGate = readFileSync(resolve(__dirname, '../components/FeatureGate.tsx'), 'utf8');
const dashboard = readFileSync(resolve(__dirname, '../pages/Dashboard.tsx'), 'utf8');
const chamber = readFileSync(resolve(__dirname, '../pages/Chamber.tsx'), 'utf8');

/** Body of one exported function: from its declaration to the next one. */
function sliceFn(src: string, marker: string): string {
  const start = src.indexOf(marker);
  expect(start, marker).toBeGreaterThan(-1);
  const next = src.indexOf('export const', start + marker.length);
  return src.slice(start, next === -1 ? undefined : next);
}

describe('Rule 1: distributor video isolation enforced end to end', () => {
  it('posts PIN the video and its owner at creation time', () => {
    // The post row carries the gallery id AND the owner so the check can be
    // repeated months later, even if rows drift between accounts.
    const postBody = sliceFn(videoGallery, 'export const postVideoToSocial');
    expect(postBody).toContain('videoGalleryId: args.videoId');
    expect(postBody).toContain('videoOwnerUserId: userId');
  });

  it('the schema stores the ownership pins on every video post', () => {
    expect(schema).toContain('videoGalleryId: v.optional(v.id("videoGallery"))');
    expect(schema).toContain('videoOwnerUserId: v.optional(v.id("users"))');
  });

  it('the publish-time verifier refuses ANY ownership mismatch', () => {
    // Second half of the guarantee (first half: videoGallery guard). Both are
    // enforced independently — neither alone is trusted.
    const fnBody = sliceFn(posts, 'export const getVideoForPost');
    expect(fnBody).toContain('video.userId !== post.videoOwnerUserId');
    expect(fnBody).toContain('video.userId !== post.userId');
    expect(fnBody).toContain('blocked: true');
  });

  it('the publisher runs the verification BEFORE any send, every sweep', () => {
    const fnBody = sliceFn(facebookActions, 'export const publishDuePosts');
    expect(fnBody).toContain('internal.posts.getVideoForPost');
    expect(fnBody).toContain('[video-isolation] blocked post');
    // Product-level media rotation must never swap a verified video for a
    // different (possibly another distributor's) asset.
    expect(fnBody).toContain('if (!post.videoGalleryId)');
  });

  it('publish success and failure are reported back to the video row', () => {
    // Without this, every uploaded video sat on "posting" forever — the
    // gallery lied and nobody knew what had actually circulated.
    expect(sliceFn(posts, 'export const markVideoPostedInternal')).toContain('status: "posted"');
    expect(sliceFn(posts, 'export const markFailedInternal')).toContain('status: "failed"');
    expect(sliceFn(facebookActions, 'export const publishDuePosts')).toContain(
      'internal.posts.markVideoPostedInternal',
    );
  });

  it('videos stuck in "posting" 24h+ are failed by a bounded sweeper', () => {
    const fnBody = sliceFn(posts, 'export const failStalePostingVideos');
    expect(fnBody).toContain('24 * 60 * 60 * 1000');
    expect(fnBody).toContain('paginate('); // never a full-table scan
    expect(sliceFn(facebookActions, 'export const publishDuePosts')).toContain(
      'internal.posts.failStalePostingVideos',
    );
  });
});

describe('Rule 1 plan placement: video upload is PREMIUM-only, everywhere', () => {
  it('the server refuses uploads from free AND basic — twice (URL + save)', () => {
    // Live tier re-read at both choke points; the UI gate is advisory only.
    expect(videoGallery.match(/resolveTier\(user\) !== "premium"/g)?.length).toBe(2);
  });

  it('the registry marks video-library premium and the dashboard gates the tab', () => {
    const entry = sliceFn(featureGate, '"video-library": {');
    expect(entry).toContain('requiredPlan: "premium"');
    expect(dashboard).toContain('GatedTab featureId="video-library"');
    expect(dashboard).toContain('featureId: "video-library"');
  });
});

describe('Rule 1 plan placement: Ad Manager belongs to BOTH paid plans', () => {
  it('the registry no longer shows ad-manager as premium-only', () => {
    const entry = sliceFn(featureGate, '"ad-manager": {');
    expect(entry).toContain('requiredPlan: "basic"');
  });

  it('the Chamber table shows Ad Manager on Basic — never as an upsell lie', () => {
    expect(chamber).toContain(
      '{ feature: "Ad Campaign Manager", free: "—", basic: "✓", premium: "✓" }',
    );
  });

  it('the premium list sells the video library as the premium exclusive', () => {
    expect(chamber).toContain('UPLOAD YOUR OWN VIDEOS');
    expect(chamber).toContain('ownership-verified before every single post');
  });
});

describe('Rule 1 UI: the Basic button matches the premium one', () => {
  it('the old blue Basic button gradient is gone', () => {
    // Owner circled the blue button: "make it look like the other green
    // button". The exact old class string must never come back.
    expect(chamber).not.toContain('from-blue-500 to-blue-600 text-white shadow-blue-500/25');
  });

  it('the unselected Basic button uses the same emerald gradient as premium', () => {
    expect(chamber).toContain(
      '"bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-emerald-500/25 hover:shadow-xl"',
    );
  });
});
