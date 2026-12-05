import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useQuery, useMutation, useAction } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Users, Sparkles, CheckCircle, Smartphone } from "lucide-react";
import { useState } from "react";
import { motion } from "framer-motion";
import { fadeIn } from "./types";
import { describeError } from "@/lib/friendlyErrors";

function LoadingSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="flex items-center justify-between">
        <div className="h-8 bg-white/20 rounded-xl w-1/4" />
        <div className="h-10 bg-white/20 rounded-xl w-32" />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="glass-card rounded-2xl p-4 h-20" />
        ))}
      </div>
      <div className="glass-card rounded-2xl p-12 h-64" />
    </div>
  );
}

export default function LeadsTab() {
  const funnel = useQuery(api.leads.getIntentFunnel);
  const scoredLeads = useQuery(api.leads.listByScore, { limit: 20 });
  const updateStatus = useMutation(api.leads.updateStatus);
  const markAsPurchased = useMutation(api.dosageCompliance.markAsPurchased);
  // P2-2 — ring the ready customer's phone with an M-Pesa prompt for an
  // agreed order. Operator-initiated only: nothing in the reply lanes can
  // charge anyone; the distributor taps this and confirms the amount.
  const sendStk = useAction(api.customerPayments.initiateCustomerStk);
  // The dosage record requires a real product id — the BF Suma catalog.
  const products = useQuery(api.products.list);
  const [expandedLead, setExpandedLead] = useState<string | null>(null);
  const [view, setView] = useState<"funnel" | "leads">("funnel");
  const [purchaseModal, setPurchaseModal] = useState<{ leadId: string; leadName: string } | null>(null);
  const [productId, setProductId] = useState("");
  const [courseDuration, setCourseDuration] = useState(30);
  const [nextRestockDate, setNextRestockDate] = useState("");
  const [totalCycles, setTotalCycles] = useState(3);
  const [whatsappInput, setWhatsappInput] = useState("");
  const [customerNameInput, setCustomerNameInput] = useState("");
  const [purchaseError, setPurchaseError] = useState("");
  const [purchaseSuccess, setPurchaseSuccess] = useState("");
  const [payModal, setPayModal] = useState<{ leadId: string; leadName: string } | null>(null);
  const [payPhone, setPayPhone] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payNote, setPayNote] = useState("");
  const [payError, setPayError] = useState("");
  const [payBusy, setPayBusy] = useState(false);
  const [payResult, setPayResult] = useState<{ message: string; reference?: string } | null>(null);

  const sc = (s: string) => {
    if (s === "new") return "bg-blue-500/10 text-blue-700";
    if (s === "contacted") return "bg-amber-500/10 text-amber-700";
    if (s === "interested") return "bg-violet-500/10 text-violet-700";
    if (s === "converted") return "bg-emerald-500/10 text-emerald-700";
    return "bg-gray-500/10 text-gray-700";
  };

  const intentBadge = (level?: string) => {
    if (!level || level === "none") return null;
    if (level === "ready") return <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 font-bold animate-pulse">🔥 Ready to Buy</span>;
    if (level === "interested") return <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 font-bold">💡 Interested</span>;
    if (level === "curious") return <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/10 text-blue-700 font-medium">❓ Curious</span>;
    return null;
  };

  const intentOrder: Record<string, number> = { ready: 0, interested: 1, curious: 2, none: 3 };
  const sortedLeads = scoredLeads ? [...scoredLeads].sort((a, b) => {
    const aOrder = intentOrder[a.intentLevel || "none"] ?? 3;
    const bOrder = intentOrder[b.intentLevel || "none"] ?? 3;
    return aOrder - bOrder;
  }) : [];

  const handleMarkPurchased = async () => {
    if (!purchaseModal) return;
    if (!productId) {
      setPurchaseError("Please select the product the customer bought");
      return;
    }
    if (!whatsappInput.trim()) {
      setPurchaseError("Please enter a valid WhatsApp number");
      return;
    }
    if (!nextRestockDate) {
      setPurchaseError("Please set the next restock date");
      return;
    }
    try {
      setPurchaseError("");
      await markAsPurchased({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        leadId: purchaseModal.leadId as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        productId: productId as any,
        whatsappNumber: whatsappInput.trim(),
        customerName: customerNameInput.trim() || undefined,
        courseDurationDays: courseDuration,
        nextRestockDate: new Date(nextRestockDate).getTime(),
        totalCycles: totalCycles,
      });
      setPurchaseSuccess("Customer marked as purchased! AI will now send dosage reminders via WhatsApp.");
      setWhatsappInput("");
      setCustomerNameInput("");
      setTimeout(() => { setPurchaseModal(null); setPurchaseSuccess(""); }, 2000);
    } catch (e: unknown) {
      setPurchaseError(describeError(e).message || "We could not mark that order — please try again.");
    }
  };

  const handleSendStk = async () => {
    if (!payModal || payBusy) return;
    const amount = Number(payAmount);
    if (!payPhone.trim()) {
      setPayError("Enter the customer's M-Pesa number (07… / 01… / 2547…).");
      return;
    }
    if (!Number.isFinite(amount) || amount < 1) {
      setPayError("Enter the agreed amount in KSh.");
      return;
    }
    setPayBusy(true);
    setPayError("");
    try {
      const res = await sendStk({
        phone: payPhone.trim(),
        amount,
        buyerName: payModal.leadName || undefined,
        product: payNote.trim() || undefined,
      });
      // Actions return { ok, message } — failures come back as copy, not throws.
      if (!res.ok) {
        setPayError(res.message);
        return;
      }
      setPayResult({ message: res.message, reference: res.reference });
    } catch (e) {
      setPayError(describeError(e).message || "Could not send the prompt — try again.");
    } finally {
      setPayBusy(false);
    }
  };

  if (!funnel || !scoredLeads) return <LoadingSkeleton />;

  return (
    <motion.div variants={fadeIn} initial="hidden" animate="visible" className="space-y-6">
      <div className="flex items-center justify-between">
        <div><h2 className="text-2xl font-bold text-foreground">Leads</h2><p className="text-sm text-muted-foreground mt-1">AI-detected customer intent and conversion tracking.</p></div>
        <div className="flex gap-1 glass-card rounded-xl p-1">
          <button onClick={() => setView("funnel")} className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${view === "funnel" ? "bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow" : "text-muted-foreground hover:text-foreground"}`}>Funnel</button>
          <button onClick={() => setView("leads")} className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${view === "leads" ? "bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow" : "text-muted-foreground hover:text-foreground"}`}>All Leads</button>
        </div>
      </div>

      {/* Intent Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[{ l: "🔥 Ready to Buy", v: funnel.intentBreakdown.ready ?? 0, color: "from-emerald-500 to-green-600", pulse: true }, { l: "💡 Interested", v: funnel.intentBreakdown.interested ?? 0, color: "from-amber-500 to-orange-600" }, { l: "❓ Curious", v: funnel.intentBreakdown.curious ?? 0, color: "from-blue-500 to-blue-600" }, { l: "✅ Converted", v: funnel.statusBreakdown.converted ?? 0, color: "from-violet-500 to-purple-600" }].map((s, i) => (
          <motion.div key={i} initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className="glass-card rounded-2xl p-4 text-center">
            <p className={`text-2xl font-extrabold text-gradient ${s.pulse && s.v > 0 ? "animate-pulse" : ""}`}>{s.v}</p>
            <p className="text-xs text-muted-foreground mt-1">{s.l}</p>
          </motion.div>
        ))}
      </div>

      {/* AI Status + Conversion Rate */}
      <div className="grid sm:grid-cols-2 gap-4">
        <div className="glass-card rounded-2xl p-5 border-emerald-300/50">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10"><Sparkles className="h-5 w-5 text-emerald-600" /></div>
            <div>
              <p className="text-sm font-bold text-foreground">AI Intent Detection Active</p>
              <p className="text-xs text-muted-foreground">Analyzing every comment 24/7. No manual action needed.</p>
            </div>
            <div className="ml-auto flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" /><span className="text-xs text-emerald-600 font-medium">Live</span></div>
          </div>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground">Conversion Rate</p>
              <p className="text-2xl font-extrabold text-gradient mt-1">{funnel.conversionRate ?? 0}%</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-muted-foreground">WhatsApp Rate</p>
              <p className="text-2xl font-extrabold text-gradient mt-1">{funnel.whatsappRate ?? 0}%</p>
            </div>
          </div>
          <div className="mt-3 flex gap-4 text-xs text-muted-foreground">
            <span>Last 24h: {funnel.last24h ?? 0} leads</span>
            <span>Last 7d: {funnel.last7d ?? 0} leads</span>
            <span>With location: {funnel.withLocation ?? 0}</span>
          </div>
        </div>
      </div>

      {/* Funnel View */}
      {view === "funnel" && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-4">
          <div className="glass-card rounded-2xl p-6">
            <h3 className="text-lg font-bold text-foreground mb-4">Intent Funnel</h3>
            <div className="space-y-3">
              {[
                { label: "All Customers", count: funnel.total, color: "bg-gray-400", width: "100%" },
                { label: "❓ Curious", count: funnel.intentBreakdown.curious, color: "bg-blue-400", width: funnel.total > 0 ? `${Math.round((funnel.intentBreakdown.curious / funnel.total) * 100)}%` : "0%" },
                { label: "💡 Interested", count: funnel.intentBreakdown.interested, color: "bg-amber-400", width: funnel.total > 0 ? `${Math.round((funnel.intentBreakdown.interested / funnel.total) * 100)}%` : "0%" },
                { label: "🔥 Ready to Buy", count: funnel.intentBreakdown.ready, color: "bg-emerald-500", width: funnel.total > 0 ? `${Math.round((funnel.intentBreakdown.ready / funnel.total) * 100)}%` : "0%" },
                { label: "✅ Converted", count: funnel.statusBreakdown.converted, color: "bg-violet-500", width: funnel.total > 0 ? `${Math.round((funnel.statusBreakdown.converted / funnel.total) * 100)}%` : "0%" },
              ].map((stage, i) => (
                <div key={i} className="flex items-center gap-3">
                  <span className="text-xs text-muted-foreground w-28 shrink-0 text-right">{stage.label}</span>
                  <div className="flex-1 h-8 glass-card rounded-lg overflow-hidden">
                    <motion.div initial={{ width: 0 }} animate={{ width: stage.width }} transition={{ duration: 0.8, delay: i * 0.1 }} className={`h-full ${stage.color} rounded-lg flex items-center justify-end pr-2`} style={{ minWidth: stage.count > 0 ? "2rem" : "0" }}>
                      {stage.count > 0 && <span className="text-xs font-bold text-white">{stage.count}</span>}
                    </motion.div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </motion.div>
      )}

      {/* Leads List View */}
      {view === "leads" && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-3">
          {sortedLeads.length === 0 && (
            <div className="glass-card rounded-2xl p-12 text-center">
              <Users className="h-12 w-12 text-muted-foreground/30 mx-auto mb-4" />
              <p className="text-muted-foreground font-medium">No leads yet</p>
              <p className="text-xs text-muted-foreground mt-1">Leads appear here when customers engage with your posts.</p>
            </div>
          )}
          {sortedLeads.map((lead) => (
            <motion.div key={lead._id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className={`glass-card rounded-2xl p-5 hover:bg-white/70 transition-all ${lead.intentLevel === "ready" ? "ring-1 ring-emerald-300/50" : ""}`}>
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-2 flex-wrap">
                    <span className="font-medium text-foreground">{lead.name}</span>
                    <span className="text-xs text-muted-foreground capitalize">{lead.platform}</span>
                    {intentBadge(lead.intentLevel)}
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${sc(lead.status)}`}>{lead.status}</span>
                    {lead.whatsappRedirected && <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700">WA</span>}
                  </div>
                  <p className="text-sm text-muted-foreground">{lead.message}</p>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <Select value={lead.status} onValueChange={(v) => updateStatus({ leadId: lead._id, status: v as "new" | "contacted" | "interested" | "converted" })}>
                    <SelectTrigger className="w-28 glass-input rounded-xl h-9 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent className="glass-strong border-white/40 rounded-xl"><SelectItem value="new" className="rounded-lg">New</SelectItem><SelectItem value="contacted" className="rounded-lg">Contacted</SelectItem><SelectItem value="interested" className="rounded-lg">Interested</SelectItem><SelectItem value="converted" className="rounded-lg">Converted</SelectItem></SelectContent>
                  </Select>
                  {lead.intentLevel === "ready" && (
                    <button onClick={() => { setPayModal({ leadId: lead._id, leadName: lead.name }); setPayPhone(""); setPayAmount(""); setPayNote(""); setPayError(""); setPayResult(null); }} className="text-[10px] px-2 py-1 rounded-lg bg-teal-500/10 text-teal-700 font-medium hover:bg-teal-500/20 transition-all border border-teal-300/30">
                      💳 Lipa na M-Pesa
                    </button>
                  )}
                  {lead.intentLevel === "ready" && (
                    <button onClick={() => { setPurchaseModal({ leadId: lead._id, leadName: lead.name }); setProductId(""); setPurchaseError(""); }} className="text-[10px] px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 font-medium hover:bg-emerald-500/20 transition-all border border-emerald-300/30">
                      🛒 Mark Purchased
                    </button>
                  )}
                  {lead.conversationHistory && lead.conversationHistory.length > 0 && (
                    <button onClick={() => setExpandedLead(expandedLead === lead._id ? null : lead._id)} className="text-xs text-emerald-600 font-medium hover:text-emerald-700">
                      {expandedLead === lead._id ? "Hide" : "Chat"} ({lead.conversationHistory.length})
                    </button>
                  )}
                </div>
              </div>
              {expandedLead === lead._id && lead.conversationHistory && (
                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="mt-3 pt-3 border-t border-white/20 space-y-2">
                  {lead.conversationHistory.map((msg, i) => (
                    <div key={i} className={`flex ${msg.role === "customer" ? "justify-start" : "justify-end"}`}>
                      <div className={`max-w-[80%] rounded-xl px-3 py-2 text-xs ${msg.role === "customer" ? "glass-card text-foreground" : "bg-gradient-to-r from-emerald-500 to-teal-600 text-white"}`}>
                        <p className="font-medium text-[10px] mb-0.5 opacity-70">{msg.role === "customer" ? "Customer" : "AI"}</p>
                        <p>{msg.message}</p>
                      </div>
                    </div>
                  ))}
                </motion.div>
              )}
            </motion.div>
          ))}
        </motion.div>
      )}

      {/* Mark as Purchased Modal */}
      {purchaseModal && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="glass-strong rounded-2xl p-6 w-full max-w-md border border-white/30">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-foreground">Mark as Purchased</h3>
              <button onClick={() => { setPurchaseModal(null); setPurchaseError(""); setPurchaseSuccess(""); }} className="text-muted-foreground hover:text-foreground">✕</button>
            </div>
            <p className="text-sm text-muted-foreground mb-4">Mark <span className="font-medium text-foreground">{purchaseModal.leadName}</span> as purchased to start AI dosage reminders.</p>
            {purchaseSuccess ? (
              <div className="bg-emerald-500/10 border border-emerald-300/30 rounded-xl p-4 text-center">
                <CheckCircle className="h-8 w-8 text-emerald-600 mx-auto mb-2" />
                <p className="text-sm font-medium text-emerald-700">{purchaseSuccess}</p>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="text-xs font-medium text-foreground mb-1 block">Product Bought *</label>
                  <Select value={productId} onValueChange={setProductId}>
                    <SelectTrigger className="w-full glass-input rounded-xl h-10 text-sm">
                      <SelectValue placeholder="Select the product" />
                    </SelectTrigger>
                    <SelectContent className="glass-strong border-white/40 rounded-xl max-h-60">
                      {(products ?? []).map((p) => (
                        <SelectItem key={p._id} value={p._id} className="rounded-lg">{p.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {products && products.length === 0 && (
                    <p className="text-xs text-amber-600 mt-1">No products in your catalog yet — add them in the Catalog tab first.</p>
                  )}
                </div>
                <div>
                  <label className="text-xs font-medium text-foreground mb-1 block">WhatsApp Number *</label>
                  <input value={whatsappInput} onChange={(e) => setWhatsappInput(e.target.value)} placeholder="+254712345678" className="w-full glass-input rounded-xl px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-medium text-foreground mb-1 block">Customer Name (optional)</label>
                  <input value={customerNameInput} onChange={(e) => setCustomerNameInput(e.target.value)} placeholder="e.g., Sarah" className="w-full glass-input rounded-xl px-3 py-2 text-sm" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium text-foreground mb-1 block">Course Duration (days) *</label>
                    <input type="number" value={courseDuration} onChange={(e) => setCourseDuration(parseInt(e.target.value) || 30)} min={1} max={365} className="w-full glass-input rounded-xl px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-foreground mb-1 block">Total Cycles *</label>
                    <input type="number" value={totalCycles} onChange={(e) => setTotalCycles(parseInt(e.target.value) || 3)} min={1} max={12} className="w-full glass-input rounded-xl px-3 py-2 text-sm" />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-medium text-foreground mb-1 block">Next Restock Date *</label>
                  <input type="date" value={nextRestockDate} onChange={(e) => setNextRestockDate(e.target.value)} className="w-full glass-input rounded-xl px-3 py-2 text-sm" />
                </div>
                {purchaseError && <p className="text-xs text-red-600 font-medium">{purchaseError}</p>}
                <button onClick={handleMarkPurchased} className="w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-medium text-sm hover:shadow-lg transition-all">
                  Start Compliance Tracking
                </button>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}

      {/* Lipa na M-Pesa — send an STK prompt for an agreed order */}
      {payModal && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="glass-strong rounded-2xl p-6 w-full max-w-md border border-white/30">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-foreground">Lipa na M-Pesa</h3>
              <button onClick={() => { setPayModal(null); setPayError(""); setPayResult(null); }} className="text-muted-foreground hover:text-foreground">✕</button>
            </div>
            <p className="text-sm text-muted-foreground mb-4">
              Ring <span className="font-medium text-foreground">{payModal.leadName}</span>'s phone with an M-Pesa prompt for the agreed order. They enter their PIN; the payment is recorded here automatically once M-Pesa confirms.
            </p>
            {payResult ? (
              <div className="bg-teal-500/10 border border-teal-300/30 rounded-xl p-4 text-center space-y-2">
                <Smartphone className="h-8 w-8 text-teal-600 mx-auto" />
                <p className="text-sm font-medium text-teal-700">{payResult.message}</p>
                {payResult.reference && (
                  <p className="text-xs text-muted-foreground">Reference: <span className="font-mono font-bold">{payResult.reference}</span></p>
                )}
                <button onClick={() => { setPayModal(null); setPayResult(null); }} className="w-full py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-medium text-sm hover:shadow-lg transition-all">
                  Done
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="text-xs font-medium text-foreground mb-1 block">Customer's M-Pesa Number *</label>
                  <input value={payPhone} onChange={(e) => setPayPhone(e.target.value)} placeholder="0712345678" className="w-full glass-input rounded-xl px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-medium text-foreground mb-1 block">Agreed Amount (KSh) *</label>
                  <input type="number" min={1} value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder="e.g., 1500" className="w-full glass-input rounded-xl px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-medium text-foreground mb-1 block">Product / Note (optional)</label>
                  <input value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder="e.g., Detoxilive x2" className="w-full glass-input rounded-xl px-3 py-2 text-sm" />
                </div>
                {payError && <p className="text-xs text-red-600 font-medium">{payError}</p>}
                <button onClick={handleSendStk} disabled={payBusy} className="w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-medium text-sm hover:shadow-lg transition-all disabled:opacity-60">
                  {payBusy ? "Sending prompt…" : "Send M-Pesa Prompt"}
                </button>
                <p className="text-[11px] text-muted-foreground text-center">A prompt can only ring a phone you send it to — no one is charged automatically.</p>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </motion.div>
  );
}
