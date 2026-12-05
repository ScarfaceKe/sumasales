import { describe, it, expect } from "vitest";
import {
  WHATSAPP_PLACEHOLDER,
  applyRealWhatsappLink,
  buildPostMessage,
  captionFromModelOutput,
  extractJsonObject,
  fallbackCaption,
  looksLikeJsonPayload,
  normalizeHashtagList,
  normalizeWhatsappDigits,
  sanitizePostMessage,
  stripJsonLeak,
  stripPlaceholders,
  urlMatchTokens,
  whatsappLinkFor,
} from "../convex/postCopyPolicy";

const LINK = "https://wa.me/254720754565";

describe("postCopyPolicy — the JSON that leaked into the owner's post", () => {
  it("parses a plain JSON response", () => {
    expect(extractJsonObject('{"caption":"Hi","hashtags":["#a"]}')).toEqual({
      caption: "Hi",
      hashtags: ["#a"],
    });
  });

  it("parses a ```json fenced response (the common Gemini answer)", () => {
    const raw = '```json\n{"caption":"Strong day","hashtags":["#bfsuma"],"whatsappCTA":"Chat with us on WhatsApp"}\n```';
    expect(extractJsonObject<{ caption: string }>(raw)?.caption).toBe("Strong day");
  });

  it("parses JSON wrapped in prose", () => {
    const raw = 'Sure! Here is the post:\n{"caption":"Vitals up","hashtags":[]}\nHope that helps.';
    expect(extractJsonObject<{ caption: string }>(raw)?.caption).toBe("Vitals up");
  });

  it("returns null for junk instead of throwing", () => {
    expect(extractJsonObject("no json here at all")).toBeNull();
    expect(extractJsonObject("[1,2,3]")).toBeNull(); // arrays are not our shape
    expect(extractJsonObject(undefined)).toBeNull();
  });

  it("never lets the raw payload become the caption", () => {
    // The exact shape the owner saw on Facebook.
    const leaked = '{"caption":"Boost your energy","hashtags":["#bfsuma","#bfsumakenya"],"whatsappCTA":"Chat with us on WhatsApp here: [WHATSAPP_LINK]"}';
    const salvaged = captionFromModelOutput(leaked);
    expect(salvaged).toBe("Boost your energy");
    expect(salvaged).not.toContain("{");
    expect(salvaged).not.toContain('"caption"');
  });

  it("salvages prose from a fenced-but-unparseable response", () => {
    const salvaged = captionFromModelOutput("```\nGreat for joint comfort 💪\n```");
    expect(salvaged).toBe("Great for joint comfort 💪");
  });

  it("returns '' rather than shipping a payload when there is no prose", () => {
    expect(captionFromModelOutput('{"a":1}')).toBe("");
    expect(captionFromModelOutput("```json\n{}\n```")).toBe("");
  });

  it("stripJsonLeak removes fenced blocks and embedded objects", () => {
    expect(stripJsonLeak('Nice one. {"caption":"x","hashtags":["#a"]}')).toBe("Nice one.");
    expect(stripJsonLeak('```json\n{"caption":"x"}\n```')).toBe("");
    expect(stripJsonLeak('```json\n{"caption":"x"}\n```')).not.toContain("caption");
  });

  it("leaves ordinary prose braces alone", () => {
    expect(sanitizePostMessage("Your {daily} dose 💊")).toBe("Your {daily} dose 💊");
  });

  it("flags model payloads", () => {
    expect(looksLikeJsonPayload('{"caption":"x"}')).toBe(true);
    expect(looksLikeJsonPayload("```json\n{}\n```")).toBe(true);
    expect(looksLikeJsonPayload("Boost your energy 💪")).toBe(false);
    expect(looksLikeJsonPayload("")).toBe(false);
  });
});

describe("postCopyPolicy — the WhatsApp link must be REAL", () => {
  it("normalises a Kenyan local number to wa.me", () => {
    expect(normalizeWhatsappDigits("+254720754565")).toBe("254720754565");
    expect(normalizeWhatsappDigits("0720754565")).toBe("254720754565");
    expect(normalizeWhatsappDigits("254 720 754 565")).toBe("254720754565");
    expect(normalizeWhatsappDigits("00254720754565")).toBe("254720754565");
    expect(whatsappLinkFor("+254720754565")).toBe(LINK);
  });

  it("drops the local 0 that people type after the country code", () => {
    // How a distributor actually writes it — the extra 0 makes a 13-digit
    // number wa.me accepts and then reports as invalid, i.e. a dead order CTA.
    expect(normalizeWhatsappDigits("+254 0720 754 565")).toBe("254720754565");
    expect(normalizeWhatsappDigits("254-0720-754565")).toBe("254720754565");
    expect(whatsappLinkFor("+254 (0)720 754 565")).toBe(LINK);
    // Other East African country codes behave the same way.
    expect(normalizeWhatsappDigits("+256 0772 123456")).toBe("256772123456");
  });

  it("refuses to invent a link from junk", () => {
    expect(normalizeWhatsappDigits("")).toBeNull();
    expect(normalizeWhatsappDigits("123")).toBeNull();
    expect(normalizeWhatsappDigits(undefined)).toBeNull();
    expect(whatsappLinkFor("call us")).toBeNull();
  });

  it("replaces the [WHATSAPP_LINK] placeholder with the real link", () => {
    const out = applyRealWhatsappLink(
      `Order today. Chat with us on WhatsApp here: ${WHATSAPP_PLACEHOLDER}`,
      LINK,
    );
    expect(out).toContain(LINK);
    expect(out).not.toContain(WHATSAPP_PLACEHOLDER);
  });

  it("overrides a link the model invented with the distributor's real one", () => {
    const out = applyRealWhatsappLink("Chat with us on WhatsApp here: https://wa.me/254700000000", LINK);
    expect(out).toContain(LINK);
    expect(out).not.toContain("254700000000");
  });

  it("appends a real CTA when the copy has none", () => {
    const out = applyRealWhatsappLink("Xpower Man Coffee — daily energy 💪", LINK);
    expect(out).toContain(LINK);
    expect(out).toContain("Xpower Man Coffee");
  });

  it("drops a dead CTA when no number is on file instead of shipping a placeholder", () => {
    const out = applyRealWhatsappLink(
      `Great product. Chat with us on WhatsApp here: ${WHATSAPP_PLACEHOLDER}`,
      null,
    );
    expect(out).not.toContain(WHATSAPP_PLACEHOLDER);
    expect(out).toBe("Great product.");
  });

  it("strips every ALL-CAPS placeholder token", () => {
    expect(stripPlaceholders("See [WHATSAPP_LINK] and [STORE_URL] now")).toBe(
      "See and now",
    );
  });

  it("removes a 'check our stories' style CTA that leads nowhere", () => {
    expect(
      applyRealWhatsappLink("Great product. Check our stories for offers", null),
    ).toBe("Great product.");
  });
});

describe("postCopyPolicy — buildPostMessage (what every lane ships)", () => {
  it("assembles caption + hashtags + CTA with one real link", () => {
    const message = buildPostMessage({
      caption: "Xpower Man Coffee — natural support for everyday energy.",
      hashtags: ["#menshealth", "##bfsuma", "#menshealth"],
      cta: "Chat with us on WhatsApp here: [WHATSAPP_LINK]",
      whatsappLink: LINK,
    });
    expect(message).toContain("Xpower Man Coffee");
    expect(message).toContain("#menshealth");
    expect(message).toContain(LINK);
    expect(message).not.toContain(WHATSAPP_PLACEHOLDER);
    expect(message).not.toContain("##");
    // exactly one link, not two
    expect(message.split(LINK).length - 1).toBe(1);
  });

  it("never ships raw JSON, whatever the caption source did", () => {
    const message = buildPostMessage({
      caption: '{"caption":"Boost energy","hashtags":["#bfsuma"],"whatsappCTA":"Chat with us"}',
      hashtags: ["#bfsuma"],
      whatsappLink: LINK,
      productName: "Xpower Man Coffee",
    });
    expect(message).not.toContain('"caption"');
    expect(message).not.toContain("{");
    expect(message).toContain("Boost energy");
  });

  it("falls back to an honest product line when there is no copy at all", () => {
    const message = buildPostMessage({
      caption: "",
      hashtags: [],
      cta: "",
      whatsappLink: LINK,
      productName: "ProstatRelax",
    });
    expect(message).toContain("ProstatRelax");
    expect(message).toContain(LINK);
    expect(fallbackCaption("ProstatRelax")).toContain("ProstatRelax");
    expect(fallbackCaption(null)).not.toBe("");
  });

  it("drops the link-bearing CTA when no number is configured", () => {
    const message = buildPostMessage({
      caption: "ProstatRelax for comfort.",
      hashtags: ["#bfsuma"],
      cta: "Chat with us on WhatsApp here: [WHATSAPP_LINK]",
      whatsappLink: null,
    });
    expect(message).not.toContain("[");
    expect(message).not.toContain("WhatsApp");
  });

  it("normalises hashtags: no bare words, no doubles, no dupes", () => {
    expect(normalizeHashtagList(["bfsuma", "#bfsumakenya", "##x", "", null, 4, "#BFSUMA"])).toEqual([
      "#bfsuma",
      "#bfsumakenya",
      "#x",
    ]);
    expect(normalizeHashtagList(undefined)).toEqual([]);
  });
});

describe("postCopyPolicy — platformPostIds URL tokens", () => {
  it("takes the path, never the scheme or the host", () => {
    expect(urlMatchTokens("https://www.facebook.com/107822965561794_1126768070332935")).toEqual([
      "107822965561794_1126768070332935",
    ]);
    expect(urlMatchTokens("https://www.instagram.com/p/DGx7Yk2ScAb/")).toEqual(["DGx7Yk2ScAb"]);
  });

  it("is safe on junk", () => {
    expect(urlMatchTokens("")).toEqual([]);
    expect(urlMatchTokens(undefined)).toEqual([]);
    expect(urlMatchTokens("DGx7Yk2ScAb")).toEqual(["DGx7Yk2ScAb"]);
  });
});