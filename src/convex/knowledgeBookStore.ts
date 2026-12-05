import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { validateBookUpload } from "./knowledgeBookPolicy";

/**
 * MAIN BOOK — database layer. Kept OUT of the "use node" module because Convex
 * only allows actions in Node.js files: the queries/mutations here are callable
 * from any action via ctx.runQuery / ctx.runMutation, and the status/delete
 * endpoints are exposed directly to the admin UI.
 */

// ─── Status queries ─────────────────────────────────────────────────────────

/** Current book state for the admin UI (only the newest book is active). */
export const getBookStatus = query({
  args: {},
  handler: async (ctx) => {
    const books = await ctx.db.query("knowledgeBooks").order("desc").take(1);
    const book = books[0];
    if (!book) return { hasBook: false as const };
    return {
      hasBook: true as const,
      bookId: book._id,
      fileName: book.fileName,
      fileSizeBytes: book.fileSizeBytes,
      status: book.status,
      errorMessage: book.errorMessage ?? null,
      chunkCount: book.chunkCount ?? null,
      rawTextLength: book.rawTextLength ?? null,
      hasText: book.hasText ?? null,
      uploadedAt: book.uploadedAt,
      readyAt: book.readyAt ?? null,
    };
  },
});

/** Lightweight check any AI path can use: is a ready book present? */
export const getReadyBookId = internalQuery({
  args: {},
  handler: async (ctx) => {
    const book = await ctx.db
      .query("knowledgeBooks")
      .withIndex("by_status", (q) => q.eq("status", "ready"))
      .order("desc")
      .first();
    return book?._id ?? null;
  },
});

// ─── Retrieval (used by every AI path) ──────────────────────────────────────

/**
 * Build the grounding block for a question: top-k book chunks ranked against
 * the question, wrapped in the 80%-from-the-book contract. Returns null when
 * no ready book exists so callers keep their legacy prompts.
 */
export const retrieveBookContext = internalQuery({
  args: { question: v.string() },
  handler: async (ctx, args) => {
    const book = await ctx.db
      .query("knowledgeBooks")
      .withIndex("by_status", (q) => q.eq("status", "ready"))
      .order("desc")
      .first();
    if (!book) return null;

    const chunks = await ctx.db
      .query("knowledgeChunks")
      .withIndex("by_book", (q) => q.eq("bookId", book._id))
      .collect();
    if (chunks.length === 0) return null;

    const ranked = rankBookChunks(
      args.question,
      chunks.map((c) => ({ index: c.index, text: c.text })),
    );

    const context = ranked.map((r) => r.text).join("\n\n");
    return buildBookGroundingBlock(context || null);
  },
});

/**
 * Full-book context for tasks that need the WHOLE catalog at once (e.g. the
 * product recommender). Chunk-count-capped so the prompt stays inside Gemini's
 * context window.
 */
export const getFullBookContext = internalQuery({
  args: { maxChunks: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const book = await ctx.db
      .query("knowledgeBooks")
      .withIndex("by_status", (q) => q.eq("status", "ready"))
      .order("desc")
      .first();
    if (!book) return null;
    const max = Math.min(args.maxChunks ?? 60, 120);
    const chunks = await ctx.db
      .query("knowledgeChunks")
      .withIndex("by_book", (q) => q.eq("bookId", book._id))
      .take(max);
    if (chunks.length === 0) return null;
    return buildBookGroundingBlock(chunks.map((c) => c.text).join("\n\n"));
  },
});

// ─── Pipeline steps (called from the knowledgeBook action) ──────────────────

/**
 * Step 1 of upload: hand out a storage URL after validating the declared
 * type/size. The browser's checks are advisory; this is the law.
 */
export const generateBookUploadUrl = mutation({
  args: {
    adminPassword: v.string(),
    fileType: v.string(),
    fileSizeBytes: v.number(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const verdict = validateBookUpload(args.fileType, args.fileSizeBytes);
    if (!verdict.ok) throw new Error(verdict.error);

    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Verify the ACTUAL object that landed in storage (not the browser's claims):
 * it must exist, be a real PDF, and fit the size cap. On failure the orphaned
 * object is deleted and the error thrown. Returns the verified metadata for
 * the pipeline action to carry forward.
 */
export const verifyStoredBook = internalMutation({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const file = await ctx.db.system.get("_storage", args.storageId);
    if (!file) throw new Error("Uploaded file not found in storage. Please upload again.");
    const verdict = validateBookUpload(file.contentType ?? "", file.size);
    if (!verdict.ok) {
      try { await ctx.storage.delete(args.storageId); } catch { /* best effort */ }
      throw new Error(verdict.error);
    }
    if (file.size > MAX_BOOK_MB * 1024 * 1024) {
      try { await ctx.storage.delete(args.storageId); } catch { /* best effort */ }
      throw new Error(`Book file too large (max ${MAX_BOOK_MB}MB).`);
    }
    return { contentType: file.contentType ?? "", size: file.size };
  },
});

export const createBookRow = internalMutation({
  args: {
    storageId: v.id("_storage"),
    fileName: v.string(),
    fileSizeBytes: v.number(),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("knowledgeBooks", {
      storageId: args.storageId,
      fileName: args.fileName,
      fileSizeBytes: args.fileSizeBytes,
      status: "extracting",
      uploadedAt: Date.now(),
    });
  },
});

export const markFailed = internalMutation({
  args: { bookId: v.id("knowledgeBooks"), error: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.bookId, { status: "failed", errorMessage: args.error });
  },
});

export const activateBook = internalMutation({
  args: {
    bookId: v.id("knowledgeBooks"),
    rawTextLength: v.number(),
    chunkTexts: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    // Purge chunks + rows of any previous book, then activate the new one.
    const oldBooks = await ctx.db.query("knowledgeBooks").collect();
    for (const old of oldBooks) {
      if (old._id === args.bookId) continue;
      const oldChunks = await ctx.db
        .query("knowledgeChunks")
        .withIndex("by_book", (q) => q.eq("bookId", old._id))
        .collect();
      for (const c of oldChunks) await ctx.db.delete(c._id);
      await ctx.db.delete(old._id);
    }

    for (let i = 0; i < args.chunkTexts.length; i++) {
      await ctx.db.insert("knowledgeChunks", {
        bookId: args.bookId,
        index: i,
        text: args.chunkTexts[i],
      });
    }

    await ctx.db.patch(args.bookId, {
      status: "ready",
      rawTextLength: args.rawTextLength,
      chunkCount: args.chunkTexts.length,
      hasText: true,
      readyAt: Date.now(),
      errorMessage: undefined,
    });
  },
});

/** Owner can remove the book — the AI falls back to "I will confirm" behavior. */
export const deleteBook = mutation({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const books = await ctx.db.query("knowledgeBooks").collect();
    for (const book of books) {
      const chunks = await ctx.db
        .query("knowledgeChunks")
        .withIndex("by_book", (q) => q.eq("bookId", book._id))
        .collect();
      for (const c of chunks) await ctx.db.delete(c._id);
      await ctx.db.delete(book._id);
    }
    return { success: true as const };
  },
});

// ─── Shared imports kept last so the file reads top-down ────────────────────
import { requireAdminPassword } from "./adminAuth";
import {
  rankBookChunks,
  buildBookGroundingBlock,
  MAX_BOOK_MB,
} from "./knowledgeBookPolicy";
