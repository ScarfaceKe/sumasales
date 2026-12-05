import { useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import {
  Share2,
  Plug,
  Copy,
  Check,
  Video,
  Image as ImageIcon,
  RefreshCw,
  Eye,
  MousePointerClick,
  CircleCheck,
  CircleX,
  FlaskConical,
  Send,
  Upload,
  Trash2,
  Pencil,
  X,
} from "lucide-react";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { describeError } from "@/lib/friendlyErrors";

/**
 * POSTER BRIDGE TAB (Admin only) — App 2 (this poster site) side. Shows the
 * connection state (one shared key), the ingest URL the factory posts to,
 * the ephemeral connection-test card, the received-ads inbox with the
 * received → live → removed flow, per-ad metrics editing and factory sync.
 */

function fmt(ts?: number | null) {
  return ts ? new Date(ts).toLocaleString() : "—";
}

const METRIC_FIELDS = ["views", "likes", "comments", "shares", "clicks"] as const;

export function AdminPosterBridgeTab({ adminPassword }: { adminPassword: string }) {
  const config = useQuery(api.posterBridge.getConfig, { adminPassword });
  const stats = useQuery(api.posterBridge.getStats, { adminPassword });
  const ads = useQuery(api.posterBridge.listAds, { adminPassword, limit: 60 });
  const test = useQuery(api.posterBridge.getActiveConnectionTest, { adminPassword });

  const markLive = useMutation(api.posterBridge.markLive);
  const markRemoved = useMutation(api.posterBridge.markRemoved);
  const updateMetrics = useMutation(api.posterBridge.updateAdMetrics);
  const syncAll = useMutation(api.posterBridge.syncAllMetrics);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyAd, setBusyAd] = useState<string | null>(null);
  const [editingAd, setEditingAd] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      toast.error("Copy failed — please select the text manually.");
    }
  };

  const withBusy = async (adId: string, fn: () => Promise<unknown>, done: string) => {
    setBusyAd(adId);
    try {
      await fn();
      toast.success(done);
    } catch (err) {
      const friendly = describeError(err);
      toast.error(friendly.title, { description: friendly.message });
    } finally {
      setBusyAd(null);
    }
  };

  const openEditor = (adId: string, m: Record<string, number>) => {
    setEditingAd(adId);
    setDraft({
      views: String(m.views ?? 0),
      likes: String(m.likes ?? 0),
      comments: String(m.comments ?? 0),
      shares: String(m.shares ?? 0),
      clicks: String(m.clicks ?? 0),
    });
  };

  const saveEditor = async (adId: string) => {
    const metrics = {
      views: Number(draft.views) || 0,
      likes: Number(draft.likes) || 0,
      comments: Number(draft.comments) || 0,
      shares: Number(draft.shares) || 0,
      clicks: Number(draft.clicks) || 0,
    };
    await withBusy(adId, () => updateMetrics({ adminPassword, adId, metrics }), "Metrics saved — queued for sync to the factory.");
    setEditingAd(null);
  };

  const keyOk = config?.keySet ?? false;
  const testVisible = !!test;

  return (
    <motion.div
      variants={{ hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0, transition: { duration: 0.3 } } }}
      initial="hidden"
      animate="visible"
      className="space-y-6"
    >
      <div>
        <h2 className="text-2xl font-bold text-foreground flex items-center gap-2">
          <Share2 className="h-6 w-6 text-emerald-600" /> Poster Bridge
        </h2>
        <p className="text-sm text-muted-foreground mt-1">
          This site receives finished ads from your AI factory (ugcmake.freebuff.app), puts them live, tracks
          performance, and reports the numbers back so the factory's AI learns which ads sell.
        </p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { label: "Ads Received", value: stats?.total ?? 0, icon: Share2, color: "from-emerald-500 to-teal-600" },
          { label: "Live", value: stats?.live ?? 0, icon: CircleCheck, color: "from-blue-500 to-indigo-600" },
          { label: "Total Views", value: stats?.views ?? 0, icon: Eye, color: "from-amber-500 to-orange-600" },
          { label: "Total Clicks", value: stats?.clicks ?? 0, icon: MousePointerClick, color: "from-purple-500 to-fuchsia-600" },
        ].map((stat, i) => (
          <motion.div key={i} initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className="glass-card rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">{stat.label}</p>
                <p className="mt-1.5 text-2xl font-extrabold text-foreground">{stat.value}</p>
              </div>
              <div className={`flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br ${stat.color} text-white shadow-md`}>
                <stat.icon className="h-4 w-4" />
              </div>
            </div>
          </motion.div>
        ))}
      </div>

      {/* Connection */}
      <div className="glass-card rounded-2xl p-6">
        <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
          <Plug className="h-5 w-5 text-emerald-600" /> Connection
          <span
            className={`ml-2 text-[10px] px-2 py-0.5 rounded-full font-bold ${
              keyOk ? "bg-emerald-500/15 text-emerald-700" : "bg-red-500/15 text-red-700"
            }`}
          >
            {keyOk ? "KEY SET" : "KEY MISSING"}
          </span>
        </h3>

        <div className="rounded-xl border border-white/30 bg-black/5 p-3 mb-5">
          <p className="text-xs font-bold text-foreground mb-1">Shared key (POSTER_API_KEY)</p>
          {config === undefined ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : keyOk ? (
            <p className="text-xs text-emerald-700 flex items-center gap-1.5">
              <CircleCheck className="h-3.5 w-3.5" /> Set (<code className="font-mono">{config.keyPrefix}</code>) — the factory holds
              the SAME value. Reports go out with this key.
            </p>
          ) : (
            <p className="text-xs text-red-700 flex items-center gap-1.5">
              <CircleX className="h-3.5 w-3.5" /> Not set — add POSTER_API_KEY in the Convex dashboard (Environment
              Variables). The factory's pushes will 401 until it matches.
            </p>
          )}
        </div>

        <div className="rounded-xl border border-white/30 bg-black/5 p-3 mb-5">
          <div className="flex items-center justify-between gap-3 mb-1">
            <p className="text-xs font-bold text-foreground">Ingest URL — give this to the factory app</p>
            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => copyText(config?.ingestUrl ?? "", "ingest")}>
              {copiedId === "ingest" ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              Copy
            </Button>
          </div>
          <code className="block text-[11px] font-mono text-emerald-700 break-all">{config?.ingestUrl ?? "…"}</code>
          <p className="text-[11px] text-muted-foreground mt-1.5">
            The factory POSTs every ad here (Bearer key). The moment this endpoint is live, it fires one marked
            connection test automatically — watch for the card below.
          </p>
        </div>

        <ul className="space-y-1.5 text-xs text-muted-foreground">
          <li className="flex gap-2">
            <Send className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
            Status reports go to the callback URL carried by each ad's payload — no factory URL is hardcoded here.
          </li>
        </ul>
      </div>

      {/* Connection test card */}
      {testVisible && (
        <motion.div
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          className="glass-card rounded-2xl p-6 border-2 border-sky-400/40"
        >
          <h3 className="text-lg font-bold text-foreground mb-1 flex items-center gap-2">
            <FlaskConical className="h-5 w-5 text-sky-600" /> Connection test
            <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-sky-500/15 text-sky-700">EPHEMERAL</span>
          </h3>
          <p className="text-xs text-muted-foreground mb-4">
            The factory's handshake crossed the wire — this file was fetched from it over plain GET. Saved nothing,
            queued nothing, and it disappears silently at {fmt(test?.expiresAt)}.
          </p>
          <div className="flex flex-col sm:flex-row items-start gap-4">
            <TestAssetImage adId={test!.adId} />
            <div className="text-xs text-muted-foreground space-y-1 min-w-0">
              <p><span className="font-semibold text-foreground">adId:</span> <code className="font-mono break-all">{test!.adId}</code></p>
              <p><span className="font-semibold text-foreground">Product:</span> {test!.productTitle}</p>
              <p><span className="font-semibold text-foreground">Hashtags:</span> {test!.hashtags.join(" ")}</p>
              <p className="text-sky-700 font-medium">✓ Two-way handshake verified: ack + asset fetch both succeeded.</p>
            </div>
          </div>
        </motion.div>
      )}

      {/* Received ads inbox */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Share2 className="h-5 w-5 text-emerald-600" /> Received Ads
          </h3>
          <Button
            variant="outline"
            size="sm"
            className="border-emerald-600/40 text-emerald-700"
            disabled={busyAd !== null}
            onClick={() =>
              withBusy("sync-all", () => syncAll({ adminPassword }), "All ads queued — reports send on the next pass (≤5 min).")
            }
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Sync all to factory
          </Button>
        </div>

        {!ads ? (
          <p className="text-sm text-muted-foreground py-4">Loading…</p>
        ) : ads.length === 0 ? (
          <div className="text-center py-8">
            <Upload className="h-12 w-12 text-emerald-500/30 mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">
              No ads received yet. Once the factory has this ingest URL and the shared key, its test ad arrives here
              automatically — then its finished videos and posters follow.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {ads.map((ad) => (
              <div
                key={ad._id}
                className={`glass-card rounded-xl p-3 border-l-4 ${
                  ad.status === "live"
                    ? "border-emerald-500"
                    : ad.status === "removed"
                      ? "border-amber-400"
                      : "border-sky-400"
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`flex h-9 w-9 items-center justify-center rounded-lg text-white shrink-0 ${
                      ad.mediaType === "video"
                        ? "bg-gradient-to-br from-purple-500 to-fuchsia-600"
                        : "bg-gradient-to-br from-emerald-500 to-teal-600"
                    }`}
                  >
                    {ad.mediaType === "video" ? <Video className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">
                      {ad.productTitle}
                      <span
                        className={`ml-2 text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                          ad.status === "live"
                            ? "bg-emerald-500/15 text-emerald-700"
                            : ad.status === "removed"
                              ? "bg-amber-500/15 text-amber-700"
                              : "bg-sky-500/15 text-sky-700"
                        }`}
                      >
                        {ad.status.toUpperCase()}
                      </span>
                      {ad.fetchStatus === "failed" && (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full font-bold bg-red-500/15 text-red-700">
                          FETCH FAILED
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-muted-foreground truncate">
                      adId {ad.adId} · received {fmt(ad.receivedAt)}
                      {ad.lastReportAt ? ` · last report ${fmt(ad.lastReportAt)}` : ad.reportPending ? " · report queued" : ""}
                    </p>
                    {ad.fetchError ? <p className="text-[11px] text-red-600 truncate">{ad.fetchError}</p> : null}
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      👁 {ad.metrics.views} · ❤️ {ad.metrics.likes} · 💬 {ad.metrics.comments} · 🔁 {ad.metrics.shares} · 🖱 {ad.metrics.clicks}
                      <span className="ml-1 opacity-70">{ad.hashtags.slice(0, 2).join(" ")}</span>
                    </p>
                    {editingAd === ad._id ? (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {METRIC_FIELDS.map((f) => (
                          <label key={f} className="text-[10px] text-muted-foreground flex items-center gap-1">
                            {f}
                            <Input
                              className="h-7 w-16 text-xs"
                              inputMode="numeric"
                              value={draft[f] ?? "0"}
                              onChange={(e) => setDraft((d) => ({ ...d, [f]: e.target.value }))}
                            />
                          </label>
                        ))}
                        <Button size="sm" className="h-7 px-2 text-xs bg-emerald-600 text-white" disabled={busyAd !== null} onClick={() => saveEditor(ad._id)}>
                          <Check className="h-3.5 w-3.5 mr-1" /> Save
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setEditingAd(null)}>
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ) : (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {ad.status !== "live" && (
                          <Button
                            size="sm"
                            className="h-7 px-2 text-xs bg-emerald-600 text-white"
                            disabled={busyAd !== null}
                            onClick={() => withBusy(ad._id, () => markLive({ adminPassword, adId: ad.adId }), "Marked live — report queued for the factory.")}
                          >
                            <CircleCheck className="h-3.5 w-3.5 mr-1" /> Mark live
                          </Button>
                        )}
                        {ad.status !== "removed" && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs border-amber-500/40 text-amber-700"
                            disabled={busyAd !== null}
                            onClick={() => withBusy(ad._id, () => markRemoved({ adminPassword, adId: ad.adId }), "Marked removed — report queued for the factory.")}
                          >
                            <Trash2 className="h-3.5 w-3.5 mr-1" /> Mark removed
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busyAd !== null} onClick={() => openEditor(ad._id, ad.metrics)}>
                          <Pencil className="h-3.5 w-3.5 mr-1" /> Metrics
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </motion.div>
  );
}

/**
 * Renders the fetched connection-test asset straight from Convex blob
 * storage via the deployment's getFileUrl route (public, read-only).
 */
function TestAssetImage({ adId }: { adId: string }) {
  // Same deployment main.tsx boots with; httpActions are served on .site.
  const site = "https://calculating-caiman-257.convex.site";
  const [failed, setFailed] = useState(false);
  if (failed || !site) {
    return (
      <div className="h-24 w-24 rounded-xl bg-sky-500/10 flex items-center justify-center shrink-0">
        <FlaskConical className="h-8 w-8 text-sky-500" />
      </div>
    );
  }
  return (
    <img
      src={`${site.replace(/\/+$/, "")}/api/ugc/test-asset/${adId}`}
      alt="Connection test asset"
      className="h-24 w-24 rounded-xl object-cover border border-sky-400/40 shrink-0"
      onError={() => setFailed(true)}
    />
  );
}
