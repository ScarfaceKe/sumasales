import { useAuth } from "@/hooks/use-auth";
import { useAutoStartTrial } from "@/hooks/useAutoStartTrial";
import { BrandMark } from "@/components/BrandMark";
import { LayoutDashboard, LogOut, Sparkles, Users, ShoppingBag, Activity, Target, Crown, Menu, X, Lock, Settings, Loader2, Video, UserRound, ArrowRight, Flag, PackageCheck, Brain } from "lucide-react";
import { NotificationBell } from "@/components/dashboard/NotificationBell";
import { TrialEndNotice } from "@/components/dashboard/TrialEndNotice";
import { ThemeToggle } from "@/components/GlobalWidgets";
import { useFeatureAccess, type FeatureId, FEATURE_REGISTRY, FeatureUnlockButton } from "@/components/FeatureGate";
import { useState, useEffect, lazy, Suspense } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { motion, AnimatePresence } from "framer-motion";
import { useQuery, useMutation } from "convex/react";
import { api } from "../convex/_generated/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

// Lazy load all tab components for code splitting
const OverviewTab = lazy(() => import("@/components/dashboard/OverviewTab"));
const SumaGrowthTab = lazy(() => import("@/components/dashboard/SumaGrowthTab"));
const RecommendTab = lazy(() => import("@/components/dashboard/RecommendTab"));
const LeadsTab = lazy(() => import("@/components/dashboard/LeadsTab"));
const CatalogTab = lazy(() => import("@/components/dashboard/CatalogTab"));
const ComplianceTab = lazy(() => import("@/components/dashboard/ComplianceTab"));
const EscalationsPanel = lazy(() => import("@/components/EscalationsPanel").then(m => ({ default: m.EscalationsPanel })));
const AdManagerTab = lazy(() => import("@/components/AdManagerTab").then(m => ({ default: m.AdManagerTab })));
const VideoGalleryTab = lazy(() => import("@/components/dashboard/VideoGalleryTab"));

type Tab = "overview" | "growth" | "recommend" | "leads" | "escalations" | "catalog" | "compliance" | "ads" | "videos";

const VALID_TABS: Tab[] = [
  "overview",
  "growth",
  "recommend",
  "leads",
  "escalations",
  "catalog",
  "compliance",
  "ads",
  "videos",
];

// Shared loading skeleton for tab transitions
function TabLoadingSkeleton() {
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

function ScreeningFeeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const currentUser = useQuery(api.users.currentUser);
  const setScreeningFee = useMutation(api.users.setScreeningFee);
  const [fee, setFee] = useState("");
  const [editing, setEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  // The exact fee this session just persisted. Shown while the reactive
  // query catches up so a save never flashes the previous price, then
  // cleared on reopen so the server row stays the long-term truth.
  const [justSaved, setJustSaved] = useState<string | null>(null);

  // Every open starts from the SAVED server state: closing the dialog
  // clears any draft/edit leftovers (all close paths run through the handlers
  // below), so reopening after a save shows the fee that was actually stored
  // — with an Edit button, never a blank box that pretends nothing was saved.

  if (!open) return null;

  const storedFee = (justSaved ?? currentUser?.screeningFee ?? "").trim();
  const hasStoredFee = storedFee !== "";
  // Nothing saved yet → first-time setup opens straight into the input.
  const showInput = !hasStoredFee || editing;

  const handleSave = async () => {
    const value = fee.trim();
    if (!value) return;
    setIsSaving(true);
    setSaved(false);
    try {
      // Persisted server-side (users.screeningFee). The AI pricing quote
      // reads this same row on every reply, so the very next customer
      // conversation uses the new price — never a previous one.
      await setScreeningFee({ screeningFee: value });
      setJustSaved(value);
      setSaved(true);
      setEditing(false);
      setFee("");
    } finally {
      setIsSaving(false);
    }
  };

  const handleEdit = () => {
    setFee(storedFee);
    setSaved(false);
    setEditing(true);
  };

  // Cancel mid-edit: back to the saved view (the stored fee is untouched).
  // With nothing saved yet there is no view to return to — dismiss.
  const handleCancel = () => {
    setFee("");
    setSaved(false);
    if (hasStoredFee) {
      setEditing(false);
    } else {
      setJustSaved(null);
      onClose();
    }
  };

  const handleClose = () => {
    setFee("");
    setEditing(false);
    setSaved(false);
    setJustSaved(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm" onClick={handleClose}>
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        onClick={(e) => e.stopPropagation()}
        className="glass-strong rounded-2xl p-6 w-full max-w-md"
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-foreground">Full Body Screening Fee</h3>
          <button onClick={handleClose} className="p-1.5 rounded-lg hover:bg-white/40 transition-colors"><X className="h-4 w-4 text-muted-foreground" /></button>
        </div>

        {currentUser === undefined ? (
          // Stored row still loading — never flash an empty setup form for
          // a distributor who already saved a fee.
          <div className="flex items-center justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : !showInput ? (
          <>
            {/* SAVED STATE — what a returning distributor sees: the stored
                fee, confirmed, with an explicit Edit button. */}
            <div className="glass-card rounded-xl p-4 mb-4 text-center">
              <p className="text-xs uppercase tracking-wide text-muted-foreground mb-1">Your screening fee</p>
              <p className="text-2xl font-bold text-gradient">{storedFee}</p>
              <p className="text-xs font-medium text-emerald-600 mt-1">
                {saved ? "✓ Saved — the AI is already using this price" : "✓ Saved — the AI quotes this price"}
              </p>
            </div>
            <p className="text-sm text-muted-foreground mb-4">
              The AI includes this price when inviting social media customers to book a full body screening. Change it anytime with Edit — the new price applies to the very next reply.
            </p>
            <div className="flex gap-2 justify-end">
              <Button onClick={handleClose} variant="outline" className="rounded-xl">Close</Button>
              <Button onClick={handleEdit} className="rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white">
                Edit fee
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground mb-4">
              {hasStoredFee
                ? "Edit your checkup/screening price. The AI switches to the new price from the very next customer reply."
                : "Set your checkup/screening price. The AI includes this price when inviting social media customers to book a full body screening."}
            </p>
            <Input
              value={fee}
              onChange={(e) => setFee(e.target.value)}
              placeholder="e.g. KSh 2,500"
              className="glass-input rounded-xl h-11 mb-4"
              autoFocus
            />
            <div className="flex gap-2 justify-end">
              <Button onClick={handleCancel} variant="outline" className="rounded-xl">Cancel</Button>
              <Button
                onClick={handleSave}
                disabled={isSaving || !fee.trim()}
                className="rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white"
              >
                {isSaving ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Saving...</> : "Save Fee"}
              </Button>
            </div>
          </>
        )}
      </motion.div>
    </div>
  );
}

/**
 * PREMIUM ACCESS: status badge only. The owner grants premium from the admin
 * panel by entering this account's email — there are no codes to type, store
 * or reuse anywhere in the product.
 */
function PremiumAccessCard() {
  const membership = useQuery(api.innerCircle.getMyMembership);

  if (membership === undefined || membership === null) return null;
  if (!membership.active) return null;
  return (
    <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} className="glass-card rounded-2xl border border-violet-300/40 p-4 sm:p-5 mb-6">
      <div className="flex items-center gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 shadow-lg shadow-violet-500/25">
          <Crown className="h-5 w-5 text-white" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-foreground">Premium access active ✓</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Granted by Sumasales for this account. All 3 platforms included — connect Instagram + Facebook with your first key and TikTok with your second. TikTok posts 3× a day.
          </p>
        </div>
      </div>
    </motion.div>
  );
}

/**
 * Guided setup banner — the dashboard's gentle direction to profile setup
 * and social connections. Shows until the profile (username + WhatsApp) is
 * saved AND at least one social account is connected, then never appears
 * again. Keeps the experience simple and smooth from day one onward.
 */
function SetupProfileBanner() {
  const navigate = useNavigate();
  const currentUser = useQuery(api.users.currentUser);
  const connectionStatus = useQuery(api.socialConnections.getConnectionStatus);
  const selectedCount = useQuery(api.distributorProducts.selectedCount);

  if (currentUser === undefined || connectionStatus === undefined || selectedCount === undefined) return null;
  // Fully set up: profile saved + socials live + products chosen → never nag again.
  const profileDone = Boolean(
    currentUser && currentUser.username && currentUser.whatsappNumber,
  );
  const socialDone = Boolean(
    connectionStatus.facebook || connectionStatus.instagram || connectionStatus.tiktok,
  );
  // THE PRODUCT STAGE (owner's rule): auto-posting rotates the distributor's
  // OWN selected products — without this step nothing can ever be scheduled,
  // so the banner stays until the rotation exists too.
  const productsDone = (selectedCount ?? 0) >= 7;
  if (profileDone && socialDone && productsDone) return null;

  const steps = [
    { label: "Profile saved (username + WhatsApp)", done: profileDone },
    { label: "Social account connected", done: socialDone },
    { label: "7 products chosen for auto-posting", done: productsDone },
  ];

  // The FIRST unfinished step owns the button — one clear action at a time.
  const nextAction = !profileDone
    ? { label: "Set Up Profile", to: "/setup-profile" }
    : !socialDone
      ? { label: "Connect Socials", to: "/connect-social" }
      : { label: "Choose Products", to: "/select-products" };

  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass-card rounded-2xl border border-emerald-300/40 p-4 sm:p-5 mb-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 shadow-lg shadow-emerald-500/25">
          <UserRound className="h-5 w-5 text-white" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-foreground">
            Finish setting up your Sumasales account
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">
            {!profileDone
              ? "Set your username (store link) and WhatsApp number, then connect social media for auto-posting and auto-replies."
              : !socialDone
                ? "Connect a social account to switch on auto-posting and auto-replies."
                : !productsDone
                  ? "Pick at least 7 products — that rotation is what the AI posts for you every day. Your first post goes out at the next scheduled time."
                  : "Connect a social account to switch on auto-posting and auto-replies."}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2">
            {steps.map((s) => (
              <span
                key={s.label}
                className={`flex items-center gap-1.5 text-[11px] font-medium ${s.done ? "text-emerald-600" : "text-muted-foreground"}`}
              >
                <span
                  className={`flex h-3.5 w-3.5 items-center justify-center rounded-full ${s.done ? "bg-emerald-500" : "border border-muted-foreground/40"}`}
                >
                  {s.done && <span className="text-[8px] text-white">✓</span>}
                </span>
                {s.label}
              </span>
            ))}
          </div>
        </div>
        <button
          onClick={() => navigate(nextAction.to)}
          className="shrink-0 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-500/25 hover:shadow-emerald-500/40 transition-all"
        >
          {nextAction.label}
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </motion.div>
  );
}

function Sidebar({ activeTab, onTabChange, isOpen, onClose }: { activeTab: Tab; onTabChange: (t: Tab) => void; isOpen: boolean; onClose: () => void }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const currentPlan = useQuery(api.subscriptions.getCurrentPlan);
  const { isBusinessMode, canAccessFeature } = useFeatureAccess();
  // Premium by payment OR by owner-granted access (owner's rule: granted
  // ride premium — they must never be shown the upgrade CTA, and after my
  // getCurrentPlan fix `plan` is already expiry-aware so an expired row no
  // longer reads premium here).
  const isPremium =
    currentPlan?.plan === "premium" || !!currentPlan?.innerCircleActive;
  const [feeDialogOpen, setFeeDialogOpen] = useState(false);
  
  const allTabs: { id: Tab; label: string; icon: typeof LayoutDashboard; featureId?: FeatureId }[] = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "growth", label: "SumaGrowth AI", icon: Brain, featureId: "suma-growth" },
    { id: "recommend", label: "Product Recommender", icon: Sparkles, featureId: "product-recommender" },
    { id: "leads", label: "Leads", icon: Users },
    { id: "escalations", label: "Customer Questions", icon: Flag },
    { id: "catalog", label: "Product Catalog", icon: ShoppingBag },
    { id: "compliance", label: "Dosage Tracker", icon: Activity, featureId: "dosage-tracker" },
    // OWNER'S RULE: Ad Manager is on EVERY paid plan — Basic included. The
    // Chamber comparison table and the premium bullet list must never show it
    // as premium-only (a mismatch there reads as an upsell lie and destroys
    // trust at the exact moment someone is deciding whether to pay).
    { id: "ads", label: "Ad Manager", icon: Target, featureId: "ad-manager" },
    // PREMIUM: uploading your own videos is a premium feature (rule 1 —
    // strict per-distributor isolation makes it a premium-grade guarantee).
    { id: "videos", label: "My Videos", icon: Video, featureId: "video-library" },
  ];

  const handleTabClick = (tabId: Tab) => {
    onTabChange(tabId);
    onClose();
  };

  return (
    <>
      {/* Mobile overlay */}
      {isOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-40 lg:hidden" onClick={onClose} />
      )}
      {/* Sidebar */}
      <aside className={`fixed lg:sticky top-0 left-0 z-50 lg:z-auto w-64 shrink-0 h-screen glass-strong border-r border-white/30 flex flex-col transition-transform duration-300 ease-in-out ${isOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}>
        <div className="px-6 py-5 border-b border-white/20">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <BrandMark size="md" />
              <span className="text-lg font-bold tracking-tight text-foreground">Sumasales <span className="text-gradient">AI</span></span>
            </div>
            <button onClick={onClose} className="lg:hidden p-1.5 rounded-lg hover:bg-white/40 transition-colors">
              <X className="h-5 w-5 text-muted-foreground" />
            </button>
          </div>
        </div>
        <nav className="flex-1 px-3 py-4 space-y-1">
          {allTabs.map((tab) => {
            const isLocked = isBusinessMode && tab.featureId && !canAccessFeature(tab.featureId);
            return (
              <button key={tab.id} onClick={() => handleTabClick(tab.id)} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all duration-200 ${activeTab === tab.id ? "bg-gradient-to-r from-emerald-500/15 to-teal-500/10 text-emerald-700 shadow-sm" : isLocked ? "text-muted-foreground/70 hover:text-foreground hover:bg-white/40" : "text-muted-foreground hover:text-foreground hover:bg-white/40"}`}>
                <tab.icon className="h-5 w-5" />
                <span className="flex-1 text-left">{tab.label}</span>
                {isLocked && (
                  <Lock className="h-3.5 w-3.5 text-amber-500/70" />
                )}
              </button>
            );
          })}
        </nav>
        <div className="px-3 pb-2">
          {!isPremium && (
            <button onClick={() => { onClose(); navigate("/chamber"); }} className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium text-amber-600 hover:text-amber-700 hover:bg-amber-500/10 transition-all duration-200">
              <Crown className="h-5 w-5" />
              <span>The Magic Chamber</span>
            </button>
          )}
          <button onClick={() => { onClose(); navigate("/setup-profile"); }} className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-white/40 transition-all duration-200">
            <UserRound className="h-5 w-5" />
            <span>My Profile</span>
          </button>
          {/* PRODUCT STAGE: the rotation the whole auto-post engine feeds on.
              `?edit=1` keeps the page from bouncing back to onboarding once a
              selection already exists. */}
          <button onClick={() => { onClose(); navigate("/select-products?edit=1"); }} className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-white/40 transition-all duration-200">
            <PackageCheck className="h-5 w-5" />
            <span>My Products</span>
          </button>
        </div>
        <div className="p-4 border-t border-white/20">
          <div className="glass-card rounded-xl p-3">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-teal-500 text-sm font-bold text-white">{user?.name?.charAt(0)?.toUpperCase() || user?.email?.charAt(0)?.toUpperCase() || "U"}</div>
              <div className="flex-1 min-w-0"><p className="text-sm font-medium text-foreground truncate">{user?.name || user?.email || "Distributor"}</p><p className="text-xs text-muted-foreground">{isPremium ? `Premium Plan${currentPlan?.innerCircleActive ? " · Granted" : ""}` : currentPlan?.isTrialActive ? `Trial Plan · ${currentPlan.trialDaysRemaining ?? 0}d left` : currentPlan?.plan === "basic" ? "Basic Plan" : "Free Plan"}</p></div>
              <button
                onClick={() => setFeeDialogOpen(true)}
                title="Set screening fee"
                className="p-1.5 rounded-lg hover:bg-white/40 transition-colors text-muted-foreground hover:text-foreground"
              >
                <Settings className="h-4 w-4" />
              </button>
              {/* Theme toggle lives IN the app chrome now — the floating
                  corner pair (WhatsApp + theme) is hidden on dashboard/chamber
                  because it sat on top of the Recommender's send button. */}
              <ThemeToggle />
            </div>
          </div>
          <button onClick={async () => { await signOut(); navigate("/"); }} className="w-full mt-2 px-4 py-2 text-sm text-muted-foreground hover:text-foreground rounded-xl flex items-center gap-2 hover:bg-white/40 transition-all">
            <LogOut className="h-4 w-4" />Sign out
          </button>
        </div>
        <ScreeningFeeDialog open={feeDialogOpen} onClose={() => setFeeDialogOpen(false)} />
      </aside>
    </>
  );
}

function GatedTab({ featureId, children }: { featureId: FeatureId; children: React.ReactNode }) {
  const { isBusinessMode, canAccessFeature } = useFeatureAccess();
  const feature = FEATURE_REGISTRY[featureId];
  const Icon = feature.icon;

  // In dev mode or if user has access, show normally
  if (!isBusinessMode || canAccessFeature(featureId)) {
    return <>{children}</>;
  }

  // Show locked feature overlay with explanation
  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-6"
    >
      {/* Feature explanation card */}
      <div className="glass-card rounded-3xl overflow-hidden border border-amber-300/30">
        <div className="bg-gradient-to-r from-amber-500/10 via-orange-500/10 to-amber-500/5 p-6">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 shadow-lg shadow-amber-500/25">
              <Icon className="h-7 w-7 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-foreground">
                  {feature.name}
                </h2>
                <Lock className="h-4 w-4 text-amber-600" />
              </div>
              <p className="text-sm text-muted-foreground mt-0.5">
                {feature.shortDesc}
              </p>
            </div>
          </div>
        </div>

        <div className="p-6 space-y-5">
          <p className="text-sm text-muted-foreground leading-relaxed">
            {feature.longDesc}
          </p>

          <div>
            <h3 className="text-sm font-bold text-foreground uppercase tracking-wider mb-3">
              How it benefits you as a BF Suma distributor
            </h3>
            <ul className="space-y-2.5">
              {feature.benefits.map((benefit, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <div className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/10 mt-0.5 shrink-0">
                    <span className="text-[10px] font-bold text-emerald-600">✓</span>
                  </div>
                  <span className="text-sm text-foreground">{benefit}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="glass-card rounded-xl p-4 text-center">
            <p className="text-xs text-muted-foreground">
              This feature requires the{' '}
              <span className="font-bold text-amber-700">
                {feature.requiredPlan === "premium" ? "Premium + AI" : "Basic"} Plan
              </span>
              {' '}- {feature.requiredPlan === "premium" ? "KES 2,999/month" : "KES 999/month"}
            </p>
          </div>

          <FeatureUnlockButton featureId={featureId} />
        </div>
      </div>
    </motion.div>
  );
}

export default function Dashboard({ defaultTab }: { defaultTab?: Tab } = {}) {
  const [searchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab") as Tab | null;
  const [activeTab, setActiveTab] = useState<Tab>(
    defaultTab || (requestedTab && VALID_TABS.includes(requestedTab) ? requestedTab : "overview"),
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Deep links from SumaGrowth ("prepare a paid ad") open the right tab even
  // when the dashboard is already mounted.
  useEffect(() => {
    if (requestedTab && VALID_TABS.includes(requestedTab)) {
      setActiveTab(requestedTab);
    }
  }, [requestedTab]);

  // Owner's rule: a legit registered user who just logged in starts their
  // 7-day free trial immediately. Guests (anonymous sessions) are excluded
  // server-side; fraud scoring still applies to everyone.
  useAutoStartTrial();

  const renderTab = () => {
    switch (activeTab) {
      case "overview": return <OverviewTab onTabChange={setActiveTab} />;
      case "growth": return <GatedTab featureId="suma-growth"><SumaGrowthTab /></GatedTab>;
      case "recommend": return <GatedTab featureId="product-recommender"><RecommendTab /></GatedTab>;
      case "leads": return <LeadsTab />;
      case "escalations": return <EscalationsPanel />;
      case "catalog": return <CatalogTab />;
      case "compliance": return <GatedTab featureId="dosage-tracker"><ComplianceTab /></GatedTab>;
      case "ads": return <GatedTab featureId="ad-manager"><AdManagerTab /></GatedTab>;
      case "videos": return <GatedTab featureId="video-library"><VideoGalleryTab /></GatedTab>;
      default: return <OverviewTab onTabChange={setActiveTab} />;
    }
  };

  return (
    <div className="flex min-h-screen gradient-mesh">
      <Sidebar activeTab={activeTab} onTabChange={setActiveTab} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <main className="flex-1 min-w-0">
        {/* Mobile header with hamburger */}
        <div className="sticky top-0 z-30 lg:hidden glass-strong border-b border-white/30 px-4 py-3 flex items-center gap-3">
          <button onClick={() => setSidebarOpen(true)} className="p-2 rounded-xl hover:bg-white/40 transition-colors">
            <Menu className="h-5 w-5 text-foreground" />
          </button>
          <div className="flex items-center gap-2">
            <BrandMark size="sm" />
            <span className="text-sm font-bold text-foreground">Sumasales <span className="text-gradient">AI</span></span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            <NotificationBell />
          </div>
        </div>
        <div className="p-4 lg:p-8 overflow-auto">
          {/* The day-7 message lives in the product too — same builder as the
              WhatsApp report, real numbers, one button into the Chamber. */}
          <TrialEndNotice />
          <PremiumAccessCard />
          <SetupProfileBanner />
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.2 }}
            >
              <Suspense fallback={<TabLoadingSkeleton />}>
                {renderTab()}
              </Suspense>
            </motion.div>
          </AnimatePresence>
        </div>
      </main>
    </div>
  );
}
