import { motion } from "framer-motion";
import {
  ArrowLeft,
  ShoppingBag,
  Search,
  ArrowUpRight,
  Zap,
  MessageCircle,
  Sparkles,
} from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { useNavigate } from "react-router";
import { api } from "../convex/_generated/api";
import { useState, useMemo } from "react";
import { resolveActivePhoto } from "@/lib/utils";
import { useStableQuery } from "@/hooks/useStableQuery";
import { useAuth } from "@/hooks/use-auth";
import { ErrorState, StaleDataNote } from "@/components/ErrorState";
import { buildCatalogSeo, usePageSeo } from "@/lib/seo";

export default function Shop() {
  const navigate = useNavigate();
  // LIVE AUTH STATE — a signed-in visitor must never be told to "Sign In".
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { data: products, isLoading, stale, error, } = useStableQuery(api.products.list);
  const seo = useMemo(() => buildCatalogSeo(products ?? []), [products]);
  usePageSeo(seo);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [retryKey, setRetryKey] = useState(0);
  // REAL DISTRIBUTORS, REAL NUMBERS. The catalogue's WhatsApp CTA used to
  // point at a platform sales line (or vanish when none was configured). Now
  // it lists the shops that are actually open, and each button opens THAT
  // distributor's own WhatsApp — the number they gave at registration.
  const { data: storefronts } = useStableQuery(api.storeAI.getOpenStorefronts);
  const openShops: {
    storeSlug: string;
    storeName: string;
    distributorName: string;
    chatBaseUrl: string;
    productCount: number;
  }[] = storefronts ?? [];

  const categories = useMemo(() => {
    if (!products) return ["All"];
    const cats = [...new Set(products.map((p) => p.category))].sort();
    return ["All", ...cats];
  }, [products]);

  const filtered = useMemo(() => {
    if (!products) return [];
    return products.filter((p) => {
      const matchesSearch =
        !search ||
        p.name.toLowerCase().includes(search.toLowerCase()) ||
        p.description.toLowerCase().includes(search.toLowerCase()) ||
        p.category.toLowerCase().includes(search.toLowerCase());
      const matchesCategory =
        selectedCategory === "All" || p.category === selectedCategory;
      return matchesSearch && matchesCategory;
    });
  }, [products, search, selectedCategory]);

  const categoryIcons: Record<string, string> = {
    "Women's Beauty": "✨",
    "Immune Booster": "🛡️",
    "Sport Fit": "💪",
    "Men's Health": "🏋️",
    "Suma Fit": "🥗",
    ELEMENTS: "💊",
    "Suma Living": "🌿",
    "Heart & Blood Fit": "❤️",
    "Smart Kids": "👶",
  };

  return (
    <div className="min-h-screen gradient-mesh">
      {/* Top Bar */}
      <div className="sticky top-0 z-50">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-4">
          <div className="glass-strong rounded-2xl px-5 py-3 flex items-center justify-between">
            <button
              onClick={() => navigate("/")}
              className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              <ArrowLeft className="h-4 w-4" />
              Home
            </button>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <BrandMark size="sm" />
                <span className="text-sm font-bold text-foreground hidden sm:block">
                  Sumasales <span className="text-gradient">AI Assistant</span>
                </span>
              </div>
              {authLoading ? (
                <span
                  className="block h-9 w-24 rounded-xl bg-white/50 animate-pulse"
                  aria-hidden="true"
                />
              ) : isAuthenticated ? (
                <button
                  onClick={() => navigate("/dashboard")}
                  className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-5 py-2 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25"
                >
                  Dashboard
                </button>
              ) : (
                <button
                  onClick={() => navigate("/auth?mode=signin")}
                  className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-5 py-2 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25"
                >
                  Sign In
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pb-16">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-10"
        >
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-foreground">
            BF Suma <span className="text-gradient">Product Catalog</span>
          </h1>
          <p className="mt-3 text-lg text-muted-foreground max-w-2xl">
            Browse the complete range of BF Suma supplements. Each product is
            fully documented and AI-trained for instant, accurate responses.
          </p>
          <button
            onClick={() => navigate("/shops")}
            className="mt-4 inline-flex items-center gap-2 rounded-xl border border-emerald-200/70 bg-white/60 px-4 py-2.5 text-sm font-bold text-emerald-800 transition-colors hover:bg-white"
          >
            <MessageCircle className="h-4 w-4" /> Browse distributor shops
          </button>
        </motion.div>

        {/* Search + Categories */}
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="mb-8 space-y-4"
        >
          <div className="relative max-w-md">
            <Search className="absolute left-3.5 top-3 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search products, ingredients, categories..."
              className="w-full glass-input pl-10 pr-4 py-2.5 rounded-xl text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {categories.map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-4 py-2 rounded-xl text-sm font-medium transition-all duration-200 ${
                  selectedCategory === cat
                    ? "bg-gradient-to-r from-emerald-600 to-teal-700 text-white shadow-md shadow-emerald-600/20"
                    : "glass-card text-muted-foreground hover:text-foreground hover:bg-white/60"
                }`}
              >
                {cat !== "All" && categoryIcons[cat] && (
                  <span className="mr-1">{categoryIcons[cat]}</span>
                )}
                {cat}
              </button>
            ))}
          </div>
          {/* Results count */}
          {products && (
            <p className="text-xs text-muted-foreground">
              Showing{" "}
              <span className="font-medium text-foreground">
                {filtered.length}
              </span>{" "}
              of {products.length} products
            </p>
          )}
          {stale && <StaleDataNote className="max-w-md" />}
        </motion.div>

        {/* Loading / Error / Product Grid */}
        {isLoading && !error && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {[...Array(6)].map((_, i) => (
              <div key={i} className="glass-card rounded-2xl h-72 animate-pulse" />
            ))}
          </div>
        )}
        {error && !isLoading && (
          <ErrorState error={error} onRetry={() => setRetryKey((k) => k + 1)} />
        )}
        <div key={retryKey} className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((product, i) => (
            <motion.div
              key={product._id}
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04 }}
              className="glass-card rounded-2xl overflow-hidden hover:bg-white/70 transition-all duration-300 cursor-pointer group"
              onClick={() => navigate(`/product/${product._id}`)}
            >
              {/* Product Image */}
              <div className="h-48 bg-gradient-to-br from-emerald-600/5 to-teal-600/5 flex items-center justify-center border-b border-white/20 overflow-hidden relative">
                {resolveActivePhoto(product as any) ? (
                  <img
                    src={resolveActivePhoto(product as any) || undefined}
                    alt={product.name}
                    className="w-full h-full object-contain p-4 group-hover:scale-105 transition-transform duration-500"
                    loading="lazy"
                    onError={(e) => {
                      // Hide broken image and show fallback icon
                      const target = e.target as HTMLImageElement;
                      target.style.display = "none";
                      const fallback =
                        target.nextElementSibling as HTMLElement;
                      if (fallback) fallback.style.display = "flex";
                    }}
                  />
                ) : null}
                <div
                  className={`flex flex-col items-center justify-center ${
                    resolveActivePhoto(product as any) ? "hidden" : "flex"
                  }`}
                >
                  <ShoppingBag className="h-12 w-12 text-emerald-600/20" />
                  <span className="text-[10px] text-muted-foreground/50 mt-1">
                    {product.category}
                  </span>
                </div>
                {/* Category badge */}
                <div className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-white/80 backdrop-blur-sm px-2.5 py-1 shadow-sm">
                  <span className="text-[10px]">
                    {categoryIcons[product.category] || "📦"}
                  </span>
                  <span className="text-[10px] font-medium text-foreground/70">
                    {product.category}
                  </span>
                </div>
              </div>

              <div className="p-5">
                <h3 className="text-base font-bold text-foreground group-hover:text-emerald-700 transition-colors">
                  {product.name}
                </h3>
                <p className="mt-2 text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                  {product.description}
                </p>

                {/* Key benefits preview */}
                {product.benefits.length > 0 && (
                  <div className="mt-3 flex items-start gap-1.5">
                    <Sparkles className="h-3 w-3 text-emerald-600 mt-0.5 shrink-0" />
                    <span className="text-[11px] text-muted-foreground/80 line-clamp-1">
                      {product.benefits[0]}
                    </span>
                  </div>
                )}

                <div className="mt-4 flex items-center justify-between pt-3 border-t border-white/20">
                  <span className="text-lg font-extrabold text-gradient">
                    {product.price || "Contact"}
                  </span>
                  <div className="flex items-center gap-1.5 text-emerald-600 text-xs font-semibold opacity-0 group-hover:opacity-100 transition-opacity">
                    View details
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </div>
                </div>
              </div>
            </motion.div>
          ))}
        </div>

        {filtered.length === 0 && (
          <div className="glass-card rounded-3xl p-16 text-center">
            <ShoppingBag className="h-12 w-12 text-muted-foreground/30 mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">
              No products match your search.
            </p>
            <p className="text-sm text-muted-foreground/70 mt-1">
              Try adjusting your search terms or category filter.
            </p>
            <button
              onClick={() => {
                setSearch("");
                setSelectedCategory("All");
              }}
              className="mt-4 text-sm text-emerald-600 font-medium hover:text-emerald-700 transition-colors"
            >
              Clear filters
            </button>
          </div>
        )}

        {/* Bottom CTA */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="mt-12 glass-strong rounded-3xl p-10 text-center"
        >
          <h3 className="text-xl font-bold text-foreground mb-2">
            Ready to start selling?
          </h3>
          <p className="text-sm text-muted-foreground mb-6 max-w-md mx-auto">
            Create a free account to unlock AI-powered product training,
            automated posting, and smart customer engagement.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              onClick={() => navigate("/auth")}
              className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-7 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 transition-all duration-300"
            >
              <Zap className="h-4 w-4" />
              Create Free Account
            </button>
          </div>
          {openShops.length > 0 && (
            <div className="mt-8 border-t border-white/20 pt-6">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
                Chat with a distributor on WhatsApp
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {openShops.map((shop) => (
                  <a
                    key={shop.storeSlug}
                    href={`${shop.chatBaseUrl}?text=${encodeURIComponent(
                      `Hi ${shop.distributorName}! I saw the BF Suma products on Sumasales and I'd like to order.`,
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 rounded-xl glass-card px-5 py-2.5 text-sm font-semibold text-foreground hover:bg-white/60 transition-all"
                  >
                    <MessageCircle className="h-4 w-4 text-emerald-600" />
                    {shop.storeName}
                  </a>
                ))}
              </div>
            </div>
          )}
        </motion.div>
      </div>
    </div>
  );
}
