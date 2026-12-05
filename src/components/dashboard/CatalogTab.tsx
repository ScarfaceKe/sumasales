import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { ShoppingBag, ArrowUpRight } from "lucide-react";
import { motion } from "framer-motion";
import { useNavigate } from "react-router";
import { fadeIn } from "./types";
import { resolveActivePhoto } from "@/lib/utils";

function LoadingSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-8 bg-white/20 rounded-xl w-1/3" />
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="glass-card rounded-2xl h-56" />
        ))}
      </div>
    </div>
  );
}

export default function CatalogTab() {
  const navigate = useNavigate();
  const products = useQuery(api.products.list);
  // The dashboard catalogue is the signed-in distributor's context. Carrying
  // their store into the product page keeps every order button on their own
  // WhatsApp — and removes the button for a product they do not sell, instead
  // of offering another distributor's chat inside their account.
  const myStore = useQuery(api.miniStore.getMyStore);

  if (!products || myStore === undefined) return <LoadingSkeleton />;

  const storeQuery = myStore?.storeSlug
    ? `?store=${encodeURIComponent(myStore.storeSlug)}`
    : "";

  return (
    <motion.div variants={fadeIn} initial="hidden" animate="visible" className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-foreground">Product Catalog</h2>
        <p className="text-sm text-muted-foreground mt-1">Browse all BF Suma supplements.</p>
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {products.map((product, i) => (
          <motion.div key={product._id} initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }} className="glass-card rounded-2xl overflow-hidden hover:bg-white/70 transition-all duration-300 cursor-pointer group" onClick={() => navigate(`/product/${product._id}${storeQuery}`)}>
            <div className="h-44 bg-gradient-to-br from-emerald-600/5 to-teal-600/5 flex items-center justify-center border-b border-white/20 overflow-hidden">
              {resolveActivePhoto(product as any) ? (
                <img
                  src={resolveActivePhoto(product as any) || undefined}
                  alt={product.name}
                  className="h-full w-full object-contain p-3"
                  onError={(e) => {
                    const target = e.target as HTMLImageElement;
                    target.style.display = "none";
                    if (target.parentElement) {
                      target.parentElement.innerHTML = `<div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600/10 to-teal-600/10 text-emerald-700"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="h-6 w-6"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg></div>`;
                    }
                  }}
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600/10 to-teal-600/10 text-emerald-700">
                  <ShoppingBag className="h-6 w-6" />
                </div>
              )}
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-emerald-700 mb-1">{product.category}</p>
              <h3 className="text-base font-bold text-foreground group-hover:text-emerald-700 transition-colors">{product.name}</h3>
              <p className="mt-1.5 text-xs text-muted-foreground line-clamp-2">{product.description}</p>
              <div className="mt-3 flex items-center justify-between">
                <span className="text-sm font-bold text-emerald-700">{product.price || "Contact"}</span>
                <ArrowUpRight className="h-4 w-4 text-muted-foreground group-hover:text-emerald-600" />
              </div>
            </div>
          </motion.div>
        ))}
      </div>
    </motion.div>
  );
}
