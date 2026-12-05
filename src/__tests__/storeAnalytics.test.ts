import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ENQUIRY = {
  storeSlug: "dr_kim",
  storeName: "Dr Kim's Shop",
  productId: "p1",
  productName: "NMN Coffee",
  source: "product_order" as const,
};

function pushedObjects(entries: unknown[]): Array<Record<string, unknown>> {
  return entries.filter(
    (entry): entry is Record<string, unknown> =>
      typeof entry === "object" && entry !== null && !Array.isArray(entry),
  );
}

describe("store acquisition source", () => {
  it("recognises Google Ads auto-tagging and paid Google UTMs", async () => {
    const { storeAcquisitionSource } = await import("../lib/storeAnalytics");

    expect(storeAcquisitionSource("?gclid=abc123")).toBe("google_ads");
    expect(storeAcquisitionSource("?gbraid=abc123")).toBe("google_ads");
    expect(
      storeAcquisitionSource("?utm_source=google&utm_medium=cpc&utm_campaign=bf_suma"),
    ).toBe("google_ads");
    expect(storeAcquisitionSource("?utm_source=facebook&utm_medium=paid_social")).toBe(
      "utm_facebook",
    );
    expect(storeAcquisitionSource("")).toBe("qr_scan");
  });
});

describe("store WhatsApp enquiry event", () => {
  beforeEach(() => {
    window.dataLayer = [];
    document.getElementById("sumasales-gtm")?.remove();
    document.getElementById("sumasales-google-ads")?.remove();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    window.dataLayer = [];
    document.getElementById("sumasales-gtm")?.remove();
    document.getElementById("sumasales-google-ads")?.remove();
  });

  it("emits one initiated-only event per click, even if called twice with the same id", async () => {
    vi.stubEnv("VITE_GTM_ID", "");
    vi.stubEnv("VITE_GOOGLE_ADS_ID", "");
    vi.stubEnv("VITE_GOOGLE_ADS_WHATSAPP_CONVERSION_LABEL", "");

    const { initStoreAnalytics, trackStoreWhatsAppEnquiry } = await import(
      "../lib/storeAnalytics"
    );
    initStoreAnalytics();

    expect(
      trackStoreWhatsAppEnquiry({ ...ENQUIRY, eventId: "click-1" }),
    ).toBe("click-1");
    expect(
      trackStoreWhatsAppEnquiry({ ...ENQUIRY, eventId: "click-1" }),
    ).toBeNull();

    const events = pushedObjects(window.dataLayer ?? []).filter(
      (entry) => entry.event === "whatsapp_enquiry_initiated",
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event_id: "click-1",
      conversion_type: "whatsapp_click",
      message_sent: false,
      cta_source: "product_order",
      store_slug: "dr_kim",
      product_name: "NMN Coffee",
    });
    expect(document.getElementById("sumasales-google-ads")).toBeNull();
    expect(document.getElementById("sumasales-gtm")).toBeNull();
  });

  it("loads gtag.js and sends one direct Google Ads conversion when configured", async () => {
    vi.stubEnv("VITE_GTM_ID", "");
    vi.stubEnv("VITE_GOOGLE_ADS_ID", "AW-123456789");
    vi.stubEnv("VITE_GOOGLE_ADS_WHATSAPP_CONVERSION_LABEL", "AbCdEf");

    const { initStoreAnalytics, trackStoreWhatsAppEnquiry } = await import(
      "../lib/storeAnalytics"
    );
    initStoreAnalytics();
    trackStoreWhatsAppEnquiry({ ...ENQUIRY, eventId: "click-ads" });

    const script = document.getElementById("sumasales-google-ads");
    expect(script?.getAttribute("src")).toContain(
      "googletagmanager.com/gtag/js?id=AW-123456789",
    );
    expect(document.getElementById("sumasales-gtm")).toBeNull();

    const conversion = (window.dataLayer ?? []).find(
      (entry) =>
        Array.isArray(entry) && entry[0] === "event" && entry[1] === "conversion",
    ) as unknown[] | undefined;
    expect(conversion?.[2]).toMatchObject({
      send_to: "AW-123456789/AbCdEf",
      event_id: "click-ads",
      transport_type: "beacon",
    });
    expect(
      (window.dataLayer ?? []).filter(
        (entry) => Array.isArray(entry) && entry[1] === "conversion",
      ),
    ).toHaveLength(1);
  });

  it("uses GTM when both GTM and direct Ads are configured, avoiding a double count", async () => {
    vi.stubEnv("VITE_GTM_ID", "GTM-ABC123");
    vi.stubEnv("VITE_GOOGLE_ADS_ID", "AW-123456789");
    vi.stubEnv("VITE_GOOGLE_ADS_WHATSAPP_CONVERSION_LABEL", "AbCdEf");

    const { initStoreAnalytics, trackStoreWhatsAppEnquiry } = await import(
      "../lib/storeAnalytics"
    );
    initStoreAnalytics();
    trackStoreWhatsAppEnquiry({ ...ENQUIRY, eventId: "click-gtm" });

    expect(
      document
        .getElementById("sumasales-gtm")
        ?.getAttribute("src"),
    ).toContain("googletagmanager.com/gtm.js?id=GTM-ABC123");
    expect(document.getElementById("sumasales-google-ads")).toBeNull();
    expect(
      (window.dataLayer ?? []).some(
        (entry) =>
          Array.isArray(entry) && entry[0] === "event" && entry[1] === "conversion",
      ),
    ).toBe(false);
    expect(
      pushedObjects(window.dataLayer ?? []).filter(
        (entry) => entry.event === "whatsapp_enquiry_initiated",
      ),
    ).toHaveLength(1);
  });
});
