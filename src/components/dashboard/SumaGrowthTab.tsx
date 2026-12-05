import { useEffect, useMemo, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { useNavigate } from "react-router";
import { motion } from "framer-motion";
import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Brain,
  CalendarDays,
  Check,
  ChevronDown,
  CircleDollarSign,
  Clock,
  Copy,
  Crown,
  Eye,
  Gift,
  Globe2,
  Loader2,
  Megaphone,
  MessageCircle,
  MousePointerClick,
  PenTool,
  Play,
  RefreshCw,
  Rocket,
  Search,
  Send,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Target,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { fadeIn } from "./types";

type Step = {
  agent: string;
  title: string;
  output: string;
  status: "done" | "failed";
};

type Run = {
  _id: string;
  status: "running" | "ready" | "failed";
  productName?: string;
  steps: Step[];
  summary?: string;
  error?: string;
  createdAt: number;
  finishedAt?: number;
};

type Attribution = {
  pageViews: number;
  whatsappTaps: number;
  storeTaps: number;
  orderTaps: number;
};

type ContentItem = {
  day: number;
  channel: "facebook" | "instagram" | "whatsapp_status";
  format: "feed" | "story" | "message";
  hook: string;
  caption: string;
  cta: string;
};

type WhatsappKit = {
  firstReply: string;
  qualify: string;
  offer: string;
  objections: Array<{ objection: string; response: string }>;
  followUp: string;
  close: string;
};

type AdAngle = {
  angle: string;
  audience: string;
  hook: string;
};

type Campaign = {
  _id: string;
  productName: string;
  platform: "facebook" | "instagram";
  status: "pending_approval" | "approved" | "rejected";
  campaignCode: string;
  objective: string;
  audience: string;
  marketBrief: string;
  caption: string;
  hashtags: string[];
  creativeBrief: string;
  seoRecommendation: string;
  paidAdsRecommendation: string;
  salesFollowUp: string;
  complianceNotes: string;
  budgetKes: number;
  successMetric: string;
  whyThisWillWork: string;
  landingUrl: string;
  trackingUrl: string;
  offerHeadline?: string;
  offerSubheadline?: string;
  offerCta?: string;
  landingBenefits?: string[];
  faq?: Array<{ question: string; answer: string }>;
  seoKeywords?: string[];
  contentPlan?: ContentItem[];
  whatsappKit?: WhatsappKit;
  adAngles?: AdAngle[];
  launchedAt?: number;
  createdAt: number;
  decidedAt?: number;
  attribution?: Attribution;
  autoPosting?: boolean;
  autoPostingStartedAt?: number;
  autoPostingError?: string;
  autopilotPosts?: { scheduled: number; published: number; failed: number };
  kind?: "standard" | "holiday";
  holidayName?: string;
  discountPercent?: number;
};

type ProductLite = {
  id: string;
  name: string;
  category: string;
  price?: string;
};

type Metrics = {
  windowDays: number;
  posts: number;
  views: number;
  engagement: number;
  linkTaps: number;
  leads: number;
  convertedLeads: number;
  storeViews: number;
  orderTaps: number;
  confirmedRevenueKes: number;
  confirmedPayments: number;
  topProducts: Array<{ name: string; taps: number }>;
};

type Workspace =
  | { premium: false }
  | {
      premium: true;
      autoApprove: boolean;
      setupRequired: boolean;
      businessName: string;
      store: { slug: string; name: string; isActive: boolean } | null;
      products: ProductLite[];
      selectedProductId: string | null;
      metrics: Metrics | null;
      storeUrl: string | null;
      campaignTaps: Record<string, number>;
      runs: Run[];
      campaigns: Campaign[];
      autopilot: {
        campaignId: string;
        campaignCode: string;
        productName: string;
        autoPosting: boolean;
        error: string | null;
        posts: { scheduled: number; published: number; failed: number };
      } | null;
      replyQueue: Array<{
        eventId: string;
        campaignId: string;
        campaignCode: string;
        productName: string;
        firstReply: string;
        createdAt: number;
        replyStatus: "new" | "contacted" | "closed";
        repliedAt?: number;
      }>;
      referral: {
        code: string | null;
        link: string;
        reward: string;
        visits: number;
        orderTaps: number;
        last30Visits: number;
      } | null;
      holiday: {
        next: { name: string; dateKey: string; daysUntil: number } | null;
        autoHolidayOffers: boolean;
        discountPercent: number;
        readyProducts: Array<{ id: string; name: string }>;
        scheduledPosts: number;
      } | null;
      postingTime: {
        hour: number;
        minute: number;
        label: string;
        source: "default" | "performance" | "paperclip";
        reason: string;
        status: "learning" | "testing" | "stable";
        samples: number;
        views: number;
        taps: number;
        ctr: number;
        targetCtr: number;
        updatedAt: number | null;
        nextReviewAt: number | null;
        attempts: number;
      } | null;
    };

type Tab = "kit" | "plan" | "whatsapp" | "page" | "strategy";

const EMPTY_ATTRIBUTION: Attribution = {
  pageViews: 0,
  whatsappTaps: 0,
  storeTaps: 0,
  orderTaps: 0,
};

const AGENTS = [
  {
    id: "director",
    name: "Growth Director",
    role: "Strategy, targets and delegation",
    icon: Crown,
    tint: "from-amber-400 to-orange-500",
  },
  {
    id: "research",
    name: "Market Intelligence",
    role: "Audience, motivations and competitors",
    icon: Search,
    tint: "from-sky-400 to-blue-600",
  },
  {
    id: "seo",
    name: "SEO Specialist",
    role: "Search visibility and product pages",
    icon: Search,
    tint: "from-cyan-400 to-teal-600",
  },
  {
    id: "creative",
    name: "Creative Director",
    role: "Offer, captions and launch sprint",
    icon: PenTool,
    tint: "from-fuchsia-400 to-pink-600",
  },
  {
    id: "paid_ads",
    name: "Paid Ads Specialist",
    role: "Targeting, angles and budget",
    icon: Megaphone,
    tint: "from-orange-400 to-red-500",
  },
  {
    id: "sales",
    name: "WhatsApp Sales",
    role: "Qualify, answer objections and close",
    icon: MessageCircle,
    tint: "from-emerald-400 to-green-600",
  },
  {
    id: "analytics",
    name: "Growth Analytics",
    role: "Views, taps, leads and learning",
    icon: BarChart3,
    tint: "from-violet-400 to-purple-600",
  },
] as const;

function kes(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "—";
  return `KES ${Math.max(0, Math.round(value)).toLocaleString("en-KE")}`;
}

function ago(timestamp: number): string {
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function statusLabel(campaign: Campaign): string {
  if (campaign.status === "pending_approval") return "Awaiting approval";
  if (campaign.status === "rejected") return "Rejected";
  if (campaign.autoPosting) return "Autopilot on";
  if (!campaign.launchedAt) return "Approved · not shared yet";
  return "Live";
}

function StatusBadge({ campaign }: { campaign: Campaign }) {
  const live = campaign.status === "approved" && (!!campaign.launchedAt || campaign.autoPosting === true);
  const styles =
    campaign.status === "approved"
      ? live
        ? "border-emerald-300/60 bg-emerald-500/10 text-emerald-700"
        : "border-sky-300/60 bg-sky-500/10 text-sky-700"
      : campaign.status === "rejected"
        ? "border-rose-300/60 bg-rose-500/10 text-rose-700"
        : "border-amber-300/60 bg-amber-500/10 text-amber-700";
  return (
    <span className={`rounded-full border px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.12em] ${styles}`}>
      {statusLabel(campaign)}
    </span>
  );
}

function MetricCard({
  label,
  value,
  hint,
  icon: Icon,
  accent,
}: {
  label: string;
  value: string;
  hint: string;
  icon: typeof Eye;
  accent: string;
}) {
  return (
    <div className="glass-card rounded-2xl border border-white/50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
          <p className="mt-2 text-xl font-extrabold tracking-tight text-foreground">{value}</p>
        </div>
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${accent} shadow-sm`}>
          <Icon className="h-4 w-4 text-white" />
        </div>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{hint}</p>
    </div>
  );
}

function CopyAction({
  value,
  label,
  className = "",
}: {
  value: string;
  label: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success("Copied.");
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Your browser blocked clipboard access. Select the text and copy it manually.");
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition-colors ${className}`}
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied" : label}
    </button>
  );
}

function channelLabel(channel: ContentItem["channel"]): string {
  if (channel === "instagram") return "Instagram";
  if (channel === "whatsapp_status") return "WhatsApp Status";
  return "Facebook";
}

function offerPath(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

function nextMove(campaign: Campaign | undefined): string {
  if (!campaign) return "Run the first cycle to turn a real product into a selling system.";
  if (campaign.status === "pending_approval") {
    return "Read the offer and the WhatsApp playbook, then approve it if it is accurate.";
  }
  if (campaign.status === "rejected") {
    return "Run a fresh cycle for another product or a sharper angle. The rejected draft stays in the log.";
  }
  if (campaign.autoPosting === false) {
    return "Resume the daily organic autopilot above. It costs $0 and fills the next seven days at your store's best-time slot.";
  }
  const a = campaign.attribution ?? EMPTY_ATTRIBUTION;
  if (campaign.autoPosting) {
    return "Autopilot is on. Keep replying to every tap within 10 minutes — that is where a post becomes a sale.";
  }
  if (!campaign.launchedAt) {
    return "Approve and share the offer link in one post or WhatsApp status. That first real visit starts the measurement.";
  }
  if (a.pageViews === 0) {
    return "Share the offer link where your buyers already are. A post without the link cannot produce an offer-page visit.";
  }
  if (a.whatsappTaps === 0) {
    return "The page is getting visits but no WhatsApp taps. Tighten the headline or put the WhatsApp CTA in the first line of your post.";
  }
  if (a.storeTaps > 0 && a.orderTaps === 0) {
    return "People are opening the full store. Use the first reply and qualification scripts below so a tap becomes a conversation.";
  }
  if (a.orderTaps > 0) {
    return "Order taps are coming in. Use the follow-up script, confirm the order and record the completed payment when it lands.";
  }
  return "Keep the offer link in rotation. The next cycle should test a different opening angle, not repeat the same caption.";
}

function FastReplyQueue({
  items,
}: {
  items: Array<{
    eventId: string;
    campaignId: string;
    campaignCode: string;
    productName: string;
    firstReply: string;
    createdAt: number;
    replyStatus: "new" | "contacted" | "closed";
    repliedAt?: number;
  }>;
}) {
  const markHandled = useMutation(api.sumaGrowth.markCampaignTapHandled);
  const [busy, setBusy] = useState<string | null>(null);
  const fresh = items.filter((item) => item.replyStatus === "new");

  async function handle(eventId: string, status: "contacted" | "closed") {
    setBusy(eventId);
    try {
      await markHandled({ eventId: eventId as Id<"growthEvents">, status });
      toast.success(status === "contacted" ? "Marked as contacted." : "Reply closed.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update that reply.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="glass-card rounded-2xl border border-emerald-200/50 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-muted-foreground">
            Fast replies · 10-minute target
          </p>
          <h2 className="mt-1 text-xl font-extrabold text-foreground">A tap is not a conversation yet.</h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
            Every WhatsApp tap sends an alert to your registered number. Open the chat, reply like a human,
            and mark it handled here. A tap only becomes a sale when the customer presses Send and you answer.
          </p>
        </div>
        <span className={`rounded-full px-3 py-1 text-[10px] font-extrabold uppercase tracking-wide ${
          fresh.length > 0 ? "bg-amber-500/15 text-amber-800" : "bg-emerald-500/10 text-emerald-700"
        }`}>
          {fresh.length > 0 ? `${fresh.length} waiting` : "Queue clear"}
        </span>
      </div>

      {items.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-white/70 bg-white/30 p-4 text-xs text-muted-foreground">
          No WhatsApp taps in the last seven days. Once a campaign is live, every tap lands here and on your phone.
        </div>
      ) : (
        <div className="mt-4 space-y-2">
          {items.slice(0, 8).map((item) => {
            const minutes = Math.max(0, Math.floor((Date.now() - item.createdAt) / 60000));
            const late = item.replyStatus === "new" && minutes >= 10;
            return (
              <div key={item.eventId} className={`rounded-xl border p-3 ${
                late ? "border-rose-200/80 bg-rose-50/60" : "border-white/70 bg-white/40"
              }`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-extrabold text-foreground">{item.productName}</p>
                      <span className={`rounded-full px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide ${
                        item.replyStatus === "new"
                          ? late
                            ? "bg-rose-500/15 text-rose-700"
                            : "bg-amber-500/15 text-amber-700"
                          : "bg-emerald-500/10 text-emerald-700"
                      }`}>
                        {item.replyStatus === "new" ? (late ? "Past 10 min" : "New tap") : item.replyStatus}
                      </span>
                    </div>
                    <p className="mt-1 text-[10px] font-medium text-muted-foreground">
                      {item.campaignCode} · {minutes < 1 ? "just now" : `${minutes}m ago`}
                    </p>
                  </div>
                  <CopyAction
                    value={item.firstReply}
                    label="Copy first reply"
                    className="border border-emerald-200/70 bg-white/80 text-emerald-800 hover:bg-white"
                  />
                </div>
                {item.replyStatus === "new" ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handle(item.eventId, "contacted")}
                      disabled={busy === item.eventId}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0b4a3f] px-3 py-1.5 text-[10px] font-extrabold text-white disabled:opacity-60"
                    >
                      {busy === item.eventId ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                      I replied
                    </button>
                    <button
                      type="button"
                      onClick={() => handle(item.eventId, "closed")}
                      disabled={busy === item.eventId}
                      className="rounded-lg border border-white/80 bg-white/60 px-3 py-1.5 text-[10px] font-extrabold text-muted-foreground disabled:opacity-60"
                    >
                      Close
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ReferralPanel({
  referral,
}: {
  referral: Extract<Workspace, { premium: true }>["referral"];
}) {
  const updateReward = useMutation(api.miniStore.updateReferralReward);
  const [reward, setReward] = useState(referral?.reward ?? "");
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setReward(referral?.reward ?? "");
  }, [referral?.reward]);

  if (!referral?.link) return null;

  async function save() {
    setSaving(true);
    try {
      await updateReward({ reward });
      toast.success("Referral reward saved.", {
        description: "Your share link stays the same. The reward is confirmed in WhatsApp, not by changing a price.",
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the referral reward.");
    } finally {
      setSaving(false);
    }
  }

  async function copy() {
    if (!referral?.link) return;
    try {
      await navigator.clipboard.writeText(referral.link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Your browser blocked clipboard access. Select the link and copy it manually.");
    }
  }

  return (
    <section className="glass-card rounded-2xl p-5">
      <div className="flex items-center gap-2">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600">
          <Share2 className="h-4 w-4 text-white" />
        </div>
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">Referral loop</p>
          <h2 className="text-base font-extrabold text-foreground">Let customers bring customers.</h2>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <div className="rounded-xl border border-white/60 bg-white/40 p-2.5 text-center">
          <p className="text-lg font-extrabold text-foreground">{referral.visits}</p>
          <p className="text-[9px] font-bold uppercase tracking-wide text-muted-foreground">visits</p>
        </div>
        <div className="rounded-xl border border-white/60 bg-white/40 p-2.5 text-center">
          <p className="text-lg font-extrabold text-foreground">{referral.last30Visits}</p>
          <p className="text-[9px] font-bold uppercase tracking-wide text-muted-foreground">last 30d</p>
        </div>
        <div className="rounded-xl border border-white/60 bg-white/40 p-2.5 text-center">
          <p className="text-lg font-extrabold text-foreground">{referral.orderTaps}</p>
          <p className="text-[9px] font-bold uppercase tracking-wide text-muted-foreground">order taps</p>
        </div>
      </div>
      <p className="mt-3 break-all rounded-xl border border-white/60 bg-white/40 p-2.5 text-[10px] font-semibold text-[#245b82]">
        {referral.link}
      </p>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          onClick={copy}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0b4a3f] px-3 py-2 text-[11px] font-extrabold text-white"
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Copied" : "Copy share link"}
        </button>
        <a
          href={`https://wa.me/?text=${encodeURIComponent(`Shop genuine BF Suma with us. ${referral.reward} when you order on WhatsApp.\n${referral.link}`)}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-200/70 bg-white/70 px-3 py-2 text-[11px] font-extrabold text-emerald-800"
        >
          <Send className="h-3.5 w-3.5" /> Share
        </a>
      </div>
      <label className="mt-3 block text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
        Referral reward (confirmed in chat)
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          value={reward}
          onChange={(event) => setReward(event.target.value)}
          maxLength={120}
          placeholder="A small thank-you gift on your first order"
          className="h-9 min-w-0 flex-1 rounded-lg border border-white/70 bg-white/70 px-2.5 text-xs font-medium text-foreground outline-none focus:border-emerald-400"
        />
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="rounded-lg border border-white/70 bg-white/70 px-3 text-[10px] font-extrabold text-foreground disabled:opacity-60"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Save"}
        </button>
      </div>
      <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
        A referral counts when the shared link opens your store. It is not a sale until the customer orders.
      </p>
    </section>
  );
}

function HolidayPanel({
  holiday,
}: {
  holiday: Extract<Workspace, { premium: true }>["holiday"];
}) {
  const update = useMutation(api.sumaGrowth.updateHolidaySettings);
  const [enabled, setEnabled] = useState(holiday?.autoHolidayOffers ?? false);
  const [discount, setDiscount] = useState(holiday?.discountPercent ?? 10);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEnabled(holiday?.autoHolidayOffers ?? false);
    setDiscount(holiday?.discountPercent || 10);
  }, [holiday?.autoHolidayOffers, holiday?.discountPercent]);

  if (!holiday) return null;

  async function save() {
    setSaving(true);
    try {
      await update({ autoHolidayOffers: enabled, holidayDiscountPercent: discount });
      toast.success("Holiday offers saved.", {
        description: "Only an immune booster or one of the three coffees is eligible. Your storefront price never changes.",
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save holiday offers.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="glass-card rounded-2xl p-5">
      <div className="flex items-center gap-2">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-orange-500">
          <Gift className="h-4 w-4 text-white" />
        </div>
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">Holiday lane</p>
          <h2 className="text-base font-extrabold text-foreground">A reason to message on holidays.</h2>
        </div>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
        {holiday.next
          ? `${holiday.next.name} is ${holiday.next.daysUntil === 0 ? "today" : `in ${holiday.next.daysUntil} day${holiday.next.daysUntil === 1 ? "" : "s"}`}.`
          : "No fixed-date holiday in the next year."}
        {" "}The post uses a different immune booster or one of the Ginseng, Cordyceps and Reishi coffees when available.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-1 text-[9px] font-extrabold uppercase tracking-wide ${
          holiday.readyProducts.length > 0 ? "bg-emerald-500/10 text-emerald-700" : "bg-rose-500/10 text-rose-700"
        }`}>
          {holiday.readyProducts.length > 0
            ? `${holiday.readyProducts.length} eligible product${holiday.readyProducts.length === 1 ? "" : "s"}`
            : "No eligible product"}
        </span>
        {holiday.scheduledPosts > 0 ? (
          <span className="rounded-full bg-sky-500/10 px-2.5 py-1 text-[9px] font-extrabold uppercase tracking-wide text-sky-700">
            {holiday.scheduledPosts} holiday post{holiday.scheduledPosts === 1 ? "" : "s"} queued
          </span>
        ) : null}
      </div>
      {holiday.readyProducts.length > 0 ? (
        <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
          {holiday.readyProducts.map((product) => product.name).join(" · ")}
        </p>
      ) : (
        <p className="mt-2 rounded-lg border border-amber-200/70 bg-amber-50/70 p-2 text-[10px] font-semibold text-amber-900">
          Add an Immune Booster category product or a Ginseng, Cordyceps or Reishi coffee to this store first.
        </p>
      )}
      <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-white/60 bg-white/40 p-2.5">
        <div>
          <p className="text-[11px] font-extrabold text-foreground">Daily holiday autopilot</p>
          <p className="text-[9px] text-muted-foreground">Owner opt-in · no price change</p>
        </div>
        <button
          type="button"
          onClick={() => setEnabled((value) => !value)}
          aria-pressed={enabled}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${enabled ? "bg-emerald-500" : "bg-slate-300"}`}
        >
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${enabled ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <label className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground" htmlFor="holiday-discount">
          Discount
        </label>
        <input
          id="holiday-discount"
          type="number"
          min={1}
          max={50}
          value={discount}
          onChange={(event) => setDiscount(Number(event.target.value))}
          className="h-8 w-20 rounded-lg border border-white/70 bg-white/70 px-2 text-xs font-bold text-foreground outline-none focus:border-emerald-400"
        />
        <span className="text-xs font-bold text-muted-foreground">%</span>
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="ml-auto rounded-lg bg-[#0b4a3f] px-3 py-1.5 text-[10px] font-extrabold text-white disabled:opacity-60"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Save"}
        </button>
      </div>
      <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
        The discount is written into the post and confirmed in WhatsApp. It does not change your storefront price.
        Facebook/Instagram can autopost; WhatsApp Status still needs one tap from you because WhatsApp has no status API.
      </p>
    </section>
  );
}

function BestTimePanel({
  postingTime,
}: {
  postingTime: Extract<Workspace, { premium: true }>["postingTime"];
}) {
  const review = useMutation(api.sumaGrowth.reviewMyPostingTime);
  const paperclip = useQuery(api.paperclipStore.getStatus);
  const [busy, setBusy] = useState(false);
  if (!postingTime) return null;

  const statusStyle =
    postingTime.status === "stable"
      ? "bg-emerald-500/15 text-emerald-800"
      : postingTime.status === "testing"
        ? "bg-amber-500/15 text-amber-800"
        : "bg-sky-500/15 text-sky-800";
  const reviewDate = postingTime.nextReviewAt
    ? new Date(postingTime.nextReviewAt).toLocaleDateString("en-KE", {
        weekday: "short",
        day: "numeric",
        month: "short",
      })
    : null;

  async function runReview() {
    setBusy(true);
    try {
      const result = (await review({})) as { label?: string; changed?: boolean; moved?: number };
      toast.success("Best-time employee reviewed your data.", {
        description: result.changed
          ? `Moved the daily slot to ${result.label ?? "the best measured time"} and rescheduled ${result.moved ?? 0} future post${result.moved === 1 ? "" : "s"}.`
          : `Kept ${result.label ?? "the current slot"}. It needs more measured posts before changing again.`,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not review the posting time.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="glass-card overflow-hidden rounded-2xl border border-sky-200/50">
      <div className="grid gap-0 lg:grid-cols-[0.8fr_1.2fr]">
        <div className="bg-gradient-to-br from-[#062f2b] via-[#0b4a3f] to-[#0a2a3a] p-5 text-white sm:p-6">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10">
              <Clock className="h-4 w-4 text-amber-200" />
            </div>
            <div>
              <p className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-emerald-200">
                Best-time AI employee
              </p>
              <p className="text-[10px] text-emerald-100/65">Native daily runtime · Africa/Nairobi</p>
            </div>
          </div>
          <p className="mt-4 text-4xl font-black tracking-tight">{postingTime.label}</p>
          <p className="mt-1 text-xs leading-relaxed text-emerald-50/75">
            The daily campaign and the holiday lane follow this slot. The employee reads measured
            views and WhatsApp clicks, then moves the hour when it underperforms.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2.5 py-1 text-[9px] font-extrabold uppercase tracking-wide ${statusStyle}`}>
              {postingTime.status}
            </span>
            <span className="rounded-full bg-white/10 px-2.5 py-1 text-[9px] font-bold text-emerald-50/75">
              {postingTime.source === "paperclip"
                ? "Paperclip decision"
                : postingTime.source === "performance"
                  ? "Learning from your data"
                  : "Starting default"}
            </span>
            {postingTime.attempts > 0 ? (
              <span className="rounded-full bg-white/10 px-2.5 py-1 text-[9px] font-bold text-emerald-50/75">
                {postingTime.attempts} adjustment{postingTime.attempts === 1 ? "" : "s"}
              </span>
            ) : null}
            {paperclip?.configured ? (
              <span className="rounded-full bg-emerald-400/15 px-2.5 py-1 text-[9px] font-bold text-emerald-100">
                Paperclip connected
              </span>
            ) : null}
          </div>
        </div>
        <div className="flex flex-col justify-between p-5 sm:p-6">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-muted-foreground">
                  Why this hour
                </p>
                <p className="mt-1 text-sm font-semibold leading-relaxed text-foreground/85">
                  {postingTime.reason}
                </p>
              </div>
              <button
                type="button"
                onClick={runReview}
                disabled={busy}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-sky-200/80 bg-sky-50 px-3 py-2 text-[10px] font-extrabold text-sky-800 transition-colors hover:bg-sky-100 disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                Review now
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: "Measured posts", value: String(postingTime.samples) },
                { label: "Views", value: postingTime.views.toLocaleString("en-KE") },
                { label: "WhatsApp taps", value: String(postingTime.taps) },
                { label: "Click rate", value: `${postingTime.ctr.toFixed(1)}%` },
              ].map((item) => (
                <div key={item.label} className="rounded-xl border border-white/70 bg-white/40 p-2.5">
                  <p className="text-[9px] font-bold uppercase tracking-wide text-muted-foreground">{item.label}</p>
                  <p className="mt-1 text-sm font-extrabold text-foreground">{item.value}</p>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-muted-foreground">
              Target: {postingTime.targetCtr.toFixed(1)}% click rate. {postingTime.samples < 3
                ? "The employee needs at least 3 measured posts before it changes the slot."
                : `Next automatic review: ${reviewDate ?? "tomorrow morning"}.`}{" "}
              A view with no measurement is ignored, never counted as a failure.
            </p>
            {paperclip?.configured ? (
              <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
                {paperclip.recentTasks[0]
                  ? `Paperclip task: ${paperclip.recentTasks[0].status} · ${paperclip.recentTasks[0].dateKey}${
                      paperclip.recentTasks[0].error
                        ? ` · ${paperclip.recentTasks[0].error}`
                        : ""
                    }`
                  : "Paperclip is connected. The next daily review will create a task."}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}

function PaidAdsPanel({ campaign }: { campaign?: Campaign }) {
  const navigate = useNavigate();
  const angle = campaign?.adAngles?.[0];
  return (
    <section className="glass-card rounded-2xl p-5">
      <div className="flex items-center gap-2">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-blue-600">
          <Megaphone className="h-4 w-4 text-white" />
        </div>
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">Paid reach</p>
          <h2 className="text-base font-extrabold text-foreground">When you are ready to spend.</h2>
        </div>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
        Organic autopilot stays free. A paid ad is optional: pick a product, budget and place in the Ad Manager,
        review the ad, then launch it yourself. Nothing spends automatically.
      </p>
      {angle ? (
        <div className="mt-3 rounded-xl border border-white/60 bg-white/40 p-2.5">
          <p className="text-[9px] font-extrabold uppercase tracking-wide text-muted-foreground">Best starting angle</p>
          <p className="mt-1 text-xs font-bold text-foreground">{angle.angle}</p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">{angle.audience}</p>
          <p className="mt-1 text-[11px] italic text-foreground/70">“{angle.hook}”</p>
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => navigate("/dashboard?tab=ads")}
        className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-200/80 bg-sky-50 px-3 py-2.5 text-[11px] font-extrabold text-sky-800 transition-colors hover:bg-sky-100"
      >
        Open Ad Manager <ArrowUpRight className="h-3.5 w-3.5" />
      </button>
      <p className="mt-2 text-[10px] text-muted-foreground">
        For the first few Premium accounts, the same four-step Ad Manager is the concierge path. No new spend without your approval.
      </p>
    </section>
  );
}

function CampaignWorkspace({
  campaign,
  deciding,
  onDecide,
}: {
  campaign: Campaign;
  deciding: boolean;
  onDecide: (id: string, decision: "approve" | "reject") => void;
}) {
  const [tab, setTab] = useState<Tab>("kit");
  const setAutopilot = useMutation(api.sumaGrowth.setCampaignAutopilot);
  const [autopilotBusy, setAutopilotBusy] = useState(false);
  const a = campaign.attribution ?? EMPTY_ATTRIBUTION;
  const kit = campaign.whatsappKit;
  const captionWithLink = `${campaign.caption}\n\n${campaign.trackingUrl}`;
  const shareToWhatsApp = `https://wa.me/?text=${encodeURIComponent(
    `${campaign.offerHeadline ?? campaign.objective}\n\n${campaign.offerSubheadline ?? campaign.audience}\n\n${campaign.trackingUrl}`,
  )}`;
  const tabs: Array<{ id: Tab; label: string; icon: typeof Rocket }> = [
    { id: "kit", label: "Launch kit", icon: Rocket },
    { id: "plan", label: "7-day sprint", icon: CalendarDays },
    { id: "whatsapp", label: "WhatsApp", icon: MessageCircle },
    { id: "page", label: "Offer page", icon: Globe2 },
    { id: "strategy", label: "Strategy", icon: Target },
  ];

  return (
    <section id="campaign-workspace" className="glass-card overflow-hidden rounded-3xl">
      <div className="border-b border-white/60 bg-gradient-to-br from-[#062f2b] via-[#0b4a3f] to-[#0a2a3a] p-5 text-white sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-200">
                Selected selling system
              </p>
              <StatusBadge campaign={campaign} />
            </div>
            <h2 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">
              {campaign.productName}
            </h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-emerald-50/75">
              {campaign.offerHeadline ?? campaign.objective}
            </p>
            <p className="mt-3 text-[11px] font-medium text-emerald-100/60">
              {campaign.campaignCode} · created {ago(campaign.createdAt)}
              {campaign.launchedAt ? ` · first visit ${ago(campaign.launchedAt)}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={offerPath(campaign.trackingUrl)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-[11px] font-bold text-white transition-colors hover:bg-white/15"
            >
              <Globe2 className="h-3.5 w-3.5" /> Open offer page <ArrowUpRight className="h-3 w-3" />
            </a>
            <CopyAction
              value={campaign.trackingUrl}
              label="Copy link"
              className="border border-white/20 bg-white/10 text-white hover:bg-white/15"
            />
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          {campaign.status === "pending_approval" ? (
            <>
              <Button
                size="sm"
                onClick={() => onDecide(campaign._id, "approve")}
                disabled={deciding}
                className="h-9 rounded-xl bg-gradient-to-r from-amber-300 to-orange-400 text-[#1c1204] hover:from-amber-200 hover:to-orange-300"
              >
                {deciding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                Approve & make public
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onDecide(campaign._id, "reject")}
                disabled={deciding}
                className="h-9 rounded-xl border-white/20 bg-transparent text-rose-100 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" /> Reject
              </Button>
            </>
          ) : null}
          {campaign.status === "approved" ? (
            <a
              href={shareToWhatsApp}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-400/15 px-3 text-[11px] font-bold text-emerald-100 transition-colors hover:bg-emerald-400/25"
            >
              <Send className="h-3.5 w-3.5" /> Share on WhatsApp
            </a>
          ) : null}
          <span className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[10px] font-bold text-emerald-50/65">
            {campaign.budgetKes > 0
              ? `${kes(campaign.budgetKes)} suggested · spend needs approval`
              : "$0 campaign · no ad spend"}
          </span>
        </div>

        {campaign.status === "approved" ? (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-white/15 bg-white/5 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full ${campaign.autoPosting ? "bg-emerald-300" : "bg-amber-300"}`} />
              <span className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-emerald-50/80">
                {campaign.autoPosting ? "Daily $0 organic autopilot on" : "Daily $0 organic autopilot paused"}
              </span>
            </div>
            <span className="text-[10px] text-emerald-100/60">
              {campaign.autopilotPosts?.scheduled ?? 0} scheduled · {campaign.autopilotPosts?.published ?? 0} published
            </span>
            <button
              type="button"
              onClick={async () => {
                setAutopilotBusy(true);
                try {
                  await setAutopilot({ campaignId: campaign._id as Id<"growthCampaigns">, enabled: !campaign.autoPosting });
                  toast.success(campaign.autoPosting ? "Organic autopilot paused." : "Organic autopilot resumed.");
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : "Could not update autopilot.");
                } finally {
                  setAutopilotBusy(false);
                }
              }}
              disabled={autopilotBusy}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1.5 text-[10px] font-extrabold text-white disabled:opacity-60"
            >
              {autopilotBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
              {campaign.autoPosting ? "Pause" : "Resume"}
            </button>
            {campaign.autoPostingError ? (
              <p className="w-full text-[10px] font-semibold text-amber-200">{campaign.autoPostingError}</p>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="border-b border-white/60 bg-white/30 px-3 py-2 sm:px-5">
        <div className="flex gap-1 overflow-x-auto">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-bold transition-colors ${
                tab === id
                  ? "bg-[#0b4a3f] text-white shadow-sm"
                  : "text-muted-foreground hover:bg-white/60 hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>
      </div>

      <div className="p-5 sm:p-6">
        {tab === "kit" ? (
          <div className="space-y-5">
            <div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
              <div className="overflow-hidden rounded-2xl border border-emerald-200/60 bg-gradient-to-br from-emerald-50 via-white to-sky-50 p-5 sm:p-6">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-700">
                  The offer
                </p>
                <h3 className="mt-2 text-2xl font-extrabold leading-tight tracking-tight text-foreground">
                  {campaign.offerHeadline ?? campaign.objective}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {campaign.offerSubheadline ?? campaign.audience}
                </p>
                <div className="mt-4 space-y-2">
                  {(campaign.landingBenefits ?? []).slice(0, 3).map((benefit) => (
                    <p key={benefit} className="flex items-start gap-2 text-xs leading-relaxed text-foreground/80">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /> {benefit}
                    </p>
                  ))}
                </div>
                <div className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#0b4a3f] px-4 py-2.5 text-xs font-extrabold text-white">
                  <MessageCircle className="h-4 w-4" /> {campaign.offerCta ?? "Chat on WhatsApp"}
                </div>
              </div>

              <div className="rounded-2xl border border-amber-200/60 bg-amber-50/60 p-5">
                <div className="flex items-center gap-2">
                  <Target className="h-4 w-4 text-amber-700" />
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-amber-800">
                    Your next move
                  </p>
                </div>
                <p className="mt-2 text-sm font-semibold leading-relaxed text-amber-950">
                  {nextMove(campaign)}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <CopyAction
                    value={captionWithLink}
                    label="Copy caption + link"
                    className="border border-amber-300/70 bg-white/80 text-amber-900 hover:bg-white"
                  />
                  <CopyAction
                    value={campaign.trackingUrl}
                    label="Copy offer link"
                    className="border border-amber-300/70 bg-white/80 text-amber-900 hover:bg-white"
                  />
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-amber-900/65">
                  Approving this campaign arms the daily organic autopilot on your connected
                  Facebook/Instagram. You can pause it above. Paid spend still needs a separate
                  approval. The offer page records real visits and taps — never a fake sale.
                </p>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-white/60 bg-white/40 p-4">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Launch step 1</p>
                <p className="mt-1 text-sm font-extrabold text-foreground">Approve the copy</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  Check the product facts and the promise. Only you can unlock the public link.
                </p>
              </div>
              <div className="rounded-2xl border border-white/60 bg-white/40 p-4">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Launch step 2</p>
                <p className="mt-1 text-sm font-extrabold text-foreground">Share the offer link</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  Put it in a post, a status or a direct chat. One clear CTA, one link.
                </p>
              </div>
              <div className="rounded-2xl border border-white/60 bg-white/40 p-4">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Launch step 3</p>
                <p className="mt-1 text-sm font-extrabold text-foreground">Reply like a human</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  Use the WhatsApp kit. Ask first, recommend only what fits, confirm the order.
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-white/60 bg-white/35 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-muted-foreground">
                  Main post · ready to paste
                </p>
                <CopyAction
                  value={captionWithLink}
                  label="Copy post"
                  className="border border-white/70 bg-white/70 text-foreground hover:bg-white"
                />
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground/85">
                {campaign.caption}
              </p>
              <p className="mt-2 text-[11px] font-semibold text-[#0b6b58]">{campaign.hashtags.join(" ")}</p>
            </div>
          </div>
        ) : null}

        {tab === "plan" ? (
          <div>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-muted-foreground">Seven-day launch sprint</p>
                <h3 className="mt-1 text-xl font-extrabold text-foreground">One action a day. No random posting.</h3>
              </div>
              <span className="rounded-full border border-emerald-200/70 bg-emerald-500/10 px-3 py-1 text-[10px] font-bold text-emerald-700">
                {campaign.contentPlan?.length ?? 0} ready-to-paste posts
              </span>
            </div>
            {campaign.contentPlan && campaign.contentPlan.length > 0 ? (
              <div className="mt-4 space-y-3">
                {campaign.contentPlan.map((item) => (
                  <div key={item.day} className="rounded-2xl border border-white/60 bg-white/40 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-start gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0b4a3f] text-xs font-extrabold text-white">
                          {String(item.day).padStart(2, "0")}
                        </span>
                        <div>
                          <p className="text-xs font-extrabold text-foreground">{item.hook}</p>
                          <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                            {channelLabel(item.channel)} · {item.format}
                          </p>
                        </div>
                      </div>
                      <CopyAction
                        value={`${item.caption}\n\n${item.cta}\n\n${campaign.trackingUrl}`}
                        label="Copy post"
                        className="border border-white/70 bg-white/70 text-foreground hover:bg-white"
                      />
                    </div>
                    <p className="mt-3 whitespace-pre-wrap text-xs leading-relaxed text-foreground/80">{item.caption}</p>
                    <p className="mt-2 text-[11px] font-bold text-[#0b6b58]">CTA: {item.cta}</p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-4 rounded-2xl border border-dashed border-white/70 bg-white/30 p-6 text-center">
                <CalendarDays className="mx-auto h-7 w-7 text-muted-foreground/60" />
                <p className="mt-2 text-sm font-semibold text-foreground">This draft predates the launch kit.</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Run a new cycle to generate the seven-day sprint. The old campaign stays here for its history.
                </p>
              </div>
            )}
          </div>
        ) : null}

        {tab === "whatsapp" ? (
          <div>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-muted-foreground">WhatsApp sales desk</p>
                <h3 className="mt-1 text-xl font-extrabold text-foreground">The conversation after the tap.</h3>
              </div>
              <span className="rounded-full border border-emerald-200/70 bg-emerald-500/10 px-3 py-1 text-[10px] font-bold text-emerald-700">
                Human sends every message
              </span>
            </div>
            {kit ? (
              <div className="mt-4 space-y-3">
                {[
                  ["First reply", kit.firstReply],
                  ["Qualify the need", kit.qualify],
                  ["Make the offer", kit.offer],
                  ["Follow up", kit.followUp],
                  ["Close the order", kit.close],
                ].map(([label, content]) => (
                  <div key={label} className="rounded-2xl border border-white/60 bg-white/40 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
                      <CopyAction
                        value={content}
                        label="Copy"
                        className="border border-white/70 bg-white/70 text-foreground hover:bg-white"
                      />
                    </div>
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground/85">{content}</p>
                  </div>
                ))}
                <div className="rounded-2xl border border-white/60 bg-white/40 p-4">
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">
                    Objection handling
                  </p>
                  <div className="mt-2 space-y-2">
                    {kit.objections.map((item, index) => (
                      <details key={`${item.objection}-${index}`} className="rounded-xl border border-white/70 bg-white/50 p-3">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-extrabold text-foreground">
                          {item.objection}
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        </summary>
                        <div className="mt-2 flex items-start justify-between gap-2 border-t border-white/60 pt-2">
                          <p className="text-xs leading-relaxed text-muted-foreground">{item.response}</p>
                          <CopyAction
                            value={item.response}
                            label="Copy"
                            className="shrink-0 border border-white/70 bg-white/70 text-foreground hover:bg-white"
                          />
                        </div>
                      </details>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 rounded-2xl border border-dashed border-white/70 bg-white/30 p-6">
                <p className="text-sm font-semibold text-foreground">The older follow-up script is still here.</p>
                <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">{campaign.salesFollowUp}</p>
              </div>
            )}
            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
              Never diagnose, promise a cure or pressure a buyer. Ask what they want to improve, share only the supplied product facts, and confirm the order in the chat.
            </p>
          </div>
        ) : null}

        {tab === "page" ? (
          <div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
            <div className="overflow-hidden rounded-2xl border border-white/70 bg-gradient-to-br from-[#eaf4fb] to-white p-5 sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full bg-white px-3 py-1 text-[10px] font-extrabold uppercase tracking-wide text-[#245b82] shadow-sm">
                  Offer page preview
                </span>
                <span className="text-[10px] font-bold text-[#7894a8]">{campaign.campaignCode}</span>
              </div>
              <p className="mt-6 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#6f9abd]">A personal offer</p>
              <h3 className="mt-2 text-2xl font-extrabold leading-tight tracking-tight text-[#17324a]">
                {campaign.offerHeadline ?? campaign.objective}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#5f7d92]">
                {campaign.offerSubheadline ?? campaign.audience}
              </p>
              <div className="mt-4 space-y-2">
                {(campaign.landingBenefits ?? []).map((benefit) => (
                  <p key={benefit} className="flex items-start gap-2 text-xs leading-relaxed text-[#46677d]">
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#245b82]" /> {benefit}
                  </p>
                ))}
              </div>
              <div className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#245b82] px-4 py-2.5 text-xs font-extrabold text-white">
                <MessageCircle className="h-4 w-4" /> {campaign.offerCta ?? "Chat on WhatsApp"}
              </div>
            </div>
            <div className="space-y-4">
              <div className="rounded-2xl border border-white/60 bg-white/40 p-4">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">The public page</p>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  This is a real, mobile-first page with the product facts, price, offer, FAQ and a direct WhatsApp CTA. It records page views, WhatsApp taps and store taps as first-party events.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <a
                    href={offerPath(campaign.trackingUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#245b82] px-3 py-2 text-[11px] font-bold text-white"
                  >
                    Open live page <ArrowUpRight className="h-3 w-3" />
                  </a>
                  <CopyAction
                    value={campaign.trackingUrl}
                    label="Copy link"
                    className="border border-white/70 bg-white/70 text-foreground hover:bg-white"
                  />
                </div>
              </div>
              <div className="rounded-2xl border border-white/60 bg-white/40 p-4">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">FAQ on the page</p>
                <div className="mt-2 space-y-2">
                  {(campaign.faq ?? []).slice(0, 4).map((item, index) => (
                    <details key={`${item.question}-${index}`} className="rounded-xl border border-white/70 bg-white/50 p-3">
                      <summary className="cursor-pointer list-none text-xs font-bold text-foreground">{item.question}</summary>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{item.answer}</p>
                    </details>
                  ))}
                  {(!campaign.faq || campaign.faq.length === 0) ? (
                    <p className="text-xs text-muted-foreground">Run a new cycle to generate the page FAQ.</p>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {tab === "strategy" ? (
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-2xl border border-white/60 bg-white/40 p-4 md:col-span-2">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">Market brief</p>
              <p className="mt-2 text-sm leading-relaxed text-foreground/80">{campaign.marketBrief}</p>
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{campaign.audience}</p>
            </div>
            <div className="rounded-2xl border border-white/60 bg-white/40 p-4">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">SEO</p>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{campaign.seoRecommendation}</p>
              {campaign.seoKeywords && campaign.seoKeywords.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {campaign.seoKeywords.map((keyword) => (
                    <span key={keyword} className="rounded-full bg-sky-500/10 px-2 py-1 text-[10px] font-bold text-sky-700">
                      {keyword}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="rounded-2xl border border-white/60 bg-white/40 p-4">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">Paid ads</p>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{campaign.paidAdsRecommendation}</p>
              <p className="mt-2 text-[11px] font-bold text-amber-700">{kes(campaign.budgetKes)} suggested · no spend without approval</p>
            </div>
            {campaign.adAngles && campaign.adAngles.length > 0 ? (
              <div className="rounded-2xl border border-white/60 bg-white/40 p-4 md:col-span-2">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">Three testable ad angles</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  {campaign.adAngles.map((angle, index) => (
                    <div key={`${angle.angle}-${index}`} className="rounded-xl border border-white/70 bg-white/50 p-3">
                      <p className="text-[11px] font-extrabold text-foreground">{angle.angle}</p>
                      <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{angle.audience}</p>
                      <p className="mt-2 text-[11px] leading-relaxed text-foreground/70">“{angle.hook}”</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="rounded-2xl border border-white/60 bg-white/40 p-4">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">Success metric</p>
              <p className="mt-2 text-xs leading-relaxed text-foreground/80">{campaign.successMetric}</p>
            </div>
            <div className="rounded-2xl border border-white/60 bg-white/40 p-4">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">Compliance</p>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{campaign.complianceNotes}</p>
            </div>
          </div>
        ) : null}
      </div>

      <div className="border-t border-white/60 bg-white/25 px-5 py-4 sm:px-6">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ["Offer views", a.pageViews, "unique browsers"],
            ["WhatsApp taps", a.whatsappTaps, "offer CTA"],
            ["Store taps", a.storeTaps, "full-store visits"],
            ["Order taps", a.orderTaps, "order buttons"],
          ].map(([label, value, hint]) => (
            <div key={String(label)} className="rounded-xl border border-white/60 bg-white/40 px-3 py-2.5">
              <p className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-muted-foreground">{label}</p>
              <p className="mt-1 text-lg font-extrabold text-foreground">{value}</p>
              <p className="text-[9px] text-muted-foreground">{hint}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function CampaignHistory({
  campaigns,
  selectedId,
  onSelect,
}: {
  campaigns: Campaign[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (campaigns.length === 0) return null;
  return (
    <section className="glass-card rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-muted-foreground">Campaign ledger</p>
          <h2 className="mt-1 text-xl font-extrabold text-foreground">Every offer, every result.</h2>
        </div>
        <span className="text-[11px] text-muted-foreground">{campaigns.length} campaigns</span>
      </div>
      <div className="mt-4 space-y-2">
        {campaigns.map((campaign) => {
          const a = campaign.attribution ?? EMPTY_ATTRIBUTION;
          const active = campaign._id === selectedId;
          return (
            <button
              key={campaign._id}
              type="button"
              onClick={() => onSelect(campaign._id)}
              className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-left transition-colors ${
                active
                  ? "border-emerald-300/80 bg-emerald-50/70"
                  : "border-white/60 bg-white/35 hover:bg-white/60"
              }`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-xs font-extrabold text-foreground">{campaign.productName}</p>
                  <StatusBadge campaign={campaign} />
                </div>
                <p className="mt-1 text-[10px] text-muted-foreground">
                  {ago(campaign.createdAt)} ·{" "}
                  {campaign.budgetKes > 0
                    ? `${kes(campaign.budgetKes)} budget`
                    : "$0 organic campaign"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-3 text-[10px] font-bold text-muted-foreground">
                <span>{a.pageViews} views</span>
                <span>{a.whatsappTaps} WhatsApp taps</span>
                <span>{a.orderTaps} order taps</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export default function SumaGrowthTab() {
  const workspace = useQuery(api.sumaGrowth.getWorkspace, {}) as Workspace | undefined;
  const navigate = useNavigate();
  const runCycle = useAction(api.sumaGrowth.runGrowthCycle);
  const approveCampaign = useMutation(api.sumaGrowth.approveCampaign);
  const rejectCampaign = useMutation(api.sumaGrowth.rejectCampaign);

  const [productId, setProductId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [deciding, setDeciding] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const campaigns = useMemo(
    () => (workspace && workspace.premium ? workspace.campaigns : []),
    [workspace],
  );
  const products = useMemo(
    () => (workspace && workspace.premium ? workspace.products : []),
    [workspace],
  );
  const effectiveProductId =
    productId && products.some((product) => product.id === productId)
      ? productId
      : workspace && workspace.premium
        ? (workspace.selectedProductId ?? products[0]?.id ?? null)
        : null;
  const pending = useMemo(
    () => campaigns.filter((campaign) => campaign.status === "pending_approval"),
    [campaigns],
  );

  async function handleRun() {
    if (!effectiveProductId || running) return;
    setRunning(true);
    try {
      const result = await runCycle({ productId: effectiveProductId as Id<"products"> });
      setSelectedId(result.campaignId);
      if (result.autoApproved) {
        toast.success(`${result.productName} is auto-approved`, {
          description: "The $0 campaign is armed. The campaign card shows its posting status and anything still needed. No ad spend was authorised.",
        });
      } else {
        toast.success(`Launch kit ready for ${result.productName}`, {
          description: "Offer page, seven-day sprint, WhatsApp playbook and ad angles are waiting for your approval.",
        });
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "The growth cycle could not finish. Please try again.",
      );
    } finally {
      setRunning(false);
    }
  }

  async function handleDecide(id: string, decision: "approve" | "reject") {
    setDeciding(id);
    try {
      if (decision === "approve") {
        await approveCampaign({ campaignId: id as Id<"growthCampaigns"> });
        toast.success("Campaign approved. The offer page is public.", {
          description: "Copy the offer link and share it where your buyers already are.",
        });
      } else {
        await rejectCampaign({ campaignId: id as Id<"growthCampaigns"> });
        toast.success("Campaign rejected. It stays in the ledger for learning.");
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "That decision did not go through.",
      );
    } finally {
      setDeciding(null);
    }
  }

  if (workspace === undefined) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-56 rounded-3xl bg-white/25" />
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {[1, 2, 3, 4].map((i) => <div key={i} className="glass-card h-28 rounded-2xl" />)}
        </div>
        <div className="glass-card h-80 rounded-2xl" />
      </div>
    );
  }

  if (!workspace.premium) {
    return (
      <motion.div variants={fadeIn} initial="hidden" animate="visible" className="glass-card rounded-3xl border border-amber-300/40 p-8 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 shadow-lg shadow-amber-500/20">
          <Brain className="h-7 w-7 text-white" />
        </div>
        <h2 className="mt-4 text-2xl font-extrabold text-foreground">SumaGrowth AI is a Premium growth machine</h2>
        <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
          Seven specialists turn your real storefront, products and performance into a
          complete offer, a seven-day selling sprint and the WhatsApp conversation that
          closes the sale. Upgrade to Premium to put them to work.
        </p>
        <Button onClick={() => navigate("/chamber")} className="mt-5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white">
          <Crown className="h-4 w-4" /> Open the Magic Chamber
        </Button>
      </motion.div>
    );
  }

  if (workspace.setupRequired || !workspace.store) {
    return (
      <motion.div variants={fadeIn} initial="hidden" animate="visible" className="space-y-6">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#062f2b] via-[#0b4a3f] to-[#0a2a3a] p-6 text-white sm:p-8">
          <div className="absolute -right-14 -top-16 h-52 w-52 rounded-full bg-emerald-300/20 blur-3xl" />
          <p className="text-[10px] font-extrabold uppercase tracking-[0.22em] text-emerald-200">Premium growth machine</p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight sm:text-4xl">SumaGrowth AI</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-emerald-50/80">
            SumaGrowth reads the store you already run, then turns one product into a
            complete campaign. Add a product to the shelf and the machine can start.
          </p>
        </div>
        <div className="glass-card rounded-2xl p-6">
          <h2 className="text-lg font-bold text-foreground">
            {workspace.store ? "Your storefront needs a product" : "Your storefront is not ready yet"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {workspace.store
              ? "SumaGrowth builds from the products already in your online store. Choose at least one, then come back and build the campaign."
              : "Your online store still needs its details. Open store settings, then choose a product so SumaGrowth can build from it."}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => navigate("/select-products?edit=1")} className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white">
              Choose products
            </Button>
            {!workspace.store ? (
              <Button variant="outline" onClick={() => navigate("/setup-profile")} className="rounded-xl">
                Open store settings
              </Button>
            ) : null}
          </div>
        </div>
      </motion.div>
    );
  }

  const metrics = workspace.metrics;
  const selected = campaigns.find((campaign) => campaign._id === selectedId) ?? campaigns[0];
  const selectedAttribution = selected?.attribution ?? EMPTY_ATTRIBUTION;
  const totalPageViews = campaigns.reduce((sum, campaign) => sum + (campaign.attribution?.pageViews ?? 0), 0);
  const totalWhatsappTaps = campaigns.reduce((sum, campaign) => sum + (campaign.attribution?.whatsappTaps ?? 0), 0);
  const totalOrderTaps = campaigns.reduce((sum, campaign) => sum + (campaign.attribution?.orderTaps ?? 0), 0);
  const latestRun = workspace.runs[0];

  const statCards = [
    {
      label: "Confirmed revenue",
      value: kes(metrics?.confirmedRevenueKes),
      hint: `${metrics?.confirmedPayments ?? 0} completed M-Pesa payments · last ${metrics?.windowDays ?? 30}d`,
      icon: CircleDollarSign,
      accent: "from-emerald-500 to-teal-600",
    },
    {
      label: "Offer page views",
      value: String(totalPageViews),
      hint: "First-party visits across campaign pages · unique browsers",
      icon: Eye,
      accent: "from-sky-500 to-blue-600",
    },
    {
      label: "WhatsApp taps",
      value: String(totalWhatsappTaps),
      hint: "Offer-page CTA taps · not chats or sales",
      icon: MousePointerClick,
      accent: "from-violet-500 to-purple-600",
    },
    {
      label: "Order taps",
      value: String(totalOrderTaps),
      hint: "Order buttons attributed to a campaign code · not confirmed orders",
      icon: ShoppingBag,
      accent: "from-amber-500 to-orange-600",
    },
  ];

  return (
    <motion.div variants={fadeIn} initial="hidden" animate="visible" className="space-y-6">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#062f2b] via-[#0b4a3f] to-[#0a2a3a] p-6 text-white shadow-xl shadow-emerald-950/10 sm:p-8">
        <div className="pointer-events-none absolute -right-16 -top-20 h-72 w-72 rounded-full bg-emerald-300/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-amber-300/10 blur-3xl" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/30 bg-emerald-300/10 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-100">
                <Sparkles className="h-3 w-3" /> Premium · Growth machine
              </span>
              <span className="rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[10px] font-bold text-emerald-50/80">
                {workspace.autoApprove ? "Hands-free $0 autopilot" : "Real data · human approval"}
              </span>
            </div>
            <h1 className="mt-4 text-3xl font-extrabold tracking-tight sm:text-4xl">
              Turn a product into a selling system.
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-emerald-50/80">
              {workspace.businessName} gets a real offer page, a seven-day sales sprint,
              WhatsApp scripts and measured attribution — built from its own storefront and
              numbers, not from thin air.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <a
              href={workspace.storeUrl ?? `/store/${workspace.store.slug}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-xs font-bold text-white transition-colors hover:bg-white/15"
            >
              <Store className="h-3.5 w-3.5" /> View storefront <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
            <Button
              onClick={handleRun}
              disabled={running || !effectiveProductId}
              className="rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 text-[#1c1204] shadow-lg shadow-amber-500/20 hover:from-amber-300 hover:to-orange-400"
            >
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {running ? "Machine is building…" : "Build a growth cycle"}
            </Button>
          </div>
        </div>
        <div className="relative mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] font-medium text-emerald-100/65">
          <span className="inline-flex items-center gap-1.5"><RefreshCw className="h-3.5 w-3.5" /> $0 organic autopilot</span>
          <span className="inline-flex items-center gap-1.5"><Wallet className="h-3.5 w-3.5" /> No auto-spend</span>
          <span className="inline-flex items-center gap-1.5"><Users className="h-3.5 w-3.5" /> No customer spam</span>
          <span className="inline-flex items-center gap-1.5"><Target className="h-3.5 w-3.5" /> {workspace.autoApprove ? "$0 campaigns arm themselves" : "You approve every offer"}</span>
        </div>
      </section>

      <section className="glass-card overflow-hidden rounded-3xl border border-emerald-200/60 p-5 sm:p-6">
        <div className="grid gap-6 lg:grid-cols-[1fr_1.15fr] lg:items-center">
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-700">What SumaGrowth AI is</p>
            <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-foreground">Your growth department, on one screen.</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              It reads the store you already run — products, prices, posts and taps — then
              builds one complete campaign for one product: an offer page, a seven-day
              sprint, WhatsApp scripts, ad angles and a tracked link.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {workspace.autoApprove
                ? "The build and the $0 launch are automated. Paid spend, prices and customer messages still need a separate human decision."
                : "The build is automated. You choose the product and approve the promise. After approval, $0 organic posts run daily until you pause them."}
            </p>
          </div>
          <ol className="grid gap-2 sm:grid-cols-2">
            {[
              ["01", "Pick a product", "Choose what you want to grow this week."],
              ["02", "Build one cycle", "Seven specialists build the whole kit."],
              workspace.autoApprove
                ? ["03", "Go hands-free", "Complete $0 campaigns arm and post themselves."]
                : ["03", "Review + approve", "Check the offer page and copy, then approve."],
              ["04", "Share + track", "Post the link, reply on WhatsApp, watch results."],
            ].map(([step, title, detail]) => (
              <li key={step} className="rounded-xl border border-white/70 bg-white/40 p-3">
                <p className="text-[10px] font-extrabold tracking-[0.16em] text-emerald-700">{step}</p>
                <p className="mt-1 text-sm font-extrabold text-foreground">{title}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{detail}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {pending.length > 0 ? (
        <a
          href="#campaign-workspace"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/60 bg-amber-50/80 px-4 py-3 text-amber-950 transition-colors hover:bg-amber-50"
        >
          <span className="flex items-center gap-2 text-sm font-bold">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-500 text-xs font-extrabold text-white">
              {pending.length}
            </span>
            {pending.length === 1 ? "A campaign is waiting for your approval." : "Campaigns are waiting for your approval."}
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wide">
            Review it <ArrowRight className="h-3.5 w-3.5" />
          </span>
        </a>
      ) : null}

      <section className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {statCards.map((card) => <MetricCard key={card.label} {...card} />)}
      </section>

      <FastReplyQueue items={workspace.replyQueue} />

      <BestTimePanel postingTime={workspace.postingTime} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ReferralPanel referral={workspace.referral} />
        <HolidayPanel holiday={workspace.holiday} />
        <PaidAdsPanel campaign={selected} />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <section className="glass-card rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-muted-foreground">Growth cycle</p>
              <h2 className="mt-1 text-xl font-extrabold text-foreground">Give the machine a product.</h2>
            </div>
            <span className="rounded-full border border-emerald-200/70 bg-emerald-500/10 px-3 py-1 text-[10px] font-bold text-emerald-700">
              Builds a launch kit
            </span>
          </div>

          <label className="mt-5 block text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
            Product to grow
          </label>
          <select
            value={effectiveProductId ?? ""}
            onChange={(event) => setProductId(event.target.value || null)}
            disabled={running}
            className="mt-2 h-11 w-full rounded-xl border border-white/70 bg-white/70 px-3 text-sm font-medium text-foreground outline-none focus:border-emerald-400"
          >
            {products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name} — {product.category}{product.price ? ` · ${product.price}` : ""}
              </option>
            ))}
          </select>

          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {[
              "A dedicated offer page",
              "Seven ready-to-paste posts",
              "A full WhatsApp sales kit",
              "First-party attribution",
            ].map((item) => (
              <p key={item} className="flex items-center gap-2 rounded-xl border border-emerald-200/50 bg-emerald-500/5 px-3 py-2 text-[11px] font-semibold text-emerald-900/80">
                <Check className="h-3.5 w-3.5 text-emerald-700" /> {item}
              </p>
            ))}
          </div>

          <Button
            onClick={handleRun}
            disabled={running || !effectiveProductId}
            className="mt-4 w-full rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 py-5 text-sm font-bold text-white shadow-lg shadow-emerald-600/20"
          >
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Brain className="h-4 w-4" />}
            {running ? "Seven specialists are building the machine…" : "Build the next growth cycle"}
          </Button>

          {latestRun ? (
            <div className="mt-6 border-t border-white/50 pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-muted-foreground">Latest execution log</p>
                  <p className="mt-1 text-sm font-bold text-foreground">
                    {latestRun.productName ?? "Growth cycle"} · {ago(latestRun.createdAt)}
                  </p>
                </div>
                <span className={`rounded-full px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide ${
                  latestRun.status === "ready"
                    ? "bg-emerald-500/10 text-emerald-700"
                    : latestRun.status === "failed"
                      ? "bg-rose-500/10 text-rose-700"
                      : "bg-amber-500/10 text-amber-700"
                }`}>
                  {latestRun.status}
                </span>
              </div>
              {latestRun.error ? (
                <p className="mt-3 rounded-xl border border-rose-200/60 bg-rose-500/5 p-3 text-xs text-rose-700">{latestRun.error}</p>
              ) : null}
              <div className="mt-4 space-y-3">
                {latestRun.steps.length === 0 ? (
                  <p className="text-xs text-muted-foreground">The execution log will fill as each specialist reports back.</p>
                ) : (
                  latestRun.steps.map((step) => (
                    <details key={step.agent} className="group rounded-xl border border-white/60 bg-white/35 p-3">
                      <summary className="flex cursor-pointer list-none items-center gap-2">
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        <span className="flex-1 text-xs font-bold text-foreground">{step.title}</span>
                        <span className="text-[10px] font-medium text-muted-foreground group-open:hidden">view</span>
                      </summary>
                      <p className="mt-2 whitespace-pre-wrap border-t border-white/50 pt-2 text-[11px] leading-relaxed text-muted-foreground">
                        {step.output}
                      </p>
                    </details>
                  ))
                )}
              </div>
            </div>
          ) : null}
        </section>

        <section className="glass-card rounded-2xl p-5 sm:p-6">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-muted-foreground">Your growth department</p>
              <h2 className="mt-1 text-xl font-extrabold text-foreground">Seven jobs, one cycle.</h2>
            </div>
            <span className="rounded-full bg-[#0b4a3f]/10 px-2.5 py-1 text-[10px] font-extrabold text-[#0b4a3f]">
              7 specialists
            </span>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {AGENTS.map((agent) => {
              const step = latestRun?.steps.find((item) => item.agent === agent.id);
              const Icon = agent.icon;
              return (
                <div key={agent.id} className="rounded-xl border border-white/60 bg-white/35 p-3">
                  <div className="flex items-center gap-2">
                    <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br ${agent.tint}`}>
                      <Icon className="h-3.5 w-3.5 text-white" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-[11px] font-extrabold text-foreground">{agent.name}</p>
                      <p className="truncate text-[10px] text-muted-foreground">{agent.role}</p>
                    </div>
                    {step ? <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-emerald-600" /> : null}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-4 rounded-2xl border border-white/60 bg-white/35 p-4">
            <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-muted-foreground">Measured baseline</p>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <p className="text-muted-foreground">WhatsApp taps <span className="font-extrabold text-foreground">{metrics?.linkTaps ?? 0}</span></p>
              <p className="text-muted-foreground">Store views <span className="font-extrabold text-foreground">{metrics?.storeViews ?? 0}</span></p>
              <p className="text-muted-foreground">Qualified leads <span className="font-extrabold text-foreground">{metrics?.leads ?? 0}</span></p>
              <p className="text-muted-foreground">Confirmed revenue <span className="font-extrabold text-foreground">{kes(metrics?.confirmedRevenueKes)}</span></p>
            </div>
            <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
              Taps are intent, not chats. Order taps are not confirmed orders. The only revenue number here is completed M-Pesa customer payments.
            </p>
          </div>
        </section>
      </div>

      {selected ? (
        <CampaignWorkspace
          campaign={selected}
          deciding={deciding === selected._id}
          onDecide={handleDecide}
        />
      ) : (
        <section className="glass-card rounded-3xl p-8 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600">
            <Rocket className="h-7 w-7 text-white" />
          </div>
          <h2 className="mt-3 text-xl font-extrabold text-foreground">No campaign built yet.</h2>
          <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-muted-foreground">
            Choose a product above. The machine will read the real store data and prepare
            an offer page, seven-day sprint and WhatsApp playbook for your approval.
          </p>
        </section>
      )}

      <CampaignHistory campaigns={campaigns} selectedId={selected?._id ?? null} onSelect={setSelectedId} />

      <section className="glass-card rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-muted-foreground">Attribution truth</p>
            <h2 className="mt-1 text-xl font-extrabold text-foreground">A funnel, not a fantasy.</h2>
          </div>
          <span className="rounded-full border border-slate-300/60 bg-slate-500/5 px-3 py-1 text-[10px] font-bold text-slate-600">
            Honest gaps shown
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ["Offer page views", selectedAttribution.pageViews, "unique browsers on this campaign page"],
            ["WhatsApp taps", selectedAttribution.whatsappTaps, "taps on the offers WhatsApp CTA"],
            ["Store taps", selectedAttribution.storeTaps, "taps through to the full storefront"],
            ["Order taps", selectedAttribution.orderTaps, "order buttons carrying this campaign code"],
          ].map(([label, value, hint], index) => (
            <div key={String(label)} className="relative rounded-2xl border border-white/60 bg-white/40 p-4">
              <p className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-muted-foreground">{label}</p>
              <p className="mt-2 text-2xl font-extrabold text-foreground">{value}</p>
              <p className="text-[10px] leading-relaxed text-muted-foreground">{hint}</p>
              {index < 3 ? (
                <ArrowRight className="absolute -right-2 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-muted-foreground/30 lg:block" />
              ) : null}
            </div>
          ))}
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-[1fr_1fr]">
          <div className="rounded-2xl border border-white/60 bg-white/35 p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">What is measured today</p>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              Offer-page views are deduped per browser. WhatsApp taps and store taps are first-party events. Order taps come from the storefront's Order Now button when it carries this campaign code. None of these is a confirmed order or a customer. Confirmed revenue remains the separate completed M-Pesa ledger — we show it, but we do not pretend it is campaign-attributed without a payment link.
            </p>
          </div>
          <div className="rounded-2xl border border-white/60 bg-white/35 p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Top products by store taps</p>
            {metrics && metrics.topProducts.length > 0 ? (
              <ul className="mt-2 space-y-2">
                {metrics.topProducts.map((product) => (
                  <li key={product.name} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-foreground">{product.name}</span>
                    <span className="shrink-0 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700">{product.taps} taps</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">No store taps yet. The first campaign's tracked link will create this baseline.</p>
            )}
          </div>
        </div>
      </section>
    </motion.div>
  );
}
