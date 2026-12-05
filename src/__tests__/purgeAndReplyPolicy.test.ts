import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

/**
 * Guards the three changes shipped together in this pass:
 *   1. the owner-only account purge (test-data reset)
 *   2. email normalisation, which was forking one person into two accounts
 *   3. the natural-reply prompt with question-scoped book retrieval
 */

describe("account purge (contract)", () => {
  const content = read("src/convex/purgeTestData.ts");

  it("is gated by the admin password, server-side", () => {
    expect(content).toContain("requireAdminPassword(args.adminPassword)");
    expect(content).toContain("export const purgeAllDistributorData = mutation");
  });

  it("deletes Convex Auth rows BEFORE the user rows", () => {
    // Orphaned accounts/sessions would survive a user delete and permanently
    // block that email from ever signing in again.
    const authIdx = content.indexOf("const authTables");
    const userIdx = content.indexOf('perTable["users"] = users.length');
    expect(authIdx).toBeGreaterThan(-1);
    expect(userIdx).toBeGreaterThan(authIdx);
  });

  it("covers every auth table this schema actually has", () => {
    // authVerificationCodes / authVerifiers are the real names; guessing
    // "authVerificationTokens" failed the Convex typecheck.
    for (const t of [
      "authSessions",
      "authAccounts",
      "authRefreshTokens",
      "authVerificationCodes",
      "authVerifiers",
      "authRateLimits",
    ]) {
      expect(content).toContain(`"${t}"`);
    }
  });

  it("clears every per-distributor table, including miniStores", () => {
    const scoped = content.slice(
      content.indexOf("const USER_OWNED_TABLES"),
      content.indexOf("} as const", content.indexOf("const USER_OWNED_TABLES")),
    );
    for (const t of [
      "miniStores",
      "socialAccounts",
      "leads",
      "posts",
      "likeLeads",
      "followUps",
      "profiles",
      "miniAiAgents",
      "whatsappLinks",
    ]) {
      expect(scoped).toContain(`${t}:`);
    }
  });

  it("is OWNERSHIP-SCOPED, not a blanket table wipe", () => {
    // REGRESSION GUARD. v1 deleted every row in each table, which would have
    // destroyed the owner's own API keys.
    expect(content).toContain("const doomed = new Set(");
    expect(content).toContain("doomed.has(owner)");
    expect(content).toMatch(/else \{\s*\n\s*kept\+\+;/);
  });

  it("preserves owner-level rows in tables whose userId is optional", () => {
    // zernioConnections/zernioAccounts: a row with no userId is the OWNER's
    // integration, not a distributor's, and must survive the wipe.
    for (const t of ["zernioConnections", "zernioAccounts"]) {
      expect(content).toContain(`${t}: "userId"`);
    }
    expect(content).toContain("preservedOwnerRows");
  });

  it("scopes the tables keyed by a non-userId field", () => {
    // mediaApiKeys.createdBy is the ADMIN session, so those rows are owner
    // assets unless owned by a doomed user. The invite-code table is gone.
    expect(content).toContain('mediaApiKeys: "createdBy"');
    expect(content).not.toContain("innerCircleCodes");
  });

  it("never touches the catalog, the Main Book, or app settings", () => {
    // Deleting the product catalog or the owner's PDF would be catastrophic and
    // is not what "reset my test accounts" means.
    const scoped = content.slice(
      content.indexOf("const USER_OWNED_TABLES"),
      content.indexOf("} as const", content.indexOf("const USER_OWNED_TABLES")),
    );
    for (const protectedTable of [
      "products",
      "knowledgeBooks",
      "knowledgeChunks",
      "customerEscalations",
      "platformSettings",
      "aiCostDays",
      "aiCache",
      "trendingHashtags",
      "systemHeartbeats",
    ]) {
      expect(scoped).not.toContain(`${protectedTable}:`);
    }
  });

  it("lists only tables that really exist in the schema", () => {
    // A typo'd table name is a runtime crash mid-purge, AFTER some rows are
    // already gone. The Convex typecheck covers this for the typed map.
    const map = content.slice(
      content.indexOf("const USER_OWNED_TABLES"),
      content.indexOf("} as const", content.indexOf("const USER_OWNED_TABLES")),
    );
    const names = [...map.matchAll(/^ {2}([A-Za-z]+):/gm)].map((m) => m[1]);
    const schema = read("src/convex/schema.ts");
    for (const n of names) {
      expect(schema, `table ${n} missing from schema`).toContain(`${n}: defineTable(`);
    }
  });

  it("covers EVERY table with a required userId", () => {
    // REGRESSION GUARD. Rewriting the map by hand dropped followUps,
    // fbFollowUps, dmLedger and tiktokUsage — the purge would have "succeeded"
    // while leaving those distributor rows behind as orphans.
    const schema = read("src/convex/schema.ts");
    const map = content.slice(
      content.indexOf("const USER_OWNED_TABLES"),
      content.indexOf("} as const", content.indexOf("const USER_OWNED_TABLES")),
    );
    const inMap = new Set([...map.matchAll(/^ {2}([A-Za-z]+):/gm)].map((m) => m[1]));

    // Owner/system tables that legitimately have no distributor ownership.
    const exempt = new Set([
      "products", "knowledgeBooks", "knowledgeChunks", "customerEscalations",
      "platformSettings", "aiCache", "aiCostConfig", "aiCostDays",
      "systemHeartbeats", "trendingHashtags", "regionalTrends", "competitorReports",
      "users",
      "authSessions", "authAccounts", "authRefreshTokens",
      "authVerificationCodes", "authVerifiers", "authRateLimits",
      "edgeShieldAuthBuckets", "edgeShieldBlocks", "edgeShieldCounters",
      "edgeShieldEvents",
    ]);

    // Brace-match each table body. A fixed-length window bleeds into the NEXT
    // table and reports phantom userId tables.
    const tableBody = (name: string): string => {
      const m = new RegExp(`^    ${name}: defineTable\\(\\{`, "m").exec(schema);
      if (!m) return "";
      let i = m.index + m[0].length;
      let depth = 1;
      while (i < schema.length && depth > 0) {
        if (schema[i] === "{") depth++;
        else if (schema[i] === "}") depth--;
        i++;
      }
      return schema.slice(m.index + m[0].length, i);
    };

    const missing: string[] = [];
    for (const m of schema.matchAll(/^ {4}([A-Za-z0-9_]+): defineTable\(\{/gm)) {
      const name = m[1];
      if (exempt.has(name) || inMap.has(name)) continue;
      if (/userId: v\.id\("users"\)/.test(tableBody(name))) missing.push(name);
    }
    expect(missing, `tables with a required userId that the purge would orphan`).toEqual([]);
  });

  it("is reachable from the admin panel with a double confirmation", () => {
    const admin = read("src/pages/Admin.tsx");
    expect(admin).toContain("api.purgeTestData.purgeAllDistributorData");
    expect(admin).toContain("Delete All Accounts");
    // Two confirms: this is irreversible.
    const block = admin.slice(admin.indexOf("Delete All Distributor Accounts"));
    expect(block.slice(0, 3000).match(/window\.confirm\(/g) ?? []).toHaveLength(2);
  });
});

describe("email normalisation (contract)", () => {
  const content = read("src/convex/auth.ts");

  it("canonicalises the email before it reaches the auth library", () => {
    // The library stored the address verbatim, so Darius@Gmail.com and
    // darius@gmail.com became two accounts with separate password hashes.
    expect(content).toContain("args.params.email.trim().toLowerCase()");
    expect(content).toMatch(/params:\s*\{\s*\.\.\.args\.params,\s*email\s*\}/);
  });

  it("applies to sign-up too, which arrives through signIn", () => {
    expect(content).toContain('flow: "signUp"'); // documented in Auth.tsx
    const admin = read("src/pages/Auth.tsx");
    expect(admin).toContain('flow: "signUp"');
    // The throttle gate already normalised, but the stored value did not.
    expect(content).toMatch(/const normalized =/);
  });

  it("still returns the library's own result untouched", () => {
    expect(content).toContain("return result;");
  });
});

describe("comment-reply prompt (contract)", () => {
  // These assertions used to run against `gemini.ts` — a module that was fully
  // dead (zero callers) and has been deleted, so a prompt nobody shipped was
  // being protected while the live one went unchecked. They now pin the prompt
  // that actually answers customers: ai.ts::_generateAutoReplyForOwner.
  const content = read("src/convex/ai.ts");
  // Comments explain old behaviour by name, so assertions run against code
  // with comment lines stripped — otherwise documenting the fix breaks the test.
  const code = content
    .split("\n")
    .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*") && !l.trim().startsWith("/*"))
    .join("\n");

  it("retrieves only the chunks relevant to the question", () => {
    // getFullBookContext({ maxChunks: 60 }) shipped ~5,000 tokens to answer
    // an eight-word comment.
    expect(code).toContain("knowledgeBookStore.retrieveBookContext");
    expect(code).not.toContain("getFullBookContext");
  });

  it("grounds every product fact in the catalogue", () => {
    // The owner's rule: never guess. If the answer is not in the knowledge
    // base, the reply says so instead of inventing a dosage.
    expect(code).toMatch(/every product fact you state MUST come from the PRODUCT KNOWLEDGE BASE/i);
    expect(code).toMatch(/NEVER invent prices, dosages, specs or medical claims/i);
  });

  it("keeps the safety and scope rules intact", () => {
    expect(code).toMatch(/NEVER make medical claims/i);
    expect(code).toMatch(/never invent either/i); // screening price / booking link
  });

  it("asks for a short, human reply rather than a brochure", () => {
    expect(code).toMatch(/under 100 words/i);
    expect(code).toMatch(/Be real\. Be warm\. Be human\./i);
  });

  it("puts everything per-comment in the variable turn, not the cached prompt", () => {
    // A cachedContent resource owns its system instruction: anything variable
    // left there is frozen and every comment inherits the first one's details.
    const sysIdx = code.indexOf("const systemPrompt = `You are a real human BF Suma health consultant");
    const varIdx = code.indexOf("const variableTurn = `Platform:");
    expect(sysIdx).toBeGreaterThan(-1);
    expect(varIdx).toBeGreaterThan(sysIdx);
    const system = code.slice(sysIdx, varIdx);
    expect(system).not.toContain("args.whatsappLink");
    expect(system).not.toContain("args.platform");
    expect(system).not.toContain("args.screeningFee");
  });

  it("caps the reply length", () => {
    expect(code).toMatch(/maxOutputTokens: \d+/);
  });
});

describe("every post gets a real caption (contract)", () => {
  // REGRESSION GUARD. Caption resolution used to sit BELOW the per-platform
  // publish branches, so stories, TikTok, Instagram and the Facebook/Zernio
  // lane all shipped the scheduler placeholder verbatim —
  // "Scheduled post for ArthroXtra". Of a premium member's 13 daily posts,
  // 9 went out with that text. Only the Facebook/native lane ever resolved it.
  const src = read("src/convex/facebookActions.ts");

  it("resolves the caption BEFORE any platform publishes", () => {
    const buildIdx = src.indexOf("// Build message — use existing content or generate via AI.");
    expect(buildIdx).toBeGreaterThan(-1);
    for (const marker of [
      "─── STORIES (premium-only, Facebook + Instagram + TikTok) ───",
      'if (post.platform === "tiktok")',
      'if (post.platform === "instagram")',
    ]) {
      expect(src.indexOf(marker), `${marker} missing`).toBeGreaterThan(buildIdx);
    }
  });

  it("publishes the resolved message on every lane, never the raw caption", () => {
    expect(src).not.toContain('content: post.caption || post.content || ""');
    expect(src).toContain("content: message,");
  });

  it("passes the resolved caption into publishStory", () => {
    // A separate function, so the hoisted variable has to be threaded in.
    expect(src).toContain("message: string,\n): Promise<boolean> {");
    expect(src).toContain("internal, post as any, message);");
  });

  it("tells the generator which platform it is writing for", () => {
    // It was hard-coded to "facebook", so IG/TikTok captions were written in
    // Facebook's voice before being posted to a different platform.
    expect(src).toContain("platform: post.platform,");
  });

  it("still generates AI captions + hashtags, and still respects the plan scrub", () => {
    expect(src).toContain("internal.ai.generateDailyPost");
    expect(src).toContain("aiContent.hashtags");
    expect(src).toContain("scrubStoreLinks(message)");
  });

  it("runs every caption through the copy gate that strips leaked JSON", () => {
    // The owner's post shipped the literal model payload
    // {"caption":"...","hashtags":[...]} because a JSON.parse failure fell
    // back to the raw model text. buildPostMessage is now the ONLY way a
    // message reaches a lane, and it strips JSON payloads.
    expect(src).toContain("buildPostMessage({");
    expect(src).toMatch(/message = buildPostMessage\(\{/);
  });

  it("resolves the distributor's REAL WhatsApp link instead of a placeholder", () => {
    // The prompt hands the model the literal [WHATSAPP_LINK] token; the
    // publisher replaces it with the user's own wa.me link. Shipping the
    // placeholder is what made the CTA a dead "check our stories".
    expect(src).toContain("resolveWhatsappLink");
    // ONE resolver, shared with the redirect: the mini-store number first, the
    // signup number second — so a post never ships link-less (and the link it
    // ships is the link the redirect honours).
    expect(src).toContain("_whatsappDigitsForUser");
  });

  it("the native TikTok fallback runs the SAME copy gate, not the raw caption", () => {
    // tiktokActions.publishToTiktok is the fallback lane when Zernio is
    // unavailable. It used to post `post.caption` as the TikTok title, which
    // is the scheduler placeholder — "Scheduled post for <Product>" — straight
    // into a public feed. Every lane must go through buildPostMessage.
    const tt = read("src/convex/tiktokActions.ts");
    expect(tt).toContain("buildPostMessage");
    // OWNER'S RULE: every post ships a working WhatsApp link itself (paid
    // plans via the tracked post hop, which lands in the same real chat) —
    // never a "link in bio". The old contract allowed this lane to ship no
    // link at all, which is the regression guarded now.
    expect(tt).toContain('ctaTarget: "tiktok"');
    expect(tt).toContain("whatsappLink");
    expect(tt).toContain("whatsappPostCtaLink(");
    expect(tt).not.toContain("buildTrackedWhatsAppLink");
    // The OUTBOUND payload must carry the gated title, never the raw caption.
    expect(tt).toMatch(/post_info:\s*\{[\s\S]{0,200}?title,/);
    expect(tt).not.toMatch(/title:\s*post\.caption/);
  });
});

describe("every comment gets a reply (contract)", () => {
  // The owner's hard rule: no comment is skipped, on Basic or Premium.
  const ig = read("src/convex/igEngagement.ts");

  it("does NOT gate auto-reply on the subscription plan", () => {
    // A plan gate here would mean Basic users silently get no replies.
    expect(ig).not.toMatch(/subscriptionPlan\s*===\s*"premium"[\s\S]{0,200}return \[\]/);
  });

  it("uses the plan only to decide whether the store link may be mentioned", () => {
    expect(ig).toMatch(/MANDATORY PLAN GATE/);
    expect(ig).toMatch(/storeUnlocked/);
  });
});
