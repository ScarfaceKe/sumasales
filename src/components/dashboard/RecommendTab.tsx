import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useQuery, useAction, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Send, Loader2, Sparkles, Crown, Zap, AlertTriangle, Clock, ArrowUp } from "lucide-react";
import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { describeError } from "@/lib/friendlyErrors";
import { fadeIn } from "./types";
import { useFeatureAccess } from "@/components/FeatureGate";

function LoadingSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-8 bg-white/20 rounded-xl w-1/3" />
      <div className="glass-card rounded-2xl p-4 h-20" />
      <div className="glass-card rounded-2xl h-96" />
    </div>
  );
}

function getMidnightCountdown(): string {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const diff = midnight.getTime() - now.getTime();
  const hours = Math.floor(diff / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  return `${hours}h ${minutes}m`;
}

export default function RecommendTab() {
  const products = useQuery(api.products.list);
  const recommendAction = useAction(api.ai.recommendProduct);
  const usage = useQuery(api.aiUsage.getTodayUsage);
  const incrementUsage = useMutation(api.aiUsage.incrementUsage);
  const [message, setMessage] = useState("");
  const [history, setHistory] = useState<{ role: "user" | "ai"; content: string }[]>([]);
  const [isThinking, setIsThinking] = useState(false);
  const [whatsappLink] = useState("https://wa.me/");
  const [currentDay, setCurrentDay] = useState(() => new Date().toDateString());
  const chatEndRef = useRef<HTMLDivElement>(null);

  const { isBusinessMode } = useFeatureAccess();

  // Midnight reset: clear chat history when the day changes
  useEffect(() => {
    const interval = setInterval(() => {
      const today = new Date().toDateString();
      if (today !== currentDay) {
        setHistory([]);
        setCurrentDay(today);
      }
    }, 60000); // Check every minute
    return () => clearInterval(interval);
  }, [currentDay]);

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [history]);

  const plan = usage?.plan || "free";
  const isFree = plan === "free";
  const isBasic = plan === "basic";
  const isPremium = plan === "premium";

  // In dev mode (business mode OFF), all features are accessible regardless of plan
  const isGated = isBusinessMode && isFree;

  const messagesRemaining = useMemo(() => {
    if (!usage) return 0;
    if (usage.limit === Infinity) return Infinity;
    return usage.limit - usage.count;
  }, [usage]);

  const isAtLimit = isBasic && usage && usage.limit !== Infinity && usage.count >= usage.limit;
  const isLow = isBasic && messagesRemaining !== Infinity && messagesRemaining > 0 && messagesRemaining <= 5;
  const midnightCountdown = useMemo(() => getMidnightCountdown(), []);

  const handleSend = useCallback(async () => {
    if (!message.trim() || !products || isAtLimit) return;

    // Free user gets an error message only in business mode
    if (isGated) {
      setHistory((prev) => [...prev, {
        role: "ai",
        content: "🔒 The Product Recommender is a premium feature. Upgrade to Basic or Premium to get AI-powered product recommendations for your customers. Upgrade now from your dashboard!"
      }]);
      setMessage("");
      return;
    }

    const msg = message.trim();
    setMessage("");
    setHistory((prev) => [...prev, { role: "user", content: msg }]);
    setIsThinking(true);
    try {
      // Client-side 45s timeout to prevent infinite spinner
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Response timed out. Please try again.")), 45000)
      );
      const reply = await Promise.race([
        recommendAction({
          customerMessage: msg,
          whatsappLink,
          products: products.map((p) => ({
            name: p.name,
            category: p.category,
            description: p.description,
            benefits: p.benefits,
            usage: p.usage,
            keyIngredients: p.keyIngredients,
            price: p.price,
            faqs: p.frequentlyAskedQuestions,
            dosage: p.dosage,
            childDosage: p.childDosage,
            supplementForm: p.supplementForm,
            whenToUse: p.whenToUse,
            howToTake: p.howToTake,
            isPregnancySafe: p.isPregnancySafe,
            pregnancyNotes: p.pregnancyNotes,
            isChildSafe: p.isChildSafe,
            childAgeRange: p.childAgeRange,
            contraindications: p.contraindications,
          })),
        }),
        timeoutPromise,
      ]);
      setHistory((prev) => [...prev, { role: "ai", content: reply }]);
      await incrementUsage();
    } catch (err: unknown) {
      const errMsg = describeError(err).message;
      let display: string;
      if (errMsg.includes("not configured")) {
        display = "AI is not set up yet. Please ask your admin to add the Google API key in the environment settings.";
      } else {
        // describeError already strips framework noise (request IDs, status
        // codes) — show the calm sentence only, with no "Error:" prefix.
        display = errMsg || "Something didn't go through just now. Please try again.";
      }
      setHistory((prev) => [...prev, { role: "ai", content: display }]);
    } finally {
      setIsThinking(false);
    }
  }, [message, products, whatsappLink, recommendAction, incrementUsage, isAtLimit, isGated]);

  if (!products) return <LoadingSkeleton />;

  return (
    <motion.div variants={fadeIn} initial="hidden" animate="visible" className="flex flex-col h-full gap-6">
      {/* Header with plan badge and live counter */}
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-2xl font-bold text-foreground">Product Recommender</h2>
          <p className="text-sm text-muted-foreground mt-1">Describe a customer need and the AI recommends the best BF Suma product.</p>
        </div>

        {/* Live message counter */}
        {usage && !isFree && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className={`glass-card rounded-xl px-4 py-2.5 flex items-center gap-3 ${
              isAtLimit ? "border-red-400/60 bg-red-500/10" :
              isLow ? "border-amber-400/60 bg-amber-500/10" : ""
            }`}
          >
            {isPremium ? (
              <Crown className="h-5 w-5 text-amber-500" />
            ) : (
              <Zap className={`h-5 w-5 ${isLow || isAtLimit ? "text-red-400" : "text-emerald-500"}`} />
            )}
            <div className="flex flex-col">
              <span className={`text-sm font-bold ${
                isAtLimit ? "text-red-400" :
                isLow ? "text-amber-400" : "text-foreground"
              }`}>
                {isPremium ? (
                  "Unlimited messages"
                ) : isAtLimit ? (
                  "0 messages left"
                ) : (
                  <span className="flex items-center gap-1.5">
                    <span className={`text-lg font-extrabold ${isLow ? "text-red-400" : "text-emerald-400"}`}>
                      {messagesRemaining}
                    </span>
                    <span className="text-muted-foreground text-xs font-normal">/ {usage.limit} left today</span>
                  </span>
                )}
              </span>
              {isBasic && !isAtLimit && (
                <span className="text-[10px] text-muted-foreground flex items-center gap-1 mt-0.5">
                  <Clock className="h-3 w-3" />
                  Renews in {midnightCountdown}
                </span>
              )}
            </div>
          </motion.div>
        )}
      </div>

      {/* Low messages warning */}
      <AnimatePresence>
        {isLow && !isAtLimit && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="glass-card rounded-xl p-3 border border-amber-400/40 bg-amber-500/10 flex items-center gap-3"
          >
            <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0" />
            <div>
              <p className="text-sm font-medium text-amber-400">Running low on messages!</p>
              <p className="text-xs text-muted-foreground">Only {messagesRemaining} messages left today. Upgrade to Premium for unlimited AI recommendations.</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Limit reached message */}
      <AnimatePresence>
        {isAtLimit && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="glass-card rounded-xl p-5 border border-red-400/40 bg-red-500/10 text-center"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-500/20 mx-auto mb-3">
              <Clock className="h-6 w-6 text-red-400" />
            </div>
            <p className="text-lg font-bold text-red-400">Daily limit reached</p>
            <p className="text-sm text-muted-foreground mt-1 mb-4">
              You've used all {usage?.limit} messages for today. Your limit resets at midnight.
            </p>
            <p className="text-xs text-muted-foreground mb-4 flex items-center justify-center gap-1.5">
              <Clock className="h-3.5 w-3.5" />
              Resets in {midnightCountdown}
            </p>
            <Button
              onClick={() => window.location.href = "/chamber"}
              className="bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-lg shadow-amber-500/25 px-6"
            >
              <ArrowUp className="h-4 w-4 mr-2" />
              Upgrade to Premium — Unlimited
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Chat area */}
      <div className="glass-card rounded-2xl flex flex-col flex-1 min-h-0">
        <div className="flex-1 overflow-y-auto p-3 sm:p-6 space-y-4">
          {history.length === 0 && (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 shadow-xl shadow-emerald-500/25 mb-4">
                <Sparkles className="h-8 w-8 text-white" />
              </div>
              <p className="text-lg font-bold text-foreground">AI Product Recommender</p>
              <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                {isGated
                  ? "This feature is available for Basic and Premium plan users. Upgrade to get AI-powered product recommendations!"
                  : "Describe what a customer needs and the AI recommends the best product."
                }
              </p>
              {!isGated && (
                <div className="flex flex-wrap gap-2 mt-4 justify-center max-w-sm sm:max-w-md">
                  {["I have joint pain, what do you recommend?", "Looking for something for energy and focus", "My skin has been dull lately", "I have eye problems", "I need immune support for my family"].map((s, i) => (
                    <button key={i} onClick={() => setMessage(s)} className="text-[11px] sm:text-xs px-2.5 sm:px-3 py-1.5 rounded-full glass-card text-muted-foreground hover:text-foreground hover:bg-white/60 transition-all">{s}</button>
                  ))}
                </div>
              )}
              {isGated && (
                <Button
                  onClick={() => window.location.href = "/chamber"}
                  className="mt-4 bg-gradient-to-r from-emerald-500 to-teal-600 text-white"
                >
                  <ArrowUp className="h-4 w-4 mr-2" />
                  Upgrade Now
                </Button>
              )}
            </div>
          )}
          {history.map((msg, i) => (
            <motion.div key={i} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] sm:max-w-[80%] rounded-2xl px-3 sm:px-4 py-2.5 sm:py-3 text-[13px] sm:text-sm leading-relaxed whitespace-pre-wrap ${msg.role === "user" ? "bg-gradient-to-r from-emerald-500 to-teal-600 text-white" : "glass-card text-foreground"}`}>
                {msg.role === "ai" ? msg.content.replace(/\*\*/g, "").replace(/\*(?!\s)/g, "") : msg.content}
              </div>
            </motion.div>
          ))}
          {isThinking && (
            <div className="flex justify-start">
              <div className="glass-card rounded-2xl px-4 py-3 text-sm text-muted-foreground flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Analyzing needs...
              </div>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Input area */}
        <div className="p-4 border-t border-white/20">
          {isAtLimit ? (
            <div className="text-center py-2">
              <p className="text-sm text-red-400 font-medium">No messages remaining today</p>
              <p className="text-xs text-muted-foreground mt-1">Resets at midnight or upgrade to Premium for unlimited</p>
            </div>
          ) : (
            <div className="flex gap-2">
              <Input
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={isGated ? "Upgrade..." : "Describe the customer need..."}
                className="glass-input rounded-xl h-10 sm:h-11 flex-1 text-sm"
                onKeyDown={(e) => e.key === "Enter" && !isThinking && handleSend()}
                disabled={isGated}
              />
              <Button
                onClick={handleSend}
                disabled={!message.trim() || isThinking || isGated}
                className="rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-500/25 px-4"
              >
                <Send className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
