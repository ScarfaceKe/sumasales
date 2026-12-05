import { useEffect } from "react";
import { Link, useSearchParams } from "react-router";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  MessageCircle,
  ShieldCheck,
  Store as StoreIcon,
} from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { StoreScrollProgress } from "@/components/store/StoreScrollProgress";
import { useStableQuery } from "@/hooks/useStableQuery";
import { initStoreAnalytics } from "@/lib/storeAnalytics";
import { formatWhatsappNumber, orderChatUrl, whatsappDigitsFromUrl } from "@/lib/whatsapp";
import {
  STORE_BUTTON,
  STORE_CARD,
  STORE_INSET,
  STORE_PILL,
  STORE_SURFACE,
} from "@/lib/storeTheme";
import { api } from "../convex/_generated/api";

type Storefront = {
  storeName?: string;
  storeSlug?: string;
  distributorName?: string;
  orderWhatsappUrl?: string | null;
  orderWhatsappDigits?: string | null;
  products?: Array<{ _id: string; name: string; price?: string | null }>;
};

/**
 * The online store's post-order hand-off page.
 *
 * Public and independent of auth. The store/product query params rebuild the
 * same product-specific WhatsApp chat for "Reopen WhatsApp". Nothing here
 * reports the message as sent — WhatsApp only delivers it after Send.
 */
export default function StoreContactSuccess() {
  const [params] = useSearchParams();
  const storeSlug = params.get("store")?.trim() || "";
  const productId = params.get("product")?.trim() || "";

  useEffect(() => {
    initStoreAnalytics();
  }, []);

  const storeResult = useStableQuery(
    api.storeAI.getPublicStoreBySlug,
    storeSlug ? { slug: storeSlug } : "skip",
  );
  const store = storeResult.data as Storefront | null | undefined;

  const digits =
    store?.orderWhatsappDigits ?? whatsappDigitsFromUrl(store?.orderWhatsappUrl);
  const product = store?.products?.find((p) => p._id === productId);
  const chatUrl =
    digits && product?.name
      ? orderChatUrl(digits, product.name, store?.storeName)
      : store?.orderWhatsappUrl ?? null;

  const storeLabel = store?.storeName || "the BF Suma store";
  const returnPath = storeSlug ? `/store/${storeSlug}` : "/shop";

  return (
    <div className={`relative min-h-screen overflow-hidden ${STORE_SURFACE}`}>
      <StoreScrollProgress />
      <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-white/70 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-32 -left-20 h-80 w-80 rounded-full bg-[#cfe7fa]/70 blur-3xl" />

      <header className="relative z-10 mx-auto flex max-w-4xl items-center justify-between px-4 py-5 sm:px-6">
        <Link
          to="/shop"
          className={`${STORE_CARD} inline-flex items-center gap-2.5 rounded-full px-3 py-2`}
        >
          <BrandMark size="sm" className="!h-8 !w-8" />
          <span className="text-xs font-extrabold tracking-[0.12em] text-[#245b82]">
            BF SUMA STORE
          </span>
        </Link>
        <span className={`${STORE_PILL} rounded-full px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.12em]`}>
          Genuine BF Suma
        </span>
      </header>

      <main className="relative z-10 mx-auto max-w-3xl px-4 pb-28 pt-2 sm:px-6 sm:pb-16">
        <motion.section
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: "easeOut" }}
          className={`${STORE_CARD} overflow-hidden rounded-[2.25rem]`}
        >
          <div className="h-1.5 bg-gradient-to-r from-[#c7e4fa] via-[#7fb8e2] to-[#245b82]" />
          <div className="p-6 sm:p-10">
            <div className={`${STORE_INSET} flex h-16 w-16 items-center justify-center rounded-2xl text-[#245b82]`}>
              <CheckCircle2 className="h-9 w-9" strokeWidth={2.2} />
            </div>

            <p className="mt-6 text-[10px] font-extrabold uppercase tracking-[0.2em] text-[#6f9abd]">
              WhatsApp enquiry initiated
            </p>
            <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-[#17324a] sm:text-4xl">
              Your WhatsApp enquiry is ready.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-[#5f7d92] sm:text-lg">
              Thank you for choosing BF Suma! Your WhatsApp enquiry has been initiated.
              Please complete sending your message on WhatsApp so that we can assist you.
            </p>

            <div className="mt-7 grid gap-3 sm:grid-cols-2">
              <div className={`${STORE_INSET} rounded-2xl p-4`}>
                <div className="flex items-center gap-2 text-sm font-extrabold text-[#245b82]">
                  <MessageCircle className="h-4 w-4 text-[#4d8ab8]" />
                  Finish in WhatsApp
                </div>
                <p className="mt-2 text-sm leading-relaxed text-[#628198]">
                  WhatsApp opens in a separate tab. Press <strong>Send</strong> in
                  the chat to deliver your message to the store.
                </p>
              </div>
              <div className="rounded-2xl border border-[#f2dfb8]/80 bg-[#fffaf0] p-4">
                <div className="flex items-center gap-2 text-sm font-extrabold text-[#80622e]">
                  <ShieldCheck className="h-4 w-4 text-[#b58a3d]" />
                  No payment on this page
                </div>
                <p className="mt-2 text-sm leading-relaxed text-[#8a744c]">
                  The distributor will confirm price, availability and delivery
                  with you directly in WhatsApp.
                </p>
              </div>
            </div>

            {product && (
              <div className={`${STORE_INSET} mt-5 flex items-center gap-3 rounded-2xl p-4`}>
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#4d8ab8] shadow-sm">
                  <StoreIcon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-[#89a5b8]">
                    Your enquiry
                  </p>
                  <p className="truncate text-sm font-extrabold text-[#17324a]">{product.name}</p>
                  <p className="truncate text-xs text-[#7894a8]">
                    {storeLabel}
                    {digits ? ` · ${formatWhatsappNumber(digits)}` : ""}
                  </p>
                </div>
                {product.price && (
                  <span className={`${STORE_PILL} shrink-0 rounded-lg px-2.5 py-1 text-xs font-extrabold`}>
                    {product.price}
                  </span>
                )}
              </div>
            )}

            <div className="mt-7 flex flex-col gap-3 sm:flex-row">
              {chatUrl ? (
                <a
                  href={chatUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${STORE_BUTTON} inline-flex items-center justify-center gap-2 rounded-xl px-6 py-3.5 text-sm font-extrabold transition-all hover:-translate-y-0.5 hover:brightness-105 active:translate-y-0 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4d8ab8] focus-visible:ring-offset-2`}
                >
                  <MessageCircle className="h-5 w-5" />
                  Reopen WhatsApp
                  <ExternalLink className="h-4 w-4 opacity-75" />
                </a>
              ) : (
                <Link
                  to={returnPath}
                  className={`${STORE_BUTTON} inline-flex items-center justify-center gap-2 rounded-xl px-6 py-3.5 text-sm font-extrabold transition-all hover:-translate-y-0.5 hover:brightness-105 active:translate-y-0 active:scale-[0.99]`}
                >
                  <ArrowLeft className="h-4 w-4" />
                  Return to {storeLabel}
                </Link>
              )}
              <Link
                to={returnPath}
                className={`${STORE_INSET} inline-flex items-center justify-center gap-2 rounded-xl px-6 py-3.5 text-sm font-extrabold text-[#245b82] transition-all hover:-translate-y-0.5 hover:brightness-[1.02] active:translate-y-0 active:scale-[0.99]`}
              >
                Continue browsing
              </Link>
            </div>

            <p className="mt-5 rounded-xl bg-[#f4f9fe] px-4 py-3 text-xs leading-relaxed text-[#7b98ad]">
              This page confirms that your WhatsApp enquiry was <strong className="text-[#5f7d92]">initiated</strong>,
              not that a message was sent. The store can only see your message after
              you press <strong className="text-[#5f7d92]">Send</strong> inside WhatsApp.
            </p>
          </div>
        </motion.section>

        <div className="mt-6 flex items-center justify-center gap-2 text-center text-[11px] text-[#7894a8]">
          <BrandMark size="sm" className="!h-4 !w-4 !rounded" />
          <span>Genuine BF Suma products · Secured storefront</span>
        </div>
      </main>
    </div>
  );
}
