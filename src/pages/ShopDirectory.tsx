import { useMemo, useState } from "react";
import { Link } from "react-router";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowUpRight,
  BadgeCheck,
  MapPin,
  MessageCircle,
  Search,
  Store,
  Users,
} from "lucide-react";
import { api } from "../convex/_generated/api";
import { useStableQuery } from "@/hooks/useStableQuery";
import { BrandMark } from "@/components/BrandMark";
import { ErrorState, StaleDataNote } from "@/components/ErrorState";
import { buildShopDirectorySeo, usePageSeo } from "@/lib/seo";
import {
  STORE_BUTTON,
  STORE_CARD,
  STORE_INSET,
  STORE_PILL,
  STORE_SURFACE,
} from "@/lib/storeTheme";

type DirectoryStore = {
  storeSlug: string;
  storeName: string;
  description?: string;
  tagline?: string;
  location?: string;
  productCount: number;
  categories: string[];
  referralCode: string;
  referralReward: string;
  totalViews: number;
};

export default function ShopDirectory() {
  const { data, isLoading, stale, error } = useStableQuery(api.storeAI.listPublicStores);
  const stores: DirectoryStore[] = data ?? [];
  const seo = useMemo(() => buildShopDirectorySeo(stores), [stores]);
  usePageSeo(seo);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [location, setLocation] = useState("All");

  const categories = useMemo(
    () => ["All", ...new Set(stores.flatMap((store) => store.categories))].sort(),
    [stores],
  );
  const locations = useMemo(
    () =>
      ["All", ...new Set(stores.map((store) => store.location).filter(Boolean) as string[])].sort(),
    [stores],
  );
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return stores.filter((store) => {
      const matchesSearch =
        !needle ||
        store.storeName.toLowerCase().includes(needle) ||
        (store.description ?? "").toLowerCase().includes(needle) ||
        store.categories.some((item) => item.toLowerCase().includes(needle));
      const matchesCategory = category === "All" || store.categories.includes(category);
      const matchesLocation = location === "All" || store.location === location;
      return matchesSearch && matchesCategory && matchesLocation;
    });
  }, [stores, search, category, location]);

  return (
    <div className={`min-h-screen ${STORE_SURFACE}`}>
      <header className="sticky top-0 z-40 border-b border-white/50 bg-white/60 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link to="/" className={`${STORE_CARD} inline-flex items-center gap-2 rounded-full px-3 py-2`}>
            <BrandMark size="sm" className="!h-8 !w-8" />
            <span className="text-xs font-extrabold tracking-[0.12em] text-[#245b82]">SUMAMARKET</span>
          </Link>
          <Link
            to="/shop"
            className={`${STORE_INSET} inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-extrabold text-[#245b82]`}
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Product catalogue
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-20 pt-8 sm:px-6 sm:pt-12">
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          className={`${STORE_CARD} overflow-hidden rounded-[2.2rem] p-6 sm:p-10`}
        >
          <div className="h-1.5 rounded-full bg-gradient-to-r from-[#c7e4fa] via-[#7fb8e2] to-[#245b82]" />
          <div className="mt-6 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <span className={`${STORE_PILL} inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.16em]`}>
                <Store className="h-3.5 w-3.5" /> East Africa directory
              </span>
              <h1 className="mt-4 text-4xl font-extrabold leading-[1.02] tracking-[-0.045em] text-[#17324a] sm:text-5xl">
                Find a real BF Suma shop. Talk to the person behind it.
              </h1>
              <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#5f7d92] sm:text-base">
                Every shop here is run by a distributor. Open a storefront, see the products,
                then chat directly on WhatsApp. No middleman, no dead checkout.
              </p>
            </div>
            <div className={`${STORE_INSET} shrink-0 rounded-2xl p-4 text-center`}>
              <p className="text-3xl font-extrabold tracking-tight text-[#17324a]">{stores.length}</p>
              <p className="mt-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#7894a8]">
                shops open now
              </p>
            </div>
          </div>
        </motion.section>

        <section className={`${STORE_CARD} mt-5 rounded-2xl p-4 sm:p-5`}>
          <div className={`${STORE_INSET} flex h-12 items-center gap-2 rounded-2xl px-3.5`}>
            <Search className="h-4 w-4 shrink-0 text-[#7fa1b8]" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search a shop, product or category…"
              className="w-full bg-transparent text-sm font-medium text-[#17324a] outline-none placeholder:text-[#92aec1]"
              aria-label="Search stores"
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className={`${STORE_INSET} rounded-xl px-3 py-2 text-xs font-bold text-[#245b82] outline-none`}
              aria-label="Filter by category"
            >
              {categories.map((item) => (
                <option key={item} value={item}>
                  {item === "All" ? "All categories" : item}
                </option>
              ))}
            </select>
            <select
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              className={`${STORE_INSET} rounded-xl px-3 py-2 text-xs font-bold text-[#245b82] outline-none`}
              aria-label="Filter by location"
            >
              {locations.map((item) => (
                <option key={item} value={item}>
                  {item === "All" ? "All locations" : item}
                </option>
              ))}
            </select>
          </div>
        </section>

        {error ? (
          <div className="mt-5">
            <ErrorState error={error} onRetry={() => window.location.reload()} />
          </div>
        ) : null}
        {stale ? <StaleDataNote className="mt-3" /> : null}

        {isLoading ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((item) => (
              <div key={item} className={`${STORE_CARD} h-64 animate-pulse rounded-[1.75rem]`} />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className={`${STORE_CARD} mt-6 rounded-[2rem] p-10 text-center`}>
            <Store className="mx-auto h-10 w-10 text-[#8fb3ca]" />
            <h2 className="mt-3 text-xl font-extrabold text-[#17324a]">No shop matches that search</h2>
            <p className="mt-2 text-sm text-[#6f8ca1]">Try another category or location, or browse the full catalogue.</p>
            <button
              onClick={() => {
                setSearch("");
                setCategory("All");
                setLocation("All");
              }}
              className={`${STORE_BUTTON} mt-5 rounded-xl px-5 py-3 text-sm font-extrabold`}
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((store, index) => (
              <motion.article
                key={store.storeSlug}
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(index * 0.04, 0.24) }}
                className={`${STORE_CARD} group flex h-full flex-col rounded-[1.75rem] p-5 transition-all hover:-translate-y-1`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className={`${STORE_INSET} flex h-11 w-11 items-center justify-center rounded-2xl text-[#245b82]`}>
                    <Store className="h-5 w-5" />
                  </div>
                  <span className={`${STORE_PILL} rounded-full px-2.5 py-1 text-[9px] font-extrabold uppercase tracking-wide`}>
                    {store.productCount} product{store.productCount === 1 ? "" : "s"}
                  </span>
                </div>
                <h2 className="mt-4 text-xl font-extrabold tracking-tight text-[#17324a]">{store.storeName}</h2>
                {store.tagline ? (
                  <p className="mt-1 text-xs font-semibold italic text-[#5d819a]">{store.tagline}</p>
                ) : null}
                <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-[#6f8ca1]">
                  {store.description || "Genuine BF Suma products, delivered to your door."}
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {store.categories.slice(0, 3).map((item) => (
                    <span key={item} className="rounded-full bg-[#f0f8ff] px-2.5 py-1 text-[10px] font-bold text-[#648aa4]">
                      {item}
                    </span>
                  ))}
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-semibold text-[#7b98ad]">
                  {store.location ? (
                    <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" /> {store.location}</span>
                  ) : null}
                  <span className="inline-flex items-center gap-1"><Users className="h-3 w-3" /> {store.totalViews} visits</span>
                  <span className="inline-flex items-center gap-1"><BadgeCheck className="h-3 w-3 text-[#4d8ab8]" /> Official</span>
                </div>
                <div className="mt-auto flex gap-2 pt-5">
                  <Link
                    to={`/store/${encodeURIComponent(store.storeSlug)}`}
                    className={`${STORE_BUTTON} inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-extrabold`}
                  >
                    <MessageCircle className="h-3.5 w-3.5" /> Visit shop
                  </Link>
                  <Link
                    to={`/store/${encodeURIComponent(store.storeSlug)}?ref=${encodeURIComponent(store.referralCode)}`}
                    className={`${STORE_INSET} inline-flex items-center justify-center rounded-xl px-3 py-2.5 text-[#245b82]`}
                    aria-label={`Open ${store.storeName} with referral`}
                  >
                    <ArrowUpRight className="h-4 w-4" />
                  </Link>
                </div>
              </motion.article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
