import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import {
  ArrowRight,
  CheckCircle2,
  Crown,
  Globe,
  Loader2,
  Lock,
  MessageCircle,
  Share2,
  User,
  XCircle,
} from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery, useAction } from "convex/react";
import { api } from "../convex/_generated/api";
import { AnimatePresence, motion } from "framer-motion";
import { describeError } from "@/lib/friendlyErrors";
import {
  clearProfileDraft,
  loadProfileDraft,
  saveProfileDraft,
} from "@/lib/registrationResume";

/** Countries with dedicated trend buckets in the trend engine. */
const COUNTRY_OPTIONS = [
  "Kenya",
  "Uganda",
  "Tanzania",
  "Nigeria",
  "Ghana",
  "Rwanda",
  "South Africa",
] as const;

/**
 * Profile setup — the guided step after sign-in (visited from the dashboard
 * banner, never forced during auth). Sets username (store link) + WhatsApp
 * number, then points the user at social connections for auto-posting and
 * auto-replies.
 */
export default function ProfileSetup() {
  const { user } = useAuth();
  // RESUME RULE: unsaved profile work (username, WhatsApp, the optional
  // fields) is being typed precisely while the live WhatsApp check gives a
  // person time to get pulled away — but a browser killed by a phone task-
  // switch erases component memory. A keyed remount (below) restores the
  // draft the moment the signed-in user resolves.
  return <ProfileSetupBody key={user?._id ?? "pending"} userId={user?._id} />;
}

function ProfileSetupBody({ userId }: { userId: string | undefined }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const saveProfile = useMutation(api.users.saveProfile);

  // Extra profile info lives in the `profiles` table, linked to the
  // authenticated user's ID. Row-level security: the server resolves the
  // caller from the session, so a user can only ever read/write their own row.
  const myProfile = useQuery(api.profiles.getMyProfile);
  const upsertMyProfile = useMutation(api.profiles.upsertMyProfile);

  // PREMIUM ACCESS status only. The owner grants it from the admin panel by
  // entering this account's email; there is no code to type anywhere.
  const membership = useQuery(api.innerCircle.getMyMembership);
  // RESUME RULE (Part 1): the draft of unconfirmed work for THIS user.
  // draftVersion bumps after a successful save so the restore stops
  // shadowing values that are now safely on the server.
  const [draftVersion, setDraftVersion] = useState(0);
  const profileDraft = useMemo(
    () => loadProfileDraft(userId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, draftVersion],
  );

  // Edits live apart from the values they override: until the user types,
  // the form shows whatever has loaded — the restored draft, then the auth
  // user / profile row. Derived during render, so there is no post-render
  // prefill effect to race it.
  //
  // RESUME RULE (Part 2): draft values sit between the edits and the server
  // values, so a returnee sees exactly what they had typed before the
  // browser was killed. A draft only ever shadows a field it actually
  // holds, and a successful save clears it (the server row takes over).
  const [usernameEdit, setUsernameEdit] = useState<string | null>(null);
  const username =
    usernameEdit ?? (profileDraft?.username || user?.username) ?? "";
  const [whatsappEdit, setWhatsappEdit] = useState<string | null>(null);
  const whatsappNumber =
    whatsappEdit ?? (profileDraft?.whatsappNumber || user?.whatsappNumber) ?? "";
  const [displayNameEdit, setDisplayNameEdit] = useState<string | null>(null);
  const displayName =
    displayNameEdit ??
    (profileDraft?.displayName || myProfile?.displayName) ??
    "";
  const [businessNameEdit, setBusinessNameEdit] = useState<string | null>(null);
  const businessName =
    businessNameEdit ??
    (profileDraft?.businessName || myProfile?.businessName) ??
    "";

  // ── LIVE WHATSAPP CHECK (the "glassy validity check" reel) ──
  // Debounced 600ms after the LAST keystroke: the number is queried against
  // WhatsApp itself through the bridge. Result states:
  //   idle → too short to check  ·  checking → spinner in the field
  //   valid → green ✓ On WhatsApp (VERIFIED, not just regex-shaped)
  //   invalid → amber ✕ no WhatsApp account (typo / wrong country)
  //   unavailable → neutral "can't check right now" — never blocks saving.
  const validateNumber = useAction(api.waRouter.validateWhatsAppNumber);
  type WaStatus = "idle" | "checking" | "valid" | "invalid" | "unavailable";
  // Verdict state: the last check, keyed to the exact number it ran for —
  // anything else (a newer keystroke, or none yet) renders as "checking".
  const [waVerdict, setWaVerdict] = useState<{
    phone: string;
    status: WaStatus;
    reason: string;
  } | null>(null);
  // Shape gate is pure — computed during render, so it can never race a
  // stale closure of the digits being typed.
  const waShaped = /^(?:\+?254|0)[17]\d{8}$/.test(
    whatsappNumber.replace(/[^0-9+]/g, ""),
  );
  const waCurrent = waVerdict && waVerdict.phone === whatsappNumber ? waVerdict : null;
  const waStatus: WaStatus = !waShaped ? "idle" : waCurrent ? waCurrent.status : "checking";
  const waReason = waCurrent ? waCurrent.reason : "";

  // Debounced 600ms after the LAST keystroke: the number is queried against
  // WhatsApp itself through the bridge. The verdict only ever lands inside
  // the async timer callback — the effect body itself never sets state.
  useEffect(() => {
    if (!waShaped) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const result = await validateNumber({ phone: whatsappNumber });
        if (cancelled) return;
        const status: WaStatus =
          result.status === "valid" || result.status === "invalid"
            ? result.status
            : "unavailable";
        setWaVerdict({ phone: whatsappNumber, status, reason: result.reason ?? "" });
      } catch {
        if (!cancelled) {
          setWaVerdict({
            phone: whatsappNumber,
            status: "unavailable",
            reason: "Could not reach WhatsApp check",
          });
        }
      }
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [whatsappNumber, waShaped, validateNumber]);
  // City/country follow the same rule as the fields above: the edit lives
  // apart from the value it overrides, so the form re-displays exactly what
  // the server saved the moment the row loads. (Both branches used to return
  // the same stored value, which quietly made these two inputs read-only.)
  const [cityEdit, setCityEdit] = useState<string | null>(null);
  const city = cityEdit ?? (profileDraft?.city || myProfile?.city) ?? "";
  const [countryEdit, setCountryEdit] = useState<string | null>(null);
  const country = countryEdit ?? (profileDraft?.country || myProfile?.country) ?? "";
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // RESUME RULE (Part 3): mirror the form into the draft while there is any
  // unsaved typing this visit. Once typed, even the fields the person left
  // untouched come along, so the restore is a complete picture of what was
  // on the screen. Effects only write storage — they never setState.
  const typedThisVisit =
    usernameEdit !== null ||
    whatsappEdit !== null ||
    displayNameEdit !== null ||
    businessNameEdit !== null ||
    cityEdit !== null ||
    countryEdit !== null;
  useEffect(() => {
    if (!userId || !typedThisVisit) return;
    saveProfileDraft(userId, {
      username: username.trim(),
      whatsappNumber: whatsappNumber.trim(),
      displayName: displayName.trim(),
      businessName: businessName.trim(),
      city: city.trim(),
      country: country.trim(),
    });
  }, [
    userId,
    typedThisVisit,
    username,
    whatsappNumber,
    displayName,
    businessName,
    city,
    country,
  ]);

  const usernameSlug = username.toLowerCase().trim().replace(/[^a-z0-9_-]/g, "");
  const usernameQuery = useQuery(
    api.users.checkUsernameAvailable,
    usernameSlug.length >= 3 ? { username: usernameSlug } : "skip",
  );
  const usernameAvailable =
    usernameSlug.length >= 3 ? (usernameQuery?.available ?? null) : null;


  const hasProfile = Boolean(user?.username && user?.whatsappNumber);
  const isFormValid =
    usernameSlug.length >= 3 &&
    /^(?:\+?254|0)[17]\d{8}$/.test(whatsappNumber.replace(/[^0-9+]/g, ""));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);
    try {
      await saveProfile({ username: usernameSlug, whatsappNumber });
      // Extra profile info → profiles table (own row only; server enforces
      // ownership from the session). A failure here never blocks the core
      // username/WhatsApp save — the customer-facing setup stays intact.
      let extrasSaved = true;
      try {
        await upsertMyProfile({
          displayName: displayName || undefined,
          businessName: businessName || undefined,
          city: city || undefined,
          country: country || undefined,
        });
      } catch {
        extrasSaved = false;
        console.warn("Extra profile info could not be saved right now.");
      }
      setSaved(true);
      // Drop the local edit overrides ONLY for what actually persisted: the
      // form then re-derives from the saved rows, so My Profile always shows
      // the stored values — never a stale draft, never fields that look
      // unsaved. A failed profile-table write keeps the typed values on
      // screen instead of silently discarding them. The resume draft is
      // cleared too — its work is on the server now.
      clearProfileDraft();
      setDraftVersion((v) => v + 1);
      setUsernameEdit(null);
      setWhatsappEdit(null);
      if (extrasSaved) {
        setDisplayNameEdit(null);
        setBusinessNameEdit(null);
        setCityEdit(null);
        setCountryEdit(null);
      }
      // Brief success moment, then reveal the social-connection guidance.
      setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      const msg = describeError(err).message;
      if (msg.includes("already taken") || msg.includes("already in use")) {
        setError("That username is already taken. Please choose a different one.");
      } else if (msg.includes("at least 3 characters")) {
        setError("Username must be at least 3 characters long.");
      } else if (msg.includes("Kenyan WhatsApp")) {
        setError("Enter a valid Kenyan WhatsApp number (e.g. +254712345678 or 0712345678).");
      } else {
        setError(msg || "Failed to save your profile. Please try again.");
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="min-h-screen gradient-mesh flex flex-col">
      {/* Nav */}
      <div className="px-4 sm:px-6 lg:px-8 py-4">
        <div className="mx-auto max-w-7xl">
          <div className="glass-strong rounded-2xl px-6 py-3 flex items-center justify-between">
            <div
              className="flex items-center gap-2 sm:gap-3 cursor-pointer min-w-0"
              onClick={() => navigate("/dashboard")}
            >
              <BrandMark size="md" />
              <span className="text-base sm:text-lg font-bold tracking-tight text-foreground truncate">
                Sumasales <span className="text-gradient font-semibold">AI Assistant</span>
              </span>
            </div>
            <Button
              variant="ghost"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => navigate("/dashboard")}
            >
              Back to Dashboard
            </Button>
          </div>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-md">
          {/* Header */}
          <div className="text-center mb-6">
            <div className="flex justify-center mb-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 shadow-xl shadow-emerald-500/25">
                <User className="h-7 w-7 text-white" />
              </div>
            </div>
            <h1 className="text-2xl font-bold text-foreground">Set up your profile</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Your Sumasales account becomes ready for auto-posting and auto-replies once
              your store details are set.
            </p>
          </div>

          <div className="glass-strong rounded-3xl p-8 sm:p-10">
            {/* Step 1 — profile credentials */}
            <form onSubmit={handleSave} className="space-y-4">
              {/* Username (store link) */}
              <div className="relative">
                <span className="absolute left-3.5 top-3 text-muted-foreground text-sm font-medium">
                  /
                </span>
                <Input
                  name="username"
                  placeholder="Choose a username (e.g. john-doe)"
                  type="text"
                  autoComplete="username"
                  className="glass-input pl-8 h-12 rounded-xl border-white/50"
                  value={username}
                  onChange={(e) =>
                    setUsernameEdit(
                      e.target.value.toLowerCase().trim().replace(/[^a-z0-9_-]/g, ""),
                    )
                  }
                  disabled={isSaving}
                  required
                  minLength={3}
                  pattern="[a-z0-9_-]+"
                  title="Only lowercase letters, numbers, hyphens and underscores"
                />
                <div className="absolute right-3 top-3">
                  {usernameSlug.length >= 3 &&
                    (usernameQuery === undefined ? (
                      <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                    ) : usernameAvailable === true ? (
                      <span className="text-xs text-emerald-600 font-medium">✓ Available</span>
                    ) : usernameAvailable === false ? (
                      <span className="text-xs text-red-500 font-medium">✗ Taken</span>
                    ) : null)}
                </div>
              </div>
              {username && username.length >= 3 && (
                <p className="text-xs text-muted-foreground -mt-2">
                  Your store link:{" "}
                  <span className="font-medium text-emerald-600">
                    sumasales.co.ke/store/{usernameSlug}
                  </span>
                </p>
              )}

              {/* WhatsApp number — live-validated against WhatsApp itself */}
              <div className="relative">
                <MessageCircle
                  className={
                    "absolute left-3.5 top-3 h-4 w-4 transition-colors " +
                    (waStatus === "valid"
                      ? "text-emerald-500"
                      : waStatus === "invalid"
                        ? "text-amber-500"
                        : "text-muted-foreground")
                  }
                />
                <Input
                  name="whatsapp"
                  placeholder="WhatsApp number (e.g. +254712345678)"
                  type="tel"
                  autoComplete="tel"
                  className={
                    "glass-input pl-10 h-12 rounded-xl border-white/50 transition-all duration-300 pr-11 " +
                    (waStatus === "valid"
                      ? "border-emerald-400/60 ring-2 ring-emerald-400/25 shadow-[0_0_18px_rgba(52,211,153,0.25)] "
                      : waStatus === "invalid"
                        ? "border-amber-400/60 ring-2 ring-amber-400/25 "
                        : "")
                  }
                  value={whatsappNumber}
                  onChange={(e) => setWhatsappEdit(e.target.value)}
                  disabled={isSaving}
                  required
                />
                <div className="absolute right-3 top-3 h-6 w-6 flex items-center justify-center">
                  <AnimatePresence mode="wait">
                    {waStatus === "checking" && (
                      <motion.div
                        key="checking"
                        initial={{ opacity: 0, scale: 0.7 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.7 }}
                        transition={{ duration: 0.15 }}
                      >
                        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                      </motion.div>
                    )}
                    {waStatus === "valid" && (
                      <motion.div
                        key="valid"
                        initial={{ opacity: 0, scale: 0.5 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.7 }}
                        transition={{ type: "spring", stiffness: 400, damping: 18 }}
                      >
                        <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                      </motion.div>
                    )}
                    {waStatus === "invalid" && (
                      <motion.div
                        key="invalid"
                        initial={{ opacity: 0, scale: 0.5 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.7 }}
                        transition={{ type: "spring", stiffness: 400, damping: 18 }}
                      >
                        <XCircle className="h-5 w-5 text-amber-500" />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
              <div className="-mt-2 space-y-1">
                <p className="text-xs text-muted-foreground">
                  Customers will order products through this WhatsApp number
                </p>
                <AnimatePresence mode="wait">
                  {waStatus === "valid" && (
                    <motion.p
                      key="v"
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="text-xs font-medium text-emerald-600"
                    >
                      ✓ {waReason} — orders will reach you
                    </motion.p>
                  )}
                  {waStatus === "invalid" && (
                    <motion.p
                      key="i"
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="text-xs font-medium text-amber-600"
                    >
                      ✕ {waReason} — double-check the digits
                    </motion.p>
                  )}
                  {waStatus === "unavailable" && (
                    <motion.p
                      key="u"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="text-xs text-muted-foreground"
                    >
                      Can't check WhatsApp right now — you can still save
                    </motion.p>
                  )}
                </AnimatePresence>
              </div>

              {/* Extra profile info — stored in the profiles table */}
              <p className="pt-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                More about you (optional)
              </p>
              <Input
                name="displayName"
                placeholder="Preferred name (e.g. Jane)"
                type="text"
                autoComplete="nickname"
                className="glass-input h-12 rounded-xl border-white/50"
                value={displayName}
                onChange={(e) => setDisplayNameEdit(e.target.value)}
                disabled={isSaving}
                maxLength={60}
              />
              <Input
                name="businessName"
                placeholder="Business name (e.g. Jane's Health Shop)"
                type="text"
                autoComplete="organization"
                className="glass-input h-12 rounded-xl border-white/50"
                value={businessName}
                onChange={(e) => setBusinessNameEdit(e.target.value)}
                disabled={isSaving}
                maxLength={80}
              />
              <Input
                name="city"
                placeholder="City / town (e.g. Nairobi)"
                type="text"
                autoComplete="address-level2"
                className="glass-input h-12 rounded-xl border-white/50"
                value={city}
                onChange={(e) => setCityEdit(e.target.value)}
                disabled={isSaving}
                maxLength={60}
              />
              <div className="relative">
                <Globe
                  className="absolute left-3.5 top-3 h-4 w-4 text-muted-foreground"
                />
                <select
                  name="country"
                  aria-label="Country"
                  autoComplete="country-name"
                  className={
                    "glass-input h-12 rounded-xl border-white/50 pl-10 pr-8 text-sm appearance-none w-full " +
                    (country ? "text-foreground" : "text-muted-foreground")
                  }
                  value={country}
                  onChange={(e) => setCountryEdit(e.target.value)}
                  disabled={isSaving}
                >
                  <option value="" disabled>
                    Country (feeds your local hashtags)
                  </option>
                  {COUNTRY_OPTIONS.map((c) => (
                    <option key={c} value={c} className="text-foreground">
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <p className="-mt-2 text-xs text-muted-foreground">
                Your city & country become location hashtags (e.g. #Nairobi) so nearby buyers
                find your posts — and you get trends from your own market first.
              </p>
              {whatsappNumber &&
                !whatsappNumber.replace(/[^0-9+]/g, "").match(/^(?:\+?254|0)[17]\d{8}$/) ? (
                <p className="text-xs text-amber-600 bg-amber-50 rounded-xl px-4 py-2">
                  Enter a valid Kenyan number (07xx / 01xx, or +2547xx / +2541xx)
                </p>
              ) : null}

              {error && (
                <p className="text-sm text-red-500 bg-red-50 rounded-xl px-4 py-2">{error}</p>
              )}
              {saved && (
                <p className="text-sm text-emerald-600 bg-emerald-50 rounded-xl px-4 py-2 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4" /> Profile saved!
                </p>
              )}

              <Button
                type="submit"
                className="w-full h-12 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-semibold shadow-lg shadow-emerald-500/25 hover:shadow-emerald-500/40 transition-all duration-300"
                disabled={isSaving || !isFormValid}
              >
                {isSaving ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : hasProfile ? (
                  <>
                    Update Profile
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </>
                ) : (
                  <>
                    Save Profile
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </>
                )}
              </Button>
            </form>

            {/* PREMIUM ACCESS: granted by the owner from the admin panel by
                entering this account's email. There is no code to type here —
                no system generates codes any more. */}
            {membership?.active && (
              <div className="mt-6 flex items-start gap-3 rounded-2xl border border-amber-300/50 bg-amber-500/5 px-4 py-3">
                <Crown className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div>
                  <p className="text-sm font-semibold text-foreground">Premium access active</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Granted by Sumasales for this account — TikTok, stories and the
                    full daily schedule are unlocked. Nothing to enter here.
                  </p>
                </div>
              </div>
            )}

            {/* Step 2 — social connections guidance */}
            <div className="relative my-8">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t border-white/30" />
              </div>
              <div className="relative flex justify-center">
                <span className="glass-card px-3 text-xs uppercase text-muted-foreground rounded-full">
                  Next step
                </span>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 shadow-lg shadow-emerald-500/20">
                  <Share2 className="h-4 w-4 text-white" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-foreground">
                    Connect your social accounts
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Link Facebook, Instagram or TikTok so your AI agent auto-posts products
                    and auto-replies to customers 24/7 — guiding buyers to your WhatsApp.
                  </p>
                </div>
              </div>

              <Button
                type="button"
                onClick={() => navigate("/connect-social")}
                className="w-full h-12 rounded-xl glass-card border border-white/40 text-foreground font-medium hover:bg-white/60 transition-all duration-300"
                variant="outline"
              >
                <Globe className="mr-2 h-4 w-4" />
                Connect Social Accounts
              </Button>
              <p className="text-xs text-center text-muted-foreground">
                You can also do this anytime from your dashboard.
              </p>
            </div>

            {/* Lock hint — the store stays protected until WhatsApp is set */}
            {!hasProfile && (
              <p className="mt-6 text-xs text-center text-muted-foreground flex items-center justify-center gap-1.5">
                <Lock className="h-3 w-3" />
                Your store link activates once your WhatsApp number is saved.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
