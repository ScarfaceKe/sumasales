import { useState, useEffect, useRef } from "react";
import { useQuery, useMutation, useAction } from "convex/react";
import { api } from "../convex/_generated/api";
import { friendlyStkFailure } from "../convex/subscriptions";
import { shouldAutoStartTrial } from "../lib/trialAutoStart";
import { useNavigate } from "react-router";
import { ThemeToggle } from "@/components/GlobalWidgets";
import { friendlyMessage } from "@/lib/friendlyErrors";
import { motion, AnimatePresence } from "framer-motion";
import {
  Crown,
  Star,
  CheckCircle,
  Clock,
  ArrowRight,
  Loader2,
  Share2,
  AlertCircle,
  Sparkles,
} from "lucide-react";

const fadeIn = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.4 } },
};

const stagger = {
  visible: { transition: { staggerChildren: 0.1 } },
};

export default function Chamber() {
  const navigate = useNavigate();
  const currentPlan = useQuery(api.subscriptions.getCurrentPlan);
  const user = useQuery(api.users.currentUser);
  // ONBOARDING STATE — the trial only starts once both are true (owner's rule).
  const selectedProducts = useQuery(api.distributorProducts.selectedCount);
  const connectionStatus = useQuery(api.socialConnections.getConnectionStatus);
  const startTrial = useMutation(api.subscriptions.startTrial);
  const initiatePayment = useMutation(api.subscriptions.initiatePayment);
  const startStkPush = useAction(api.subscriptions.startStkPush);
  const checkStk = useAction(api.subscriptions.checkStkStatus);
  const myPayments = useQuery(api.subscriptions.getMyPayments);

  const [selectedPlan, setSelectedPlan] = useState<"basic" | "premium" | null>(
    null
  );
  const [phoneNumber, setPhoneNumber] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [paymentError, setPaymentError] = useState("");
  // A payment that has NOT been made yet. `initiatePayment` creates the record
  // and the M-Pesa prompt goes to the customer's phone — nothing is activated
  // until M-Pesa itself confirms through the provider webhook.
  const [paymentIntent, setPaymentIntent] = useState<{
    subscriptionId: string;
    amount: number;
    referenceCode: string;
  } | null>(null);
  // STK OUTCOME — a reactive read of the payment row. The moment the
  // M-Pesa webhook or the status sweep marks it completed/failed, the
  // payment card answers — success or a clear failure — with no refresh.
  const stkStatus = useQuery(
    api.subscriptions.getStkOutcome,
    paymentIntent
      ? { subscriptionId: paymentIntent.subscriptionId as any }
      : "skip"
  );
  const stkPaid = stkStatus?.status === "completed";
  const stkFailed =
    stkStatus?.status === "failed" || stkStatus?.status === "expired";
  // Approved while they sat on this screen. Saying "we are checking it
  // now" to someone whose plan is already live is its own small lie.
  // Derived (never stored): the payments list catching up OR the STK
  // outcome flipping to "completed" both light the success screen with no
  // post-render state sync.
  const paymentApproved =
    stkPaid ||
    Boolean(
      paymentIntent &&
        myPayments?.some(
          (m) =>
            m._id === paymentIntent.subscriptionId && m.status === "completed",
        ),
    );
  // Rows the user explicitly cancelled — never auto-resume them.
  const dismissedRef = useRef<Set<string>>(new Set());
  // The payment panel — scrolled into view the moment a plan is chosen.
  const paymentRef = useRef<HTMLDivElement>(null);
  // MEGAPAY STK PUSH: true once the prompt has been fired and we are waiting
  // for the customer's M-Pesa PIN + the provider's confirmation.
  const [stkWaiting, setStkWaiting] = useState(false);
  // A payment failed and the card is back at the M-Pesa NUMBER step. Kept
  // separate from `paymentIntent` so the "enter your number again" reason
  // stays visible while they retype — the failure is the reason for the
  // detour, not a fresh upgrade.
  const [retryingNumber, setRetryingNumber] = useState(false);
  const [stkMessage, setStkMessage] = useState("");
  const [isPushing, setIsPushing] = useState(false);

  // Auto-start trial for new users (REGISTERED only — guests see the free
  // plan and must create an account to get a trial). Same eligibility as the
  // dashboard hook (shouldAutoStartTrial), INCLUDING the onboarding rule: no
  // trial until products are chosen AND a social account is connected.
  useEffect(() => {
    if (
      currentPlan &&
      !!user &&
      !user?.isAnonymous &&
      !currentPlan.isTrialActive &&
      !currentPlan.isSubscriptionActive &&
      currentPlan.originalPlan === "free" &&
      !currentPlan.trialStartedAt &&
      selectedProducts !== undefined &&
      connectionStatus !== undefined &&
      shouldAutoStartTrial({
        isAnonymous: !!user.isAnonymous,
        accountCreatedAt: user._creationTime,
        hasChosenProducts: (selectedProducts ?? 0) > 0,
        hasConnectedSocial:
          connectionStatus.facebook === true ||
          connectionStatus.instagram === true ||
          connectionStatus.tiktok === true,
        isTrialActive: !!currentPlan.isTrialActive,
        isSubscriptionActive: !!currentPlan.isSubscriptionActive,
        trialStartedAt: currentPlan.trialStartedAt,
      })
    ) {
      fetch("https://api.ipify.org?format=json")
        .then((r) => r.json())
        .then((data) => {
          startTrial({
            ipAddress: data.ip || "unknown",
            userAgent: navigator.userAgent,
            deviceFingerprint:
              navigator.userAgent + "|" + screen.width + "x" + screen.height,
          });
        })
        .catch(() => {
          // IP lookup failed — "unknown" is a server-side sentinel that matches
          // nothing (it can never contribute risk or bans). Device signal still
          // travels so fraud scoring keeps working.
          startTrial({
            ipAddress: "unknown",
            userAgent: navigator.userAgent,
            deviceFingerprint:
              navigator.userAgent + "|" + screen.width + "x" + screen.height,
          });
        });
    }
  }, [
    currentPlan,
    user?.isAnonymous,
    selectedProducts,
    connectionStatus?.facebook,
    connectionStatus?.instagram,
    connectionStatus?.tiktok,
    startTrial,
  ]);

  // Resume: only resume a pending row if it is FRESH (created within the
  // last 10 minutes) — an older row is a leftover from an abandoned attempt
  // (often a different plan). Auto-resuming those hijacked plan selection:
  // the customer taps Premium and the section stays pinned to an old Basic
  // row. Canceling always gives a clean slate instead.
  useEffect(() => {
    if (paymentIntent || paymentApproved || !myPayments) return;
    const open = myPayments.find(
      (m) =>
        m.status === "pending" &&
        !dismissedRef.current.has(m._id) &&
        Date.now() - m.createdAt < 10 * 60 * 1000,
    );
    if (open) {
      setSelectedPlan(open.plan as "basic" | "premium");
      setPaymentIntent({
        subscriptionId: open._id,
        amount: open.amount,
        referenceCode: open.referenceCode ?? "",
      });
      setStkWaiting(true);
    }
  }, [myPayments, paymentIntent, paymentApproved]);


  // While the card waits, ASK MegaPay for the answer: first check after 6s,
  // then every 15s. The webhook usually confirms in seconds; when it misses,
  // these checks turn the spinner into paid/failed instead of a 2-hour wait.
  useEffect(() => {
    if (!paymentIntent || !stkWaiting || stkPaid || stkFailed) return;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      checkStk({ subscriptionId: paymentIntent.subscriptionId as any }).catch(() => {});
    };
    const first = setTimeout(tick, 6_000);
    const every = setInterval(tick, 15_000);
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(every);
    };
  }, [paymentIntent, stkWaiting, stkPaid, stkFailed, checkStk]);

  // Gentle nudge if the wait runs long: resend is safe — nothing is charged
  // until the customer enters their PIN and M-Pesa confirms.
  const [stkSlowHint, setStkSlowHint] = useState(false);
  const stkWaitingLive = stkWaiting && !stkPaid && !stkFailed;
  useEffect(() => {
    if (!stkWaitingLive) return;
    const id = setTimeout(() => setStkSlowHint(true), 3 * 60 * 1000);
    return () => clearTimeout(id);
  }, [stkWaitingLive]);

  // NOTE: no premium redirect here. Premium customers land on the Chamber's
  // "top plan" view (their plan, days left, dashboard button) — the old
  // redirect effect fired before that view rendered, so Premium users never
  // saw the Chamber at all and the page looked broken.

  const handleSelectPlan = (plan: "basic" | "premium") => {
    // Re-tapping the chosen card is the fastest way to restart the flow.
    setSelectedPlan((prev) => (prev === plan ? null : plan));
    setPaymentError("");
    setStkMessage("");
    // A fresh choice of plan is a fresh attempt: drop the retry detour, or
    // the "your last payment didn't go through" banner survives into an
    // upgrade that has nothing to do with the one that failed.
    setRetryingNumber(false);
    // The pay panel sits below the cards — bring it into view immediately
    // so "where do I pay" is never a question.
    setTimeout(
      () => paymentRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }),
      80,
    );
  };

  // START THE PAYMENT: create the row, then fire the M-Pesa prompt to the
  // phone they typed. One tap; the PIN entry happens on THEIR phone.
  const handleStartPayment = async () => {
    if (!selectedPlan || !phoneNumber.trim()) {
      setPaymentError("Please enter your Mpesa phone number");
      return;
    }

    const cleanNumber = phoneNumber.replace(/\s/g, "");
    if (!/^(\+?254|0)?[17]\d{8}$/.test(cleanNumber)) {
      setPaymentError("Please enter a valid Kenyan phone number");
      return;
    }

    setIsProcessing(true);
    setPaymentError("");

    try {
      let formattedPhone = cleanNumber;
      if (formattedPhone.startsWith("0")) {
        formattedPhone = "254" + formattedPhone.slice(1);
      }
      if (!formattedPhone.startsWith("+")) {
        formattedPhone = "+" + formattedPhone;
      }

      // Creates the payment row. The amount is decided by the server's price
      // table — the client only says WHICH plan.
      const result = await initiatePayment({
        plan: selectedPlan,
        phoneNumber: formattedPhone,
      });
      const intent = {
        subscriptionId: result.subscriptionId as string,
        amount: result.amount as number,
        referenceCode: (result.referenceCode as string) ?? "",
      };
      setPaymentIntent(intent);
      setStkWaiting(true);
      setStkSlowHint(false);
      setRetryingNumber(false);

      // Fire the STK push right away. A timeout is NOT an error here: the
      // prompt may already be on the phone, so failures flip the card into
      // waiting mode with a resend button instead of a dead end.
      try {
        const push = await startStkPush({
          subscriptionId: intent.subscriptionId as any,
        });
        if (push?.ok) {
          setStkMessage(push.message);
        } else {
          setPaymentError(push?.error ?? "Could not send the prompt — tap the button below to try again.");
        }
      } catch {
        setPaymentError("Could not send the prompt — tap the button below to try again.");
      }
    } catch (e: unknown) {
      setPaymentError(friendlyMessage(e));
    } finally {
      setIsProcessing(false);
    }
  };

  // MEGAPAY STK PUSH — (re)send the prompt to their phone. The backend
  // rate-limits to one prompt per 2 minutes and says so when blocked.
  const handleStkPush = async () => {
    if (!paymentIntent) return;
    setIsPushing(true);
    setPaymentError("");
    try {
      const result = await startStkPush({
        subscriptionId: paymentIntent.subscriptionId as any,
      });
      if (result?.ok) {
        setStkWaiting(true);
        setStkSlowHint(false);
        setStkMessage(result.message);
      } else {
        setPaymentError(result?.error ?? "Could not send the prompt. Try again in a moment.");
      }
    } catch {
      setPaymentError("Could not send the prompt. Try again in a moment.");
    } finally {
      setIsPushing(false);
    }
  };

  const handleCancelPayment = () => {
    if (paymentIntent) dismissedRef.current.add(paymentIntent.subscriptionId);
    setPaymentIntent(null);
    setStkWaiting(false);
    setStkMessage("");
    setPaymentError("");
    // Abandoning the flow abandons the retry reason with it — otherwise it
    // greets them again on the next unrelated upgrade attempt.
    setRetryingNumber(false);
  };

  // Leaving the retry detour: drop the failed attempt's context and start
  // clean, so the number field is never half-remembered from a dead payment.
  const handleCancelRetry = () => {
    setRetryingNumber(false);
    setPhoneNumber("");
    setPaymentError("");
  };

  // RETRY AFTER A FAILED PAYMENT — back to the M-Pesa NUMBER step, not a
  // silent re-push. The most common reason a prompt fails is that the number
  // typed has no funds, so retrying the SAME number would fail again. This
  // closes the failed row, returns to the phone input (prefilled with the
  // last number so the common case is one tap), and lets them type a
  // DIFFERENT one. handleStartPayment then opens a fresh payment row with
  // whatever number is in the field.
  const handleRetryPayment = () => {
    if (paymentIntent) dismissedRef.current.add(paymentIntent.subscriptionId);
    setPaymentIntent(null);
    setStkWaiting(false);
    setStkMessage("");
    setPaymentError("");
    setStkSlowHint(false);
    setIsPushing(false);
    setRetryingNumber(true);
  };

  if (!currentPlan) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
      </div>
    );
  }

  const isTrialActive = currentPlan.isTrialActive;
  const isSubscribed = currentPlan.isSubscriptionActive;
  const trialDaysLeft = currentPlan.trialDaysRemaining;
  const subDaysLeft = currentPlan.subscriptionDaysRemaining;
  const isBasicUser = isSubscribed && currentPlan.plan === "basic";
  // Owner-granted premium access rides premium features without a paid row —
  // they are at the top of the ladder exactly like paying Premium customers,
  // so they get the same "top plan" view (no upgrade card, nothing to pay).
  const isPremiumUser =
    (isSubscribed && currentPlan.plan === "premium") || currentPlan.innerCircleActive;

  // THE TOP OF THE LADDER: a Premium customer sees their plan, its expiry,
  // and the features they have — no upgrade card (there is nothing above),
  // no spinner pretending to load. Everything else sees the upgrade flow.
  if (isPremiumUser) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-background via-background to-amber-50/30">
        <div className="max-w-2xl mx-auto px-4 py-12">
          <motion.div
            variants={fadeIn}
            initial="hidden"
            animate="visible"
            className="glass-card rounded-3xl p-8 text-center border-2 border-amber-400/40 bg-gradient-to-b from-amber-500/10 to-transparent"
          >
            <div className="flex items-center justify-center gap-3 mb-6">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 shadow-xl shadow-amber-500/25">
                <Crown className="h-8 w-8 text-white" />
              </div>
              <div className="text-left">
                <h1 className="text-2xl font-bold text-foreground">
                  Premium + AI
                </h1>
                <p className="text-sm text-amber-600 font-semibold">
                  You are on the top plan 🎉
                </p>
              </div>
            </div>
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 mb-6">
              <p className="text-sm text-foreground">
                {currentPlan.innerCircleActive ? (
                  <>
                    <span className="font-bold">Premium access</span> · Granted by
                    Sumasales, always on
                  </>
                ) : (
                  <>
                    <span className="font-bold">Active</span> · renews in{" "}
                    <span className="font-bold text-amber-600">{subDaysLeft} days</span>
                  </>
                )}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Your AI posts 16 times a day — 8 videos + 5 photo posts plus a daily story on Facebook, Instagram and TikTok.
              </p>
            </div>
            <ul className="text-left space-y-2.5 mb-8">
              {[
                "8 AI videos daily — Facebook Reels, Instagram Reels and TikTok (16 posts a day with your 5 photos + 3 stories)",
                "Likes turned into customers — the AI chats every interested person",
                "AI answers in slang and Sheng, and confirms what it cannot answer",
                "Hot leads sent to your WhatsApp instantly, every 3 hours",
              ].map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <CheckCircle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                  <span className="text-sm text-foreground">{f}</span>
                </li>
              ))}
            </ul>
            <button
              onClick={() => navigate("/dashboard")}
              className="w-full py-3.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 text-white font-bold shadow-lg shadow-amber-500/25 hover:shadow-xl transition-all"
            >
              Go to your dashboard →
            </button>
            <p className="text-xs text-muted-foreground mt-4">
              Your plan renews automatically when you pay again — you never lose your streak.
            </p>
          </motion.div>
        </div>
        {/* BACKROOM (STK) — payment engine is live; Premium is the ceiling. */}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-background to-emerald-50/30">
      <div className="max-w-4xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="flex justify-end mb-2">
          {/* Theme toggle lives IN the app chrome now — the floating corner
              pair (WhatsApp + theme) is hidden on dashboard/chamber because
              it sat on top of the payment card's buttons. */}
          <ThemeToggle />
        </div>
        <motion.div
          variants={fadeIn}
          initial="hidden"
          animate="visible"
          className="text-center mb-8"
        >
          <div className="flex items-center justify-center gap-3 mb-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 shadow-xl shadow-emerald-500/25">
              <Crown className="h-7 w-7 text-white" />
            </div>
          </div>
          <h1 className="text-3xl font-bold text-foreground">
            Welcome to{" "}
            <span className="text-gradient">The Magic Chamber</span>
          </h1>
          <p className="text-muted-foreground mt-2 max-w-md mx-auto">
            {isBasicUser
              ? "You are on the Basic plan — 3 video reels a day at 9AM, 1PM and 7PM, each posted to Facebook AND Instagram, plus a daily story on each. Premium adds TikTok, 5 photo posts and likes turned into customers."
              : "This is where the magic happens! Choose a plan below and watch your BF Suma business grow with the help of AI."}
          </p>
        </motion.div>

        {/* Current Status */}
        <motion.div
          variants={fadeIn}
          initial="hidden"
          animate="visible"
          transition={{ delay: 0.1 }}
          className="mb-8"
        >
          {isTrialActive && (
            <div className="glass-card rounded-2xl p-5 border-emerald-300/50 bg-emerald-500/5">
              <div className="flex items-center gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-500/10">
                  <Clock className="h-6 w-6 text-emerald-600" />
                </div>
                <div className="flex-1">
                  <p className="text-sm font-bold text-foreground">
                    Free Trial Active
                  </p>
                  <p className="text-xs text-muted-foreground">
                    You have{" "}
                    <span className="text-emerald-600 font-bold">
                      {trialDaysLeft} days
                    </span>{" "}
                    left. Try all Basic plan features for free — and if you
                    already know, choose Basic or Premium below now and it
                    starts immediately (your trial days stop counting).
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-2xl font-extrabold text-emerald-600">
                    {trialDaysLeft}
                  </p>
                  <p className="text-[10px] text-muted-foreground">days left</p>
                </div>
              </div>
            </div>
          )}

          {isBasicUser && (
            <div className="glass-card rounded-2xl p-5 border-blue-300/50 bg-blue-500/5">
              <div className="flex items-center gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-500/10">
                  <Star className="h-6 w-6 text-blue-600" />
                </div>
                <div className="flex-1">
                  <p className="text-sm font-bold text-foreground">
                    Basic Plan Active
                  </p>
                  <p className="text-xs text-muted-foreground">
                    You have{" "}
                    <span className="text-blue-600 font-bold">
                      {subDaysLeft} days
                    </span>{" "}
                    left on Basic. Upgrade below to unlock AI videos, TikTok and likes turned into customers!
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-2xl font-extrabold text-blue-600">
                    {subDaysLeft}
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    days left
                  </p>
                </div>
              </div>
            </div>
          )}
        </motion.div>

        {/* Plan Cards */}
        <motion.div
          variants={stagger}
          initial="hidden"
          animate="visible"
          className={`gap-6 mb-8 ${isBasicUser ? "" : "grid md:grid-cols-2"}`}
        >
          {/* Basic Plan — shown to anyone who does NOT own a paid plan yet:
              free users AND everyone still on the trial. (Owner's rule: a
              trialing customer may upgrade to Basic OR Premium at any point
              BEFORE day 7 — the old `isFreeUser` check hid this card exactly
              while they were deciding.) Basic subscribers don't see it: they
              already own it. */}
          {!isSubscribed && (
            <motion.div variants={fadeIn}>
              <div
                className={`glass-card rounded-2xl p-6 h-full flex flex-col cursor-pointer transition-all duration-300 ${
                  selectedPlan === "basic"
                    ? "ring-2 ring-emerald-500 shadow-xl shadow-emerald-500/20"
                    : "hover:shadow-lg"
                }`}
                onClick={() => handleSelectPlan("basic")}
              >
                <div className="flex items-center gap-3 mb-4">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-blue-600 shadow-lg">
                    <Share2 className="h-6 w-6 text-white" />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-foreground">Basic</h3>
                    <p className="text-xs text-muted-foreground">Video Reels</p>
                  </div>
                </div>

                <div className="mb-6">
                  <div className="flex items-baseline gap-1">
                    <span className="text-4xl font-extrabold text-gradient">
                      999
                    </span>
                    <span className="text-sm text-muted-foreground">
                      KES/month
                    </span>
                  </div>
                </div>

                <ul className="space-y-3 mb-6 flex-1">
                  {[
                    "3 VIDEO REELS every day — 9AM, 1PM and 7PM, each posted to BOTH Facebook and Instagram (6 videos a day in total)",
                    "AI writes every post for you — captions, hashtags and product picks, no writing needed",
                    "Posts go out automatically on schedule, every single day",
                    "AI replies to every comment and message for you",
                    "Qualified leads sent to your WhatsApp 3 times a day — 6AM, 12PM and the 9PM end-of-day digest",
                    "Smart hashtags that find the right customers",
                    "See which posts are working and which are not",
                    "Track every customer who shows interest",
                    "Weekly WhatsApp report — every Monday you get a summary of how your business is doing",
                  ].map((feature, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <CheckCircle className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                      <span className="text-sm text-foreground">{feature}</span>
                    </li>
                  ))}
                </ul>

                <div className="rounded-xl border border-blue-500/30 bg-blue-500/5 p-3 mb-6">
                  <p className="text-xs text-blue-700">
                    <span className="font-bold">Basic is a full plan, not a demo:</span> your page stays
                    active morning, afternoon and evening, every lead still lands on your WhatsApp, and
                    the AI sells for you on autopilot. Premium simply adds video firepower on top.
                  </p>
                </div>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSelectPlan("basic");
                  }}
                  className={`mt-4 w-full py-3.5 rounded-xl font-bold text-base shadow-lg transition-all ${
                    selectedPlan === "basic"
                      ? "bg-white/60 text-foreground border border-emerald-300/50"
                      : "bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-emerald-500/25 hover:shadow-xl"
                  }`}
                >
                  {selectedPlan === "basic"
                    ? "✓ Basic chosen — pay below"
                    : "Choose Basic — Pay KES 999"}
                </button>
                <div className="text-xs text-muted-foreground text-center mt-3">
                  Pay monthly via Mpesa — cancel anytime
                </div>
              </div>
            </motion.div>
          )}

          {/* Premium Plan */}
          <motion.div variants={fadeIn}>
            <div
              className={`glass-card rounded-2xl p-6 h-full flex flex-col cursor-pointer transition-all duration-300 relative overflow-hidden ${
                selectedPlan === "premium"
                  ? "ring-2 ring-amber-500 shadow-xl shadow-amber-500/20"
                  : "hover:shadow-lg"
              } ${isBasicUser ? "max-w-lg mx-auto" : ""}`}
              onClick={() => handleSelectPlan("premium")}
            >
              {/* Premium Badge */}
              <div className="absolute top-0 right-0 bg-gradient-to-r from-amber-500 to-orange-600 text-white text-[10px] font-bold px-3 py-1 rounded-bl-xl">
                RECOMMENDED
              </div>

              <div className="flex items-center gap-3 mb-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 shadow-lg">
                  <Crown className="h-6 w-6 text-white" />
                </div>
                <div>
                  <h3 className="text-xl font-bold text-foreground">
                    Premium + AI
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    AI Video Salesperson
                  </p>
                </div>
              </div>

              <div className="mb-6">
                <div className="flex items-baseline gap-1">
                  <span className="text-4xl font-extrabold text-gradient">
                    2,999
                  </span>
                  <span className="text-sm text-muted-foreground">
                    KES/month
                  </span>
                </div>
              </div>

              <ul className="space-y-3 mb-6 flex-1">
                {[
                  isBasicUser ? "Everything in Basic, plus:" : "Everything in Basic, plus:",
                  "8 AI videos + 5 photo posts + 3 stories every day = 16 posts a day — Basic posts 3 reels each platform + 2 stories",
                  "Videos run as Facebook Reels, Instagram Reels and TikTok — TikTok and daily stories are Premium only",
                  "Prime-time schedule: Reels at 2PM and 7PM, TikTok at 9AM, 1PM and 4PM, stories every evening",
                  "AI character that speaks like a real person — customers feel they are talking to a real trainer",
                  "AI understands what customers are really asking — even when they write in slang or Sheng",
                  "AI detects when a customer is ready to buy and sends you their details immediately",
                  "LIKES TURNED INTO CUSTOMERS — everyone who likes your posts gets a personal message with your WhatsApp and online store links, and the AI chats them until they buy (on Basic, likes stay likes)",
                  "Your online store unlocked — captions carry your store links (Basic captions can't)",
                  "The AI never guesses — anything it can't answer, it confirms and the hot lead is sent to your WhatsApp instantly",
                  "AI follows up with customers who showed interest but did not buy yet",
                  "AI learns what works best for YOUR business and gets better every week",
                  "AI Product Recommender unlocked — turns any customer's message into the right BF Suma products, dosages and safety notes",
                  "UPLOAD YOUR OWN VIDEOS — your face, your voice — posted only on YOUR accounts, ownership-verified before every single post",
                  "First in line for every new SumaSales feature",
                ].map((feature, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <CheckCircle
                      className={`h-4 w-4 mt-0.5 shrink-0 ${
                        i === 0
                          ? "text-amber-600"
                          : "text-emerald-600"
                      }`}
                    />
                    <span
                      className={`text-sm ${
                        i === 0 ? "text-amber-700 font-medium" : "text-foreground"
                      }`}
                    >
                      {feature}
                    </span>
                  </li>
                ))}
              </ul>

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleSelectPlan("premium");
                }}
                className={`mt-4 w-full py-3.5 rounded-xl font-bold text-base shadow-lg transition-all ${
                  selectedPlan === "premium"
                    ? "bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-emerald-500/25"
                    : "bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-amber-500/25 hover:shadow-xl"
                }`}
              >
                {selectedPlan === "premium"
                  ? "✓ Premium chosen — pay below"
                  : isBasicUser
                    ? "Upgrade now — KES 2,999"
                    : "Choose Premium — Pay KES 2,999"}
              </button>
              <div className="text-xs text-muted-foreground text-center mt-3">
                Pay monthly via Mpesa — cancel anytime
              </div>
            </div>
          </motion.div>
        </motion.div>

        {/* Payment Section */}
        <AnimatePresence>
          {selectedPlan && (
            <motion.div
              ref={paymentRef}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="glass-card rounded-2xl p-6 mb-8 border-2 border-emerald-500/30"
            >
              <h3 className="text-lg font-bold text-foreground mb-1">
                {selectedPlan === "premium" ? "Upgrade to Premium + AI" : "Pay for Basic"}
              </h3>
              <p className="text-xs text-muted-foreground mb-4">
                {selectedPlan === "premium"
                  ? "Your Basic days carry over — renewals stack on your current expiry."
                  : "Your phone will ring with an M-Pesa prompt — enter your PIN."}
              </p>

              {paymentApproved ? (
                <div className="text-center py-8">
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-green-600 shadow-xl mx-auto mb-4">
                    <CheckCircle className="h-8 w-8 text-white" />
                  </div>
                  <p className="text-lg font-bold text-foreground">
                    Payment confirmed — your {selectedPlan === "premium" ? "Premium + AI" : "Basic"} plan is live
                  </p>
                  <p className="text-sm text-muted-foreground mt-2">
                    Everything you paid for is unlocked — go post.
                  </p>
                  {stkStatus?.receiptNumber && (
                    <p className="text-xs text-emerald-700 mt-1">
                      M-Pesa receipt {stkStatus.receiptNumber}
                    </p>
                  )}
                  <button
                    onClick={() => navigate("/dashboard")}
                    className="mt-6 w-full py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold shadow-lg shadow-emerald-500/25 hover:shadow-xl transition-all"
                  >
                    Back to dashboard
                  </button>
                </div>
              ) : paymentIntent ? (
                <div className="space-y-4">
                  {/* WHAT YOU ARE PAYING FOR — the plan, the price, no guessing. */}
                  <div className="rounded-xl border-2 border-amber-500/40 bg-amber-500/5 p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        {selectedPlan === "premium" ? (
                          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 shadow">
                            <Crown className="h-5 w-5 text-white" />
                          </div>
                        ) : (
                          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-blue-600 shadow">
                            <Sparkles className="h-5 w-5 text-white" />
                          </div>
                        )}
                        <div>
                          <p className="font-bold text-foreground">
                            {selectedPlan === "premium" ? "Premium + AI" : "Basic"} Plan
                          </p>
                          <p className="text-xs text-muted-foreground">
                            30 days • {selectedPlan === "premium" ? "16 posts a day — 8 AI videos + 5 photo posts + 3 daily stories" : "3 video reels daily on each of Facebook and Instagram + 2 stories"}
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-xl font-extrabold text-gradient">
                          KES {paymentIntent.amount?.toLocaleString()}
                        </p>
                        <p className="text-[10px] text-muted-foreground">one payment</p>
                      </div>
                    </div>
                  </div>

                  {/* THE ANSWER — three states, never a silent wait: the prompt
                      is on the phone, the payment WENT THROUGH, or it did NOT. */}
                  {stkWaiting ? (
                    stkPaid ? (
                      <div className="rounded-xl border-2 border-emerald-500/60 bg-emerald-500/10 p-5 text-center">
                        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500">
                          <CheckCircle className="h-7 w-7 text-white" />
                        </div>
                        <p className="font-bold text-foreground">✅ Payment received!</p>
                        <p className="text-sm text-muted-foreground mt-1">
                          KES {paymentIntent.amount?.toLocaleString()} confirmed
                          {stkStatus?.receiptNumber ? ` — M-Pesa receipt ${stkStatus.receiptNumber}` : ""}. Your{" "}
                          {selectedPlan === "premium" ? "Premium + AI" : "Basic"} plan is active — posts, replies and reports run on
                          schedule from now on.
                        </p>
                      </div>
                    ) : stkFailed ? (
                      <div className="rounded-xl border-2 border-red-500/40 bg-red-500/5 p-5 text-center">
                        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-red-500/15">
                          <AlertCircle className="h-7 w-7 text-red-600" />
                        </div>
                        <p className="font-bold text-foreground">The M-Pesa payment didn't go through</p>
                        <p className="text-sm text-muted-foreground mt-1">
                          {friendlyStkFailure(stkStatus?.rejectionReason)} Tap below to try again with a fresh prompt.
                        </p>
                      </div>
                    ) : (
                      <div className="rounded-xl border-2 border-emerald-500/40 bg-emerald-500/5 p-5 text-center">
                        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15">
                          <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
                        </div>
                        <p className="font-bold text-foreground">Check your phone 📲</p>
                        <p className="text-sm text-muted-foreground mt-1">
                          {stkMessage || "Enter your M-Pesa PIN to complete the payment."} Your
                          {selectedPlan === "premium" ? " Premium + AI" : " Basic"} plan (KES {paymentIntent.amount?.toLocaleString()})
                          activates automatically the moment M-Pesa confirms — usually within seconds.
                        </p>
                        {stkSlowHint && (
                          <p className="text-xs text-muted-foreground mt-2">
                            Still nothing on your phone? Tap Resend below — no money has left your account yet.
                          </p>
                        )}
                      </div>
                    )
                  ) : null}

                  {paymentError && (
                    <div className="flex items-center gap-2 text-red-600 text-sm">
                      <AlertCircle className="h-4 w-4" />
                      {paymentError}
                    </div>
                  )}

                  {stkPaid ? (
                    <button
                      onClick={handleCancelPayment}
                      className="w-full py-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold text-lg shadow-lg shadow-emerald-500/25 hover:shadow-xl transition-all flex items-center justify-center gap-2"
                    >
                      Done — back to my plans
                    </button>
                  ) : stkFailed ? (
                    <button
                      onClick={handleRetryPayment}
                      disabled={isPushing}
                      className="w-full py-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold text-lg shadow-lg shadow-emerald-500/25 hover:shadow-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                    >
                      <>📲 Try again — enter your M-Pesa number</>
                    </button>
                  ) : (
                    <button
                      onClick={handleStkPush}
                      disabled={isPushing}
                      className="w-full py-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold text-lg shadow-lg shadow-emerald-500/25 hover:shadow-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                    >
                      {isPushing ? (
                        <>
                          <Loader2 className="h-5 w-5 animate-spin" />
                          Sending prompt to your phone...
                        </>
                      ) : (
                        <>📲 {stkWaiting ? "Resend the M-Pesa prompt" : "Send the M-Pesa prompt"}</>
                      )}
                    </button>
                  )}

                  <p className="text-xs text-muted-foreground text-center">
                    Secured by M-Pesa — the money goes directly to the official SumaSales Till and your plan activates
                    automatically. We never see or store your PIN.
                  </p>

                  <button
                    onClick={handleCancelPayment}
                    className="w-full text-xs text-muted-foreground hover:text-foreground"
                  >
                    Cancel and start over
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* WHAT YOU ARE PAYING FOR — before any money moves. */}
                  <div className="rounded-xl border-2 border-amber-500/40 bg-amber-500/5 p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        {selectedPlan === "premium" ? (
                          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 shadow">
                            <Crown className="h-5 w-5 text-white" />
                          </div>
                        ) : (
                          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-blue-600 shadow">
                            <Sparkles className="h-5 w-5 text-white" />
                          </div>
                        )}
                        <div>
                          <p className="font-bold text-foreground">
                            {selectedPlan === "premium" ? "Premium + AI" : "Basic"} Plan
                          </p>
                          <p className="text-xs text-muted-foreground">
                            30 days • {selectedPlan === "premium" ? "16 posts a day — 8 AI videos + 5 photo posts + 3 daily stories" : "3 video reels daily on each of Facebook and Instagram + 2 stories"}
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-xl font-extrabold text-gradient">
                          KES {selectedPlan === "premium" ? "2,999" : "999"}
                        </p>
                        <p className="text-[10px] text-muted-foreground">one payment</p>
                      </div>
                    </div>
                  </div>

                  {retryingNumber && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
                      <AlertCircle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                      <p className="text-xs text-amber-800 dark:text-amber-200">
                        Your last payment didn&apos;t go through. Enter your M-Pesa
                        number again — if that number didn&apos;t have enough
                        funds, use a different one.
                      </p>
                    </div>
                  )}

                  <div>
                    <label className="text-sm font-medium text-foreground block mb-2">
                      Mpesa Phone Number
                    </label>
                    <input
                      type="tel"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="0712 345 678"
                      autoFocus={retryingNumber}
                      className="w-full glass-input rounded-xl px-4 py-3 text-foreground placeholder:text-muted-foreground/50"
                    />
                    <p className="text-xs text-muted-foreground mt-2">
                      {retryingNumber
                        ? "Tap the button below to send a fresh M-Pesa prompt to this number."
                        : "Your phone will ring with an M-Pesa prompt — enter your PIN and the plan activates by itself."}
                    </p>
                  </div>

                  {paymentError && (
                    <div className="flex items-center gap-2 text-red-600 text-sm">
                      <AlertCircle className="h-4 w-4" />
                      {paymentError}
                    </div>
                  )}

                  <button
                    onClick={handleStartPayment}
                    disabled={isProcessing || !phoneNumber.trim()}
                    className="w-full py-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold text-lg shadow-lg shadow-emerald-500/25 hover:shadow-xl hover:shadow-emerald-500/30 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {isProcessing ? (
                      <>
                        <Loader2 className="h-5 w-5 animate-spin" />
                        Sending the prompt...
                      </>
                    ) : (
                      <>
                        Pay KES {selectedPlan === "premium" ? "2,999" : "999"} — enter M-Pesa PIN
                        <ArrowRight className="h-5 w-5" />
                      </>
                    )}
                  </button>

                  <p className="text-xs text-muted-foreground text-center">
                    Paid by M-Pesa • Your {selectedPlan === "premium" ? "Premium + AI" : "Basic"} plan starts
                    the moment M-Pesa confirms
                  </p>

                  {retryingNumber && (
                    <button
                      onClick={handleCancelRetry}
                      className="w-full text-xs text-muted-foreground hover:text-foreground"
                    >
                      Cancel and start over
                    </button>
                  )}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Features Comparison */}
        <motion.div
          variants={fadeIn}
          initial="hidden"
          animate="visible"
          transition={{ delay: 0.3 }}
          className="glass-card rounded-2xl p-6 mb-8"
        >
          <h3 className="text-lg font-bold text-foreground mb-4">
            Compare Plans — See What You Get
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/20">
                  <th className="text-left py-3 px-4 text-muted-foreground font-medium">
                    What You Get
                  </th>
                  <th className="text-center py-3 px-4 text-muted-foreground font-medium">
                    Free
                  </th>
                  <th className="text-center py-3 px-4 text-muted-foreground font-medium">
                    Basic
                  </th>
                  <th className="text-center py-3 px-4 text-muted-foreground font-medium">
                    Premium + AI
                  </th>
                </tr>
              </thead>
              <tbody>
                {[
                  { feature: "Posts Per Day", free: "1 photo", basic: "8 — 3 video reels × FB + IG + 2 stories", premium: "16 — 8 videos + 5 photo posts + 3 stories" },
                  { feature: "Type of Posts", free: "Photos only", basic: "Video reels", premium: "AI videos, photos + stories" },
                  { feature: "AI Video Salesperson", free: "—", basic: "—", premium: "✓ 8 videos a day" },
                  { feature: "Facebook + Instagram", free: "Facebook only", basic: "✓ Both, every slot", premium: "✓ Both, every slot" },
                  { feature: "TikTok", free: "—", basic: "—", premium: "✓ 3 videos + 1 daily story" },
                  { feature: "Daily Stories", free: "—", basic: "✓ 2 a day — FB + IG", premium: "✓ 3 a day — IG + FB + TikTok" },
                  { feature: "Posting Times", free: "9AM", basic: "9AM, 1PM, 7PM", premium: "9AM to 7PM, prime-time Reels" },
                  { feature: "Auto-Reply to Comments", free: "—", basic: "✓", premium: "✓" },
                  { feature: "Qualified Leads to WhatsApp", free: "—", basic: "3× a day (6AM, 12PM, 9PM)", premium: "Every 3 hours + 9PM closing" },
                  { feature: "Likes Turned Into Customers", free: "—", basic: "—", premium: "✓ AI chats every liker" },
                  { feature: "Online Store + Links in Captions", free: "—", basic: "—", premium: "✓" },
                  // OWNER'S RULE: Ad Manager is on EVERY paid plan — showing it
                  // as premium-only would be an upsell lie at the worst moment.
                  { feature: "Ad Campaign Manager", free: "—", basic: "✓", premium: "✓" },
                  { feature: "Upload Your Own Videos", free: "—", basic: "—", premium: "✓ Your face, your voice — private to your account" },
                  { feature: "Smart Analytics", free: "—", basic: "✓", premium: "✓" },
                  { feature: "Weekly WhatsApp Report", free: "—", basic: "✓", premium: "✓" },
                ].map((row, i) => (
                  <tr key={i} className="border-b border-white/10">
                    <td className="py-3 px-4 text-foreground font-medium">
                      {row.feature}
                    </td>
                    <td className="py-3 px-4 text-center text-muted-foreground">
                      {row.free}
                    </td>
                    <td className="py-3 px-4 text-center text-foreground">
                      {row.basic}
                    </td>
                    <td className="py-3 px-4 text-center text-amber-600 font-medium">
                      {row.premium}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </motion.div>

        {/* Back to Dashboard */}
        <div className="text-center">
          <button
            onClick={() => navigate("/dashboard")}
            className="text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            ← Back to Dashboard
          </button>
        </div>
      </div>
    </div>
  );
}
