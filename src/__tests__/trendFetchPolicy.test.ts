import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  decodeXmlEntities,
  parseGoogleTrendsRss,
  parseTraffic,
  scoreFromTraffic,
  isOnNiche,
  toHashtag,
} from "../convex/trendFetchPolicy";
import { TREND_COUNTRIES } from "../convex/trendIngestPolicy";
import { NO_TRENDS_FEED } from "../convex/trendFetch";

const trendFetchSrc = readFileSync(
  join(resolve(__dirname, "../../"), "src/convex/trendFetch.ts"),
  "utf8",
);

/**
 * The built-in trend fetcher turns a REAL public feed (Google Trends
 * daily-trends RSS) into the rows the AI hashtag engine reads. These tests
 * pin its parsing/scoring contract: if RSS extraction or hashtag
 * normalization drifts, the dashboard feed goes empty again ("Awaiting
 * scraper") even though the fetch itself succeeded.
 */

const SAMPLE_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:ht="https://trends.google.com/trending/rss" version="2.0">
\t<channel>
\t\t<title>Daily Search Trends</title>
\t\t<item>
\t\t\t<title>chatgpt login</title>
\t\t\t<ht:approx_traffic>200+</ht:approx_traffic>
\t\t\t<pubDate>Sun, 4 Oct 2026 22:40:00 -0700</pubDate>
\t\t</item>
\t\t<item>
\t\t\t<title>de la rue kenya stake acquisition</title>
\t\t\t<ht:approx_traffic>2,000+</ht:approx_traffic>
\t\t</item>
\t\t<item>
\t\t\t<title>detox &amp; wellness tips</title>
\t\t\t<ht:approx_traffic>100+</ht:approx_traffic>
\t\t</item>
\t</channel>
</rss>`;

describe("trendFetchPolicy (built-in auto-fetcher)", () => {
  describe("parseGoogleTrendsRss", () => {
    it("extracts terms and traffic from real-shaped RSS", () => {
      const parsed = parseGoogleTrendsRss(SAMPLE_RSS);
      expect(parsed).toEqual([
        { term: "chatgpt login", traffic: 200 },
        { term: "de la rue kenya stake acquisition", traffic: 2000 },
        { term: "detox & wellness tips", traffic: 100 },
      ]);
    });

    it("decodes XML entities in titles", () => {
      const parsed = parseGoogleTrendsRss(SAMPLE_RSS);
      expect(parsed[2].term).toBe("detox & wellness tips");
    });

    it("returns [] for malformed or empty input, never throws", () => {
      expect(parseGoogleTrendsRss("")).toEqual([]);
      expect(parseGoogleTrendsRss("<rss></rss>")).toEqual([]);
      expect(parseGoogleTrendsRss(undefined as unknown as string)).toEqual([]);
    });

    it("skips items with an empty title", () => {
      const xml = `<rss><item><title></title><ht:approx_traffic>50+</ht:approx_traffic></item></rss>`;
      expect(parseGoogleTrendsRss(xml)).toEqual([]);
    });
  });

  describe("parseTraffic", () => {
    it("parses plus-suffixed and comma-grouped volumes", () => {
      expect(parseTraffic("200+")).toBe(200);
      expect(parseTraffic("2,000+")).toBe(2000);
      expect(parseTraffic("5000")).toBe(5000);
    });

    it("returns 0 for unparseable input", () => {
      expect(parseTraffic("")).toBe(0);
      expect(parseTraffic("n/a")).toBe(0);
    });
  });

  describe("toHashtag", () => {
    it("CamelCases multi-word trending terms into canonical tags", () => {
      expect(toHashtag("chatgpt login")).toBe("#ChatgptLogin");
      expect(toHashtag("detox & wellness tips")).toBe("#DetoxWellnessTips");
      expect(toHashtag("  LSD  ")).toBe("#Lsd");
    });

    it("rejects terms that cannot make a valid tag", () => {
      expect(toHashtag("AI")).toBeNull(); // 2 chars after normalization
      expect(toHashtag("")).toBeNull();
      expect(toHashtag("!!!")).toBeNull();
    });
  });

  describe("scoreFromTraffic", () => {
    it("scales the hottest term of a batch to the top of the range", () => {
      expect(scoreFromTraffic(2000, 2000)).toBe(100);
    });

    it("is monotonic in traffic and never leaves 0-100", () => {
      const low = scoreFromTraffic(100, 2000);
      const mid = scoreFromTraffic(500, 2000);
      const high = scoreFromTraffic(2000, 2000);
      expect(low).toBeGreaterThanOrEqual(35);
      expect(low).toBeLessThan(mid);
      expect(mid).toBeLessThanOrEqual(high);
      expect(high).toBeLessThanOrEqual(100);
    });

    it("falls back to a neutral score when traffic is unknown", () => {
      expect(scoreFromTraffic(0, 0)).toBe(50);
      expect(scoreFromTraffic(0, 1000)).toBe(50);
    });
  });

  describe("fetch coverage — every supported market is actually fetched", () => {
    // A distributor in a market we do not fetch for silently falls back to
    // global trends instead of their own country's momentum. The policy's
    // TREND_COUNTRIES is the contract: the fetcher must cover all of them.
    it("fetches every market except the declared no-feed ones", () => {
      // TREND_COUNTRIES is the contract. Rwanda is declared unsupported
      // (Google answers 400 for geo=RW), so fetching it would log a false
      // failure on every single run.
      const fetched = new Set(
        [...trendFetchSrc.matchAll(/country:\s*"([A-Za-z ]+)"/g)].map((m) => m[1]),
      );
      const expected = new Set(TREND_COUNTRIES);
      for (const skipped of NO_TRENDS_FEED) expected.delete(skipped);
      expect(fetched).toEqual(expected);
      // The skip list must only name real, supported countries.
      for (const skipped of NO_TRENDS_FEED) {
        expect(TREND_COUNTRIES as readonly string[]).toContain(skipped);
        expect(fetched.has(skipped)).toBe(false);
      }
    });

    it("gives each market a distinct, valid Google Trends geo code", () => {
      const geos = [...trendFetchSrc.matchAll(/geo:\s*"([A-Z]{2})"/g)].map((m) => m[1]);
      expect(geos.length).toBe(TREND_COUNTRIES.length - NO_TRENDS_FEED.length);
      expect(new Set(geos).size).toBe(geos.length); // no duplicated geo
      expect(geos).not.toContain("RW"); // the 400 market must never be requested
    });

    it("stays under the ingest ceiling once mirrored across platforms", () => {
      // Each term is written once per platform; the batches must stay under
      // ingestTrendsInternal's 100-row refusal or a busy day would 500.
      const perBatch = Number(/const MAX_PER_BATCH = (\d+);/.exec(trendFetchSrc)?.[1]);
      const platforms = Number(/const PLATFORMS = \[([^\]]*)\]/.exec(trendFetchSrc)?.[1].split(",").length);
      expect(platforms).toBeGreaterThan(1); // mirroring is real
      expect(perBatch).toBeLessThanOrEqual(100);
      // 30 terms/geo * 3 platforms = 90 = exactly one batch today; the
      // slicing loop must exist so a bigger feed splits instead of failing.
      expect(trendFetchSrc).toContain("i += MAX_PER_BATCH");
    });
  });

  describe("decodeXmlEntities", () => {
    it("handles named and numeric entities", () => {
      expect(decodeXmlEntities("a &amp; b &lt;c&gt; &#39;d&#39;")).toBe(
        "a & b <c> 'd'",
      );
    });
  });
});

describe("isOnNiche — the feed must be sellable, not just alive", () => {
  it("KEEPS health and supplement trends a distributor can post about", () => {
    for (const t of [
      "Diabetes treatment", "high blood pressure", "joint pain relief",
      "best vitamins for immunity", "collagen supplements", "weight loss",
      "mental health", "gut health", "protein powder", "anti inflammatory foods",
      "afya ya kwanza", "hospitali",
    ]) {
      expect(isOnNiche(t)).toBe(true);
    }
  });

  it("REJECTS the sport and world-event noise that filled the feed", () => {
    // These are the exact terms that made the owner's dashboard worthless:
    // #EINIO, #PortugalVsNorway, #TemiNkem, #TeachersDay.
    for (const t of [
      "Portugal vs Norway", "Netherlands vs Serbia", "Temi Nkem", " Teachers Day",
      "FIFA World Cup", "Premier League", "NBA playoffs", "tennis champion",
      "Election results", "president speaks", "earthquake today",
      "new movie release", "celebrity news", "flight delays",
    ]) {
      expect(isOnNiche(t)).toBe(false);
    }
  });

  it("deny wins when a term carries both signals", () => {
    // A football story about a player's health must not slip through the
    // allow-list just because it contains "health".
    expect(isOnNiche("football player health concerns")).toBe(false);
    expect(isOnNiche("match fitness injury")).toBe(false);
  });

  it("is case- and punctuation-insensitive, and rejects junk", () => {
    expect(isOnNiche("DIABETES")).toBe(true);
    expect(isOnNiche("diabetes")).toBe(true);
    expect(isOnNiche("")).toBe(false);
    expect(isOnNiche("a")).toBe(false);
  });
});
