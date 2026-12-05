/**
 * THE RESUME RULE (owner's, mandatory):
 *
 *   "After a registration starts, if someone takes a call or leaves the
 *   browser to do something else, they ALWAYS come back to continue the
 *   registration where they left — they never start afresh."
 *
 * A phone task-switch is invisible to React: the OS keeps the tab a while,
 * then kills it. Everything in component memory dies; the page reloads the
 * next time the person returns. Server-saved state (profile, product
 * rotation, social connections) already resumes correctly through the
 * dashboard, but three windows lose typed work:
 *
 *   1. The auth page  — name/email typed or the verification step in
 *      progress, before the account is even signed in.
 *   2. The product grid — picks made but not yet confirmed.
 *   3. Profile setup — username + WhatsApp typed but not yet saved (the
 *      live WhatsApp check invites exactly this pause).
 *
 * These helpers persist that in-progress work in localStorage and restore
 * it the moment the person comes back. Passwords and connection keys are
 * NEVER stored here — only public, low-sensitivity progress.
 */

const PREFIX = "sumas:resume:";

/** Read a JSON blob written by save. Returns null when absent/corrupt. */
export function loadJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Write a JSON blob. Storage can be unavailable (private mode) — never throw. */
export function saveJson<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Nothing to fall back to — the page simply loses the draft, exactly as
    // it did before this module existed. Never break the flow over storage.
  }
}

export function removeJson(key: string): void {
  try {
    window.localStorage.removeItem(PREFIX + key);
  } catch {
    // Ignore — same reason as above.
  }
}

/* ── 1. The auth page ──────────────────────────────────────────────────── */

export type AuthStep = "signup" | "verify" | "signin";

export interface AuthResume {
  step: AuthStep;
  signupName: string;
  signupEmail: string;
  /** The email awaiting its 6-digit code (mid email-verification). */
  verifyingEmail: string;
  /** Email pre-filled for sign-in (left over from "already registered" or a
   *  verified-but-not-yet-logged-in account). */
  loginEmail: string;
  savedAt: number;
}

export function loadAuthResume(): AuthResume | null {
  const r = loadJson<AuthResume>("auth");
  if (!r || typeof r !== "object") return null;
  if (!["signup", "verify", "signin"].includes(r.step)) return null;
  // Drop anything stale beyond 7 days — a real registration never takes
  // longer than that, and old residue must not resurrect on a device.
  if (!r.savedAt || Date.now() - r.savedAt > 7 * 24 * 60 * 60 * 1000) {
    removeJson("auth");
    return null;
  }
  return r;
}

export function saveAuthResume(partial: Omit<AuthResume, "savedAt">): void {
  saveJson<AuthResume>("auth", { ...partial, savedAt: Date.now() });
}

export function clearAuthResume(): void {
  removeJson("auth");
}

/* ── 2. The product grid ───────────────────────────────────────────────── */

export interface ProductDraft {
  userId: string;
  productIds: string[];
  savedAt: number;
}

export function loadProductDraft(userId: string | undefined): string[] | null {
  if (!userId) return null;
  const d = loadJson<ProductDraft>("product-draft");
  if (!d || d.userId !== userId) return null;
  if (!Array.isArray(d.productIds) || d.productIds.length === 0) return null;
  if (Date.now() - d.savedAt > 7 * 24 * 60 * 60 * 1000) {
    removeJson("product-draft");
    return null;
  }
  return d.productIds;
}

/** Write the draft. An empty array is written too — it is how an
 *  intentional "uncheck everything" survives a task-switch as a fresh
 *  start. Storage can be unavailable (private mode) — never throw. */
export function saveProductDraft(userId: string | undefined, ids: string[]): void {
  if (!userId) return;
  saveJson<ProductDraft>("product-draft", { userId, productIds: ids, savedAt: Date.now() });
}

export function clearProductDraft(): void {
  removeJson("product-draft");
}

/* ── 3. Profile setup ──────────────────────────────────────────────────── */

export interface ProfileDraft {
  userId: string;
  username: string;
  whatsappNumber: string;
  displayName: string;
  businessName: string;
  city: string;
  country: string;
  savedAt: number;
}

export type ProfileDraftValues = Omit<ProfileDraft, "userId" | "savedAt">;

export function loadProfileDraft(userId: string | undefined): ProfileDraftValues | null {
  if (!userId) return null;
  const d = loadJson<ProfileDraft>("profile-draft");
  if (!d || d.userId !== userId) return null;
  if (Date.now() - d.savedAt > 7 * 24 * 60 * 60 * 1000) {
    removeJson("profile-draft");
    return null;
  }
  return {
    username: d.username ?? "",
    whatsappNumber: d.whatsappNumber ?? "",
    displayName: d.displayName ?? "",
    businessName: d.businessName ?? "",
    city: d.city ?? "",
    country: d.country ?? "",
  };
}

export function saveProfileDraft(userId: string | undefined, values: ProfileDraftValues): void {
  if (!userId) return;
  const hasAny = Object.values(values).some((v) => v.trim() !== "");
  if (!hasAny) return;
  saveJson<ProfileDraft>("profile-draft", {
    userId,
    ...values,
    savedAt: Date.now(),
  });
}

export function clearProfileDraft(): void {
  removeJson("profile-draft");
}
