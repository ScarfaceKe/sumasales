import { motion } from "framer-motion";
import {
  ArrowLeft,
  ShoppingBag,
  MessageCircle,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  Share2,
  Facebook,
  Instagram,
  Sparkles,
  Pill,
  Lightbulb,
  HelpCircle,
  ArrowRight,
} from "lucide-react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { useStableQuery } from "@/hooks/useStableQuery";
import { api } from "../convex/_generated/api";
import { useMemo, useState } from "react";
import { resolveActivePhoto } from "@/lib/utils";
import { ErrorState } from "@/components/ErrorState";
import { SafeImage } from "@/components/SafeImage";
import { buildProductSeo, usePageSeo } from "@/lib/seo";

export default function ProductDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // THIS PAGE IS THE CATALOGUE, NOT THE SHOP. Ordering happens only in a
  // distributor's online mini store. `store` keeps the buyer tied to the shop
  // they opened the product from so we can send them back there instead of
  // offering an order button on a shared catalogue page.
  const sourceStoreSlug = searchParams.get("store")?.trim() || null;
  const productResult = useStableQuery(
    api.products.get,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    id ? ({ id: id as any } as any) : "skip",
  );
  const product = productResult.data;
  const seo = useMemo(
    () => (product ? buildProductSeo(product as any) : null),
    [product],
  );
  usePageSeo(seo);
  const { data: allProducts } = useStableQuery(api.products.list);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [showShareMenu, setShowShareMenu] = useState(false);

  if (!id) {
    return (
      <div className="min-h-screen gradient-mesh flex items-center justify-center">
        <div className="text-muted-foreground animate-pulse">Loading product...</div>
      </div>
    );
  }

  if (productResult.error && product === undefined) {
    return (
      <div className="min-h-screen gradient-mesh flex items-center justify-center p-6">
        <ErrorState error={productResult.error} onRetry={() => window.location.reload()} />
      </div>
    );
  }

  if (!product) {
    return (
      <div className="min-h-screen gradient-mesh flex items-center justify-center">
        <div className="text-muted-foreground animate-pulse">Loading product...</div>
      </div>
    );
  }

  // Sharing is not ordering: `wa.me/?text=` opens the contact picker so the
  // visitor can send the product to a friend.
  const whatsappLink = `https://wa.me/?text=${encodeURIComponent(
    `Look at ${product.name} on Sumasales — ${product.description}`,
  )}`;
  const storeHref = sourceStoreSlug
    ? `/store/${encodeURIComponent(sourceStoreSlug)}`
    : "/shops";

  // Get related products (same category, different product)
  const relatedProducts =
    allProducts
      ?.filter(
        (p) =>
          p._id !== product._id &&
          p.category === product.category,
      )
      .slice(0, 3) ?? [];

  return (
    <div className="min-h-screen gradient-mesh">
      {/* Top Bar */}
      <div className="sticky top-0 z-50">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-4">
          <div className="glass-strong rounded-2xl px-5 py-3 flex items-center justify-between">
            <button
              onClick={() => navigate(-1)}
              className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
            <div className="flex items-center gap-2">
              <div className="relative">
                <button
                  onClick={() => setShowShareMenu(!showShareMenu)}
                  className="flex h-9 w-9 items-center justify-center rounded-xl glass-card hover:bg-white/70 transition-all text-muted-foreground hover:text-foreground"
                >
                  <Share2 className="h-4 w-4" />
                </button>
                {showShareMenu && (
                  <>
                    {/* Backdrop */}
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setShowShareMenu(false)}
                    />
                    <div className="absolute right-0 top-12 glass-strong rounded-xl p-2 min-w-[180px] shadow-xl z-50">
                      <a
                        href={whatsappLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-foreground hover:bg-emerald-500/10 transition-colors"
                      >
                        <MessageCircle className="h-4 w-4 text-emerald-600" />
                        Share on WhatsApp
                      </a>
                      <a
                        href={`https://www.facebook.com/sharer/sharer.php?quote=${encodeURIComponent(product.name)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-foreground hover:bg-blue-500/10 transition-colors"
                      >
                        <Facebook className="h-4 w-4 text-blue-600" />
                        Share on Facebook
                      </a>
                      <a
                        href={`https://www.instagram.com/`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-foreground hover:bg-pink-500/10 transition-colors"
                      >
                        <Instagram className="h-4 w-4 text-pink-500" />
                        Share on Instagram
                      </a>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 pb-16">
        {/* Product Header */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="glass-strong rounded-3xl p-8 sm:p-10 mb-6"
        >
          <div className="flex flex-col sm:flex-row gap-8">
            {/* Product Image */}
            <div className="w-full sm:w-64 h-64 shrink-0 rounded-2xl bg-gradient-to-br from-emerald-600/5 to-teal-600/5 flex items-center justify-center border border-white/30 overflow-hidden">              <SafeImage
                kind="image"
                src={resolveActivePhoto(product as any)}
                alt={product.name}
                className="w-full h-full object-contain p-4"
                fallbackLabel="Photo coming soon"
              />
            </div>

            {/* Product Info */}
            <div className="flex-1">
              <div className="inline-flex items-center gap-1.5 glass-card rounded-full px-3 py-1 mb-3">
                <Sparkles className="h-3 w-3 text-emerald-600" />
                <span className="text-xs font-medium text-emerald-700">
                  {product.category}
                </span>
              </div>
              <h1 className="text-3xl font-extrabold tracking-tight text-foreground">
                {product.name}
              </h1>
              <p className="mt-4 text-base leading-relaxed text-muted-foreground">
                {product.description}
              </p>

              {/* Quick stats */}
              <div className="flex items-center gap-4 mt-4 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  <CheckCircle className="h-3.5 w-3.5 text-emerald-600" />
                  {product.benefits.length} benefits
                </span>
                <span className="flex items-center gap-1">
                  <Pill className="h-3.5 w-3.5 text-emerald-600" />
                  {product.keyIngredients.length} key ingredients
                </span>
                {product.frequentlyAskedQuestions.length > 0 && (
                  <span className="flex items-center gap-1">
                    <HelpCircle className="h-3.5 w-3.5 text-emerald-600" />
                    {product.frequentlyAskedQuestions.length} FAQs
                  </span>
                )}
              </div>

              <div className="mt-6">
                <span className="text-2xl font-extrabold text-gradient">
                  {product.price || "Contact for pricing"}
                </span>
              </div>
            </div>
          </div>
        </motion.div>

        {/* Benefits */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1, duration: 0.5 }}
          className="glass-card rounded-3xl p-8 mb-6"
        >
          <div className="flex items-center gap-3 mb-5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600/10 text-emerald-700">
              <CheckCircle className="h-5 w-5" />
            </div>
            <h2 className="text-xl font-bold text-foreground">Key Benefits</h2>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            {product.benefits.map((benefit, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.15 + i * 0.05 }}
                className="flex items-start gap-3 glass-card rounded-xl p-4"
              >
                <CheckCircle className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                <span className="text-sm text-foreground">{benefit}</span>
              </motion.div>
            ))}
          </div>
        </motion.div>

        {/* Usage */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15, duration: 0.5 }}
          className="glass-card rounded-3xl p-8 mb-6"
        >
          <div className="flex items-center gap-3 mb-5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600/10 text-emerald-700">
              <Lightbulb className="h-5 w-5" />
            </div>
            <h2 className="text-xl font-bold text-foreground">How to Use</h2>
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground glass-card rounded-xl p-4">
            {product.usage}
          </p>
        </motion.div>

        {/* Key Ingredients */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2, duration: 0.5 }}
          className="glass-card rounded-3xl p-8 mb-6"
        >
          <div className="flex items-center gap-3 mb-5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600/10 text-emerald-700">
              <Pill className="h-5 w-5" />
            </div>
            <h2 className="text-xl font-bold text-foreground">Key Ingredients</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            {product.keyIngredients.map((ingredient, i) => (
              <span
                key={i}
                className="text-sm px-4 py-2 rounded-full glass-card text-foreground font-medium"
              >
                {ingredient}
              </span>
            ))}
          </div>
        </motion.div>

        {/* FAQ */}
        {product.frequentlyAskedQuestions.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.25, duration: 0.5 }}
            className="glass-card rounded-3xl p-8 mb-6"
          >
            <div className="flex items-center gap-3 mb-5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600/10 text-emerald-700">
                <HelpCircle className="h-5 w-5" />
              </div>
              <h2 className="text-xl font-bold text-foreground">
                Frequently Asked Questions
              </h2>
            </div>
            <div className="space-y-3">
              {product.frequentlyAskedQuestions.map((faq, i) => (
                <div key={i} className="glass-card rounded-xl overflow-hidden">
                  <button
                    onClick={() => setOpenFaq(openFaq === i ? null : i)}
                    className="w-full flex items-center justify-between p-4 text-left"
                  >
                    <span className="text-sm font-semibold text-foreground pr-4">
                      {faq.question}
                    </span>
                    {openFaq === i ? (
                      <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
                    )}
                  </button>
                  {openFaq === i && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      transition={{ duration: 0.2 }}
                      className="px-4 pb-4"
                    >
                      <p className="text-sm text-muted-foreground leading-relaxed">
                        {faq.answer}
                      </p>
                    </motion.div>
                  )}
                </div>
              ))}
            </div>
          </motion.div>
        )}

        {/* Related Products */}
        {relatedProducts.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3, duration: 0.5 }}
            className="mb-6"
          >
            <h2 className="text-xl font-bold text-foreground mb-4">
              More in {product.category}
            </h2>
            <div className="grid sm:grid-cols-3 gap-4">
              {relatedProducts.map((related) => (
                <button
                  key={related._id}
                  onClick={() =>
                    navigate(
                      `/product/${related._id}${
                        sourceStoreSlug
                          ? `?store=${encodeURIComponent(sourceStoreSlug)}`
                          : ""
                      }`,
                    )
                  }
                  className="glass-card rounded-2xl p-5 text-left hover:bg-white/70 transition-all duration-300 group"
                >
                  <div className="h-24 bg-gradient-to-br from-emerald-600/5 to-teal-600/5 rounded-xl flex items-center justify-center mb-3 overflow-hidden">
                    {related.imageUrl ? (
                      <img
                        src={related.imageUrl}
                        alt={related.name}
                        className="w-full h-full object-contain p-2 group-hover:scale-105 transition-transform duration-300"
                        loading="lazy"
                      />
                    ) : (
                      <ShoppingBag className="h-8 w-8 text-emerald-600/20" />
                    )}
                  </div>
                  <h3 className="text-sm font-bold text-foreground group-hover:text-emerald-700 transition-colors line-clamp-1">
                    {related.name}
                  </h3>
                  <div className="flex items-center justify-between mt-2">
                    <span className="text-xs font-bold text-emerald-700">
                      {related.price || "Contact"}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-emerald-600 transition-colors" />
                  </div>
                </button>
              ))}
            </div>
          </motion.div>
        )}

        {/* Where to order — never on the shared catalogue page. */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.35, duration: 0.5 }}
          className="glass-strong rounded-3xl p-8 text-center"
        >
          <h3 className="text-xl font-bold text-foreground mb-2">
            Want to order {product.name}?
          </h3>
          <p className="text-sm text-muted-foreground mb-6 max-w-lg mx-auto">
            Ordering happens inside the distributor's online mini store — tap Order Now
            there and the WhatsApp chat opens with the shop's own number.
          </p>
          <button
            onClick={() => navigate(storeHref)}
            className="inline-flex items-center gap-2.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-700 px-8 py-4 text-base font-semibold text-white shadow-xl shadow-emerald-600/25 hover:shadow-emerald-600/40 transition-all duration-300 hover:scale-[1.02]"
          >
            <ShoppingBag className="h-5 w-5" />
            {sourceStoreSlug ? "Visit the online store" : "Browse distributor stores"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </motion.div>
      </div>
    </div>
  );
}
