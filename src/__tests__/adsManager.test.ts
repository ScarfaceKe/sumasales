import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pickAdHashtags } from '../convex/adHashtags';

// Source pins: the Ad Manager tab had never been audited end to end. These
// pins lock in the fixes from that audit: catalog-driven products, honest
// builder copy (no fake "AI generated" claims), a real WhatsApp click-through
// on ads, country targeting Facebook actually accepts, popup-blocker-safe
// platform links, and removal of the dead instantPost mutation that faked
// "published" posts without posting anywhere.
const adTab = readFileSync(resolve(__dirname, '../components/AdManagerTab.tsx'), 'utf8');
const adManager = readFileSync(resolve(__dirname, '../convex/adManager.ts'), 'utf8');
const socialConnections = readFileSync(resolve(__dirname, '../convex/socialConnections.ts'), 'utf8');

/** Body of one exported function: from its declaration to the next one. */
function sliceFn(src: string, marker: string): string {
  const start = src.indexOf(marker);
  expect(start, marker).toBeGreaterThan(-1);
  const next = src.indexOf('export const', start + marker.length);
  return src.slice(start, next === -1 ? undefined : next);
}

describe('Ad Manager tab: catalog-driven + honest copy', () => {
  it('pulls products from the real catalog, not a hardcoded list', () => {
    expect(adTab).toContain('api.products.list');
    expect(adTab).not.toContain('"ArthroXtra"');
    expect(adTab).toContain('No products in your catalog yet');
  });

  it('location step: registered location one-tap, dropdown, and a reach radius', () => {
    // The wizard's old hardcoded 6-city dropdown could not express "reach
    // my neighbourhood". Now: my registered location OR a dropdown of every
    // major Kenyan town, plus a small radius around it — no far-off cities.
    expect(adTab).toContain('api.profiles.getMyProfile');
    expect(adTab).toContain('📍 My location: {myProfile?.city}');
    expect(adTab).toContain('Choose a town');
    expect(adTab).toContain('How far should the ad reach?');
    expect(adTab).toContain('not far-off cities');
    expect(adTab).toContain('useProfileLocation: usingProfile');
    expect(adTab).toContain('radiusKm,');
    // NO TYPING (owner's rule): the free-text input is gone, replaced by
    // the grouped Kenya dropdown.
    expect(adTab).toContain('AD_LOCATION_GROUPS.map');
    expect(adTab).toContain('<optgroup');
    expect(adTab).not.toContain('placeholder="Town or area');
    // While the profile is loading, "my location" is unknown - Build must
    // stay disabled so a stale default city never reaches the platform.
    expect(adTab).toContain('!locationReady');
    expect(adTab).not.toContain('<option>Nairobi</option>');
  });

  it('does not claim AI generated the ad — builder copy stays honest', () => {
    expect(adTab).not.toContain('The AI creates your ad');
    expect(adTab).not.toContain('AI generated your ad');
    expect(adTab).not.toContain('The AI has created your ad');
    expect(adTab).not.toContain('AI is creating your ad');
    expect(adTab).toContain('Build My Ad');
  });

  it('always offers an explicit open-platform link (popup blockers)', () => {
    // window.open after an await loses the user-gesture context in some
    // browsers, so the success screens always carry a real anchor too.
    expect(adTab).toContain('target="_blank"');
    expect(adTab).toContain('adResult?.redirectUrl');
  });

  it('never says the ad is live before the distributor publishes it', () => {
    expect(adTab).not.toContain('Ad is live!');
    expect(adTab).toContain('is paused');
  });

  it('connect guidance points at the real flow, not a missing Settings page', () => {
    expect(adTab).toContain('navigate("/setup-profile")');
    expect(adTab).not.toContain('Settings → Social Accounts');
  });
});

describe('Ad Manager backend: real links + real targeting', () => {
  it('the ad click-through is the distributor WhatsApp with a prefilled inquiry', () => {
    const actionBody = sliceFn(adManager, 'export const createAdOnPlatform');
    expect(actionBody).toContain('internal.users.getById');
    // Same normaliser as posts/DMs: local 07… and "+254 0722…" both resolve
    // to a number wa.me can open (a raw digit-strip shipped dead ads).
    expect(actionBody).toContain('whatsappLinkFrom');
    expect(actionBody).toContain('encodeURIComponent');
    expect(actionBody).not.toContain('": "https://wa.me/"');
  });

  it('Facebook targeting is HYPER-LOCAL — a radius around the real spot', () => {
    // Owner's rule: someone in Kitengela, Kajiado must NOT reach Kisumu.
    // The chosen place is geocoded to lat/lng (OpenStreetMap) and Meta gets
    // a custom_location with a small kilometer radius around it. Only a
    // failed geocode falls back to the country code.
    expect(adManager).toContain('custom_locations');
    expect(adManager).toContain('latitude: args.geo.lat');
    expect(adManager).toContain('radius: args.radiusKm ?? 10');
    expect(adManager).toContain('distance_unit: "kilometer"');
    expect(adManager).toContain('COUNTRY_BY_CITY[args.location.toLowerCase()] ??');
    expect(adManager).not.toContain('geo_locations: { cities: [args.location] }');
  });

  it('the chosen place is geocoded, profile location resolved server-side', () => {
    // "Use my location" reads the registered profiles.city on the SERVER
    // from the session user — it can never be spoofed from the browser.
    expect(adManager).toContain('nominatim.openstreetmap.org');
    expect(adManager).toContain('async function geocodeLocation');
    expect(adManager).toContain('internal.profiles.getInternal');
    expect(adManager).toContain('useProfileLocation: v.optional(v.boolean())');
    // Meta accepts 1-50 km radii; anything else is clamped, never sent raw.
    expect(adManager).toContain('Math.min(50, Math.max(1, Math.round(args.radiusKm ?? 10)))');
  });

  it('TikTok targets the closest city/district before falling back to country', () => {
    // TikTok v1.3 has no radius targeting — the nearest honest equivalent
    // is a CITY/DISTRICT match on the geocoded place, country as fallback.
    expect(adManager).toContain('tool/targeting/search/');
    expect(adManager).toContain('geo_types: ["CITY", "DISTRICT", "PROVINCE"]');
    expect(adManager).toContain('location_ids: [locationId]');
  });

  it('the dead instantPost mutation is gone (no fake published posts)', () => {
    expect(adManager).not.toContain('export const instantPost');
  });

  it('Facebook ads run through the PAGE token and refuse a page-less connection', () => {
    // Page-scoped Meta ad endpoints fail with a user token alone, and a
    // creative without a Page is rejected outright — the caller now passes
    // the page token and a missing Page fails honestly up front.
    const fbBody = adManager.slice(
      adManager.indexOf('async function createFacebookAd'),
      adManager.indexOf('async function createTikTokAd'),
    );
    expect(fbBody).toContain('pageAccessToken?: string');
    expect(fbBody).toContain('const pageToken = pageAccessToken || accessToken;');
    expect(fbBody).toContain('if (!pageId)');
    expect(fbBody).toContain('Ads must run from a Page');
  });

  it('daily budgets are clamped to platform minimums (KES-small budgets)', () => {
    // budget/7 on a KES 500–900 budget lands BELOW Meta's ~KES 130 daily
    // floor (and TikTok's is higher) — the API rejects it and the boost
    // silently degraded to the manual path. Both lanes clamp now.
    const fbBody = adManager.slice(
      adManager.indexOf('async function createFacebookAd'),
      adManager.indexOf('async function createTikTokAd'),
    );
    expect(fbBody).toContain('Math.max(130, Math.ceil(args.budget / 7))');
    const ttBody = adManager.slice(adManager.indexOf('async function createTikTokAd'));
    expect(ttBody).toContain('Math.max(300, Math.round(args.budget / 7))');
  });

  it('TikTok refuses to call the API without an advertiser account', () => {
    // TikTok requires an advertiser_id; the OAuth openId is absent for plain
    // account connections, so the call must fail honestly instead of a
    // guaranteed rejection fallback.
    const ttBody = adManager.slice(adManager.indexOf('async function createTikTokAd'));
    expect(ttBody).toContain('if (!openId)');
    expect(ttBody).toContain('Ads Manager (advertiser) account');
  });

  it('TikTok builds the FULL campaign - ad group and ad, not a shell', () => {
    // One-tap promise: the distributor's ad (group + creative + caption) is
    // pre-built on their Ads Manager account; they only review and publish.
    const ttBody = adManager.slice(adManager.indexOf('async function createTikTokAd'));
    expect(ttBody).toContain('adgroup/create/');
    expect(ttBody).toContain('ad/create/');
    expect(ttBody).toContain('identity/get/');
    expect(ttBody).toContain('operation_status: "DISABLE"');
  });

  it('TikTok attaches a real video/image creative from the product media', () => {
    // TikTok rejects caption-only ads: the product's own video (videoAdUrls)
    // or image is transferred into the ad account by URL, like the Meta reel
    // file_url flow. No product media = honest failure, never a fake ad.
    const ttBody = adManager.slice(adManager.indexOf('async function createTikTokAd'));
    expect(ttBody).toContain('UPLOAD_BY_URL');
    expect(ttBody).toContain('file/video/ad/upload/');
    expect(ttBody).toContain('file/image/ad/upload/');
    const caller = adManager.slice(adManager.indexOf('export const createAdOnPlatform'), adManager.indexOf('async function createFacebookAd'));
    expect(caller).toContain('videoAdUrls');
    expect(caller).toContain('adImageUrls');
  });

  it('TikTok never charges through Sumasales - redirect lands in THEIR Ads Manager', () => {
    // The owner's rule: payments happen on the platform. The deep link is
    // the user's own Ads Manager workspace, never a Sumasales checkout.
    const ttBody = adManager.slice(adManager.indexOf('async function createTikTokAd'));
    expect(ttBody).toContain('https://ads.tiktok.com/atm?aadvid=${openId}');
    expect(ttBody).toContain('you pay TikTok directly, never us');
    expect(adManager).not.toContain('creativecenter');
  });

  it('TikTok ad group targets the resolved country, clamped budget intact', () => {
    // TikTok rejects ISO codes like "KE" in adgroup targeting - the action
    // resolves TikTok's numeric region ID first, and the daily budget keeps
    // the KES 300 minimum clamp.
    const ttBody = adManager.slice(adManager.indexOf('async function createTikTokAd'));
    expect(ttBody).toContain('location_ids: [locationId]');
    expect(ttBody).toContain('search/region/');
    expect(ttBody).toContain('Math.max(300, Math.round(args.budget / 7))');
  });

  it('TikTok fails BEFORE creating anything when the product has no media', () => {
    // An ad without media is a guaranteed rejection - fail before the
    // campaign create so the distributor never gets an orphan shell, and
    // tell them exactly where to add the missing video/photo.
    const ttBody = adManager.slice(adManager.indexOf('async function createTikTokAd'));
    const noMediaThrow = ttBody.indexOf('No video or photo found on');
    const campaignCreate = ttBody.indexOf('campaign/create/');
    expect(noMediaThrow).toBeGreaterThan(-1);
    expect(noMediaThrow).toBeLessThan(campaignCreate);
    expect(ttBody).toContain('add one in the Catalog first');
    // Website promotion is declared on the ad group (wa.me landing page).
    expect(ttBody).toContain('promotion_type: "WEBSITE"');
  });

  it('the social-connections lookup exposes the page token to the action', () => {
    expect(socialConnections).toContain('pageAccessToken: account.pageAccessToken');
  });
});

describe('Ad Manager backend: connection truth matches the dashboard', () => {
  // Bug report (live): a distributor who had connected every account was
  // told "No tiktok/facebook account connected" by createAdOnPlatform.
  // Direct Meta OAuth is unconfigured, so every real connect rides the
  // ZERNIO lane (zernioAccounts) — the action read only the legacy token
  // table. The dashboard unions both lanes; the action must too.
  it('createAdOnPlatform checks the Zernio lane BEFORE claiming "not connected"', () => {
    const actionBody = sliceFn(adManager, 'export const createAdOnPlatform');
    expect(actionBody).toContain('internal.socialConnections.zernioPlatformConnected');

    const zernioCheck = actionBody.indexOf('if (zernioConnected)');
    const notConnected = actionBody.indexOf('needsConnection: true');
    expect(zernioCheck).toBeGreaterThan(-1);
    expect(notConnected).toBeGreaterThan(zernioCheck);

    // Zernio-connected => hand over the finished ad to the platform's own
    // Ads Manager (the "pay there" flow), never the disconnected error.
    const zernioBranch = actionBody.slice(zernioCheck, notConnected);
    expect(zernioBranch).toContain('fallback: true');
    expect(zernioBranch).toContain('account is connected');
    expect(zernioBranch).not.toContain('needsConnection');
  });

  it('the "no account connected" error only fires when NEITHER lane has it', () => {
    const actionBody = sliceFn(adManager, 'export const createAdOnPlatform');
    const zernioCheck = actionBody.indexOf('if (zernioConnected)');
    const notConnected = actionBody.indexOf('No ${args.platform} account connected');
    expect(zernioCheck).toBeGreaterThan(-1);
    expect(notConnected).toBeGreaterThan(zernioCheck);
    // Both lanes use the SAME platform entry points in the message/UI.
    expect(actionBody).toContain('https://ads.tiktok.com/atm');
    expect(actionBody).toContain('https://business.facebook.com/adsmanager/');
  });

  it('zernioPlatformConnected reads ACTIVE zernioAccounts rows for the user', () => {
    const block = socialConnections.slice(
      socialConnections.indexOf('export const zernioPlatformConnected'),
    );
    expect(block).toContain('internalQuery({');
    expect(block).toContain('query("zernioAccounts")');
    expect(block).toContain('a.platform === args.platform && a.isActive');
    // by_user walk — no slot filter, so BOTH Zernio slots count.
    expect(block).toContain('withIndex("by_user"');
    expect(block).not.toContain('slot === "main"');
    expect(block).not.toContain('slot === "extra"');
  });

  it('a dropped connection mid-action shows friendly copy, not a raw Convex error', () => {
    // Live screenshot: "[CONVEX A(adManager:createAdOnPlatform)] Connection
    // lost while action was in flight Called by client" shown verbatim.
    expect(adTab).toContain('Connection lost while action was in flight');
    expect(adTab).toContain('Your ad content is safe');
    expect(adTab).toContain('tap the button again to retry');
  });
});

describe('Ad hashtag engine: daily freshness + Swahili + platform limits', () => {
  // pickAdHashtags is a pure function — test its real behavior, not its text.
  const DAY = 24 * 60 * 60 * 1000;
  const t1 = Date.UTC(2026, 0, 10, 9, 0, 0); // fixed clock, Nairobi 12:00
  const product = 'Calcium & Vitamin D3 Milk Tablet';

  it('never exceeds the platform hard limit (Instagram 5, TikTok 8, Facebook 10)', () => {
    expect(pickAdHashtags(product, 'instagram', t1).length).toBeLessThanOrEqual(5);
    expect(pickAdHashtags(product, 'tiktok', t1).length).toBeLessThanOrEqual(8);
    expect(pickAdHashtags(product, 'facebook', t1).length).toBeLessThanOrEqual(10);
    // "Go hard": Facebook and TikTok are filled to their FULL safe allowance.
    expect(pickAdHashtags(product, 'facebook', t1)).toHaveLength(10);
    expect(pickAdHashtags(product, 'tiktok', t1)).toHaveLength(8);
    // Instagram: use every one of the 5 the platform allows.
    expect(pickAdHashtags(product, 'instagram', t1)).toHaveLength(5);
  });

  it('the two brand hashtags always ride LAST on every platform', () => {
    for (const platform of ['facebook', 'instagram', 'tiktok'] as const) {
      const tags = pickAdHashtags(product, platform, t1);
      expect(tags.slice(-2)).toEqual(['#bfsuma', '#bfsumakenya']);
    }
  });

  it('the product leads the tag block', () => {
    expect(pickAdHashtags(product, 'facebook', t1)[0]).toBe('#CalciumVitaminD3MilkTablet');
  });

  it('Swahili is always in the mix — 3 on Facebook, 2 on TikTok, 1 on Instagram', () => {
    const countSwahili = (tags: string[]) =>
      tags.filter((t) =>
        ['#afyabora', '#mzimamzima', '#afyaniutajiri', '#afyakwanza', '#afyayetu', '#mwilinaafya', '#tunatakaafya', '#afyasasa']
          .includes(t.toLowerCase()),
      ).length;
    expect(countSwahili(pickAdHashtags(product, 'facebook', t1))).toBe(3);
    expect(countSwahili(pickAdHashtags(product, 'tiktok', t1))).toBe(2);
    expect(countSwahili(pickAdHashtags(product, 'instagram', t1))).toBe(1);
  });

  it('tags rotate daily — the same product gets fresh discovery tags tomorrow', () => {
    const today = pickAdHashtags(product, 'tiktok', t1);
    const tomorrow = pickAdHashtags(product, 'tiktok', t1 + DAY);
    // Brand tags are constant by rule; the discovery middle must change.
    const middle = (tags: string[]) => tags.slice(0, -2).join(',');
    expect(middle(today)).not.toBe(middle(tomorrow));
    // Same day, same tags — deterministic (stable for platform APIs/tests).
    expect(pickAdHashtags(product, 'tiktok', t1)).toEqual(today);
  });

  it('dedupes case-insensitively and survives odd product names', () => {
    const tags = pickAdHashtags('  BF Suma  &  BF SUMA  ', 'facebook', t1);
    const lower = tags.map((t) => t.toLowerCase());
    expect(new Set(lower).size).toBe(lower.length);
    expect(pickAdHashtags('', 'instagram', t1).length).toBeLessThanOrEqual(5);
  });

  it('the UI previews the SAME engine the server enforces', () => {
    expect(adTab).toContain('pickAdHashtags');
    expect(adManager).toContain('const finalHashtags = pickAdHashtags');
    // Campaign saves clamp to THIS platform's limit, not a generic 12.
    expect(adManager).toContain('PLATFORM_HASHTAG_LIMITS[args.platform]');
  });

  it('captions speak some Swahili — buyers respond to their language', () => {
    expect(adTab).toContain('Afya ni utajiri');
    expect(adTab).toContain('Afya bora kila siku');
  });
});

describe('Ad Manager UX: built for a 55-year-old', () => {
  it('the home explains the flow in three plain steps', () => {
    expect(adTab).toContain('Pick your product');
    expect(adTab).toContain('We build the ad');
    expect(adTab).toContain('You publish & pay');
  });

  it('budget has one-tap presets — no typing required', () => {
    expect(adTab).toContain('KES {amount.toLocaleString()}');
    expect(adTab).toContain('[500, 1000, 2000, 5000]');
  });

  it('the review step says the WhatsApp link rides every version', () => {
    expect(adTab).toContain('your WhatsApp link');
  });

  it('no copy contradicts the KES 500 minimum', () => {
    expect(adTab).not.toContain("there's no minimum");
  });
});
