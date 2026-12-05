import { useState, useEffect, useCallback } from "react";
import { useQuery, useMutation, useAction } from "convex/react";
import { api } from "../convex/_generated/api";
import { toast } from "sonner";
import { motion } from "framer-motion";
import { friendlyMessage } from "@/lib/friendlyErrors";
import { useAutoStartTrial } from "@/hooks/useAutoStartTrial";
import {
  Facebook,
  Instagram,
  CheckCircle,
  ArrowRight,
  Loader2,
  Globe,
  Music,
  MessageCircle,
  Send,
  Bot,
  Sparkles,
  TrendingUp,
  Shield,
  Clock,
  Heart,
  BellRing,
  Crown,
  X,
  Copy,
  Link2,
} from "lucide-react";

type Platform = "facebook" | "instagram" | "tiktok";
type ZernioPlatform = "instagram" | "facebook" | "tiktok";

const platformInfo: Record<
  Platform,
  { name: string; icon: typeof Facebook; color: string; benefits: string[] }
> = {
  facebook: {
    name: "Facebook",
    icon: Facebook,
    color: "from-blue-500 to-blue-600",
    benefits: [
      "Auto-reply to every comment instantly",
      "AI-sweet-talks curious customers",
      "Directs buyers to your WhatsApp",
      "Runs targeted ad campaigns",
      "Posts product showcases daily",
    ],
  },
  instagram: {
    name: "Instagram",
    icon: Instagram,
    color: "from-pink-500 to-purple-600",
    benefits: [
      "Auto-replies to DMs and comments",
      "AI creates engaging captions",
      "Smart hashtag rotation for reach",
      "Turns followers into WhatsApp leads",
      "Daily product stories & reels",
    ],
  },
  tiktok: {
    name: "TikTok",
    icon: Music,
    color: "from-gray-800 to-gray-900",
    benefits: [
      "Auto-posts trending product content",
      "AI writes viral captions",
      "Reaches younger health-conscious audiences",
      "Converts views to WhatsApp chats",
      "Smart hashtag optimization",
    ],
  },
};

const globalBenefits = [
  { icon: Bot, label: "AI Agent is Live", description: "Your personal AI agent monitors all connected accounts 24/7" },
  { icon: MessageCircle, label: "Instant Auto-Replies", description: "Every comment and DM gets a personalized AI response" },
  { icon: Send, label: "WhatsApp Closing", description: "Curious customers are sweet-talked directly to your WhatsApp" },
  { icon: TrendingUp, label: "Smart Analytics", description: "Weekly reports show what's working and what to improve" },
  { icon: Shield, label: "Brand Protection", description: "AI never makes medical claims — stays professional and positive" },
  { icon: Clock, label: "24/7 Coverage", description: "Your agent never sleeps — replies come in even at 3 AM" },
];

/** One tickable account row, shared by both connect cards. */
function AccountOptionRow({
  account: a,
  selected,
  onToggle,
}: {
  account: { zernioAccountId: string; platform: ZernioPlatform; username: string; displayName: string | null; connected: boolean };
  selected: boolean;
  onToggle: (id: string) => void;
}) {
  return (
    <button
      onClick={() => onToggle(a.zernioAccountId)}
      className={`w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-all cursor-pointer ${
        selected ? "border-emerald-400/60 bg-emerald-500/5" : "border-border hover:border-pink-400/40"
      }`}
    >
      <div
        className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
          selected ? "bg-emerald-500" : "border border-border"
        }`}
      >
        {selected && <CheckCircle className="h-4 w-4 text-white" />}
      </div>
      {a.platform === "facebook" ? (
        <Facebook className="h-4 w-4 text-blue-600 shrink-0" />
      ) : a.platform === "tiktok" ? (
        <Music className="h-4 w-4 text-foreground shrink-0" />
      ) : (
        <Instagram className="h-4 w-4 text-pink-500 shrink-0" />
      )}
      <div className="flex-1 min-w-0">
        <p className="text-xs font-bold text-foreground">@{a.username}</p>
        {a.displayName && <p className="text-[11px] text-muted-foreground">{a.displayName}</p>}
      </div>
      <span
        className={`text-[10px] px-2 py-0.5 rounded-full font-medium shrink-0 ${
          a.platform === "facebook"
            ? "bg-blue-500/10 text-blue-700"
            : a.platform === "tiktok"
              ? "bg-foreground/10 text-foreground"
              : "bg-pink-500/10 text-pink-700"
        }`}
      >
        {a.platform === "facebook" ? "Facebook page" : a.platform === "tiktok" ? "TikTok" : "Instagram"}
      </span>
      {a.connected && (
        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 font-medium shrink-0">
          connected
        </span>
      )}
    </button>
  );
}

export function SocialConnectionsPage({ onComplete }: { onComplete: () => void }) {
  const currentPlan = useQuery(api.subscriptions.getCurrentPlan);
  // TikTok is a PREMIUM feature (owner's rule): only an active, PAID premium
  // subscription may connect or run TikTok. Trial and basic don't count —
  // same single source of truth the online store uses.
  // INNER CIRCLE (owner's rule): members get premium by default — TikTok and
  // every other premium feature are simply open for them.
  const isPremiumActive = !!(
    (currentPlan?.isSubscriptionActive &&
      currentPlan?.originalPlan === "premium") ||
    currentPlan?.innerCircleActive
  );
  const connectionStatus = useQuery(api.socialConnections.getConnectionStatus);
  // TRIAL STARTS HERE-ISH (owner's rule): when products are already chosen,
  // connecting the first social account completes onboarding — the 7-day
  // trial starts right away instead of waiting for the dashboard. The hook
  // itself refuses unless products ARE chosen, so the earlier order still
  // works (it then starts on /select-products).
  useAutoStartTrial();
  const syncStoreCampaigns = useMutation(api.storeAI.requestSync);

  // ─── TWO-KEY Zernio connect: main (IG+FB) + extra (TikTok) ───
  const zernioConnection = useQuery(api.zernioConnect.getMyZernioConnection);
  const zernioStart = useAction(api.zernioConnect.startConnect);
  const zernioConnectAccounts = useAction(api.zernioConnect.connectAccounts);
  const tiktokQuota = useQuery(api.zernioConnect.getTiktokQuota);
  const [zernioSlot, setZernioSlot] = useState<"main" | "extra">("main");
  const [zernioKey, setZernioKey] = useState("");
  const [zernioStep, setZernioStep] = useState<"idle" | "key" | "accounts">("idle");
  const [zernioAccountOptions, setZernioAccountOptions] = useState<
    { zernioAccountId: string; platform: ZernioPlatform; username: string; displayName: string | null; connected: boolean }[]
  >([]);
  const [zernioConnectionId, setZernioConnectionId] = useState<string | null>(null);
  const [zernioSelected, setZernioSelected] = useState<Set<string>>(new Set());
  const [zernioBusy, setZernioBusy] = useState(false);
  // THE STABLE WHATSAPP ADDRESS (bio link): one URL per distributor that
  // always opens THEIR chat — the link TikTok's bio can hold, since a caption
  // URL is not tappable there.
  const currentUser = useQuery(api.users.currentUser);
  const bioLink = currentUser?.username
    ? `${window.location.origin}/wa/${currentUser.username}`
    : `${window.location.origin}/wa/<your-handle>`;

  /** Close the open key panel and wipe the shared draft state. */
  const cancelZernio = () => {
    setZernioStep("idle");
    setZernioKey("");
    setZernioAccountOptions([]);
    setZernioSelected(new Set());
  };

  const handleZernioStart = async () => {
    if (!zernioKey.trim()) {
          toast.error(zernioSlot === "extra" ? "Paste your TikTok connection key first." : "Paste your connection key first.");
      return;
    }
    setZernioBusy(true);
    try {
      const result = await zernioStart({ apiKey: zernioKey.trim(), slot: zernioSlot });
      setZernioConnectionId(result.connectionId);
      setZernioAccountOptions(result.accounts);
      // Pre-tick already-connected rows for this slot.
      setZernioSelected(new Set(result.accounts.filter((a) => a.connected).map((a) => a.zernioAccountId)));
      setZernioStep("accounts");
      const igCount = result.accounts.filter((a) => a.platform === "instagram").length;
      const fbCount = result.accounts.filter((a) => a.platform === "facebook").length;
      const ttCount = result.accounts.filter((a) => a.platform === "tiktok").length;
      toast.success(
        zernioSlot === "extra"
          ? `Found ${ttCount} TikTok account${ttCount === 1 ? "" : "s"} on your second key!`
          : `Found ${igCount} Instagram + ${fbCount} Facebook account${result.accounts.length === 1 ? "" : "s"}!`,
      );
    } catch (err) {
      toast.error(friendlyMessage(err));
    } finally {
      setZernioBusy(false);
    }
  };

  const handleZernioFinish = async () => {
    if (!zernioConnectionId) return;
    setZernioBusy(true);
    try {
      const result = await zernioConnectAccounts({
        connectionId: zernioConnectionId as any,
        zernioAccountIds: Array.from(zernioSelected),
      });
      toast.success(
        zernioSlot === "extra"
          ? "TikTok connected — your AI posts videos here once you're on Premium (3×/day). 🎉"
          : `${result.connected} account${result.connected === 1 ? "" : "s"} connected — auto-replies are live! 🎉`,
      );
      setZernioStep("idle");
      setZernioKey("");
      // Walk straight into the success screen: we KNOW which platforms were
      // just connected from the ticked accounts, no waiting on the query.
      setNewlyConnected(
        [...new Set(
          zernioAccountOptions
            .filter((a) => zernioSelected.has(a.zernioAccountId))
            .map((a) => a.platform as Platform),
        )],
      );
      setShowSuccess(true);
      try {
        await syncStoreCampaigns({});
      } catch {
        // non-fatal
      }
    } catch (err) {
      toast.error(friendlyMessage(err));
    } finally {
      setZernioBusy(false);
    }
  };

  const [showSuccess, setShowSuccess] = useState(false);
  const [newlyConnected, setNewlyConnected] = useState<Platform[]>([]);
  const [successStep, setSuccessStep] = useState(0);

  // OAuth popups were removed with the per-platform cards (owner's rule:
  // ONE lane, Zernio keys — no Meta review, ever).

  // ─── Who's connected — read from BOTH lanes AND BOTH ZERNIO SLOTS ───
  // Zernio is the only live lane now, but legacy OAuth accounts still count
  // (and Zernio accounts sync with a small delay), so the truth is the UNION:
  // a platform counts when the Zernio slot has an active account OR a legacy
  // record exists. SLOT BUG (owner's report, fixed): this used to read only
  // zernioConnection.accounts — the legacy-compat field that mirrors the MAIN
  // slot (IG+FB) — so a TikTok account connected on the EXTRA slot never
  // showed as connected anywhere on this page. Now every check walks both
  // slots (main + extra) before falling back to the legacy lane.
  const zernioAnySlotHas = (p: Platform) =>
    !!zernioConnection?.main?.accounts.some((a) => a.isActive && a.platform === p) ||
    !!zernioConnection?.extra?.accounts.some((a) => a.isActive && a.platform === p) ||
    !!zernioConnection?.accounts.some((a) => a.isActive && a.platform === p); // legacy single-slot rows
  const zernioPlatformConnected = zernioAnySlotHas;
  const platformConnected = (p: Platform) => zernioPlatformConnected(p) || !!connectionStatus?.[p];
  const connectedPlatforms = (["facebook", "instagram", "tiktok"] as Platform[]).filter(platformConnected);
  const mainConnected = zernioPlatformConnected("instagram") || zernioPlatformConnected("facebook") || !!connectionStatus?.instagram || !!connectionStatus?.facebook;
  const extraConnected = zernioPlatformConnected("tiktok") || !!connectionStatus?.tiktok;
  const mainStep = zernioSlot === "main" ? zernioStep : "idle";
  const extraStep = zernioSlot === "extra" ? zernioStep : "idle";
  const hasAnyConnected = connectedPlatforms.length > 0;

  // Auto-show success when accounts are newly connected
  useEffect(() => {
    if (newlyConnected.length > 0 && !showSuccess) {
      // Brief delay then show success
      const timer = setTimeout(() => setShowSuccess(true), 600);
      return () => clearTimeout(timer);
    }
  }, [newlyConnected, showSuccess]);

  // Animate through success steps
  useEffect(() => {
    if (showSuccess && successStep < 3) {
      const timer = setTimeout(() => setSuccessStep((s) => s + 1), 800);
      return () => clearTimeout(timer);
    }
  }, [showSuccess, successStep]);

  const handleContinueToDashboard = useCallback(() => {
    onComplete();
  }, [onComplete]);

  // ─── SUCCESS SCREEN ───
  if (showSuccess && newlyConnected.length > 0) {
    const primaryPlatform = newlyConnected[newlyConnected.length - 1];
    const info = platformInfo[primaryPlatform];

    return (
      <div className="min-h-screen gradient-mesh flex items-center justify-center p-4">
        <div className="w-full max-w-2xl">
          {/* Success Header */}
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.5, ease: "easeOut" }}
            className="text-center mb-8"
          >
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ delay: 0.2, type: "spring", stiffness: 200 }}
              className="flex h-20 w-20 items-center justify-center rounded-3xl bg-gradient-to-br from-emerald-500 to-green-500 mx-auto mb-6 shadow-2xl shadow-emerald-500/40"
            >
              <CheckCircle className="h-10 w-10 text-white" />
            </motion.div>

            <motion.h1
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.4 }}
              className="text-3xl font-extrabold text-foreground mb-3"
            >
              You're All Set! 🎉
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.6 }}
              className="text-lg text-muted-foreground max-w-lg mx-auto"
            >
              Your <span className="font-bold text-foreground">{info.name}</span>{" "}
              account is connected and your AI agent is getting ready.
            </motion.p>
          </motion.div>

          {/* Connected Platforms */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.8 }}
            className="glass-card rounded-2xl p-6 mb-6"
          >
            <h3 className="text-sm font-bold text-foreground mb-4 flex items-center gap-2">
              <Globe className="h-4 w-4 text-emerald-600" />
              Your Connected Accounts
            </h3>
            <div className="flex gap-3">
              {(["facebook", "instagram", "tiktok"] as Platform[]).map((p) => {
                // Union truth (both Zernio slots + legacy lane) — the legacy
                // connectionStatus alone lagged behind a fresh Zernio connect
                // and showed "Not connected" right after a successful one.
                const isConnected = platformConnected(p);
                const pinfo = platformInfo[p];
                const wasNewlyConnected = newlyConnected.includes(p);
                return (
                  <motion.div
                    key={p}
                    initial={wasNewlyConnected ? { scale: 0.8, opacity: 0 } : {}}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ delay: wasNewlyConnected ? 1 : 0 }}
                    className={`flex-1 rounded-xl p-4 text-center transition-all ${
                      isConnected
                        ? "glass-card ring-2 ring-emerald-400/50"
                        : "bg-white/30 border border-dashed border-white/40"
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-xl bg-gradient-to-br ${pinfo.color} flex items-center justify-center mx-auto mb-2 ${
                        isConnected ? "" : "opacity-40"
                      }`}
                    >
                      <pinfo.icon className="h-5 w-5 text-white" />
                    </div>
                    <p className="text-xs font-bold text-foreground">{pinfo.name}</p>
                    {isConnected ? (
                      <p className="text-[10px] text-emerald-600 mt-1 flex items-center justify-center gap-1">
                        <CheckCircle className="h-3 w-3" /> Live
                        {wasNewlyConnected && (
                          <span className="ml-1 px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 font-bold">
                            NEW
                          </span>
                        )}
                      </p>
                    ) : (
                      <p className="text-[10px] text-muted-foreground mt-1">Not connected</p>
                    )}
                  </motion.div>
                );
              })}
            </div>
          </motion.div>

          {/* What happens now */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 1.2 }}
            className="glass-card rounded-2xl p-6 mb-6"
          >
            <h3 className="text-sm font-bold text-foreground mb-4 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emerald-600" />
              Here's What Your AI Agent Will Do
            </h3>
            <div className="space-y-3">
              {info.benefits.map((benefit, i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 1.4 + i * 0.15 }}
                  className="flex items-center gap-3"
                >
                  <div className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500/10 shrink-0">
                    <CheckCircle className="h-3.5 w-3.5 text-emerald-600" />
                  </div>
                  <p className="text-sm text-foreground">{benefit}</p>
                </motion.div>
              ))}
            </div>
          </motion.div>

          {/* Global Benefits */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 1.8 }}
            className="glass-card rounded-2xl p-6 mb-6"
          >
            <h3 className="text-sm font-bold text-foreground mb-4 flex items-center gap-2">
              <Heart className="h-4 w-4 text-emerald-600" />
              What We'll Do Together
            </h3>
            <div className="grid sm:grid-cols-2 gap-3">
              {globalBenefits.map((b, i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 2.0 + i * 0.1 }}
                  className="flex items-start gap-3 p-3 rounded-xl bg-white/30"
                >
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-500 to-teal-600 shrink-0 shadow-lg shadow-emerald-500/20">
                    <b.icon className="h-4 w-4 text-white" />
                  </div>
                  <div>
                    <p className="text-xs font-bold text-foreground">{b.label}</p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">{b.description}</p>
                  </div>
                </motion.div>
              ))}
            </div>
          </motion.div>

          {/* Live Agent Pulse */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 2.6 }}
            className="glass-strong rounded-2xl p-6 mb-6 text-center"
          >
            <div className="flex items-center justify-center gap-3 mb-3">
              <div className="relative">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-green-500 shadow-lg shadow-emerald-500/30">
                  <Bot className="h-6 w-6 text-white" />
                </div>
                {/* Pulse ring */}
                <span className="absolute inset-0 rounded-full animate-ping bg-emerald-400/30" />
                <span className="absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full bg-green-500 border-2 border-white flex items-center justify-center">
                  <span className="h-1.5 w-1.5 rounded-full bg-white" />
                </span>
              </div>
              <div className="text-left">
                <p className="text-sm font-bold text-foreground flex items-center gap-2">
                  Your Agent is LIVE
                  <span className="px-2 py-0.5 rounded-full bg-green-500/10 text-green-700 text-[10px] font-bold flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-green-500 animate-pulse" />
                    ACTIVE
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">
                  Monitoring {connectedPlatforms.length} account{connectedPlatforms.length !== 1 ? "s" : ""} • Ready to engage customers
                </p>
              </div>
            </div>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              When someone comments on your {info.name} posts, your AI agent will reply instantly, sweet-talk them, and guide them to your WhatsApp to close the deal.
            </p>
          </motion.div>

          {/* CTA */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 3.0 }}
            className="text-center"
          >
            <button
              onClick={handleContinueToDashboard}
              className="px-8 py-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold text-base shadow-xl shadow-emerald-500/25 hover:shadow-emerald-500/40 transition-all duration-300 hover:scale-[1.02] flex items-center gap-2 mx-auto"
            >
              Go to Your Dashboard
              <ArrowRight className="h-5 w-5" />
            </button>
            <p className="text-xs text-muted-foreground mt-3">
              You can always connect more accounts later from the dashboard
            </p>
          </motion.div>
        </div>
      </div>
    );
  }

  // ─── CONNECTION PAGE — TWO buttons, TWO keys, ZERO confusion ───
  // Owner's rule: exactly two actions on this page. "Instagram & Facebook"
  // (one Zernio key covers both) and "TikTok" (a second key). Anyone may
  // CONNECT everything during sign-up — the plan they pay for decides what
  // the AI actually posts (enforced server-side at publish time), so the
  // page never blocks or upsells mid-flow. TikTok simply wears its Premium
  // badge so expectations are set before anyone pays.
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="min-h-screen gradient-mesh flex items-center justify-center p-4">
      <div className="w-full max-w-lg">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 mx-auto mb-4 shadow-lg shadow-emerald-500/20">
            <Globe className="h-7 w-7 text-white" />
          </div>
          <h1 className="text-2xl font-bold text-foreground mb-2">Connect Your Social Accounts</h1>
          <p className="text-sm text-muted-foreground">
            Two simple connections and your AI goes to work. Connect everything now —
            your plan decides what posts the moment you're live.
          </p>
        </div>


        {/* ─── TWO CARDS. Two buttons. One flow each. ─── */}
        <div className="space-y-4 mb-6">
          {/* CARD 1 — Instagram & Facebook (ONE key covers both) */}
          <motion.div
            id="zernio-connect-card"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className={`glass-card rounded-2xl p-5 ${mainConnected ? "ring-2 ring-emerald-400/50" : "ring-1 ring-pink-400/40"}`}
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-pink-500 to-purple-600 flex items-center justify-center shrink-0">
                <Instagram className="h-6 w-6 text-white" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-bold text-foreground">Instagram &amp; Facebook</h3>
                  {mainConnected && (
                    <span className="flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 font-medium">
                      <CheckCircle className="h-3 w-3" /> Connected
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {mainConnected
                    ? (zernioConnection?.main?.accounts ?? []).filter((a) => a.isActive).map((a) => `@${a.username}`).join(", ")
                    : "Connects both at once. Auto-posts products and replies to every comment and DM."}
                </p>
              </div>
              {mainStep === "idle" && (
                <button
                  onClick={() => { setZernioSlot("main"); setZernioStep("key"); }}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-white text-xs font-bold shrink-0 cursor-pointer transition-all hover:shadow-lg"
                >
                  {mainConnected ? "Manage" : "Connect"}
                </button>
              )}
            </div>

            {mainStep === "key" && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="mt-4 pt-4 border-t border-white/20">
                <label className="text-xs font-medium text-foreground">Connection key · Instagram &amp; Facebook</label>
                <div className="flex flex-col sm:flex-row gap-2 mt-2">
                  <input
                    type="password"
                    value={zernioKey}
                    onChange={(e) => setZernioKey(e.target.value)}
                    placeholder="Paste your connection key"
                    className="flex-1 px-3 py-2 rounded-xl bg-background border border-border text-xs"
                  />
                  <button
                    onClick={handleZernioStart}
                    disabled={zernioBusy}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-purple-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {zernioBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Find my accounts"}
                  </button>
                  <button
                    onClick={cancelZernio}
                    aria-label="Cancel"
                    className="px-3 py-2 rounded-xl text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </motion.div>
            )}
            {mainStep === "accounts" && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="mt-4 pt-4 border-t border-white/20">
                <p className="text-xs font-medium text-foreground mb-2">Tick every account the AI should run on:</p>
                {zernioAccountOptions.length === 0 ? (
                <p className="text-xs text-muted-foreground p-3">
                  No Instagram or Facebook accounts found under this key. Link your accounts on the key provider's dashboard, then try again here.
                </p>
                ) : (
                  <div className="space-y-2 max-h-52 overflow-y-auto">
                    {zernioAccountOptions.map((a) => (
                      <AccountOptionRow
                        key={a.zernioAccountId}
                        account={a}
                        selected={zernioSelected.has(a.zernioAccountId)}
                        onToggle={(id) =>
                          setZernioSelected((prev) => {
                            const next = new Set(prev);
                            if (next.has(id)) next.delete(id);
                            else next.add(id);
                            return next;
                          })
                        }
                      />
                    ))}
                  </div>
                )}
                <div className="flex gap-2 mt-3">
                  <button
                    onClick={handleZernioFinish}
                    disabled={zernioBusy || zernioSelected.size === 0}
                    className="flex-1 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {zernioBusy ? <Loader2 className="h-4 w-4 animate-spin mx-auto" /> : `Connect ${zernioSelected.size || ""} account${zernioSelected.size === 1 ? "" : "s"} → Go live`}
                  </button>
                </div>
              </motion.div>
            )}
          </motion.div>

          {/* CARD 2 — TikTok (SECOND key · Premium badge) */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className={`glass-card rounded-2xl p-5 ${extraConnected ? "ring-2 ring-emerald-400/50" : "ring-1 ring-amber-300/50"}`}
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-gray-800 to-gray-900 flex items-center justify-center shrink-0 relative">
                <Music className="h-6 w-6 text-white" />
                {!isPremiumActive && (
                  <span className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-gradient-to-br from-amber-400 to-orange-500 border-2 border-background flex items-center justify-center">
                    <Crown className="h-2.5 w-2.5 text-white" />
                  </span>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-bold text-foreground">TikTok</h3>
                  <span className="flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-700 font-bold">
                    <Crown className="h-3 w-3" /> Premium
                  </span>
                  {extraConnected && (
                    <span className="flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 font-medium">
                      <CheckCircle className="h-3 w-3" /> Connected
                    </span>
                  )}
                  {extraConnected && tiktokQuota && (
                    <span className={`flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-bold ${tiktokQuota.remaining > 0 ? "bg-foreground/5 text-foreground" : "bg-amber-500/10 text-amber-700"}`}>
                      Today: {tiktokQuota.used}/{tiktokQuota.limit}
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {extraConnected
                    ? (zernioConnection?.extra?.accounts ?? []).filter((a) => a.isActive).map((a) => `@${a.username}`).join(", ")
                    : isPremiumActive
                      ? "Connect TikTok now — your AI posts videos 3× a day."
                      : "Connect now, post the moment you upgrade — Premium unlocks AI videos (3×/day)."}
                </p>
              </div>
              {extraStep === "idle" && (
                <button
                  onClick={() => { setZernioSlot("extra"); setZernioStep("key"); }}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-gray-800 to-gray-900 text-white text-xs font-bold shrink-0 cursor-pointer transition-all hover:shadow-lg"
                >
                  {extraConnected ? "Manage" : "Connect"}
                </button>
              )}
            </div>

            {extraStep === "key" && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="mt-4 pt-4 border-t border-white/20">
                <label className="text-xs font-medium text-foreground">Connection key · TikTok</label>
                <div className="flex flex-col sm:flex-row gap-2 mt-2">
                  <input
                    type="password"
                    value={zernioKey}
                    onChange={(e) => setZernioKey(e.target.value)}
                    placeholder="Paste your TikTok connection key"
                    className="flex-1 px-3 py-2 rounded-xl bg-background border border-border text-xs"
                  />
                  <button
                    onClick={handleZernioStart}
                    disabled={zernioBusy}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-gray-800 to-gray-900 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {zernioBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Find my accounts"}
                  </button>
                  <button
                    onClick={cancelZernio}
                    aria-label="Cancel"
                    className="px-3 py-2 rounded-xl text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </motion.div>
            )}
            {extraStep === "accounts" && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="mt-4 pt-4 border-t border-white/20">
                <p className="text-xs font-medium text-foreground mb-2">Tick your TikTok account:</p>
                {zernioAccountOptions.length === 0 ? (
                <p className="text-xs text-muted-foreground p-3">
                  No TikTok account found under this key. Link your TikTok account on the key provider's dashboard, then try again here.
                </p>
                ) : (
                  <div className="space-y-2 max-h-52 overflow-y-auto">
                    {zernioAccountOptions.map((a) => (
                      <AccountOptionRow
                        key={a.zernioAccountId}
                        account={a}
                        selected={zernioSelected.has(a.zernioAccountId)}
                        onToggle={(id) =>
                          setZernioSelected((prev) => {
                            const next = new Set(prev);
                            if (next.has(id)) next.delete(id);
                            else next.add(id);
                            return next;
                          })
                        }
                      />
                    ))}
                  </div>
                )}
                <div className="flex gap-2 mt-3">
                  <button
                    onClick={handleZernioFinish}
                    disabled={zernioBusy || zernioSelected.size === 0}
                    className="flex-1 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {zernioBusy ? <Loader2 className="h-4 w-4 animate-spin mx-auto" /> : `Connect ${zernioSelected.size || ""} account${zernioSelected.size === 1 ? "" : "s"} → Go live`}
                  </button>
                </div>
              </motion.div>
            )}
          </motion.div>

          {/* CARD 3 — THE STABLE WHATSAPP LINK (bio link for TikTok, QR, cards) */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-card rounded-2xl p-5"
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shrink-0">
                <MessageCircle className="h-6 w-6 text-white" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-bold text-foreground">Your WhatsApp order link</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Every post already carries a WhatsApp tap-to-chat link. Paste this one in your
                  TikTok bio (and anywhere else) — it always opens YOUR chat, in WhatsApp or
                  WhatsApp Business.
                </p>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 mt-3">
              <input
                readOnly
                value={bioLink}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 px-3 py-2 rounded-xl bg-background border border-border text-xs text-foreground"
              />
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(bioLink);
                    toast("Copied — paste it in your TikTok bio.");
                  } catch {
                    toast("Copy failed — select the link and copy it manually.");
                  }
                }}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-1.5"
              >
                <Copy className="h-3.5 w-3.5" /> Copy
              </button>
            </div>
            <p className="text-[10px] text-muted-foreground mt-2 flex items-center gap-1.5">
              <Link2 className="h-3 w-3" /> Also perfect for your status, business card or a QR code.
            </p>
          </motion.div>
        </div>

        {/* Status & Continue */}
        <div className="glass-card rounded-2xl p-4 text-center">
          <p className="text-xs text-muted-foreground mb-3">
            {connectedPlatforms.length} of 3 accounts connected
          </p>
          <div className="flex gap-1 justify-center mb-4">
            {(["facebook", "instagram", "tiktok"] as Platform[]).map((p) => (
              <div
                key={p}
                className={`h-1.5 w-16 rounded-full transition-all ${platformConnected(p) ? "bg-emerald-500" : "bg-white/30"}`}
              />
            ))}
          </div>
          <button
            onClick={handleContinueToDashboard}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold hover:shadow-lg transition-all flex items-center justify-center gap-2"
          >
            {hasAnyConnected ? "Continue to Dashboard" : "Continue — I'll Connect Later"}
            <ArrowRight className="h-4 w-4" />
          </button>
          {!hasAnyConnected && (
            <p className="text-[10px] text-muted-foreground mt-2">
              You can connect accounts later from the Dashboard settings
            </p>
          )}
          {hasAnyConnected && (
            <p className="mt-3 flex items-center justify-center gap-1.5 text-[10px] text-emerald-600">
              <BellRing className="h-3 w-3" />
              Pages are auto-subscribed to the AI agent — comments &amp; DMs get instant replies
            </p>
          )}
        </div>
      </div>
    </motion.div>
  );
}
