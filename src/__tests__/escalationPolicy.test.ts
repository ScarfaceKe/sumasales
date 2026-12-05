import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { detectEscalationNeed } from "../convex/escalations";
import { parseCatalogText } from "../convex/catalogSync";

/**
 * ESCALATION POLICY — the owner's rules, pinned:
 *   1. Unanswerable questions are flagged, not guessed.
 *   2. The flagged person lands on the distributor's dashboard + Monday report.
 *   3. "Follow up" is the distributor's explicit decision (never auto-armed),
 *      because the distributor already received the lead directly.
 *   4. AI Sync is retired: no function may ask Gemini to recall a label.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("when a question must be escalated", () => {
  const CTX_NO_PRICE = "Name: NMN Coffee\nPrice: ask distributor\nDosage: NOT VERIFIED — do not state a dose";
  const CTX_OK = "Name: ArthroXtra\nPrice: KES 3,500\nDosage: 2 tablets twice daily";

  it("a price question with no price on file escalates", () => {
    const r = detectEscalationNeed({
      customerMessage: "bei gani?",
      reply: "I will confirm the exact price for you!",
      productContext: CTX_NO_PRICE,
    });
    expect(r.escalate).toBe(true);
    expect(r.reason).toBe("price_not_on_file");
  });

  it("a price question WITH a price on file does not escalate", () => {
    const r = detectEscalationNeed({
      customerMessage: "how much is it?",
      reply: "It is KES 3,500 — pay on delivery countrywide!",
      productContext: CTX_OK,
    });
    expect(r.escalate).toBe(false);
  });

  it("a dose question on an unverified product escalates", () => {
    const r = detectEscalationNeed({
      customerMessage: "how many capsules per day?",
      reply: "Let me confirm the exact dosage with the team.",
      productContext: CTX_NO_PRICE,
    });
    expect(r.escalate).toBe(true);
    expect(r.reason).toBe("unverified_dosage_or_safety");
  });

  it("a dose question on a verified product does not escalate", () => {
    const r = detectEscalationNeed({
      customerMessage: "how many capsules per day?",
      reply: "Take 2 tablets twice daily with water.",
      productContext: CTX_OK,
    });
    expect(r.escalate).toBe(false);
  });

  it("a child-safety question on an unverified product escalates", () => {
    const r = detectEscalationNeed({
      customerMessage: "is it safe for my 3 year old?",
      reply: "Let me confirm that for you.",
      productContext: CTX_NO_PRICE,
    });
    expect(r.escalate).toBe(true);
  });

  it("an ordinary benefit question never escalates", () => {
    const r = detectEscalationNeed({
      customerMessage: "what is this product for?",
      reply: "It supports joint health and mobility.",
      productContext: CTX_OK,
    });
    expect(r.escalate).toBe(false);
  });

  it("the bot's own deferral plus a concrete ask escalates (catch-all lane)", () => {
    const r = detectEscalationNeed({
      customerMessage: "na dosage ni ngapi?",
      reply: "I will confirm with the team and get back to you.",
      productContext: "Name: Some Product\nPrice: KES 500",
    });
    expect(r.escalate).toBe(true);
    expect(r.reason).toBe("bot_deferred");
  });

  it("a deferral on small talk does not escalate", () => {
    const r = detectEscalationNeed({
      customerMessage: "hello, good morning",
      reply: "I will confirm with the team.",
      productContext: "",
    });
    expect(r.escalate).toBe(false);
  });
});

describe("AI Sync is retired", () => {
  it("aiProductSync.ts no longer exists", () => {
    let exists = true;
    try {
      read("src/convex/aiProductSync.ts");
    } catch {
      exists = false;
    }
    expect(exists).toBe(false);
  });

  it("no Convex file calls the retired sync chain", () => {
    const offenders: string[] = [];
    const files = ["src/convex/crons.ts", "src/pages/Admin.tsx"];
    for (const f of files) {
      const c = read(f);
      if (/startBulkAiSync|_researchOne|cronReviveStaleSync|aiSyncProduct/.test(c)) offenders.push(f);
    }
    expect(offenders).toEqual([]);
  });

  it("the plain importer still parses catalogs (no AI needed)", () => {
    const parsed = parseCatalogText("NMN Duo Release | Immune Booster | KES 3,500");
    expect(parsed).toHaveLength(1);
    expect(parsed[0].name).toBe("NMN Duo Release");
    expect(parsed[0].price).toBe("KES 3,500");
  });

  it("a product row can no longer carry the retired 'ai' provenance", () => {
    const schema = read("src/convex/schema.ts");
    const i = schema.indexOf("knowledgeSource:");
    expect(i, "knowledgeSource field not found").toBeGreaterThan(-1);
    const block = schema.slice(i, i + 300);
    expect(block).toContain('literal("owner")');
    expect(block).not.toContain('literal("ai")');
  });
});

describe("the escalation loop closes on the dashboard", () => {
  it("recording an escalation is SILENT — no instant WhatsApp alert", () => {
    const src = read("src/convex/escalations.ts");
    // The instant alert path is gone: recording only stores the person.
    expect(src).not.toContain("notifyDistributor");
    // The ONLY scheduled WhatsApp left is the Monday full report.
    expect(src).toContain("internal.escalations._sendMondayReport");
    const recordIdx = src.indexOf("export const recordEscalationAndNotify");
    const nextExport = src.indexOf("export const", recordIdx + 1);
    expect(src.slice(recordIdx, nextExport)).not.toContain("ctx.scheduler");
  });

  it("open escalations ride the 3-hour lead digest (the basic plan way)", () => {
    const leads = read("src/convex/leads.ts");
    // The digest collects open escalations per distributor...
    expect(leads).toContain('query("customerEscalations")');
    // ...renders them via the digest builder's escalations section...
    expect(leads).toContain("escalations: escRows");
    // ...and stamps them notified AFTER the send so a person ships once.
    const sendIdx = leads.indexOf("internal.miniAi.sendForAgent");
    const markIdx = leads.indexOf("internal.escalations._markNotified");
    expect(markIdx).toBeGreaterThan(sendIdx);

    const renderer = read("src/convex/commentConversation.ts");
    expect(renderer).toContain("QUESTIONS I COULD NOT ANSWER");
  });

  it("the Monday full report still routes through the WhatsApp router", () => {
    const src = read("src/convex/escalations.ts");
    expect(src).toContain("internal.waRouter.sendWhatsApp");
    expect(src).toContain('isDigest: true');
  });

  it("the Monday cron exists and is weekly", () => {
    const crons = read("src/convex/crons.ts");
    expect(crons).toContain('"escalations-monday-report"');
    expect(crons).toMatch(/"0 8 \* \* 1"/);
  });

  it("follow-up is armed only by the distributor's explicit tick", () => {
    const src = read("src/convex/escalations.ts");
    // scheduleForCommenter is reachable ONLY from resolveEscalation.
    const resolveIdx = src.indexOf("export const resolveEscalation");
    const armIdx = src.indexOf("internal.followUps.scheduleForCommenter");
    expect(armIdx).toBeGreaterThan(resolveIdx);
    expect(src.indexOf("internal.followUps.scheduleForCommenter", armIdx + 1)).toBe(-1);
  });

  it("IG and TikTok lanes flag escalations", () => {
    for (const lane of ["src/convex/igEngagement.ts", "src/convex/tiktokEngagement.ts"]) {
      expect(read(lane)).toContain("recordEscalationAndNotify");
    }
  });

  it("the dashboard renders the escalations panel", () => {
    const dash = read("src/pages/Dashboard.tsx");
    expect(dash).toContain("EscalationsPanel");
    const panel = read("src/components/EscalationsPanel.tsx");
    for (const outcome of ["bought", "follow_up", "closed"]) {
      expect(panel).toContain(`"${outcome}"`);
    }
  });
});
