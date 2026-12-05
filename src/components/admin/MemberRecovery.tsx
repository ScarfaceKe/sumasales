import { useState } from "react";
import { useMutation } from "convex/react";
import { toast } from "sonner";
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  MessageCircle,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { api } from "../../convex/_generated/api";
import { friendlyMessage } from "@/lib/friendlyErrors";

/**
 * FIND A MEMBER · RECOVER THEIR PASSWORD (admin panel, owner's request).
 *
 * Passwords are stored as one-way scrypt hashes, so the old password cannot be
 * read back — by the owner or anyone else. What the owner CAN do from here is
 * the thing they actually need when a member is locked out: enter the email,
 * see exactly which account it is, and set a fresh password that works on the
 * very next sign-in. No email, no 6-digit code, no waiting.
 */
type AdminMemberRow = {
  userId: string;
  name: string | null;
  email: string | null;
  username: string | null;
  whatsappNumber: string | null;
  emailVerified: boolean;
  hasPasswordLogin: boolean;
  passwordEmail: string | null;
  plan: string;
  premiumGranted: boolean;
  isGuest: boolean;
  joinedAt: number;
  activeSessions: number;
};

// Readable alphabet: no 0/O, 1/l/I — the owner reads this down a phone line.
// (Named as an alphabet, not a credential, on purpose.)
const TEMP_ACCESS_ALPHABET =
  "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A memorable temporary password that already satisfies the server's rules. */
export function suggestPassword(length = 10): string {
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += TEMP_ACCESS_ALPHABET[bytes[i] % TEMP_ACCESS_ALPHABET.length];
  }
  // Guarantee a digit as well as a letter (mixed = easy to read out).
  // 2-9 only: "1" reads as "l" and "0" as "O" down a phone line.
  if (!/[0-9]/.test(out)) out = out.slice(0, -1) + String(2 + (bytes[0] % 8));
  return out;
}

function whatsappDigits(raw: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, "");
  if (digits.length < 9) return null;
  if (digits.startsWith("0")) return `254${digits.slice(1)}`;
  if (digits.startsWith("254")) return digits;
  if (digits.length === 9) return `254${digits}`;
  return digits;
}

export function AdminMemberRecoveryCard({
  adminPassword,
}: {
  adminPassword: string;
}) {
  const findMember = useMutation(api.adminAccounts.findMember);
  const resetPassword = useMutation(api.adminAccounts.resetMemberPassword);

  const [query, setQuery] = useState("");
  // The EXACT term that produced the card on screen. A reset must never use a
  // half-edited box, or the owner could set a password on a different person
  // than the one the details below are describing.
  const [armedQuery, setArmedQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const [member, setMember] = useState<AdminMemberRow | null>(null);
  const [error, setError] = useState("");
  const [password, setPassword] = useState(() => suggestPassword());
  const [saved, setSaved] = useState<{
    password: string;
    member: AdminMemberRow;
    signedOutDevices: number;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const search = async () => {
    const needle = query.trim();
    if (needle.length < 3) {
      setError("Type the email they signed up with (an @username or a WhatsApp number works too).");
      return;
    }
    setBusy(true);
    setError("");
    setSaved(null);
    setCopied(false);
    try {
      const found = (await findMember({
        adminPassword,
        query: needle,
      })) as AdminMemberRow | null;
      setMember(found);
      setSearched(true);
      setArmedQuery(found ? needle : "");
      if (found) {
        setPassword(suggestPassword());
      }
    } catch (err) {
      setError(friendlyMessage(err));
      setMember(null);
      setSearched(false);
    } finally {
      setBusy(false);
    }
  };

  const applyPassword = async () => {
    if (!member) return;
    setBusy(true);
    setError("");
    try {
      const result = (await resetPassword({
        adminPassword,
        // armedQuery, not the live input — the card describes THIS account.
        query: armedQuery,
        newPassword: password,
      })) as AdminMemberRow & { signedOutDevices: number };
      setMember(result);
      setSaved({
        password,
        member: result,
        signedOutDevices: result.signedOutDevices ?? 0,
      });
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const copyPassword = async () => {
    const value = saved?.password ?? password;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success("Password copied");
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error("Copy didn't work — select the password and copy it.");
    }
  };

  // The box was edited after the search: the card still describes the previous
  // person, so writing a password is held until they search again. A stale
  // target is exactly how the wrong member gets a new password.
  const searchMatchesCard = armedQuery !== "" && query.trim() === armedQuery;

  const waDigits = whatsappDigits(saved?.member.whatsappNumber ?? null);
  const waLink =
    saved && waDigits
      ? `https://wa.me/${waDigits}?text=${encodeURIComponent(
          `Hi ${(saved.member.name || "").split(" ")[0] || "there"}, your new Sumasales password is ${saved.password} — sign in with your email and change it once you're in.`,
        )}`
      : null;

  return (
    <div className="glass-card rounded-2xl p-6">
      <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
        <KeyRound className="h-5 w-5 text-emerald-600" />
        Find a member · recover their password
      </h3>
      <p className="text-xs text-muted-foreground mt-1 mb-4">
        Enter the email they signed up with. You'll see exactly which account it is — then you can
        set a new password for them. Passwords are stored as one-way hashes, so the old one can't be
        read back (not even here); setting a new one is the honest equivalent of "recovering" it.
      </p>

      <div className="flex flex-col sm:flex-row gap-2">
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setError("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void search();
          }}
          placeholder="member@email.com — or @username / 07xx xxx xxx"
          className="flex-1 glass-input rounded-xl px-4 py-3 text-sm"
          autoComplete="off"
        />
        <button
          onClick={() => void search()}
          disabled={busy || !query.trim()}
          className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-5 py-3 text-sm font-bold text-white shadow-lg disabled:opacity-60 inline-flex items-center justify-center gap-2"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Search
        </button>
      </div>

      {error && (
        <p className="mt-3 text-xs text-red-700 bg-red-500/10 rounded-xl px-3 py-2">{error}</p>
      )}

      {searched && !member && !error && (
        <p className="mt-3 text-xs text-amber-700 bg-amber-500/10 rounded-xl px-3 py-2">
          No Sumasales account uses “{query.trim()}”. Check the spelling — the email must be the one
          they signed up with.
        </p>
      )}

      {member && (
        <div className="mt-4 rounded-xl border border-white/40 bg-white/30 p-4">
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-foreground">
                {member.name || member.username || member.email || "Unnamed account"}
              </p>
              <p className="text-xs text-muted-foreground break-all">
                {member.email || "no email on file"}
                {member.username ? ` · @${member.username}` : ""}
                {member.whatsappNumber ? ` · ${member.whatsappNumber}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-black/5 text-muted-foreground">
                {member.plan.toUpperCase()}
                {member.premiumGranted ? " · granted" : ""}
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  member.emailVerified
                    ? "bg-emerald-500/15 text-emerald-700"
                    : "bg-amber-500/15 text-amber-700"
                }`}
              >
                {member.emailVerified ? "email confirmed" : "email not confirmed"}
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-black/5 text-muted-foreground">
                {member.activeSessions} active device{member.activeSessions === 1 ? "" : "s"}
              </span>
            </div>
          </div>

          <p className="mt-2 text-[11px] text-muted-foreground">
            Joined {new Date(member.joinedAt).toLocaleDateString()} ·{" "}
            {member.hasPasswordLogin
              ? `signs in with ${member.passwordEmail ?? "email"} + password`
              : "no email/password login on this account"}
          </p>

          {!member.hasPasswordLogin ? (
            <p className="mt-3 text-xs text-amber-700 bg-amber-500/10 rounded-xl px-3 py-2">
              {member.isGuest
                ? "This is a guest account — there is no password to recover. Ask them to create a normal account with their email."
                : "This account signs in another way (no email password), so there is nothing to reset here. Ask them to use “Forgot password?” on the sign-in page."}
            </p>
          ) : saved ? (
            <div className="mt-4 rounded-xl border border-emerald-300/60 bg-emerald-500/10 p-4">
              <p className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
                <Check className="h-4 w-4" /> New password set — it works right now
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="rounded-lg bg-white/80 px-3 py-2 text-sm font-mono font-bold tracking-wide text-foreground select-all">
                  {saved.password}
                </code>
                <button
                  onClick={() => void copyPassword()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/80 px-3 py-2 text-xs font-bold text-foreground hover:bg-white"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? "Copied" : "Copy"}
                </button>
                {waLink && (
                  <a
                    href={waLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                  >
                    <MessageCircle className="h-3.5 w-3.5" /> Send on WhatsApp
                  </a>
                )}
              </div>
              <p className="mt-2 text-[11px] text-emerald-800/80">
                {saved.signedOutDevices > 0
                  ? `Signed out of ${saved.signedOutDevices} device${saved.signedOutDevices === 1 ? "" : "s"}. `
                  : ""}
                This password is shown once — hand it over now. They can change it after signing in.
              </p>
            </div>
          ) : (
            <div className="mt-4">
              <p className="text-xs font-bold text-foreground mb-2 flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-emerald-600" /> Set a new password
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="flex-1 glass-input rounded-xl px-4 py-3 text-sm font-mono"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="New password (8+ characters, letters and numbers)"
                />
                <button
                  onClick={() => setPassword(suggestPassword())}
                  className="rounded-xl bg-white/70 px-3 py-3 text-xs font-bold text-foreground hover:bg-white inline-flex items-center justify-center gap-1.5"
                  title="Suggest another password"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> New suggestion
                </button>
                <button
                  onClick={() => void applyPassword()}
                  disabled={busy || !searchMatchesCard || password.length < 8}
                  className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-5 py-3 text-sm font-bold text-white shadow-lg disabled:opacity-60 inline-flex items-center justify-center gap-2"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Set password"}
                </button>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                This signs them out everywhere and the new password is active immediately. Nobody —
                including you — can see the old one.
              </p>
              {!searchMatchesCard && (
                <p className="mt-2 text-[11px] font-semibold text-amber-700">
                  The search box changed — press Search again so the password goes to the person you
                  mean.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
