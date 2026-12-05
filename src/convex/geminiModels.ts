import { v } from "convex/values";
import { actionGeneric } from "convex/server";
import { GoogleGenerativeAI } from "@google/generative-ai";

/**
 * MODEL ROUTING — one place that decides which Gemini model handles which job.
 *
 * WHY THIS EXISTS
 * Gemini counts the free-tier daily request quota (RPD) PER MODEL, not per
 * project. The whole app was pinned to a single model, so every comment reply,
 * DM, like-reply and marketing post competed for ONE 20/day bucket. Measured
 * cost of that design: 20 calls ÷ 1 call per comment = every comment across
 * ALL distributors beyond the first went unanswered.
 *
 * THE SPLIT
 *   VOLUME  — repetitive, high-frequency, ground-truth already in the prompt
 *             (comment replies, DMs, like-conversion, marketing posts).
 *   PREMIUM — low-frequency, high-stakes (AI chat, catalog research).
 *
 * Both buckets are independent, so the ceiling becomes 20 + the volume model's
 * own quota instead of 20.
 *
 * MODEL IDS ARE PROBED, NOT ASSUMED. Google renames, retires and re-quotas
 * models without warning, and a wrong id costs a wasted round-trip (a 404 is
 * still a call against someone's daily budget) or silently routes everything
 * back to the 20/day bucket. `GEMINI_VOLUME_MODEL` overrides the default
 * without a redeploy; `probeGeminiModels` reports what actually answers.
 */

/** Low-frequency, high-stakes work. Verified reachable. */
export const PREMIUM_MODEL = "gemini-3.8-flash";

/**
 * High-frequency replies. VERIFIED, not guessed.
 *
 * Measured live against this project by measureModelQuota: 26 paced calls
 * with no quota wall, where the premium model refuses at 20/day. The original
 * candidate (gemini-3-flash-lite) is a 404 — routing to it would have burned a
 * wasted round-trip and then double-consumed the 20/day bucket via fallback.
 *
 * Note the free tier on this model is 15 requests PER MINUTE. Engagement
 * arrives organically so bursts are rare, and the chain falls back to premium
 * if a burst does happen — but a comment storm is the one case where volume
 * routing alone is not enough.
 */
export const DEFAULT_VOLUME_MODEL = "gemini-3.5-flash-lite";

export function volumeModel(): string {
  const override = process.env.GEMINI_VOLUME_MODEL;
  return override && override.trim() ? override.trim() : DEFAULT_VOLUME_MODEL;
}

/** Order to try for a volume job: the volume model, then premium. */
export function volumeChain(): string[] {
  const v = volumeModel();
  return v === PREMIUM_MODEL ? [v] : [v, PREMIUM_MODEL];
}

export type ModelProbe = {
  id: string;
  reachable: boolean;
  detail: string;
};

async function probeOne(genAI: GoogleGenerativeAI, id: string): Promise<ModelProbe> {
  try {
    const m = genAI.getGenerativeModel({ model: id, generationConfig: { maxOutputTokens: 1 } });
    await m.generateContent({ contents: [{ role: "user", parts: [{ text: "hi" }] }] });
    return { id, reachable: true, detail: "answers" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    let detail = "unavailable";
    if (/404|not found/i.test(msg)) detail = "404 — retired or not on this tier";
    else if (/429|quota|exhaust/i.test(msg)) detail = "429 — quota wall (model EXISTS, this is the free-tier cap)";
    else if (/503|overloaded|high demand/i.test(msg)) detail = "503 — busy (model EXISTS)";
    else if (/400|invalid/i.test(msg)) detail = "400 — rejected";
    else detail = msg.slice(0, 140);
    // 429/503 prove the model exists even though the call failed — that is the
    // distinction this probe exists to capture.
    return { id, reachable: !/404|not found/i.test(msg), detail };
  }
}

const CANDIDATES = [
  PREMIUM_MODEL,
  DEFAULT_VOLUME_MODEL,
  "gemini-3-flash-lite",
  "gemini-3.7-flash",
  "gemini-3.5-flash",
  "gemini-flash-lite-latest",
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
];

/**
 * Generate against a chain of models, first success wins.
 *
 * A plain function rather than a Convex function: these callers are already
 * inside actions, so they have process.env and setTimeout. Going through
 * ctx.runAction would add a hop and make the timeout race impossible to
 * express at the call site.
 *
 * The chain always ends at PREMIUM_MODEL, so a volume-model failure degrades
 * to exactly the behaviour the app had before routing existed — never worse.
 */
export async function generateWithChain(opts: {
  chain?: string[];
  prompt: string;
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
}): Promise<{ text: string; model: string; attempts: string[] }> {
  const key = process.env.GOOGLE_API_KEY;
  if (!key) throw new Error("GOOGLE_API_KEY not configured");
  const genAI = new GoogleGenerativeAI(key);
  const chain = opts.chain ?? volumeChain();
  const attempts: string[] = [];
  const timeout = opts.timeoutMs ?? 25_000;

  for (const id of chain) {
    try {
      const model = genAI.getGenerativeModel({
        model: id,
        generationConfig: {
          temperature: opts.temperature ?? 0.6,
          maxOutputTokens: opts.maxOutputTokens ?? 400,
        },
      });
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), timeout),
      );
      const result = await Promise.race([
        model.generateContent({
          contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
          ...(opts.systemInstruction ? { systemInstruction: opts.systemInstruction } : {}),
        }),
        timeoutPromise,
      ]);
      const text = result.response.text();
      if (text && text.trim()) return { text: text.trim(), model: id, attempts };
      attempts.push(`${id}: empty response`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      attempts.push(`${id}: ${msg.slice(0, 120)}`);
    }
  }
  return { text: "", model: "", attempts };
}

/**
 * A drop-in stand-in for a Gemini model that silently spans a chain.
 *
 * Existing call sites do `const model = genAI.getGenerativeModel({...})` and
 * then `model.generateContent(...)` → `result.response.text()`. Swapping in
 * this shim keeps every prompt, timeout race and JSON-parse below it byte for
 * byte identical — a full refactor of those tuned prompt blocks would have
 * been a far larger blast radius for the same routing result.
 */
export function chainedModel(
  chain: string[],
  genConfig: { temperature?: number; maxOutputTokens?: number },
  cachedContent?: { name: string; model: string } | null,
): {
  generateContent: (
    req: { contents: Array<{ role: string; parts: Array<{ text: string }> }>; systemInstruction?: string },
  ) => Promise<{ response: { text: () => string } }>;
} {
  return {
    async generateContent(req) {
      const key = process.env.GOOGLE_API_KEY;
      if (!key) throw new Error("GOOGLE_API_KEY not configured");
      const genAI = new GoogleGenerativeAI(key);
      const lastErr: unknown[] = [];
      for (const id of chain) {
        try {
          // A cachedContent is bound to ONE model, so it is only ever attached
          // to the matching leg of the chain. Every other leg runs uncached,
          // which is why the saving is smaller than the token count suggests:
          // the volume model carries most comment traffic and cannot use a
          // cache built for the premium model.
          //
          // The request must ALSO drop systemInstruction when a cache is used
          // — the resource's own system instruction is authoritative, and
          // sending a second one is at best ignored and at worst rejected.
          const useCache = !!cachedContent && cachedContent.model === id;
          // The SDK types CachedContent with a required `contents`, but this
          // constructor only reads `name` and `model` — a reference to an
          // existing resource, never inline content. The cast is the honest
          // description of what the API accepts here.
          const m = useCache
            ? genAI.getGenerativeModelFromCachedContent(
                { name: cachedContent.name, model: cachedContent.model } as never,
                { model: id, generationConfig: genConfig },
              )
            : genAI.getGenerativeModel({ model: id, generationConfig: genConfig });
          const payload = useCache ? { contents: req.contents } : req;
          const res = await m.generateContent(payload as never);
          const text = res.response.text();
          if (text && text.trim()) {
            return { response: { text: () => text } };
          }
          lastErr.push(new Error(`${id}: empty response`));
        } catch (e) {
          lastErr.push(e);
        }
      }
      // Surface the FIRST failure, not the last — a 404 on the volume model is
      // the actionable error, and the chain's final attempt often masks it.
      throw lastErr[0] instanceof Error ? lastErr[0] : new Error(String(lastErr[0]));
    },
  };
}

/** Admin-gated probe: which model ids actually answer right now. */
export const probeGeminiModels = actionGeneric({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    const { requireAdminPassword } = await import("./adminAuth");
    await requireAdminPassword(args.adminPassword);
    const key = process.env.GOOGLE_API_KEY;
    if (!key) return { error: "GOOGLE_API_KEY not configured" };
    const genAI = new GoogleGenerativeAI(key);
    const results: ModelProbe[] = [];
    for (const id of CANDIDATES) results.push(await probeOne(genAI, id));
    return {
      configuredVolume: volumeModel(),
      configuredPremium: PREMIUM_MODEL,
      results,
    };
  },
});

/**
 * DEFINITIVE quota probe.
 *
 * Reachability alone cannot answer the question that matters — a model can be
 * perfectly reachable and still cap at 20/day, which is precisely the trap
 * here. Google's 429 message carries the literal quota value ("limit: 20,
 * model: gemini-3.5-flash"), so calling a candidate until it refuses yields
 * the real per-model daily ceiling instead of a guess.
 *
 * Uses the smallest possible output (maxOutputTokens: 1) so the token cost of
 * the experiment stays negligible; the experiment spends REQUEST quota on a
 * model that is not currently serving traffic.
 */
export const measureModelQuota = actionGeneric({
  args: {
    adminPassword: v.string(),
    model: v.string(),
    attempts: v.optional(v.number()),
    gapMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { requireAdminPassword } = await import("./adminAuth");
    await requireAdminPassword(args.adminPassword);
    const key = process.env.GOOGLE_API_KEY;
    if (!key) return { error: "GOOGLE_API_KEY not configured" };
    const genAI = new GoogleGenerativeAI(key);
    const max = Math.min(args.attempts ?? 25, 30);
    // Pace below the per-minute ceiling. Without this the probe trips RPM long
    // before RPD and reports "limit: 15" — a per-MINUTE cap misread as the
    // daily one, which is the exact number the owner needs.
    const gap = args.gapMs ?? 5200;
    let succeeded = 0;
    let quotaValue: string | null = null;
    let quotaKind: string | null = null;
    let stoppedAt: number | null = null;

    for (let i = 0; i < max; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, gap));
      try {
        const m = genAI.getGenerativeModel({
          model: args.model,
          generationConfig: { maxOutputTokens: 1 },
        });
        await m.generateContent({ contents: [{ role: "user", parts: [{ text: "x" }] }] });
        succeeded++;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const m2 = /limit:\s*(\d+)/i.exec(msg);
        if (m2) quotaValue = m2[1];
        if (/PerDay|per day|daily/i.test(msg)) quotaKind = "RPD (daily)";
        else if (/PerMinute|per minute|RequestsPerMinute/i.test(msg)) quotaKind = "RPM (per minute)";
        else if (/PerProjectPerMinute|TokenPerMinute/i.test(msg)) quotaKind = "TPM (tokens/minute)";
        else quotaKind = "unclassified";
        stoppedAt = succeeded;
        return { model: args.model, succeeded, stoppedAt, quotaValue, quotaKind, note: msg.slice(0, 260) };
      }
    }
    return {
      model: args.model,
      succeeded,
      stoppedAt,
      quotaValue,
      quotaKind: "none hit",
      note: `survived ${max} paced calls with no wall — daily RPD is at least ${max}`,
    };
  },
});
