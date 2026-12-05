import { useQuery } from "convex/react";
import { useNavigate } from "react-router";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Eye,
  Heart,
  MessageCircle,
  PlayCircle,
  Users,
} from "lucide-react";
import { api } from "../../convex/_generated/api";

function fmt(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString("en-KE");
}

/**
 * THE TRIAL-END MESSAGE, IN THE PRODUCT.
 *
 * The same report the WhatsApp lane sends, read live from the same builder.
 * A distributor who never opened WhatsApp (or never gave a number) still sees
 * exactly what their seven days produced and one button that pays.
 *
 * Deliberately NOT dismissible: this is the sales moment the whole trial was
 * built for, and it disappears by itself the moment they subscribe.
 */
export function TrialEndNotice() {
  const report = useQuery(api.subscriptions.getMyTrialEndReport);
  const navigate = useNavigate();

  if (!report) return null;

  const { stats, prices } = report;
  const endedOn = new Date(report.trialEndedAt).toLocaleDateString("en-KE", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  // Measured facts only. Views/likes/clicks are shown when the platform
  // insights sync has actually written them — a stored 0 means "not measured",
  // and this card must never present that as "nobody looked".
  const tiles = [
    { icon: PlayCircle, label: "Posts published", value: fmt(stats.posts) },
    ...(stats.views > 0
      ? [{ icon: Eye, label: "Views", value: fmt(stats.views) }]
      : []),
    ...(stats.engagement > 0
      ? [{ icon: Heart, label: "Likes & comments", value: fmt(stats.engagement) }]
      : []),
    ...(stats.whatsappClicks > 0
      ? [{ icon: MessageCircle, label: "WhatsApp taps", value: fmt(stats.whatsappClicks) }]
      : []),
    { icon: Users, label: "Customer conversations", value: fmt(stats.leads) },
  ];

  return (
    <motion.section
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass-card rounded-2xl border border-amber-300/50 p-4 sm:p-6 mb-6"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-amber-500/15 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-amber-700">
          Trial ended
        </span>
        <span className="text-xs text-muted-foreground">{endedOn}</span>
      </div>

      <h2 className="mt-3 text-lg sm:text-xl font-bold tracking-tight text-foreground">
        Your 7-day trial is over — this is what it produced
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{report.headline}</p>

      <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-xl bg-white/45 px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <tile.icon className="h-3.5 w-3.5" />
              <span className="text-[10px] font-medium uppercase tracking-wide">
                {tile.label}
              </span>
            </div>
            <p className="mt-1 text-lg font-bold text-foreground">{tile.value}</p>
          </div>
        ))}
      </div>

      {stats.platforms.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          Posted on {stats.platforms.join(" + ")}
          {stats.bestPost && stats.bestPost.views > 0
            ? ` • best post: ${fmt(stats.bestPost.views)} views on ${stats.bestPost.platform}`
            : ""}
        </p>
      )}

      <div className="mt-5 flex flex-col sm:flex-row sm:items-center gap-3">
        <button
          onClick={() => navigate("/chamber")}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-5 py-3 text-sm font-bold text-white transition-all hover:brightness-110 cursor-pointer"
        >
          Pay now in the Magic Chamber — KES {fmt(prices.basic)}/month
          <ArrowRight className="h-4 w-4" />
        </button>
        <p className="text-xs text-muted-foreground sm:max-w-xs">
          M-Pesa. Your plan starts the moment payment is confirmed. Premium is
          KES {fmt(prices.premium)}/month.
        </p>
      </div>

      <p className="mt-4 text-xs text-muted-foreground">
        Until then you are on the Free plan: 1 photo per day on Facebook only — the
        video reels, automatic comment replies and weekly reports have stopped.
      </p>
    </motion.section>
  );
}
