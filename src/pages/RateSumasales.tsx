import { useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router";
import { api } from "../convex/_generated/api";
import { BrandMark } from "@/components/BrandMark";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { friendlyMessage } from "@/lib/friendlyErrors";
import { Lock, ArrowLeft, Sparkles, MessageCircle, CheckCircle2 } from "lucide-react";
import { whatsappSupportLink } from "@/components/GlobalWidgets";

/**
 * THE GROWTH METER — how Sumasales asks "how are we doing?".
 *
 * Why not stars: every competitor drops five yellow stars on a grey card and
 * wonders why nobody taps them. A distributor here rates by GROWING A PLANT
 * — five stages from Seed to Harvest — because that is exactly what the
 * product does for their business. The metaphor carries the scale, so the
 * scale is never boring.
 *
 * The honesty contract lives in appRatings.ts and is pinned by tests:
 *   • one rating per account, ever (score cast once, comment refinable)
 *   • unlock only after the account is 7 days old — no drive-by scores
 *   • the live meter below shows the REAL aggregate, or "first sprouts
 *     pending" — never a seeded number.
 */

const STAGES = [
  { score: 1, mood: "Seed", emoji: "🌰", color: "#a16207", blurb: "Just planted — not feeling it yet." },
  { score: 2, mood: "Sprout", emoji: "🌱", color: "#65a30d", blurb: "Something is growing, but slowly." },
  { score: 3, mood: "Sapling", emoji: "🌿", color: "#16a34a", blurb: "Solid growth. Doing its job." },
  { score: 4, mood: "Bloom", emoji: "🌸", color: "#059669", blurb: "My business can feel the difference." },
  { score: 5, mood: "Harvest", emoji: "🌳", color: "#047857", blurb: "This thing pays for itself." },
] as const;

export default function RateSumasales() {
  const navigate = useNavigate();
  const status = useQuery(api.appRatings.getMyRatingStatus);
  const summary = useQuery(api.appRatings.getPublicSummary);
  const submit = useMutation(api.appRatings.submitRating);

  const [selectedEdit, setSelectedEdit] = useState<number | null>(null);
  const [commentEdit, setCommentEdit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [doneCast, setDoneCast] = useState(false);

  // Already-rated accounts open straight on THEIR cast — derived from the
  // server rating during render (no effect re-syncing state after the first
  // paint): the server score wins the locked picker, a typed comment in
  // progress wins the textarea.
  const serverRating = status?.rated ? (status.rating ?? null) : null;
  const selected = serverRating ? serverRating.score : selectedEdit;
  const comment = commentEdit ?? serverRating?.comment ?? "";
  const done = doneCast || serverRating !== null;

  const stage = useMemo(
    () => STAGES.find((s) => s.score === selected) ?? null,
    [selected],
  );

  const cast = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await submit({
        score: selected,
        comment: comment.trim() || undefined,
        motive: "footer",
      });
      if (res.alreadyRated) {
        toast.success("Your Harvest note was updated — the score stays as you cast it.");
      } else {
        setDoneCast(true);
        toast.success("Cast! Your rating is in the soil. 🌱");
      }
    } catch (e) {
      toast.error(friendlyMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen gradient-mesh">
      {/* Top bar — same family as the legal pages */}
      <div className="px-4 sm:px-6 lg:px-8 py-4">
        <div className="mx-auto max-w-3xl">
          <div className="glass-strong rounded-2xl px-6 py-3 flex items-center justify-between">
            <button
              onClick={() => navigate("/")}
              className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              <ArrowLeft className="h-4 w-4" />
              Home
            </button>
            <div className="flex items-center gap-2">
              <BrandMark size="sm" />
              <span className="text-sm font-bold text-foreground hidden sm:block">
                Sumasales <span className="text-gradient">AI Assistant</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-2xl px-4 sm:px-6 lg:px-8 pb-20">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center mb-10 mt-6"
        >
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 mb-4">
            <Sparkles className="h-3 w-3" /> THE GROWTH METER — rate Sumasales
          </div>
          <h1 className="text-3xl sm:text-4xl font-black text-foreground mb-3">
            How much has your business{" "}
            <span className="text-gradient">grown?</span>
          </h1>
          <p className="text-muted-foreground leading-relaxed max-w-lg mx-auto">
            No stars here — you sell with nature, so rate with nature. Drag the
            slider to grow your plant from a seed to a full harvest. One cast
            per distributor, after your first week — every rating on this page
            is a real account.
          </p>
        </motion.div>

        {/* Signed-out state */}
        {status && !status.signedIn && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="glass-strong rounded-3xl p-10 text-center">
            <Lock className="h-10 w-10 text-emerald-600 mx-auto mb-4" />
            <h2 className="text-lg font-bold text-foreground mb-2">Ratings are for distributors</h2>
            <p className="text-sm text-muted-foreground mb-6">
              Only a real Sumasales account can cast a rating — that is the whole
              point. Sign in, and if your account is past its first week, the
              meter unlocks.
            </p>
            <Button
              onClick={() => navigate("/auth?mode=signin")}
              className="bg-gradient-to-r from-emerald-600 to-teal-700 text-white font-bold"
            >
              Sign in to rate
            </Button>
          </motion.div>
        )}

        {/* Eligibility gate */}
        {status?.signedIn && !status.eligible && !status.rated && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="glass-strong rounded-3xl p-10 text-center">
            <div className="text-5xl mb-4">🌱</div>
            <h2 className="text-lg font-bold text-foreground mb-2">
              Your meter unlocks in {status.daysUntilEligible} day{status.daysUntilEligible === 1 ? "" : "s"}
            </h2>
            <p className="text-sm text-muted-foreground mb-6 max-w-md mx-auto">
              Fresh accounts don't rate — that's the rule that keeps every
              rating here honest. Use Sumasales for your first week, watch it
              work, then come back and grow your plant. (It's the same 7 days
              as your free trial.)
            </p>
            <Button
              onClick={() => navigate("/chamber")}
              variant="outline"
              className="font-semibold"
            >
              Back to my dashboard
            </Button>
          </motion.div>
        )}

        {/* THE METER */}
        {status?.signedIn && (status.eligible || status.rated) && (
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="glass-strong rounded-3xl p-6 sm:p-10">
            {/* The plant stage */}
            <div className="text-center min-h-[190px] flex flex-col items-center justify-center">
              <AnimatePresence mode="wait">
                {stage ? (
                  <motion.div
                    key={stage.score}
                    initial={{ scale: 0.4, opacity: 0, rotate: -8 }}
                    animate={{ scale: 1, opacity: 1, rotate: 0 }}
                    exit={{ scale: 0.5, opacity: 0, rotate: 6 }}
                    transition={{ type: "spring", stiffness: 260, damping: 18 }}
                    className="flex flex-col items-center"
                  >
                    <div
                      className="text-[88px] leading-none drop-shadow-[0_12px_24px_rgba(4,120,87,0.35)]"
                      style={{ filter: `hue-rotate(${(stage.score - 3) * 6}deg)` }}
                    >
                      {stage.emoji}
                    </div>
                    <div className="mt-3 text-xl font-black text-foreground">
                      {stage.mood}
                    </div>
                    <div className="text-sm text-muted-foreground mt-1">{stage.blurb}</div>
                  </motion.div>
                ) : (
                  <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <div className="text-[72px] leading-none opacity-30 grayscale">🌰</div>
                    <div className="mt-3 text-sm text-muted-foreground">
                      Drag the handle — watch the business grow
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* The grow slider */}
            <div className="mt-8 px-2">
              <input
                type="range"
                min={1}
                max={5}
                step={1}
                value={selected ?? 3}
                disabled={done}
                onChange={(e) => setSelectedEdit(Number(e.target.value))}
                aria-label="Growth meter — 1 seed to 5 harvest"
                className="w-full accent-emerald-600 h-2 cursor-pointer disabled:opacity-50"
              />
              <div className="flex justify-between mt-2 px-0.5">
                {STAGES.map((s) => (
                  <button
                    key={s.score}
                    disabled={done}
                    onClick={() => setSelectedEdit(s.score)}
                    aria-label={`Rate ${s.score} — ${s.mood}`}
                    className={`text-xl transition-all ${
                      selected === s.score
                        ? "scale-125 drop-shadow-[0_4px_8px_rgba(4,120,87,0.4)]"
                        : "opacity-40 hover:opacity-80"
                    } disabled:cursor-default`}
                  >
                    {s.emoji}
                  </button>
                ))}
              </div>
            </div>

            {/* Comment + cast */}
            {!done ? (
              <>
                <div className="mt-8">
                  <Textarea
                    value={comment}
                    onChange={(e) => setCommentEdit(e.target.value)}
                    placeholder="Optional: tell us what's growing (or what's not). We read every note — the owner reads them himself."
                    rows={3}
                    maxLength={600}
                  />
                </div>
                <Button
                  onClick={cast}
                  disabled={!selected || busy}
                  className="w-full mt-4 h-12 bg-gradient-to-r from-emerald-600 to-teal-700 text-white font-bold text-base shadow-lg shadow-emerald-600/25"
                >
                  {busy ? "Planting…" : selected ? `Cast it — ${selected}/5 ${STAGES.find((s) => s.score === selected)?.mood}` : "Pick a stage first"}
                </Button>
                <p className="text-[11px] text-muted-foreground text-center mt-3">
                  One cast per account. The score is permanent; you can refine your note later.
                </p>
              </>
            ) : (
              <div className="mt-8 text-center">
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold text-sm">
                  <CheckCircle2 className="h-4 w-4" />
                  Your cast: {selected}/5 {stage?.mood}
                </div>
                <p className="text-sm text-muted-foreground mt-3">
                  Thank you — this is exactly how the meter stays real.
                </p>
                <div className="mt-4">
                  <Textarea
                    value={comment}
                    onChange={(e) => setCommentEdit(e.target.value)}
                    onBlur={cast}
                    placeholder="Add or refine your note?"
                    rows={2}
                    maxLength={600}
                  />
                </div>
              </div>
            )}
          </motion.div>
        )}

        {/* THE LIVE METER — real aggregate or honest emptiness */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="mt-8 glass-card rounded-3xl p-6"
        >
          <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-600" />
            The live meter — every rating, real accounts only
          </h3>
          {summary?.hasRatings ? (
            <div className="mt-4">
              <div className="flex items-baseline gap-3">
                <span className="text-4xl font-black text-foreground">
                  {summary.average ?? "—"}
                </span>
                <span className="text-sm text-muted-foreground">
                  from {summary.count} real distributor{summary.count === 1 ? "" : "s"}
                  {summary.average == null ? " · average shows once there are 3+" : ""}
                </span>
              </div>
              {summary.comments.length > 0 && (
                <div className="mt-4 space-y-3">
                  {summary.comments.map((c, i) => (
                    <div key={i} className="rounded-2xl bg-white/40 dark:bg-black/20 p-3">
                      <div className="text-sm text-foreground">
                        {STAGES.find((s) => s.mood === c.mood)?.emoji}{" "}
                        {STAGES.find((s) => s.mood === c.mood)?.mood}
                      </div>
                      <p className="text-sm text-muted-foreground mt-1">&ldquo;{c.comment}&rdquo;</p>
                      <div className="text-[11px] text-muted-foreground mt-1">{c.month}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground mt-3">
              First sprouts pending — Sumasales just launched ratings, and the
              meter fills as real distributors cast theirs. Nothing here is
              seeded or invented; when it shows a number, it's earned. 🌱
            </p>
          )}
        </motion.div>

        {/* Support */}
        <div className="text-center mt-8">
          <a
            href={whatsappSupportLink("Hi! About the Growth Meter ratings…")}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-emerald-600 transition-colors"
          >
            <MessageCircle className="h-4 w-4" />
            Something on your mind? Message us instead.
          </a>
        </div>
      </div>
    </div>
  );
}
