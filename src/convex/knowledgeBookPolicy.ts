/**
 * Pure policy for the "Main Book" — the owner-uploaded PDF that is the single
 * source of truth for every AI answer in the app (product recommender, comment
 * replies, DMs). Dependency-free so unit tests pin every contract, same pattern
 * as securityPolicy / mediaIngestPolicy.
 *
 * The owner's rule: ~80% of every answer must come from this book. The AI is a
 * librarian of the book, not a general health assistant.
 */

// ─── Upload policy ──────────────────────────────────────────────────────────

/** Only real PDFs are books. Enforced server-side on the stored object too. */
export const ALLOWED_BOOK_MIME_TYPES = ["application/pdf"] as const;

/** Books can be big (scanned catalogs), but storage and Gemini both have limits. */
export const MAX_BOOK_MB = 40;

export type BookUploadVerdict = { ok: true } | { ok: false; error: string };

/**
 * Server-side book upload guard. Mirrors validateMediaUpload's contract: the
 * browser's checks are advisory, this is the law.
 */
export function validateBookUpload(
  fileType: string,
  fileSizeBytes: number,
): BookUploadVerdict {
  const isPdf = (ALLOWED_BOOK_MIME_TYPES as readonly string[]).includes(fileType);
  if (!isPdf) {
    return {
      ok: false,
      error:
        "The Health Guide must be a PDF file. Convert your document to PDF and upload again.",
    };
  }
  const maxBytes = MAX_BOOK_MB * 1024 * 1024;
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0 || fileSizeBytes > maxBytes) {
    return { ok: false, error: `Book file too large (max ${MAX_BOOK_MB}MB).` };
  }
  return { ok: true };
}

// ─── Text chunking ──────────────────────────────────────────────────────────

/**
 * Character budget per chunk. Sized so a retrieval window of 6 chunks stays
 * far below Gemini's context while keeping whole product sections together.
 */
export const BOOK_CHUNK_TARGET_CHARS = 1200;
/** Overlap between consecutive chunks so facts at section boundaries survive. */
export const BOOK_CHUNK_OVERLAP_CHARS = 150;
/** Minimum useful chunk — smaller fragments are merged into the previous one. */
export const BOOK_CHUNK_MIN_CHARS = 200;

/**
 * Split raw PDF text into overlapping, retrieval-friendly chunks.
 * Prefers paragraph boundaries; falls back to sentence, then hard cut.
 * Pure and deterministic — pinned by tests.
 */
export function chunkBookText(text: string): string[] {
  const clean = text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return [];

  const chunks: string[] = [];
  let rest = clean;

  while (rest.length > 0) {
    if (rest.length <= BOOK_CHUNK_TARGET_CHARS) {
      // Tail piece: merge into the previous chunk when it's just a fragment.
      if (rest.length < BOOK_CHUNK_MIN_CHARS && chunks.length > 0) {
        chunks[chunks.length - 1] += "\n" + rest;
      } else {
        chunks.push(rest);
      }
      break;
    }

    let cut = -1;
    // 1) Best: last paragraph break inside the window.
    const paraCut = rest.lastIndexOf("\n\n", BOOK_CHUNK_TARGET_CHARS);
    // 2) Next: last sentence end.
    const sentenceWindow = rest.slice(0, BOOK_CHUNK_TARGET_CHARS);
    const sentenceCut = Math.max(
      sentenceWindow.lastIndexOf(". "),
      sentenceWindow.lastIndexOf(".\n"),
      sentenceWindow.lastIndexOf("! "),
      sentenceWindow.lastIndexOf("? "),
    );
    cut = paraCut > BOOK_CHUNK_MIN_CHARS ? paraCut : sentenceCut;

    if (cut <= BOOK_CHUNK_MIN_CHARS) cut = BOOK_CHUNK_TARGET_CHARS; // hard cut fallback

    chunks.push(rest.slice(0, cut + 1).trim());

    const advance = cut + 1 - BOOK_CHUNK_OVERLAP_CHARS;
    rest = advance > 0 && advance < rest.length ? rest.slice(advance).trim() : "";
  }

  return chunks.filter((c) => c.length > 0);
}

// ─── Retrieval ranking ──────────────────────────────────────────────────────

/** How many chunks ride along with each AI question. */
export const BOOK_RETRIEVAL_TOP_K = 6;
/** Chunks below this score are noise — better to give the AI less context. */
export const BOOK_MIN_SCORE = 2;

/**
 * Collapse whitespace, lowercase, and light-stem for token matching.
 * Strips a trailing "s" so "joints" matches "joint" and "capsules" matches
 * "capsule" — questions rarely use the book's exact word forms.
 */
function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stemToken(t: string): string {
  return t.length > 3 && t.endsWith("s") ? t.slice(0, -1) : t;
}

/**
 * Rank chunks against a question by weighted token overlap (raw count +
 * rare-word bonus via document frequency). Deterministic; ties keep book
 * order so the earliest (usually most definitional) sections win.
 */
export function rankBookChunks(
  question: string,
  chunks: { index: number; text: string }[],
): { index: number; text: string; score: number }[] {
  const qTokens = normalizeForMatch(question)
    .split(" ")
    .filter((t) => t.length >= 3)
    .map(stemToken);
  if (qTokens.length === 0) return [];

  const qSet = new Set(qTokens);
  const df = new Map<string, number>();
  const chunkTokens = chunks.map((c) => {
    const tokens = normalizeForMatch(c.text)
      .split(" ")
      .filter((t) => t.length >= 3)
      .map(stemToken);
    const present = new Set<string>();
    for (const t of tokens) {
      if (qSet.has(t)) present.add(t);
    }
    for (const t of present) df.set(t, (df.get(t) ?? 0) + 1);
    return { chunk: c, present };
  });

  return chunkTokens
    .map(({ chunk, present }) => {
      let score = 0;
      for (const t of present) {
        // Frequent-in-question tokens matter less; rare across the book matter more.
        const idf = Math.log(1 + chunks.length / (1 + (df.get(t) ?? 0)));
        score += 1 + idf;
      }
      return { ...chunk, score: Math.round(score * 100) / 100 };
    })
    .filter((c) => c.score >= BOOK_MIN_SCORE)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, BOOK_RETRIEVAL_TOP_K);
}

// ─── Prompt grounding contract ──────────────────────────────────────────────

/**
 * The grounding block injected into EVERY AI path. The owner's rule lives
 * here in one place: 80% of the answer from the book, book wins conflicts.
 */
export function buildBookGroundingBlock(contextText: string | null): string {
  if (!contextText) {
    return `MAIN BOOK STATUS: not uploaded. Without the book, DO NOT answer product questions from general knowledge — say you will confirm and direct them to chat with the team.`;
  }
  return `MAIN BOOK (the owner's official BF Suma guidance document — YOUR PRIMARY SOURCE):
${contextText}

MAIN BOOK RULES (MANDATORY):
- At least 80% of every answer must come from the MAIN BOOK above. Quote or closely paraphrase it.
- If the book covers the question, the book WINS over anything else you know.
- Use dosage, when-to-take, how-to-take, benefits, and allergy/contraindication warnings EXACTLY as the book states them.
- If the book does not cover the question, say you will confirm with the team — do NOT invent product facts.
- Never contradict the book. Never add medical claims the book does not make.`;
}

/** True when a stored book has extractable text (guards against image-only PDFs). */
export function isBookTextUseful(text: string): boolean {
  const cleaned = text.replace(/\s+/g, " ").trim();
  return cleaned.length >= BOOK_CHUNK_MIN_CHARS;
}
