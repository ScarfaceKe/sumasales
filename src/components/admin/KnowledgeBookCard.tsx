import { useRef, useState } from "react";
import { useQuery, useMutation, useAction } from "convex/react";
import { api } from "../../convex/_generated/api";
import { toast } from "sonner";
import { friendlyMessage } from "@/lib/friendlyErrors";
import { BookOpen, CheckCircle2, FileText, Loader2, Trash2, TriangleAlert, Upload } from "lucide-react";

const MAX_BOOK_MB = 40;

/**
 * Main Book manager (admin-only): upload the owner's BF Suma PDF that powers
 * every AI answer in the app. Replacing the book is one click — the new PDF
 * is extracted, chunked, and becomes the AI's primary source immediately.
 */
export function KnowledgeBookCard({ adminPassword }: { adminPassword: string }) {
  const status = useQuery(api.knowledgeBookStore.getBookStatus);
  const generateBookUploadUrl = useMutation(api.knowledgeBookStore.generateBookUploadUrl);
  const finalizeBookUpload = useAction(api.knowledgeBook.finalizeBookUpload);
  const deleteBook = useMutation(api.knowledgeBookStore.deleteBook);

  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleFile = async (file: File) => {
    if (!adminPassword) {
      toast.error("Enter the admin password first.");
      return;
    }
    const ext = file.name.toLowerCase();
    if (!ext.endsWith(".pdf") || (file.type && file.type !== "application/pdf")) {
      toast.error("The Health Guide must be a PDF file.");
      return;
    }
    if (file.size > MAX_BOOK_MB * 1024 * 1024) {
      toast.error(`Book is too large (max ${MAX_BOOK_MB}MB).`);
      return;
    }
    setBusy(true);
    try {
      const uploadUrl = await generateBookUploadUrl({
        adminPassword,
        fileType: file.type || "application/pdf",
        fileSizeBytes: file.size,
      });
      const res = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/pdf" },
        body: file,
      });
      if (!res.ok) throw new Error(`Storage rejected the file (${res.status}).`);
      const { storageId } = await res.json();

      const result = await finalizeBookUpload({
        storageId,
        fileName: file.name,
        fileSizeBytes: file.size,
        adminPassword,
      });
      toast.success(
        `Health Guide live — ${result.chunkCount} knowledge sections extracted and ready. Every AI answer is now grounded in it.`,
      );
    } catch (err) {
      toast.error("The Health Guide upload didn't go through", {
        description: friendlyMessage(err),
      });
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleDelete = async () => {
    if (!confirm("Remove the Health Guide? The AI will stop grounding answers in it.")) return;
    setDeleting(true);
    try {
      await deleteBook({ adminPassword });
      toast.success("Health Guide removed.");
    } catch (err) {
      toast.error("We couldn't remove the Health Guide", {
        description: friendlyMessage(err),
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="rounded-2xl border border-emerald-300/40 bg-gradient-to-br from-emerald-500/5 to-teal-500/5 p-4 mb-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
              Health Guide — AI Answer Source
              {status?.hasBook && status.status === "ready" && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-3 h-3" /> ACTIVE
                </span>
              )}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5 max-w-xl">
              Upload your BF Suma catalog/guidance PDF. Every AI answer — product recommender,
              Instagram/Facebook comments, DM follow-ups — is grounded in this book
              (dosage, how/when to take it, benefits, allergy warnings). A new upload
              replaces the previous book.
            </p>
          </div>
        </div>
        <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-emerald-600 to-teal-700 text-white shadow-lg shadow-emerald-600/25 hover:shadow-xl transition-all cursor-pointer disabled:opacity-50">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
          {busy ? "Processing…" : "Upload PDF"}
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,application/pdf"
            className="hidden"
            disabled={busy || deleting}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.currentTarget.value = "";
            }}
          />
        </label>
      </div>

      {status?.hasBook && (
        <div className="mt-3 rounded-xl bg-white/50 dark:bg-black/20 border border-emerald-200/40 p-3">
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <FileText className="w-3.5 h-3.5 text-emerald-600" />
            <span className="font-semibold">{status.fileName}</span>
            <span className="text-muted-foreground">
              ({(status.fileSizeBytes / 1024 / 1024).toFixed(1)}MB)
            </span>
            {status.status === "ready" && status.chunkCount != null && (
              <span className="text-emerald-700 dark:text-emerald-300 font-medium">
                · {status.chunkCount} text chunks
                {status.rawTextLength != null
                  ? ` · ${Math.round(status.rawTextLength / 1000).toLocaleString()}k characters extracted`
                  : ""}
              </span>
            )}
            {status.status === "extracting" && (
              <span className="inline-flex items-center gap-1 text-amber-600 font-medium">
                <Loader2 className="w-3 h-3 animate-spin" /> extracting text…
              </span>
            )}
            {status.status === "failed" && (
              <span className="inline-flex items-center gap-1 text-red-600 font-medium">
                <TriangleAlert className="w-3 h-3" /> failed
              </span>
            )}
            <button
              onClick={handleDelete}
              disabled={deleting || busy}
              className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-red-600 hover:bg-red-500/10 transition-all disabled:opacity-50"
            >
              {deleting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
              Remove
            </button>
          </div>
          {status.status === "failed" && status.errorMessage && (
            <p className="text-[11px] text-red-600 mt-2">{status.errorMessage}</p>
          )}
          {status.status === "ready" &&
            status.rawTextLength != null &&
            status.rawTextLength < 50_000 && (
              <p className="text-[11px] text-amber-600 mt-2">
                ⚠️ Low text extraction ({status.rawTextLength.toLocaleString()} characters from a
                {" "}
                {(status.fileSizeBytes / 1024 / 1024).toFixed(1)}MB file). This PDF is likely
                mostly scanned images — only part of it is machine-readable. The AI's product
                knowledge comes from the owner's book index, but for full verbatim coverage
                re-upload a text-based PDF (export from Word, or run OCR first).
              </p>
            )}
        </div>
      )}
    </div>
  );
}
