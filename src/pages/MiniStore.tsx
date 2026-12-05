import { Link, useParams } from "react-router";
import { useMutation } from "convex/react";
import { api } from "../convex/_generated/api";
import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowDown,
  ArrowUpRight,
  BadgeCheck,
  Check,
  Copy,
  ExternalLink,
  Gift,
  Lock,
  MapPin,
  MessageCircle,
  Search,
  Share2,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Star,
  Store,
  Truck,
  X,
} from "lucide-react";
import { useStableQuery } from "@/hooks/useStableQuery";
import {
  buildStoreSeo,
  googleBusinessListingUrl,
  mapsUrl,
  storeFaqs,
  usePageSeo,
} from "@/lib/seo";
import { ErrorState } from "@/components/ErrorState";
import { BrandMark } from "@/components/BrandMark";
import { StoreChatFab } from "@/components/store/StoreChatFab";
import { StoreProductMedia } from "@/components/store/StoreProductMedia";
import { StoreScrollProgress } from "@/components/store/StoreScrollProgress";
import { orderChatUrl, whatsappDigitsFromUrl } from "@/lib/whatsapp";
import {
  buildStoreReferralLink,
  referralCodeFromSearch,
  referralVisitorId,
} from "@/lib/referral";
import {
  initStoreAnalytics,
  storeAcquisitionSource,
  trackStoreWhatsAppEnquiry,
} from "@/lib/storeAnalytics";
import {
  STORE_BUTTON,
  STORE_CARD,
  STORE_INSET,
  STORE_PILL,
  STORE_SURFACE,
} from "@/lib/storeTheme";

export default function MiniStore() {
  const { slug, username } = useParams<{ slug?: string; username?: string }>();

  // Determine lookup: username takes priority over slug
  const lookupKey = username || slug;
  const isUsernameLookup = !!username;

  const storeByUsernameResult = useStableQuery(
    api.storeAI.getPublicStoreByUsername,
    isUsernameLookup && lookupKey ? { username: lookupKey } : "skip",
  );
  const storeBySlugResult = useStableQuery(
    api.storeAI.getPublicStoreBySlug,
    !isUsernameLookup && lookupKey ? { slug: lookupKey } : "skip",
  );

  const storeResult = isUsernameLookup ? storeByUsernameResult : storeBySlugResult;
  const store = storeResult.data;
  const seo = useMemo(
    () => (store && !(store as any).locked ? buildStoreSeo(store as any) : null),
    [store],
  );
  usePageSeo(seo);
  const trackClick = useMutation(api.miniStore.trackProductClick);
  const countView = useMutation(api.miniStore.recordView);
  const recordReferralVisit = useMutation(api.miniStore.recordReferralVisit);
  const [searchText, setSearchText] = useState("");
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const referralCodeFromUrl = useMemo(() => referralCodeFromSearch(), []);
  const referralVisitor = useMemo(() => referralVisitorId(), []);
  const referralRecorded = useRef<string | null>(null);

  // Store-only tag bootstrap. The main Sumasales website never imports this
  // module, so its pages do not receive the store's Google Ads tag.
  useEffect(() => {
    initStoreAnalytics();
    // Warm the confirmation route now, so the same-tab switch after Order Now
    // has no lazy-load gap. This is still a store-only chunk.
    void import("./StoreContactSuccess.tsx").catch(() => {});
  }, []);

  // One view per storefront mount, once per store id.
  const viewedStoreRef = useRef<string | null>(null);
  const storeId = store && !(store as any).locked ? ((store as any)._id as string) : null;
  useEffect(() => {
    if (!storeId || viewedStoreRef.current === storeId) return;
    viewedStoreRef.current = storeId;
    void countView({ storeId: storeId as any }).catch(() => {
      // Analytics only — a failed view must never break the shopfront.
    });
  }, [storeId, countView]);

  // Auto-post campaign links and referral links both carry utm/ref values;
  // the storefront uses them for measurement only and never blocks the shop.
  useEffect(() => {
    if (!storeId || !referralCodeFromUrl) return;
    const key = `${storeId}:${referralCodeFromUrl}`;
    if (referralRecorded.current === key) return;
    referralRecorded.current = key;
    void recordReferralVisit({
      storeId: storeId as any,
      code: referralCodeFromUrl,
      visitorId: referralVisitor,
    }).catch(() => {
      // Referral measurement must never stop a buyer from shopping.
    });
  }, [storeId, referralCodeFromUrl, referralVisitor, recordReferralVisit]);

  // Guard: prevent catching known route paths. Deliberately after every hook.
  const KNOWN_ROUTES = [
    "shop",
    "shops",
    "auth",
    "dashboard",
    "admin",
    "select-products",
    "connect-social",
    "chamber",
    "store",
    "data-deletion",
    "s",
  ];
  if (username && KNOWN_ROUTES.includes(username)) return null;

  const storeOrderDigits =
    ((store as any)?.orderWhatsappDigits as string | null | undefined) ??
    whatsappDigitsFromUrl((store as any)?.orderWhatsappUrl);
  const canOrder = !!storeOrderDigits;

  const handleOrderNow = (product: any) => {
    if (!store || !storeOrderDigits) return;

    // WhatsApp IS the endpoint. Open the seller's chat in a separate tab on
    // the same click, then leave the storefront where it is — no confirmation
    // page, no extra step between the buyer and the conversation.
    const chatUrl = orderChatUrl(storeOrderDigits, product.name, store.storeName);
    window.open(chatUrl, "_blank", "noopener,noreferrer");

    const acquisition = storeAcquisitionSource();
    // A SumaGrowth campaign link carries utm_campaign; store it with the
    // order tap so the owner can see which campaign produced real intent.
    const campaignCode =
      new URLSearchParams(window.location.search).get("utm_campaign")?.trim() ||
      undefined;

    try {
      trackStoreWhatsAppEnquiry({
        storeSlug: store.storeSlug,
        storeName: store.storeName,
        productId: product._id,
        productName: product.name,
        source: "product_order",
        acquisition,
      });
    } catch (err) {
      console.warn("WhatsApp conversion tracking failed (order still opened):", err);
    }

    try {
      void trackClick({
        storeId: store._id,
        productId: product._id,
        productName: product.name,
        referrer: acquisition,
        campaignCode,
        referralCode: (store as any).referralCode || undefined,
        visitorId: referralVisitor,
      }).catch((err: unknown) => {
        console.warn("Click tracking failed (order still went through):", err);
      });
    } catch (err) {
      console.warn("Click tracking failed (order still went through):", err);
    }
  };

  if (storeResult.error && store === undefined && lookupKey) {
    return (
      <div className={`flex min-h-screen items-center justify-center px-4 ${STORE_SURFACE}`}>
        <ErrorState
          error={storeResult.error}
          onRetry={() => window.location.reload()}
          className="w-full max-w-md"
        />
      </div>
    );
  }

  if (store === undefined) {
    return (
      <div className={`flex min-h-screen items-center justify-center ${STORE_SURFACE}`}>
        <div className={`${STORE_CARD} flex items-center gap-3 rounded-full px-5 py-3 text-sm font-bold text-[#245b82]`}>
          <Store className="h-4 w-4 animate-pulse" />
          Loading store…
        </div>
      </div>
    );
  }

  if (store === null) {
    return (
      <div className={`flex min-h-screen items-center justify-center px-4 ${STORE_SURFACE}`}>
        <div className={`${STORE_CARD} w-full max-w-md rounded-[2rem] p-8 text-center`}>
          <div className={`${STORE_INSET} mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl text-[#245b82]`}>
            <Store className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#17324a]">Store not found</h1>
          <p className="mt-2 text-sm text-[#66849a]">
            This store may have been deactivated or the link is incorrect.
          </p>
        </div>
      </div>
    );
  }

  if ((store as any).locked) {
    const reason = (store as any).lockReason;
    const messages: Record<string, { title: string; body: string }> = {
      trial_basic_only: {
        title: "Opening soon",
        body: `${store.storeName} is finishing setup. Their full catalogue of genuine BF Suma products goes live very soon — reach out directly in the meantime.`,
      },
      basic_no_store: {
        title: "Opening soon",
        body: `${store.storeName} is finishing setup. Their full catalogue of genuine BF Suma products goes live very soon — reach out directly in the meantime.`,
      },
      free_no_store: {
        title: "Opening soon",
        body: `${store.storeName} is finishing setup. Their full catalogue of genuine BF Suma products goes live very soon — reach out directly in the meantime.`,
      },
      subscription_expired: {
        title: "Temporarily closed",
        body: `${store.storeName} is doing a quick restock of their storefront. Please check back soon — or reach out directly.`,
      },
    };
    const m = messages[reason] ?? messages.free_no_store;
    return (
      <div className={`relative flex min-h-screen items-center justify-center overflow-hidden px-4 ${STORE_SURFACE}`}>
        <div className="pointer-events-none absolute -left-20 top-10 h-64 w-64 rounded-full bg-white/70 blur-3xl" />
        <div className="pointer-events-none absolute -right-16 bottom-0 h-72 w-72 rounded-full bg-[#cfe7fa]/70 blur-3xl" />
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          className={`${STORE_CARD} relative w-full max-w-md rounded-[2rem] p-8 text-center`}
        >
          <div className={`${STORE_INSET} mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl text-[#245b82]`}>
            <Lock className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#17324a]">{m.title}</h1>
          <p className="mt-2 text-sm leading-relaxed text-[#66849a]">{m.body}</p>
          {store.aiTagline && (
            <p className={`${STORE_PILL} mt-4 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs italic`}>
              <Sparkles className="h-3.5 w-3.5 shrink-0" /> {store.aiTagline}
            </p>
          )}
          <div className="mt-6 border-t border-[#dcecf9] pt-4 text-[11px] text-[#7894a8]">
            Genuine BF Suma · Powered by Sumasales
          </div>
        </motion.div>
      </div>
    );
  }

  // ── Catalogue slicing ──────────────────────────────────────────────────────
  const allProducts = store.products || [];
  // One source of truth for every "chat" affordance: if the shop has no
  // orderable number, no chat CTA is rendered anywhere on the page.
  const storeChatUrl = canOrder
    ? ((store as any).orderWhatsappUrl as string | undefined)
    : undefined;
  const sellerName = (store as any).distributorName || store.storeName;
  const storeName = store.storeName;
  const storeBusinessName = (store as any).businessName as string | undefined;
  const storeLocation = (store as any).location as string | undefined;
  const storeCity = storeLocation?.split(",")[0]?.trim();
  const storePhone = (store as any).orderWhatsappDigits as string | undefined;
  const storeFaqsList = storeFaqs(store as any);
  const storeGoogleListingUrl = googleBusinessListingUrl(store as any);
  const storeMapUrl = mapsUrl(store as any);
  const referralCode = (store as any).referralCode as string | undefined;
  const referralReward = ((store as any).referralReward as string | undefined) ||
    "A small thank-you gift on your first order";
  const referralLink = referralCode
    ? buildStoreReferralLink({
        origin: window.location.origin,
        storeSlug: store.storeSlug,
        code: referralCode,
      })
    : null;

  async function shareStore() {
    if (!referralLink) return;
    const text = `Shop genuine BF Suma with ${storeName}. ${referralReward} when you order on WhatsApp.`;
    try {
      if (navigator.share) {
        await navigator.share({ title: storeName, text, url: referralLink });
        return;
      }
      await navigator.clipboard.writeText(`${text}\n${referralLink}`);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 1800);
    } catch {
      // A cancelled share is not an error worth interrupting the shop.
    }
  }
  const storeCategories = [
    ...new Set(allProducts.map((p) => p.category).filter(Boolean)),
  ] as string[];
  const needle = searchText.trim().toLowerCase();
  const visibleProducts = allProducts.filter((p) => {
    const matchesText =
      !needle ||
      String(p.name ?? "").toLowerCase().includes(needle) ||
      String(p.description ?? "").toLowerCase().includes(needle);
    const matchesCategory = !activeCategory || p.category === activeCategory;
    return matchesText && matchesCategory;
  });

  return (
    <div className={`relative min-h-screen overflow-x-hidden ${STORE_SURFACE}`}>
      <StoreScrollProgress />

      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-28 top-16 h-80 w-80 rounded-full bg-white/70 blur-3xl" />
        <div className="absolute right-[-8rem] top-40 h-96 w-96 rounded-full bg-[#cfe7fa]/70 blur-3xl" />
        <div className="absolute bottom-0 left-1/3 h-80 w-80 rounded-full bg-white/50 blur-3xl" />
      </div>

      <header className="sticky top-3 z-30 mx-auto max-w-6xl px-4 sm:px-6">
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45 }}
          className={`${STORE_CARD} flex items-center justify-between gap-3 rounded-full px-3 py-2.5 sm:px-4`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <div className={`${STORE_INSET} flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-[#245b82]`}>
              <Store className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold tracking-tight text-[#17324a]">
                {store.storeName}
              </p>
              <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#7b98ad]">
                <BadgeCheck className="h-3 w-3 text-[#4d8ab8]" />
                Official BF Suma storefront
              </p>
            </div>
          </div>
          {storeChatUrl && (
            <a
              href={storeChatUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open WhatsApp chat with ${sellerName}`}
              className={`${STORE_BUTTON} inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2.5 text-xs font-extrabold transition-all hover:-translate-y-0.5 hover:brightness-105 active:translate-y-0 active:scale-95 sm:gap-2 sm:px-4`}
            >
              <MessageCircle className="h-4 w-4" />
              <span className="hidden sm:inline">Chat</span>
              <ArrowUpRight className="hidden h-3.5 w-3.5 opacity-70 sm:block" />
            </a>
          )}
        </motion.div>
      </header>

      <main className="relative z-10 mx-auto max-w-6xl px-4 pb-10 sm:px-6">
        <motion.section
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, delay: 0.08 }}
          className={`${STORE_CARD} mt-4 overflow-hidden rounded-[2.25rem] p-5 sm:mt-6 sm:p-8 lg:p-10`}
        >
          <div className="h-1.5 rounded-full bg-gradient-to-r from-[#c7e4fa] via-[#7fb8e2] to-[#245b82]" />
          <div className="mt-6 grid gap-7 lg:grid-cols-[1.1fr_.9fr] lg:items-center">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`${STORE_PILL} inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.14em]`}>
                  <BadgeCheck className="h-3.5 w-3.5" />
                  Genuine BF Suma
                </span>
                {canOrder && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.12em] text-emerald-700">
                    <span className="relative flex h-2 w-2">
                      <span className="absolute inset-0 animate-ping rounded-full bg-emerald-400/60" />
                      <span className="relative h-2 w-2 rounded-full bg-emerald-500" />
                    </span>
                    Orders open
                  </span>
                )}
              </div>

              <h1 className="mt-4 text-4xl font-extrabold leading-[1.02] tracking-[-0.04em] text-[#17324a] sm:text-5xl">
                {store.storeName}
              </h1>
              {storeBusinessName && (
                <p className="mt-2 text-sm font-semibold text-[#5d819a]">{storeBusinessName}</p>
              )}
              {storeLocation && (
                <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-[#5d819a]">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-[#4d8ab8]" />
                    {storeLocation}
                  </span>
                  <span className="text-[#9bb3c4]">·</span>
                  <span>Delivery details on WhatsApp</span>
                </p>
              )}
              {store.storeDescription && (
                <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#5f7d92] sm:text-base">
                  {store.storeDescription}
                </p>
              )}
              {store.aiTagline && (
                <p className={`${STORE_PILL} mt-4 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs italic`}>
                  <Sparkles className="h-3.5 w-3.5 shrink-0" /> {store.aiTagline}
                </p>
              )}

              <div className="mt-6 flex flex-wrap gap-2.5">
                {storeChatUrl && (
                  <a
                    href={storeChatUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${STORE_BUTTON} inline-flex items-center gap-2 rounded-2xl px-5 py-3.5 text-sm font-extrabold transition-all hover:-translate-y-0.5 hover:brightness-105 active:translate-y-0 active:scale-[0.98]`}
                  >
                    <MessageCircle className="h-5 w-5" />
                    Chat to order on WhatsApp
                    <ArrowUpRight className="h-4 w-4 opacity-70" />
                  </a>
                )}
                <a
                  href="#products"
                  className={`${STORE_INSET} inline-flex items-center gap-2 rounded-2xl px-5 py-3.5 text-sm font-bold text-[#245b82] transition-all hover:-translate-y-0.5 hover:brightness-[1.02] active:translate-y-0 active:scale-[0.98]`}
                >
                  Browse products
                  <ArrowDown className="h-4 w-4" />
                </a>
              </div>

              <div className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-[11px] font-semibold text-[#6b8aa3]">
                <span className="inline-flex items-center gap-1.5">
                  <Star className="h-3.5 w-3.5 text-[#78a9cc]" />
                  BF Suma quality
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#78a9cc]" />
                  Pay on delivery
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Truck className="h-3.5 w-3.5 text-[#78a9cc]" />
                  Countrywide delivery
                </span>
              </div>
            </div>

            <div className={`${STORE_INSET} relative flex min-h-[300px] flex-col justify-between overflow-hidden rounded-[2rem] p-6 sm:p-7`}>
              <div className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-white/80 blur-2xl" />
              <div className="pointer-events-none absolute -bottom-16 -left-12 h-44 w-44 rounded-full bg-[#cfe7fa]/80 blur-2xl" />
              <div className="relative flex items-start justify-between gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-[#245b82] shadow-[0_10px_24px_-12px_rgba(36,91,130,0.45)]">
                  <Store className="h-6 w-6" />
                </div>
                <span className={`${STORE_PILL} inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.12em]`}>
                  <BadgeCheck className="h-3.5 w-3.5" /> Official shop
                </span>
              </div>
              <div className="relative mt-8">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#82a0b5]">
                  The shop
                </p>
                <p className="mt-1 text-2xl font-extrabold tracking-tight text-[#17324a]">
                  {storeBusinessName || storeName}
                </p>
                <p className="mt-2 max-w-sm text-sm leading-relaxed text-[#6b8799]">
                  {allProducts.length > 0
                    ? "Browse the shelf, ask a question, and confirm delivery with the distributor directly on WhatsApp."
                    : "The shelf is being prepared. Message the shop and they will share what is in stock today."}
                </p>
                <div className="mt-4 flex flex-wrap gap-1.5">
                  <span className={`${STORE_PILL} rounded-lg px-2.5 py-1 text-[10px] font-semibold`}>
                    {allProducts.length} product{allProducts.length === 1 ? "" : "s"}
                  </span>
                  {storeCity && (
                    <span className={`${STORE_PILL} inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-semibold`}>
                      <MapPin className="h-3 w-3" /> {storeCity}
                    </span>
                  )}
                  {canOrder && (
                    <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-700">
                      Orders open
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </motion.section>

        {referralLink ? (
          <motion.section
            initial={{ opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            className={`${STORE_CARD} mt-5 flex flex-col gap-4 rounded-[1.75rem] p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6`}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
                <Gift className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-extrabold text-[#17324a]">Know someone who would love this?</p>
                <p className="mt-1 text-xs leading-relaxed text-[#6f8ca1]">
                  Share this shop. Your friend gets {referralReward.toLowerCase()} — just mention code{" "}
                  <span className="font-extrabold text-[#245b82]">{referralCode}</span> in the chat.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={shareStore}
              className={`${STORE_INSET} inline-flex shrink-0 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-extrabold text-[#245b82] transition-all hover:-translate-y-0.5`}
            >
              {shareCopied ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
              {shareCopied ? "Link copied" : "Share this shop"}
            </button>
          </motion.section>
        ) : null}

        <section id="products" className="scroll-mt-24 pt-10 sm:pt-14">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.3 }}
            transition={{ duration: 0.5 }}
            className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between"
          >
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[#7b9bb1]">
                The shelf
              </p>
              <h2 className="mt-1 text-3xl font-extrabold tracking-tight text-[#17324a] sm:text-4xl">
                Find your daily formula.
              </h2>
              <p className="mt-2 text-sm text-[#6f8ca1]" aria-live="polite">
                {allProducts.length} genuine BF Suma product{allProducts.length === 1 ? "" : "s"} from{" "}
                {storeName}
                {storeCity ? ` in ${storeCity}` : ""}, with delivery arranged on WhatsApp.
              </p>
            </div>

            <div className={`${STORE_INSET} flex h-12 w-full items-center gap-2 rounded-2xl px-3.5 transition-shadow focus-within:ring-2 focus-within:ring-[#4d8ab8]/60 lg:max-w-sm`}>
              <Search className="h-4 w-4 shrink-0 text-[#7fa1b8]" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search products…"
                aria-label="Search products"
                className="w-full bg-transparent text-sm font-medium text-[#17324a] outline-none placeholder:text-[#92aec1]"
              />
              {searchText && (
                <button
                  onClick={() => setSearchText("")}
                  aria-label="Clear search"
                  className="text-[#7fa1b8] transition-colors hover:text-[#245b82]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </motion.div>

          {storeCategories.length > 1 && (
            <div className="mt-5 flex gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <button
                onClick={() => setActiveCategory(null)}
                aria-pressed={activeCategory === null}
                className={`shrink-0 rounded-full px-4 py-2 text-xs font-extrabold transition-all ${
                  activeCategory === null
                    ? `${STORE_BUTTON}`
                    : `${STORE_CARD} text-[#5f7d92] hover:-translate-y-0.5`
                }`}
              >
                All
              </button>
              {storeCategories.map((cat: string) => (
                <button
                  key={cat}
                  onClick={() => setActiveCategory(cat)}
                  aria-pressed={activeCategory === cat}
                  className={`shrink-0 rounded-full px-4 py-2 text-xs font-extrabold transition-all ${
                    activeCategory === cat
                      ? `${STORE_BUTTON}`
                      : `${STORE_CARD} text-[#5f7d92] hover:-translate-y-0.5`
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}

          {!canOrder && (
            <div className="mt-5 rounded-2xl border border-amber-200/80 bg-[#fffaf0] px-4 py-3 text-sm leading-relaxed text-amber-900 shadow-[0_12px_30px_-24px_rgba(146,103,35,0.45)]">
              This shop has not added a WhatsApp number yet, so ordering is not open.
              The products below are still what {store.storeName} sells.
            </div>
          )}

          {visibleProducts.length === 0 ? (
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              className={`${STORE_CARD} mt-6 rounded-[2rem] p-10 text-center`}
            >
              <div className={`${STORE_INSET} mx-auto flex h-16 w-16 items-center justify-center rounded-2xl text-[#6d9bbd]`}>
                <ShoppingCart className="h-8 w-8" />
              </div>
              <p className="mt-4 text-lg font-extrabold text-[#17324a]">
                {searchText || activeCategory ? "No products match that search" : "Products are on the way"}
              </p>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[#6f8ca1]">
                {searchText || activeCategory
                  ? "Try another word, or clear the filter to see everything."
                  : "Message the shop directly and they will share what is in stock today."}
              </p>
              {(searchText || activeCategory) && (
                <button
                  onClick={() => {
                    setSearchText("");
                    setActiveCategory(null);
                  }}
                  className={`${STORE_BUTTON} mt-5 rounded-2xl px-5 py-3 text-sm font-extrabold transition-all hover:-translate-y-0.5 active:translate-y-0`}
                >
                  Show all products
                </button>
              )}
            </motion.div>
          ) : (
            <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {visibleProducts.map((product, i) => (
                <motion.article
                  key={product._id}
                  initial={{ opacity: 0, y: 26, scale: 0.985 }}
                  whileInView={{ opacity: 1, y: 0, scale: 1 }}
                  viewport={{ once: true, amount: 0.12 }}
                  transition={{ duration: 0.5, delay: Math.min(i * 0.055, 0.24), ease: "easeOut" }}
                  className={`${STORE_CARD} group flex h-full flex-col rounded-[2rem] p-3 transition-all duration-300 hover:-translate-y-1.5 hover:shadow-[0_34px_70px_-30px_rgba(53,101,140,0.45),inset_0_2px_4px_rgba(255,255,255,0.95),inset_0_-5px_14px_rgba(122,169,207,0.10)]`}
                >
                  <StoreProductMedia
                    product={product}
                    className="aspect-[4/3] rounded-[1.6rem] bg-gradient-to-br from-white via-[#f7fbff] to-[#e1f0fb]"
                  />

                  <div className="flex flex-1 flex-col px-2 pb-1 pt-4">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-lg font-extrabold leading-snug tracking-tight text-[#17324a]">
                        <Link
                          to={`/product/${product._id}?store=${encodeURIComponent(store.storeSlug)}`}
                          className="transition-colors hover:text-[#245b82] hover:underline hover:decoration-[#9fc2da] hover:underline-offset-4"
                        >
                          {product.name}
                        </Link>
                      </h3>
                      <span className={`${STORE_PILL} shrink-0 rounded-lg px-2 py-1 text-[11px] font-extrabold`}>
                        {product.price || "Ask price"}
                      </span>
                    </div>

                    {product.category && (
                      <span className="mt-1.5 inline-flex w-fit rounded-full bg-[#f0f8ff] px-2.5 py-1 text-[9px] font-extrabold uppercase tracking-[0.12em] text-[#6690ad]">
                        {product.category}
                      </span>
                    )}
                    <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-[#6b8799]">
                      {product.description}
                    </p>

                    {product.benefits && product.benefits.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {product.benefits.slice(0, 2).map((b: string, j: number) => (
                          <span
                            key={j}
                            className="rounded-full bg-[#f2f9ff] px-2.5 py-1 text-[10px] font-semibold text-[#648aa4]"
                          >
                            {b}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="mt-auto pt-4">
                      <div className="mb-2 flex items-center justify-between gap-2 text-[10px] font-semibold">
                        <span
                          className={`inline-flex items-center gap-1.5 ${
                            canOrder ? "text-emerald-700" : "text-[#93aabd]"
                          }`}
                        >
                          <span className="relative flex h-2 w-2">
                            {canOrder && (
                              <span className="absolute inset-0 animate-ping rounded-full bg-emerald-400/60" />
                            )}
                            <span
                              className={`relative h-2 w-2 rounded-full ${
                                canOrder ? "bg-emerald-500" : "bg-[#b9cbd9]"
                              }`}
                            />
                          </span>
                          {canOrder ? "Orders open" : "Ordering unavailable"}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[#83a0b3]">
                          <ShieldCheck className="h-3 w-3" />
                          {canOrder ? "WhatsApp order" : "No WhatsApp yet"}
                        </span>
                        {referralCode ? (
                          <button
                            type="button"
                            onClick={shareStore}
                            aria-label="Share this store"
                            className="inline-flex items-center gap-1 text-[#83a0b3] transition-colors hover:text-[#245b82]"
                          >
                            {shareCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            Refer a friend
                          </button>
                        ) : null}
                      </div>
                      <button
                        onClick={() => handleOrderNow(product)}
                        disabled={!canOrder}
                        aria-label={
                          canOrder
                            ? `Order Now — ${product.name} on WhatsApp`
                            : `Ordering soon — ${product.name}`
                        }
                        title={
                          canOrder
                            ? `Chat with ${store.storeName} on WhatsApp about ${product.name}`
                            : "This shop has not added a WhatsApp number yet"
                        }
                        className={
                          canOrder
                            ? `${STORE_BUTTON} group/btn relative flex w-full items-center justify-center gap-2 overflow-hidden rounded-2xl py-3.5 px-4 text-sm font-extrabold transition-all hover:-translate-y-0.5 hover:brightness-105 active:translate-y-0 active:scale-[0.99]`
                            : "flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-2xl border border-[#dceaf4] bg-[#edf5fb] py-3.5 px-4 text-sm font-extrabold text-[#93aabd]"
                        }
                      >
                        {canOrder && (
                          <span className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/3 skew-x-[-18deg] bg-white/20 transition-transform duration-700 group-hover/btn:translate-x-[420%]" />
                        )}
                        <MessageCircle className="relative h-5 w-5" />
                        <span className="relative">{canOrder ? "Order Now" : "Ordering soon"}</span>
                        {canOrder && <ExternalLink className="relative h-4 w-4 opacity-70" />}
                      </button>
                    </div>
                  </div>
                </motion.article>
              ))}
            </div>
          )}
        </section>

        <section
          className={`${STORE_CARD} mt-7 overflow-hidden rounded-[1.8rem] p-6 sm:p-8`}
          aria-labelledby="local-bf-suma"
        >
          <div className="grid gap-7 lg:grid-cols-[1.02fr_.98fr]">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#6f9abd]">
                Local BF Suma shop
              </p>
              <h2
                id="local-bf-suma"
                className="mt-1 text-2xl font-extrabold tracking-tight text-[#17324a] sm:text-3xl"
              >
                Genuine BF Suma in {storeCity || "Kenya"}.
              </h2>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#5f7d92]">
                {storeBusinessName || storeName} helps buyers in {storeCity || "Kenya"} choose
                genuine BF Suma supplements from a {allProducts.length}-product catalogue. Ask
                about a product on WhatsApp, then confirm the price, delivery and payment
                details with the shop before you order.
              </p>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#5f7d92]">
                Delivery is arranged directly with the shop. If you are searching for BF Suma
                products in {storeCity || "Kenya"}, start with the catalogue on this page and
                message the seller directly with the product name.
              </p>

              <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
                {storeLocation && (
                  <div className={`${STORE_INSET} rounded-2xl p-4`}>
                    <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#7b9bb1]">
                      Based in
                    </p>
                    <p className="mt-1 flex items-center gap-1.5 text-sm font-extrabold text-[#17324a]">
                      <MapPin className="h-4 w-4 text-[#4d8ab8]" /> {storeLocation}
                    </p>
                  </div>
                )}
                {storePhone && (
                  <div className={`${STORE_INSET} rounded-2xl p-4`}>
                    <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#7b9bb1]">
                      WhatsApp orders
                    </p>
                    <a
                      href={`tel:+${storePhone}`}
                      className="mt-1 inline-flex items-center gap-1.5 text-sm font-extrabold text-[#245b82] hover:underline"
                    >
                      <MessageCircle className="h-4 w-4" /> +{storePhone}
                    </a>
                  </div>
                )}
              </div>

              {storeMapUrl && (
                <a
                  href={storeMapUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-4 inline-flex items-center gap-2 rounded-xl border border-[#dcecf9] bg-white px-4 py-2.5 text-xs font-extrabold text-[#245b82] transition-colors hover:bg-[#f7fbff]"
                >
                  <MapPin className="h-4 w-4" />{" "}
                  {storeGoogleListingUrl
                    ? "View our Google Business listing"
                    : `Find ${storeBusinessName || storeName} on Google Maps`}
                  <ExternalLink className="h-3.5 w-3.5 opacity-70" />
                </a>
              )}
            </div>

            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#6f9abd]">
                Before you order
              </p>
              <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-[#17324a]">
                Straight answers.
              </h2>
              <div className="mt-4 divide-y divide-[#e4f1fb]">
                {storeFaqsList.map((faq) => (
                  <details key={faq.question} className="group py-3">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-extrabold text-[#245b82]">
                      {faq.question}
                      <span className="text-lg leading-none text-[#7fa9c7] transition-transform group-open:rotate-45">
                        +
                      </span>
                    </summary>
                    <p className="mt-2 text-sm leading-relaxed text-[#5f7d92]">{faq.answer}</p>
                  </details>
                ))}
              </div>
              <p className="mt-4 rounded-xl bg-[#f2f9ff] px-3 py-2 text-[11px] leading-relaxed text-[#7894a8]">
                Product information comes from the seller&apos;s supplied BF Suma catalogue. If
                you have a health condition, allergy or are pregnant, confirm with a qualified
                health professional before using any supplement.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="relative z-10 mx-auto flex max-w-6xl flex-col items-center gap-2 px-4 pb-24 pt-8 text-center text-[11px] text-[#7894a8] sm:px-6 sm:pb-12">
        <div className="flex items-center gap-2">
          <BrandMark size="sm" className="!h-5 !w-5 !rounded-md" />
          <span>
            Powered by <span className="font-bold text-[#4f7d9d]">Sumasales AI</span>
          </span>
        </div>
        <p>Genuine BF Suma · This storefront belongs to {store.storeName}</p>
      </footer>

      <StoreChatFab href={canOrder ? storeChatUrl : null} sellerName={sellerName} />
    </div>
  );
}
