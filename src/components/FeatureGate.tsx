import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { motion } from "framer-motion";
import { useNavigate } from "react-router";
import {
  Lock,
  Crown,
  ArrowRight,
  Sparkles,
  Activity,
  Target,
  Share2,
  Bot,
  MessageCircle,
  Brain,
} from "lucide-react";
import { type ReactNode } from "react";

// ─── Feature Registry ───────────────────────────────────────────────────────
// Every gated feature has a name, icon, and description explaining what it is
// and how it benefits the distributor. This is shown in the upgrade overlay.

export type FeatureId =
  | "product-recommender"
  | "dosage-tracker"
  | "ad-manager"
  | "suma-growth"
  | "auto-reply"
  | "video-posts"
  | "video-library"
  | "weekly-report"
  | "qualified-leads";

export const FEATURE_REGISTRY: Record<
  FeatureId,
  {
    name: string;
    icon: typeof Lock;
    shortDesc: string;
    longDesc: string;
    benefits: string[];
    requiredPlan: "basic" | "premium";
  }
> = {
  "product-recommender": {
    name: "AI Product Recommender",
    icon: Sparkles,
    shortDesc: "Turn a customer's message into the right BF Suma products",
    longDesc:
      "Paste what a customer said — in English, Swahili or Sheng — and the AI Product Recommender answers with the BF Suma products and supplements that fit, why each one suits their situation, plus dosage, timing and safety notes. It only ever recommends products from your own BF Suma catalogue, whatever the customer asks for.",
    benefits: [
      "Instant product matching from the customer's own message",
      "Only your BF Suma products are ever recommended",
      "Dosage, timing and safety notes on the top two matches",
      "Understands Kenyan slang, English and Swahili",
      "Safety-aware: flags pregnancy, child and allergy concerns",
    ],
    requiredPlan: "premium",
  },
  "dosage-tracker": {
    name: "Dosage & Compliance Tracker",
    icon: Activity,
    shortDesc: "Track customer dosage courses and send timely reminders",
    longDesc:
      "The Dosage Tracker helps you manage your customer's product courses. You set the start date, duration, and restock schedule for each customer. The system then sends automated WhatsApp reminders to your customers when it's time for their next restock — keeping them on track and generating repeat sales.",
    benefits: [
      "Never lose a customer to forgotten dosage courses",
      "Automated WhatsApp reminders for restock dates",
      "Track which customers are on track vs. falling behind",
      "Build long-term customer relationships through consistent follow-up",
      "Generate predictable repeat sales from existing customers",
    ],
    requiredPlan: "basic",
  },
  "suma-growth": {
    name: "SumaGrowth AI — Growth Workforce",
    icon: Brain,
    shortDesc: "Seven AI specialists build and run a $0 campaign for your store",
    longDesc:
      "SumaGrowth AI is your premium growth department. The Growth Director, Market Intelligence Researcher, SEO Specialist, Creative Director, Paid Ads Specialist, WhatsApp Sales Specialist and Growth Analytics Specialist work from your real storefront, products and measured results. Each cycle produces a complete campaign — audience, caption, creative brief, tracking link, budget suggestion and follow-up playbook. Complete $0 campaigns auto-approve and arm $0 daily organic posts on your connected accounts; paid spend, prices and customer messages still need a separate human decision.",
    benefits: [
      "A full growth cycle from your real store and product data",
      "Seven specialist outputs, not one generic chatbot answer",
      "Complete $0 campaigns arm automatically for Premium sellers",
      "Paid budgets and ad spend still need a human decision",
      "Measured results only: taps, leads and confirmed revenue are kept separate",
    ],
    requiredPlan: "premium",
  },
  "ad-manager": {
    name: "Ad Campaign Manager",
    icon: Target,
    shortDesc: "Create and manage Facebook, Instagram, and TikTok ad campaigns",
    longDesc:
      "The Ad Manager helps you create professional ad campaigns on Facebook, Instagram, and TikTok. Your ad is built in seconds from proven BF Suma templates — captions, hashtags, targeting and budget guidance included — and your WhatsApp link is baked into every ad so viewers become leads. You pay for the ad directly on the platform; SumaSales never touches your money.",
    benefits: [
      "Professional ad captions and hashtags in seconds",
      "Your WhatsApp link built into every ad — clicks become leads",
      "Target the right customers in your region automatically",
      "Manage campaigns across Facebook, Instagram, and TikTok in one place",
      "You control the budget and pay directly on the platform",
    ],
    requiredPlan: "basic",
  },
  "auto-reply": {
    name: "AI Auto-Reply",
    icon: MessageCircle,
    shortDesc: "Automatically respond to every comment and message with AI",
    longDesc:
      "AI Auto-Reply monitors your social media posts 24/7 and responds to every comment and direct message with intelligent, brand-safe responses. Each reply includes a clear call-to-action directing the customer to your WhatsApp, turning casual browsers into real conversations and sales.",
    benefits: [
      "Respond to every customer inquiry instantly — even while you sleep",
      "Brand-safe responses trained on BF Suma product knowledge",
      "Every reply includes a WhatsApp call-to-action",
      "Understands customer intent and prioritizes ready-to-buy leads",
      "Never miss a potential sale due to slow response time",
    ],
    requiredPlan: "basic",
  },
  "video-posts": {
    name: "AI Video Posts",
    icon: Share2,
    shortDesc: "AI creates professional video posts with a virtual salesperson",
    longDesc:
      "AI Video Posts create professional video content featuring a virtual salesperson who talks about BF Suma products. Premium runs 8 videos a day: Facebook and Instagram Reels at prime time (2PM and 7PM) plus TikTok videos at 9AM, 1PM and 4PM. The AI character speaks naturally, answering common customer questions and showcasing product benefits in an engaging way.",
    benefits: [
      "Professional video content without filming anything yourself",
      "8 videos a day — reels at 2PM and 7PM plus TikTok at 9AM, 1PM and 4PM",
      "Videos appear as Facebook Reels, Instagram Reels, and TikTok",
      "AI speaks like a real person — customers feel they're talking to a trainer",
      "Available in English and Swahili for maximum reach",
    ],
    requiredPlan: "premium",
  },
  "video-library": {
    name: "My Videos — Upload Your Own",
    icon: Share2,
    shortDesc: "Upload your own product videos — posted only on YOUR accounts",
    longDesc:
      "Record your own product videos — your face, your voice, your customers' trust — and SumaSales circulates them on your Facebook, Instagram and TikTok. Every video is strictly private to your account: the system verifies ownership before every single post, so your videos can never appear on another distributor's page (and theirs can never appear on yours). Uploads stay verified and postable for months.",
    benefits: [
      "Your own videos — the trust no AI video can copy",
      "Circulated automatically on YOUR Facebook, Instagram and TikTok",
      "Bank-level isolation: verified before every post, logged forever",
      "Videos stay ready to post for months — nothing expires silently",
      "Premium only — your content stays exclusive to you",
    ],
    requiredPlan: "premium",
  },
  "weekly-report": {
    name: "Weekly WhatsApp Report",
    icon: MessageCircle,
    shortDesc: "Get a detailed business summary sent to your WhatsApp every week",
    longDesc:
      "Every Monday, the AI generates a comprehensive report of your business performance for the past week and sends it directly to your WhatsApp. The report includes total posts, engagement metrics, lead conversions, top-performing products, and actionable recommendations for the week ahead.",
    benefits: [
      "Business performance summary delivered to your WhatsApp every Monday",
      "See your total views, engagement, and WhatsApp link taps at a glance",
      "Know which products and posts performed best",
      "Get actionable tips for the upcoming week",
      "Track your progress over time without logging into the dashboard",
    ],
    requiredPlan: "basic",
  },
  "qualified-leads": {
    name: "Qualified Leads to WhatsApp",
    icon: Bot,
    shortDesc: "AI finds interested customers and sends their details to your WhatsApp",
    longDesc:
      "Every 3 hours, the AI analyzes all customer interactions across your social media — comments, messages, likes, and shares. It identifies people who are most likely to buy and sends you their details directly on WhatsApp so you can reach out personally and close the sale. No more guessing who's interested.",
    benefits: [
      "Hot leads sent to your WhatsApp every 3 hours",
      "AI identifies customers ready to buy based on their behavior",
      "See exactly what each customer is interested in",
      "Prioritize your follow-up time on the most promising leads",
      "Turn social media engagement into real conversations and sales",
    ],
    requiredPlan: "basic",
  },
};

// ─── FeatureGate Component ──────────────────────────────────────────────────

export function FeatureGate({
  featureId,
  children,
  showLock = true,
}: {
  featureId: FeatureId;
  children: ReactNode;
  showLock?: boolean;
}) {
  const platformMode = useQuery(api.platformSettings.getMode);
  const currentPlan = useQuery(api.subscriptions.getCurrentPlan);

  // In dev mode, everything is accessible
  const isDevMode = platformMode === undefined || platformMode === "dev";

  if (isDevMode) {
    return <>{children}</>;
  }

  // In business mode, check the user's plan
  const userPlan = currentPlan?.plan || "free";
  const feature = FEATURE_REGISTRY[featureId];
  const requiredPlan = feature.requiredPlan;

  // Premium users can access everything
  if (userPlan === "premium") {
    return <>{children}</>;
  }

  // Basic users can access basic-required features
  if (userPlan === "basic" && requiredPlan === "basic") {
    return <>{children}</>;
  }

  // Free users and basic users trying to access premium features get gated
  if (showLock) {
    return (
      <FeatureUnlockOverlayWrapper featureId={featureId}>
        {children}
      </FeatureUnlockOverlayWrapper>
    );
  }

  return (
    <FeatureUnlockOverlayWrapper featureId={featureId}>
      {children}
    </FeatureUnlockOverlayWrapper>
  );
}

// ─── FeatureGate for Sidebar (shows locked tab indicator) ───────────────────

export function useFeatureAccess() {
  const platformMode = useQuery(api.platformSettings.getMode);
  const currentPlan = useQuery(api.subscriptions.getCurrentPlan);

  const isDevMode = platformMode === undefined || platformMode === "dev";
  const userPlan = currentPlan?.plan || "free";

  const canAccessFeature = (featureId: FeatureId): boolean => {
    if (isDevMode) return true;
    const feature = FEATURE_REGISTRY[featureId];
    if (userPlan === "premium") return true;
    if (userPlan === "basic" && feature.requiredPlan === "basic") return true;
    return false;
  };

  return {
    isDevMode,
    isBusinessMode: !isDevMode,
    userPlan,
    canAccessFeature,
  };
}

// ─── FeatureUnlockOverlayWrapper (with state) ──────────────────────────────

function FeatureUnlockOverlayWrapper({
  featureId,
  children,
}: {
  featureId: FeatureId;
  children: ReactNode;
}) {
  const feature = FEATURE_REGISTRY[featureId];
  const Icon = feature.icon;

  return (
    <div className="relative">
      {/* The actual content, dimmed */}
      <div className="relative pointer-events-none opacity-40 blur-[1px] select-none">
        {children}
      </div>

      {/* Overlay that opens the upgrade explanation */}
      <div className="absolute inset-0 flex flex-col items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="glass-card rounded-2xl p-6 text-center max-w-sm w-full border border-amber-300/30 shadow-xl"
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 shadow-lg shadow-amber-500/25 mx-auto mb-4">
            <Icon className="h-6 w-6 text-white" />
          </div>
          <h3 className="text-lg font-bold text-foreground">{feature.name}</h3>
          <p className="text-sm text-muted-foreground mt-2 mb-4">
            {feature.shortDesc}
          </p>
          <div className="flex items-center gap-1.5 justify-center text-xs text-amber-700 font-medium mb-4">
            <Lock className="h-3.5 w-3.5" />
            Premium feature
          </div>
          <FeatureUnlockButton featureId={featureId} />
        </motion.div>
      </div>
    </div>
  );
}

// ─── FeatureUnlockButton (reusable) ────────────────────────────────────────

export function FeatureUnlockButton({
  compact = false,
}: {
  featureId: FeatureId;
  compact?: boolean;
}) {
  const navigate = useNavigate();
  const currentPlan = useQuery(api.subscriptions.getCurrentPlan);
  const userPlan = currentPlan?.plan || "free";
  const isFree = userPlan === "free";

  return (
    <button
      onClick={() => navigate("/chamber")}
      className={
        compact
          ? "inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 text-white text-xs font-bold shadow-md shadow-amber-500/20 hover:shadow-lg transition-all"
          : "w-full py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 text-white font-bold text-sm shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 transition-all flex items-center justify-center gap-2"
      }
    >
      <Crown className="h-4 w-4" />
      {isFree ? "Choose a Plan" : "Upgrade to Unlock"}
      <ArrowRight className="h-4 w-4" />
    </button>
  );
}
