"use node";

import { v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireAdminPassword } from "./adminAuth";
import { extractText, getDocumentProxy } from "unpdf";
import { isBookTextUseful, chunkBookText } from "./knowledgeBookPolicy";

/**
 * MAIN BOOK — actions layer. The owner's PDF is the single source of truth for
 * every AI answer in the app (product recommender, comment replies, DMs).
 *
 * Convex constraint: only ACTIONS may live in a "use node" file, so the DB
 * work (queries/mutations/retrieval) lives in knowledgeBookStore.ts and is
 * reached here via ctx.runQuery / ctx.runMutation. The admin UI uses the
 * store's getBookStatus/deleteBook directly.
 */

/**
 * Step 2 of upload (step 1, generateBookUploadUrl, lives in
 * knowledgeBookStore.ts): the bytes are in storage — verify the STORED object (not
 * the browser's claims), extract text, chunk, store, activate. Replaces any
 * previous book atomically: new book goes ready, then old book + its chunks
 * are purged.
 */
export const finalizeBookUpload = action({
  args: {
    storageId: v.id("_storage"),
    fileName: v.string(),
    fileSizeBytes: v.number(),
    adminPassword: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    // Verify the ACTUAL stored object — a renamed .exe must never pass.
    // (DB reads happen in the store module; actions have no ctx.db.)
    const verified = await ctx.runMutation(internal.knowledgeBookStore.verifyStoredBook, {
      storageId: args.storageId,
    });

    // Mark the new book as extracting before the slow work starts.
    const bookId = await ctx.runMutation(internal.knowledgeBookStore.createBookRow, {
      storageId: args.storageId,
      fileName: args.fileName,
      fileSizeBytes: verified.size,
    });

    // Extract text. Scanned/image-only PDFs produce little or no text —
    // surface that as a clear failure instead of a silently useless book.
    let rawText = "";
    try {
      const url = await ctx.storage.getUrl(args.storageId);
      if (!url) throw new Error("storage URL unavailable");
      const buf = await fetch(url).then((r) => {
        if (!r.ok) throw new Error(`storage fetch ${r.status}`);
        return r.arrayBuffer();
      });
      const pdf = await getDocumentProxy(new Uint8Array(buf));
      const { text } = await extractText(pdf, { mergePages: true });
      rawText = typeof text === "string" ? text : String(text);
    } catch (err) {
      await ctx.runMutation(internal.knowledgeBookStore.markFailed, {
        bookId,
        error: `Could not read the PDF (${err instanceof Error ? err.message : "unknown error"}). If it is a scanned copy, upload a text-based PDF.`,
      });
      throw new Error("PDF text extraction failed — see the book status for details.");
    }

    if (!isBookTextUseful(rawText)) {
      await ctx.runMutation(internal.knowledgeBookStore.markFailed, {
        bookId,
        error:
          "This PDF has no extractable text — it looks like a scan of images. Upload a text-based PDF (export from Word, or re-save via a PDF editor).",
      });
      throw new Error("The PDF contains no selectable text — upload a text-based PDF.");
    }

    const chunks = chunkBookText(rawText);
    if (chunks.length === 0) {
      await ctx.runMutation(internal.knowledgeBookStore.markFailed, {
        bookId,
        error: "The PDF text was empty after processing.",
      });
      throw new Error("The PDF text was empty after processing.");
    }

    // Store chunks + activate the new book, then purge the old book's chunks.
    await ctx.runMutation(internal.knowledgeBookStore.activateBook, {
      bookId,
      rawTextLength: rawText.length,
      chunkTexts: chunks,
    });

    return {
      success: true as const,
      chunkCount: chunks.length,
      rawTextLength: rawText.length,
    };
  },
});
