import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * ELASTIC READS — the "system never feels slow" contract.
 *
 * The failure mode these tests guard against: a dashboard query that reads a
 * distributor's ENTIRE history and filters in JavaScript. Invisible at 10
 * users, sluggish at 50, and at 300k it is exactly the "the app feels slow"
 * business-killer. Every client-facing read must be O(what a screen shows):
 * newest-N through an index order, never an unbounded .collect() + JS sort.
 *
 * Source-level contract tests on purpose — the regression compiles fine and
 * only shows up as user-facing slowness months later.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("client-facing reads are bounded (elastic at any user count)", () => {
  const leads = read("src/convex/leads.ts");
  const posts = read("src/convex/posts.ts");
  const subs = read("src/convex/subscriptions.ts");
  const esc = read("src/convex/escalations.ts");

  /** The bound pattern: index order + .take(N). */
  const bounded = (src: string, fnName: string): { ok: boolean; body: string } => {
    const start = src.indexOf(`export const ${fnName}`);
    if (start === -1) return { ok: false, body: "" };
    const end = src.indexOf("export const", start + 1);
    const body = src.slice(start, end === -1 ? undefined : end);
    return { ok: body.includes('.order("desc")') && body.includes(".take("), body };
  };

  it("leads.listByUser serves the newest 300, not the whole history", () => {
    const { ok, body } = bounded(leads, "listByUser");
    expect(ok).toBe(true);
    expect(body).toContain(".take(300)");
  });

  it("lead stats and the intent funnel read a 1,000-row window", () => {
    // The window is a named constant (self-documenting); assert both the
    // constant's value and that each query reads through it.
    expect(leads).toMatch(/STAT_WINDOW = 1000/);
    expect(leads).toMatch(/FUNNEL_WINDOW = 1000/);
    for (const fn of ["getStats", "getIntentFunnel"]) {
      const { ok, body } = bounded(leads, fn);
      expect(ok, fn).toBe(true);
      expect(body).toContain("WINDOW);");
    }
  });

  it("stats stay honest about the window", () => {
    const { body } = bounded(leads, "getStats");
    expect(body).toContain("windowed:");
  });

  it("hot-lead scoring reads only the newest 500", () => {
    const { ok, body } = bounded(leads, "listByScore");
    expect(ok).toBe(true);
    expect(body).toContain(".take(500)");
  });

  it("per-intent lists are capped at 200", () => {
    const { ok, body } = bounded(leads, "listByIntent");
    expect(ok).toBe(true);
    expect(body).toContain(".take(200)");
  });

  it("posts.listByUser serves the newest 300", () => {
    const { ok, body } = bounded(posts, "listByUser");
    expect(ok).toBe(true);
    expect(body).toContain(".take(300)");
  });

  it("payment history views are capped (50 / 100)", () => {
    for (const [fn, cap] of [["getMyPayments", "50"], ["getPaymentHistory", "100"]] as const) {
      const { ok, body } = bounded(subs, fn);
      expect(ok, fn).toBe(true);
      expect(body).toContain(`.take(${cap})`);
    }
  });

  it("escalations.listMine uses the index order — no JS sort fallback", () => {
    const { ok, body } = bounded(esc, "listMine");
    expect(ok).toBe(true);
    expect(body).toContain(".take(200)");
    // The old shape sorted in JS after collecting everything — banned pattern.
    expect(body).not.toContain(".sort(");
  });

  it("no client query on these files collects an unbounded by_user index", () => {
    // Regression net: a by_user (or by_user_created) query in these
    // dashboard-facing files must always pair with .take(...) before
    // .collect() reappears. Escalations cron partitions are the exception
    // (they early-break on the week boundary — see the Monday test below).
    const offenders: string[] = [];
    for (const [file, src] of [["leads.ts", leads], ["posts.ts", posts], ["subscriptions.ts", subs]] as const) {
      const re = /withIndex\("by_user[^"]*".*?\)\s*\n?\s*\.order\("desc"\)\s*\n?\s*\.collect\(\)/gs;
      if (re.test(src)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});

describe("the Monday report reads only its week (not the whole table)", () => {
  const esc = read("src/convex/escalations.ts");

  it("the cron walks status partitions newest-first and stops at the boundary", () => {
    const start = esc.indexOf("export const cronMondayReport");
    const end = esc.indexOf("export const", start + 1);
    const body = esc.slice(start, end);
    expect(body).toContain('.order("desc")');
    expect(body).toContain("createdAt < weekAgo) break");
  });
});
