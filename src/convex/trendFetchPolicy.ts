/**
 * TREND FETCH POLICY — pure (non-Convex) helpers for the built-in trend
 * auto-fetcher.
 *
 * The dashboard's trending-hashtag feed used to be push-only: an external
 * scraping repo had to POST results to /api/trends/ingest, so the panel sat
 * on "Awaiting scraper" until someone ran that repo. This module backs the
 * built-in fetcher (trendFetch.ts) that pulls a REAL public trends feed —
 * Google Trends' per-country daily-trends RSS — maps each trending term to a
 * canonical hashtag + niche cluster, and converts its traffic signal into the
 * 0-100 heat score the AI hashtag engine already consumes.
 *
 * Kept out of trendFetch.ts (which imports Convex runtime values) so the
 * parsing/scoring contract can be unit-tested in isolation — the same split
 * as trendIngestPolicy.ts.
 */

import { canonicalHashtag } from "./trendIngestPolicy";

/** One trending term parsed out of a public trends feed. */
export interface ParsedTrendTerm {
  term: string;
  /** Approximate search volume reported by the feed; 0 when unknown. */
  traffic: number;
}

/** Decode the handful of XML entities that show up in trend titles. */
export function decodeXmlEntities(raw: string): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCodePoint(n) : "";
    })
    .trim();
}

/**
 * Parse Google Trends daily-trends RSS into (term, traffic) pairs.
 * Minimal regex extraction on purpose — the default Convex runtime has no
 * DOMParser, and a full XML parser is overkill for the two fields we read.
 * Malformed feeds yield an empty list, never a throw.
 */
export function parseGoogleTrendsRss(xml: string): ParsedTrendTerm[] {
  if (typeof xml !== "string" || !xml) return [];
  const items = xml.match(/<item\b[\s\S]*?<\/item>/g) ?? [];
  const out: ParsedTrendTerm[] = [];
  for (const item of items) {
    const titleMatch = /<title>([\s\S]*?)<\/title>/.exec(item);
    if (!titleMatch) continue;
    const term = decodeXmlEntities(titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, ""));
    if (!term) continue;
    const trafficMatch = /<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/.exec(item);
    out.push({ term, traffic: parseTraffic(trafficMatch?.[1] ?? "") });
  }
  return out;
}

/** "200+" / "2,000+" / "5000" → integer volume; garbage → 0. */
export function parseTraffic(raw: string): number {
  if (typeof raw !== "string") return 0;
  const match = raw.replace(/[, ]/g, "").match(/(\d+)/);
  if (!match) return 0;
  const n = parseInt(match[1], 10);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Turn a trending search term into a canonical hashtag.
 * "de la rue kenya stake" → "#DeLaRueKenyaStake". Returns null when the term
 * cannot make a valid tag (too short/long after normalization).
 */
export function toHashtag(term: string): string | null {
  if (typeof term !== "string") return null;
  const words = term
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (words.length === 0) return null;
  const camel = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("");
  return canonicalHashtag(camel);
}

/**
 * NICHE GATE — does this trending term belong in a health-supplement feed?
 *
 * The first fetcher shipped mirrored Google Trends verbatim, so the owner's
 * dashboard filled with #PortugalVsNorway, #TemiNkem and #TeachersDay: global
 * sport and world events that a BF Suma distributor can never sell against.
 * The feed looked alive and was commercially worthless — worse than empty,
 * because it displaced real niche signal.
 *
 * Two-sided on purpose: an ALLOW list of health/wellness/supplement language
 * (so genuinely on-niche trends get through even if phrased oddly) and a
 * DENY list of the high-volume sports/entertainment/politics terms that would
 * otherwise dominate every daily batch. Deny wins on conflict.
 */
const NICHE_TERMS = [
  // conditions & symptoms people actually ask about
  "health", "healthy", "illness", "disease", "cancer", "diabetes", "blood sugar",
  "blood pressure", "hypertension", "cholesterol", "arthritis", "joint pain",
  "muscle", "immunity", "immune", "infection", "inflammat", "fatigue",
  "stress", "anxiety", "depression", "sleep", "insomnia", "digestion", "detox",
  "nutrition", "vitamin", "supplement", "protein", "collagen", "probiotic",
  "antioxidant", "longevity", "wellness", "fitness", "weight loss", "obesity",
  "hormone", "fertility", "skin", "hair", "energy", "recovery", "pain",
  "medicine", "medical", "doctor", "hospital", "nurse", "clinic", "therapy",
  "mental health", "pregnancy", "children health", "aging", "longevity",
  // Kenyan / East African health vocabulary
  "afya", "hospitali", "daktari", "ugonjwa", "magonjwa",
];

const NICHE_DENY_TERMS = [
  // sport — the single biggest source of useless trending volume
  "football", "soccer", "match", "game", "goal", "score", "league", "cup",
  "premier", "champions", "tournament", "striker", "coach", "player", "team",
  "cricket", "rugby", "basketball", "tennis", "olympic", "world cup", "vs",
  "nba", "nfl", "fifa", "transfer", "season", "playoff", "motogp", "f1",
  // general news noise
  "election", "president", "minister", "parliament", "government", "war",
  "earthquake", "weather", "flight", "traffic", "movie", "film", "series",
  "actor", "actress", "singer", "album", "song", "celebrity", "kardashian",
  "euro", "nfl", "oscar", "grammy", "netflix", "box office",
];

function normalizeForMatch(term: string): string {
  return term.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Whole-word containment. The deny list is full of SHORT tokens ("nfl", "f1",
 * "vs", "cup", "goal"), and plain substring matching made "nfl" match inside
 * "i-nfl-amatory" — silently rejecting "anti inflammatory foods", a trend a
 * supplement distributor should absolutely get. Short tokens must match as
 * words, never as fragments.
 */
function hasWholeWord(normalized: string, phrase: string): boolean {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|\\s)${escaped}(\\s|$)`).test(normalized);
}

/**
 * True only for trends a supplement distributor can actually post about.
 * Deny list is checked first: a term can mention "health" and still be a
 * football story about a player's health.
 */
export function isOnNiche(term: string): boolean {
  if (typeof term !== "string") return false;
  const t = normalizeForMatch(term);
  if (t.length < 3) return false;
  // Hashtags arrive CAMEL-CASED with no spaces ("#SpainFootball",
  // "#PortugalVsNorway"). Word-boundary matching alone lets those slide past
  // the deny list — "spainfootball" is one token, so `football` never
  // matches at a boundary. Strip the spaces and substring-match as well, so
  // a squashed sport tag cannot survive the purge.
  const squashed = t.replace(/\s+/g, "");
  if (NICHE_DENY_TERMS.some((d) => hasWholeWord(t, normalizeForMatch(d)))) return false;
  if (NICHE_DENY_TERMS.some((d) => {
    const needle = normalizeForMatch(d).replace(/\s+/g, "");
    return needle.length >= 4 && squashed.includes(needle);
  })) {
    return false;
  }
  return NICHE_TERMS.some((n) => t.includes(normalizeForMatch(n)));
}

/**
 * Map a traffic signal to a 0-100 heat score, log-scaled against the batch's
 * hottest term so the top trend reads ~100 and smaller ones taper to ~40 —
 * monotonic in traffic, never above the schema's 100 ceiling.
 */
export function scoreFromTraffic(traffic: number, maxTraffic: number): number {
  const t = Math.max(0, Number(traffic) || 0);
  const max = Math.max(0, Number(maxTraffic) || 0);
  if (t <= 0 || max <= 0) return 50;
  const ratio = Math.log10(t + 1) / Math.log10(max + 1);
  return Math.max(35, Math.min(100, Math.round(40 + ratio * 60)));
}
