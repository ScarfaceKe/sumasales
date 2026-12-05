/**
 * STOREFRONT-ONLY WHATSAPP TRACKING.
 *
 * This module is imported by the two online-store surfaces (the storefront and
 * the enquiry confirmation page), never by the main Sumasales marketing site.
 * It deliberately does nothing until one of those pages mounts.
 *
 * Two supported transports, never both at once:
 *   1. Google Tag Manager — set VITE_GTM_ID. The custom
 *      `whatsapp_enquiry_initiated` event is pushed to `dataLayer` for a Google
 *      Ads conversion tag configured inside GTM.
 *   2. Google Ads tag — set VITE_GOOGLE_ADS_ID and
 *      VITE_GOOGLE_ADS_WHATSAPP_CONVERSION_LABEL. gtag.js is loaded on store
 *      pages only and the conversion is sent directly.
 *
 * The event name says INITIATED, not sent: clicking Order Now opens WhatsApp,
 * but only the customer can press Send there. `message_sent` is always false,
 * and no event is emitted for simply viewing or browsing a product.
 */

const ENQUIRY_EVENT = "whatsapp_enquiry_initiated";
const MAX_REMEMBERED_EVENTS = 50;

type StoreAnalyticsConfig = {
  gtmId?: string;
  googleAdsId?: string;
  conversionLabel?: string;
};

export type StoreWhatsAppEnquiry = {
  storeSlug: string;
  storeName?: string;
  productId?: string;
  productName?: string;
  source: "product_order";
  /** Defaults to the current URL's Google Ads / UTM classification. */
  acquisition?: string;
  /** Optional for tests and retry-safe callers. */
  eventId?: string;
};

let initialized = false;
const trackedEventIds = new Set<string>();

function enabled(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function readConfig(): StoreAnalyticsConfig {
  return {
    gtmId: enabled(import.meta.env.VITE_GTM_ID),
    googleAdsId: enabled(import.meta.env.VITE_GOOGLE_ADS_ID),
    conversionLabel: enabled(import.meta.env.VITE_GOOGLE_ADS_WHATSAPP_CONVERSION_LABEL),
  };
}

function dataLayer(): unknown[] {
  window.dataLayer = window.dataLayer || [];
  return window.dataLayer;
}

function addScript(id: string, src: string): void {
  if (typeof document === "undefined" || document.getElementById(id)) return;
  const script = document.createElement("script");
  script.id = id;
  script.async = true;
  script.src = src;
  document.head.appendChild(script);
}

function usableId(value: string | undefined, pattern: RegExp): string | undefined {
  return value && pattern.test(value) ? value : undefined;
}

/**
 * Classify how the visitor reached this storefront. Google Ads auto-tagging
 * uses gclid/gbraid/wbraid; manually tagged campaigns use utm_source=google +
 * a paid utm_medium. Anything else keeps the store's historical "qr_scan"
 * label so existing dashboard reporting does not suddenly go blank.
 */
export function storeAcquisitionSource(search?: string): string {
  const query = search ?? (typeof window !== "undefined" ? window.location.search : "");
  const params = new URLSearchParams(query);
  const source = (params.get("utm_source") ?? "").toLowerCase();
  const medium = (params.get("utm_medium") ?? "").toLowerCase();

  const googleClickId = ["gclid", "gbraid", "wbraid", "dclid"].some((key) =>
    params.has(key),
  );
  const googlePaid =
    source === "google" && ["cpc", "ppc", "paid", "ads"].includes(medium);

  if (googleClickId || googlePaid) return "google_ads";

  if (source) {
    const clean = source.replace(/[^a-z0-9_-]/g, "").slice(0, 40);
    if (clean) return `utm_${clean}`;
  }

  return "qr_scan";
}

/**
 * Load the configured tag once. Safe to call from every store page mount.
 * If neither configuration is present this still creates `dataLayer`, so a
 * GTM container added later can consume the already-emitted events.
 */
export function initStoreAnalytics(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  const config = readConfig();
  const gtmId = usableId(config.gtmId, /^GTM-[A-Z0-9]+$/i);
  const googleAdsId = usableId(config.googleAdsId, /^AW-\d{6,15}$/i);
  const conversionLabel = usableId(config.conversionLabel, /^[A-Za-z0-9_-]+$/);

  dataLayer();

  // GTM owns the conversion tag when a container is configured. Do not also
  // load the direct Google Ads tag: that is how the same click gets counted
  // twice.
  if (gtmId) {
    dataLayer().push({ event: "gtm.js", "gtm.start": Date.now() });
    addScript("sumasales-gtm", `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtmId)}`);
    return;
  }

  if (googleAdsId) {
    dataLayer().push(["js", new Date()]);
    dataLayer().push(["config", googleAdsId]);
    addScript(
      "sumasales-google-ads",
      `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(googleAdsId)}`,
    );
  }

  // Keep the validated values on the module for the conversion call. Using a
  // valid-but-unlabelled Ads ID still loads the tag, but no conversion is sent
  // until the label exists.
  if (googleAdsId && !conversionLabel) {
    console.warn(
      "Google Ads is configured without VITE_GOOGLE_ADS_WHATSAPP_CONVERSION_LABEL; WhatsApp conversions will not be sent.",
    );
  }
}

function createEventId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `wa_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Record one genuine WhatsApp click for Google Ads/GTM.
 *
 * Call this exactly once, inside the click handler. Passing the same `eventId`
 * twice is ignored so a retry or an accidental duplicate invocation cannot
 * count the same click twice. Browsing a product never calls this function.
 */
export function trackStoreWhatsAppEnquiry(input: StoreWhatsAppEnquiry): string | null {
  if (typeof window === "undefined") return null;

  const eventId = enabled(input.eventId) ?? createEventId();
  if (trackedEventIds.has(eventId)) return null;

  trackedEventIds.add(eventId);
  if (trackedEventIds.size > MAX_REMEMBERED_EVENTS) {
    const oldest = trackedEventIds.values().next().value;
    if (oldest) trackedEventIds.delete(oldest);
  }

  initStoreAnalytics();

  const acquisition = input.acquisition ?? storeAcquisitionSource();
  const payload = {
    event: ENQUIRY_EVENT,
    event_id: eventId,
    conversion_type: "whatsapp_click",
    message_sent: false,
    cta_source: input.source,
    acquisition,
    store_slug: input.storeSlug,
    store_name: input.storeName,
    product_id: input.productId,
    product_name: input.productName,
  };

  dataLayer().push(payload);

  const config = readConfig();
  const gtmId = usableId(config.gtmId, /^GTM-[A-Z0-9]+$/i);
  const googleAdsId = usableId(config.googleAdsId, /^AW-\d{6,15}$/i);
  const conversionLabel = usableId(config.conversionLabel, /^[A-Za-z0-9_-]+$/);

  // GTM mode: the container decides how to map the custom event. Direct mode:
  // send the Google Ads conversion from the click itself, never on page load.
  if (!gtmId && googleAdsId && conversionLabel) {
    dataLayer().push([
      "event",
      "conversion",
      {
        send_to: `${googleAdsId}/${conversionLabel}`,
        event_id: eventId,
        transport_type: "beacon",
      },
    ]);
  }

  return eventId;
}
