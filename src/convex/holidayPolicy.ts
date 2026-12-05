/**
 * HOLIDAY OFFER LANE — deterministic, approval-gated by the owner's settings.
 *
 * The owner turns holiday offers on and chooses a discount. This module then
 * picks a product the store actually sells that is either an immune-boosting
 * product (category contains "immune" or a verified immune product name) or
 * one of the three coffees:
 * 4 in 1 Ginseng Coffee, 4 in 1 Cordyceps/Cordiceps Coffee, 4 in 1 Reishi
 * Coffee. If the active campaign already sells that product, it picks a
 * different eligible one. It never changes a storefront price; the discount is
 * confirmed by the seller in WhatsApp.
 */

export const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

export type Holiday = {
  key: string;
  name: string;
  month: number; // 1-12
  day: number;
  countries: Array<"KE" | "UG" | "TZ" | "RW">;
};

export type HolidayProduct = {
  id: string;
  name: string;
  category: string;
  price?: string;
  benefits?: string[];
};

export type UpcomingHoliday = {
  holiday: Holiday;
  dateKey: string; // Nairobi YYYY-MM-DD
  scheduledAt: number; // 10:30 Nairobi on the holiday
  daysUntil: number;
};

const KENYA: Holiday["countries"] = ["KE"];
const UGANDA: Holiday["countries"] = ["UG"];
const TANZANIA: Holiday["countries"] = ["TZ"];
const RWANDA: Holiday["countries"] = ["RW"];

/**
 * Fixed-date holidays only. Eid and other lunar holidays move every year and
 * are deliberately not guessed here — an owner can still run a campaign for
 * them manually.
 */
export const HOLIDAYS: Holiday[] = [
  { key: "new-year", name: "New Year's Day", month: 1, day: 1, countries: ["KE", "UG", "TZ", "RW"] },
  { key: "zanzibar-revolution", name: "Zanzibar Revolution Day", month: 1, day: 12, countries: TANZANIA },
  { key: "uganda-liberation", name: "Liberation Day", month: 1, day: 26, countries: UGANDA },
  { key: "valentines", name: "Valentine's Day", month: 2, day: 14, countries: ["KE", "UG", "TZ", "RW"] },
  { key: "womens-day", name: "International Women's Day", month: 3, day: 8, countries: ["KE", "UG", "TZ", "RW"] },
  { key: "rwanda-memorial", name: "Genocide Memorial Day", month: 4, day: 7, countries: RWANDA },
  { key: "tanzania-union", name: "Union Day", month: 4, day: 26, countries: TANZANIA },
  { key: "labour-day", name: "Labour Day", month: 5, day: 1, countries: ["KE", "UG", "TZ", "RW"] },
  { key: "madaraka-day", name: "Madaraka Day", month: 6, day: 1, countries: KENYA },
  { key: "uganda-martyrs", name: "Martyrs' Day", month: 6, day: 3, countries: UGANDA },
  { key: "rwanda-independence", name: "Independence Day", month: 7, day: 1, countries: RWANDA },
  { key: "rwanda-liberation", name: "Liberation Day", month: 7, day: 4, countries: RWANDA },
  { key: "nane-nane", name: "Nane Nane Day", month: 8, day: 8, countries: TANZANIA },
  { key: "uganda-independence", name: "Independence Day", month: 10, day: 9, countries: UGANDA },
  { key: "nyerere-day", name: "Nyerere Day", month: 10, day: 14, countries: TANZANIA },
  { key: "mashujaa-day", name: "Mashujaa Day", month: 10, day: 20, countries: KENYA },
  { key: "jamhuri-day", name: "Jamhuri Day", month: 12, day: 12, countries: KENYA },
  { key: "christmas", name: "Christmas Day", month: 12, day: 25, countries: ["KE", "UG", "TZ", "RW"] },
  { key: "new-years-eve", name: "New Year's Eve", month: 12, day: 31, countries: ["KE", "UG", "TZ", "RW"] },
];

export function normalizeCountry(raw: string | null | undefined): "KE" | "UG" | "TZ" | "RW" {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "ug" || value.includes("uganda")) return "UG";
  if (value === "tz" || value.includes("tanzania")) return "TZ";
  if (value === "rw" || value.includes("rwanda")) return "RW";
  return "KE";
}

export function holidaysForCountry(raw: string | null | undefined): Holiday[] {
  const country = normalizeCountry(raw);
  return HOLIDAYS.filter((holiday) => holiday.countries.includes(country));
}

export function nairobiDateKey(now = Date.now()): string {
  const local = new Date(now + EAT_OFFSET_MS);
  return [
    local.getUTCFullYear(),
    String(local.getUTCMonth() + 1).padStart(2, "0"),
    String(local.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

function nairobiDayStartUtc(now = Date.now()): number {
  const local = new Date(now + EAT_OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - EAT_OFFSET_MS;
}

export function holidayAt(
  holiday: Holiday,
  year: number,
): { dateKey: string; scheduledAt: number } {
  const scheduledAt =
    Date.UTC(year, holiday.month - 1, holiday.day, 10, 30, 0, 0) - EAT_OFFSET_MS;
  const dateKey = `${year}-${String(holiday.month).padStart(2, "0")}-${String(holiday.day).padStart(2, "0")}`;
  return { dateKey, scheduledAt };
}

/**
 * The next holiday occurrence for this store's country, including today.
 * Today's 10:30 slot is returned even if it has passed; the scheduler checks
 * the timestamp before creating anything.
 */
export function nextHoliday(
  now = Date.now(),
  country?: string | null,
): UpcomingHoliday | null {
  const todayStart = nairobiDayStartUtc(now);
  const thisYear = new Date(todayStart + EAT_OFFSET_MS).getUTCFullYear();
  const candidates: UpcomingHoliday[] = [];
  for (const holiday of holidaysForCountry(country)) {
    for (const year of [thisYear, thisYear + 1]) {
      const occurrence = holidayAt(holiday, year);
      if (occurrence.scheduledAt < todayStart) continue; // yesterday or earlier
      candidates.push({
        holiday,
        ...occurrence,
        daysUntil: Math.round((occurrence.scheduledAt - todayStart) / DAY),
      });
    }
  }
  candidates.sort((a, b) => a.scheduledAt - b.scheduledAt);
  return candidates[0] ?? null;
}

export function isEligibleHolidayProduct(product: HolidayProduct): boolean {
  const category = product.category.toLowerCase();
  const name = product.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (category.includes("immune")) return true;
  // The live catalogue mostly uses the generic "BF Suma" category, so the
  // immune products are also identified by their exact product-family names.
  // These are the products the medical/verified knowledge marks for immune
  // support; unrelated coffees and supplements are deliberately excluded.
  if (
    /\bquad reishi\b/.test(name) ||
    /\bganoderma spores\b/.test(name) ||
    /\byunzhi essence\b/.test(name) ||
    /\bvitamin c chewable\b/.test(name)
  ) {
    return true;
  }
  return (
    /\bginseng\s+coffee\b/.test(name) ||
    /\bcordyceps\s+coffee\b/.test(name) ||
    /\bcordiceps\s+coffee\b/.test(name) ||
    /\breishi\s+coffee\b/.test(name)
  );
}

/**
 * Pick a DIFFERENT eligible product. The owner asked for a product that is
 * different from the current campaign, so when the only eligible product is
 * already being promoted we skip the holiday post rather than repeating it.
 */
export function pickHolidayProduct<T extends HolidayProduct>(
  products: T[],
  activeProductId?: string | null,
): T | null {
  const eligible = products.filter(isEligibleHolidayProduct);
  if (eligible.length === 0) return null;
  if (!activeProductId) return eligible[0] ?? null;
  return eligible.find((product) => product.id !== activeProductId) ?? null;
}

export function clampDiscountPercent(raw: number | null | undefined): number {
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(50, Math.round(raw ?? 0)));
}

export function holidayPostKey(storeId: string, dateKey: string): string {
  return `holiday:${storeId}:${dateKey}`;
}

export function buildHolidayTrackingUrl(input: {
  storeUrl: string;
  dateKey: string;
  referralCode?: string;
}): string {
  const url = new URL(input.storeUrl);
  url.searchParams.set("utm_source", "sumagrowth");
  url.searchParams.set("utm_medium", "holiday");
  url.searchParams.set("utm_campaign", `holiday-${input.dateKey}`);
  if (input.referralCode) url.searchParams.set("ref", input.referralCode);
  return url.toString();
}

export function buildHolidayPost(input: {
  storeName: string;
  holiday: Holiday;
  dateKey: string;
  product: HolidayProduct;
  discountPercent: number;
  storeUrl: string;
  referralCode?: string;
}): { caption: string; hashtags: string[]; trackingUrl: string } {
  const discount = clampDiscountPercent(input.discountPercent);
  const trackingUrl = buildHolidayTrackingUrl({
    storeUrl: input.storeUrl,
    dateKey: input.dateKey,
    referralCode: input.referralCode,
  });
  const caption = [
    `Happy ${input.holiday.name} from ${input.storeName}!`,
    "",
    discount > 0
      ? `Enjoy ${discount}% off ${input.product.name} when you order on WhatsApp today.`
      : `Celebrate with ${input.product.name} today.`,
    `${input.product.name} is part of our ${input.product.category} range.`,
    "",
    "Tap the link, chat with us on WhatsApp and mention this holiday offer before midnight.",
    trackingUrl,
  ].join("\n");
  const holidayTag = `#${input.holiday.name.replace(/[^A-Za-z0-9]/g, "") || "Holiday"}`;
  return {
    caption,
    hashtags: ["#SumaSales", "#BFSuma", holidayTag],
    trackingUrl,
  };
}
