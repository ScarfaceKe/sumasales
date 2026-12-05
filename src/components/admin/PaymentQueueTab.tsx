import { useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import {
  Banknote,
  Check,
  X,
  Clock,
  Receipt,
  Smartphone,
  Copy,
  CheckCircle2,
} from "lucide-react";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { describeError } from "@/lib/friendlyErrors";

/**
 * PAYMENT QUEUE (Admin only) — the human half of taking money.
 *
 * A customer pays KES to the M-Pesa Till using their unique reference as the
 * account name, then submits the confirmation code from the M-Pesa SMS. That
 * lands here. The owner matches the reference and the amount against the
 * M-Pesa statement and approves; approval is the ONLY thing that turns a
 * pending row into a paid plan.
 *
 * This tab exists because the alternative was worse: the app used to show
 * "Payment successful!" three seconds after a call that had moved no money,
 * with nothing recorded for anyone to verify.
 */

function fmt(ts?: number | null) {
  return ts ? new Date(ts).toLocaleString() : "—";
}

type PendingPayment = {
  _id: string;
  plan: string;
  amount: number;
  referenceCode: string | null;
  proofCode: string | null;
  proofSubmittedAt: number | null;
  mpesaPhoneNumber: string | null;
  createdAt: number;
  userName: string;
  userEmail: string;
  awaitingVerification: boolean;
};

export function PaymentQueueTab({ adminPassword }: { adminPassword: string }) {
  const payments = useQuery(api.subscriptions.adminListPendingPayments, {
    adminPassword,
  });
  const approve = useMutation(api.subscriptions.adminApprovePayment);
  const reject = useMutation(api.subscriptions.adminRejectPayment);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      toast.error("Could not copy");
    }
  };

  const handleApprove = async (p: PendingPayment) => {
    setBusyId(p._id);
    try {
      const result = await approve({
        subscriptionId: p._id as any,
        receiptNumber: receipts[p._id]?.trim() || undefined,
        adminPassword,
      });
      toast.success(
        result.alreadyProcessed
          ? "That payment was already activated."
          : `${p.plan === "premium" ? "Premium + AI" : "Basic"} is live for ${p.userName || p.userEmail}.`,
      );
    } catch (e) {
      const friendly = describeError(e);
      toast.error(friendly.title, { description: friendly.message });
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (p: PendingPayment) => {
    const reason = reasons[p._id]?.trim();
    if (!reason) {
      toast.error("Add a short reason so you remember why.");
      return;
    }
    setBusyId(p._id);
    try {
      await reject({
        subscriptionId: p._id as any,
        reason,
        adminPassword,
      });
      toast.success("Payment closed.");
    } catch (e) {
      const friendly = describeError(e);
      toast.error(friendly.title, { description: friendly.message });
    } finally {
      setBusyId(null);
    }
  };

  const rows: PendingPayment[] = payments ?? [];
  const waiting = rows.filter((r) => r.awaitingVerification);
  const unconfirmed = rows.filter((r) => !r.awaitingVerification);

  return (
    <div className="space-y-6">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex items-start gap-4"
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 shadow-lg">
          <Banknote className="h-6 w-6 text-white" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-foreground">Payments</h1>
          <p className="text-sm text-muted-foreground">
            Match each payment to your M-Pesa statement, then approve it. The
            plan goes live the moment you approve — nothing is activated
            automatically.
          </p>
        </div>
      </motion.div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat
          label="Waiting on you"
          value={waiting.length}
          tone={waiting.length > 0 ? "amber" : "default"}
        />
        <Stat label="Started, not yet paid" value={unconfirmed.length} />
        <Stat label="Total in queue" value={rows.length} />
      </div>

      {rows.length === 0 ? (
        <div className="glass-card rounded-2xl p-10 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
          <p className="mt-3 font-semibold text-foreground">No payments waiting</p>
          <p className="text-sm text-muted-foreground">
            When a customer pays and submits their confirmation code, it shows
            up here.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((p) => (
            <div
              key={p._id}
              className={`glass-card rounded-2xl p-5 ${
                p.awaitingVerification
                  ? "border-amber-300/60 bg-amber-500/5"
                  : "opacity-80"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-foreground">
                      {p.userName || p.userEmail || "Customer"}
                    </span>
                    <span className="rounded-full bg-emerald-600/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                      {p.plan}
                    </span>
                    {p.awaitingVerification ? (
                      <span className="flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                        <Clock className="h-3 w-3" /> confirm sent
                      </span>
                    ) : (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                        awaiting payment
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Started {fmt(p.createdAt)}
                    {p.mpesaPhoneNumber ? ` · ${p.mpesaPhoneNumber}` : ""}
                  </p>
                </div>
                <p className="text-2xl font-extrabold text-foreground">
                  KES {p.amount.toLocaleString()}
                </p>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border bg-background/60 p-3">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <Receipt className="h-3 w-3" /> Reference (account name)
                  </p>
                  <button
                    onClick={() => p.referenceCode && copy(p.referenceCode)}
                    className="mt-1 flex items-center gap-2 font-mono text-lg font-bold tracking-wider text-foreground"
                  >
                    {p.referenceCode ?? "—"}
                    {p.referenceCode && (
                      <Copy className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                  </button>
                  {copied === p.referenceCode && (
                    <p className="text-[11px] text-emerald-600">copied</p>
                  )}
                </div>
                <div className="rounded-xl border bg-background/60 p-3">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <Smartphone className="h-3 w-3" /> Customer&apos;s M-Pesa code
                  </p>
                  <p className="mt-1 font-mono text-lg font-bold text-foreground">
                    {p.proofCode ?? "not submitted yet"}
                  </p>
                  {p.proofSubmittedAt && (
                    <p className="text-[11px] text-muted-foreground">
                      {fmt(p.proofSubmittedAt)}
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-end gap-2">
                <div className="min-w-[180px] flex-1">
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    M-Pesa receipt number (optional)
                  </label>
                  <Input
                    value={receipts[p._id] ?? ""}
                    onChange={(e) =>
                      setReceipts((r) => ({ ...r, [p._id]: e.target.value }))
                    }
                    placeholder="e.g. QJG7X2K9PL"
                    className="font-mono"
                  />
                </div>
                <Button
                  onClick={() => handleApprove(p)}
                  disabled={busyId === p._id}
                  className="bg-emerald-600 hover:bg-emerald-700"
                >
                  <Check className="mr-2 h-4 w-4" />
                  Approve &amp; activate
                </Button>
              </div>

              <div className="mt-3 flex flex-wrap items-end gap-2">
                <div className="min-w-[220px] flex-1">
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Reject because…
                  </label>
                  <Input
                    value={reasons[p._id] ?? ""}
                    onChange={(e) =>
                      setReasons((r) => ({ ...r, [p._id]: e.target.value }))
                    }
                    placeholder="No matching payment on the statement"
                  />
                </div>
                <Button
                  variant="outline"
                  onClick={() => handleReject(p)}
                  disabled={busyId === p._id}
                >
                  <X className="mr-2 h-4 w-4" />
                  Reject
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number;
  tone?: "default" | "amber";
}) {
  return (
    <div
      className={`glass-card rounded-2xl p-4 ${
        tone === "amber" && value > 0 ? "border-amber-300/60" : ""
      }`}
    >
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p
        className={`mt-1 text-3xl font-extrabold ${
          tone === "amber" && value > 0 ? "text-amber-600" : "text-foreground"
        }`}
      >
        {value}
      </p>
    </div>
  );
}
