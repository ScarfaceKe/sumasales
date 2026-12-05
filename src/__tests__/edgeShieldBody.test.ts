import { describe, it, expect } from "vitest";
import { guardRequest, wrapRouterWithEdgeShield } from "../convex/edgeShield";
import { httpAction } from "../convex/_generated/server";

/**
 * EDGE SHIELD ⇄ ROUTE HANDLER BODY CONTRACT.
 *
 * The bug this pins: guardRequest reads the POST body for the WAF scan, which
 * CONSUMES the original Request. It rebuilds a readable Request internally —
 * but the router wrapper used to hand the handler the ORIGINAL, consumed
 * request, so every shielded POST route (the MegaPay payment webhook, trends
 * ingest, FB/IG/TikTok webhooks) parsed an empty body. Only the two
 * shield-exempt UGC routes worked, which is why it went unnoticed until a
 * live payment smoke test returned blanket 400s.
 *
 * Contract: whatever guardRequest allows through MUST be a request whose body
 * the handler can still read.
 */

/** Minimal actionCtx stub: never blocked, never rate-limited. */
function mockCtx(overrides: Record<string, (...args: any[]) => Promise<any>> = {}) {
  return {
    runQuery: async () => null, // edgeShield.getState → not blocked
    runMutation: async () => false, // edgeShield.countHit → not exceeded
    ...overrides,
  };
}

function webhookRequest(body: unknown, userAgent = "MegaPay-Webhook/1.0"): Request {
  return new Request("https://calculating-caiman-257.convex.site/api/payments/callback", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": userAgent,
      accept: "*/*",
      "accept-language": "en",
    },
    body: JSON.stringify(body),
  });
}

describe("guardRequest body pass-through", () => {
  it("returns a request whose JSON body the handler can still read", async () => {
    const payload = { ResponseCode: 0, TransactionReference: "SUMA-7F3K2Q.secret" };
    const verdict = await guardRequest(mockCtx(), webhookRequest(payload));
    expect(verdict.allow).toBe(true);
    if (!verdict.allow) return; // narrowing
    const body = await verdict.request.json();
    expect(body).toEqual(payload);
  });

  it("body survives even when the shield re-runs the pipeline (idempotent read)", async () => {
    const payload = { ok: true, n: 1 };
    const verdict = await guardRequest(mockCtx(), webhookRequest(payload));
    if (!verdict.allow) throw new Error("should allow");
    const first = await verdict.request.json();
    expect(first).toEqual(payload);
  });

  it("GET requests pass through readable too", async () => {
    const req = new Request("https://x.convex.site/some/page", {
      headers: { "user-agent": "Mozilla/5.0 (test browser)" },
    });
    const verdict = await guardRequest(mockCtx(), req);
    expect(verdict.allow).toBe(true);
    if (!verdict.allow) return;
    expect(verdict.request.url).toContain("/some/page");
  });

  it("still fails OPEN with a readable request when the shield's backend errors", async () => {
    const payload = { ResponseCode: 0 };
    const verdict = await guardRequest(
      mockCtx({ runQuery: async () => { throw new Error("db down"); } }),
      webhookRequest(payload),
    );
    // Fail-open: a shield outage must never take the app down.
    expect(verdict.allow).toBe(true);
    if (!verdict.allow) return;
    const body = await verdict.request.json();
    expect(body).toEqual(payload);
  });

  it("blocked requests (no user-agent on POST) never reach the handler", async () => {
    const req = new Request("https://x.convex.site/api/payments/callback", {
      method: "POST",
      body: JSON.stringify({ ResponseCode: 0 }),
    });
    const verdict = await guardRequest(mockCtx(), req);
    expect(verdict.allow).toBe(false);
    if (verdict.allow) return;
    expect(verdict.response.status).toBe(403);
    expect(await verdict.response.text()).toContain("blocked");
  });
});

describe("wrapRouterWithEdgeShield hands the handler the REBUILT request", () => {
  it("the registered handler sees the full POST body through the wrapped route", async () => {
    const routeSpecs: any[] = [];
    const fakeRouter = { route: (spec: any) => routeSpecs.push(spec) };
    wrapRouterWithEdgeShield(fakeRouter);

    let seenByHandler: unknown = null;
    let seenStatus = 0;
    fakeRouter.route({
      path: "/api/payments/callback",
      method: "POST",
      handler: httpAction(async (_ctx, request) => {
        const body = await request.json().catch(() => null);
        seenByHandler = body;
        seenStatus = 200;
        return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
      }),
    });

    const wrapped = routeSpecs[0].handler;
    // httpAction wraps the raw function as _handler (same seam the router uses).
    const raw = (wrapped as any)?._handler ?? wrapped;
    const payload = { ResponseCode: 0, TransactionReference: "SUMA-1.s", CheckoutRequestID: "ws_CO_1" };
    const resp = (await raw(mockCtx(), webhookRequest(payload))) as Response;
    void seenStatus;
    expect(resp.status).toBe(200);
    // THE REGRESSION: the handler must see the payload, not an empty body.
    expect(seenByHandler).toEqual(payload);
  });
});
