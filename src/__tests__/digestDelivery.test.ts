import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * DELIVERY-CONFIRMED DIGESTS — the owner's rule made mechanical:
 *
 *   "EVERY lead goes to the DISTRIBUTOR's WhatsApp."
 *
 * Three failures used to make that a wish instead of a guarantee:
 *
 *   1. The cron stamped LEAD RADAR memory (notifiedProducts +
 *      _markNotified) the moment it SCHEDULED the send. A bridge outage
 *      meant "delivered" with nobody notified — and LEAD RADAR never
 *      re-ships a notified lead, so the lead vanished silently.
 *   2. The page chain scheduled page 2 and NOTHING scheduled page 3+, so
 *      only the first 400 users in the table ever received a digest.
 *   3. One throwing distributor aborted the whole page AND its chain —
 *      everyone after the bad row was dropped without a trace.
 *
 * These tests pin the contract that closes all three.
 */

const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");
const leads = read("src/convex/leads.ts");
const miniAi = read("src/convex/miniAi.ts");
const dispatch = read("src/convex/digestDispatch.ts");
const crons = read("src/convex/crons.ts");

describe("send first, commit second", () => {
  it("every digest send rides the delivery-confirmed payload", () => {
    expect(leads).toContain("internal.miniAi.sendForAgent");
    expect(leads).toContain("confirmedDelivery: {");
    // Exactly WHICH products and WHICH escalations this batch reports —
    // handed over as data, committed only after the bridge accepts.
    expect(leads).toContain("notifiedProducts: [");
    expect(leads).toContain("escalationIds: escalations.map((e) => e._id)");
    // Exactly ONE dispatch site in the cron, and never a direct router call —
    // the router is reachable only through the Mini AI tier guard.
    expect((leads.match(/internal\.miniAi\.sendForAgent/g) ?? []).length).toBe(1);
    expect((leads.match(/internal\.waRouter\.sendWhatsApp/g) ?? []).length).toBe(0);
  });

  it("radar memory lives ONLY in commitDigestShip — never in the cron loop", () => {
    expect(leads).toContain("export const commitDigestShip = internalMutation({");
    const sendIdx = leads.indexOf("internal.miniAi.sendForAgent");
    // End the slice where the commit's doc comment begins — the comment
    // DESCRIBES the old bug (it names _markNotified) but is not a write.
    const commitDefIdx = leads.indexOf("COMMIT A SHIPPED DIGEST");
    expect(sendIdx).toBeGreaterThan(-1);
    expect(commitDefIdx).toBeGreaterThan(sendIdx);
    // From the send site to the commit (i.e. everything the cron itself
    // still does after dispatch) there is NO notifiedProducts write and NO
    // escalation stamp — those moved into the confirmed commit.
    const cronTail = leads.slice(sendIdx, commitDefIdx);
    expect(cronTail).not.toContain("lastBatchNotifiedAt");
    expect(cronTail).not.toContain("_markNotified");
    // The escalation policy's pinned order — send → mark notified — now lives
    // in the call chain: sendForAgent → digestDispatch → commit → HERE.
    expect(leads.indexOf("internal.escalations._markNotified")).toBeGreaterThan(commitDefIdx);
    // The commit persists the EXACT payload the caller computed (no
    // recompute, no drift between what shipped and what is recorded).
    expect(leads).toContain("notifiedProducts: u.notifiedProducts,");
  });

  it("the dispatch action sends FIRST and commits only on success", () => {
    const sendIdx = dispatch.indexOf("internal.waRouter.sendWhatsApp");
    const commitIdx = dispatch.indexOf("internal.leads.commitDigestShip");
    expect(sendIdx).toBeGreaterThan(-1);
    expect(commitIdx).toBeGreaterThan(sendIdx);
    // Failure path: durable audit, NO commit — the batch re-rides the next
    // window because nothing marked it delivered.
    expect(dispatch).toContain("if (!res?.ok)");
    expect(dispatch).toContain('kind: "digest_failed"');
    // Defense in depth: the tier guard is re-asserted at dispatch time, so
    // even a drift between schedule and dispatch cannot cross tiers.
    expect(dispatch).toContain("internal.miniAi.assertTierInternal");
    // Actions never touch the DB directly — the ONLY write is the commit
    // call above, which the router's verdict gates.
    expect(dispatch).not.toContain("ctx.db.");
  });

  it("the commit verifies ownership and liveness before writing", () => {
    // Per-user isolation: the commit only ever touches the dispatching
    // distributor's OWN rows — a mismatch is counted, never written — and an
    // escalation resolved during the send flight is not flipped back.
    expect(leads).toContain('userId: v.id("users"), // the distributor this batch was built for');
    expect(leads).toContain("lead.userId !== args.userId");
    expect(leads).toContain("esc.userId !== args.userId");
    expect(leads).toContain('esc.status !== "open"');
    // The dispatch passes its own identity through to the commit.
    expect(dispatch).toContain("internal.leads.commitDigestShip, {\n      userId: args.userId,");
  });

  it("sendForAgent routes the confirmed payload through the dispatch action", () => {
    expect(miniAi).toContain("confirmedDelivery: v.optional(");
    expect(miniAi).toContain("internal.digestDispatch.deliverConfirmed");
    // Non-confirmed messages keep the direct fire-and-forget path.
    expect(miniAi).toContain("ctx.scheduler.runAfter(0, internal.waRouter.sendWhatsApp");
  });
});

describe("the walk reaches every distributor", () => {
  it("digestPage schedules its own continuation — the chain cannot stop at page 2", () => {
    expect(leads).toContain("ctx.scheduler.runAfter(0, internal.leads.digestPage, {");
    // Exactly two references: the cron triggering page 1, and the page's own
    // self-schedule. The cron must NOT also schedule page 2 — that would
    // double-send it.
    expect((leads.match(/internal\.leads\.digestPage/g) ?? []).length).toBe(2);
    // The cron entry point the scheduler registers still exists.
    expect(crons).toContain("internal.leads.cronSendLeadBatches");
  });

  it("autoConvertPage walks every user the same way", () => {
    expect(leads).toContain("ctx.scheduler.runAfter(0, internal.leads.autoConvertPage, {");
    // Same bug, same fix: the cron triggers page 1 only.
    expect((leads.match(/internal\.leads\.autoConvertPage/g) ?? []).length).toBe(2);
  });
});

describe("one bad distributor cannot break the run", () => {
  const callRegion = leads.slice(
    leads.indexOf("const handleOne"),
    leads.indexOf("export const commitDigestShip"),
  );

  it("each distributor runs in their own closure, caught per-user", () => {
    expect(callRegion).toContain("const handleOne = async (distributor: (typeof users)[number]) => {");
    expect(callRegion).toContain("await handleOne(distributor);");
    expect(callRegion).toContain("} catch (err) {");
    // A failed user is counted and logged, and the loop MOVES ON — nothing
    // aborts the page, so the chain (and every later user) survives.
    expect(callRegion).toContain("errored++;");
    expect(callRegion).toContain("[digest] user ");
    expect(leads).toContain("errored,");
  });

  it("a PAID distributor with no WhatsApp number is counted, not silently skipped", () => {
    // The number check runs AFTER the paid gate: a free user without a
    // number is normal (they get nothing anyway); a PAID user without one
    // is a lost lead and must surface in stats.
    const paidIdx = leads.indexOf("if (!isPaid) return;");
    const numberIdx = leads.indexOf("if (!distributor.whatsappNumber)");
    expect(paidIdx).toBeGreaterThan(-1);
    expect(numberIdx).toBeGreaterThan(paidIdx);
    expect(leads).toContain("missingNumber++;");
    expect(leads).toContain("missingNumber,");
  });
});
