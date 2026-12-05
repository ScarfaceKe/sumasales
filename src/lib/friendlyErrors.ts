/**
 * Human-friendly error translation.
 *
 * Goal: users should never see raw stack traces, "Server Error", or
 * "Failed to fetch". Every failure mode maps to a short, honest message
 * with a sensible next step. Only truly unexpected errors fall through to
 * a generic (but still friendly) message.
 */

export interface FriendlyError {
  /** Short headline, e.g. "Connection lost". */
  title: string;
  /** One or two sentences explaining what happened and what to do. */
  message: string;
  /**
   * True when retrying makes sense (network blip, server hiccup, deploy
   * skew). False for permanent problems (bad file type, too large, etc.).
   */
  transient: boolean;
}

/**
 * Guidance messages the backend deliberately wrote for the user (startConnect
 * slot gates, quota limits, anti-ban guard). These are safe, user-facing
 * plain language by construction — recognized by their signature phrases and
 * passed through so users get the exact next step instead of a generic one.
 */
const GUIDANCE_SIGNATURES = [
  "Copy it fresh from Zernio",
  "characters a Zernio API key never has",
  "account connected to it in Zernio",
  "This is already your",
  "SECOND email",
  "no Zernio profiles on this key",
  "No Zernio profiles on this key",
  "TikTok daily limit reached",
  "Basic plans post once a day on TikTok",
  "Too many failed attempts",
  "doesn't look like a Zernio API key",
  "that key didn't work",
  "That key didn't work",
  "ENCRYPTION_KEY is missing",
  "is receiving too many requests",
  "That Zernio API key was rejected",
  "lacks permission",
  "Could not reach Zernio",
  "Zernio didn't complete that request",
];

function isOwnedGuidanceText(text: string): boolean {
  return GUIDANCE_SIGNATURES.some((sig) => text.includes(sig));
}

/**
 * Text carried by a ConvexError. Convex redacts plain Error messages in
 * production deployments, but a ConvexError's payload is always forwarded
 * (attached to the client error as `.data`) — so the payload is the only
 * reliable way to read a deliberate server refusal there.
 */
function errorPayloadText(data: unknown): string {
  if (typeof data === "string") return data;
  if (data === undefined || data === null) return "";
  try {
    return JSON.stringify(data);
  } catch {
    return "";
  }
}

/** Detect the category of a thrown value without trusting its message shape. */
function normalize(err: unknown): { name: string; text: string } {
  if (err instanceof Error) {
    // ConvexError payload first: in production the message is framework noise
    // ("Server Error Called by client") while the payload holds the real text.
    const payload = errorPayloadText((err as { data?: unknown }).data);
    return { name: err.name, text: payload ? `${err.message} ${payload}` : err.message };
  }
  if (typeof err === "string") {
    return { name: "Error", text: err };
  }
  try {
    return { name: "Error", text: JSON.stringify(err) };
  } catch {
    return { name: "Error", text: "Unknown error" };
  }
}

/** Convex masks all server errors as "Server Error" — treat that as transient. */
function isConvexServerError(text: string): boolean {
  return /server error|convex error|internal server/i.test(text);
}

/** Map any thrown value to a user-facing description. */
export function describeError(err: unknown): FriendlyError {
  const { name, text } = normalize(err);
  const combined = `${name}: ${text}`.toLowerCase();

  // A ConvexError payload is a message the server DELIBERATELY sent the user:
  // Convex forwards it even in production, where ordinary Error text is
  // redacted to "Server Error". It therefore outranks every framework-noise
  // branch below (masked hiccups, connectivity, …).
  const payload = err instanceof Error ? errorPayloadText((err as { data?: unknown }).data) : "";
  const hasPayload = payload !== "";

  // --- Product rotation: the month lock ----------------------------------
  // Checked BEFORE the masked-error branch: a locked rotation is a deliberate
  // refusal, never a server hiccup.
  if (/changes locked/i.test(combined)) {
    return {
      title: "Changes locked — wait for month end",
      message:
        "Your rotation is saved and the AI keeps posting it. Once 7+ products are chosen they can't be changed until the month ends — until then we simply continue with the main cycle.",
      transient: false,
    };
  }
  if (/at least 7 products/i.test(combined)) {
    return {
      title: "Pick at least 7 products",
      message:
        "Choose a minimum of 7 products so the daily rotation has enough to work with.",
      transient: false,
    };
  }

  // --- Deliberate backend guidance (connect slots, quota, anti-ban) -------
  // These were written in plain English server-side; show them verbatim so
  // the user keeps the precise next step.
  if (isOwnedGuidanceText(text)) {
    return {
      title: text.includes("TikTok daily limit") ? "Today's TikTok posts are used up"
        : text.includes("already your") ? "That key is already connected"
        : text.includes("Too many failed attempts") ? "Paused for safety"
        : "Let's sort that out",
      message: payload || text,
      transient: false,
    };
  }

  // --- Any other deliberate server message --------------------------------
  // No dedicated headline matched, but the server still chose this text, so
  // show it verbatim rather than a generic hiccup.
  if (hasPayload) {
    return { title: "That didn't go through", message: payload, transient: false };
  }

  // --- Connectivity -------------------------------------------------------
  if (
    /failed to fetch|networkerror|network error|load failed|err_internet|offline|timeout|aborted|websocket/i.test(
      combined,
    )
  ) {
    return {
      title: "You're offline or the connection dropped",
      message:
        "We couldn't reach the server just now. Check your internet connection — everything will catch up automatically once you're back online.",
      transient: true,
    };
  }

  // --- Server-side hiccups ------------------------------------------------
  if (!hasPayload && isConvexServerError(text)) {
    return {
      title: "Our servers hiccupped",
      message:
        "Something went wrong on our side, not yours. Give it a few seconds and try again — it usually sorts itself out.",
      transient: true,
    };
  }

  // --- Auth / permissions -------------------------------------------------
  if (/unauthenticated|not authenticated|unauthorized|forbidden|401|403/i.test(combined)) {
    return {
      title: "Please sign in again",
      message:
        "Your session expired or you don't have access to this. Sign in again and you'll be right back where you were.",
      transient: false,
    };
  }

  // --- File uploads -------------------------------------------------------
  if (/file is too large|file too large|payload too large|413/i.test(combined)) {
    return {
      title: "That file is too large",
      message: "Try a smaller file — photos work best under 5MB and videos under 50MB.",
      transient: false,
    };
  }
  if (/invalid (file|image|video)|unsupported|bad request|400/i.test(combined)) {
    return {
      title: "That file isn't supported",
      message: "Use a standard photo (PNG, JPG, WebP) or video (MP4, MOV, WebM) and try again.",
      transient: false,
    };
  }

  // --- Rate limiting ------------------------------------------------------
  if (/rate limit|too many|429/i.test(combined)) {
    return {
      title: "Slow down a moment",
      message: "You're doing that a bit too quickly. Wait a few seconds and try again.",
      transient: true,
    };
  }

  // --- Not found ----------------------------------------------------------
  if (/not found|404|no such/i.test(combined)) {
    return {
      title: "We couldn't find that",
      message: "It may have been removed or the link is out of date. Refresh to see the latest.",
      transient: false,
    };
  }

  // --- Fallback -----------------------------------------------------------
  return {
    title: "Something unexpected happened",
    message:
      "An unexpected error occurred, but your data is safe. Try again — if it keeps happening, contact us on WhatsApp and we'll fix it fast.",
    transient: true,
  };
}

/** One-line user message for toasts. */
export function friendlyMessage(err: unknown): string {
  const { title, message } = describeError(err);
  return `${title} — ${message}`;
}

/**
 * AUTH-SURFACE TRANSLATION — the business-risk rule: a login or signup
 * screen must never show framework noise like
 *   [CONVEX A(auth:signIn)] [Request ID: 27bdb808…] Server Error Called by client
 * Request IDs and provider prefixes are engineering fingerprints; to a
 * distributor they read as "this site is broken / unsafe". Every auth
 * handler routes its errors through here, so the worst case a customer can
 * ever see is a calm, human sentence with a next step.
 */
export function describeAuthError(err: unknown): string {
  const { text } = normalize(err);
  const msg = text || "";

  // Deliberate backend guidance already written in plain language — pass it
  // through (rate-limit locks, verification notices, etc.).
  if (isOwnedGuidanceText(msg)) return msg;

  // Strip any framework wrapping so the patterns below see the real cause.
  // "[CONVEX A(auth:signIn)] [Request ID: …] Server Error Called by client"
  // collapses to "Server Error".
  const bare = msg
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/Request ID:?\s*[\w-]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  // --- Known account states first (most specific wins) --------------------
  if (/already exists|Already has an account/i.test(bare)) {
    return "An account with this email already exists — sign in below with your password.";
  }
  if (/No account found|not found|No user found/i.test(bare)) {
    return "We couldn't find an account with that email. Double-check the spelling, or create an account above.";
  }
  if (/Invalid password|Incorrect password|Invalid credentials|Invalid actor|Invalid action/i.test(bare)) {
    return "That email or password isn't right. Please check them and try again.";
  }
  if (/email is not verified|not verified|Email not verified/i.test(bare)) {
    return "Your email isn't verified yet — enter the code we emailed you, or tap Resend code.";
  }
  if (/password.*at least|short/i.test(bare) && /password/i.test(bare)) {
    return "Passwords need at least 6 characters. Please choose a longer one.";
  }
  if (/Too many failed attempts|Too many requests|rate limit|throttl/i.test(bare)) {
    return "Too many tries in a short time — for your account's safety, wait a few minutes and try again.";
  }
  if (/timed out|did not respond/i.test(bare)) {
    return "The server took too long to answer. Please try again in a moment — nothing was lost.";
  }

  // --- Server-side failures (masked as "Server Error" by Convex) ----------
  if (isConvexServerError(bare)) {
    return "We hit a hiccup on our side while signing you in. Please try again in a few seconds — if it keeps happening, message us on WhatsApp and we'll sort it fast.";
  }

  // --- Connectivity -------------------------------------------------------
  if (
    /failed to fetch|networkerror|network error|load failed|connection (lost|closed|dropped)|websocket|offline|err_internet/i.test(
      `${msg} ${bare}`,
    )
  ) {
    return "Your internet connection dropped. Check your connection and try again — your details are safe.";
  }

  // --- Anything else: never leak the raw text -----------------------------
  return "Something didn't go through just now. Please try again — if it keeps happening, message us on WhatsApp and we'll fix it fast.";
}
