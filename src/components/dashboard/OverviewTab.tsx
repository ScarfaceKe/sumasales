import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Share2, Users, Eye, CalendarClock, TrendingUp, CheckCircle, Sparkles, MessageCircle, ShoppingBag, Crown, Clock, Facebook, Instagram, AlertTriangle, Download, Heart, Tag } from "lucide-react";
import { motion } from "framer-motion";
import { useState } from "react";
import { useNavigate } from "react-router";
import type { Tab } from "./types";
import StorePricesDialog from "./StorePricesDialog";

const fadeIn = { hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0, transition: { duration: 0.3 } } };

function LoadingSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-8 bg-white/20 rounded-xl w-1/3" />
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="glass-card rounded-2xl p-5 h-24" />
        ))}
      </div>
      <div className="glass-card rounded-2xl p-6 h-48" />
    </div>
  );
}

function exportToCSV(data: Record<string, unknown>[], filename: string) {
  if (data.length === 0) return;
  const headers = Object.keys(data[0]);
  const csv = [
    headers.join(","),
    ...data.map((row) =>
      headers.map((h) => {
        const val = row[h];
        const str = val === null || val === undefined ? "" : String(val);
        return str.includes(",") || str.includes('"') || str.includes("\n")
          ? `"${str.replace(/"/g, '""')}`
          : str;
      }).join(",")
    ),
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function OverviewTab({ onTabChange }: { onTabChange: (t: Tab) => void }) {
  const postStats = useQuery(api.posts.getStats);
  const leadStats = useQuery(api.leads.getStats);
  const recentPosts = useQuery(api.posts.recentActivity, { limit: 10 });
  // THE REASON THE WHATSAPP DIGEST POINTS HERE FOR. Without this list the
  // message ("N posts could not publish — the reason is on your dashboard")
  // sent the distributor to a dashboard that only ever said "failed".
  const failedPosts = useQuery(api.posts.failedPosts, { limit: 5 });
  const currentPlan = useQuery(api.subscriptions.getCurrentPlan);
  // THE STORE LINK the premium distributor shares on WhatsApp, a status, a QR
  // or a business card. It was never shown anywhere in the dashboard, so a
  // premium user could not even open their own shop.
  const myStore = useQuery(api.miniStore.getMyStore);
  const myStoreAccess = useQuery(api.storeAI.getMyStoreAccess);
  const [storeLinkCopied, setStoreLinkCopied] = useState(false);
  // THIS SHOP'S OWN PRICES (premium): the store card is the one place a
  // distributor looks at their shop, so the price editor opens from here.
  const [pricesOpen, setPricesOpen] = useState(false);
  const navigate = useNavigate();

  if (!postStats || !leadStats) return <LoadingSkeleton />;

  // PAID RESULT: basic and premium posts carry a tracked WhatsApp link, so a
  // tap is counted against the exact post it came from. Free posts keep the
  // direct wa.me link (nothing to measure), so the card would only ever show
  // a dead zero there.
  const showWhatsappTaps =
    currentPlan?.plan === "basic" || currentPlan?.plan === "premium";

  const statCards: {
    label: string;
    value: number;
    icon: typeof Share2;
    color: string;
    hint?: string;
    title?: string;
  }[] = [
    { label: "Total Posts", value: postStats?.totalPosts ?? 0, icon: Share2, color: "from-blue-500 to-blue-600" },
    { label: "Published", value: postStats?.publishedPosts ?? 0, icon: CheckCircle, color: "from-emerald-500 to-teal-600" },
    { label: "Total Leads", value: leadStats?.totalLeads ?? 0, icon: Users, color: "from-violet-500 to-purple-600" },
    // WHAT THE NUMBER MEANS, IN PLACE. A bare "Scheduled" was read as
    // everything from "saved for later" to "already posted" — a premium user
    // had to ask, and the owner could not answer. It is the queue of posts the
    // engine will publish BY ITSELF at their set time; nothing is required
    // from the distributor.
    {
      label: "Scheduled",
      value: postStats?.scheduledPosts ?? 0,
      icon: CalendarClock,
      color: "from-amber-500 to-orange-600",
      hint: "Queued to auto-post for you",
      title: "Posts waiting for their posting time. They publish automatically — no action needed.",
    },
    { label: "Views", value: postStats?.totalViews ?? 0, icon: Eye, color: "from-cyan-500 to-blue-600" },
    // REAL platform numbers (Zernio snapshots) — see zernioAnalytics.ts.
    { label: "Reach", value: postStats?.totalReach ?? 0, icon: Users, color: "from-sky-500 to-indigo-600" },
    { label: "Likes", value: postStats?.totalLikes ?? 0, icon: Heart, color: "from-rose-500 to-pink-600" },
    // REAL TAPS, ATTACHED TO THEIR POST. A tap is not a chat: known bots,
    // link unfurlers, the first minutes after publishing and the seller's own
    // logged-in opens never reach this number.
    ...(showWhatsappTaps
      ? [{
          label: "WhatsApp Taps",
          value: postStats?.whatsappClicks ?? 0,
          icon: MessageCircle,
          color: "from-green-500 to-emerald-600",
          hint: "Taps on your post links — not chats",
          title:
            "A tap only opens your WhatsApp chat. A customer counts when they send you a message. The counter moves only after a deliberate Open WhatsApp tap; previews, page reloads and your own logged-in opens are excluded.",
        }]
      : []),
    { label: "Converted", value: leadStats?.convertedLeads ?? 0, icon: TrendingUp, color: "from-emerald-500 to-green-600" },
  ];

  // Trial constants (7 days total)
  const TRIAL_TOTAL_DAYS = 7;
  const SUBSCRIPTION_TOTAL_DAYS = 30;

  return (
    <motion.div variants={fadeIn} initial="hidden" animate="visible" className="space-y-6">
      {/* Subscription Status Banner */}
      {currentPlan && (
        <div className={`glass-card rounded-2xl p-5 ${
          currentPlan.plan === "premium"
            ? "border-amber-300/50 bg-amber-500/5"
            : currentPlan.isTrialActive
            ? "border-emerald-300/50 bg-emerald-500/5"
            : currentPlan.isSubscriptionActive
            ? "border-blue-300/50 bg-blue-500/5"
            : "border-gray-300/50"
        }`}>
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-3">
              <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                currentPlan.plan === "premium"
                  ? "bg-amber-500/10"
                  : currentPlan.isTrialActive
                  ? "bg-emerald-500/10"
                  : currentPlan.isSubscriptionActive
                  ? "bg-blue-500/10"
                  : "bg-gray-500/10"
              }`}>
                {currentPlan.plan === "premium" ? (
                  <Crown className="h-5 w-5 text-amber-600" />
                ) : currentPlan.isTrialActive ? (
                  <Clock className="h-5 w-5 text-emerald-600" />
                ) : currentPlan.isSubscriptionActive ? (
                  <CheckCircle className="h-5 w-5 text-blue-600" />
                ) : (
                  <Share2 className="h-5 w-5 text-gray-600" />
                )}
              </div>
              <div>
                <p className="text-sm font-bold text-foreground">
                  {currentPlan.plan === "premium"
                    ? "Premium + AI Plan"
                    : currentPlan.isTrialActive
                    ? `Free Trial — ${currentPlan.trialDaysRemaining} day${currentPlan.trialDaysRemaining === 1 ? "" : "s"} left`
                    : currentPlan.isSubscriptionActive && currentPlan.plan === "basic"
                    ? `Basic Plan — ${currentPlan.subscriptionDaysRemaining} day${currentPlan.subscriptionDaysRemaining === 1 ? "" : "s"} left`
                    : "Basic Plan"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {currentPlan.plan === "premium"
                    ? "14 posts a day — 8 AI videos + 5 photos + daily stories"
                    : currentPlan.isTrialActive
                    ? "Enjoy all Basic features for free — choose a plan before your trial ends"
                    // Basic and trial now carry the SAME lineup (3 video reels on
                    // FB + IG), so one sentence serves both — the old basic/other
                    // split rendered identical copy twice.
                    : "6 video reels/day on FB + IG • Upgrade to Premium for TikTok + stories"}
                </p>
              </div>
            </div>
            {currentPlan.plan !== "premium" && (
              <button
                onClick={() => navigate("/chamber")}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 text-white text-sm font-medium shadow-lg shadow-amber-500/25 hover:shadow-xl transition-all"
              >
                Upgrade to Premium
              </button>
            )}
          </div>

          {/* Progress bar for trial */}
          {currentPlan.isTrialActive && (
            <div className="mt-2">
              <div className="flex justify-between text-xs text-muted-foreground mb-1">
                <span>Day {TRIAL_TOTAL_DAYS - currentPlan.trialDaysRemaining + 1} of {TRIAL_TOTAL_DAYS}</span>
                <span>{currentPlan.trialDaysRemaining} day{currentPlan.trialDaysRemaining === 1 ? "" : "s"} remaining</span>
              </div>
              <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all duration-500"
                  style={{ width: `${((TRIAL_TOTAL_DAYS - currentPlan.trialDaysRemaining) / TRIAL_TOTAL_DAYS) * 100}%` }}
                />
              </div>
            </div>
          )}

          {/* Progress bar for paid subscription */}
          {currentPlan.isSubscriptionActive && currentPlan.plan !== "premium" && (
            <div className="mt-2">
              <div className="flex justify-between text-xs text-muted-foreground mb-1">
                <span>{SUBSCRIPTION_TOTAL_DAYS - currentPlan.subscriptionDaysRemaining} of {SUBSCRIPTION_TOTAL_DAYS} days used</span>
                <span>{currentPlan.subscriptionDaysRemaining} day{currentPlan.subscriptionDaysRemaining === 1 ? "" : "s"} remaining</span>
              </div>
              <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-blue-500 to-blue-600 rounded-full transition-all duration-500"
                  style={{ width: `${((SUBSCRIPTION_TOTAL_DAYS - currentPlan.subscriptionDaysRemaining) / SUBSCRIPTION_TOTAL_DAYS) * 100}%` }}
                />
              </div>
            </div>
          )}

          {/* Expiry warning when 3 or fewer days left */}
          {currentPlan.isTrialActive && currentPlan.trialDaysRemaining <= 3 && (
            <div className="mt-3 flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-300/50">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              <p className="text-xs text-amber-700 font-medium">
                Your free trial ends in {currentPlan.trialDaysRemaining} day{currentPlan.trialDaysRemaining === 1 ? "" : "s"}! Choose a plan to keep using AI features.
              </p>
            </div>
          )}
          {currentPlan.isSubscriptionActive && currentPlan.plan === "basic" && currentPlan.subscriptionDaysRemaining <= 3 && (
            <div className="mt-3 flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-300/50">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              <p className="text-xs text-amber-700 font-medium">
                Your Basic plan expires in {currentPlan.subscriptionDaysRemaining} day{currentPlan.subscriptionDaysRemaining === 1 ? "" : "s"}! Renew or upgrade to Premium to keep your features.
              </p>
            </div>
          )}
        </div>
      )}

      {/* YOUR STORE — live link + exactly the products this distributor chose */}
      {myStore && myStoreAccess?.unlocked && (
        <div className="glass-card rounded-2xl p-5 border border-emerald-300/50 bg-emerald-500/5">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600">
              <ShoppingBag className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-foreground">Your online store is live</p>
              <p className="text-xs text-muted-foreground truncate">
                {`${window.location.origin}/store/${myStore.storeSlug}`}
              </p>
            </div>
            <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
              {myStore.selectedProducts.length} product{myStore.selectedProducts.length === 1 ? "" : "s"} — exactly what you chose to sell
            </span>
            <button
              onClick={() => setPricesOpen(true)}
              className="flex items-center gap-1.5 rounded-xl glass-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-white/60 transition-all"
            >
              <Tag className="h-3.5 w-3.5" />
              Set prices
            </button>
            <button
              onClick={() => {
                const link = `${window.location.origin}/store/${myStore.storeSlug}`;
                void navigator.clipboard
                  .writeText(link)
                  .then(() => {
                    setStoreLinkCopied(true);
                    setTimeout(() => setStoreLinkCopied(false), 2000);
                  })
                  .catch(() => undefined);
              }}
              className="rounded-xl glass-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-white/60 transition-all"
            >
              {storeLinkCopied ? "Copied ✓" : "Copy link"}
            </button>
            <a
              href={`/store/${myStore.storeSlug}`}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 transition-all"
            >
              Open store
            </a>
          </div>
        </div>
      )}

      {pricesOpen && <StorePricesDialog onClose={() => setPricesOpen(false)} />}

      <div>
        <h2 className="text-2xl font-bold text-foreground">Dashboard</h2>
        <p className="text-sm text-muted-foreground mt-1">Your Sumasales AI assistant is active and working for you.</p>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <div className="glass-card rounded-2xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600"><Share2 className="h-5 w-5" /></div>
            <div><p className="text-sm font-bold text-foreground">Auto-Post</p><p className="text-xs text-emerald-600 font-medium flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />Always Active</p></div>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">AI generates and publishes product posts across Facebook, Instagram, and TikTok automatically.</p>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600"><MessageCircle className="h-5 w-5" /></div>
            <div><p className="text-sm font-bold text-foreground">Auto-Reply</p><p className="text-xs text-emerald-600 font-medium flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />Always Active</p></div>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">Every comment and DM is answered instantly with product info and a WhatsApp CTA.</p>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        {statCards.map((stat, i) => (
          <motion.div key={i} initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} title={stat.title} className="glass-card rounded-2xl p-5 hover:bg-white/70 transition-all duration-200">
            <div className="flex items-center justify-between"><div><p className="text-xs text-muted-foreground">{stat.label}</p><p className="mt-1.5 text-2xl font-extrabold text-foreground">{stat.value.toLocaleString()}</p>{stat.hint && <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{stat.hint}</p>}</div><div className={`flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br ${stat.color} text-white shadow-md`}><stat.icon className="h-4 w-4" /></div></div>
          </motion.div>
        ))}
      </div>

      {/* WHAT THE LINK DOES, IN THE PLAN'S OWN TERMS. Paid plans can finally
          see the taps their posts earn; free plans keep the direct link and
          are not shown a counter that would always read zero. */}
      <p className="text-[11px] text-muted-foreground -mt-2 px-1">
        {showWhatsappTaps
          ? "📲 Your posts carry a WhatsApp link that counts every real tap on the post it came from — a tap opens your chat with the order message already written. Crawlers and link previews never count."
          : "📲 Every post carries your real WhatsApp link with the order message already written — tapping it opens your chat, exactly like Order Now on your store."}
      </p>

      {/* POSTS THAT COULD NOT PUBLISH — plain words, the platform's own
          reason, and one line saying the rest of the schedule is unaffected. */}
      {failedPosts && failedPosts.length > 0 && (
        <div className="glass-card rounded-2xl p-5 border border-red-300/50 bg-red-500/5">
          <div className="flex items-center gap-3 mb-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-500/10 text-red-600">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-foreground">
                {failedPosts.length} post{failedPosts.length === 1 ? "" : "s"} could not publish
              </p>
              <p className="text-xs text-muted-foreground">
                The platform&apos;s reason is below. Your other posts are still going out normally.
              </p>
            </div>
          </div>
          <div className="space-y-2">
            {failedPosts.map((post) => (
              <div key={post.id} className="rounded-xl bg-white/55 px-3 py-2">
                <p className="text-xs font-semibold text-foreground capitalize">
                  {post.platform} · {post.format ?? "post"} ·{" "}
                  {new Date(post.failedAt).toLocaleString("en-KE", {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
                <p className="text-xs text-muted-foreground break-words">
                  {post.reason ??
                    "The platform did not give a reason. Reconnect this account from Connect Social — the next scheduled post will try again."}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center justify-between mb-4"><h3 className="text-lg font-bold text-foreground">Recent Activity</h3><button onClick={() => onTabChange("leads")} className="text-xs text-emerald-600 font-medium hover:text-emerald-700">View all</button></div>
        {(!recentPosts || recentPosts.length === 0) && <p className="text-sm text-muted-foreground text-center py-6">No activity yet. Posts and replies appear here automatically.</p>}
        <div className="space-y-3">
          {recentPosts?.map((post, i) => (
            <div key={i} className="flex items-center gap-3 glass-card rounded-xl p-3">
              <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${post.platform === "facebook" ? "bg-blue-500/10 text-blue-600" : post.platform === "instagram" ? "bg-pink-500/10 text-pink-500" : "bg-foreground/5 text-foreground"}`}>
                {post.platform === "facebook" ? <Facebook className="h-4 w-4" /> : post.platform === "instagram" ? <Instagram className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
              </div>
              <div className="flex-1 min-w-0"><p className="text-sm text-foreground truncate">{post.caption}</p><p className="text-xs text-muted-foreground capitalize">{post.platform} · {post.postType}</p>
                {showWhatsappTaps && post.status === "published" && post.whatsappClicks > 0 && (
                  <p className="mt-0.5 text-[11px] font-medium text-emerald-700">
                    {post.whatsappClicks} WhatsApp tap{post.whatsappClicks === 1 ? "" : "s"} on this post
                  </p>
                )}
                {post.status === "failed" && (
                  <p className="text-xs text-red-600 break-words mt-0.5">
                    {post.publishError ?? "Publishing failed — no reason was recorded."}
                  </p>
                )}
              </div>
              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${post.status === "published" ? "bg-emerald-500/10 text-emerald-700" : post.status === "scheduled" ? "bg-amber-500/10 text-amber-700" : post.status === "failed" ? "bg-red-500/10 text-red-700" : "bg-gray-500/10 text-gray-600"}`}>{post.status}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="glass-card rounded-2xl p-6">
        <h3 className="text-lg font-bold text-foreground mb-4">Quick Actions</h3>
        <div className="grid sm:grid-cols-2 gap-3">
          <button onClick={() => onTabChange("recommend")} className="glass-card rounded-xl p-4 flex items-center gap-3 hover:bg-white/60 transition-all text-left cursor-pointer"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600"><Sparkles className="h-5 w-5" /></div><div><p className="text-sm font-medium text-foreground">Recommend Product</p><p className="text-xs text-muted-foreground">AI-powered</p></div></button>
          <button onClick={() => onTabChange("catalog")} className="glass-card rounded-xl p-4 flex items-center gap-3 hover:bg-white/60 transition-all text-left cursor-pointer"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/10 text-blue-600"><ShoppingBag className="h-5 w-5" /></div><div><p className="text-sm font-medium text-foreground">Browse Catalog</p><p className="text-xs text-muted-foreground">35 products</p></div></button>
          <button onClick={() => onTabChange("leads")} className="glass-card rounded-xl p-4 flex items-center gap-3 hover:bg-white/60 transition-all text-left cursor-pointer"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600"><Users className="h-5 w-5" /></div><div><p className="text-sm font-medium text-foreground">View Leads</p><p className="text-xs text-muted-foreground">Track conversions</p></div></button>
          <button
            onClick={() => {
              if (!recentPosts) return;
              const data = recentPosts.map((p) => ({
                Platform: p.platform,
                "Post Type": p.postType,
                Caption: p.caption,
                Status: p.status,
                Date: p.createdAt ? new Date(p.createdAt).toLocaleDateString() : "",
              }));
              exportToCSV(data, `sumasales-posts-${new Date().toISOString().split("T")[0]}.csv`);
            }}
            className="glass-card rounded-xl p-4 flex items-center gap-3 hover:bg-white/60 transition-all text-left cursor-pointer"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600">
              <Download className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-medium text-foreground">Export Report</p>
              <p className="text-xs text-muted-foreground">Download as CSV</p>
            </div>
          </button>
        </div>
      </div>
    </motion.div>
  );
}
