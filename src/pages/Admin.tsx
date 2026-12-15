import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useQuery, useMutation, useAction } from "convex/react";
import { api } from "../convex/_generated/api";
import {
  LayoutDashboard,
  LogOut,
  Shield,
  Package,
  Users,
  Settings,
  BarChart3,
  Share2,
  MessageCircle,
  TrendingUp,
  Eye,
  MousePointerClick,
  AlertTriangle,
  Ban,
  Bell,
  CheckCircle,
  Clock,
  Globe,
  Smartphone,
  Mail,
  Camera,
  Upload,
  ImageIcon,
  Video,
  ChevronDown,
  Trash2,
  Loader2,
  Lock,
  Crown,
  Plug,
  DollarSign,
  ExternalLink,
  Banknote,
} from "lucide-react";
import { useState, useCallback, useEffect, Component, type ReactNode } from "react";
import { useMutation as useConvexMutation } from "convex/react";
import { useNavigate } from "react-router";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { describeError, friendlyMessage } from "@/lib/friendlyErrors";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_VIDEO_MIME_TYPES,
  MAX_IMAGE_MB,
  MAX_VIDEO_MB,
  resolveUploadMimeType,
} from "@/convex/securityPolicy";
import { BrandMark } from "@/components/BrandMark";
import { AdminMediaApiTab } from "@/components/admin/MediaApiTab";
import { AdminPosterBridgeTab } from "@/components/admin/PosterBridgeTab";
import { ProductCaptionManager } from "../components/admin/ProductCaptionLibrary";
import { PaymentQueueTab } from "@/components/admin/PaymentQueueTab";
import { AdminMemberRecoveryCard } from "@/components/admin/MemberRecovery";
import { KnowledgeBookCard } from "@/components/admin/KnowledgeBookCard";

// Admin password is verified SERVER-SIDE (see src/convex/adminAuth.ts).
// No hash or password material lives in the client bundle.

type AdminTab =
  | "overview"
  | "products"
  | "users"
  | "settings"
  | "security"
  | "innercircle"
  | "mediaapi"
  | "posterbridge"
  | "payments";

function AdminSidebar({
  activeTab,
  onTabChange,
  adminPassword,
  onLock,
}: {
  activeTab: AdminTab;
  onTabChange: (t: AdminTab) => void;
  adminPassword: string;
  onLock: () => void;
}) {
  const { signOut } = useAuth();
  const navigate = useNavigate();

  const abuseStats = useQuery(
    api.trialAbuse.getAbuseStats,
    adminPassword ? { adminPassword } : "skip",
  );
  const unreadAlerts = abuseStats?.unreadAlerts ?? 0;
  // Money waiting on a human. The badge is the whole point: a payment nobody
  // opens the panel to check is a customer who paid and got nothing.
  const pendingPayments = useQuery(
    api.subscriptions.adminListPendingPayments,
    adminPassword ? { adminPassword } : "skip",
  );
  const pendingPaymentCount =
    pendingPayments?.filter((p) => p.awaitingVerification).length ?? 0;

  const tabs: { id: AdminTab; label: string; icon: typeof LayoutDashboard; badge?: number }[] = [
    { id: "overview", label: "Overview", icon: BarChart3 },
    { id: "products", label: "Products", icon: Package },
    { id: "users", label: "Distributors", icon: Users },
    { id: "security", label: "Security", icon: Shield, badge: unreadAlerts },
    { id: "innercircle", label: "Premium access", icon: Crown },
    { id: "mediaapi", label: "Media API", icon: Plug },
    { id: "posterbridge", label: "Poster Bridge", icon: Share2 },
    { id: "payments", label: "Payments", icon: Banknote, badge: pendingPaymentCount },
    { id: "settings", label: "Settings", icon: Settings },
  ];

  return (
    <>
    {/* Desktop: fixed sidebar. Phone/tablet: the 256px rail + p-8 used to
        squeeze the admin content into an unusable column on a phone — on
        small screens the rail collapses into a scrollable top strip below. */}
    <aside className="hidden md:flex w-64 shrink-0 h-screen sticky top-0 glass-strong border-r border-white/30 flex-col">
      <div className="px-6 py-5 border-b border-white/20">
        <div className="flex items-center gap-3">
          <BrandMark size="md" />
          <div>
            <span className="text-lg font-bold tracking-tight text-foreground block leading-tight">
              Sumasales
            </span>
            <span className="text-[11px] font-medium text-emerald-700">Admin Panel</span>
          </div>
        </div>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => onTabChange(tab.id)}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all duration-200 ${
              activeTab === tab.id
                ? "bg-gradient-to-r from-emerald-600/15 to-teal-600/10 text-emerald-700 shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-white/40"
            }`}
          >
            <tab.icon className="h-5 w-5" />
            {tab.label}
            {!!tab.badge && tab.badge > 0 && (
              <span className="ml-auto bg-red-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                {tab.badge}
              </span>
            )}
          </button>
        ))}
      </nav>

      <div className="p-4 border-t border-white/20">
        <div className="glass-card rounded-xl p-3 mb-2">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-sm font-bold text-white">
              <Shield className="h-4 w-4" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-foreground truncate">Administrator</p>
              <p className="text-xs text-emerald-600 font-medium">Owner — admin access only</p>
            </div>
          </div>
        </div>
        <Button
          variant="ghost"
          className="w-full text-muted-foreground hover:text-foreground rounded-xl"
          onClick={onLock}
        >
          <Lock className="h-4 w-4 mr-2" />
          Lock Panel
        </Button>
        <Button
          variant="ghost"
          className="w-full text-muted-foreground hover:text-foreground rounded-xl"
          onClick={() => {
            signOut();
            navigate("/");
          }}
        >
          <LogOut className="h-4 w-4 mr-2" />
          Sign out
        </Button>
      </div>
    </aside>

    {/* Phone nav: same tabs, horizontally scrollable, always reachable. */}
    <nav className="md:hidden sticky top-0 z-30 glass-strong border-b border-white/30 px-2 py-2 flex items-center gap-1.5 overflow-x-auto">
      <span className="shrink-0 pr-1">
        <BrandMark size="sm" />
      </span>
      {tabs.map((tab) => (
        <button
          key={`mobile-${tab.id}`}
          onClick={() => onTabChange(tab.id)}
          className={`shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
            activeTab === tab.id
              ? "bg-gradient-to-r from-emerald-600/20 to-teal-600/15 text-emerald-700"
              : "text-muted-foreground hover:text-foreground hover:bg-white/40"
          }`}
        >
          <tab.icon className="h-4 w-4" />
          {tab.label}
          {!!tab.badge && tab.badge > 0 && (
            <span className="bg-red-500 text-white text-[9px] font-bold px-1 py-0.5 rounded-full">
              {tab.badge}
            </span>
          )}
        </button>
      ))}
      <button
        onClick={onLock}
        title="Lock panel"
        className="shrink-0 ml-auto flex items-center px-3 py-2 rounded-lg text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-white/40"
      >
        <Lock className="h-4 w-4" />
      </button>
    </nav>
    </>
  );
}

// ─── Premium access (owner grants by email — no codes anywhere) ─────────────
function AdminPremiumAccessTab(props: { adminPassword: string }) {
  const { adminPassword } = props;
  const overview = useQuery(api.innerCircle.getAdminOverview, { adminPassword });
  const accessSwitch = useQuery(api.innerCircle.getFreePremiumSwitch, { adminPassword });
  const setAccess = useMutation(api.innerCircle.setPremiumAccessByEmail);
  const grantMany = useMutation(api.innerCircle.setPremiumAccessForEmails);
  const setSwitch = useMutation(api.innerCircle.setFreePremiumSwitch);

  // One box, many addresses — the owner pastes the list straight from a
  // spreadsheet or an email thread and sees a verdict per address.
  const [emails, setEmails] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [results, setResults] = useState<
    { email: string; status: "granted" | "already" | "paused" | "removed" | "no_account"; name: string | null }[]
  >([]);

  const freeOn = accessSwitch?.enabled !== false;

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    setNotice("");
    try {
      await fn();
      setNotice(label);
    } catch (err) {
      setNotice(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const grant = async () => {
    // Email, @username or WhatsApp number — whatever the owner has for the
    // distributor. The server decides which account each item is.
    const list = emails
      .split(/[\s,;]+/)
      .map((e) => e.trim())
      .filter((e) => e.length >= 3);
    if (list.length === 0) {
      setNotice("Paste at least one email, username or WhatsApp number — one per line, or separated by commas.");
      return;
    }

    setBusy(true);
    setNotice("");
    setResults([]);
    try {
      const res = await grantMany({ adminPassword, emails: list, active: true });
      setResults(res.results as typeof results);

      const parts: string[] = [];
      if (res.granted) parts.push(`${res.granted} now on Premium`);
      if (res.already) parts.push(`${res.already} already had it`);
      if (res.paused) parts.push(`${res.paused} saved — parked until the switch is ON`);
      if (res.missing) parts.push(`${res.missing} had no account`);

      if (res.missing && res.missing === res.total) {
        setNotice(
          "None of those emails match a Sumasales account. Use the exact address each distributor signed up with — the box still has your list so you can fix it.",
        );
      } else {
        setNotice(
          `${parts.join(" · ")}. ${freeOn ? "They run Premium from now until you remove them here." : "Free Premium access is OFF, so nothing changes until you switch it ON."}` +
            (res.truncated
              ? ` Only the first ${res.results.length} were processed — paste the other ${res.truncated} in a second go.`
              : ""),
        );
      }

      // Keep the addresses that failed so they can be corrected, clear the rest.
      if (res.missing === 0) setEmails("");
    } catch (err) {
      setNotice(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleFreePremium = async () => {
    setBusy(true);
    setNotice("");
    try {
      const next = !freeOn;
      await setSwitch({ adminPassword, enabled: next });
      setNotice(
        next
          ? "Free Premium access is ON — every granted email uses the system free again."
          : "Free Premium access is OFF — nobody gets Premium for free. The list is kept, just paused.",
      );
    } catch (err) {
      setNotice(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-foreground">Premium access</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Paste the emails you want on Premium and they use the whole system free — no codes, no
          payment, no expiry. The switch turns that free access on or off for everybody at once.
        </p>
      </div>

      {notice && (
        <div className="glass-card rounded-xl p-3 text-sm text-foreground border-l-4 border-emerald-500">{notice}</div>
      )}

      {/* ── The master switch: free Premium ON / OFF for every granted email ── */}
      <div
        className={`glass-card rounded-2xl p-6 border ${
          freeOn ? "border-emerald-500/40 bg-emerald-500/5" : "border-red-400/40 bg-red-500/5"
        }`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-foreground mb-1 flex items-center gap-2">
              <Crown className={`h-5 w-5 ${freeOn ? "text-emerald-600" : "text-red-500"}`} />
              Free Premium access
              <span
                className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full ${
                  freeOn ? "bg-emerald-500/15 text-emerald-700" : "bg-red-500/15 text-red-700"
                }`}
              >
                {freeOn ? "On" : "Off"}
              </span>
            </h3>
            <p className="text-xs text-muted-foreground">
              {freeOn
                ? "ON — every email on the list below uses Premium for free, for as long as it stays on the list."
                : "OFF — nobody gets Premium for free. Paid Basic/Premium plans are untouched, and the email list is kept, only paused."}
            </p>
            <p className="text-[11px] text-muted-foreground mt-1">
              When ON they use the system for free; when off, no premium is given away.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={freeOn}
            aria-label="Free Premium access"
            onClick={() => void toggleFreePremium()}
            disabled={busy || accessSwitch === undefined}
            className={`relative h-8 w-14 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-50 ${
              freeOn ? "bg-emerald-500" : "bg-zinc-300"
            }`}
          >
            <span
              className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow-md transition-all duration-200 ${
                freeOn ? "left-7" : "left-1"
              }`}
            />
          </button>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 text-[11px] font-medium">
          <span className="rounded-full bg-emerald-500/10 text-emerald-700 px-2.5 py-1">
            {accessSwitch?.grantedCount ?? overview?.activeCount ?? 0} using Premium free
          </span>
          {(accessSwitch?.pausedCount ?? 0) > 0 && (
            <span className="rounded-full bg-amber-500/10 text-amber-700 px-2.5 py-1">
              {accessSwitch?.pausedCount} paused by the switch
            </span>
          )}
          <span className="rounded-full bg-background/60 text-muted-foreground px-2.5 py-1">
            Paid Basic/Premium customers are never affected
          </span>
        </div>
      </div>

      {/* Grant by email — the one way premium is given for free */}
      <div className="glass-card rounded-2xl p-6">
        <h3 className="text-lg font-bold text-foreground mb-1 flex items-center gap-2">
          <Mail className="h-5 w-5 text-amber-500" /> Give Premium access
        </h3>
        <p className="text-xs text-muted-foreground mb-4">
          Use the exact email, username or WhatsApp number on their Sumasales account — as many as
          you like, one per line (commas work too). A grant stays on, across devices and renewals,
          until you switch that person off below. Zernio keys stay member-owned: they connect their own
          Instagram/Facebook and TikTok keys, and nobody pays Zernio.
        </p>
        <textarea
          value={emails}
          onChange={(e) => setEmails(e.target.value)}
          rows={4}
          autoFocus
          placeholder={"brenda@gmail.com\n@washley or 0712 345 678\nbrian@gmail.com, +254 700 000 001"}
          className="w-full glass-input rounded-xl px-4 py-3 text-sm font-mono leading-relaxed resize-y"
        />
        <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-3">
          <button
            onClick={grant}
            disabled={busy || !emails.trim()}
            className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-5 py-2.5 text-sm font-bold text-white shadow-lg disabled:opacity-60"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : freeOn ? (
              "Give Premium access"
            ) : (
              "Save emails (paused)"
            )}
          </button>
          <p className="text-[11px] text-muted-foreground">
            {freeOn
              ? "Each line is matched to the account that signed up with it — email, username or WhatsApp number. Nothing is granted to an identifier with no account."
              : "Free Premium is OFF, so these are saved and activate the moment you switch it ON."}
          </p>
        </div>

        {results.length > 0 && (
          <div className="mt-4 space-y-1.5">
            {results.map((r) => {
              const meta: Record<string, { icon: string; cls: string; text: string }> = {
                granted: { icon: "✓", cls: "text-emerald-700", text: "now on Premium" },
                already: { icon: "•", cls: "text-muted-foreground", text: "already had it" },
                paused: { icon: "⏸", cls: "text-amber-700", text: "saved — waiting for the switch" },
                removed: { icon: "−", cls: "text-foreground", text: "access removed" },
                no_account: { icon: "✕", cls: "text-red-600", text: "no Sumasales account uses this" },
              };
              const m = meta[r.status];
              return (
                <div key={r.email} className="flex items-center gap-2 text-xs">
                  <span className={`w-4 shrink-0 font-bold ${m.cls}`}>{m.icon}</span>
                  <span className="font-medium text-foreground break-all">{r.email}</span>
                  <span className="text-muted-foreground">{m.text}{r.name ? ` · ${r.name}` : ""}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Members */}
      <div className="glass-card rounded-2xl p-6">
        <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
          <Crown className="h-5 w-5 text-amber-500" /> Granted accounts ({overview?.members?.length ?? 0})
        </h3>
        {!overview?.members || overview.members.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No one has owner-granted Premium access yet. Enter a sign-up email, username or WhatsApp
            number above.
          </p>
        ) : (
          <div className="space-y-3">
            {overview.members.map((m: any) => {
              // ON = the owner still wants this person on Premium. A parked
              // grant (saved while Free Premium is OFF) is still ON — it is
              // waiting for the master switch, not removed.
              const granted = m.active || m.paused;
              return (
              <div key={m.userId} className="glass-card rounded-xl p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-foreground">{m.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {m.email ? m.email : m.username ? `@${m.username}` : "no email"}
                      {m.whatsappNumber ? ` · ${m.whatsappNumber}` : ""}
                    </p>
                  </div>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      m.active
                        ? "bg-emerald-500/15 text-emerald-700"
                        : m.paused
                          ? "bg-amber-500/15 text-amber-700"
                          : "bg-red-500/15 text-red-700"
                    }`}
                  >
                    {m.active ? "PREMIUM · granted" : m.paused ? "PAUSED · switch off" : "REMOVED"}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Platforms: {m.connectedPlatforms?.length ? m.connectedPlatforms.join(", ") : "none"}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {m.active ? "TikTok daily quota: 3 posts/day" : "Premium features are off for this account."}
                    {m.grantedSince ? ` · granted ${new Date(m.grantedSince).toLocaleDateString()}` : ""}
                  </span>
                  {/* ONE SWITCH PER PERSON — the same control as the master
                      switch, so the owner can grant and revoke an individual
                      without hunting for a button. */}
                  <span className="ml-auto flex items-center gap-2">
                    <span
                      className={`text-[10px] font-bold ${
                        m.active
                          ? "text-emerald-700"
                          : granted
                            ? "text-amber-700"
                            : "text-muted-foreground"
                      }`}
                    >
                      {m.active
                        ? "Premium on"
                        : granted
                          ? "Saved · master switch off"
                          : "Premium off"}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={granted}
                      aria-label={`Premium access for ${
                        m.name || m.username || m.identifier || "this account"
                      }`}
                      title={
                        granted
                          ? "Turn Premium access off for this account"
                          : "Turn Premium access on for this account"
                      }
                      onClick={() =>
                        m.identifier &&
                        run(
                          granted
                            ? `${m.identifier} no longer has Premium access.`
                            : `${m.identifier} has Premium access again.`,
                          () =>
                            setAccess({
                              adminPassword,
                              email: m.identifier,
                              active: !granted,
                            }),
                        )
                      }
                      disabled={busy || !m.identifier}
                      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-50 ${
                        granted ? "bg-emerald-500" : "bg-zinc-300"
                      }`}
                    >
                      <span
                        className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow-md transition-all duration-200 ${
                          granted ? "left-6" : "left-1"
                        }`}
                      />
                    </button>
                  </span>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>

    </div>
  );
}

// ─── Overview ───────────────────────────────────────────────────────────────
// ─── Scale Pulse Pin ────────────────────────────────────────────────────────────────
/**
 * The owner's growth pin: paid-user milestones (50 / 100) and the WhatsApp
 * bridge's live status. Paid users = basic + premium + trials + owner-granted
 * access — free users never count (they don't ride the bridge).
 */
type ScalePulse = {
  paid: number;
  total: number;
  free: number;
  trials: number;
  pausedGrants: number;
  trialRule: string;
  breakdown: { basic: number; premium: number; innerCircleOnly: number };
  milestones: { target: number; reached: boolean; progressPct: number; remaining: number }[];
  nextMilestone: { target: number; progressPct: number; remaining: number } | null;
  bridgesInUse: number;
  bridgeLoadPct: number;
  recommendation: "healthy" | "plan_bridge" | "add_bridge";
};

type BridgeStatus = {
  configured: boolean;
  paired: boolean;
  queue: number;
  status: "ready" | "lagging" | "critical" | "not_connected" | "not_configured";
  queueWarn: number;
  queueCritical: number;
  // WHY it is down, in plain language — so the owner never has to read
  // Render logs to work out what stopped sending.
  reason?: string;
  // The host from WA_BRIDGE_URL — the service Convex is actually calling, so
  // a suspended page can be traced to that host instead of guessed at.
  bridgeHost?: string | null;
  // ONE-MESSAGE GUARD: the bridge remembers which messages it already
  // DELIVERED (per number + window), so a retry cannot arrive as a second
  // good morning. An older bridge reports no ledger.
  dedupeSupported?: boolean;
  // PHONE-NUMBER LINKING: true only when the deployed bridge is the new
  // build (its /health reports pairingCodePending). The panel hides the
  // phone option on an older bridge instead of showing a dead button.
  pairingCodeSupported?: boolean;
};

function ScalePulsePin({
  pulse,
  bridge,
  onRefreshBridge,
  adminPassword,
}: {
  pulse: ScalePulse;
  bridge: BridgeStatus | null;
  onRefreshBridge: () => void;
  adminPassword?: string;
}) {
  // The QR is fetched by a password-gated Convex action (the bridge's /qr is
  // header-guarded, and the shared secret must never reach the browser), so
  // the panel only ever receives a data URL for the image below.
  const getPairingQr = useAction(api.waRouter.getPairingQr);
  const getPairingCode = useAction(api.waRouter.getPairingCode);
  const [pairing, setPairing] = useState<{
    loading: boolean;
    dataUrl: string | null;
    message: string | null;
  }>({ loading: false, dataUrl: null, message: null });
  // Link by phone number: the owner types the business WhatsApp number, the
  // bridge returns an 8-character code, and the owner types that code on the
  // phone (WhatsApp → Linked devices → Link a device → Link with phone
  // number). No camera scan — the fallback when the QR will not link.
  const [linkPhone, setLinkPhone] = useState("");
  const [codeState, setCodeState] = useState<{
    loading: boolean;
    code: string | null;
    phone: string | null;
    message: string | null;
  }>({ loading: false, code: null, phone: null, message: null });

  const showPairingCode = async () => {
    if (!adminPassword || codeState.loading) return;
    const phone = linkPhone.trim();
    if (!phone) {
      setCodeState({ loading: false, code: null, phone: null, message: "Type your WhatsApp number first." });
      return;
    }
    setCodeState({ loading: true, code: null, phone: null, message: null });
    try {
      const r = await getPairingCode({ adminPassword, phone });
      if (r.status === "code") {
        setCodeState({ loading: false, code: r.formatted, phone: r.phone, message: null });
      } else if (r.status === "paired") {
        setCodeState({ loading: false, code: null, phone: null, message: "The bridge is already connected. Tap Refresh above." });
      } else {
        setCodeState({ loading: false, code: null, phone: null, message: r.error });
      }
    } catch {
      setCodeState({ loading: false, code: null, phone: null, message: "Could not reach the bridge from this deployment." });
    }
  };

  const showPairingQr = async () => {
    if (!adminPassword) return;
    setPairing({ loading: true, dataUrl: null, message: null });
    try {
      const r = await getPairingQr({ adminPassword });
      setPairing({
        loading: false,
        dataUrl: r.status === "qr" ? r.dataUrl : null,
        message: r.status === "qr" ? null : r.error,
      });
    } catch {
      setPairing({
        loading: false,
        dataUrl: null,
        message: "Could not reach the bridge from this deployment.",
      });
    }
  };
  const bridgeLabel: Record<string, { text: string; cls: string }> = {
    ready: { text: "Baileys ready", cls: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30" },
    lagging: { text: "Queue filling", cls: "bg-amber-500/15 text-amber-600 border-amber-500/30" },
    critical: { text: "Queue critical", cls: "bg-red-500/15 text-red-600 border-red-500/30" },
    not_connected: { text: "Bridge not paired", cls: "bg-amber-500/15 text-amber-600 border-amber-500/30" },
    not_configured: { text: "Bridge not configured", cls: "bg-zinc-500/15 text-zinc-500 border-zinc-500/30" },
  };
  const bs = bridge ? bridgeLabel[bridge.status] : { text: "Checking…", cls: "bg-zinc-500/15 text-zinc-500 border-zinc-500/30" };

  const recText =
    pulse.recommendation === "add_bridge"
      ? "Add a second bridge — this one is full"
      : pulse.recommendation === "plan_bridge"
        ? "Approaching capacity — plan bridge #2"
        : "Capacity healthy";

  return (
    <div className="glass-card rounded-2xl p-6 border border-amber-500/20">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-white shadow-lg">
            <TrendingUp className="h-4 w-4" />
          </div>
          <div>
            <h3 className="font-bold text-foreground">Scale Pulse</h3>
            <p className="text-xs text-muted-foreground">Monthly paid users — bridge capacity watch</p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className={`px-3 py-1 rounded-full text-xs font-semibold border ${bs.cls}`}>
            {bs.text}
          </span>
          {bridge && (
            <span
              className={`text-[10px] font-semibold ${bridge.dedupeSupported ? "text-emerald-600" : "text-amber-600"}`}
              title={
                bridge.dedupeSupported
                  ? "The bridge refuses to deliver the same message twice — one good morning, one goodnight, one per 3-hour window, one Monday report."
                  : "Redeploy worker/whatsapp-bridge.mjs to turn on the one-message guard."
              }
            >
              {bridge.dedupeSupported
                ? "One-message guard: on"
                : "One-message guard: bridge update needed"}
            </span>
          )}
        </div>
      </div>

      {/* The badge alone left the owner stuck: "not paired" with no reason and
          no way to re-pair except the Render logs. Show the bridge's own
          diagnosis and its QR while it is down. */}
      {bridge && (bridge.status === "not_connected" || bridge.status === "not_configured") && (
        <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
          <p className="text-xs leading-relaxed text-foreground">
            {bridge.reason ?? "The bridge is not accepting sends."}
          </p>
          {bridge.bridgeHost && (
            <p className="mt-1 text-[11px] text-muted-foreground">
              Convex calls <span className="font-mono">{bridge.bridgeHost}</span>
            </p>
          )}
          {bridge.status === "not_configured" ? (
            <p className="mt-1 text-[11px] text-muted-foreground">
              Set the missing variables in Convex → Settings → Environment Variables, then Refresh.
            </p>
          ) : (
            <>
              <p className="mt-2 text-[11px] font-semibold text-foreground">Link method 1 — QR code</p>
              <Button
                size="sm"
                variant="outline"
                className="mt-1 h-7 border-amber-500/40 text-amber-700"
                disabled={!adminPassword || pairing.loading}
                onClick={() => void showPairingQr()}
              >
                {pairing.loading ? "Fetching QR…" : pairing.dataUrl ? "New QR" : "Show pairing QR"}
              </Button>
              {pairing.dataUrl && (
                <>
                  <img
                    src={pairing.dataUrl}
                    alt="WhatsApp pairing QR code"
                    className="mt-2 h-44 w-44 rounded-xl border border-amber-500/30 bg-white p-2"
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    WhatsApp → Linked devices → Link a device. A QR expires in about a minute — tap
                    New QR for a fresh one.
                  </p>
                </>
              )}
              {pairing.message && (
                <p className="mt-1 text-[11px] text-muted-foreground">{pairing.message}</p>
              )}
              <p className="mt-3 text-[11px] font-semibold text-foreground">Link method 2 — phone number (no scan)</p>
              {bridge.pairingCodeSupported ? (
                <>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <input
                      value={linkPhone}
                      onChange={(e) => setLinkPhone(e.target.value)}
                      inputMode="tel"
                      placeholder="0712345678"
                      className="glass-input h-8 w-44 rounded-lg px-3 text-sm"
                      aria-label="WhatsApp number to link"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 border-amber-500/40 text-amber-700"
                      disabled={!adminPassword || codeState.loading}
                      onClick={() => void showPairingCode()}
                    >
                      {codeState.loading ? "Getting code…" : "Get linking code"}
                    </Button>
                  </div>
                  {codeState.code && (
                    <div className="mt-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3">
                      <p className="text-[11px] text-muted-foreground">Type this code on the phone {codeState.phone ? `(${codeState.phone})` : ""}:</p>
                      <p className="mt-1 font-mono text-2xl font-bold tracking-[0.2em] text-foreground">{codeState.code}</p>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                        On that phone: WhatsApp → Linked devices → Link a device → Link with phone
                        number instead → type the code. It works in a few minutes only.
                      </p>
                    </div>
                  )}
                  {codeState.message && (
                    <p className="mt-1 text-[11px] text-muted-foreground">{codeState.message}</p>
                  )}
                </>
              ) : (
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  Phone-number linking is not on the bridge yet. Deploy the latest code on Render
                  (Manual Deploy → Deploy latest commit), then tap Refresh.
                </p>
              )}
            </>
          )}
        </div>
      )}

      {/* Paid, Basic, Premium and trials are FOUR separate numbers on purpose.
          "Free / Trials 78 / 14" read like one broken figure; the owner asked
          what it meant, so each count now says what it is. */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3">
        <div className="rounded-xl bg-background/60 p-3">
          <p className="text-xs text-muted-foreground">Paid users</p>
          <p className="text-2xl font-extrabold text-foreground">{pulse.paid}</p>
          <p className="text-[10px] text-muted-foreground leading-tight">Basic + Premium + granted</p>
        </div>
        <div className="rounded-xl bg-background/60 p-3">
          <p className="text-xs text-muted-foreground">Basic</p>
          <p className="text-2xl font-extrabold text-blue-500">{pulse.breakdown.basic}</p>
          <p className="text-[10px] text-muted-foreground leading-tight">paying</p>
        </div>
        <div className="rounded-xl bg-background/60 p-3">
          <p className="text-xs text-muted-foreground">Premium</p>
          <p className="text-2xl font-extrabold text-violet-500">{pulse.breakdown.premium}</p>
          <p className="text-[10px] text-muted-foreground leading-tight">paying</p>
        </div>
        <div className="rounded-xl bg-amber-500/10 p-3">
          <p className="text-xs text-amber-700">On free trial</p>
          <p className="text-2xl font-extrabold text-amber-600">{pulse.trials}</p>
          <p className="text-[10px] text-amber-700/80 leading-tight">no limit — 7 days each</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground mb-3">
        <span>
          <span className="font-semibold text-foreground">{pulse.free}</span> free account
          {pulse.free === 1 ? "" : "s"} (trial used up or not started)
        </span>
        {pulse.breakdown.innerCircleOnly > 0 && (
          <span>
            <span className="font-semibold text-amber-600">{pulse.breakdown.innerCircleOnly}</span> on
            granted Premium
          </span>
        )}
        {pulse.pausedGrants > 0 && (
          <span className="text-amber-600 font-medium">
            {pulse.pausedGrants} granted account{pulse.pausedGrants === 1 ? "" : "s"} paused — free
            Premium switch is OFF
          </span>
        )}
      </div>

      <p className="text-[11px] leading-relaxed text-muted-foreground mb-4">{pulse.trialRule}</p>

      <div className="space-y-3">
        {pulse.milestones.map((m) => (
          <div key={m.target}>
            <div className="flex justify-between text-xs mb-1">
              <span className={m.reached ? "font-semibold text-emerald-600" : "text-muted-foreground"}>
                {m.reached ? "✅ " : ""}{m.target} users {m.reached ? "reached!" : `— ${m.remaining} to go`}
              </span>
              <span className="text-muted-foreground">{m.progressPct}%</span>
            </div>
            <div className="h-2 rounded-full bg-background/80 overflow-hidden">
              <div
                className={`h-full rounded-full ${m.reached ? "bg-gradient-to-r from-emerald-500 to-teal-500" : "bg-gradient-to-r from-amber-500 to-orange-500"}`}
                style={{ width: `${m.progressPct}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex items-center justify-between text-xs">
        <span className="text-muted-foreground">
          Bridge load: {pulse.bridgeLoadPct}% ({pulse.bridgesInUse} bridge{pulse.bridgesInUse > 1 ? "s" : ""}) — {recText}
          {bridge && bridge.status !== "not_configured" ? ` · queue ${bridge.queue}/${bridge.queueCritical}` : ""}
        </span>
        <button onClick={onRefreshBridge} className="text-amber-600 hover:text-amber-500 font-medium">
          Refresh
        </button>
      </div>
    </div>
  );
}

function AdminOverviewTab({ adminPassword }: { adminPassword?: string }) {
  const postStats = useQuery(api.posts.getStats);
  const leadStats = useQuery(api.leads.getStats);
  const products = useQuery(api.products.list);
  const scalePulse = useQuery(
    api.adminScale.getScalePulse,
    adminPassword ? { adminPassword } : "skip",
  );
  // Live trend feed — what the built-in fetcher (and any external scraper)
  // has landed, per platform, and the hottest tags feeding the AI post engine.
  const trendReport = useQuery(
    api.trendIngest.getAdminTrendReport,
    adminPassword ? { adminPassword } : "skip",
  );
  const fetchTrendsNow = useAction(api.trendFetch.fetchTrendsNow);
  const [fetchingTrends, setFetchingTrends] = useState(false);

  const handleFetchTrends = useCallback(async () => {
    if (!adminPassword || fetchingTrends) return;
    setFetchingTrends(true);
    try {
      const r = await fetchTrendsNow({ adminPassword });
      if (r.fetched === 0) {
        toast.error("No trends retrieved", {
          description: "Every market feed failed — check the deployment's outbound network.",
        });
      } else {
        toast.success(`Fetched ${r.fetched} trending terms`, {
          description: `${r.accepted} live · ${r.refreshed} refreshed${r.failed ? ` · ${r.failed} market(s) failed` : ""}`,
        });
      }
    } catch (err) {
      toast.error("We could not refresh trends right now", {
        description: describeError(err).message,
      });
    } finally {
      setFetchingTrends(false);
    }
  }, [adminPassword, fetchingTrends, fetchTrendsNow]);
  const bridgeStatus = useAction(api.waRouter.getBridgeStatus);
  const [bridge, setBridge] = useState<BridgeStatus | null>(null);

  const fetchBridge = useCallback(async () => {
    if (!adminPassword) return undefined;
    try {
      return await bridgeStatus({ adminPassword });
    } catch {
      return null;
    }
  }, [adminPassword, bridgeStatus]);

  // The state update lands in the promise callback — the refresh effect and
  // the pulse card's Refresh button share this path, neither sets state
  // synchronously.
  const refreshBridge = useCallback(() => {
    fetchBridge().then((s) => {
      if (s !== undefined) setBridge(s);
    });
  }, [fetchBridge]);

  useEffect(() => {
    refreshBridge();
  }, [refreshBridge]);

  const statCards = [
    {
      label: "Total Products",
      value: products?.length ?? 0,
      icon: Package,
      color: "from-emerald-600 to-teal-700",
    },
    {
      label: "Total Posts",
      value: postStats?.totalPosts ?? 0,
      icon: Share2,
      color: "from-blue-500 to-blue-600",
    },
    {
      label: "Published Posts",
      value: postStats?.publishedPosts ?? 0,
      icon: Eye,
      color: "from-violet-500 to-purple-600",
    },
    {
      label: "Total Leads",
      value: leadStats?.totalLeads ?? 0,
      icon: Users,
      color: "from-amber-500 to-orange-600",
    },
    {
      label: "Converted Leads",
      value: leadStats?.convertedLeads ?? 0,
      icon: TrendingUp,
      color: "from-emerald-500 to-green-600",
    },
    {
      label: "WhatsApp Taps",
      value: postStats?.whatsappClicks ?? 0,
      icon: MousePointerClick,
      color: "from-cyan-500 to-blue-600",
    },
  ];

  return (
    <motion.div variants={{ hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0, transition: { duration: 0.3 } } }} initial="hidden" animate="visible" className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-foreground">System Overview</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Platform-wide metrics and activity at a glance.
        </p>
      </div>

      {scalePulse && (
        <ScalePulsePin
          pulse={scalePulse}
          bridge={bridge}
          onRefreshBridge={refreshBridge}
          adminPassword={adminPassword}
        />
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {statCards.map((stat, i) => (
          <motion.div
            key={i}
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
            className="glass-card rounded-2xl p-6 hover:bg-white/70 transition-all duration-200"
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">{stat.label}</p>
                <p className="mt-2 text-3xl font-extrabold text-foreground">
                  {stat.value.toLocaleString()}
                </p>
              </div>
              <div className={`flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br ${stat.color} text-white shadow-lg`}>
                <stat.icon className="h-5 w-5" />
              </div>
            </div>
          </motion.div>
        ))}
      </div>

      {/* ── Trending hashtag feed (scraping repo → AI engine) ── */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-lg">
              <TrendingUp className="h-4 w-4" />
            </div>
            <div>
              <h3 className="font-bold text-foreground">Trending Hashtag Feed</h3>
              <p className="text-xs text-muted-foreground">Auto-fetched live trends (Google Trends · our markets) feeding AI posts (7-day window)</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className={`px-3 py-1 rounded-full text-xs font-semibold border ${trendReport && trendReport.total > 0 ? "bg-emerald-500/15 text-emerald-600 border-emerald-500/30" : "bg-zinc-500/15 text-zinc-500 border-zinc-500/30"}`}>
              {trendReport === undefined ? "Loading…" : trendReport.total > 0 ? `${trendReport.total} live` : "Awaiting first fetch"}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void handleFetchTrends()}
              disabled={!adminPassword || fetchingTrends}
              className="h-8"
            >
              {fetchingTrends ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <TrendingUp className="h-3.5 w-3.5" />}
              Fetch now
            </Button>
          </div>
        </div>

        {trendReport && trendReport.total > 0 && (
          <>
            <div className="grid grid-cols-3 gap-3 mb-4">
              {(["facebook", "instagram", "tiktok"] as const).map((p) => (
                <div key={p} className="rounded-xl bg-background/60 p-3 text-center">
                  <p className="text-xs capitalize text-muted-foreground">{p}</p>
                  <p className="text-xl font-extrabold text-foreground">{trendReport.byPlatform[p] ?? 0}</p>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {trendReport.hottest.map((t) => (
                <span
                  key={`${t.platform}-${t.hashtag}`}
                  className="text-xs px-2 py-1 rounded-full bg-emerald-500/10 text-emerald-700 font-medium"
                  title={`${t.platform} · ${t.country ?? "global"} · ${t.niche} · heat ${Math.round(t.score)}`}
                >
                  {t.hashtag}
                </span>
              ))}
            </div>
          </>
        )}
        {trendReport && trendReport.total === 0 && (
          <p className="text-sm text-muted-foreground">
            No trends yet. The built-in fetcher pulls live public trends every 6 hours — tap <span className="font-semibold">Fetch now</span> to run it immediately. External scrapers can still push platform-native tags to <code className="text-xs">POST /api/trends/ingest</code> with an API key.
          </p>
        )}
      </div>
    </motion.div>
  );
}// ─── Products Management ────────────────────────────────────────────────────
function AdminProductsTab({ adminPassword }: { adminPassword: string }) {
  const products = useQuery(api.productMedia.listWithMedia);
  const generateUploadUrl = useMutation(api.productMedia.generateUploadUrl);
  const setOfficialPhoto = useMutation(api.productMedia.setOfficialPhoto);
  const setOfficialPhoto2 = useMutation(api.productMedia.setOfficialPhoto2);
  const setActiveOfficialPhoto = useMutation(api.productMedia.setActiveOfficialPhoto);
  const deleteProduct = useMutation(api.productMedia.deleteProduct);
  const addAdImage = useMutation(api.productMedia.addAdImage);
  const removeAdImage = useMutation(api.productMedia.removeAdImage);
  const addVideoAd = useMutation(api.productMedia.addVideoAd);
  const removeVideoAd = useMutation(api.productMedia.removeVideoAd);
  const addExternalVideoAd = useMutation(api.productMedia.addExternalVideoAd);
  const addExternalAdImage = useMutation(api.productMedia.addExternalAdImage);
  const addProduct = useMutation(api.products.addProduct);
  // ─── Price editing (the owner sets prices by hand; scrape fills the rest) ───
  const updatePrice = useMutation(api.products.updatePrice);
  const [editingPrice, setEditingPrice] = useState<string | null>(null);
  const [priceDraft, setPriceDraft] = useState("");
  const [priceBusy, setPriceBusy] = useState(false);

  const handlePriceSave = async (productId: string, productName: string) => {
    setPriceBusy(true);
    try {
      await updatePrice({ productId: productId as any, price: priceDraft, adminPassword });
      toast.success(`Price saved for ${productName}.`);
      setEditingPrice(null);
    } catch (err: any) {
      const friendly = describeError(err);
      toast.error(friendly.title || "Price update failed.", {
        description: friendly.message,
      });
    } finally {
      setPriceBusy(false);
    }
  };
  // ─── Bulk catalog import (plain data — AI Sync is retired) ───
  const previewCatalog = useMutation(api.catalogSync.previewCatalog);
  const importCatalog = useMutation(api.catalogSync.importCatalog);
  const [showCatalogImport, setShowCatalogImport] = useState(false);
  const [catalogText, setCatalogText] = useState("");
  const [catalogPreview, setCatalogPreview] = useState<{ count: number; products: { name: string; category: string; price: string | null }[] } | null>(null);
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [expandedProduct, setExpandedProduct] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [addLoading, setAddLoading] = useState(false);
  const [addResult, setAddResult] = useState<{ success: boolean; message: string } | null>(null);
  const [, setNewProductId] = useState<string | null>(null);
  // Owner add-product state (the AI step is retired — the owner types the
  // label facts themselves; anything they enter is instantly quotable).
  const [addStep, setAddStep] = useState<1 | 2>(1); // 1=details, 2=review+accept

  const [syncForm, setSyncForm] = useState({
    name: "", category: "", description: "",
    dosage: "", childDosage: "", supplementForm: "", whenToUse: "", howToTake: "",
    isPregnancySafe: false as boolean | undefined, pregnancyNotes: "",
    isChildSafe: false as boolean | undefined, childAgeRange: "",
    contraindications: "", benefits: "", keyIngredients: "", price: "",
  });

  // (AI Sync handlers retired with the feature.)

  const handleCatalogPreview = async () => {
    if (!catalogText.trim()) {
      toast.error("Paste your catalog text first (or choose a .csv/.txt file).");
      return;
    }
    setCatalogBusy(true);
    try {
      const result = await previewCatalog({ adminPassword, catalogText });
      setCatalogPreview(result);
      if (result.count === 0) toast.error("No products detected — one product per line, or CSV with a `name` column.");
    } catch (err: any) {
      toast.error(describeError(err).title || "Preview failed.");
    } finally {
      setCatalogBusy(false);
    }
  };

  const handleCatalogImport = async () => {
    if (!catalogText.trim()) return;
    setCatalogBusy(true);
    try {
      const result = await importCatalog({ adminPassword, catalogText });
      if (result.error) {
        toast.error(result.error);
      } else {
        toast.success(`Catalog imported: ${result.created} new, ${result.updated} updated.`);
        setCatalogPreview(null);
        setCatalogText("");
      }
    } catch (err: any) {
      toast.error(describeError(err).title || "Import failed.");
    } finally {
      setCatalogBusy(false);
    }
  };

  const handleCatalogFile = useCallback(async (file: File) => {
    if (!/\.(csv|txt|tsv)$/i.test(file.name)) {
      toast.error("Please choose a .csv, .txt, or .tsv file.");
      return;
    }
    try {
      const text = await file.text();
      setCatalogText(text);
      setCatalogPreview(null);
      toast.success(`Loaded ${file.name} — now click "Preview import".`);
    } catch {
      toast.error("Could not read that file.");
    }
  }, []);

  const handleAcceptSync = async () => {
    setAddLoading(true);
    setAddResult(null);
    try {
      const benefits = syncForm.benefits.split(',').map(b => b.trim()).filter(Boolean);
      const keyIngredients = syncForm.keyIngredients.split(',').map(k => k.trim()).filter(Boolean);
      const contraindications = syncForm.contraindications.split(',').map(c => c.trim()).filter(Boolean);
      const result = await addProduct({
        name: syncForm.name.trim(),
        category: syncForm.category.trim(),
        description: syncForm.description.trim(),
        benefits: benefits.length > 0 ? benefits : ["Supports overall wellness"],
        usage: syncForm.dosage.trim() || "Take as directed on the packaging",
        keyIngredients: keyIngredients.length > 0 ? keyIngredients : [],
        price: syncForm.price.trim() || undefined,
        dosage: syncForm.dosage.trim() || undefined,
        childDosage: syncForm.childDosage.trim() || undefined,
        supplementForm: syncForm.supplementForm.trim() || undefined,
        whenToUse: syncForm.whenToUse.trim() || undefined,
        howToTake: syncForm.howToTake.trim() || undefined,
        isPregnancySafe: syncForm.isPregnancySafe,
        pregnancyNotes: syncForm.pregnancyNotes.trim() || undefined,
        isChildSafe: syncForm.isChildSafe,
        childAgeRange: syncForm.childAgeRange.trim() || undefined,
        contraindications: contraindications.length > 0 ? contraindications : undefined,
        frequentlyAskedQuestions: [],
        adminPassword,
      });
      setNewProductId(result.productId);
      setAddResult({ success: true, message: `✅ "${syncForm.name}" is now in the system! The AI Product Recommender can recommend it. Upload photos and ad videos below.` });
      // Reset everything
      setAddStep(1);
      setSyncForm({ name: "", category: "", description: "", benefits: "", keyIngredients: "", price: "", dosage: "", childDosage: "", supplementForm: "", whenToUse: "", howToTake: "", isPregnancySafe: false, pregnancyNotes: "", isChildSafe: false, childAgeRange: "", contraindications: "" });
    } catch (err: any) {
      setAddResult({ success: false, message: err?.message || "Failed to add product." });
    } finally {
      setAddLoading(false);
    }
  };

  const categories = products
    ? ["All", ...Array.from(new Set(products.map((p) => p.category))).sort()]
    : ["All"];

  const filtered =
    products?.filter(
      (p) => selectedCategory === "All" || p.category === selectedCategory,
    ) ?? [];

  const handleUpload = async (
    productId: string,
    type: "official" | "official2" | "adImage" | "videoAd",
    file: File,
  ) => {
    // Client-side validation: fail fast with a clear message instead of a
    // cryptic server error after a long upload. NOTE: file.type can be EMPTY
    // (or "application/octet-stream") on Android/iOS camera pickers — resolve
    // it to a real MIME via the filename extension (same resolver the server
    // uses), then enforce EXACTLY the policy the server enforces so the two
    // can never disagree about what an ad upload accepts.
    const isVideo = type === "videoAd";
    const effectiveType = resolveUploadMimeType(file.type, file.name);
    const allowed = isVideo ? ALLOWED_VIDEO_MIME_TYPES : ALLOWED_IMAGE_MIME_TYPES;
    if (!(allowed as readonly string[]).includes(effectiveType)) {
      toast.error(
        isVideo
          ? "Please choose an MP4, MOV or WebM video — most phone cameras record MP4."
          : "Please choose an image file (PNG, JPG, WebP).",
      );
      return;
    }
    const maxMb = isVideo ? MAX_VIDEO_MB : MAX_IMAGE_MB;
    if (file.size > maxMb * 1024 * 1024) {
      toast.error(`File is too large (max ${maxMb}MB for ${isVideo ? "videos" : "photos"}).`);
      return;
    }

    const label = type === "official" ? "Photo A" : type === "official2" ? "Photo B" : isVideo ? "Video ad" : "Promo image";
    setUploading(`${productId}-${type}`);
    toast.info(`Uploading ${label}...`);
    try {
      const uploadUrl = await generateUploadUrl({
        adminPassword,
        fileType: effectiveType,
        fileSizeBytes: file.size,
        originalFileName: file.name,
      });
      const result = await fetch(uploadUrl, {
        method: "POST",
        // NEVER send file.type raw: phone pickers leave it empty, and an
        // empty Content-Type header makes the storage endpoint reject the
        // upload (the "works on desktop, fails on the phone" bug).
        headers: { "Content-Type": effectiveType },
        body: file,
      });
      if (!result.ok) {
        let detail = `${result.status} ${result.statusText}`;
        try {
          const body = await result.json();
          if (body?.message) detail = body.message;
        } catch { /* non-JSON error body */ }
        throw new Error(`Storage rejected the file: ${detail}`);
      }
      const { storageId } = await result.json();
      if (!storageId) throw new Error("Upload did not return a file reference.");

      if (type === "official") {
        await setOfficialPhoto({ productId: productId as any, storageId, adminPassword, originalFileName: file.name });
        // If this is the first official photo, auto-set it as active
        const product = products?.find((p) => p._id === productId);
        if (product && !product.officialPhotoUrl) {
          await setActiveOfficialPhoto({ productId: productId as any, activeSlot: "1", adminPassword });
        }
      } else if (type === "official2") {
        await setOfficialPhoto2({ productId: productId as any, storageId, adminPassword, originalFileName: file.name });
      } else if (type === "adImage") {
        await addAdImage({ productId: productId as any, storageId, adminPassword, originalFileName: file.name });
      } else {
        await addVideoAd({ productId: productId as any, storageId, adminPassword, originalFileName: file.name });
      }
      toast.success(`${label} uploaded successfully!`);
    } catch (err) {
      console.error("Upload failed:", err);
      // Friendly, specific guidance instead of raw server text.
      const friendly = describeError(err);
      toast.error(`${label} failed: ${friendly.title}`, { description: friendly.message });
    } finally {
      setUploading(null);
    }
  };

  const [, setDeleting] = useState<string | null>(null);

  const handleAddLink = async (
    productId: string,
    type: "videoAd" | "adImage",
    rawUrl: string,
  ) => {
    const url = rawUrl.trim();
    if (!url) return;
    if (!/^https:\/\/\S+$/i.test(url)) {
      toast.error("Please paste a full https link (e.g. https://www.facebook.com/reel/...).");
      return;
    }
    const label = type === "videoAd" ? "Video link" : "Image link";
    setUploading(`${productId}-link-${type}`);
    try {
      const fn = type === "videoAd" ? addExternalVideoAd : addExternalAdImage;
      const result = await fn({ productId: productId as any, url, adminPassword });
      if (result?.deduped) {
        toast.info(`${label} already attached — nothing added.`);
      } else {
        toast.success(`${label} attached! It now feeds the promo rotation.`);
      }
    } catch (err) {
      console.error("Link attach failed:", err);
      const friendly = describeError(err);
      toast.error(`${label} failed: ${friendly.title}`, { description: friendly.message });
    } finally {
      setUploading(null);
    }
  };

  const handleDelete = async (productId: string, productName: string) => {
    if (!window.confirm(`Are you sure you want to permanently delete "${productName}"? This cannot be undone and the product will be removed from all distributors.`)) {
      return;
    }
    setDeleting(productId);
    try {
      await deleteProduct({ productId: productId as any, adminPassword });
      toast.success(`"${productName}" has been deleted.`);
    } catch (err) {
      console.error("Delete failed:", err);
      const friendly = describeError(err);
      toast.error(`Delete failed: ${friendly.title}`, { description: friendly.message });
    } finally {
      setDeleting(null);
    }
  };

  return (
    <motion.div variants={{ hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0, transition: { duration: 0.3 } } }} initial="hidden" animate="visible" className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-foreground">Product Media Manager</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Manage your product catalog. Add new products, upload photos, ad images, and video ads.
          </p>
          <p className="mt-2 text-3xl font-extrabold tracking-tight text-foreground">
            {products?.length ?? 0}
            <span className="ml-2 text-sm font-semibold text-emerald-600">products in the catalog</span>
            <span className="ml-3 text-sm font-medium text-muted-foreground">
              · {products?.filter((p: any) => p.price).length ?? 0} priced
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => { setShowAddProduct(!showAddProduct); if (!showAddProduct) setAddStep(1); }}
            className="px-4 py-2.5 rounded-xl text-sm font-bold bg-gradient-to-r from-emerald-600 to-teal-700 text-white shadow-lg shadow-emerald-600/25 hover:shadow-xl hover:scale-105 transition-all"
          >
            + Add Product
          </button>
        </div>
      </div>

      {/* ─── Bulk Catalog Import (plain data — the Health Guide is the AI brain) ─── */}
      <div className="glass-card rounded-2xl p-6 border border-violet-300/30 bg-gradient-to-br from-violet-500/5 to-fuchsia-500/5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
              📦 BF Suma Catalog Import
            </h3>
            <p className="text-xs text-muted-foreground mt-1 max-w-2xl">
              Paste or upload your BF Suma product catalog (one product per line, or a CSV with a <code className="px-1 bg-muted rounded">name</code> column). This imports names, categories and prices only — dosing facts come from the Health Guide below and from what you type per product, never from AI guesses.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowCatalogImport(!showCatalogImport)}
              className="px-4 py-2.5 rounded-xl text-sm font-bold bg-white/60 dark:bg-white/10 border border-violet-300/40 text-violet-700 dark:text-violet-300 hover:bg-violet-500/10 transition-all"
            >
              {showCatalogImport ? "Hide importer" : "Upload catalog"}
            </button>
          </div>
        </div>

        {/* MAIN BOOK — the AI's single source of truth (owner-uploaded PDF) */}
        <KnowledgeBookCard adminPassword={adminPassword} />
        <ProductCaptionManager adminPassword={adminPassword} />

        {showCatalogImport && (
          <div className="mt-4 space-y-3">
            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold border border-dashed border-violet-400/50 text-violet-700 dark:text-violet-300 hover:bg-violet-500/10 cursor-pointer transition-all">
              <Upload className="w-4 h-4" /> Choose .csv / .txt file
              <input
                type="file"
                accept=".csv,.txt,.tsv,text/csv,text/plain"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleCatalogFile(f);
                  e.currentTarget.value = "";
                }}
              />
            </label>
            <textarea
              value={catalogText}
              onChange={(e) => { setCatalogText(e.target.value); setCatalogPreview(null); }}
              rows={7}
              placeholder={`NMN Duo Release | Immune Booster | KES 3,500
4 in 1 Ginseng Coffee | Sport Fit | KES 1,200
Cistanch | Men's Health | KES 2,800

— or CSV: name,category,description,price`}
              className="w-full glass-input rounded-xl px-3 py-2 text-sm font-mono resize-y"
            />
            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={handleCatalogPreview}
                disabled={catalogBusy || !catalogText.trim()}
                className="px-4 py-2 rounded-xl text-sm font-bold bg-white/60 dark:bg-white/10 border border-violet-300/40 text-violet-700 dark:text-violet-300 hover:bg-violet-500/10 transition-all disabled:opacity-50"
              >
                Preview import
              </button>
              <button
                onClick={handleCatalogImport}
                disabled={catalogBusy || !catalogText.trim() || !catalogPreview || catalogPreview.count === 0}
                className="px-4 py-2 rounded-xl text-sm font-bold bg-gradient-to-r from-emerald-600 to-teal-700 text-white shadow-lg shadow-emerald-600/25 hover:shadow-xl transition-all disabled:opacity-50"
              >
                Import {catalogPreview ? `(${catalogPreview.count} products)` : ""}
              </button>
              {catalogBusy && <Loader2 className="w-4 h-4 animate-spin text-violet-500" />}
            </div>
            {catalogPreview && catalogPreview.count > 0 && (
              <div className="rounded-xl bg-white/50 dark:bg-black/20 border border-violet-200/40 p-3">
                <p className="text-xs font-semibold text-foreground mb-2">
                  Detected {catalogPreview.count} product{catalogPreview.count === 1 ? "" : "s"}:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {catalogPreview.products.map((p, i) => (
                    <span key={i} className="px-2 py-0.5 rounded-full text-[11px] bg-violet-500/10 text-violet-700 dark:text-violet-300 border border-violet-300/30">
                      {p.name}{p.price ? ` · ${p.price}` : ""}
                    </span>
                  ))}
                </div>
                {catalogPreview.count > catalogPreview.products.length && (
                  <p className="text-[11px] text-muted-foreground mt-2">…and {catalogPreview.count - catalogPreview.products.length} more</p>
                )}
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">
              Tip: ask BF Suma for their official product list, or copy it from bfsuma.com. Importing never deletes anything — existing products are matched by name and only updated.
            </p>
          </div>
        )}
      </div>

      {/* AI Sync Add Product Flow */}
      {showAddProduct && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          className="glass-card rounded-2xl p-6 border border-emerald-300/30 bg-gradient-to-br from-emerald-500/5 to-teal-500/5"
        >
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-lg font-bold text-foreground">➕ Add New Product</h3>
              <p className="text-xs text-muted-foreground mt-0.5">Enter the product details exactly as the label states → Accept into system</p>
            </div>
            <button onClick={() => { setShowAddProduct(false); setAddStep(1); setAddResult(null); setNewProductId(null); }} className="text-muted-foreground hover:text-foreground">✕</button>
          </div>
          {/* Step indicator */}
          <div className="flex items-center gap-2 mb-5">
            {[1, 2].map(step => (
              <div key={step} className="flex items-center gap-2">
                <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                  addStep >= step ? "bg-emerald-500 text-white" : "bg-white/30 text-muted-foreground"
                }`}>{addStep > step ? "✓" : step}</div>
                <span className={`text-xs font-medium ${addStep >= step ? "text-foreground" : "text-muted-foreground"}`}>
                  {step === 1 ? "Details" : "Review & Accept"}
                </span>
                {step < 2 && <div className={`w-8 h-0.5 ${addStep > step ? "bg-emerald-500" : "bg-white/30"}`} />}
              </div>
            ))}
          </div>
          {/* Success/Error banner */}
          {addResult && (
            <div className={`mb-4 p-3 rounded-xl text-sm font-medium ${addResult.success ? "bg-emerald-500/15 text-emerald-700 border border-emerald-300/40" : "bg-red-500/15 text-red-700 border border-red-300/40"}`}>
              {addResult.message}
            </div>
          )}
          {/* STEP 1: details, exactly as the label states */}
          {addStep === 1 && (
            <div className="space-y-4">
              <p className="text-sm text-foreground">Enter the product name and category. Fill the dosing fields below from the product label — what you enter here is what the AI quotes, so type only what the label says.</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-medium text-foreground">Product Name *</label>
                  <input value={syncForm.name} onChange={e => setSyncForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. Quad-Reishi Capsules" className="w-full glass-input rounded-xl px-3 py-2.5 text-sm mt-1" onKeyDown={e => e.key === "Enter" && syncForm.name.trim() && setAddStep(2)} />
                </div>
                <div>
                  <label className="text-xs font-medium text-foreground">Category</label>
                  <input value={syncForm.category} onChange={e => setSyncForm(f => ({ ...f, category: e.target.value }))} placeholder="e.g. Immune Booster, Women's Beauty" className="w-full glass-input rounded-xl px-3 py-2.5 text-sm mt-1" />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button onClick={() => setShowAddProduct(false)} className="px-4 py-2 rounded-xl text-sm text-muted-foreground hover:text-foreground">Cancel</button>
                <button
                  onClick={() => setAddStep(2)}
                  disabled={!syncForm.name.trim()}
                  className="px-6 py-2.5 rounded-xl text-sm font-bold bg-gradient-to-r from-emerald-600 to-teal-700 text-white shadow-lg disabled:opacity-50 transition-all"
                >
                  Review details →
                </button>
              </div>
            </div>
          )}
          {/* STEP 3: Review & Accept */}
          {addStep === 2 && (
            <div className="space-y-4">
              {/* Editable fields */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-foreground">Basic Info</h4>
                  <div>
                    <label className="text-xs font-medium text-foreground">Product Name *</label>
                    <input value={syncForm.name} onChange={e => setSyncForm(f => ({ ...f, name: e.target.value }))} className="w-full glass-input rounded-xl px-3 py-2 text-sm mt-1" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-foreground">Category *</label>
                    <input value={syncForm.category} onChange={e => setSyncForm(f => ({ ...f, category: e.target.value }))} className="w-full glass-input rounded-xl px-3 py-2 text-sm mt-1" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-foreground">Description *</label>
                    <textarea value={syncForm.description} onChange={e => setSyncForm(f => ({ ...f, description: e.target.value }))} rows={2} className="w-full glass-input rounded-xl px-3 py-2 text-sm mt-1 resize-none" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-foreground">Benefits (comma-separated)</label>
                    <textarea value={syncForm.benefits} onChange={e => setSyncForm(f => ({ ...f, benefits: e.target.value }))} rows={2} className="w-full glass-input rounded-xl px-3 py-2 text-sm mt-1 resize-none" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-foreground">Key Ingredients (comma-separated)</label>
                    <input value={syncForm.keyIngredients} onChange={e => setSyncForm(f => ({ ...f, keyIngredients: e.target.value }))} className="w-full glass-input rounded-xl px-3 py-2 text-sm mt-1" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-foreground">Price</label>
                    <input value={syncForm.price} onChange={e => setSyncForm(f => ({ ...f, price: e.target.value }))} className="w-full glass-input rounded-xl px-3 py-2 text-sm mt-1" />
                  </div>
                </div>
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-foreground">Dosage & Safety</h4>
                  <div>
                    <label className="text-xs font-medium text-foreground">Dosage (Adults)</label>
                    <input value={syncForm.dosage} onChange={e => setSyncForm(f => ({ ...f, dosage: e.target.value }))} className="w-full glass-input rounded-xl px-3 py-2 text-sm mt-1" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-foreground">Dosage (Children)</label>
                    <input value={syncForm.childDosage} onChange={e => setSyncForm(f => ({ ...f, childDosage: e.target.value }))} className="w-full glass-input rounded-xl px-3 py-2 text-sm mt-1" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-foreground">Supplement Form</label>
                    <input value={syncForm.supplementForm} onChange={e => setSyncForm(f => ({ ...f, supplementForm: e.target.value }))} className="w-full glass-input rounded-xl px-3 py-2 text-sm mt-1" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-foreground">When to Take</label>
                    <input value={syncForm.whenToUse} onChange={e => setSyncForm(f => ({ ...f, whenToUse: e.target.value }))} className="w-full glass-input rounded-xl px-3 py-2 text-sm mt-1" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-foreground">How to Take</label>
                    <input value={syncForm.howToTake} onChange={e => setSyncForm(f => ({ ...f, howToTake: e.target.value }))} className="w-full glass-input rounded-xl px-3 py-2 text-sm mt-1" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-foreground">Contraindications / Allergies</label>
                    <input value={syncForm.contraindications} onChange={e => setSyncForm(f => ({ ...f, contraindications: e.target.value }))} className="w-full glass-input rounded-xl px-3 py-2 text-sm mt-1" />
                  </div>
                  <div className="flex gap-4">
                    <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                      <input type="checkbox" checked={!!syncForm.isPregnancySafe} onChange={e => setSyncForm(f => ({ ...f, isPregnancySafe: e.target.checked }))} className="rounded" />
                      Safe for Pregnant Women
                    </label>
                    <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                      <input type="checkbox" checked={!!syncForm.isChildSafe} onChange={e => setSyncForm(f => ({ ...f, isChildSafe: e.target.checked }))} className="rounded" />
                      Safe for Children
                    </label>
                  </div>
                </div>
              </div>
              {/* Accept button */}
              <div className="flex justify-between items-center">
                <button onClick={() => setAddStep(1)} className="px-4 py-2 rounded-xl text-sm text-muted-foreground hover:text-foreground">← Start Over</button>
                <button
                  onClick={handleAcceptSync}
                  disabled={addLoading || !syncForm.name.trim() || !syncForm.category.trim() || !syncForm.description.trim()}
                  className="px-8 py-3 rounded-xl text-sm font-bold bg-gradient-to-r from-emerald-600 to-teal-700 text-white shadow-lg shadow-emerald-600/25 hover:shadow-xl disabled:opacity-50 transition-all"
                >
                  {addLoading ? "Saving..." : "✅ Accept into System"}
                </button>
              </div>
              <p className="text-xs text-muted-foreground text-center">After accepting, you can add official photos and video ads below.</p>
            </div>
          )}
          {/* Default state: show button to start */}
          {!showAddProduct && (
            <></>
          )}
        </motion.div>
      )}

      <div className="flex flex-wrap gap-2">
        {categories.map((cat) => (
          <button
            key={cat}
            onClick={() => setSelectedCategory(cat)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              selectedCategory === cat
                ? "bg-gradient-to-r from-emerald-600 to-teal-700 text-white"
                : "glass-card text-muted-foreground hover:text-foreground"
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="space-y-4">
        {filtered.map((product) => (
          <ProductMediaCard
            key={product._id}
            product={product}
            isExpanded={expandedProduct === product._id}
            onToggle={() => setExpandedProduct(expandedProduct === product._id ? null : product._id)}
            onUpload={handleUpload}
            onAddLink={handleAddLink}
            uploading={uploading}
            onDelete={handleDelete}
            onRemoveAdImage={(url) => removeAdImage({ productId: product._id, imageUrl: url, adminPassword })}
            onRemoveVideoAd={(url) => removeVideoAd({ productId: product._id, videoUrl: url, adminPassword })}
            onSetActivePhoto={(slot) => setActiveOfficialPhoto({ productId: product._id, activeSlot: slot, adminPassword })}
            editingPrice={editingPrice === product._id}
            priceDraft={priceDraft}
            priceBusy={priceBusy}
            onStartPriceEdit={() => { setEditingPrice(product._id); setPriceDraft(product.price ?? ""); }}
            onPriceDraftChange={(v) => setPriceDraft(v)}
            onPriceSave={() => handlePriceSave(product._id, product.name)}
            onPriceCancel={() => setEditingPrice(null)}
          />
        ))}
      </div>
    </motion.div>
  );
}

// ─── Paste-a-link row (external reel/image ingest) ──────────────────────────
function AdLinkRow({
  placeholder,
  disabled,
  onSubmit,
}: {
  placeholder: string;
  disabled: boolean;
  onSubmit: (url: string) => void;
}) {
  const [url, setUrl] = useState("");
  return (
    <form
      className="mt-3 flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = url.trim();
        if (!trimmed) return;
        onSubmit(trimmed);
        setUrl("");
      }}
    >
      <input
        type="url"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder={placeholder}
        className="flex-1 min-w-0 glass-input rounded-xl px-3 py-2 text-sm"
      />
      <button
        type="submit"
        disabled={disabled || !url.trim()}
        className="px-4 py-2 rounded-xl text-xs font-bold bg-white/60 dark:bg-white/10 border border-emerald-300/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 transition-all disabled:opacity-50 whitespace-nowrap"
      >
        + Attach Link
      </button>
    </form>
  );
}

// ─── Video ad tile: direct file → inline player, external link → badge + open ──
function VideoAdTile({ url, onRemove }: { url: string; onRemove: () => void }) {
  const isExternal = !url.includes("/storage/");
  if (isExternal) {
    return (
      <div className="relative group w-32 h-24 rounded-xl overflow-hidden bg-gradient-to-br from-slate-800 to-slate-900 border border-white/30">
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-center px-1"
        >
          <ExternalLink className="h-5 w-5 text-emerald-300" />
          <span className="text-[10px] text-emerald-200/90 font-medium leading-tight line-clamp-2">
            {(() => {
              try {
                const host = new URL(url).hostname.replace(/^www\./, "");
                return host.includes("facebook") ? "Facebook Reel" : host.includes("instagram") ? "Instagram Reel" : host;
              } catch {
                return "External video";
              }
            })()}
          </span>
        </a>
        <button
          onClick={onRemove}
          className="absolute top-1 right-1 bg-red-500 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs opacity-0 group-hover:opacity-100 transition-opacity"
        >
          ×
        </button>
      </div>
    );
  }
  return (
    <div className="relative group w-32 h-24 rounded-xl overflow-hidden bg-black/50 border border-white/30">
      <video src={url} className="w-full h-full object-cover" muted />
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="bg-white/80 rounded-full w-8 h-8 flex items-center justify-center">
          <span className="text-emerald-600 text-lg">▶</span>
        </div>
      </div>
      <button
        onClick={onRemove}
        className="absolute top-1 right-1 bg-red-500 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs opacity-0 group-hover:opacity-100 transition-opacity"
      >
        ×
      </button>
    </div>
  );
}

// ─── Product Media Card ─────────────────────────────────────────────────────
function ProductMediaCard({
  product,
  isExpanded,
  onToggle,
  onUpload,
  onAddLink,
  uploading,
  onDelete,
  onRemoveAdImage,
  onRemoveVideoAd,
  onSetActivePhoto,
  editingPrice,
  priceDraft,
  priceBusy,
  onStartPriceEdit,
  onPriceDraftChange,
  onPriceSave,
  onPriceCancel,
}: {
  product: any;
  isExpanded: boolean;
  onToggle: () => void;
  onUpload: (productId: string, type: "official" | "official2" | "adImage" | "videoAd", file: File) => void;
  onAddLink: (productId: string, type: "videoAd" | "adImage", url: string) => void;
  uploading: string | null;
  onDelete: (productId: string, productName: string) => void;
  onRemoveAdImage: (url: string) => void;
  onRemoveVideoAd: (url: string) => void;
  onSetActivePhoto: (slot: "1" | "2") => void;
  editingPrice: boolean;
  priceDraft: string;
  priceBusy: boolean;
  onStartPriceEdit: () => void;
  onPriceDraftChange: (v: string) => void;
  onPriceSave: () => void;
  onPriceCancel: () => void;
}) {
  const activeSlot = product.activeOfficialPhoto ?? "1";
  const displayImage = activeSlot === "2"
    ? (product.officialPhotoUrl2 || product.officialPhotoUrl || product.imageUrl)
    : (product.officialPhotoUrl || product.officialPhotoUrl2 || product.imageUrl);
  const isUploading = uploading?.startsWith(product._id);

  return (
    <div className="glass-card rounded-2xl overflow-hidden transition-all relative">
      {/* Header - always visible */}
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-4 p-4 hover:bg-white/30 transition-all text-left"
      >
        {/* Official photo thumbnail */}
        <div className="w-16 h-16 rounded-xl overflow-hidden bg-white/50 flex-shrink-0 flex items-center justify-center">
          {displayImage ? (
            <img src={displayImage} alt={product.name} className="w-full h-full object-contain" />
          ) : (
            <Package className="h-6 w-6 text-muted-foreground" />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="font-bold text-foreground truncate">{product.name}</h3>
            <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-600/10 text-emerald-700 font-medium flex-shrink-0">
              {product.category}
            </span>
            {editingPrice ? (
              <span className="flex items-center gap-1.5 flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                <input
                  value={priceDraft}
                  onChange={(e) => onPriceDraftChange(e.target.value)}
                  placeholder="K.sh 3,240.00"
                  className="w-32 glass-input rounded-lg px-2 py-1 text-xs"
                  autoFocus
                />
                <button
                  onClick={(e) => { e.stopPropagation(); onPriceSave(); }}
                  disabled={priceBusy}
                  className="px-2 py-1 rounded-lg text-xs font-semibold bg-emerald-600 text-white disabled:opacity-50"
                >
                  {priceBusy ? "..." : "Save"}
                </button>
                <button
                  onClick={(e) => { e.stopPropagation(); onPriceCancel(); }}
                  className="px-2 py-1 rounded-lg text-xs text-muted-foreground hover:text-foreground"
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                onClick={(e) => { e.stopPropagation(); onStartPriceEdit(); }}
                className={`text-xs px-2 py-0.5 rounded-full font-medium flex-shrink-0 transition-all ${
                  product.price
                    ? "bg-blue-600/10 text-blue-700 hover:bg-blue-600/20"
                    : "bg-amber-500/10 text-amber-700 hover:bg-amber-500/20"
                }`}
                title="Edit price"
              >
                {product.price ? `💰 ${product.price}` : "💰 Set price"}
              </button>
            )}
          </div>
          <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
            <span className={product.officialPhotoUrl && product.officialPhotoUrl2 ? "text-emerald-600" : product.officialPhotoUrl || product.officialPhotoUrl2 ? "text-blue-600" : "text-amber-600"}>
              {product.officialPhotoUrl && product.officialPhotoUrl2 ? "✓ 2 Official Photos" : product.officialPhotoUrl || product.officialPhotoUrl2 ? "✓ 1 Official Photo" : "⚠ No Official Photo"}
            </span>
            <span>{product.adImageUrls.length} ad image{product.adImageUrls.length !== 1 ? "s" : ""}</span>
            <span>{product.videoAdUrls.length} video{product.videoAdUrls.length !== 1 ? "s" : ""}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <ChevronDown className={`h-5 w-5 text-muted-foreground transition-transform ${isExpanded ? "rotate-180" : ""}`} />
        </div>
      </button>

      {/* Quick delete button (always visible) */}
      <button
        onClick={(e) => {
          e.stopPropagation();
          onDelete(product._id, product.name);
        }}
        className="absolute top-4 right-12 p-1.5 rounded-lg text-red-500/60 hover:text-red-600 hover:bg-red-500/10 transition-all"
        title="Delete product"
      >
        <Trash2 className="h-4 w-4" />
      </button>

      {/* Expanded media management */}
      {isExpanded && (
        <div className="border-t border-white/20 p-4 space-y-5">
          {/* Delete Product */}
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Trash2 className="h-4 w-4 text-red-500" />
              Danger Zone
            </h4>
            <button
              onClick={() => onDelete(product._id, product.name)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-red-500/10 text-red-700 hover:bg-red-500/20 transition-all cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Product Forever
            </button>
          </div>

          {/* Official Photos — Dual Photo Management */}
          <div>
            <h4 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
              <Camera className="h-4 w-4" />
              Official Product Photos
              <span className="text-xs font-normal text-muted-foreground">(Product catalog icon — choose which one is active)</span>
            </h4>
            <div className="grid sm:grid-cols-2 gap-4">
              {/* Photo Slot 1 */}
              <div
                className={`relative rounded-xl border-2 p-3 transition-all cursor-pointer ${
                  activeSlot === "1"
                    ? "border-emerald-500 bg-emerald-500/5"
                    : "border-white/30 hover:border-white/50"
                }`}
                onClick={() => {
                  if (product.officialPhotoUrl) onSetActivePhoto("1");
                }}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-foreground">Photo A</span>
                  {activeSlot === "1" && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 font-bold">ACTIVE</span>
                  )}
                </div>
                <div className="w-full h-32 rounded-lg overflow-hidden bg-white/50 border border-white/30 flex items-center justify-center">
                  {product.officialPhotoUrl ? (
                    <img src={product.officialPhotoUrl} alt="Photo A" className="w-full h-full object-contain" />
                  ) : (
                    <div className="text-center">
                      <Camera className="h-8 w-8 text-muted-foreground/30 mx-auto mb-1" />
                      <span className="text-[10px] text-muted-foreground/50">No photo yet</span>
                    </div>
                  )}
                </div>
                <div className="mt-2 flex items-center justify-center">
                  <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed border-white/30 hover:border-emerald-400 hover:bg-white/30 transition-all cursor-pointer">
                    <Upload className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="text-[10px] text-muted-foreground">
                      {isUploading && uploading === product._id + "-official" ? "Uploading..." : product.officialPhotoUrl ? "Replace" : "Upload Photo"}
                    </span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={!!uploading}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) onUpload(product._id, "official", file);
                          e.target.value = "";
                        }}
                      />
                    </label>
                </div>
              </div>

              {/* Photo Slot 2 */}
              <div
                className={`relative rounded-xl border-2 p-3 transition-all cursor-pointer ${
                  activeSlot === "2"
                    ? "border-emerald-500 bg-emerald-500/5"
                    : "border-white/30 hover:border-white/50"
                }`}
                onClick={() => {
                  if (product.officialPhotoUrl2) onSetActivePhoto("2");
                }}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-foreground">Photo B</span>
                  {activeSlot === "2" && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 font-bold">ACTIVE</span>
                  )}
                </div>
                <div className="w-full h-32 rounded-lg overflow-hidden bg-white/50 border border-white/30 flex items-center justify-center">
                  {product.officialPhotoUrl2 ? (
                    <img src={product.officialPhotoUrl2} alt="Photo B" className="w-full h-full object-contain" />
                  ) : (
                    <div className="text-center">
                      <Camera className="h-8 w-8 text-muted-foreground/30 mx-auto mb-1" />
                      <span className="text-[10px] text-muted-foreground/50">No photo yet</span>
                    </div>
                  )}
                </div>
                <div className="mt-2 flex items-center justify-center">
                  <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed border-white/30 hover:border-emerald-400 hover:bg-white/30 transition-all cursor-pointer">
                    <Upload className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="text-[10px] text-muted-foreground">
                      {isUploading && uploading?.endsWith("official2") ? "Uploading..." : product.officialPhotoUrl2 ? "Replace" : "Upload Photo"}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      disabled={!!uploading}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) onUpload(product._id, "official2", file);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Ad Images */}
          <div>
            <h4 className="text-sm font-semibold text-foreground mb-2 flex items-center gap-2">
              <ImageIcon className="h-4 w-4" />
              Ad / Promotional Images
              <span className="text-xs font-normal text-muted-foreground">(Posted on distributors' social media)</span>
            </h4>
            <div className="flex flex-wrap gap-3">
              {product.adImageUrls.map((url: string, i: number) => (
                <div key={i} className="relative group w-24 h-24 rounded-xl overflow-hidden bg-white/50 border border-white/30">
                  <img src={url} alt="" className="w-full h-full object-contain" />
                  <button
                    onClick={() => onRemoveAdImage(url)}
                    className="absolute top-1 right-1 bg-red-500 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    ×
                  </button>
                </div>
              ))}
              <label className="flex flex-col items-center justify-center gap-1 w-24 h-24 rounded-xl border-2 border-dashed border-white/30 hover:border-emerald-400 hover:bg-white/30 transition-all cursor-pointer">
                <Upload className="h-5 w-5 text-muted-foreground" />
                <span className="text-xs text-muted-foreground text-center leading-tight">Add Image</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={!!uploading}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onUpload(product._id, "adImage", file);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            <AdLinkRow
              placeholder="Paste an image link (https://…)"
              disabled={!!uploading}
              onSubmit={(url) => onAddLink(product._id, "adImage", url)}
            />
          </div>

          {/* Video Ads */}
          <div>
            <h4 className="text-sm font-semibold text-foreground mb-2 flex items-center gap-2">
              <Video className="h-4 w-4" />
              Video Ads
              <span className="text-xs font-normal text-muted-foreground">(For Instagram Reels, Facebook Reels, TikTok)</span>
            </h4>
            <div className="flex flex-wrap gap-3">
              {product.videoAdUrls.map((url: string, i: number) => (
                <VideoAdTile key={i} url={url} onRemove={() => onRemoveVideoAd(url)} />
              ))}
              <label className="flex flex-col items-center justify-center gap-1 w-32 h-24 rounded-xl border-2 border-dashed border-white/30 hover:border-emerald-400 hover:bg-white/30 transition-all cursor-pointer">
                <Upload className="h-5 w-5 text-muted-foreground" />
                <span className="text-xs text-muted-foreground text-center leading-tight">Add Video</span>
                <input
                  type="file"
                  accept="video/*"
                  className="hidden"
                  disabled={!!uploading}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onUpload(product._id, "videoAd", file);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            <AdLinkRow
              placeholder="Paste a reel link (Facebook / Instagram / https://…)"
              disabled={!!uploading}
              onSubmit={(url) => onAddLink(product._id, "videoAd", url)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Users / Distributors ───────────────────────────────────────────────────
function signupStage(stage: string, trialDaysLeft: number) {
  switch (stage) {
    case "guest":
      return { label: "Guest — not signed up", tone: "bg-amber-500/10 text-amber-700" };
    case "verify-email":
      return { label: "Stopped at email verify", tone: "bg-amber-500/10 text-amber-700" };
    case "profile":
      return { label: "Stopped at profile", tone: "bg-amber-500/10 text-amber-700" };
    case "choose-products":
      return { label: "Stopped at products", tone: "bg-amber-500/10 text-amber-700" };
    case "connect-social":
      return { label: "Stopped at social", tone: "bg-amber-500/10 text-amber-700" };
    case "needs-trial":
      return { label: "Onboarded — trial missing", tone: "bg-red-500/10 text-red-600" };
    case "subscribed":
      return { label: "Subscribed", tone: "bg-violet-500/10 text-violet-700" };
    default:
      return {
        label: `Trial — ${trialDaysLeft} day${trialDaysLeft === 1 ? "" : "s"} left`,
        tone: "bg-emerald-500/10 text-emerald-700",
      };
  }
}

function AdminUsersTab({ adminPassword }: { adminPassword: string }) {
  const postStats = useQuery(api.posts.getStats);
  const leadStats = useQuery(api.leads.getStats);
  const signups = useQuery(
    api.adminScale.getRecentSignups,
    adminPassword ? { adminPassword, limit: 30 } : "skip",
  );
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const joinedToday =
    signups?.filter((s) => s.joinedAt >= startOfToday.getTime()).length ?? 0;

  return (
    <motion.div variants={{ hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0, transition: { duration: 0.3 } } }} initial="hidden" animate="visible" className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-foreground">Distributor Management</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Monitor distributor activity and platform-wide engagement.
        </p>
      </div>

      <AdminMemberRecoveryCard adminPassword={adminPassword} />

      <div className="glass-card rounded-2xl p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
          <h3 className="text-lg font-bold text-foreground">Recent signups</h3>
          <span className="text-xs font-semibold text-emerald-700">
            {signups ? `${joinedToday} joined today` : "Loading…"}
          </span>
        </div>
        <p className="text-xs text-muted-foreground mb-4">
          Anyone who stops before connecting a social account never starts a
          trial — that is the drop-off to watch.
        </p>

        {!signups ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : signups.length === 0 ? (
          <p className="text-sm text-muted-foreground">No signups yet.</p>
        ) : (
          <div className="space-y-2">
            {signups.map((s) => {
              const badge = signupStage(s.stage, s.trialDaysLeft);
              return (
                <div
                  key={s.userId}
                  className="rounded-xl border border-white/30 bg-white/30 p-3 sm:p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-foreground truncate">
                        {s.name || s.username || s.email || "Unnamed"}
                      </p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {s.email || "no email"}
                        {s.username ? ` · @${s.username}` : ""}
                        {s.whatsappNumber ? ` · ${s.whatsappNumber}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${badge.tone}`}>
                        {badge.label}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {new Date(s.joinedAt).toLocaleString(undefined, {
                          day: "numeric",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="px-2 py-0.5 rounded-full bg-black/5 text-muted-foreground">
                      {s.emailVerified ? "✓ email" : "email unverified"}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-black/5 text-muted-foreground">
                      {s.hasProfile ? "✓ profile" : "no profile"}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-black/5 text-muted-foreground">
                      {s.productCount} product{s.productCount === 1 ? "" : "s"}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-black/5 text-muted-foreground">
                      {s.platforms.length ? s.platforms.join(" · ") : "no social"}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-black/5 text-muted-foreground">
                      {s.publishedPosts} posted · {s.scheduledPosts} queued
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="glass-card rounded-2xl p-6">
        <h3 className="text-lg font-bold text-foreground mb-4">Platform Activity</h3>
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="glass-card rounded-xl p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/10 text-blue-600">
                <Share2 className="h-5 w-5" />
              </div>
              <div>
                <p className="text-2xl font-extrabold text-foreground">
                  {postStats?.totalPosts ?? 0}
                </p>
                <p className="text-xs text-muted-foreground">Total posts created</p>
              </div>
            </div>
          </div>
          <div className="glass-card rounded-xl p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600">
                <Users className="h-5 w-5" />
              </div>
              <div>
                <p className="text-2xl font-extrabold text-foreground">
                  {leadStats?.totalLeads ?? 0}
                </p>
                <p className="text-xs text-muted-foreground">Total leads generated</p>
              </div>
            </div>
          </div>
          <div className="glass-card rounded-xl p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600">
                <TrendingUp className="h-5 w-5" />
              </div>
              <div>
                <p className="text-2xl font-extrabold text-foreground">
                  {leadStats?.convertedLeads ?? 0}
                </p>
                <p className="text-xs text-muted-foreground">Leads converted</p>
              </div>
            </div>
          </div>
          <div className="glass-card rounded-xl p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-600">
                <MessageCircle className="h-5 w-5" />
              </div>
              <div>
                <p className="text-2xl font-extrabold text-foreground">
                  {leadStats?.whatsappRedirects ?? 0}
                </p>
                <p className="text-xs text-muted-foreground">WhatsApp redirects</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

// ─── Security / Trial Abuse ────────────────────────────────────────────────
function AdminSecurityTab(props: { adminPassword: string }) {
  const { adminPassword } = props;
  const abuseStats = useQuery(api.trialAbuse.getAbuseStats, { adminPassword });
  const alerts = useQuery(api.trialAbuse.getAdminAlerts, { adminPassword, limit: 50 });
  const bannedUsers = useQuery(api.trialAbuse.getBannedUsers, { adminPassword, limit: 50 });
  const markRead = useMutation(api.trialAbuse.markAlertRead);
  const markResolved = useMutation(api.trialAbuse.markAlertResolved);
  const unban = useMutation(api.trialAbuse.unbanUser);
  // EDGE SHIELD: live WAF / rate-limit / bot protection state.
  const shieldStats = useQuery(api.edgeShield.getShieldStats, { adminPassword });
  const shieldUnblock = useMutation(api.edgeShield.unblockIp);
  // SESSION POLICY: fleet-wide session state + per-user revocation.
  const sessionStats = useQuery(api.sessionManager.adminSessionStats, { adminPassword });
  const revokeUserSessions = useMutation(api.sessionManager.adminRevokeUserSessions);
  const [revokeUserId, setRevokeUserId] = useState("");
  const [revokeResult, setRevokeResult] = useState("");
  const [showBanned, setShowBanned] = useState(false);
  // AI COST GUARD: live spend, kill switch, per-user caps.
  const costStats = useQuery(api.aiBudget.adminGetCostStats, { adminPassword });
  const setKillSwitch = useMutation(api.aiBudget.adminSetKillSwitch);
  const [killing, setKilling] = useState(false);

  return (
    <motion.div variants={{ hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0, transition: { duration: 0.3 } } }} initial="hidden" animate="visible" className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-foreground">Security & Trial Abuse</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Monitor trial attempts, detect abuse, and manage banned users.
        </p>
      </div>

      {/* EDGE SHIELD — edge WAF + rate limiting + bot management */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Shield className="h-5 w-5 text-emerald-600" /> Edge Shield
          </h3>
          <span className="text-[10px] px-2 py-1 rounded-full bg-emerald-500/15 text-emerald-700 font-bold">
            ACTIVE
          </span>
        </div>
        <p className="text-xs text-muted-foreground mb-4">
          Blocks attackers at the edge before they reach the app: OWASP WAF patterns, per-IP
          rate limits on auth routes, and bot fingerprints.
        </p>

        {shieldStats && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
            <div className="rounded-xl bg-red-500/5 p-3">
              <p className="text-[10px] text-muted-foreground">Blocked (24h)</p>
              <p className="text-xl font-extrabold text-foreground">{shieldStats.totals.blocked}</p>
            </div>
            <div className="rounded-xl bg-amber-500/5 p-3">
              <p className="text-[10px] text-muted-foreground">Challenged (24h)</p>
              <p className="text-xl font-extrabold text-foreground">{shieldStats.totals.challenged}</p>
            </div>
            <div className="rounded-xl bg-emerald-500/5 p-3">
              <p className="text-[10px] text-muted-foreground">Active IP Blocks</p>
              <p className="text-xl font-extrabold text-foreground">{shieldStats.activeBlocks.length}</p>
            </div>
          </div>
        )}

        {shieldStats && shieldStats.activeBlocks.length > 0 && (
          <div className="mb-4">
            <p className="text-xs font-bold text-foreground mb-2">Currently Blocked IPs</p>
            <div className="space-y-2">
              {shieldStats.activeBlocks.slice(0, 10).map((b) => (
                <div key={b.ip + b.kind} className="flex items-center justify-between rounded-lg bg-black/5 px-3 py-2">
                  <div className="min-w-0">
                    <span className="text-xs font-mono font-bold text-foreground">{b.ip}</span>
                    <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded-full bg-red-500/15 text-red-700 font-bold">{b.kind}</span>
                    <p className="text-[10px] text-muted-foreground truncate">{b.reason} · strike #{b.strikes} · until {new Date(b.expiresAt).toLocaleTimeString()}</p>
                  </div>
                  <button
                    onClick={async () => { try { await shieldUnblock({ ip: b.ip, adminPassword }); } catch { /* stayed blocked */ } }}
                    className="ml-3 shrink-0 text-[10px] px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20"
                  >
                    Unblock
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {shieldStats && shieldStats.events.length > 0 && (
          <div>
            <p className="text-xs font-bold text-foreground mb-2">Recent Shield Events</p>
            <div className="max-h-40 overflow-y-auto space-y-1">
              {shieldStats.events.slice(0, 20).map((e) => (
                <div key={e._id} className="flex items-center gap-2 text-[10px] text-muted-foreground">
                  <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${e.action === "blocked" ? "bg-red-500" : e.action === "challenged" ? "bg-amber-500" : "bg-emerald-500"}`} />
                  <span className="font-mono">{e.ip}</span>
                  <span className="px-1 rounded bg-black/5">{e.reason}</span>
                  <span className="ml-auto shrink-0">{new Date(e.at).toLocaleTimeString()}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* AI COST GUARD — kill switch, daily caps, live spend (video #2) */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
            <DollarSign className="h-5 w-5 text-amber-500" /> AI Cost Guard
          </h3>
          {costStats?.aiKilled ? (
            <span className="text-[10px] px-2 py-1 rounded-full bg-red-500/20 text-red-700 font-bold">
              ● KILL SWITCH ON — ALL AI STOPPED
            </span>
          ) : (
            <span className="text-[10px] px-2 py-1 rounded-full bg-emerald-500/15 text-emerald-700 font-bold">
              ● LIVE — $50/day global cap · $2 premium / $0.50 free per user
            </span>
          )}
        </div>

        {costStats && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
              <div className="rounded-xl bg-amber-500/5 p-3">
                <p className="text-[10px] text-muted-foreground">Spent Today</p>
                <p className="text-xl font-extrabold text-foreground">${costStats.globalTodayUsd.toFixed(3)}</p>
              </div>
              <div className="rounded-xl bg-blue-500/5 p-3">
                <p className="text-[10px] text-muted-foreground">AI Calls Today</p>
                <p className="text-xl font-extrabold text-foreground">{costStats.globalCallsToday}</p>
              </div>
              <div className="rounded-xl bg-purple-500/5 p-3">
                <p className="text-[10px] text-muted-foreground">Cached Responses</p>
                <p className="text-xl font-extrabold text-foreground">{costStats.cacheEntries}</p>
              </div>
              <div className="rounded-xl bg-emerald-500/5 p-3">
                <p className="text-[10px] text-muted-foreground">Daily Cap</p>
                <p className="text-xl font-extrabold text-foreground">$50</p>
              </div>
            </div>

            {costStats.topUsers.length > 0 && (
              <div className="mb-3">
                <p className="text-[10px] text-muted-foreground mb-1">Top AI spenders today:</p>
                <div className="space-y-1">
                  {costStats.topUsers.map((u: { userId: string; calls: number; usd: number }) => (
                    <div key={u.userId} className="flex items-center justify-between text-[11px] bg-black/5 rounded-lg px-3 py-1.5">
                      <span className="font-mono text-muted-foreground truncate max-w-[60%]">{u.userId.slice(0, 16)}…</span>
                      <span className="font-bold">{u.calls} calls · ${u.usd.toFixed(3)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <button
              disabled={killing}
              onClick={async () => {
                if (costStats.aiKilled) {
                  setKilling(true);
                  try {
                    await setKillSwitch({ adminPassword, killed: false, reason: "" });
                  } finally { setKilling(false); }
                } else {
                  const reason = window.prompt("Why are you killing ALL AI calls? (shown to users)");
                  if (reason === null) return;
                  setKilling(true);
                  try {
                    await setKillSwitch({ adminPassword, killed: true, reason: reason || "AI disabled by admin" });
                  } finally { setKilling(false); }
                }
              }}
              className={`w-full text-sm px-4 py-2.5 rounded-xl font-bold transition-colors ${
                costStats.aiKilled
                  ? "bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25"
                  : "bg-red-500/15 text-red-700 hover:bg-red-500/25"
              }`}
            >
              {killing ? "Working…" : costStats.aiKilled ? "RE-ENABLE ALL AI CALLS" : "🚨 KILL ALL AI CALLS NOW"}
            </button>
            <p className="text-[10px] text-muted-foreground mt-2">
              Kill switch stops every AI feature instantly — auto-replies, DM qualifying, content generation, everything.
              Daily caps make a runaway loop impossible to bankrupt you: the app simply stops spending.
            </p>
          </>
        )}
      </div>

      {/* SESSION POLICY — time-boxed sessions, device cap, instant revocation */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Clock className="h-5 w-5 text-blue-500" /> Session Policy
          </h3>
          <span className="text-[10px] px-2 py-1 rounded-full bg-blue-500/15 text-blue-700 font-bold">
            12h MAX · 3 DEVICES · INSTANT REVOKE
          </span>
        </div>

        {sessionStats && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
            <div className="rounded-xl bg-blue-500/5 p-3">
              <p className="text-[10px] text-muted-foreground">Active Sessions</p>
              <p className="text-xl font-extrabold text-foreground">{sessionStats.activeSessions}</p>
            </div>
            <div className="rounded-xl bg-emerald-500/5 p-3">
              <p className="text-[10px] text-muted-foreground">Users w/ Sessions</p>
              <p className="text-xl font-extrabold text-foreground">{sessionStats.usersWithSessions}</p>
            </div>
            <div className="rounded-xl bg-amber-500/5 p-3">
              <p className="text-[10px] text-muted-foreground">Over Cap (legacy)</p>
              <p className="text-xl font-extrabold text-foreground">{sessionStats.overCapUsers}</p>
            </div>
          </div>
        )}

        <p className="text-[10px] text-muted-foreground mb-3">
          Every session expires after 12h (15-min tokens). New sign-ins bump the oldest device at
          the 3-device cap. Password changes and resets kill all other sessions instantly.
        </p>

        <div className="flex items-center gap-2">
          <input
            value={revokeUserId}
            onChange={(e) => setRevokeUserId(e.target.value)}
            placeholder="User ID (from Users tab) — kill all their sessions"
            className="flex-1 text-xs px-3 py-2 rounded-lg bg-black/5 border border-white/10 focus:outline-none focus:ring-1 focus:ring-red-400/50 text-foreground"
          />
          <button
            disabled={!revokeUserId.trim()}
            onClick={async () => {
              try {
                const r = await revokeUserSessions({ adminPassword, userId: revokeUserId.trim() as any });
                setRevokeResult(`Killed ${r.killed} session${r.killed === 1 ? "" : "s"}.`);
                setRevokeUserId("");
              } catch {
                setRevokeResult("Revoke failed — check the user ID.");
              }
            }}
            className="shrink-0 text-xs px-3 py-2 rounded-lg bg-red-500/10 text-red-700 hover:bg-red-500/20 font-bold"
          >
            Revoke All
          </button>
        </div>
        {revokeResult && <p className="text-[10px] text-muted-foreground mt-2">{revokeResult}</p>}
      </div>

      {/* Abuse Stats */}
      {abuseStats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[
            { label: "Total Attempts", value: abuseStats.totalAttempts, icon: Clock, color: "from-blue-500 to-blue-600" },
            { label: "Attempts (24h)", value: abuseStats.attempts24h, icon: Globe, color: "from-amber-500 to-orange-600" },
            { label: "Total Bans", value: abuseStats.totalBans, icon: Ban, color: "from-red-500 to-red-600" },
            { label: "Critical Alerts", value: abuseStats.criticalAlerts, icon: AlertTriangle, color: "from-red-600 to-red-700" },
          ].map((stat, i) => (
            <motion.div key={i} initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className="glass-card rounded-2xl p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs text-muted-foreground">{stat.label}</p>
                  <p className="mt-1.5 text-2xl font-extrabold text-foreground">{stat.value}</p>
                </div>
                <div className={`flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br ${stat.color} text-white shadow-md`}><stat.icon className="h-4 w-4" /></div>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* Alerts */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Bell className="h-5 w-5 text-red-500" /> Security Alerts
          </h3>
          {abuseStats && (
            <span className="text-xs text-muted-foreground">
              {abuseStats.unreadAlerts} unread · {abuseStats.criticalAlerts} critical
            </span>
          )}
        </div>

        {!alerts || alerts.length === 0 ? (
          <div className="text-center py-8">
            <Shield className="h-12 w-12 text-emerald-500/30 mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">No security alerts. System is clean.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {alerts.map((alert) => (
              <motion.div
                key={alert._id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className={`glass-card rounded-xl p-4 border-l-4 ${
                  alert.severity === "critical"
                    ? "border-red-500 bg-red-500/5"
                    : alert.severity === "warning"
                    ? "border-amber-500 bg-amber-500/5"
                    : "border-blue-500 bg-blue-500/5"
                } ${!alert.isRead ? "ring-1 ring-emerald-300/50" : ""}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-sm font-bold text-foreground">{alert.title}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                        alert.severity === "critical"
                          ? "bg-red-500/15 text-red-700"
                          : alert.severity === "warning"
                          ? "bg-amber-500/15 text-amber-700"
                          : "bg-blue-500/15 text-blue-700"
                      }`}>{alert.severity.toUpperCase()}</span>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">{alert.message}</p>
                    <div className="flex items-center gap-3 mt-2 text-[10px] text-muted-foreground">
                      {alert.email && <span className="flex items-center gap-1"><Mail className="h-3 w-3" />{alert.email}</span>}
                      {alert.ipAddress && <span className="flex items-center gap-1"><Globe className="h-3 w-3" />{alert.ipAddress}</span>}
                      {alert.phoneNumber && <span className="flex items-center gap-1"><Smartphone className="h-3 w-3" />{alert.phoneNumber}</span>}
                      <span>{new Date(alert.createdAt).toLocaleString()}</span>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1">
                    {!alert.isRead && (
                      <button onClick={() => markRead({ alertId: alert._id, adminPassword })} className="text-[10px] px-2 py-1 rounded-lg bg-blue-500/10 text-blue-700 hover:bg-blue-500/20">
                        Mark Read
                      </button>
                    )}
                    {!alert.isResolved && (
                      <button onClick={() => markResolved({ alertId: alert._id, adminPassword })} className="text-[10px] px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20">
                        Resolve
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </div>

      {/* Banned Users */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Ban className="h-5 w-5 text-red-500" /> Banned Users
          </h3>
          <button onClick={() => setShowBanned(!showBanned)} className="text-xs text-emerald-600 font-medium">
            {showBanned ? "Hide" : "Show"} ({bannedUsers?.length ?? 0})
          </button>
        </div>

        {showBanned && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}>
            {!bannedUsers || bannedUsers.length === 0 ? (
              <div className="text-center py-6">
                <CheckCircle className="h-10 w-10 text-emerald-500/30 mx-auto mb-2" />
                <p className="text-sm text-muted-foreground">No banned users.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {bannedUsers.map((ban) => (
                  <div key={ban._id} className="glass-card rounded-xl p-4 border-l-4 border-red-500">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-foreground">{ban.email}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">{ban.banReason}</p>
                        <div className="flex items-center gap-3 mt-1.5 text-[10px] text-muted-foreground">
                          <span className="flex items-center gap-1"><Globe className="h-3 w-3" />{ban.ipAddress}</span>
                          {ban.phoneNumber && <span className="flex items-center gap-1"><Smartphone className="h-3 w-3" />{ban.phoneNumber}</span>}
                          <span>{ban.trialAttemptsUsed} attempts</span>
                          <span>Banned by: {ban.bannedBy}</span>
                          <span>{new Date(ban.bannedAt).toLocaleString()}</span>
                        </div>
                      </div>
                      <button
                        onClick={() => unban({ userId: ban.userId, adminPassword })}
                        className="text-[10px] px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20"
                      >
                        Unban
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </div>

      {/* Top Abuse IPs */}
      {abuseStats && abuseStats.topAbuseIPs.length > 0 && (
        <div className="glass-card rounded-2xl p-6">
          <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
            <Globe className="h-5 w-5 text-red-500" /> Top Abuse IPs
          </h3>
          <div className="space-y-2">
            {abuseStats.topAbuseIPs.map((item, i) => (
              <div key={i} className="flex items-center gap-3 glass-card rounded-xl p-3">
                <span className="text-sm font-bold text-red-600 w-6">#{i + 1}</span>
                <div className="flex-1">
                  <p className="text-sm font-mono text-foreground">{item.ip}</p>
                  <p className="text-xs text-muted-foreground">{item.count} trial attempts</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </motion.div>
  );
}

// ─── Settings ───────────────────────────────────────────────────────────────
function AdminSettingsTab({ adminPassword }: { adminPassword: string }) {
  const platformMode = useQuery(api.platformSettings.getMode);
  const setPlatformMode = useConvexMutation(api.platformSettings.setMode);
  const resetAllProfiles = useConvexMutation(api.users.resetAllProfiles);
  const purgeAllDistributorData = useConvexMutation(api.purgeTestData.purgeAllDistributorData);
  const [isToggling, setIsToggling] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const [purging, setPurging] = useState(false);
  const [purgeDone, setPurgeDone] = useState(false);

  const handleToggleMode = useCallback(async () => {
    setIsToggling(true);
    try {
      const newMode = platformMode === "dev" ? "business" : "dev";
      await setPlatformMode({ mode: newMode, adminPassword });
    } finally {
      setIsToggling(false);
    }
  }, [platformMode, setPlatformMode, adminPassword]);

  const isDev = platformMode === "dev";

  return (
    <motion.div variants={{ hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0, transition: { duration: 0.3 } } }} initial="hidden" animate="visible" className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-foreground">System Settings</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Configure platform-wide settings and integrations.
        </p>
      </div>

      {/* Launch Mode Toggle */}
      <div className={`glass-card rounded-2xl p-6 border-2 ${isDev ? "border-amber-400/40" : "border-emerald-400/40"}`}>
        <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
          {isDev ? (
            <span className="text-amber-500">🚧</span>
          ) : (
            <CheckCircle className="h-5 w-5 text-emerald-600" />
          )}
          Launch Mode
        </h3>
        <div className="glass-card rounded-xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex-1 mr-4">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-foreground">Current Mode:</span>
                <span className={`text-sm font-bold px-3 py-1 rounded-full ${
                  isDev
                    ? "bg-amber-500/15 text-amber-700"
                    : "bg-emerald-500/15 text-emerald-700"
                }`}>
                  {isDev ? "DEV MODE" : "LIVE / BUSINESS MODE"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-2">
                {isDev
                  ? "All features are visible and usable for every user. No premium gating. Use this while developing and testing."
                  : "Premium features are locked behind paid plans. Only Basic and Premium subscribers can access gated features."
                }
              </p>
            </div>
            <Button
              onClick={handleToggleMode}
              disabled={isToggling}
              className={`shrink-0 px-5 py-2.5 rounded-xl font-bold text-white shadow-lg ${
                isDev
                  ? "bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 shadow-amber-500/25"
                  : "bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 shadow-emerald-500/25"
              }`}
            >
              {isToggling ? "Switching..." : isDev ? "🚀 Go Live" : "🔧 Back to Dev"}
            </Button>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground mt-3">
          {isDev
            ? "⚠️ You are in development mode. Switch to Business Mode when you're ready to launch to the public."
            : "✅ Platform is live. Distributors see only what their plan allows. Switch to Dev Mode for testing."
          }
        </p>
      </div>

      <div className="glass-card rounded-2xl p-6">
        <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
          <Settings className="h-5 w-5 text-emerald-600" />
          AI Configuration
        </h3>
        <div className="space-y-4">
          <div className="glass-card rounded-xl p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-foreground">OpenAI API Key</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Required for AI content generation, auto-reply, and product trainer.
                </p>
              </div>
              <span className="text-xs px-2.5 py-1 rounded-full bg-emerald-600/10 text-emerald-700 font-medium">
                Configure in Keys tab
              </span>
            </div>
          </div>
          <div className="glass-card rounded-xl p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-foreground">Default WhatsApp Number</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Used as the fallback WhatsApp link in auto-replies.
                </p>
              </div>
              <span className="text-xs px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-700 font-medium">
                Set by distributor
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="glass-card rounded-2xl p-6">
        <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
          <Shield className="h-5 w-5 text-emerald-600" />
          Platform Information
        </h3>
        <div className="space-y-3">
          <div className="flex items-center justify-between glass-card rounded-xl p-3">
            <span className="text-sm text-muted-foreground">Platform</span>
            <span className="text-sm font-medium text-foreground">Sumasales AI Assistant</span>
          </div>
          <div className="flex items-center justify-between glass-card rounded-xl p-3">
            <span className="text-sm text-muted-foreground">Version</span>
            <span className="text-sm font-medium text-foreground">1.0.0</span>
          </div>
          <div className="flex items-center justify-between glass-card rounded-xl p-3">
            <span className="text-sm text-muted-foreground">Target Market</span>
            <span className="text-sm font-medium text-foreground">BF Suma Distributors</span>
          </div>
          <div className="flex items-center justify-between glass-card rounded-xl p-3">
            <span className="text-sm text-muted-foreground">Pricing</span>
            <span className="text-sm font-medium text-emerald-700">Free</span>
          </div>
        </div>
      </div>

      {/* Reset All Profiles */}
      <div className="glass-card rounded-2xl p-6 border border-amber-400/30">
        <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-amber-600" />
          Reset Test Data
          <span className="text-xs font-normal text-muted-foreground">(dev only)</span>
        </h3>
        <p className="text-sm text-muted-foreground mb-4">
          Clear all usernames and WhatsApp numbers from test accounts. Use this to reset the system so new users can sign up with the same usernames/numbers.
        </p>
        {resetDone ? (
          <div className="flex items-center gap-3 p-4 rounded-xl bg-emerald-500/10 border border-emerald-300/30">
            <CheckCircle className="h-5 w-5 text-emerald-600" />
            <span className="text-sm font-medium text-emerald-700">✅ All test profiles have been reset!</span>
          </div>
        ) : (
          <Button
            onClick={async () => {
              if (!window.confirm('This will clear ALL usernames and WhatsApp numbers. Are you sure?')) return;
              setResetting(true);
              try {
                await resetAllProfiles({ adminPassword });
                setResetDone(true);
              } catch (err) {
                alert('Reset failed: ' + err);
              } finally {
                setResetting(false);
              }
            }}
            disabled={resetting}
            variant="outline"
            className="border-amber-400/50 text-amber-700 hover:bg-amber-500/10"
          >
            {resetting ? (
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Resetting...
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <Trash2 className="h-4 w-4" />
                Reset All Profiles
              </span>
            )}
          </Button>
        )}
      </div>
      {/* Delete every distributor account + all per-distributor test data */}
      <div className="glass-card rounded-2xl p-6 border border-red-500/40 mt-6">
        <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-red-600" />
          Delete All Distributor Accounts
          <span className="text-xs font-normal text-muted-foreground">(permanent)</span>
        </h3>
        <p className="text-sm text-muted-foreground mb-2">
          Removes <strong>every user account</strong>, every connected Instagram/Facebook
          account, and all per-distributor data (leads, posts, replies, sessions, message
          history) so the system can be tested from a clean slate.
        </p>
        <p className="text-sm text-muted-foreground mb-4">
          <strong className="text-emerald-700">Kept safe:</strong> your product catalog, the
          Health Guide, AI Sync history, and all app settings.
        </p>
        <p className="text-sm font-semibold text-red-700 mb-4">
          This cannot be undone. Everyone must sign up again from scratch.
        </p>
        {purgeDone ? (
          <div className="flex items-center gap-3 p-4 rounded-xl bg-emerald-500/10 border border-emerald-300/30">
            <CheckCircle className="h-5 w-5 text-emerald-600" />
            <span className="text-sm font-medium text-emerald-700">
              ✅ All distributor accounts deleted. The system is ready for fresh sign-ups.
            </span>
          </div>
        ) : (
          <Button
            onClick={async () => {
              if (
                !window.confirm(
                  "PERMANENT: this deletes EVERY distributor account, all connected social accounts, and all their data. This cannot be undone. Click OK to continue.",
                )
              ) {
                return;
              }
              if (
                !window.confirm(
                  "Last confirmation. Are you sure you want to wipe all test accounts?",
                )
              ) {
                return;
              }
              setPurging(true);
              try {
                await purgeAllDistributorData({ adminPassword });
                setPurgeDone(true);
              } catch (err) {
                alert("Delete failed: " + err);
              } finally {
                setPurging(false);
              }
            }}
            disabled={purging}
            className="bg-red-600 hover:bg-red-700 text-white"
          >
            {purging ? (
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Deleting everything...
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <Trash2 className="h-4 w-4" />
                Delete All Accounts
              </span>
            )}
          </Button>
        )}
      </div>
    </motion.div>
  );
}

// ─── Main Admin ─────────────────────────────────────────────────────────────
/**
 * Catches Convex query errors thrown during render (e.g. brief frontend/
 * backend version skew right after a deploy) and reports them upward so the
 * Admin page shows a friendly recovery screen instead of crashing the app.
 */
class AdminErrorBoundary extends Component<
  { children: ReactNode; onError: (message: string) => void },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: unknown) {
    const message = describeError(err).message;
    console.error("[Admin] Convex error caught by boundary:", message);
    this.props.onError(message);
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

export default function Admin() {
  const navigate = useNavigate();
  // PASSWORD-ONLY ACCESS (owner's rule): the panel is not tied to any
  // signed-in account. The unlock lives under one fixed sessionStorage key
  // for this browser tab, so it survives in-app navigation and dies with it.
  const ADMIN_SESSION_KEY = "sumasales-admin-session";
  const [activeTab, setActiveTab] = useState<AdminTab>("overview");
  // The unlock is restored once, in the lazy initializer — storage is read
  // on mount instead of synced into state from a post-render effect.
  const [authenticated, setAuthenticated] = useState(() =>
    Boolean(sessionStorage.getItem(ADMIN_SESSION_KEY)),
  );
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [fatalError, setFatalError] = useState<string | null>(null);
  // Kept in memory for the session so destructive actions can re-verify the
  // admin password server-side (resetAllProfiles etc. require it as an arg).
  const [adminPassword, setAdminPassword] = useState(
    () => sessionStorage.getItem(ADMIN_SESSION_KEY) ?? "",
  );

  const verifyAdminLogin = useConvexMutation(api.adminAuth.verifyAdminLogin);

  const lockPanel = useCallback(() => {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
    setAdminPassword("");
    setPassword("");
    setAuthenticated(false);
  }, []);

  // Periodically re-validate the session with the PROVEN-WORKING mutation
  // (verifyAdminLogin) instead of subscribing reactively to the isAdmin
  // query. A reactive query that throws crashes the whole panel at render
  // time (the "Server Error" / Try Again loop) — a mutation can never do
  // that, because failures are caught here and the panel simply locks. If
  // the server password ever stops validating (changed server-side), the
  // panel locks itself on the next periodic check.
  useEffect(() => {
    if (!authenticated || !adminPassword) return;
    let cancelled = false;
    const revalidate = async () => {
      try {
        const result = await verifyAdminLogin({ password: adminPassword });
        if (!cancelled && result?.ok !== true) {
          lockPanel();
        }
      } catch {
        // Network hiccup / brief deploy skew: do NOT lock on transient
        // errors — only lock on an explicit ok:false from the server.
      }
    };
    const interval = window.setInterval(revalidate, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [authenticated, adminPassword, verifyAdminLogin, lockPanel]);

  const handleLogin = useCallback(async () => {
    if (!password) return;
    setChecking(true);
    try {
      const result = await verifyAdminLogin({ password });
      if (result?.ok) {
        sessionStorage.setItem(ADMIN_SESSION_KEY, password);
        setAuthenticated(true);
        setAdminPassword(password);
        setError("");
      } else {
        setError("Wrong password. Please try again.");
        setPassword("");
      }
    } catch (err) {
      // Surface shield lockouts ("Too many admin attempts...") distinctly
      // from transient failures so a locked-out attacker sees the backoff,
      // while network hiccups keep the generic retry message.
      const msg = describeError(err).message;
      setError(msg.includes("Too many") ? msg : "Verification failed. Please try again.");
    } finally {
      setChecking(false);
    }
  }, [password, verifyAdminLogin]);

  if (!authenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center gradient-mesh">
        <div className="glass-card rounded-2xl p-8 w-full max-w-sm">
          <div className="flex items-center justify-center gap-3 mb-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 shadow-lg">
              <Shield className="h-6 w-6 text-white" />
            </div>
          </div>
          <h2 className="text-xl font-bold text-foreground text-center mb-1">Admin Panel</h2>
          <p className="text-sm text-muted-foreground text-center mb-6">Enter the admin password to continue.</p>
          <input
            type="password"
            value={password}
            onChange={(e) => { setPassword(e.target.value); setError(""); }}
            onKeyDown={(e) => e.key === "Enter" && handleLogin()}
            placeholder="Enter password"
            className="w-full glass-input rounded-xl px-4 py-3 text-foreground placeholder:text-muted-foreground/50 mb-3"
          />
          {error && <p className="text-xs text-red-600 mb-3 text-center">{error}</p>}
          <button
            onClick={handleLogin}
            disabled={checking}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 text-white font-bold shadow-lg shadow-emerald-600/25 hover:shadow-xl transition-all disabled:opacity-60"
          >
            {checking ? "Verifying..." : "Enter Admin Panel"}
          </button>
          <button onClick={() => navigate("/dashboard")} className="w-full mt-3 text-sm text-muted-foreground hover:text-foreground">
            ← Back to Dashboard
          </button>
        </div>
      </div>
    );
  }

  if (fatalError) {
    return (
      <div className="min-h-screen flex items-center justify-center gradient-mesh">
        <div className="glass-card rounded-2xl p-8 w-full max-w-md text-center">
          <div className="flex items-center justify-center gap-3 mb-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-red-500 to-orange-600 shadow-lg">
              <AlertTriangle className="h-6 w-6 text-white" />
            </div>
          </div>
          <h2 className="text-lg font-bold text-foreground mb-2">Admin Panel — Server Error</h2>
          <p className="text-xs text-muted-foreground mb-4 break-words text-left bg-black/5 rounded-lg p-3 font-mono">
            {fatalError}
          </p>
          <p className="text-xs text-muted-foreground mb-5">
            This usually means the site and its backend are momentarily out of sync.
            Reload once the latest deploy finishes — your session will be restored.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 text-white font-bold shadow-lg hover:shadow-xl transition-all"
          >
            Reload Panel
          </button>
          <button onClick={lockPanel} className="w-full mt-3 text-sm text-muted-foreground hover:text-foreground">
            Lock Panel and Start Over
          </button>
        </div>
      </div>
    );
  }

  const renderTab = () => {
    switch (activeTab) {
      case "overview":
        return <AdminOverviewTab adminPassword={adminPassword} />;
      case "products":
        return <AdminProductsTab adminPassword={adminPassword} />;
      case "users":
        return <AdminUsersTab adminPassword={adminPassword} />;
      case "security":
        return <AdminSecurityTab adminPassword={adminPassword} />;
      case "innercircle":
        return <AdminPremiumAccessTab adminPassword={adminPassword} />;
      case "mediaapi":
        return <AdminMediaApiTab adminPassword={adminPassword} />;
      case "posterbridge":
        return <AdminPosterBridgeTab adminPassword={adminPassword} />;
      case "payments":
        return <PaymentQueueTab adminPassword={adminPassword} />;
      case "settings":
        return <AdminSettingsTab adminPassword={adminPassword} />;
      default:
        return <AdminOverviewTab adminPassword={adminPassword} />;
    }
  };

  return (
    <AdminErrorBoundary onError={setFatalError}>
    <div className="flex flex-col md:flex-row min-h-screen gradient-mesh">
      <AdminSidebar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        adminPassword={adminPassword}
        onLock={lockPanel}
      />
      <main className="flex-1 p-4 md:p-8 overflow-auto">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, x: 10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -10 }}
            transition={{ duration: 0.2 }}
          >
            {renderTab()}
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
    </AdminErrorBoundary>
  );
}
