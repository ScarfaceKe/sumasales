import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { motion } from "framer-motion";
import { useMutation, useQuery } from "convex/react";
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Check,
  ChevronDown,
  Copy,
  MapPin,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  Store,
} from "lucide-react";
import { api } from "../convex/_generated/api";
import { BrandMark } from "@/components/BrandMark";
import { StoreScrollProgress } from "@/components/store/StoreScrollProgress";
import { buildCampaignSeo, usePageSeo } from "@/lib/seo";
import {
  STORE_BUTTON,
  STORE_CARD,
  STORE_INSET,
  STORE_PILL,
  STORE_SURFACE,
} from "@/lib/storeTheme";

const GROWTH_VISITOR_STORAGE = "sumagrowth_offer_visitor";

function visitorId(): string {
  try {
    const existing = localStorage.getItem(GROWTH_VISITOR_STORAGE);
    if (existing) return existing;
    const next =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(GROWTH_VISITOR_STORAGE, next);
    return next;
  } catch {
    return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function CopyButton({
  value,
  label = "Copy",
  className = "",
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-extrabold transition-colors ${className}`}
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied" : label}
    </button>
  );
}

export default function GrowthCampaign() {
  const { code } = useParams<{ code: string }>();
  const campaign = useQuery(api.sumaGrowth.getPublicCampaign, {
    code: code ?? "",
  });
  const recordEvent = useMutation(api.sumaGrowth.recordCampaignEvent);
  const seo = useMemo(
    () => (campaign ? buildCampaignSeo(campaign as any) : null),
    [campaign],
  );
  usePageSeo(seo);
  const visitor = useMemo(() => visitorId(), []);
  const viewRecorded = useRef(false);
  const [imageBroken, setImageBroken] = useState(false);

  useEffect(() => {
    if (!campaign || campaign.preview || viewRecorded.current) return;
    viewRecorded.current = true;
    void recordEvent({
      campaignCode: campaign.code,
      event: "page_view",
      visitorId: visitor,
    }).catch(() => {
      // Analytics only: the offer must still work if event capture fails.
    });
  }, [campaign, recordEvent, visitor]);

  function tap(event: "whatsapp_tap" | "store_tap") {
    if (!campaign || campaign.preview) return;
    void recordEvent({
      campaignCode: campaign.code,
      event,
      visitorId: visitor,
    }).catch(() => {
      // Never block the customer's next step for a measurement event.
    });
  }

  if (campaign === undefined) {
    return (
      <div className={`flex min-h-screen items-center justify-center ${STORE_SURFACE}`}>
        <div className={`${STORE_CARD} flex items-center gap-3 rounded-full px-5 py-3 text-sm font-bold text-[#245b82]`}>
          <Sparkles className="h-4 w-4 animate-pulse" /> Preparing this offer…
        </div>
      </div>
    );
  }

  if (campaign === null) {
    return (
      <div className={`flex min-h-screen items-center justify-center px-4 ${STORE_SURFACE}`}>
        <div className={`${STORE_CARD} w-full max-w-md rounded-[2rem] p-8 text-center`}>
          <div className={`${STORE_INSET} mx-auto flex h-16 w-16 items-center justify-center rounded-2xl text-[#245b82]`}>
            <Store className="h-8 w-8" />
          </div>
          <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-[#17324a]">
            This offer is not available
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#66849a]">
            The link may have changed, the campaign may still be waiting for the
            owner's approval, or the storefront may be closed.
          </p>
          <Link
            to="/shop"
            className={`${STORE_BUTTON} mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-extrabold`}
          >
            Browse genuine BF Suma <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    );
  }

  const shareText = `${campaign.headline}\n\n${campaign.subheadline}\n\nChat directly with ${campaign.ownerName} on WhatsApp: ${campaign.code ? window.location.href : ""}`;
  const image = campaign.product.imageUrl;

  return (
    <div className={`relative min-h-screen overflow-hidden pb-28 sm:pb-0 ${STORE_SURFACE}`}>
      <StoreScrollProgress />
      <div className="pointer-events-none absolute -right-28 -top-32 h-96 w-96 rounded-full bg-white/80 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-24 h-80 w-80 rounded-full bg-[#cfe7fa]/80 blur-3xl" />

      <header className="relative z-10 mx-auto flex max-w-5xl items-center justify-between px-4 py-5 sm:px-6">
        <Link to="/shop" className={`${STORE_CARD} inline-flex items-center gap-2.5 rounded-full px-3 py-2`}>
          <BrandMark size="sm" className="!h-8 !w-8" />
          <span className="text-xs font-extrabold tracking-[0.12em] text-[#245b82]">
            BF SUMA STORE
          </span>
        </Link>
        <span className={`${STORE_PILL} rounded-full px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.12em]`}>
          Genuine BF Suma
        </span>
      </header>

      {campaign.preview ? (
        <div className="relative z-10 mx-auto mb-4 max-w-5xl px-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/70 bg-amber-50/90 px-4 py-3 text-amber-950 shadow-sm">
            <p className="text-xs font-bold">
              Owner preview. This page is not public until you approve the campaign.
            </p>
            <span className="rounded-full bg-amber-200/80 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide">
              Not live
            </span>
          </div>
        </div>
      ) : null}

      <main className="relative z-10 mx-auto max-w-5xl px-4 pb-12 sm:px-6">
        <motion.section
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: "easeOut" }}
          className={`${STORE_CARD} overflow-hidden rounded-[2.25rem]`}
        >
          <div className="h-1.5 bg-gradient-to-r from-[#c7e4fa] via-[#7fb8e2] to-[#245b82]" />
          <div className="grid gap-0 lg:grid-cols-[0.9fr_1.1fr]">
            <div className="relative min-h-[280px] overflow-hidden bg-[#eaf4fb] p-4 sm:min-h-[420px] sm:p-6">
              <div className={`${STORE_INSET} relative flex h-full min-h-[250px] items-center justify-center overflow-hidden rounded-[1.6rem]`}>
                {image && !imageBroken ? (
                  <img
                    src={image}
                    alt={`${campaign.product.name} from ${campaign.storeName}`}
                    onError={() => setImageBroken(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center px-8 py-12 text-center">
                    <div className="flex h-24 w-24 items-center justify-center rounded-[1.8rem] bg-white text-[#245b82] shadow-lg shadow-[#245b82]/10">
                      <Store className="h-11 w-11" strokeWidth={1.6} />
                    </div>
                    <p className="mt-5 text-sm font-extrabold text-[#245b82]">
                      {campaign.product.name}
                    </p>
                    <p className="mt-1 text-xs text-[#6f8fa5]">
                      Genuine BF Suma · {campaign.product.category}
                    </p>
                  </div>
                )}
                <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
                  <span className="rounded-full bg-white/90 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wide text-[#245b82] shadow-sm backdrop-blur">
                    {campaign.product.category}
                  </span>
                  {campaign.product.price ? (
                    <span className="rounded-full bg-[#245b82] px-3 py-1.5 text-xs font-extrabold text-white shadow-lg shadow-[#245b82]/20">
                      {campaign.product.price}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="flex flex-col justify-center p-6 sm:p-9 lg:p-10">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`${STORE_PILL} inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.12em]`}>
                  <Sparkles className="h-3 w-3" /> A personal offer
                </span>
                <span className="rounded-full border border-[#dcecf9] bg-white px-3 py-1.5 text-[10px] font-bold text-[#66849a]">
                  {campaign.storeName}
                </span>
                {(campaign as any).storeLocation ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#dcecf9] bg-white px-3 py-1.5 text-[10px] font-bold text-[#66849a]">
                    <MapPin className="h-3 w-3 text-[#4d8ab8]" />
                    {(campaign as any).storeLocation}
                  </span>
                ) : null}
              </div>

              <h1 className="mt-5 text-[2rem] font-extrabold leading-[1.08] tracking-tight text-[#17324a] sm:text-[2.7rem]">
                {campaign.headline}
              </h1>
              <p className="mt-4 text-sm leading-relaxed text-[#5f7d92] sm:text-base">
                {campaign.subheadline}
              </p>

              {!campaign.product.price ? (
                <p className="mt-3 inline-flex rounded-full bg-[#f2f9ff] px-3 py-1.5 text-[11px] font-bold text-[#5f7d92]">
                  Ask {campaign.ownerName} for today&apos;s price and delivery on WhatsApp.
                </p>
              ) : null}
              <div className="mt-5 space-y-2.5">
                {campaign.landingBenefits.slice(0, 3).map((benefit) => (
                  <div key={benefit} className="flex items-start gap-2.5">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#eef7ff] text-[#245b82]">
                      <Check className="h-3 w-3" strokeWidth={3} />
                    </span>
                    <p className="text-sm leading-relaxed text-[#46677d]">{benefit}</p>
                  </div>
                ))}
              </div>

              <div className="mt-7 flex flex-col gap-2.5 sm:flex-row">
                {campaign.whatsappUrl ? (
                  <a
                    href={campaign.whatsappUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => tap("whatsapp_tap")}
                    className={`${STORE_BUTTON} inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-sm font-extrabold`}
                  >
                    <MessageCircle className="h-4 w-4" /> {campaign.cta}
                    <ArrowUpRightIcon />
                  </a>
                ) : (
                  <span className="inline-flex flex-1 items-center justify-center rounded-xl border border-[#dcecf9] bg-[#f2f9ff] px-5 py-3.5 text-sm font-bold text-[#66849a]">
                    WhatsApp number unavailable
                  </span>
                )}
                <Link
                  to={campaign.storePath}
                  onClick={() => tap("store_tap")}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#dcecf9] bg-white px-5 py-3.5 text-sm font-extrabold text-[#245b82] shadow-sm transition-colors hover:bg-[#f7fbff]"
                >
                  See full store <ArrowRight className="h-4 w-4" />
                </Link>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] font-medium text-[#7894a8]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#4d8ab8]" /> You chat directly with {campaign.ownerName}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <BadgeCheck className="h-3.5 w-3.5 text-[#4d8ab8]" /> No payment on this page
                </span>
              </div>
            </div>
          </div>
        </motion.section>

        <div className="mt-6 grid gap-6 lg:grid-cols-[1.05fr_0.95fr]">
          <section className={`${STORE_CARD} rounded-[1.8rem] p-6 sm:p-8`}>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#6f9abd]">
              Why this offer
            </p>
            <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-[#17324a]">
              A straightforward way to start.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#5f7d92]">
              {campaign.product.description}
            </p>

            <div className="mt-5 space-y-3">
              {campaign.landingBenefits.map((benefit, index) => (
                <div key={`${benefit}-${index}`} className={`${STORE_INSET} rounded-2xl p-4`}>
                  <div className="flex items-start gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-[11px] font-extrabold text-[#245b82] shadow-sm">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <p className="text-sm leading-relaxed text-[#46677d]">{benefit}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className={`${STORE_CARD} rounded-[1.8rem] p-6 sm:p-8`}>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#6f9abd]">
              Before you order
            </p>
            <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-[#17324a]">
              Straight answers.
            </h2>
            <div className="mt-4 divide-y divide-[#e4f1fb]">
              {campaign.faq.map((item, index) => (
                <details key={`${item.question}-${index}`} className="group py-3">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-extrabold text-[#245b82]">
                    {item.question}
                    <ChevronDown className="h-4 w-4 shrink-0 text-[#7fa9c7] transition-transform group-open:rotate-180" />
                  </summary>
                  <p className="mt-2 text-sm leading-relaxed text-[#5f7d92]">{item.answer}</p>
                </details>
              ))}
            </div>
            <p className="mt-4 rounded-xl bg-[#f2f9ff] px-3 py-2 text-[11px] leading-relaxed text-[#7894a8]">
              Product information comes from the seller's supplied BF Suma catalogue.
              If you have a health condition, allergy or are pregnant, confirm with a
              qualified health professional before using any supplement.
            </p>
          </section>
        </div>

        <section className={`${STORE_CARD} mt-6 overflow-hidden rounded-[1.8rem] p-6 sm:p-8`}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#6f9abd]">
                Ready when you are
              </p>
              <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-[#17324a]">
                Ask {campaign.ownerName} directly.
              </h2>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#5f7d92]">
                Your WhatsApp message opens with the product name, so you do not
                have to explain what you are looking for. No pressure, no payment
                on this page.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <CopyButton
                value={window.location.href}
                label="Copy offer link"
                className="border border-[#dcecf9] bg-white text-[#245b82] hover:bg-[#f7fbff]"
              />
              <a
                href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                target="_blank"
                rel="noreferrer"
                className={`${STORE_BUTTON} inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-extrabold`}
              >
                <MessageCircle className="h-3.5 w-3.5" /> Share offer
              </a>
            </div>
          </div>
        </section>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[#7894a8]">
          <Link to={campaign.storePath} className="inline-flex items-center gap-1.5 font-bold text-[#245b82] hover:underline">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to {campaign.storeName}
          </Link>
          <span>Genuine BF Suma · Powered by Sumasales</span>
        </div>
      </main>

      {campaign.whatsappUrl ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-white/80 bg-white/90 px-4 py-3 backdrop-blur sm:hidden">
          <a
            href={campaign.whatsappUrl}
            target="_blank"
            rel="noreferrer"
            onClick={() => tap("whatsapp_tap")}
            className={`${STORE_BUTTON} flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-sm font-extrabold`}
          >
            <MessageCircle className="h-4 w-4" /> {campaign.cta}
          </a>
        </div>
      ) : null}
    </div>
  );
}

function ArrowUpRightIcon() {
  return <ArrowRight className="h-4 w-4 -rotate-45" />;
}
