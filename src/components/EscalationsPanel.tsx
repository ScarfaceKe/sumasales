import { useQuery, useMutation } from "convex/react";
import { api } from "../convex/_generated/api";
import type { Doc } from "../convex/_generated/dataModel";
import { useState } from "react";
import { Loader2, Flag, Phone, ShoppingCart, RefreshCw, CheckCircle2 } from "lucide-react";

/**
 * CUSTOMER QUESTIONS — the owner's loop-closer on the dashboard.
 *
 * Every customer the AI could not answer (question it does not know the
 * answer to, missing price, dosage/safety it is not allowed to guess) lands
 * here with name/number/handle and the verbatim question. The distributor
 * ticks the outcome:
 *   bought    → marked converted
 *   follow up → arms the existing follow-up ladder for that person
 *   closed    → no action
 * The same list is what the Monday WhatsApp report summarizes.
 */
export function EscalationsPanel() {
  const rows = useQuery(api.escalations.listMine) as Doc<"customerEscalations">[] | undefined;
  const resolve = useMutation(api.escalations.resolveEscalation);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<"open" | "all">("open");

  if (rows === undefined) {
    return (
      <div className="glass-card rounded-2xl p-6 border border-amber-300/30 flex items-center gap-3">
        <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
        <span className="text-sm text-muted-foreground">Loading customer questions…</span>
      </div>
    );
  }

  const open = rows.filter((r) => r.status === "open" || r.status === "notified");
  const shown = filter === "open" ? open : rows;

  const waLink = (r: Doc<"customerEscalations">) => {
    const digits = (r.customerPhone ?? "").replace(/\D/g, "");
    const target = digits.length >= 9 ? `https://wa.me/${digits}` : null;
    const text = encodeURIComponent(
      `Hello! Following up on your question about ${r.productName || "our products"} — here are the exact details you asked about:`,
    );
    return target ? `${target}?text=${text}` : null;
  };

  const act = async (id: string, outcome: "bought" | "follow_up" | "closed") => {
    setBusy(id);
    try {
      await resolve({ id: id as any, outcome });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="glass-card rounded-2xl p-6 border border-amber-300/30 bg-gradient-to-br from-amber-500/5 to-orange-500/5">
      <div className="flex items-start justify-between gap-3 flex-wrap mb-4">
        <div>
          <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
            <Flag className="w-5 h-5 text-amber-500" /> Questions Waiting For Your Answer
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            When the AI doesn't know an answer, it tells the customer you will get back to them — and the customer appears here. WhatsApp them the answer, then tap what happened.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-300/40">
            {open.length} open
          </span>
          <button
            onClick={() => setFilter(filter === "open" ? "all" : "open")}
            className="px-3 py-1.5 rounded-lg text-[11px] font-bold border border-amber-300/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 transition-all"
          >
            {filter === "open" ? "Show all" : "Show open only"}
          </button>
        </div>
      </div>

      {rows.length === 0 ? (          <p className="text-sm text-muted-foreground py-3">
            Nothing yet — you're all caught up. When a customer asks something the AI doesn't know, they show up here and you get a WhatsApp alert straight away.
          </p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground py-3">All caught up — every customer question has been handled. 🎉</p>
      ) : (
        <div className="space-y-3">
          {shown.map((r) => {
            const isClosed = r.status !== "open" && r.status !== "notified";
            return (
              <div
                key={r._id}
                className={`rounded-xl border p-4 ${isClosed ? "border-emerald-300/30 bg-emerald-500/5" : "border-amber-300/40 bg-white/40 dark:bg-black/20"}`}
              >
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-foreground">
                        {r.customerName || r.platformHandle || "Unknown customer"}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-violet-500/10 text-violet-700 dark:text-violet-300 border border-violet-300/30">
                        {r.platform}
                      </span>
                      {r.productName && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/60 dark:bg-white/10 border border-muted">
                          {r.productName}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      {[r.platformHandle, r.customerPhone].filter(Boolean).join(" · ")}
                    </p>
                    <p className="text-sm text-foreground mt-2 italic">“{r.question}”</p>
                    <p className="text-[10px] text-muted-foreground mt-1">
                      {new Date(r.createdAt).toLocaleString()} · {r.reason === "price_not_on_file" ? "they asked the price — it's not on file" : r.reason === "unverified_dosage_or_safety" ? "dosage/safety question the AI must not guess" : "the AI didn't know this answer"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {waLink(r) && (
                      <a
                        href={waLink(r)!}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-300/40 hover:bg-emerald-500/25 transition-all inline-flex items-center gap-1"
                      >
                        <Phone className="w-3 h-3" /> WhatsApp
                      </a>
                    )}
                    {isClosed ? (
                      <span className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-300/40 inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> {r.status === "bought" ? "They bought 🎉" : r.status === "follow_up" ? "You're following up" : "Closed"}
                      </span>
                    ) : (
                      <>
                        <button
                          onClick={() => act(r._id, "bought")}
                          disabled={busy === r._id}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 text-white shadow hover:shadow-lg transition-all disabled:opacity-50 inline-flex items-center gap-1"
                      >
                        <ShoppingCart className="w-3 h-3" /> They bought
                      </button>
                        <button
                          onClick={() => act(r._id, "follow_up")}
                          disabled={busy === r._id}
                          className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-white/60 dark:bg-white/10 border border-violet-300/40 text-violet-700 dark:text-violet-300 hover:bg-violet-500/10 transition-all disabled:opacity-50 inline-flex items-center gap-1"
                        >
                          <RefreshCw className="w-3 h-3" /> Remind me later
                        </button>
                        <button
                          onClick={() => act(r._id, "closed")}
                          disabled={busy === r._id}
                          className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-muted-foreground hover:text-foreground transition-all disabled:opacity-50"
                        >
                          Done — remove
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
