import { motion, AnimatePresence } from "framer-motion";
import {
  Bot,
  MessageCircle,
  Share2,
  Zap,
  ArrowRight,
  Facebook,
  Instagram,
  TrendingUp,
  Shield,
  CheckCircle,
  ShoppingBag,
  Sparkles,
  ArrowUpRight,
  Menu,
  Play,
  X,
} from "lucide-react";
import { useNavigate } from "react-router";
import { useStableQuery } from "@/hooks/useStableQuery";
import { api } from "../convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { useState } from "react";
import { Plus } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { whatsappSupportLink } from "@/components/GlobalWidgets";

const fadeUp = {
  hidden: { opacity: 0, y: 30 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: {
      delay: i * 0.1,
      duration: 0.6,
      ease: [0.22, 1, 0.36, 1] as [number, number, number, number],
    },
  }),
};

const features = [
  {
    icon: Share2,
    title: "Automated Social Posting",
    description:
      "Schedule and publish product posts, testimonials, and promotions across Facebook, Instagram, and TikTok. Every caption and hashtag is AI-optimized for maximum engagement.",
  },
  {
    icon: MessageCircle,
    title: "Intelligent Auto-Reply",
    description:
      "Respond instantly to every comment and direct message with brand-safe, AI-generated replies. Each response directs customers to WhatsApp for personal consultations and order completion.",
  },
  {
    icon: Bot,
    title: "AI Product Knowledge",
    description:
      "Trained on every BF Suma supplement. The assistant knows benefits, usage guidelines, ingredient details, and frequently asked questions — and communicates with the confidence of a seasoned trainer.",
  },
  {
    icon: TrendingUp,
    title: "Performance Dashboard",
    description:
      "See how your posts are performing in real time — views, engagement, and which products get the most attention — and refine your strategy with data.",
  },
  {
    icon: MessageCircle,
    title: "Built Around WhatsApp",
    description:
      "Every automated interaction includes a clear call-to-action that moves the conversation to WhatsApp — where deals close and customer relationships are built.",
  },
  {
    icon: Zap,
    title: "AI Content Engine",
    description:
      "Generate engaging captions, promotional copy, and platform-specific content in seconds. Choose a product, pick a tone, and let the assistant handle the rest.",
  },
];

const steps = [
  {
    number: "01",
    title: "Create Your Account",
    description:
      "Sign up in seconds with your email address. Your personalized workspace is ready the moment you log in.",
  },
  {
    number: "02",
    title: "Connect Your Platforms",
    description:
      "Link your Facebook, Instagram, and TikTok accounts. Configure your auto-reply templates and WhatsApp link.",
  },
  {
    number: "03",
    title: "Let the AI Work for You",
    description:
      "The assistant creates posts, responds to customers, and follows up with every interested buyer — while you focus on closing sales over WhatsApp.",
  },
];

// NO FAKE TESTIMONIALS — the owner's law. The old block carried invented
// quotes from made-up distributor personas that never existed. The section
// below renders the REAL Growth Meter aggregate from appRatings (live
// query), or an honest "ratings are coming soon" state. Nothing here is
// seeded, and the noFakeReviews tests fail the build if fabricated quotes
// ever return.

const stats = [
  { value: "30+", label: "Products Trained" },
  { value: "24/7", label: "Automated Engagement" },
  { value: "KES 999", label: "Basic Plan / Month" },
];

const faqs = [
  {
    q: "What exactly does the AI Assistant do?",      a: "It creates and schedules social media posts for your BF Suma products, replies to customer comments and messages automatically, and brings every interested buyer straight to your WhatsApp to close the sale. It runs 24/7, even while you sleep.",
  },
  {
    q: "Do I need any technical skills to use it?",
    a: "None at all. If you can use WhatsApp, you can use the assistant. Connect your Facebook, Instagram, or TikTok once, pick a product, and the AI handles the content and replies from there.",
  },
  {
    q: "Which platforms can it post to?",
    a: "Facebook, Instagram, and TikTok. Every post is tailored to the platform's style — short and punchy for TikTok, image-led for Instagram, community-focused for Facebook.",
  },
  {
    q: "Is the AI safe to talk about health products?",
    a: "Yes — the assistant is trained exclusively on BF Suma's official product information and follows strict compliance rules: positive, benefit-focused language with no medical claims. Every reply stays on-brand and protects the company's reputation (and yours).",
  },
  {
    q: "How much does it cost?",
    a: "You can start with a 7-day free trial — no card required. After that, the Basic plan is KES 999/month, with a Premium tier for distributors who want the full automation suite. Cancel anytime.",
  },
  {
    q: "Will my customers know the replies are automated?",
    a: "The replies are warm, natural, and written in your brand voice. Most customers simply notice you respond fast. And when a conversation is ready to close, it moves to WhatsApp where you handle it personally.",
  },
];

export default function Landing() {
  const navigate = useNavigate();
  const { data: products } = useStableQuery(api.products.list);
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  // THE LIVE PLAN LADDER (owner's rule) — the page adapts to whoever is
  // looking, in real time, the moment their state changes:
  //   signed out             → "Sign In" + "Start Free Trial"
  //   free (trial used, unpaid) → upgrade to Basic AND Premium
  //   basic (paid OR on trial)  → upgrade to Premium only
  //   premium                   → no upgrade talk at all, just Dashboard
  const { data: currentPlan } = useStableQuery(api.subscriptions.getCurrentPlan);
  const plan = isAuthenticated ? currentPlan?.plan : undefined;
  const isPremiumPlan = plan === "premium" || !!currentPlan?.innerCircleActive;
  const upgradeButtons: { label: string; short: string }[] =
    !isAuthenticated || plan === undefined || isPremiumPlan
      ? []
      : plan === "basic"
        ? [{ label: "Upgrade to Premium", short: "Go Premium" }]
        : plan === "free"
          ? [
              { label: "Get Basic — KES 999", short: "Upgrade" },
              { label: "Go Premium", short: "Go Premium" },
            ]
          : [];
  // THE LIVE METER: the real Growth Meter aggregate from the appRatings
  // table. Renders "coming soon" honesty when empty — never seeded numbers.
  const { data: ratingSummary } = useStableQuery(api.appRatings.getPublicSummary);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  return (
    <div className="min-h-screen overflow-hidden gradient-mesh">
      {/* Navigation */}
      <nav className="fixed top-0 left-0 right-0 z-50">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-4">
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="glass-strong rounded-2xl px-5 sm:px-6 py-3 sm:py-3.5 flex items-center justify-between"
          >
            <div className="flex items-center gap-3">
              <BrandMark size="md" />
              <span className="text-base sm:text-lg font-bold tracking-tight text-foreground">
                Sumasales <span className="text-gradient font-semibold">AI Assistant</span>
              </span>
            </div>
            {/* Desktop nav */}
            <div className="hidden sm:flex items-center gap-3">
              <button
                onClick={() => document.getElementById("faq")?.scrollIntoView({ behavior: "smooth" })}
                className="rounded-xl px-4 py-2.5 text-sm font-medium text-foreground/70 hover:text-foreground hover:bg-white/40 transition-colors"
              >
                FAQ
              </button>
              {authLoading ? (
                // Token handshake still running — never flash "Sign In" at a
                // user who is already signed in.
                <span
                  className="block h-9 w-44 rounded-xl bg-white/50 animate-pulse"
                  aria-hidden="true"
                />
              ) : isAuthenticated ? (
                <>
                  <button
                    onClick={() => navigate("/dashboard")}
                    className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 transition-all duration-300 hover:scale-[1.02]"
                  >
                    Dashboard
                  </button>
                  {upgradeButtons.length > 0 && (
                    <button
                      onClick={() => navigate("/chamber")}
                      className="rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-amber-500/25 hover:shadow-amber-500/40 transition-all duration-300 hover:scale-[1.02]"
                    >
                      {upgradeButtons[0].short}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    onClick={() => navigate("/auth?mode=signin")}
                    className="rounded-xl px-5 py-2.5 text-sm font-medium text-foreground/70 hover:text-foreground transition-colors"
                  >
                    Sign In
                  </button>
                  <button
                    onClick={() => navigate("/auth")}
                    className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 transition-all duration-300 hover:scale-[1.02]"
                  >
                    Start Free Trial
                  </button>
                </>
              )}
            </div>
            {/* Mobile hamburger */}
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="sm:hidden p-2 rounded-xl hover:bg-white/40 transition-colors"
            >
              {mobileMenuOpen ? <X className="h-5 w-5 text-foreground" /> : <Menu className="h-5 w-5 text-foreground" />}
            </button>
          </motion.div>

          {/* Mobile dropdown menu */}
          <AnimatePresence>
            {mobileMenuOpen && (
              <motion.div
                initial={{ opacity: 0, y: -10, height: 0 }}
                animate={{ opacity: 1, y: 0, height: "auto" }}
                exit={{ opacity: 0, y: -10, height: 0 }}
                transition={{ duration: 0.2 }}
                className="sm:hidden overflow-hidden mt-2"
              >
                <div className="glass-strong rounded-2xl p-4 space-y-2">
                  <button
                    onClick={() => { setMobileMenuOpen(false); document.getElementById("features")?.scrollIntoView({ behavior: "smooth" }); }}
                    className="w-full text-left rounded-xl px-4 py-3 text-sm font-medium text-foreground/70 hover:text-foreground hover:bg-white/40 transition-all"
                  >
                    Features
                  </button>
                  <button
                    onClick={() => { setMobileMenuOpen(false); document.getElementById("faq")?.scrollIntoView({ behavior: "smooth" }); }}
                    className="w-full text-left rounded-xl px-4 py-3 text-sm font-medium text-foreground/70 hover:text-foreground hover:bg-white/40 transition-all"
                  >
                    FAQ
                  </button>
                  <button
                    onClick={() => { setMobileMenuOpen(false); navigate("/shop"); }}
                    className="w-full text-left rounded-xl px-4 py-3 text-sm font-medium text-foreground/70 hover:text-foreground hover:bg-white/40 transition-all"
                  >
                    Shop Products
                  </button>
                  {authLoading ? (
                    <span
                      className="block h-11 w-full rounded-xl bg-white/50 animate-pulse"
                      aria-hidden="true"
                    />
                  ) : isAuthenticated ? (
                    <>
                      <button
                        onClick={() => { setMobileMenuOpen(false); navigate("/dashboard"); }}
                        className="w-full rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 text-center"
                      >
                        Dashboard
                      </button>
                      {upgradeButtons.map((b) => (
                        <button
                          key={b.label}
                          onClick={() => { setMobileMenuOpen(false); navigate("/chamber"); }}
                          className="w-full rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-amber-500/25 text-center"
                        >
                          {b.label}
                        </button>
                      ))}
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => { setMobileMenuOpen(false); navigate("/auth?mode=signin"); }}
                        className="w-full text-left rounded-xl px-4 py-3 text-sm font-medium text-foreground/70 hover:text-foreground hover:bg-white/40 transition-all"
                      >
                        Sign In
                      </button>
                      <button
                        onClick={() => { setMobileMenuOpen(false); navigate("/auth"); }}
                        className="w-full rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 text-center"
                      >
                        Start Free Trial
                      </button>
                    </>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </nav>

      {/* Hero Section */}
      <section className="relative pt-32 pb-20 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="text-center">
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.5 }}
              className="inline-flex items-center gap-2 glass-card rounded-full px-5 py-2 mb-8"
            >
              <span className="flex h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              <span className="text-sm font-medium text-emerald-700">
                Built exclusively for BF Suma distributors
              </span>
            </motion.div>

            <motion.h1
              variants={fadeUp}
              initial="hidden"
              animate="visible"
              custom={0}
              className="text-5xl sm:text-6xl lg:text-7xl font-extrabold tracking-tight text-foreground leading-[1.08]"
            >
              Your AI-powered
              <br />
              <span className="text-gradient">sales assistant</span>
            </motion.h1>

            <motion.p
              variants={fadeUp}
              initial="hidden"
              animate="visible"
              custom={1}
              className="mx-auto mt-7 max-w-2xl text-lg sm:text-xl text-muted-foreground leading-relaxed"
            >
              Automate social media posting, respond to every customer inquiry
              instantly, and move every conversation to WhatsApp — where deals
              close and relationships are built.
            </motion.p>

            <motion.div
              variants={fadeUp}
              initial="hidden"
              animate="visible"
              custom={2}
              className="mt-10 flex flex-col sm:flex-row flex-wrap items-center justify-center gap-4"
            >
              <button
                onClick={(e) => {
                  e.preventDefault();
                  navigate(isAuthenticated ? "/dashboard" : "/auth");
                }}
                className="group flex items-center gap-2.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-700 px-9 py-4 text-base font-semibold text-white shadow-xl shadow-emerald-600/25 hover:shadow-emerald-600/40 transition-all duration-300 hover:scale-[1.02] cursor-pointer"
              >
                {authLoading ? "Get Started" : isAuthenticated ? "Go to Dashboard" : "Start Free Trial"}
                <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-1" />
              </button>
              {/* LIVE LADDER: what they can buy is decided by their plan, live. */}
              {upgradeButtons.map((b) => (
                <button
                  key={b.label}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/chamber");
                  }}
                  className="flex items-center gap-2 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-600 px-7 py-4 text-base font-semibold text-white shadow-xl shadow-amber-500/25 hover:shadow-amber-500/40 transition-all duration-300 hover:scale-[1.02] cursor-pointer"
                >
                  {b.label}
                </button>
              ))}
              <button
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById("demo")?.scrollIntoView({ behavior: "smooth" });
                }}
                className="flex items-center gap-2 rounded-2xl glass-card px-9 py-4 text-base font-semibold text-foreground hover:bg-white/70 transition-all duration-300 cursor-pointer"
              >
                <Play className="h-5 w-5 fill-current text-emerald-700" />
                Watch the 22-second story
              </button>
            </motion.div>
          </div>

          {/* Stats Bar */}
          <motion.div
            variants={fadeUp}
            initial="hidden"
            animate="visible"
            custom={3}
            className="mt-20 glass-strong rounded-3xl p-8"
          >
            <div className="grid grid-cols-2 md:grid-cols-4 gap-8">
              {stats.map((stat, i) => (
                <div key={i} className="text-center">
                  <div className="text-3xl sm:text-4xl font-extrabold text-gradient">
                    {stat.value}
                  </div>
                  <div className="mt-1.5 text-sm text-muted-foreground font-medium">
                    {stat.label}
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        </div>

        {/* Decorative blur orbs — pointer-events-none so they never block taps
            on the CTAs beneath them (they cover most of a phone screen). */}
        <div className="pointer-events-none absolute top-40 left-10 h-72 w-72 rounded-full bg-emerald-300/8 blur-3xl" />
        <div className="pointer-events-none absolute top-60 right-10 h-96 w-96 rounded-full bg-blue-300/6 blur-3xl" />
      </section>

      {/* 22-second promo — the one story that explains the product */}
      <section id="demo" className="relative pb-12 sm:pb-16 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-6xl">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.6 }}
            className="mb-8 flex flex-col gap-6 sm:mb-10 sm:flex-row sm:items-end sm:justify-between"
          >
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-2 rounded-full bg-emerald-600/10 px-4 py-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-800">
                <Play className="h-3.5 w-3.5 fill-current" />
                The 22-second demo · sound on
              </span>
              <h2 className="mt-4 text-3xl sm:text-4xl font-extrabold tracking-tight text-foreground">
                Your next customer is{" "}
                <span className="text-gradient">already asking.</span>
              </h2>
              <p className="mt-3 text-base sm:text-lg text-muted-foreground leading-relaxed">
                Watch a late-night ArthroXtra question become an AI reply and a
                WhatsApp conversation — the whole night shift in 22 seconds.
              </p>
            </div>
            <button
              onClick={() => navigate(isAuthenticated ? "/dashboard" : "/auth")}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-700 px-6 py-3.5 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 transition-all duration-300 hover:scale-[1.02]"
            >
              {authLoading
                ? "Get started"
                : isAuthenticated
                  ? "Go to Dashboard"
                  : "Start your free trial"}
              <ArrowRight className="h-4 w-4" />
            </button>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.7 }}
            className="relative"
          >
            <div className="pointer-events-none absolute -inset-4 rounded-[2.5rem] bg-gradient-to-r from-emerald-500/15 via-teal-400/10 to-emerald-500/15 blur-2xl" />
            <div className="relative overflow-hidden rounded-[1.75rem] border border-white/60 bg-[#041713] p-2 shadow-2xl shadow-emerald-950/20 sm:p-3">
              <video
                className="aspect-video w-full rounded-[1.25rem] object-cover"
                controls
                playsInline
                preload="metadata"
                poster="/promo/sumasales-ai-promo-hook.jpg"
                aria-label="22-second Sumasales AI Assistant demo with voiceover"
              >
                {/* MP4 first for Safari; WebM is the fallback for browsers
                    without H.264 (some Chromium builds). */}
                <source src="/promo/sumasales-ai-promo.mp4" type="video/mp4" />
                <source src="/promo/sumasales-ai-promo.webm" type="video/webm" />
                <track
                  kind="captions"
                  src="/promo/sumasales-ai-promo.vtt"
                  srcLang="en"
                  label="English"
                  default
                />
                Your browser does not support the video tag.
              </video>
            </div>
          </motion.div>

          <p className="mt-4 text-center text-[11px] leading-relaxed text-muted-foreground">
            Illustrative demo · “Wanjiku” is a fictional customer · Dashboard
            figures are examples.
          </p>
        </div>
      </section>

      {/* Features Grid */}
      <section id="features" className="py-24 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.6 }}
            className="text-center mb-16"
          >
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-foreground">
              Everything you need to{" "}
              <span className="text-gradient">sell with confidence</span>
            </h2>
            <p className="mt-4 text-lg text-muted-foreground max-w-2xl mx-auto">
              From AI-generated content to automated customer engagement — the
              Sumasales AI Assistant handles your social media so you can focus on
              what matters: building your business.
            </p>
          </motion.div>

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {features.map((feature, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.08, duration: 0.5 }}
                className="glass-card rounded-3xl p-8 group hover:bg-white/70 transition-all duration-300"
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600/10 to-teal-600/10 text-emerald-700 group-hover:from-emerald-600/15 group-hover:to-teal-600/15 transition-all duration-300">
                  <feature.icon className="h-6 w-6" />
                </div>
                <h3 className="mt-5 text-lg font-bold text-foreground">
                  {feature.title}
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  {feature.description}
                </p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Product Catalog Preview */}
      <section className="py-24 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center mb-16"
          >
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-foreground">
              Trained on the full{" "}
              <span className="text-gradient">BF Suma catalog</span>
            </h2>
            <p className="mt-4 text-lg text-muted-foreground max-w-2xl mx-auto">
              The AI Assistant knows every product, its benefits, usage
              guidelines, and customer FAQs. Browse the catalog and see what
              the assistant can do.
            </p>
          </motion.div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {products?.slice(0, 8).map((product, i) => (
              <motion.div
                key={product._id}
                initial={{ opacity: 0, y: 15 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.06, duration: 0.4 }}
                className="glass-card rounded-2xl p-5 hover:bg-white/70 transition-all duration-300 cursor-pointer group"
                onClick={() => navigate(`/product/${product._id}`)}
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600/10 to-teal-600/10 text-emerald-700 mb-4">
                  <ShoppingBag className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-bold text-foreground group-hover:text-emerald-700 transition-colors">
                  {product.name}
                </h3>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {product.category}
                </p>
                <div className="mt-3 flex items-center justify-between">
                  <span className="text-sm font-bold text-emerald-700">
                    {product.price || "Contact for pricing"}
                  </span>
                  <ArrowUpRight className="h-4 w-4 text-muted-foreground group-hover:text-emerald-600 transition-colors" />
                </div>
              </motion.div>
            ))}
          </div>

          {products && products.length > 8 && (
            <motion.div
              initial={{ opacity: 0 }}
              whileInView={{ opacity: 1 }}
              viewport={{ once: true }}
              className="text-center mt-8"
            >              <button
                  onClick={() => navigate(isAuthenticated ? "/dashboard" : "/auth")}
                  className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-700 hover:text-emerald-800 transition-colors"
                >
                  View all {products.length} products
                  <ArrowRight className="h-4 w-4" />
                </button>
            </motion.div>
          )}
        </div>
      </section>

      {/* How It Works */}
      <section className="py-24 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center mb-16"
          >
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-foreground">
              From sign-up to{" "}
              <span className="text-gradient">first sale in minutes</span>
            </h2>
          </motion.div>

          <div className="grid md:grid-cols-3 gap-8">
            {steps.map((step, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.12, duration: 0.5 }}
                className="glass-card rounded-3xl p-8 text-center relative"
              >
                <div className="text-5xl font-extrabold text-gradient/15 mb-4">
                  {step.number}
                </div>
                <h3 className="text-xl font-bold text-foreground">
                  {step.title}
                </h3>
                <p className="mt-3 text-sm text-muted-foreground leading-relaxed">
                  {step.description}
                </p>
                {i < steps.length - 1 && (
                  <div className="hidden md:block absolute top-1/2 -right-4 transform -translate-y-1/2 text-emerald-400/30">
                    <ArrowRight className="h-8 w-8" />
                  </div>
                )}
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Platform Integration */}
      <section className="py-24 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-5xl">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="glass-strong rounded-[2rem] p-12 sm:p-16 text-center relative overflow-hidden"
          >
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-emerald-600/5 to-blue-500/3" />
            <div className="relative">
              <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-foreground mb-6">
                Publish everywhere,{" "}
                <span className="text-gradient">close on WhatsApp</span>
              </h2>
              <p className="text-lg text-muted-foreground max-w-2xl mx-auto mb-10">
                Connect your social accounts and let the AI handle posting,
                responding, and bringing every interested customer directly to
                your WhatsApp for personal consultations.
              </p>
              <div className="flex items-center justify-center gap-5 sm:gap-8 flex-wrap">
                <div className="flex items-center gap-3 glass-card rounded-2xl px-6 py-4">
                  <Facebook className="h-7 w-7 text-blue-600" />
                  <span className="font-semibold text-foreground">Facebook</span>
                </div>
                <div className="flex items-center gap-3 glass-card rounded-2xl px-6 py-4">
                  <Instagram className="h-7 w-7 text-pink-500" />
                  <span className="font-semibold text-foreground">Instagram</span>
                </div>
                <div className="flex items-center gap-3 glass-card rounded-2xl px-6 py-4">
                  <Share2 className="h-7 w-7 text-foreground" />
                  <span className="font-semibold text-foreground">TikTok</span>
                </div>
                <div className="flex items-center gap-3 glass-card rounded-2xl px-6 py-4 border-emerald-300/50">
                  <MessageCircle className="h-7 w-7 text-emerald-600" />
                  <span className="font-semibold text-emerald-700">WhatsApp</span>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* THE GROWTH METER — real distributor ratings, zero fabrication.
          Every rating comes from a verified 7-day-old account that could
          only cast once; until real ones arrive this section says so. */}
      <section className="py-24 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center mb-12"
          >
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-foreground">
              The Growth{" "}
              <span className="text-gradient">Meter</span>
            </h2>
            <p className="mt-4 text-lg text-muted-foreground max-w-2xl mx-auto">
              Real ratings from real distributors — one per account, unlocked
              after a week of actual use. No stars, no seeds, no invented
              quotes: a number appears here only when a distributor grew it.
            </p>
          </motion.div>

          <div className="max-w-3xl mx-auto">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              className="glass-card rounded-3xl p-8 sm:p-10 text-center"
            >
              {ratingSummary?.hasRatings ? (
                <>
                  <div className="flex items-baseline justify-center gap-3">
                    <span className="text-6xl font-black text-foreground">
                      {ratingSummary.average ?? "·"}
                    </span>
                    <span className="text-lg text-muted-foreground">/ 5</span>
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">
                    from {ratingSummary.count} real distributor
                    {ratingSummary.count === 1 ? "" : "s"}
                    {ratingSummary.average == null
                      ? " — average shows once there are 3+"
                      : ""}
                  </p>
                  {ratingSummary.comments.length > 0 && (
                    <div className="mt-8 grid sm:grid-cols-3 gap-4 text-left">
                      {ratingSummary.comments.map((c, i) => (
                        <div
                          key={i}
                          className="rounded-2xl bg-emerald-500/5 dark:bg-emerald-400/5 border border-emerald-200/30 dark:border-emerald-800/30 p-4"
                        >
                          <p className="text-sm leading-relaxed text-foreground/90">
                            &ldquo;{c.comment}&rdquo;
                          </p>
                          <p className="mt-2 text-[11px] text-muted-foreground">
                            Verified distributor · {c.month}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                  <a
                    href="/rate"
                    className="mt-8 inline-flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300 hover:underline"
                  >
                    Cast or revisit your Growth Meter →
                  </a>
                </>
              ) : (
                <>
                  <div className="text-5xl mb-4" aria-hidden>
                    🌱
                  </div>
                  <h3 className="text-xl font-bold text-foreground">
                    Ratings are coming soon — the real kind
                  </h3>
                  <p className="mt-3 text-sm text-muted-foreground max-w-md mx-auto leading-relaxed">
                    The meter fills as distributors who have used Sumasales for
                    a full week cast theirs — one per account, verified, no
                    exceptions. We don't write reviews for people, and we don't
                    plant numbers. When the first sprout lands, it shows here.
                  </p>
                  <a
                    href="/rate"
                    className="mt-6 inline-flex items-center gap-2 rounded-xl border border-emerald-300/50 dark:border-emerald-700/50 px-4 py-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 transition-colors"
                  >
                    🌱 See the Growth Meter
                  </a>
                </>
              )}
            </motion.div>
          </div>
        </div>
      </section>

      {/* Trust & Safety */}
      <section className="py-16 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-5xl">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="glass-card rounded-3xl p-10"
          >
            <div className="grid sm:grid-cols-3 gap-8 text-center">
              <div>
                <div className="flex justify-center mb-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600/10">
                    <Shield className="h-6 w-6 text-emerald-700" />
                  </div>
                </div>
                <h3 className="font-bold text-foreground">Brand-Safe AI</h3>
                <p className="text-sm text-muted-foreground mt-1.5">
                  Trained exclusively on BF Suma products. Every response stays
                  on-brand and on-message.
                </p>
              </div>
              <div>
                <div className="flex justify-center mb-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600/10">
                    <TrendingUp className="h-6 w-6 text-emerald-700" />
                  </div>
                </div>
                <h3 className="font-bold text-foreground">Compliant Language</h3>
                <p className="text-sm text-muted-foreground mt-1.5">
                  Positive, benefit-focused messaging that builds customer trust
                  without making medical claims.
                </p>
              </div>
              <div>
                <div className="flex justify-center mb-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600/10">
                    <Sparkles className="h-6 w-6 text-emerald-700" />
                  </div>
                </div>
                <h3 className="font-bold text-foreground">Built for Distributors</h3>
                <p className="text-sm text-muted-foreground mt-1.5">
                  Every feature is designed to help BF Suma distributors sell
                  more products with less effort.
                </p>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* FAQ — expandable accordion */}
      <section id="faq" className="py-24 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-3xl">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center mb-12"
          >
            <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-foreground">
              Frequently asked{" "}
              <span className="text-gradient">questions</span>
            </h2>
            <p className="mt-4 text-lg text-muted-foreground">
              Everything you need to know before starting your free trial.
            </p>
          </motion.div>

          <div className="space-y-3">
            {faqs.map((faq, i) => {
              const isOpen = openFaq === i;
              return (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, y: 15 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={{ delay: i * 0.05, duration: 0.4 }}
                  className="glass-card rounded-2xl overflow-hidden"
                >
                  <button
                    onClick={() => setOpenFaq(isOpen ? null : i)}
                    aria-expanded={isOpen}
                    className="w-full flex items-center justify-between gap-4 px-6 py-5 text-left hover:bg-white/40 dark:hover:bg-white/5 transition-colors"
                  >
                    <span className="text-sm sm:text-base font-semibold text-foreground">
                      {faq.q}
                    </span>
                    <motion.span
                      animate={{ rotate: isOpen ? 45 : 0 }}
                      transition={{ duration: 0.25 }}
                      className="shrink-0 flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600/10 text-emerald-700"
                    >
                      <Plus className={`h-4 w-4 ${isOpen ? "text-emerald-700" : ""}`} />
                    </motion.span>
                  </button>
                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.3, ease: "easeInOut" }}
                        className="overflow-hidden"
                      >
                        <p className="px-6 pb-5 text-sm leading-relaxed text-muted-foreground">
                          {faq.a}
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              );
            })}
          </div>

          <p className="mt-8 text-center text-sm text-muted-foreground">
            Still have questions?{" "}
            <a
              href={whatsappSupportLink("Hi! I have a question about Sumasales AI Assistant.")}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-emerald-700 hover:text-emerald-800 hover:underline transition-colors"
            >
              Chat with us on WhatsApp
            </a>
          </p>
        </div>
      </section>

      {/* Final CTA */}
      <section className="py-24 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="glass-strong rounded-[2rem] p-12 sm:p-16 text-center relative overflow-hidden"
          >
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-emerald-600/5 to-teal-500/3" />
            <div className="relative">
              <div className="flex justify-center mb-6">
                <BrandMark size="lg" className="h-16 w-16 rounded-2xl" />
              </div>
              <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-foreground">
                Ready to elevate your{" "}
                <span className="text-gradient">BF Suma business?</span>
              </h2>
              <p className="mt-4 text-lg text-muted-foreground max-w-xl mx-auto">
                Join distributors who are using the Sumasales AI Assistant to
                sell more products, engage more customers, and grow their
                business — powered by AI.
              </p>
              <div className="mt-8 flex flex-col sm:flex-row flex-wrap items-center justify-center gap-4">
                <button
                  onClick={() => navigate(isAuthenticated ? "/dashboard" : "/auth")}
                  className="group flex items-center gap-2.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-700 px-9 py-4 text-base font-semibold text-white shadow-xl shadow-emerald-600/25 hover:shadow-emerald-600/40 transition-all duration-300 hover:scale-[1.02]"
                >
                  {authLoading ? "Get Started" : isAuthenticated ? "Go to Dashboard" : "Start Free Trial"}
                  <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-1" />
                </button>
                {upgradeButtons.map((b) => (
                  <button
                    key={b.label}
                    onClick={() => navigate("/chamber")}
                    className="group flex items-center gap-2.5 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-600 px-7 py-4 text-base font-semibold text-white shadow-xl shadow-amber-500/25 hover:shadow-amber-500/40 transition-all duration-300 hover:scale-[1.02]"
                  >
                    {b.label}
                  </button>
                ))}
              </div>
              <div className="mt-7 flex items-center justify-center gap-6 text-sm text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <CheckCircle className="h-4 w-4 text-emerald-600" />
                  7-day free trial
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle className="h-4 w-4 text-emerald-600" />
                  Cancel anytime
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle className="h-4 w-4 text-emerald-600" />
                  Setup in minutes
                </span>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Footer */}
      <footer className="py-12 px-4 sm:px-6 lg:px-8 border-t border-border/30">
        <div className="mx-auto max-w-7xl">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <BrandMark size="sm" />
              <span className="text-sm font-bold text-foreground">
                Sumasales <span className="text-gradient">AI Assistant</span>
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Empowering BF Suma distributors with intelligent social media automation.
            </p>
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              <a href="/privacy" className="hover:text-emerald-600 transition-colors">
                Privacy
              </a>
              <a href="/terms" className="hover:text-emerald-600 transition-colors">
                Terms
              </a>
              <a href="/accessibility" className="hover:text-emerald-600 transition-colors">
                Accessibility
              </a>
              <a
                href={whatsappSupportLink("Hi! I'm a Sumasales distributor and I need help.")}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-emerald-600 transition-colors"
              >
                Support
              </a>
              {/* THE GROWTH METER invitation — rate Sumasales, one per account */}
              <a
                href="/rate"
                className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300 hover:text-emerald-600 transition-colors"
              >
                <span aria-hidden>🌱</span> Rate Sumasales
              </a>
            </div>
          </div>
        </div>
      </footer>


    </div>
  );
}
