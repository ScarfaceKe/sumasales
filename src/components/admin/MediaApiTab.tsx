import { useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import {
  Plug,
  KeyRound,
  Plus,
  Copy,
  Check,
  Video,
  Image as ImageIcon,
  ShieldCheck,
  Ban,
  RotateCcw,
  Clock,
  Package,
} from "lucide-react";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { describeError } from "@/lib/friendlyErrors";

// HTTP actions (httpRouter routes) are served on the *.convex.site host —
// NOT the .convex.cloud host the realtime client uses, and NOT this app's
// own domain. Mirrors the deployment in main.tsx, with a VITE override.
const CONVEX_SITE_URL =
  (import.meta.env.VITE_CONVEX_URL as string | undefined)?.replace(/\.cloud$/, ".site") ||
  "https://calculating-caiman-257.convex.site";

const BATCH_ENDPOINT = `${CONVEX_SITE_URL}/api/media/batch`;
const VIDEO_ENDPOINT = `${CONVEX_SITE_URL}/api/media/video`;
const PHOTO_ENDPOINT = `${CONVEX_SITE_URL}/api/media/photo`;

const VIDEO_BODY = `{
  "items": [
    {
      "kind": "video",
      "productName": "Omega 3",
      "url": "https://cdn.yoursystem.com/videos/omega3-15s-a.mp4",
      "externalId": "ugc-job-12345",
      "note": "15s UGC — hook variant A"
    },
    {
      "kind": "video",
      "productName": "Omega 3",
      "url": "https://cdn.yoursystem.com/videos/omega3-15s-b.mp4",
      "externalId": "ugc-job-12346"
    },
    {
      "kind": "photo",
      "productName": "Vitamin C",
      "url": "https://cdn.yoursystem.com/photos/vitc-promo-1.jpg",
      "externalId": "photo-778"
    }
  ]
}`;

function curlFor(endpoint: string): string {
  return `curl -X POST ${endpoint} \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: YOUR_KEY" \\
  -d '${VIDEO_BODY}'`;
}

export function AdminMediaApiTab({ adminPassword }: { adminPassword: string }) {
  const keys = useQuery(api.mediaApi.listKeys, { adminPassword });
  const ingests = useQuery(api.mediaApi.listIngests, { adminPassword, limit: 50 });
  const issueKey = useMutation(api.mediaApi.issueKey);
  const setKeyActive = useMutation(api.mediaApi.setKeyActive);

  const [newLabel, setNewLabel] = useState("UGC video factory");
  const [issuing, setIssuing] = useState(false);
  const [issued, setIssued] = useState<{ plaintext: string; keyPrefix: string } | null>(null);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeKeys = keys?.filter((k) => k.isActive).length ?? 0;
  const totalIngests = keys?.reduce((sum, k) => sum + (k.ingestCount ?? 0), 0) ?? 0;
  const lastUsedAt =
    keys?.reduce<number | null>(
      (max, k) => (k.lastUsedAt && (!max || k.lastUsedAt > max) ? k.lastUsedAt : max),
      null,
    ) ?? null;

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      toast.error("Copy failed — please select the text manually.");
    }
  };

  const handleIssue = async () => {
    if (!newLabel.trim()) {
      toast.error("Give the key a label first (e.g. \"UGC video factory\").");
      return;
    }
    setIssuing(true);
    try {
      const result = await issueKey({ label: newLabel.trim(), adminPassword });
      setIssued({ plaintext: result.plaintext, keyPrefix: result.keyPrefix });
      setNewLabel("UGC video factory");
      toast.success("API key issued — copy it now, it is shown only once.");
    } catch (err) {
      const friendly = describeError(err);
      toast.error(`Could not issue key: ${friendly.title}`, { description: friendly.message });
    } finally {
      setIssuing(false);
    }
  };

  const handleToggle = async (keyId: string, isActive: boolean) => {
    setBusyKeyId(keyId);
    try {
      await setKeyActive({ keyId: keyId as never, isActive: !isActive, adminPassword });
      toast.success(isActive ? "Key revoked — takes effect immediately." : "Key re-enabled.");
    } catch (err) {
      const friendly = describeError(err);
      toast.error(`Could not update key: ${friendly.title}`, { description: friendly.message });
    } finally {
      setBusyKeyId(null);
    }
  };

  const fmt = (ts?: number) => (ts ? new Date(ts).toLocaleString() : "—");

  return (
    <motion.div
      variants={{ hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0, transition: { duration: 0.3 } } }}
      initial="hidden"
      animate="visible"
      className="space-y-6"
    >
      <div>
        <h2 className="text-2xl font-bold text-foreground flex items-center gap-2">
          <Plug className="h-6 w-6 text-emerald-600" /> Media API
        </h2>
        <p className="text-sm text-muted-foreground mt-1">
          Connect your UGC video factory — it pushes finished 15-second videos and promo photos
          straight into the auto-posting pools over HTTP.
        </p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        {[
          { label: "Active Keys", value: activeKeys, icon: KeyRound, color: "from-emerald-500 to-teal-600" },
          { label: "Total Ingests", value: totalIngests, icon: Package, color: "from-blue-500 to-blue-600" },
          { label: "Last Ingest", value: lastUsedAt ? new Date(lastUsedAt).toLocaleDateString() : "—", icon: Clock, color: "from-amber-500 to-orange-600" },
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

      {/* Integration guide */}
      <div className="glass-card rounded-2xl p-6">
        <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
          <Plug className="h-5 w-5 text-emerald-600" /> How your other system connects
        </h3>
        <ol className="list-decimal list-inside space-y-1 text-sm text-muted-foreground mb-5">
          <li>Issue an API key below and paste it into your video system's settings.</li>
          <li>When a batch of finished 15-second UGC videos / promo photos is ready, send them in ONE call to the batch endpoint — each item carries its own product name, so a product Q video can never be saved under product J.</li>
          <li>The media lands in each product's video/photo pools and starts feeding scheduled auto-posts on the next weekly plan (or a manual replan).</li>
        </ol>

        <div className="space-y-4">
          {[
            { label: "Batch ingest (recommended — many ads per call)", endpoint: BATCH_ENDPOINT },
            { label: "Video ingest (single)", endpoint: VIDEO_ENDPOINT },
            { label: "Photo ingest (single)", endpoint: PHOTO_ENDPOINT },
          ].map((row) => (
            <div key={row.endpoint} className="rounded-xl border border-white/30 bg-black/5 p-3">
              <div className="flex items-center justify-between gap-3 mb-2">
                <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  {row.label.includes("Video") ? <Video className="h-3.5 w-3.5 text-purple-600" /> : <ImageIcon className="h-3.5 w-3.5 text-emerald-600" />}
                  {row.label}
                </span>
                <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => copyText(row.endpoint, row.endpoint)}>
                  {copiedId === row.endpoint ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  Copy URL
                </Button>
              </div>
              <code className="block text-[11px] font-mono text-emerald-700 break-all">{row.endpoint}</code>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-white/30 bg-black/5 p-3 mt-4">
          <div className="flex items-center justify-between gap-3 mb-2">
            <span className="text-xs font-bold text-foreground">Example request (video)</span>
            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => copyText(curlFor(VIDEO_ENDPOINT), "curl")}>
              {copiedId === "curl" ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              Copy
            </Button>
          </div>
          <pre className="text-[11px] font-mono text-muted-foreground whitespace-pre-wrap break-all leading-relaxed">{curlFor(VIDEO_ENDPOINT)}</pre>
        </div>

        <ul className="mt-4 space-y-1.5 text-xs text-muted-foreground">
          <li className="flex gap-2"><ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" /> Send the key in the <span className="font-mono">X-API-Key</span> header. Keep it server-side in your system — never in browser code.</li>
          <li className="flex gap-2"><Package className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" /> Attribution is EXACT: each item names its product, matched case-insensitively to the catalog. Unknown or ambiguous names REJECT the whole batch with nothing saved — fix the one item and resend safely.</li>
          <li className="flex gap-2"><RotateCcw className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" /> Ingest is idempotent per <span className="font-mono">externalId</span> — resending a batch never attaches anything twice.</li>
          <li className="flex gap-2"><Video className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" /> Up to 50 items per batch; single-file endpoints still work for one-off pushes.</li>
        </ul>
      </div>

      {/* Issue key + key list */}
      <div className="glass-card rounded-2xl p-6">
        <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-emerald-600" /> API Keys
        </h3>

        {issued && (
          <div className="mb-5 rounded-xl border-2 border-emerald-400/60 bg-emerald-500/10 p-4">
            <p className="text-sm font-bold text-emerald-700 mb-2">
              New key issued — copy it NOW. It will never be shown again.
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 text-xs font-mono bg-black/10 rounded-lg px-3 py-2 break-all">{issued.plaintext}</code>
              <Button size="sm" className="h-9" onClick={() => copyText(issued.plaintext, "issued")}>
                {copiedId === "issued" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                Copy
              </Button>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2 mb-5">
          <Input
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="Key label (e.g. UGC video factory)"
            className="max-w-xs"
            onKeyDown={(e) => { if (e.key === "Enter") void handleIssue(); }}
          />
          <Button onClick={handleIssue} disabled={issuing} className="bg-gradient-to-r from-emerald-600 to-teal-700 text-white">
            <Plus className="h-4 w-4 mr-1" /> {issuing ? "Issuing..." : "Issue New Key"}
          </Button>
        </div>

        {!keys ? (
          <p className="text-sm text-muted-foreground py-4">Loading keys...</p>
        ) : keys.length === 0 ? (
          <div className="text-center py-8">
            <KeyRound className="h-12 w-12 text-emerald-500/30 mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">No keys yet. Issue one to connect your video system.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {keys.map((k) => (
              <div key={k._id} className={`glass-card rounded-xl p-4 border-l-4 ${k.isActive ? "border-emerald-500" : "border-red-400"}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-sm font-bold text-foreground">{k.label}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${k.isActive ? "bg-emerald-500/15 text-emerald-700" : "bg-red-500/15 text-red-700"}`}>
                        {k.isActive ? "ACTIVE" : "REVOKED"}
                      </span>
                    </div>
                    <p className="text-xs font-mono text-muted-foreground">{k.keyPrefix}…</p>
                    <p className="text-[11px] text-muted-foreground mt-1">
                      {k.ingestCount ?? 0} ingests · last used {fmt(k.lastUsedAt)}
                      {k.lastIngestNote ? ` · ${k.lastIngestNote}` : ""}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className={k.isActive ? "text-red-600 hover:text-red-700" : "text-emerald-600 hover:text-emerald-700"}
                    disabled={busyKeyId === k._id}
                    onClick={() => void handleToggle(k._id, k.isActive)}
                  >
                    {k.isActive ? <Ban className="h-3.5 w-3.5 mr-1" /> : <RotateCcw className="h-3.5 w-3.5 mr-1" />}
                    {k.isActive ? "Revoke" : "Re-enable"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Ingest history */}
      <div className="glass-card rounded-2xl p-6">
        <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
          <Package className="h-5 w-5 text-emerald-600" /> Recent Ingests
        </h3>
        {!ingests ? (
          <p className="text-sm text-muted-foreground py-4">Loading history...</p>
        ) : ingests.length === 0 ? (
          <div className="text-center py-8">
            <Plug className="h-12 w-12 text-emerald-500/30 mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">
              Nothing received yet. Once your system posts to the endpoints above, every delivery shows up here.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {ingests.map((r) => (
              <div key={r._id} className="glass-card rounded-xl p-3 flex items-center gap-3">
                <div className={`flex h-8 w-8 items-center justify-center rounded-lg text-white shrink-0 ${r.kind === "video" ? "bg-gradient-to-br from-purple-500 to-fuchsia-600" : "bg-gradient-to-br from-emerald-500 to-teal-600"}`}>
                  {r.kind === "video" ? <Video className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-foreground truncate">
                    {r.productName}
                    {r.externalId ? <span className="text-muted-foreground font-normal"> · {r.externalId}</span> : null}
                  </p>
                  <p className="text-[11px] text-muted-foreground truncate">
                    {r.note ? `${r.note} · ` : ""}via {r.keyLabel} · {fmt(r.createdAt)}
                  </p>
                </div>
                <a
                  href={r.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] font-mono text-emerald-700 hover:underline shrink-0 max-w-40 truncate"
                >
                  {r.url.split("/").pop() || r.url}
                </a>
              </div>
            ))}
          </div>
        )}
      </div>
    </motion.div>
  );
}
