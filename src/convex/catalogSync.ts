import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { requireAdminPassword } from "./adminAuth";

/**
 * BULK CATALOG IMPORT (plain data, no AI)
 *
 * AI Sync is retired. It asked Gemini to recall product labels from memory —
 * Gemini cannot browse, so every "dosage" it wrote was a plausible guess, and
 * a guess that reaches a customer as fact is a safety failure. The bot's
 * product facts now come from exactly two places: the owner's Main Book
 * (transcribed in mainBookKnowledge.ts) and rows the owner typed themselves
 * (knowledgeSource: "owner").
 *
 * What remains here is the plain importer: paste/upload a BF Suma catalog
 * (CSV or text) → parsed into product rows → upserted into `products`,
 * matched by normalized name. It writes ONLY marketing fields (name,
 * category, description, price) — never dosing fields — so an import can
 * never smuggle an unverified dosage into the knowledge base.
 */

// ─── Catalog parsing ─────────────────────────────────────────────────────────

type ParsedProduct = {
  name: string;
  category: string;
  description: string;
  price?: string;
};

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Parse pasted catalog text. Supports:
 *  - CSV with a header row containing at least "name" (plus optional
 *    category/description/price columns)
 *  - Plain text, one product per line ("Name | Category | Price" or just
 *    "Name"), ignoring bullets/numbering.
 */
export function parseCatalogText(raw: string): ParsedProduct[] {
  const text = raw.replace(/\r\n/g, "\n").trim();
  if (!text) return [];

  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);

  // Detect a CSV header row.
  const first = lines[0] ?? "";
  const headerCells = first.split(",").map((c) => c.trim().toLowerCase());
  const nameIdx = headerCells.indexOf("name");
  const looksLikeCsv = nameIdx >= 0;

  const out: ParsedProduct[] = [];
  const seen = new Set<string>();

  const push = (p: ParsedProduct) => {
    if (!p.name || p.name.length < 2 || p.name.length > 120) return;
    const key = normalizeName(p.name);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(p);
  };

  if (looksLikeCsv) {
    const catIdx = headerCells.indexOf("category");
    const descIdx = headerCells.findIndex((c) => c === "description" || c === "desc");
    const priceIdx = headerCells.indexOf("price");
    for (const line of lines.slice(1)) {
      // Split on commas not inside quotes.
      const cells: string[] = [];
      let cur = "";
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (ch === "," && !inQuotes) { cells.push(cur.trim()); cur = ""; }
        else cur += ch;
      }
      cells.push(cur.trim());
      push({
        name: cells[nameIdx] ?? "",
        category: (catIdx >= 0 ? cells[catIdx] : "") || "BF Suma",
        description: (descIdx >= 0 ? cells[descIdx] : "") || "",
        price: priceIdx >= 0 && cells[priceIdx] ? cells[priceIdx] : undefined,
      });
    }
    return out;
  }

  // Plain-text mode: one product per line. Strip bullets and explicit
  // list numbering ("1." / "1)"), then split optional " | Category | Price"
  // extras. NOTE: bare leading digits are part of real product names
  // ("4 in 1 Ginseng Coffee") and must be preserved.
  for (const line of lines) {
    const cleaned = line
      .replace(/^[\s\-•*>]+/, "")   // bullets / dashes / angle quotes
      .replace(/^\d+[.)\]]\s+/, "") // explicit "1." "2)" "3]" numbering only
      .trim();
    if (!cleaned) continue;
    if (/^(category|name|price|product)\b[,:\t]/i.test(cleaned)) continue; // header-ish
    const parts = cleaned.split("|").map((s) => s.trim());
    const name = parts[0]?.split(/\t+/)[0]?.trim() ?? "";
    if (!name) continue;
    push({
      name,
      category: parts[1] || "BF Suma",
      description: "",
      price: parts[2] || undefined,
    });
  }
  return out;
}

// ─── Mutations/actions (admin panel surface) ─────────────────────────────────

/** Preview what a paste/upload would import (no writes). */
export const previewCatalog = mutation({
  args: { adminPassword: v.string(), catalogText: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const parsed = parseCatalogText(args.catalogText);
    return {
      count: parsed.length,
      products: parsed.slice(0, 50).map((p) => ({ name: p.name, category: p.category, price: p.price ?? null })),
    };
  },
});

/** Import/upsert a pasted or uploaded catalog. Returns created/updated counts. */
export const importCatalog = mutation({
  args: { adminPassword: v.string(), catalogText: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const parsed = parseCatalogText(args.catalogText);
    if (parsed.length === 0) {
      return { created: 0, updated: 0, skipped: 0, error: "No products found in the pasted text. Include one product per line (e.g. `NMN Duo Release | Immune Booster | KES 3,500`) or a CSV with a `name` column." };
    }

    const existing = await ctx.db.query("products").collect();
    const byKey = new Map<string, typeof existing[number]>();
    for (const p of existing) byKey.set(normalizeName(p.name), p);

    let created = 0;
    let updated = 0;
    const touched: string[] = [];

    for (const item of parsed) {
      const key = normalizeName(item.name);
      const match = byKey.get(key);
      if (match) {
        // Update category/price only — never clobber existing AI knowledge.
        await ctx.db.patch(match._id, {
          category: item.category || match.category,
          ...(item.price !== undefined ? { price: item.price } : {}),
          ...(item.description && !match.description ? { description: item.description } : {}),
        });
        updated++;
      } else {
        const id = await ctx.db.insert("products", {
          name: item.name,
          category: item.category || "BF Suma",
          description: item.description || `${item.name} — genuine BF Suma product.`,
          benefits: [],
          usage: "",
          keyIngredients: [],
          ...(item.price !== undefined ? { price: item.price } : {}),
          frequentlyAskedQuestions: [],
        });
        byKey.set(key, { ...item, _id: id } as any);
        created++;
      }
      touched.push(item.name);
    }

    return { created, updated, skipped: parsed.length - created - updated, imported: parsed.length, sample: touched.slice(0, 20) };
  },
});

